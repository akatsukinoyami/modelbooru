<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '#lib/api.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let picked = $state<Record<string, boolean>>({});
	let busy = $state('');
	let errs = $state<string[]>([]);
	const chosen = $derived(data.hits.filter((h) => picked[h.id]));

	/** Each site of a repo in turn: the first adds the model, the next ones become its mirrors. */
	async function addPicked() {
		errs = [];
		for (const [i, h] of chosen.entries()) {
			busy = `Adding ${i + 1} / ${chosen.length}…`;
			for (const l of h.links) await api('POST', '/api/models', { link: l.url }).catch((e) => errs.push(`${h.id} (${l.source}): ${e.message}`));
		}
		busy = '';
		picked = {};
		if (!errs.length) goto('/');
	}
</script>

<div class="mb-3 flex flex-wrap items-center justify-between gap-3">
	<h1 class="text-lg font-semibold text-zinc-50">Search: {data.q}</h1>
	<button class="btn btn-primary" disabled={!chosen.length || !!busy} onclick={addPicked}>{busy || `Add selected (${chosen.length})`}</button>
</div>
{#each [...data.errors, ...errs] as e (e)}<p class="error mb-2">{e}</p>{/each}

{#if data.hits.length}
	<ul class="flex flex-col gap-1">
		{#each data.hits as h (h.id)}
			<li>
				<label class="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-zinc-800/70 {h.added ? 'opacity-50' : ''}">
					<input type="checkbox" bind:checked={picked[h.id]} disabled={h.added} />
					<span class="flex shrink-0 gap-1">
						{#each h.links as l (l.source)}
							<a href={l.url} target="_blank" rel="noreferrer" title="Open on {l.source}"><img src="/icons/site/{l.source}" alt={l.source} class="size-4" /></a>
						{/each}
					</span>
					<span class="min-w-0 flex-1 truncate text-zinc-100">{h.id}</span>
					{#if h.added}<span class="chip">added</span>{/if}
					{#if h.task}<span class="chip hidden sm:inline">{h.task}</span>{/if}
					<small class="w-36 shrink-0 text-right text-zinc-400">⬇ {h.downloads.toLocaleString()} · ♥ {h.likes}</small>
				</label>
			</li>
		{/each}
	</ul>
{:else if data.q && !data.errors.length}
	<p class="text-zinc-400">Nothing found.</p>
{/if}
