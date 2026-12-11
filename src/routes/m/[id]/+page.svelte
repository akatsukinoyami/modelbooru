<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, size } from '#lib/api.ts';
	import { progress } from '#lib/progress.svelte.ts';
	import { isPickle } from '#lib/quant.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const m = $derived(data.model);
	const p = $derived(progress[m.id]);
	const status = $derived(p?.status ?? m.status);

	const groups = $derived(Object.groupBy(data.files, (f) => f.quant));
	let picked = $state<Record<string, boolean>>({});
	// Preselect what the server selected (one-group repos, or the previous choice)
	$effect(() => {
		picked = Object.fromEntries(Object.entries(groups).map(([q, fs]) => [q, fs!.some((f) => f.selected)]));
	});
	const need = $derived(data.files.filter((f) => picked[f.quant] && f.status !== 'done').reduce((s, f) => s + f.size - f.done_bytes, 0));

	let notes = $state('');
	let tags = $state('');
	$effect(() => {
		notes = m.notes;
		tags = m.tags;
	});

	let err = $state('');
	async function act(f: () => Promise<unknown>) {
		err = '';
		try {
			await f();
		} catch (e) {
			err = (e as Error).message;
		}
	}
	const start = () =>
		act(() => api('POST', `/api/models/${m.id}`, { action: 'start', fileIds: data.files.filter((f) => picked[f.quant]).map((f) => f.id) }));
	const del = () =>
		confirm(`Delete "${m.title}" and its files from disk?`) && act(async () => (await api('DELETE', `/api/models/${m.id}`), goto('/')));

	const images = $derived(((m.meta.images ?? []) as { file: string; nsfw: boolean }[]).filter((i) => !(i.nsfw && data.nsfwMode === 'hide')));
</script>

<h1>{m.title}</h1>
<p>
	<b>{status}</b> · {m.source}
	{#if m.meta.url}· <a href={m.meta.url} target="_blank" rel="noreferrer">source</a>{/if}
	{#if m.meta.license}· license: {m.meta.license}{/if}
	{#if m.meta.base_model}· base: {[m.meta.base_model].flat().join(', ')}{/if}
	{#if m.revision}· rev: <code>{m.revision.slice(0, 12)}</code>{/if}
</p>
{#if m.meta.trigger_words?.length}<p>Trigger words: <code>{m.meta.trigger_words.join(', ')}</code></p>{/if}
{#if p?.error ?? m.error}<p class="error">{p?.error ?? m.error}</p>{/if}
{#if err}<p class="error">{err}</p>{/if}

{#if p && p.total && status !== 'ready'}
	<progress max={p.total} value={p.done}></progress>
	{size(p.done)} / {size(p.total)}{p.speed ? ` · ${size(p.speed)}/s` : ''}
{/if}

<div class="actions">
	{#if status === 'downloading'}<button onclick={() => act(() => api('POST', `/api/models/${m.id}`, { action: 'pause' }))}>Pause</button>{/if}
	{#if status === 'paused' || status === 'error'}<button onclick={() => act(() => api('POST', `/api/models/${m.id}`, { action: 'resume' }))}>Resume</button>{/if}
	<button onclick={del}>Delete</button>
</div>

{#if status === 'metadata'}
	<p>Getting the torrent file list…</p>
{:else}
	<h2>Files</h2>
	<p>Free space: {size(data.free)}{#if status === 'picking'} · selected: {size(need)}{/if}</p>
	{#each Object.entries(groups) as [quant, files] (quant)}
		{@const total = files!.reduce((s, f) => s + f.size, 0)}
		<details open={Object.keys(groups).length < 4}>
			<summary>
				<label>
					<input type="checkbox" bind:checked={picked[quant]} disabled={status !== 'picking'} />
					<b>{quant}</b> · {files!.length} file(s) · {size(total)}
				</label>
			</summary>
			<ul>
				{#each files! as f (f.id)}
					<li>
						{#if f.status === 'done'}
							<a href="/files/{m.dir}/{f.name}?dl">{f.name}</a>
						{:else}
							{f.name}
						{/if}
						· {size(f.size)} · {f.status}
						{#if isPickle(f.name)}<span class="error" title="Pickle files can run code when loaded">⚠ pickle</span>{/if}
					</li>
				{/each}
			</ul>
		</details>
	{/each}
	{#if status === 'picking'}
		<button onclick={start} disabled={!need}>Download {size(need)}</button>
		{#if need > data.free}<span class="error">Not enough disk space</span>{/if}
	{/if}
{/if}

<h2>Notes and tags</h2>
<form onsubmit={(e) => (e.preventDefault(), act(() => api('PATCH', `/api/models/${m.id}`, { notes, tags })))}>
	<input bind:value={tags} placeholder="tags, separated by spaces" aria-label="Tags" />
	<textarea bind:value={notes} rows="4" placeholder="Your notes" aria-label="Notes"></textarea>
	<button>Save</button>
</form>

{#if images.length}
	<h2>Previews</h2>
	<div class="images">
		{#each images as img (img.file)}
			<img src="/files/{m.dir}/{img.file}" alt="" class:nsfw-blur={img.nsfw && data.nsfwMode === 'blur'} />
		{/each}
	</div>
{/if}

{#if data.descriptionHtml}
	<h2>Description</h2>
	<!-- Third-party HTML: no allow-scripts, so nothing in it runs. allow-same-origin only lets us read its height. -->
	<iframe
		sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
		srcdoc={data.descriptionHtml}
		title="Description"
		onload={(e) => {
			const f = e.currentTarget as HTMLIFrameElement;
			f.style.height = `${f.contentDocument!.documentElement.scrollHeight + 20}px`;
		}}
	></iframe>
{/if}

<style>
	h1 {
		overflow-wrap: anywhere;
	}
	.actions {
		display: flex;
		gap: 0.5rem;
		margin: 0.5rem 0;
	}
	progress {
		width: 300px;
	}
	ul {
		margin: 0.25rem 0 0.75rem;
		overflow-wrap: anywhere;
	}
	form {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		max-width: 600px;
	}
	form button {
		align-self: start;
	}
	.images {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.images img {
		height: 240px;
		border-radius: 4px;
	}
	iframe {
		width: 100%;
		min-height: 300px;
		border: 1px solid #8884;
		background: white;
	}
</style>
