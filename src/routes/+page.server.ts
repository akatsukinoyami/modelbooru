import { getDb, getSettings, type Model } from '#lib/server/db.ts';

const FIELDS = ['kind', 'family', 'task', 'source', 'status'] as const;

/** Booru-style search: every word must match a tag or the title; "-word" excludes; "kind:lora" matches a field. */
export function load({ url }) {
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
			`SELECT id, title, source, status, kind, family, task, tags, nsfw, meta, dir FROM models ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY family, id DESC`
		)
		.all(...args) as Pick<Model, 'id' | 'title' | 'source' | 'status' | 'kind' | 'family' | 'task' | 'tags' | 'nsfw' | 'meta' | 'dir'>[];
	const facet = (f: 'kind' | 'family' | 'task') =>
		db.query(`SELECT ${f} AS value, count(*) AS n FROM models WHERE ${f} IS NOT NULL GROUP BY ${f} ORDER BY n DESC, ${f}`).all() as { value: string; n: number }[];
	return {
		q,
		nsfwMode: getSettings().nsfwMode,
		facets: { kind: facet('kind'), task: facet('task'), family: facet('family') },
		models: models.map(({ meta, ...m }) => ({ ...m, cover: (JSON.parse(meta).images?.[0] ?? null) as { file: string; nsfw: boolean } | null }))
	};
}
