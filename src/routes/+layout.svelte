<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, size } from '#lib/api.ts';
	import { listen, progress } from '#lib/progress.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	onMount(listen);
	const down = $derived(Object.values(progress).reduce((s, p) => s + p.speed, 0));
	const up = $derived(Object.values(progress).reduce((s, p) => s + (p.seed?.up ?? 0), 0));

	let link = $state('');
	let err = $state('');
	let busy = $state(false);

	async function add(body: unknown) {
		busy = true;
		err = '';
		try {
			const r = await api('POST', '/api/models', body);
			link = '';
			goto(`/m/${r.id}`);
		} catch (e) {
			err = (e as Error).message;
		} finally {
			busy = false;
		}
	}

	async function upload(e: Event) {
		const input = e.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		let bin = '';
		for (const b of new Uint8Array(await file.arrayBuffer())) bin += String.fromCharCode(b);
		input.value = '';
		add({ file: btoa(bin), name: file.name });
	}
</script>

<svelte:head>
	<title>modelBooru</title>
</svelte:head>

<header class="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/85 backdrop-blur">
	<div class="mx-auto flex max-w-screen-2xl flex-wrap items-center gap-3 px-4 py-2.5">
		<a href="/" class="text-base font-bold tracking-tight text-zinc-50">model<span class="text-violet-400">Booru</span></a>
		<form class="flex min-w-72 flex-1 gap-2" onsubmit={(e) => (e.preventDefault(), /^(https?|magnet):/i.test(link.trim()) ? add({ link }) : goto(`/search?q=${encodeURIComponent(link.trim())}`))}>
			<input class="input" bind:value={link} placeholder="Search Hugging Face + ModelScope, or paste a link / magnet" required aria-label="Model link" />
			<button class="btn btn-primary" disabled={busy}>{busy ? 'Adding…' : /^(https?|magnet):/i.test(link.trim()) ? 'Add' : 'Search'}</button>
			<label class="btn" title="A .torrent file, a character card (.png/.json) or a lorebook (.json)">
				Upload <input type="file" accept=".torrent,.png,.json" onchange={upload} hidden />
			</label>
		</form>
		{#if down || up}<span class="text-xs whitespace-nowrap text-zinc-400" title="Total download / upload speed">↓ {size(down)}/s · ↑ {size(up)}/s</span>{/if}
		<nav class="flex gap-1">
			<a href="/" class="rounded-lg px-3 py-1.5 {page.url.pathname === '/' ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400'}">Library</a>
			<a href="/settings" class="rounded-lg px-3 py-1.5 {page.url.pathname === '/settings' ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400'}">Settings</a>
		</nav>
	</div>
	{#if err}<p class="error mx-auto max-w-screen-2xl px-4 pb-2">{err}</p>{/if}
</header>

<main class="mx-auto max-w-screen-2xl p-4">{@render children()}</main>
