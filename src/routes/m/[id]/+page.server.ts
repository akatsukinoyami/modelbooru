import { error, redirect } from '@sveltejs/kit';
import { marked } from 'marked';
import { getDb, getFiles, getModel, getSettings, type Model } from '#lib/server/db.ts';
import { freeBytes } from '#lib/server/models.ts';

/** Description as one HTML page for a sandboxed iframe (no scripts). Relative links/images point at the source repo. */
function descriptionHtml(m: Model, meta: Record<string, any>) {
	if (!m.description) return null;
	const body =
		m.description_type === 'markdown' ? (marked.parse(m.description.replace(/^\s*---\n[\s\S]*?\n---\n/, '')) as string) : m.description;
	const base = m.source === 'hf' || m.source === 'modelscope' ? `${meta.url}/resolve/${m.revision}/` : (meta.url ?? '');
	return `<!doctype html><meta charset="utf-8"><base href="${base}" target="_blank">
<style>html{color-scheme:dark}body{font:14px/1.65 system-ui,sans-serif;margin:0;padding:1rem;color:#d4d4d8;background:#18181b;overflow-wrap:anywhere}a{color:#c4b5fd}img{max-width:100%}pre,code{background:#27272a;border-radius:6px}pre{overflow:auto;padding:.75rem}code{padding:.1rem .3rem}table{border-collapse:collapse}td,th{border:1px solid #3f3f46;padding:.25rem .5rem}hr{border:0;border-top:1px solid #3f3f46}h1,h2,h3{color:#fafafa}</style>
${body}`;
}

export function load({ params }) {
	const model = getModel(Number(params.id));
	if (!model) {
		// a torrent that turned out to be a mirror: go to the model it joined
		const to = getDb().query("SELECT m.id FROM models m, json_each(m.meta, '$.mirrors') x WHERE x.value ->> 'from' = ?").get(Number(params.id)) as { id: number } | null;
		if (to) redirect(307, `/m/${to.id}`);
		error(404, 'Model not found');
	}
	const meta = JSON.parse(model.meta);
	return {
		model: { ...model, meta, description: null },
		descriptionHtml: descriptionHtml(model, meta),
		files: getFiles(model.id),
		free: freeBytes(),
		nsfwMode: getSettings().nsfwMode,
		// Suggestions for the kind/family/series/task form
		families: (getDb().query('SELECT DISTINCT family FROM models ORDER BY family').all() as { family: string }[]).map((r) => r.family),
		series: (getDb().query('SELECT DISTINCT series FROM models ORDER BY series').all() as { series: string }[]).map((r) => r.series),
		tasks: (getDb().query('SELECT DISTINCT task FROM models WHERE task IS NOT NULL ORDER BY task').all() as { task: string }[]).map((r) => r.task)
	};
}
