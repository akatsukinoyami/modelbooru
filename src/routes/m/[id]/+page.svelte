<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { api, size } from '#lib/api.ts';
	import Bar from '#lib/Bar.svelte';
	import { KINDS } from '#lib/classify.ts';
	import { progress } from '#lib/progress.svelte.ts';
	import { isPickle } from '#lib/quant.ts';
	import { KIND_COLOR, STATUS_COLOR } from '#lib/ui.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const m = $derived(data.model);
	const p = $derived(progress[m.id]);
	const status = $derived(p?.status ?? m.status);

	const groups = $derived(Object.groupBy(data.files, (f) => f.quant));
	/** Picked file ids. A group checkbox only picks or clears all its files: each file has its own box too. */
	let picked = $state<Record<number, boolean>>({});
	// Preselect what the server selected (one-group repos, or the previous choice)
	$effect(() => {
		picked = Object.fromEntries(data.files.map((f) => [f.id, Boolean(f.selected)]));
	});
	const pickedIn = (files: typeof data.files) => files.filter((f) => picked[f.id]).length;
	/** Started files stay picked: more files can be added to a running or finished download. */
	const locked = (f: (typeof data.files)[number]) => Boolean(f.selected) && f.status !== 'new';
	const pickAll = (files: typeof data.files, on: boolean) => files.forEach((f) => locked(f) || (picked[f.id] = on));
	const need = $derived(data.files.filter((f) => picked[f.id] && !locked(f)).reduce((s, f) => s + f.size - f.done_bytes, 0));
	const canPick = $derived(status !== 'metadata');

	let notes = $state('');
	let tags = $state('');
	let place = $state({ kind: '', family: '', series: '', task: '' });
	$effect(() => {
		notes = m.notes;
		tags = m.tags;
		place = { kind: m.kind, family: m.family, series: m.series, task: m.task ?? '' };
	});
	const canMove = $derived(status === 'picking' || status === 'ready');
	const placeChanged = $derived(place.kind !== m.kind || place.family !== m.family || place.series !== m.series || place.task !== (m.task ?? ''));

	let err = $state('');
	let saved = $state('');
	async function act(f: () => Promise<unknown>, ok = '') {
		err = '';
		saved = '';
		try {
			await f();
			saved = ok;
		} catch (e) {
			err = (e as Error).message;
		}
	}
	const post = (body: unknown) => act(() => api('POST', `/api/models/${m.id}`, body));
	const start = () => act(async () => (await api('POST', `/api/models/${m.id}`, { action: 'start', fileIds: data.files.filter((f) => picked[f.id]).map((f) => f.id) }), await invalidateAll()));
	const del = () =>
		confirm(`Delete "${m.title}" and its files from disk?`) && act(async () => (await api('DELETE', `/api/models/${m.id}`), goto('/')));

	const images = $derived(((m.meta.images ?? []) as { file: string; nsfw: boolean }[]).filter((i) => !(i.nsfw && data.nsfwMode === 'hide')));
</script>

<svelte:head><title>{m.title} · modelBooru</title></svelte:head>

<nav class="mb-2 flex flex-wrap items-center gap-1 text-xs text-zinc-500">
	<a href="/?q=kind:{m.kind}">{m.kind}</a> / <a href="/?q=series:{m.series}">{m.series}</a> / <a href="/?q=family:{m.family}">{m.family}</a> / <span>{m.dir.split('/').pop()}</span>
</nav>

<div class="mb-4 flex flex-wrap items-start justify-between gap-4">
	<div class="min-w-0">
		<h1 class="text-2xl font-semibold break-all text-zinc-50">{m.title}</h1>
		<div class="mt-2 flex flex-wrap items-center gap-1.5">
			<span class="chip {STATUS_COLOR[status] ?? ''}">{status}</span>
			<span class="chip {KIND_COLOR[m.kind] ?? KIND_COLOR.other}">{m.kind}</span>
			{#if m.task}<span class="chip">{m.task}</span>{/if}
			<span class="chip">{m.source}</span>
			{#if m.meta.license}<span class="chip">license: {m.meta.license}</span>{/if}
			{#if m.meta.base_model}<span class="chip">base: {[m.meta.base_model].flat().join(', ')}</span>{/if}
			{#if m.revision}<span class="chip font-mono">{m.revision.slice(0, 12)}</span>{/if}
			{#if m.meta.url}<a class="chip text-violet-300" href={m.meta.url} target="_blank" rel="noreferrer">source ↗</a>{/if}
			{#each m.meta.mirrors ?? [] as x (x.url)}<a class="chip text-violet-300" href={x.url} target="_blank" rel="noreferrer" title={x.source === 'torrent' ? 'The same files as a torrent' : 'Files that match download from both sites'}>mirror: {x.source} ↗</a>{/each}
			{#if p?.seed}
				{@const s = p.seed}
				<span class="chip text-emerald-300" title="Other people download these files from you. Uploaded {size(s.uploaded)}.">
					↑ seeding {size(s.up)}/s · ratio {(s.uploaded / (s.size || 1)).toFixed(2)} / {s.target || '∞'} · {s.peers} peers
				</span>
			{/if}
		</div>
	</div>
	<div class="flex gap-2">
		{#if status === 'downloading'}<button class="btn" onclick={() => post({ action: 'pause' })}>Pause</button>{/if}
		{#if status === 'paused' || status === 'error'}<button class="btn btn-primary" onclick={() => post({ action: 'resume' })}>Resume</button>{/if}
		{#if p?.seed}<button class="btn" onclick={() => post({ action: 'unseed' })}>Stop seeding</button>{/if}
		<button class="btn btn-danger" onclick={del}>Delete</button>
	</div>
</div>

{#if p?.error ?? m.error}<p class="error mb-3">{p?.error ?? m.error}</p>{/if}
{#if err}<p class="error mb-3">{err}</p>{/if}
{#if p && p.total && status !== 'ready'}
	<div class="mb-4 flex items-center gap-3">
		<div class="max-w-md flex-1"><Bar value={p.done} max={p.total} /></div>
		<span class="text-xs text-zinc-400">{size(p.done)} / {size(p.total)}{p.speed ? ` · ${size(p.speed)}/s` : ''}</span>
	</div>
{/if}

<div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
	<div class="flex min-w-0 flex-col gap-4">
		{#if status === 'metadata'}
			<div class="panel text-zinc-400">Getting the torrent file list…</div>
		{:else if m.kind !== 'character' && m.kind !== 'lorebook'}
			<section class="panel">
				<div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
					<h2 class="mb-0">Files</h2>
					<span class="text-xs text-zinc-500">Free space: {size(data.free)}{#if need} · selected: {size(need)}{/if}</span>
				</div>
				<div class="flex flex-col divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800">
					{#each Object.entries(groups) as [quant, files] (quant)}
						{@const total = files!.reduce((s, f) => s + f.size, 0)}
						{@const n = pickedIn(files!)}
						<!-- open only on first render: an open={...} attribute closed the list again on every tick -->
						<details {@attach (d) => void (d.open = Object.keys(groups).length < 4)} class="group">
							<summary class="flex cursor-pointer items-center gap-3 bg-zinc-900 px-3 py-2 hover:bg-zinc-800/60 {n ? 'bg-violet-950/40' : ''}">
								<input
									type="checkbox"
									class="accent-violet-500"
									checked={n === files!.length}
									indeterminate={n > 0 && n < files!.length}
									onchange={(e) => pickAll(files!, e.currentTarget.checked)}
									disabled={!canPick || files!.every(locked)}
									aria-label="Download all of {quant}"
								/>
								<b class="font-mono text-zinc-100">{quant}</b>
								<span class="text-xs text-zinc-500">{n && n < files!.length ? `${n} of ` : ''}{files!.length} file(s)</span>
								<span class="ml-auto text-xs text-zinc-400">{size(total)}</span>
							</summary>
							<ul class="bg-zinc-950/50 px-3 py-1.5 text-xs">
								{#each files! as f (f.id)}
									<li class="flex items-center gap-2 py-0.5">
										<input type="checkbox" class="accent-violet-500" bind:checked={picked[f.id]} disabled={!canPick || locked(f)} aria-label="Download {f.name}" />
										{#if f.status === 'done'}
											<a class="break-all text-zinc-300" href="/files/{m.dir}/{f.name}?dl" title="Download from the server">{f.name}</a>
										{:else}
											<span class="break-all text-zinc-400">{f.name}</span>
										{/if}
										{#if f.mirrors}<span class="chip text-zinc-400" title="Downloads from {f.mirrors.split('\n').length + 1} sites at once">{f.mirrors.split('\n').length + 1} sites</span>{/if}
										{#if isPickle(f.name)}<span class="chip bg-red-500/15 text-red-300" title="Pickle files can run code when loaded">pickle</span>{/if}
										<span class="ml-auto whitespace-nowrap text-zinc-500">{size(f.size)} · {f.status}</span>
									</li>
								{/each}
							</ul>
						</details>
					{/each}
				</div>
				{#if status === 'picking' || need}
					<div class="mt-3 flex items-center gap-3">
						<button class="btn btn-primary" onclick={start} disabled={!need}>{status === 'picking' ? 'Download' : 'Download more'} {size(need)}</button>
						{#if need > data.free}<span class="error">Not enough disk space</span>{/if}
					</div>
				{/if}
			</section>
		{/if}

		{#if images.length}
			<section class="panel">
				<h2>Previews</h2>
				<div class="flex gap-2 overflow-x-auto">
					{#each images as img (img.file)}
						<img src="/files/{m.dir}/{img.file}" alt="" class="h-60 rounded-lg" class:nsfw-blur={img.nsfw && data.nsfwMode === 'blur'} />
					{/each}
				</div>
			</section>
		{/if}

		{#if data.descriptionHtml}
			<section class="panel p-0">
				<h2 class="px-4 pt-4">Description</h2>
				<!-- Third-party HTML: no allow-scripts, so nothing in it runs. allow-same-origin only lets us read its height. -->
				<iframe
					class="min-h-72 w-full rounded-b-xl"
					sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
					srcdoc={data.descriptionHtml}
					title="Description"
					onload={(e) => {
						const f = e.currentTarget as HTMLIFrameElement;
						f.style.height = `${f.contentDocument!.documentElement.scrollHeight + 20}px`;
					}}
				></iframe>
			</section>
		{/if}
	</div>

	<aside class="flex flex-col gap-4">
		{#if m.meta.trigger_words?.length}
			<section class="panel">
				<h2>Trigger words</h2>
				<code class="block rounded-lg bg-zinc-950 p-2 text-xs break-words text-amber-200">{m.meta.trigger_words.join(', ')}</code>
			</section>
		{/if}

		<form class="panel flex flex-col gap-3" onsubmit={(e) => (e.preventDefault(), act(() => api('PATCH', `/api/models/${m.id}`, place), 'Moved'))}>
			<h2 class="mb-0">Place on disk</h2>
			<label class="flex flex-col gap-1 text-xs text-zinc-400">
				Kind
				<select class="input" bind:value={place.kind}>
					{#each KINDS as k (k)}<option value={k}>{k}</option>{/each}
				</select>
			</label>
			<label class="flex flex-col gap-1 text-xs text-zinc-400">
				Series
				<input class="input" bind:value={place.series} list="series" placeholder="empty: guess from the family" />
			</label>
			<label class="flex flex-col gap-1 text-xs text-zinc-400">
				Family
				<input class="input" bind:value={place.family} list="families" required />
			</label>
			<label class="flex flex-col gap-1 text-xs text-zinc-400">
				Task
				<input class="input" bind:value={place.task} list="tasks" placeholder="text-generation, text-to-image…" />
			</label>
			<datalist id="families">{#each data.families as f (f)}<option value={f}></option>{/each}</datalist>
			<datalist id="series">{#each data.series as s (s)}<option value={s}></option>{/each}</datalist>
			<datalist id="tasks">{#each data.tasks as t (t)}<option value={t}></option>{/each}</datalist>
			<code class="text-xs break-all text-zinc-500">{m.dir}</code>
			<div class="flex items-center gap-3">
				<button class="btn" disabled={!placeChanged || !canMove}>Save</button>
				{#if !canMove}<span class="text-xs text-zinc-500">Can move before or after the download</span>{/if}
				{#if saved === 'Moved'}<span class="text-xs text-emerald-400">Saved</span>{/if}
			</div>
			{#if m.source === 'torrent' && status === 'ready'}<p class="text-xs text-zinc-500">Moving a torrent stops seeding.</p>{/if}
		</form>

		<form class="panel flex flex-col gap-3" onsubmit={(e) => (e.preventDefault(), act(() => api('PATCH', `/api/models/${m.id}`, { notes, tags }), 'Notes'))}>
			<h2 class="mb-0">Notes and tags</h2>
			<input class="input" bind:value={tags} placeholder="tags, separated by spaces" aria-label="Tags" />
			<textarea class="input" bind:value={notes} rows="4" placeholder="Your notes" aria-label="Notes"></textarea>
			<div class="flex items-center gap-3">
				<button class="btn">Save</button>
				{#if saved === 'Notes'}<span class="text-xs text-emerald-400">Saved</span>{/if}
			</div>
		</form>
	</aside>
</div>
