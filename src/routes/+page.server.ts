import { getDb, getSettings, type Model } from '#lib/server/db.ts';

/** Booru-style search: every word must match a tag or the title; "-word" excludes. */
export function load({ url }) {
	const q = url.searchParams.get('q') ?? '';
	const where: string[] = [];
	const args: string[] = [];
	for (const word of q.toLowerCase().split(/\s+/).filter(Boolean)) {
		const not = word.startsWith('-');
		const w = not ? word.slice(1) : word;
		if (!w) continue;
		where.push(`${not ? 'NOT ' : ''}(' ' || tags || ' ' LIKE ? OR lower(title) LIKE ?)`);
		args.push(`% ${w} %`, `%${w}%`);
	}
	const models = getDb()
		.query(`SELECT id, title, source, status, tags, nsfw, meta, dir FROM models ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`)
		.all(...args) as Pick<Model, 'id' | 'title' | 'source' | 'status' | 'tags' | 'nsfw' | 'meta' | 'dir'>[];
	return {
		q,
		nsfwMode: getSettings().nsfwMode,
		models: models.map(({ meta, ...m }) => ({ ...m, cover: (JSON.parse(meta).images?.[0] ?? null) as { file: string; nsfw: boolean } | null }))
	};
}
