<script>
	let { data, form } = $props();
	// The header states the LIVE count, derived from this page's own
	// flag data. It used to hard-code a ship-state claim from the
	// two-flag era — false on both axes since (six flags, most ON).
	const onCount = $derived(data.flags.filter((f) => f.enabled).length);
</script>

<svelte:head><title>Admin — Feature flags</title></svelte:head>

<main class="wrap">
	<h1>Feature flags</h1>
	<p class="muted">Going live is one flip. No deploy. {onCount} of {data.flags.length} on.</p>
	{#if form?.error}<p class="err">{form.error}</p>{/if}
	<div class="rows">
		{#each data.flags as f}
			<div class="row">
				<div>
					<strong>{f.name}</strong>
					<span class="pill {f.enabled ? 'on' : 'off'}">{f.enabled ? 'ON' : 'OFF'}</span>
					<p class="muted">{f.desc}</p>
				</div>
				<form method="POST" action="?/toggle">
					<input type="hidden" name="key" value={f.key} />
					<button class="btn" type="submit">Turn {f.enabled ? 'off' : 'on'}</button>
				</form>
			</div>
		{/each}
	</div>
</main>

<style>
	.wrap { max-width: 720px; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
	h1 { font-size: var(--text-3xl); margin: 0 0 0.5rem; }
	.muted { color: var(--ink-3, #888); font-size: var(--text-base); }
	.err { color: #ff7a7a; }
	.rows { display: grid; gap: 0.75rem; margin-top: 1.5rem; }
	.row { border: 1px solid var(--border, #2a2a2a); border-radius: 10px; padding: 1.25rem; display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; justify-content: space-between; }
	.btn { min-height: 44px; padding: 0.7rem 1.25rem; border-radius: 8px; border: 0; background: #fff; color: #000; font-weight: 600; cursor: pointer; }
	.pill { font-size: var(--text-xs); padding: 0.15rem 0.6rem; border-radius: 999px; margin-left: 0.5rem; letter-spacing: 0.06em; }
	.pill.on { background: #12331f; color: #7dff9e; }
	.pill.off { background: #2a2a2a; color: #bbb; }
</style>
