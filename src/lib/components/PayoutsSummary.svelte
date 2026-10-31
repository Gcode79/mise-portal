<script>
	/**
	 * Payouts panel summary (Wave 3 item 2): the studio's Connect money —
	 * balances, the stamped platform-fee rate, next arrival, schedule —
	 * as shaped by src/lib/payouts.js and preformatted by the server.
	 * Leaf component; renders only what its props carry.
	 *
	 * Contract: summary === null means the balance read was unavailable
	 * (say so, offer the Payouts page) — never a fabricated zero. A
	 * present summary with zero paid out yet carries the first-invoice
	 * action, not a bare table.
	 *
	 * @type {{ summary: { balances: Array<{ currency: string, availableLabel: string, pendingLabel: string }>, inFlightLabel: string, nextArrivalLabel: string | null, paidTotalLabel: string, hasPaid: boolean, scheduleLabel: string } | null, takeRateLabel: string, payoutsHref: string, dashboardHref: string }}
	 */
	let { summary, takeRateLabel, payoutsHref, dashboardHref } = $props();
</script>

<div class="payouts-summary">
	{#if summary === null}
		<p class="ps-note">Your payout balances could not load just now — the Payouts page has the live record.</p>
	{:else}
		{#each summary.balances as b (b.currency)}
			<p class="ps-balance">
				<strong class="tnum">{b.availableLabel}</strong> available · <span class="tnum">{b.pendingLabel}</span> pending
			</p>
		{/each}
		<p class="ps-line">Mise's platform fee on client payments: {takeRateLabel} — your stamped rate.</p>
		{#if summary.nextArrivalLabel}
			<p class="ps-line">Next payout arrives {summary.nextArrivalLabel} · {summary.scheduleLabel}.</p>
		{:else}
			<p class="ps-line">{summary.scheduleLabel}.</p>
		{/if}
		{#if !summary.hasPaid}
			<p class="ps-note">No client payments yet — paid invoices land here automatically.</p>
			<a class="btn btn-primary" href={dashboardHref}>Issue your first invoice</a>
		{/if}
	{/if}
	<p class="ps-door"><a href={payoutsHref}>See all payouts</a></p>
</div>

<style>
	.payouts-summary {
		margin-top: 0.75rem;
	}
	.ps-balance {
		margin: 0 0 0.4rem;
		font-size: var(--text-md);
	}
	.ps-line {
		margin: 0 0 0.4rem;
	}
	.ps-note {
		margin: 0 0 0.75rem;
		color: var(--ink-3);
	}
	.ps-door {
		margin: 0.75rem 0 0;
	}
</style>
