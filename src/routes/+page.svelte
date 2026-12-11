<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, size } from '#lib/api.ts';
	import { progress } from '#lib/progress.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let link = $state('');
	let err = $state('');
	let busy = $state(false);

	async function act(f: () => Promise<{ id?: number; added?: number }>) {
		busy = true;
		err = '';
		try {
			const r = await f();
			if (r.id) goto(`/m/${r.id}`);
			else if (r.added !== undefined) err = `Found ${r.added} new folder(s).`;
		} catch (e) {
			err = (e as Error).message;
		} finally {
			busy = false;
		}
	}

	async function upload(e: Event) {
		const file = (e.target as HTMLInputElement).files?.[0];
		if (!file) return;
		let bin = '';
		for (const b of new Uint8Array(await file.arrayBuffer())) bin += String.fromCharCode(b);
		const torrent = btoa(bin);
		act(() => api('POST', '/api/models', { torrent, name: file.name }));
	}
</script>

<form class="row" onsubmit={(e) => (e.preventDefault(), act(() => api('POST', '/api/models', { link })))}>
	<input bind:value={link} placeholder="Hugging Face / ModelScope / Civitai / direct link / magnet" required aria-label="Model link" />
	<button disabled={busy}>Add</button>
	<label class="button">.torrent <input type="file" accept=".torrent" onchange={upload} hidden /></label>
	<button type="button" disabled={busy} onclick={() => act(() => api('POST', '/api/models', { scan: true }))}>Scan disk</button>
</form>
{#if err}<p class="error">{err}</p>{/if}

<form class="row" method="get">
	<input name="q" value={data.q} placeholder="Search: tags or title, -tag to exclude" aria-label="Search" />
	<button>Search</button>
</form>

<ul class="grid">
	{#each data.models as m (m.id)}
		{@const p = progress[m.id]}
		{@const hideCover = m.cover?.nsfw && data.nsfwMode === 'hide'}
		<li>
			<a href="/m/{m.id}">
				{#if m.cover && !hideCover}
					<img src="/files/{m.dir}/{m.cover.file}" alt="" class:nsfw-blur={m.cover.nsfw && data.nsfwMode === 'blur'} />
				{:else}
					<div class="noimg">{m.source}</div>
				{/if}
				<b>{m.title}</b>
			</a>
			<small>{p?.status ?? m.status}</small>
			{#if p && p.total && p.status !== 'ready'}
				<progress max={p.total} value={p.done}></progress>
				<small>{size(p.done)} / {size(p.total)}{p.speed ? ` · ${size(p.speed)}/s` : ''}</small>
			{/if}
			<small class="tags">{m.tags}</small>
		</li>
	{:else}
		<p>No models yet.</p>
	{/each}
</ul>

<style>
	.row {
		display: flex;
		gap: 0.5rem;
		margin-bottom: 0.75rem;
	}
	.row input:not([type='file']) {
		flex: 1;
	}
	.button {
		border: 1px solid #8888;
		padding: 0 0.6rem;
		border-radius: 3px;
		cursor: pointer;
		align-content: center;
	}
	.grid {
		list-style: none;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: 1rem;
	}
	li {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		overflow: hidden;
	}
	li a {
		color: inherit;
		text-decoration: none;
		overflow-wrap: anywhere;
	}
	img,
	.noimg {
		width: 100%;
		aspect-ratio: 1;
		object-fit: cover;
		border-radius: 4px;
		background: #8882;
		display: grid;
		place-items: center;
		overflow: hidden;
	}
	.tags {
		opacity: 0.6;
	}
	progress {
		width: 100%;
	}
</style>
