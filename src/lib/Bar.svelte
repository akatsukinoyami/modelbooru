<script lang="ts">
	let { value, max }: { value: number; max: number } = $props();
</script>

<div class="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
	<div class="h-full rounded-full bg-sky-500 transition-all" style:width="{max ? (100 * value) / max : 0}%"></div>
</div>
