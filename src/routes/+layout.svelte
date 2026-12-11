<script lang="ts">
	import { onMount } from 'svelte';
	import { listen } from '#lib/progress.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	onMount(listen);
</script>

<svelte:head>
	<title>modelBooru</title>
</svelte:head>

<nav>
	<a href="/"><b>modelBooru</b></a>
	<a href="/settings">Settings</a>
</nav>
<main>{@render children()}</main>

<style>
	:global(body) {
		margin: 0;
		font: 14px/1.5 system-ui, sans-serif;
		color-scheme: light dark;
	}
	:global(button),
	:global(input),
	:global(select),
	:global(textarea) {
		font: inherit;
	}
	:global(.error) {
		color: #d33;
	}
	:global(.nsfw-blur) {
		filter: blur(16px);
	}
	:global(.nsfw-blur:hover) {
		filter: none;
	}
	nav {
		display: flex;
		gap: 1rem;
		padding: 0.6rem 1rem;
		border-bottom: 1px solid #8884;
	}
	main {
		padding: 1rem;
		max-width: 1200px;
		margin: auto;
	}
</style>
