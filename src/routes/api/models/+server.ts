import { error, json } from '@sveltejs/kit';
import { addLink, addUpload, scan } from '#lib/server/models.ts';

export async function POST({ request }) {
	const body = await request.json();
	try {
		if (body.scan) return json({ added: scan() });
		if (body.file) return json({ id: await addUpload(String(body.name ?? 'upload'), String(body.file)) });
		return json({ id: await addLink(String(body.link ?? '')) });
	} catch (e) {
		error(400, (e as Error).message);
	}
}
