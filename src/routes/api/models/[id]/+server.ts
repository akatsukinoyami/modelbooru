import { error, json } from '@sveltejs/kit';
import { getDb } from '#lib/server/db.ts';
import { classify, pause, remove, resume, start, stopSeeding } from '#lib/server/models.ts';

const run = async (f: () => Promise<unknown>) => {
	try {
		await f();
		return json({ ok: true });
	} catch (e) {
		error(400, (e as Error).message);
	}
};

/** Body: { action: 'start', fileIds } | { action: 'pause' } | { action: 'resume' } | { action: 'unseed' } */
export async function POST({ params, request }) {
	const id = Number(params.id);
	const { action, fileIds } = await request.json();
	if (action === 'start') return run(() => start(id, (fileIds ?? []).map(Number)));
	if (action === 'pause') return run(() => pause(id));
	if (action === 'resume') return run(() => resume(id));
	if (action === 'unseed') return run(() => stopSeeding(id));
	error(400, 'Unknown action');
}

/** Body: { notes, tags } and/or { kind, family, series, task } (moves the folder) */
export async function PATCH({ params, request }) {
	const body = await request.json();
	if (body.kind !== undefined) return run(() => classify(Number(params.id), { kind: String(body.kind), family: String(body.family ?? ''), series: String(body.series ?? ''), task: body.task ? String(body.task) : null }));
	const { notes, tags } = body;
	const clean = String(tags ?? '').toLowerCase().split(/\s+/).filter(Boolean);
	getDb().query('UPDATE models SET notes = ?, tags = ? WHERE id = ?').run(String(notes ?? ''), [...new Set(clean)].join(' '), Number(params.id));
	return json({ ok: true });
}

export async function DELETE({ params }) {
	return run(() => remove(Number(params.id)));
}
