<script>
	/**
	 * Billing panel documents (Wave 3 item 2): the studio's Mise-issued
	 * subscription invoices + the payment method on file. Leaf component —
	 * every string arrives preformatted from the server (shaped by
	 * src/lib/billingDocs.js); this component only renders.
	 *
	 * Contract: invoices === null means the read was unavailable (say so,
	 * offer the portal); [] means genuinely none yet (name the state,
	 * offer the action). No figures render without data behind them.
	 *
	 * @type {{ invoices: Array<{ id: string, label: string, amountLabel: string, statusLabel: string, hostedUrl: string | null }> | null, paymentMethod: { brandLabel: string, last4: string, expLabel: string } | null, portalAction: string }}
	 */
	let { invoices, paymentMethod, portalAction } = $props();
</script>

<div class="billing-docs">
	<h3 class="bd-h">Payment method & invoices</h3>
	{#if paymentMethod}
		<p class="bd-pm">
			{paymentMethod.brandLabel}{paymentMethod.last4 ? ` ···· ${paymentMethod.last4}` : ''}{paymentMethod.expLabel
				? ` — ${paymentMethod.expLabel}`
				: ''}
		</p>
	{:else}
		<p class="bd-note">No payment method on file with Mise.</p>
	{/if}

	{#if invoices === null}
		<p class="bd-note">Your Mise invoices could not load just now. Manage billing has the full record.</p>
	{:else if invoices.length === 0}
		<p class="bd-note">No Mise invoices yet — your first invoice appears here when your subscription bills.</p>
	{:else}
		<ul class="bd-list">
			{#each invoices as inv (inv.id)}
				<li class="bd-row">
					<span>{inv.label}</span>
					<span class="tnum">{inv.amountLabel}</span>
					<span class="bd-status">{inv.statusLabel}</span>
					{#if inv.hostedUrl}
						<a href={inv.hostedUrl} target="_blank" rel="noreferrer">View</a>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	<form method="POST" action={portalAction}>
		<button type="submit" class="btn btn-primary">Manage billing</button>
	</form>
</div>

<style>
	.billing-docs {
		margin-top: 1.25rem;
		border-top: 1px solid var(--line);
		padding-top: 1rem;
	}
	.bd-h {
		margin: 0 0 0.5rem;
		font-size: var(--text-base);
	}
	.bd-pm {
		margin: 0 0 0.5rem;
	}
	.bd-note {
		margin: 0 0 0.75rem;
		color: var(--ink-3);
	}
	.bd-list {
		list-style: none;
		margin: 0 0 0.75rem;
		padding: 0;
	}
	.bd-row {
		display: flex;
		gap: 1rem;
		align-items: baseline;
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--line);
	}
	.bd-status {
		color: var(--ink-3);
		text-transform: capitalize;
	}
</style>
