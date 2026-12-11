import { error } from '@sveltejs/kit';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DB_PATH, getDb } from '#lib/server/db.ts';

const DIR = join(dirname(DB_PATH), 'icons');
const SITE: Record<string, string> = {
	hf: 'https://huggingface.co/favicon.ico',
	civitai: 'https://civitai.com/favicon.ico',
	modelscope: 'https://www.modelscope.cn/favicon.ico'
};

/** Where to get the picture: a site favicon, a Hugging Face org or user avatar, a Civitai creator image. */
async function find(source: string, name: string): Promise<string | null> {
	if (source === 'site') return SITE[name] ?? null;
	if (source === 'hf') {
		for (const t of ['organizations', 'users']) {
			const r = await fetch(`https://huggingface.co/api/${t}/${encodeURIComponent(name)}/avatar`);
			if (r.ok) return (await r.json()).avatarUrl ?? null;
		}
	}
	if (source === 'civitai') {
		const row = getDb()
			.query("SELECT json_extract(meta, '$.creator.image') AS u FROM models WHERE source = 'civitai' AND json_extract(meta, '$.creator.name') = ? AND u IS NOT NULL")
			.get(name) as { u: string } | null;
		return row?.u ?? null;
	}
	return null;
}

/** Image type from the first bytes. No SVG: it can run script on this site. */
const typeOf = (b: Buffer) =>
	b[0] === 0x89 ? 'image/png'
	: b[0] === 0xff ? 'image/jpeg'
	: b.toString('latin1', 0, 4) === 'GIF8' ? 'image/gif'
	: b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp'
	: b[0] === 0 && b[2] === 1 ? 'image/x-icon'
	: 'application/octet-stream';

/** Icons and avatars, fetched once and kept in the data folder. A miss is kept as an empty file. */
export async function GET({ params }) {
	const file = join(DIR, `${params.source}_${params.name}`.replace(/[^\w.-]/g, '_'));
	if (!existsSync(file)) {
		// network trouble is not kept: the next page load tries again
		const url = await find(params.source, params.name).catch(() => error(502));
		const r = url ? await fetch(url).catch(() => null) : null;
		if (url && !r?.ok) error(502);
		mkdirSync(DIR, { recursive: true });
		writeFileSync(file, r ? Buffer.from(await r.arrayBuffer()) : '');
	}
	const bytes = readFileSync(file);
	if (!bytes.length) error(404);
	return new Response(bytes, { headers: { 'content-type': typeOf(bytes), 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=604800' } });
}
