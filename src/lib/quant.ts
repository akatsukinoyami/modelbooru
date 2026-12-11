const QUANT = /(?:^|[-_./])((?:UD-)?[IT]?Q\d(?:_[A-Z0-9]+)*|BF16|FP16|FP32|FP8|F16|F32)(?=[-_./]|$)/i;

/** Group label for a file: its quant ("Q4_K_M"), "mmproj F16", a GGUF's own name, or "other". Split parts of one quant share a label. */
export function quantOf(name: string): string {
	const q = name.match(QUANT)?.[1].toUpperCase();
	if (/mmproj/i.test(name)) return q ? `mmproj ${q}` : 'mmproj';
	// a GGUF is one whole model (or LoRA) by itself: never mix it into "other"
	return q ?? name.match(/([^/]+?)(?:-\d{5}-of-\d{5})?\.gguf$/i)?.[1] ?? 'other';
}

/** Pickle formats can run code when loaded. */
export const isPickle = (name: string) => /\.(bin|pt|pth|ckpt|pkl)$/i.test(name);
