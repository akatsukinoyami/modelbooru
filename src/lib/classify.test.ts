import { expect, test } from 'bun:test';
import { civitaiKind, familyOf, seriesOf } from './classify.ts';

test('familyOf joins quants and formats of one model', () => {
	expect(familyOf('google_gemma-3-12b-it-GGUF', 'google/gemma-3-12b-it')).toBe('gemma-3-12b-it');
	expect(familyOf('gemma-3-12b-it-GGUF', ['google/gemma-3-12b-it'])).toBe('gemma-3-12b-it');
	expect(familyOf('gemma-3-12b-it-4bit')).toBe('gemma-3-12b-it');
	expect(familyOf('gemma-3-12b-it')).toBe('gemma-3-12b-it');
	expect(familyOf('Meta-Llama-3.1-8B-Instruct-AWQ-INT4')).toBe('meta-llama-3.1-8b-instruct');
	expect(familyOf('Qwen3-0.6B-GGUF', 'Qwen/Qwen3-0.6B')).toBe('qwen3-0.6b');
	expect(familyOf('Mistral-7B-v0.3-exl2-6.5bpw')).toBe('mistral-7b-v0.3');
});

test('familyOf ignores a base model of another family', () => {
	expect(familyOf('my-finetune-GGUF', 'meta-llama/Llama-3.1-8B')).toBe('my-finetune');
});

test('civitaiKind', () => {
	expect(civitaiKind('LORA')).toBe('lora');
	expect(civitaiKind('Checkpoint')).toBe('model');
	expect(civitaiKind('Workflows')).toBe('other');
});

test('seriesOf takes the base model first, else the family', () => {
	expect(seriesOf('qwen3-0.6b')).toBe('qwen');
	expect(seriesOf('sdxl_1.0')).toBe('sdxl');
	expect(seriesOf('meromero-12b', ['google/gemma-3-12b-it'])).toBe('gemma');
	expect(seriesOf('rpbizkit-gemma4-v2-26b-a4b')).toBe('gemma');
	expect(seriesOf('qwen4-35b-a3b', 'OS-Software/Swift-Qwen4-35B-A3B')).toBe('qwen');
	expect(seriesOf('my-mix', ['Naphula/Goetia-26B', 'google/gemma-4-26B-A4B-it'])).toBe('gemma');
	expect(seriesOf('meta-llama-3.1-8b-instruct')).toBe('llama');
	expect(seriesOf('dolphin-7b')).toBe('dolphin');
	expect(seriesOf('1.5_custom')).toBe('1.5_custom');
});
