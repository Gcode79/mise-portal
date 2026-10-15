<script>
	let { data, form } = $props();
	const fmt = (/** @type {number} */ c) => '$' + (c / 100).toFixed(2);
	const fmtDate = (/** @type {string|null} */ d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
	const payable = (/** @type {{payable_at?: string|null}} */ a) => a.payable_at && new Date(a.payable_at) <= new Date();
</script>

<svelte:head><title>Admin — Mise Partners ledger</title></svelte:head>

<main class="wrap">
	<h1>Mise Partners — payout ledger</h1>
	{#if form?.error}<p class="err">{form.error}</p>{/if}

	<h2>Pending ({data.pending.length})</h2>
	{#if data.pending.length === 0}
		<p class="muted">Nothing pending.</p>
	{:else}
		<div class="rows">
			{#each data.pending as a}
				<div class="row">
					<div>
						<strong>{a.affiliate.code}</strong> · {a.affiliate.name} ({a.affiliate.email})<br />
						<span class="muted">{a.plan} / {a.billing_interval} · referred payment {fmt(a.amount_cents)} · earned {fmt(a.commission_cents)}</span><br />
						<span class="muted">Payable {fmtDate(a.payable_at)} · pays via {a.affiliate.payout_method}{a.affiliate.payout_details ? ` — ${a.affiliate.payout_details}` : ''}</span>
					</div>
					{#if payable(a)}
						<form method="POST" action="?/markPaid">
							<input type="hidden" name="id" value={a.id} />
							<button class="btn" type="submit">Mark paid</button>
						</form>
					{:else}
						<span class="muted">qualifies {fmtDate(a.payable_at)}</span>
					{/if}
				</div>
			{/each}
		</div>
	{/if}

	<h2>All attributions (latest 500)</h2>
	<div class="rows">
		{#each data.attributions as a}
			<div class="row">
				<div>
					<strong>{a.affiliate.code}</strong> · {fmt(a.commission_cents)}
					<span class="pill {a.status}">{a.status}</span>
				</div>
			</div>
		{/each}
	</div>
</main>

<style>
	.wrap { max-width: 900px; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
	h1 { font-size: var(--text-3xl); margin: 0 0 1.5rem; }
	h2 { font-size: var(--text-2lg); margin: 2rem 0 1rem; }
	.err { color: #ff7a7a; }
	.muted { color: var(--ink-3, #888); font-size: var(--text-md); }
	.rows { display: grid; gap: 0.75rem; }
	.row { border: 1px solid var(--border, #2a2a2a); border-radius: 10px; padding: 1rem; display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; justify-content: space-between; }
	.btn { min-height: 44px; padding: 0.7rem 1.25rem; border-radius: 8px; border: 0; background: #fff; color: #000; font-weight: 600; cursor: pointer; }
	.pill { display: inline-block; font-size: var(--text-xs); padding: 0.15rem 0.6rem; border-radius: 999px; margin-left: 0.5rem; text-transform: uppercase; letter-spacing: 0.06em; }
	.pill.pending { background: #3a2f10; color: #ffd97a; }
	.pill.paid { background: #12331f; color: #7dff9e; }
	.pill.clawed_back { background: #3a1414; color: #ff7a7a; }
</style>
