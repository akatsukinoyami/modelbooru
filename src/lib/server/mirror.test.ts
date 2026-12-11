import { expect, test } from 'bun:test';
import { sameFile } from './models';

const f = (name: string, size: number, sha256: string | null) => ({ name, size, sha256 });

test('mirror only for the surely same file', () => {
	expect(sameFile(f('a.gguf', 10, 'AB'), f('a.gguf', 10, 'ab'))).toBe(true);
	expect(sameFile(f('config.json', 10, null), f('config.json', 10, null))).toBe(true);
	expect(sameFile(f('a.gguf', 10, 'ab'), f('a.gguf', 10, 'cd'))).toBe(false);
	expect(sameFile(f('a.gguf', 10, 'ab'), f('a.gguf', 10, null))).toBe(false);
	expect(sameFile(f('a.gguf', 10, null), f('a.gguf', 11, null))).toBe(false);
	expect(sameFile(f('a.gguf', 0, null), f('a.gguf', 0, null))).toBe(false);
});
