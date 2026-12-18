<script lang="ts">
	import { api, size } from '#lib/api.ts';
	import Bar from '#lib/Bar.svelte';
	import { progress } from '#lib/progress.svelte.ts';
	import { KIND_COLOR, STATUS_COLOR } from '#lib/ui.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const terms = $derived(data.q.toLowerCase().split(/\s+/).filter(Boolean));
	/** Search link that adds the term (replacing the same field), or removes it when it is already there. */
	const toggle = (term: string) => {
		const next = terms.includes(term) ? terms.filter((t) => t !== term) : [...terms.filter((t) => !t.startsWith(term.split(':')[0] + ':')), term];
		return next.length ? `/?q=${encodeURIComponent(next.join(' '))}` : '/';
	};
	const groups = $derived(
		Object.entries(Object.groupBy(data.models, (m) => m.series)).map(([series, ms]) => [series, Object.entries(Object.groupBy(ms!, (m) => m.family))] as const)
	);

	// svelte-ignore state_referenced_locally -- only the first value: the buttons own it after that
	let view = $state(data.view);
	function setView(v: 'rows' | 'table') {
		view = v;
		document.cookie = `view=${v}; path=/; max-age=31536000; samesite=lax`;
	}

	const SITE_ICON: Record<string, string> = { torrent: '🧲', url: '🔗', upload: '⬆', local: '📁' };
	type M = (typeof data.models)[number];
	const avatarSrc = (m: M) => (m.author && (m.source === 'hf' || m.source === 'civitai') ? `/icons/${m.source}/${encodeURIComponent(m.author)}` : null);

	let msg = $state('');
	async function scan() {
		msg = 'Scanning…';
		msg = await api('POST', '/api/models', { scan: true }).then(
			(r) => `Found ${r.added} new folder(s).`,
			(e) => e.message
		);
	}
</script>

{#snippet avatar(m: M)}
	{@const src = avatarSrc(m)}
	<span class="relative grid size-10 shrink-0 place-items-center rounded-lg bg-zinc-800 text-sm font-bold text-zinc-400 uppercase">
		{(m.author ?? m.name).slice(0, 1)}
		{#if src}<img {src} alt="" loading="lazy" class="absolute inset-0 size-full rounded-lg object-cover" onerror={(e) => e.currentTarget.remove()} />{/if}
		<span class="absolute -right-1 -bottom-1 flex gap-px rounded bg-zinc-950" title={m.sources.join(' + ')}>
			{#each m.sources as s (s)}
				<span class="grid size-4 place-items-center text-[10px] leading-none">
					{#if SITE_ICON[s]}{SITE_ICON[s]}{:else}<img src="/icons/site/{s}" alt={s} class="size-3" />{/if}
				</span>
			{/each}
		</span>
	</span>
{/snippet}

{#snippet cover(m: M)}
	{#if m.cover && !(m.cover.nsfw && data.nsfwMode === 'hide')}
		<span class="size-12 shrink-0 overflow-hidden rounded-md">
			<img src="/files/{m.dir}/{m.cover.file}" alt="" loading="lazy" class="size-full object-cover" class:nsfw-blur={m.cover.nsfw && data.nsfwMode === 'blur'} />
		</span>
	{/if}
{/snippet}

{#snippet bar(p: (typeof progress)[number] | undefined, status: string)}
	{#if p && p.total && status !== 'ready'}
		<div class="mt-1 flex items-center gap-2 text-xs text-zinc-400">
			<div class="flex-1"><Bar value={p.done} max={p.total} /></div>
			<small>{size(p.done)} / {size(p.total)}{p.speed ? ` · ${size(p.speed)}/s` : ''}</small>
		</div>
	{/if}
{/snippet}

<div class="flex gap-6">
	<aside class="hidden w-56 shrink-0 md:block">
		<div class="sticky top-20 flex max-h-[calc(100vh-6rem)] flex-col gap-5 overflow-y-auto pb-4">
			{#each [['Kind', 'kind'], ['Task', 'task'], ['Series', 'series'], ['Family', 'family']] as const as [label, field] (field)}
				{#if data.facets[field].length}
					<section>
						<h2>{label}</h2>
						<ul class="flex flex-col gap-0.5">
							{#each data.facets[field] as f (f.value)}
								{@const term = `${field}:${f.value}`}
								<li>
									<a
										href={toggle(term)}
										class="flex items-center justify-between gap-2 rounded-md px-2 py-1 {terms.includes(term) ? 'bg-violet-600/20 text-violet-200' : 'text-zinc-300 hover:bg-zinc-800/70'}"
									>
										<span class="truncate">{f.value}</span><span class="text-xs text-zinc-500">{f.n}</span>
									</a>
								</li>
							{/each}
						</ul>
					</section>
				{/if}
			{/each}
			<section>
				<button class="btn w-full" onclick={scan} title="Add folders <kind>/<series>/<family>/<name> that you copied to the disk yourself">Scan disk</button>
				{#if msg}<p class="mt-2 text-xs text-zinc-400">{msg}</p>{/if}
			</section>
		</div>
	</aside>

	<div class="min-w-0 flex-1">
		<div class="mb-5 flex gap-2">
			<form method="get" class="flex flex-1 gap-2">
				<input class="input" name="q" value={data.q} placeholder="Search tags or title · -tag excludes · kind:lora series:gemma family:gemma-3-12b-it task:text-to-image" aria-label="Search" />
				<button class="btn">Search</button>
			</form>
			<div class="flex" role="group" aria-label="View">
				{#each [['rows', 'Rows'], ['table', 'Table']] as const as [v, label] (v)}
					<button class="btn {view === v ? 'bg-zinc-700 text-zinc-50' : ''} {v === 'rows' ? 'rounded-r-none' : 'rounded-l-none border-l-0'}" aria-pressed={view === v} onclick={() => setView(v)}>{label}</button>
				{/each}
			</div>
		</div>

		{#snippet groupName(field: 'series' | 'family', value: string, n: number)}
			<a href={toggle(`${field}:${value}`)} class="normal-case">{value}</a>
			<span class="font-normal text-zinc-600">{n}</span>
		{/snippet}
		{#if !groups.length}
			<div class="panel py-16 text-center text-zinc-400">
				{data.q ? 'Nothing found.' : 'No models yet. Paste a link at the top.'}
			</div>
		{:else if view === 'rows'}
			{#each groups as [series, families] (series)}
			<section class="mb-8">
				<h2 class="flex items-baseline gap-2 text-base text-zinc-200">{@render groupName('series', series, families.reduce((n, [, ms]) => n + ms!.length, 0))}</h2>
			{#each families as [family, models] (family)}
				<section class="mb-6 border-l border-zinc-800 pl-3">
					<h3 class="mb-2 flex items-baseline gap-2 text-xs font-semibold text-zinc-400 uppercase">{@render groupName('family', family, models!.length)}</h3>
					<ul class="grid gap-2 lg:grid-cols-2">
						{#each models! as m (m.id)}
							{@const p = progress[m.id]}
							{@const status = p?.status ?? m.status}
							<li>
								<a href="/m/{m.id}" class="flex items-center gap-3 rounded-lg border border-zinc-800 bg-zinc-900 p-2.5 text-zinc-200 transition hover:border-zinc-600 hover:text-zinc-50">
									{@render avatar(m)}
									<div class="flex min-w-0 flex-1 flex-col gap-1">
										<b class="truncate text-sm font-medium" title={m.title}>{m.name}</b>
										<div class="flex flex-wrap items-center gap-1 text-xs text-zinc-500">
											<span class="chip {KIND_COLOR[m.kind] ?? KIND_COLOR.other}">{m.kind}</span>
											{#if m.task}<span class="chip">{m.task}</span>{/if}
											{#if status !== 'ready'}<span class="chip {STATUS_COLOR[status] ?? ''}">{status}</span>{/if}
											{#if p?.seed}<span class="chip text-emerald-300" title="Seeding">↑</span>{/if}
											{#if m.author}<span class="truncate">{m.author}</span>{/if}
										</div>
										{@render bar(p, status)}
									</div>
									{@render cover(m)}
								</a>
							</li>
						{/each}
					</ul>
				</section>
			{/each}
			</section>
			{/each}
		{:else}
			<div class="overflow-x-auto rounded-lg border border-zinc-800">
				<table class="w-full text-sm">
					<thead class="bg-zinc-900 text-left text-xs text-zinc-500 uppercase">
						<tr><th class="w-14 p-2"></th><th class="p-2">Name</th><th class="p-2">Author</th><th class="p-2">Kind</th><th class="p-2">Task</th><th class="w-48 p-2">Status</th></tr>
					</thead>
					{#each groups as [series, families] (series)}
					<tbody>
						<tr class="border-t border-zinc-700 bg-zinc-900"><th colspan="6" class="p-2 text-left"><h2 class="mb-0 flex items-baseline gap-2">{@render groupName('series', series, families.reduce((n, [, ms]) => n + ms!.length, 0))}</h2></th></tr>
					</tbody>
					{#each families as [family, models] (family)}
						<tbody>
							<tr class="border-t border-zinc-800 bg-zinc-900/60"><th colspan="6" class="p-2 pl-6 text-left"><h3 class="flex items-baseline gap-2 text-xs font-semibold text-zinc-400 uppercase">{@render groupName('family', family, models!.length)}</h3></th></tr>
							{#each models! as m (m.id)}
								{@const p = progress[m.id]}
								{@const status = p?.status ?? m.status}
								<tr class="border-t border-zinc-800 hover:bg-zinc-900">
									<td class="p-2">{@render avatar(m)}</td>
									<td class="max-w-md p-2"><a href="/m/{m.id}" class="block truncate text-zinc-200 hover:text-zinc-50" title={m.title}>{m.name}</a></td>
									<td class="p-2 whitespace-nowrap text-zinc-400">{m.author ?? ''}</td>
									<td class="p-2"><span class="chip {KIND_COLOR[m.kind] ?? KIND_COLOR.other}">{m.kind}</span></td>
									<td class="p-2 whitespace-nowrap text-zinc-400">{m.task ?? ''}</td>
									<td class="p-2"><span class="chip {STATUS_COLOR[status] ?? ''}">{status}</span>{#if p?.seed}<span class="chip ml-1 text-emerald-300" title="Seeding">↑</span>{/if}{@render bar(p, status)}</td>
								</tr>
							{/each}
						</tbody>
					{/each}
					{/each}
				</table>
			</div>
		{/if}
	</div>
</div>
