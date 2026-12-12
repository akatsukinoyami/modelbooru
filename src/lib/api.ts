import { invalidateAll } from '$app/navigation';

/** JSON call to our API; throws the server's message on error, refreshes page data on success. */
export async function api(method: string, url: string, body?: unknown) {
	const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data.message ?? `HTTP ${res.status}`);
	await invalidateAll();
	return data;
}

export const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${(n / 1e6).toFixed(1)} MB`);

/** A finished model whose torrent still uploads. target: the seed ratio, 0 = no end. */
export type Seed = { up: number; uploaded: number; size: number; peers: number; target: number };
export type Progress = { id: number; status: string; error: string | null; total: number; done: number; speed: number; seed: Seed | null };
