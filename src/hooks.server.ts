import { building } from '$app/env';
import { applySettings, moveToSeries, sync } from '#lib/server/models.ts';

export async function init() {
	if (building) return;
	let applied = false;
	let lastError = '';
	const loop = async () => {
		try {
			if (!applied) (await applySettings(), await moveToSeries());
			applied = true;
			await sync();
			lastError = '';
		} catch (e) {
			const msg = (e as Error).message;
			if (msg !== lastError) console.error('sync:', msg); // aria2 may still be starting; log each new error once
			lastError = msg;
		}
		setTimeout(loop, 2000);
	};
	loop();
}
