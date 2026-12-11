const URL_ = process.env.ARIA2_URL ?? 'http://localhost:6800/jsonrpc';
const SECRET = process.env.ARIA2_SECRET ?? '';

let seq = 0;

export async function aria2<T = any>(method: string, ...params: unknown[]): Promise<T> {
	const res = await fetch(URL_, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method: `aria2.${method}`, params: [`token:${SECRET}`, ...params] })
	});
	const body = await res.json();
	if (body.error) throw new Error(`aria2 ${method}: ${body.error.message}`);
	return body.result;
}
