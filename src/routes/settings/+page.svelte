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

<h1>Settings</h1>
<form onsubmit={save}>
	<label>Download speed limit, Mbit/s (0 = no limit) <input type="number" min="0" bind:value={s.speedLimitMbit} /></label>
	<label>Downloads at the same time <input type="number" min="1" bind:value={s.maxConcurrent} /></label>
	<label>Torrent seed ratio (new torrents) <input type="number" min="0" step="0.1" bind:value={s.seedRatio} /></label>
	<label
		>NSFW previews
		<select bind:value={s.nsfwMode}>
			<option value="hide">Hide</option>
			<option value="blur">Blur</option>
			<option value="show">Show</option>
		</select>
	</label>
	<button>Save</button>
	{#if msg}<p>{msg}</p>{/if}
</form>

<style>
	form {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		max-width: 400px;
	}
	label {
		display: flex;
		flex-direction: column;
	}
	button {
		align-self: start;
	}
</style>
