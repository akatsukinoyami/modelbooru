import { error } from '@sveltejs/kit';
import { join, resolve, sep } from 'node:path';
import { MODELS_DIR } from '#lib/server/db.ts';

const ROOT = resolve(MODELS_DIR);

/** Serves model files and previews. Bun handles Range requests for Bun.file. */
export async function GET({ params, url }) {
	const path = resolve(join(ROOT, params.path));
	if (!path.startsWith(ROOT + sep)) error(403);
	const file = Bun.file(path);
	if (!(await file.exists())) error(404);
	const name = path.split(sep).pop()!;
	return new Response(file, {
		headers: url.searchParams.has('dl') ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` } : {}
	});
}
