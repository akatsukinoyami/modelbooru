/** Kind decides the top folder: <kind>/<family>/<variant>. */
export const KINDS = ['model', 'lora', 'vae', 'embedding', 'controlnet', 'upscaler', 'character', 'lorebook', 'other'] as const;
export type Kind = (typeof KINDS)[number];

/** Safe single path segment. */
export const seg = (s: string) => s.replace(/[^\w.-]+/g, '_').replace(/^\.+/, '_').slice(0, 120) || '_';

// Format/quant suffixes that differ between builds of the same model
const FORMAT = /([-_.](gguf|ggml|mlx|awq|gptq|exl[23]|bnb|fp8|fp16|bf16|int[48]|\d+bit|\d+(\.\d+)?bpw|i1|imatrix|onnx|openvino|quantized|dwq|q\d\w*))+$/i;

/**
 * Family = the model all its quants and formats share, e.g. bartowski/google_gemma-3-12b-it-GGUF -> gemma-3-12b-it.
 * Uses base_model when the repo name contains it, else the repo name without format suffixes.
 */
export function familyOf(name: string, base?: unknown) {
	const own = name.replace(FORMAT, '').toLowerCase();
	const b = [base].flat().find((x): x is string => typeof x === 'string')?.split('/').pop()?.toLowerCase();
	return seg(b && own.includes(b) ? b : own);
}

const CIVITAI: Record<string, Kind> = {
	Checkpoint: 'model',
	LORA: 'lora',
	LoCon: 'lora',
	DoRA: 'lora',
	VAE: 'vae',
	TextualInversion: 'embedding',
	Controlnet: 'controlnet',
	Upscaler: 'upscaler'
};
export const civitaiKind = (type: string): Kind => CIVITAI[type] ?? 'other';
