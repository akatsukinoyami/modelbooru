import { error, redirect } from '@sveltejs/kit';
import { readFileSync } from 'node:fs';
import { getFiles, getModel } from '#lib/server/db.ts';
import { torrentPath } from '#lib/server/models.ts';
import { parseTorrent } from '#lib/server/torrent.ts';

/** Web seed for aria2: the torrent's path of a file -> the file's HTTP source (Hugging Face, ModelScope). */
export function GET({ params }) {
	const m = getModel(Number(params.id));
	const tp = m && torrentPath(m);
	if (!tp) error(404);
	const t = parseTorrent(readFileSync(tp)).files.find((f) => f.path === params.path);
	const url = t && getFiles(m.id).find((f) => f.idx === t.idx)?.url;
	if (!url) error(404);
	redirect(302, url, { external: true });
}
