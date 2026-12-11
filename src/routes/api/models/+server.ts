import { error, json } from '@sveltejs/kit';
import { addLink, addTorrentFile, scan } from '#lib/server/models.ts';

export async function POST({ request }) {
	const body = await request.json();
	try {
		if (body.scan) return json({ added: scan() });
		if (body.torrent) return json({ id: await addTorrentFile(String(body.name ?? 'torrent'), String(body.torrent)) });
		return json({ id: await addLink(String(body.link ?? '')) });
	} catch (e) {
		error(400, (e as Error).message);
	}
}
