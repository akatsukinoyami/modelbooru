import { getDb, getSettings, type Model } from '#lib/server/db.ts';

const FIELDS = ['kind', 'series', 'family', 'task', 'source', 'status'] as const;

/** Booru-style search: every word must match a tag or the title; "-word" excludes; "kind:lora" matches a field. */
export function load({ url, cookies }) {
	const q = url.searchParams.get('q') ?? '';
	const where: string[] = [];
	const args: string[] = [];
	for (const word of q.toLowerCase().split(/\s+/).filter(Boolean)) {
		const not = word.startsWith('-') ? 'NOT ' : '';
		const w = not ? word.slice(1) : word;
		const [field, value] = w.split(/:(.*)/);
		if ((FIELDS as readonly string[]).includes(field) && value) {
			where.push(`${not}(${field} IS NOT NULL AND ${field} = ?)`); // field is from the list above
			args.push(value);
		} else if (w) {
			where.push(`${not}(' ' || tags || ' ' LIKE ? OR lower(title) LIKE ?)`);
			args.push(`% ${w} %`, `%${w}%`);
		}
	}
	const db = getDb();
	const models = db
		.query(
			`SELECT id, ref, title, source, status, kind, family, series, task, tags, nsfw, meta, dir FROM models ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY series, family, id DESC`
		)
		.all(...args) as Pick<Model, 'id' | 'ref' | 'title' | 'source' | 'status' | 'kind' | 'family' | 'series' | 'task' | 'tags' | 'nsfw' | 'meta' | 'dir'>[];
	const facet = (f: 'kind' | 'series' | 'family' | 'task') =>
		db.query(`SELECT ${f} AS value, count(*) AS n FROM models WHERE ${f} IS NOT NULL GROUP BY ${f} ORDER BY n DESC, ${f}`).all() as { value: string; n: number }[];
	return {
		q,
		nsfwMode: getSettings().nsfwMode,
		facets: { kind: facet('kind'), task: facet('task'), series: facet('series'), family: facet('family') },
		view: cookies.get('view') === 'table' ? 'table' : 'rows',
		models: models.map(({ meta, ...m }) => {
			const j = JSON.parse(meta);
			const author: string | null = m.source === 'hf' || m.source === 'modelscope' ? m.ref.replace(/^[^:/]*:/, '').split('/')[0] /* modelscope refs start with "host:" */ : (j.creator?.name ?? null);
			return {
				...m,
				author,
				sources: [...new Set([m.source, ...((j.mirrors ?? []) as { source: string }[]).map((x) => x.source)])],
				name: author && m.title.startsWith(`${author}/`) ? m.title.slice(author.length + 1) : m.title,
				cover: (j.images?.[0] ?? null) as { file: string; nsfw: boolean } | null
			};
		})
	};
}
