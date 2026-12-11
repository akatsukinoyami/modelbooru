/** Chip colors. Full class names so Tailwind finds them. */
export const KIND_COLOR: Record<string, string> = {
	model: 'bg-violet-500/15 text-violet-300',
	lora: 'bg-pink-500/15 text-pink-300',
	vae: 'bg-cyan-500/15 text-cyan-300',
	embedding: 'bg-teal-500/15 text-teal-300',
	controlnet: 'bg-orange-500/15 text-orange-300',
	upscaler: 'bg-lime-500/15 text-lime-300',
	character: 'bg-amber-500/15 text-amber-300',
	lorebook: 'bg-yellow-500/15 text-yellow-200',
	other: 'bg-zinc-700/50 text-zinc-300'
};

export const STATUS_COLOR: Record<string, string> = {
	ready: 'bg-emerald-500/15 text-emerald-300',
	downloading: 'bg-sky-500/15 text-sky-300',
	paused: 'bg-amber-500/15 text-amber-300',
	error: 'bg-red-500/15 text-red-300',
	picking: 'bg-violet-500/15 text-violet-300',
	metadata: 'bg-zinc-700/50 text-zinc-300'
};
