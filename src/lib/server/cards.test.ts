import { expect, test } from 'bun:test';
import { readCard } from './cards.ts';

/** Minimal PNG: signature, one tEXt chunk, IEND (CRCs are not checked). */
function png(keyword: string, value: string) {
	const enc = new TextEncoder();
	const data = enc.encode(`${keyword}\0${value}`);
	const chunk = (type: string, body: Uint8Array) => {
		const out = new Uint8Array(12 + body.length);
		new DataView(out.buffer).setUint32(0, body.length);
		out.set(enc.encode(type), 4);
		out.set(body, 8);
		return out;
	};
	return new Uint8Array([...[137, 80, 78, 71, 13, 10, 26, 10], ...chunk('tEXt', data), ...chunk('IEND', new Uint8Array())]);
}

const v2 = { spec: 'chara_card_v2', data: { name: 'Aqua', creator: 'someone', tags: ['fantasy', 'nsfw'], description: 'A goddess', first_mes: 'Hi!' } };

test('character PNG (V2 in chara chunk)', () => {
	const c = readCard('aqua.png', png('chara', Buffer.from(JSON.stringify(v2)).toString('base64')));
	expect(c).toMatchObject({ kind: 'character', title: 'Aqua', creator: 'someone', tags: ['fantasy', 'nsfw'] });
	expect(c.description).toContain('## First message');
});

test('character JSON (V1, flat)', () => {
	const c = readCard('bob.json', new TextEncoder().encode(JSON.stringify({ name: 'Bob', first_mes: 'Yo', description: 'x' })));
	expect(c.kind).toBe('character');
	expect(c.title).toBe('Bob');
});

test('lorebook JSON (SillyTavern world info, no name)', () => {
	const c = readCard('world.json', new TextEncoder().encode(JSON.stringify({ entries: { 0: { key: ['castle'], content: 'Big castle' } } })));
	expect(c).toMatchObject({ kind: 'lorebook', title: 'world' });
	expect(c.description).toContain('**castle**: Big castle');
});

test('rejects other files', () => {
	expect(() => readCard('x.png', png('Software', 'gimp'))).toThrow();
	expect(() => readCard('x.json', new TextEncoder().encode('{"a":1}'))).toThrow();
});
