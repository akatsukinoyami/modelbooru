import { expect, test } from 'bun:test';
import { sameBigFile, sameFile } from './models';

const f = (name: string, size: number, sha256: string | null) => ({ name, size, sha256 });

test('mirror only for the surely same file', () => {
	expect(sameFile(f('a.gguf', 10, 'AB'), f('a.gguf', 10, 'ab'))).toBe(true);
	expect(sameFile(f('config.json', 10, null), f('config.json', 10, null))).toBe(true);
	expect(sameFile(f('a.gguf', 10, 'ab'), f('a.gguf', 10, 'cd'))).toBe(false);
	expect(sameFile(f('a.gguf', 10, 'ab'), f('a.gguf', 10, null))).toBe(false);
	expect(sameFile(f('a.gguf', 10, null), f('a.gguf', 11, null))).toBe(false);
	expect(sameFile(f('a.gguf', 0, null), f('a.gguf', 0, null))).toBe(false);
});

test('torrent mirror only for a big file of the same name and size', () => {
	const big = 20 * 2 ** 20;
	expect(sameBigFile({ name: 'Repo/a.gguf', size: big }, { name: 'a.gguf', size: big })).toBe(true);
	expect(sameBigFile({ name: 'a.gguf', size: big }, { name: 'b.gguf', size: big })).toBe(false);
	expect(sameBigFile({ name: 'a.gguf', size: big }, { name: 'a.gguf', size: big + 1 })).toBe(false);
	expect(sameBigFile({ name: 'config.json', size: 100 }, { name: 'config.json', size: 100 })).toBe(false);
});
