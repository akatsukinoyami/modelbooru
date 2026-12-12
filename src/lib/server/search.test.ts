import { expect, test } from 'bun:test';
import { merge } from './search';

test('same repo on two sites is one hit', () => {
	const row = (id: string, source: 'hf' | 'modelscope', downloads: number) => ({ id, task: null, downloads, likes: 1, source, url: `${source}/${id}` });
	const hits = merge([row('Qwen/Qwen3-8B', 'hf', 5), row('qwen/qwen3-8b', 'modelscope', 9), row('a/b', 'hf', 100)], new Set(['a/b']));
	expect(hits.map((h) => [h.id, h.downloads, h.links.length, h.added])).toEqual([
		['a/b', 100, 1, true],
		['Qwen/Qwen3-8B', 14, 2, false]
	]);
});
