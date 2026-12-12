import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTorrent, samePieces } from './torrent';

const benc = (v: unknown): Buffer => {
	if (typeof v === 'number') return Buffer.from(`i${v}e`);
	if (Buffer.isBuffer(v) || typeof v === 'string') { const b = Buffer.from(v as string); return Buffer.concat([Buffer.from(`${b.length}:`), b]); }
	if (Array.isArray(v)) return Buffer.concat([Buffer.from('l'), ...v.map(benc), Buffer.from('e')]);
	const d = v as Record<string, unknown>;
	return Buffer.concat([Buffer.from('d'), ...Object.keys(d).sort().flatMap((k) => [benc(k), benc(d[k])]), Buffer.from('e')]);
};

test('sample pieces decide if a local file is the torrent file', () => {
	const pl = 16;
	const a = Buffer.alloc(10, 1); // first file: pieces of the second file start at offset 10
	const b = Buffer.from(Array.from({ length: 70 }, (_, i) => i));
	const all = Buffer.concat([a, b]);
	const pieces = Buffer.concat(Array.from({ length: Math.ceil(all.length / pl) }, (_, k) => createHash('sha1').update(all.subarray(k * pl, k * pl + pl)).digest()));
	const t = benc({ info: { name: 'Repo', 'piece length': pl, pieces, files: [{ length: 10, path: ['x'] }, { length: 70, path: ['b.gguf'] }] } });
	const good = join(tmpdir(), 'mb-good.bin');
	const bad = join(tmpdir(), 'mb-bad.bin');
	writeFileSync(good, b);
	writeFileSync(bad, Buffer.from(b).fill(9, 30, 31)); // one byte differs in the middle sample piece
	expect(samePieces(t, 2, good)).toBe(true);
	expect(samePieces(t, 2, bad)).toBe(false);
	expect(samePieces(t, 3, good)).toBe(false);
});

test('parseTorrent: info hash, aria2 order, padding left out', () => {
	const info = { name: 'Repo', 'piece length': 16, pieces: Buffer.alloc(20), files: [{ length: 5, path: ['a.bin'] }, { length: 11, path: ['.pad', '11'], attr: 'p' }, { length: 7, path: ['sub', 'b.bin'] }] };
	const t = parseTorrent(benc({ announce: 'x', info }));
	expect(t.infoHash).toBe(createHash('sha1').update(benc(info)).digest('hex'));
	expect(t.files).toEqual([
		{ idx: 1, path: 'Repo/a.bin', inner: 'a.bin', size: 5 },
		{ idx: 3, path: 'Repo/sub/b.bin', inner: 'sub/b.bin', size: 7 }
	]);
	expect(parseTorrent(benc({ info: { name: 'one.gguf', 'piece length': 16, pieces: Buffer.alloc(20), length: 9 } })).files).toEqual([{ idx: 1, path: 'one.gguf', inner: 'one.gguf', size: 9 }]);
});
