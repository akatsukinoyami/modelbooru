import { expect, test } from 'bun:test';
import { quantOf } from './quant';

test.each([
	['Llama-3.2-3B-Instruct-Q4_K_M.gguf', 'Q4_K_M'],
	['Qwen2.5-7B-Instruct-IQ2_XS.gguf', 'IQ2_XS'],
	['Q8_0/model-Q8_0-00001-of-00002.gguf', 'Q8_0'],
	['model-Q8_0-00002-of-00002.gguf', 'Q8_0'],
	['gemma-2-9b-it-f16.gguf', 'F16'],
	['model.Q5_K_S.gguf', 'Q5_K_S'],
	['Meta-Llama-3.1-8B-Q4_0_4_4.gguf', 'Q4_0_4_4'],
	['Qwen3-30B-A3B-UD-Q4_K_XL.gguf', 'UD-Q4_K_XL'],
	['flux1-dev-fp8.safetensors', 'FP8'],
	['mmproj-model-f16.gguf', 'mmproj F16'],
	['mmproj-BF16.gguf', 'mmproj BF16'],
	['mmproj.gguf', 'mmproj'],
	['Qwen2-VL-7B.gguf', 'Qwen2-VL-7B'],
	['sub/Qwen4-35B-Mix-31G-00001-of-00002.gguf', 'Qwen4-35B-Mix-31G'],
	['config.json', 'other'],
	['model-00001-of-00004.safetensors', 'other']
])('%s -> %s', (name, quant) => expect(quantOf(name)).toBe(quant));
