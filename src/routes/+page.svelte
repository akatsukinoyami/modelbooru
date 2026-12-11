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
	const families = $derived(Object.entries(Object.groupBy(data.models, (m) => m.family)));

	let msg = $state('');
	async function scan() {
		msg = 'Scanning…';
		msg = await api('POST', '/api/models', { scan: true }).then(
			(r) => `Found ${r.added} new folder(s).`,
			(e) => e.message
		);
	}
</script>

<div class="flex gap-6">
	<aside class="hidden w-56 shrink-0 md:block">
		<div class="sticky top-20 flex max-h-[calc(100vh-6rem)] flex-col gap-5 overflow-y-auto pb-4">
			{#each [['Kind', 'kind'], ['Task', 'task'], ['Family', 'family']] as const as [label, field] (field)}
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
				<button class="btn w-full" onclick={scan} title="Add folders <kind>/<family>/<name> that you copied to the disk yourself">Scan disk</button>
				{#if msg}<p class="mt-2 text-xs text-zinc-400">{msg}</p>{/if}
			</section>
		</div>
	</aside>

	<div class="min-w-0 flex-1">
		<form method="get" class="mb-5 flex gap-2">
			<input class="input" name="q" value={data.q} placeholder="Search tags or title · -tag excludes · kind:lora family:gemma-3-12b-it task:text-to-image" aria-label="Search" />
			<button class="btn">Search</button>
		</form>

		{#each families as [family, models] (family)}
			<section class="mb-8">
				<h2 class="flex items-baseline gap-2">
					<a href={toggle(`family:${family}`)} class="normal-case">{family}</a>
					<span class="font-normal text-zinc-600">{models!.length}</span>
				</h2>
				<ul class="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-4">
					{#each models! as m (m.id)}
						{@const p = progress[m.id]}
						{@const status = p?.status ?? m.status}
						{@const hideCover = m.cover?.nsfw && data.nsfwMode === 'hide'}
						<li class="group overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 transition hover:border-zinc-600">
							<a href="/m/{m.id}" class="block text-zinc-200 hover:text-zinc-50">
								<div class="relative aspect-[4/3] overflow-hidden bg-gradient-to-br from-zinc-800 to-zinc-900">
									{#if m.cover && !hideCover}
										<img
											src="/files/{m.dir}/{m.cover.file}"
											alt=""
											loading="lazy"
											class="h-full w-full object-cover transition group-hover:scale-105"
											class:nsfw-blur={m.cover.nsfw && data.nsfwMode === 'blur'}
										/>
									{:else}
										<div class="grid h-full place-items-center text-3xl font-black tracking-tight text-zinc-700 uppercase">{m.kind}</div>
									{/if}
									{#if status !== 'ready'}
										<span class="chip absolute top-2 left-2 backdrop-blur {STATUS_COLOR[status] ?? ''}">{status}</span>
									{/if}
								</div>
								<div class="flex flex-col gap-1.5 p-3">
									<b class="line-clamp-2 text-sm leading-snug font-medium break-words">{m.title}</b>
									<div class="flex flex-wrap gap-1">
										<span class="chip {KIND_COLOR[m.kind] ?? KIND_COLOR.other}">{m.kind}</span>
										{#if m.task}<span class="chip">{m.task}</span>{/if}
										<span class="chip text-zinc-500">{m.source}</span>
									</div>
									{#if p && p.total && status !== 'ready'}
										<Bar value={p.done} max={p.total} />
										<small class="text-xs text-zinc-400">{size(p.done)} / {size(p.total)}{p.speed ? ` · ${size(p.speed)}/s` : ''}</small>
									{/if}
								</div>
							</a>
						</li>
					{/each}
				</ul>
			</section>
		{:else}
			<div class="panel py-16 text-center text-zinc-400">
				{data.q ? 'Nothing found.' : 'No models yet. Paste a link at the top.'}
			</div>
		{/each}
	</div>
</div>
