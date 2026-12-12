import { search } from '#lib/server/search.ts';

export async function load({ url }) {
	const q = url.searchParams.get('q')?.trim() ?? '';
	return { q, ...(q ? await search(q) : { hits: [], errors: [] }) };
}
