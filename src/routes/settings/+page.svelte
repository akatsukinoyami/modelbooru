<script lang="ts">
	import { api } from '#lib/api.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	// svelte-ignore state_referenced_locally
	let s = $state({ ...data.settings }); // editable copy of the loaded settings
	let msg = $state('');

	async function save(e: SubmitEvent) {
		e.preventDefault();
		try {
			await api('PUT', '/api/settings', s);
			msg = 'Saved';
		} catch (err) {
			msg = (err as Error).message;
		}
	}
</script>

<div class="mx-auto max-w-lg">
	<h1 class="mb-4 text-xl font-semibold text-zinc-50">Settings</h1>
	<form class="panel flex flex-col gap-4" onsubmit={save}>
		<label class="flex flex-col gap-1">
			<span>Download speed limit, Mbit/s <span class="text-zinc-500">(0 = no limit)</span></span>
			<input class="input" type="number" min="0" bind:value={s.speedLimitMbit} />
		</label>
		<label class="flex flex-col gap-1">
			<span>Downloads at the same time</span>
			<input class="input" type="number" min="1" bind:value={s.maxConcurrent} />
		</label>
		<label class="flex flex-col gap-1">
			<span>Torrent seed ratio <span class="text-zinc-500">(new torrents)</span></span>
			<input class="input" type="number" min="0" step="0.1" bind:value={s.seedRatio} />
		</label>
		<label class="flex flex-col gap-1">
			<span>NSFW previews</span>
			<select class="input" bind:value={s.nsfwMode}>
				<option value="hide">Hide</option>
				<option value="blur">Blur</option>
				<option value="show">Show</option>
			</select>
		</label>
		<div class="flex items-center gap-3">
			<button class="btn btn-primary">Save</button>
			{#if msg}<span class="text-zinc-400">{msg}</span>{/if}
		</div>
	</form>
</div>
