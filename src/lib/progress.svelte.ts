import { invalidateAll } from '$app/navigation';
import type { Progress } from './api';

/** Live progress by model id, from /api/events. One EventSource for the whole app. */
export const progress = $state<Record<number, Progress>>({});

let es: EventSource | undefined;
export function listen() {
	if (es) return;
	es = new EventSource('/api/events');
	es.onmessage = (e) => {
		let changed = false;
		for (const p of JSON.parse(e.data) as Progress[]) {
			if (progress[p.id] && progress[p.id].status !== p.status) changed = true;
			progress[p.id] = p;
		}
		if (changed) invalidateAll(); // status changed (e.g. torrent metadata arrived): reload page data
	};
}
