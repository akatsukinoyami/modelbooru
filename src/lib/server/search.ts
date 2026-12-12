import { getDb } from './db';

type Row = { id: string; task: string | null; downloads: number; likes: number; source: 'hf' | 'modelscope'; url: string };
export type Hit = { id: string; task: string | null; downloads: number; likes: number; links: { source: 'hf' | 'modelscope'; url: string }[]; added: boolean };

async function hf(q: string): Promise<Row[]> {
	const r = await fetch(`https://huggingface.co/api/models?search=${encodeURIComponent(q)}&sort=downloads&limit=30`);
	if (!r.ok) throw new Error(`Hugging Face: HTTP ${r.status}`);
	return ((await r.json()) as any[]).map((m) => ({ id: m.id as string, task: m.pipeline_tag ?? null, downloads: m.downloads ?? 0, likes: m.likes ?? 0, source: 'hf', url: `https://huggingface.co/${m.id}` }));
}

// shortcut: unofficial API of the modelscope.cn website; update here when it changes
async function modelscope(q: string): Promise<Row[]> {
	const r = await fetch('https://modelscope.cn/api/v1/dolphin/models', {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ PageSize: 30, PageNumber: 1, SortBy: 'Default', Target: '', SingleCriterion: [], Name: q })
	});
	if (!r.ok) throw new Error(`ModelScope: HTTP ${r.status}`);
	return (((await r.json()).Data?.Model?.Models ?? []) as any[]).map((m) => {
		const id = `${m.Path}/${m.Name}`;
		return { id, task: m.Tasks?.[0]?.Name ?? null, downloads: m.Downloads ?? 0, likes: m.Stars ?? 0, source: 'modelscope', url: `https://modelscope.cn/models/${id}` };
	});
}

/** One row per repo: the same owner/name on several sites is one hit with a link to each. */
export function merge(rows: Row[], added: Set<string>): Hit[] {
	const by = new Map<string, Hit>();
	for (const r of rows) {
		const key = r.id.toLowerCase();
		const h = by.get(key) ?? { id: r.id, task: r.task, downloads: 0, likes: 0, links: [], added: added.has(key) };
		h.downloads += r.downloads;
		h.likes += r.likes;
		h.task ??= r.task;
		h.links.push({ source: r.source, url: r.url });
		by.set(key, h);
	}
	return [...by.values()].sort((a, b) => b.downloads - a.downloads);
}

/** Searches every site at once. A site that fails gives an error line, not a failed search. */
export async function search(q: string) {
	const results = await Promise.allSettled([hf(q), modelscope(q)]);
	const refs = getDb().query("SELECT ref FROM models WHERE source IN ('hf', 'modelscope')").all() as { ref: string }[];
	const added = new Set(refs.map((r) => r.ref.replace(/^[^:/]*:/, '').toLowerCase())); // modelscope refs start with "host:"
	return {
		hits: merge(results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])), added),
		errors: results.flatMap((r) => (r.status === 'rejected' ? [(r.reason as Error).message] : []))
	};
}
