import { getDb } from '#lib/server/db.ts';
import { seeding, speeds } from '#lib/server/models.ts';

/** SSE: once a second, progress of every model that is not finished or still seeds. */
export function GET({ request }) {
	const q = getDb().query(`
		SELECT m.id, m.status, m.error, COALESCE(SUM(f.size), 0) AS total, COALESCE(SUM(f.done_bytes), 0) AS done
		FROM models m LEFT JOIN files f ON f.model_id = m.id AND f.selected = 1
		WHERE m.status IN ('metadata', 'downloading', 'paused', 'error') OR m.id IN (SELECT value FROM json_each(?))
		GROUP BY m.id`);
	let sent: number[] = []; // send once more after a model finishes, so the UI sees 'ready'
	const stream = new ReadableStream({
		start(controller) {
			const tick = () => {
				const rows = (q.all(JSON.stringify([...sent, ...seeding.keys()])) as { id: number }[]).map((r) => ({ ...r, speed: speeds.get(r.id) ?? 0, seed: seeding.get(r.id) ?? null }));
				sent = rows.map((r) => r.id);
				controller.enqueue(`data: ${JSON.stringify(rows)}\n\n`);
			};
			tick();
			const timer = setInterval(tick, 1000);
			request.signal.addEventListener('abort', () => {
				clearInterval(timer);
				controller.close();
			});
		}
	});
	return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
}
