<script>
    let { data } = $props();
    /** @param {number} cents @param {string} [currency] @returns {string} */
    const fmt = (cents, currency = 'usd') =>
        (cents / 100).toLocaleString('en-US', { style: 'currency', currency: currency.toUpperCase() });
    /** @param {string | null} iso @returns {string} */
    const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
    const balance = $derived(data.state === 'ready' ? data.balance : null);
    const payouts = $derived(data.state === 'ready' ? data.payouts : null);
    const primary = $derived(balance?.[0] ?? null);
</script>

<svelte:head>
    <title>Payouts · Mise Portal</title>
</svelte:head>

<section class="payouts-page">
    <header class="page-head">
        <h1>Payouts</h1>
        <p class="subtitle">Money your clients paid you, on its way to your bank through your Stripe account. Amounts are what Stripe sends your bank, after Stripe's fees and Mise's platform fee. What you pay Mise for your subscription is separate — that's under Settings, Billing.</p>
    </header>

    {#if data.state === 'not_connected'}
        <div class="state-card">
            <h2>Connect Stripe to get paid</h2>
            <p>Payouts begin once your Stripe account is connected — that's where client payments land before moving to your bank.</p>
            <a class="btn btn-primary" href="/api/connect/onboard" data-sveltekit-reload>Connect Stripe</a>
        </div>
    {:else if data.state === 'not_onboarded'}
        <div class="state-card">
            <h2>Finish your Stripe setup</h2>
            <p>Your Stripe account exists but setup isn't complete, so client money can't move to your bank yet. Finishing takes a few minutes in Stripe.</p>
            <a class="btn btn-primary" href="/api/connect/onboard" data-sveltekit-reload>Finish Stripe setup</a>
        </div>
    {:else if data.state === 'payouts_disabled'}
        <div class="state-card">
            <h2>Payouts aren't enabled on your Stripe account yet</h2>
            <p>Stripe still needs something from you before it can send money to your bank. Open your Stripe setup to see what's outstanding.</p>
            <a class="btn btn-primary" href="/api/connect/onboard" data-sveltekit-reload>Open Stripe setup</a>
        </div>
    {:else if data.state === 'load_failed'}
        <div class="state-card">
            <h2>We couldn't reach Stripe just now</h2>
            <p>Your payout information couldn't load — this is a connection problem, not missing money. Reload the page to try again.</p>
        </div>
    {:else}
        {#if data.takeRateBps != null}
            <p class="schedule-note">Mise's platform fee on your client payments: {`${(data.takeRateBps / 100).toFixed(2).replace(/\.?0+$/, '')}%`} — your stamped rate, taken before payout.</p>
        {/if}
        {#if data.scheduleLabel}
            <p class="schedule-note">{data.scheduleLabel}</p>
        {/if}

        <div class="stats-grid">
            <div class="stat-card">
                <span class="stat-label">Available to pay out</span>
                <span class="stat-value tnum">{balance && primary ? fmt(primary.availableCents, primary.currency) : '—'}</span>
                <span class="stat-sub">{balance ? 'in your Stripe account now' : 'could not load from Stripe'}</span>
            </div>
            <div class="stat-card">
                <span class="stat-label">On its way to you</span>
                <span class="stat-value tnum">{payouts ? fmt(payouts.inFlightCents) : '—'}</span>
                <span class="stat-sub">{payouts?.nextArrival ? `next arrives ${day(payouts.nextArrival)}` : 'payouts in transit'}</span>
            </div>
            <div class="stat-card">
                <span class="stat-label">Paid out</span>
                <span class="stat-value tnum">{payouts ? fmt(payouts.paidTotalCents) : '—'}</span>
                <span class="stat-sub">across the {payouts ? payouts.rows.length : 0} most recent payouts</span>
            </div>
            <div class="stat-card">
                <span class="stat-label">Pending in Stripe</span>
                <span class="stat-value tnum">{balance && primary ? fmt(primary.pendingCents, primary.currency) : '—'}</span>
                <span class="stat-sub">payments cleared, not yet payable</span>
            </div>
        </div>

        <h3 class="table-title">Payout history</h3>
        {#if !payouts}
            <p class="empty-note">Your payout history could not load just now — this is not an empty history. Reload the page to try again.</p>
        {:else if payouts.rows.length === 0}
            <p class="empty-note">No payouts yet. When a client pays an invoice, the money appears here on your payout schedule, then moves to your bank.</p>
        {:else}
            <div class="table-wrap">
                <table class="money-table">
                    <thead>
                        <tr>
                            <th>Sent</th>
                            <th>Arrives</th>
                            <th>Status</th>
                            <th class="num">Amount</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each payouts.rows as p}
                            <tr>
                                <td>{day(p.createdAt)}</td>
                                <td>{day(p.arrivalDate)}</td>
                                <td><span class="pill {p.status === 'paid' ? 'pill-success' : p.status === 'failed' ? 'pill-err' : 'pill-muted'}">{p.status.replace('_', ' ')}</span></td>
                                <td class="num">{fmt(p.amountCents, p.currency)}</td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
            {#if payouts.failedCount > 0}
                <p class="fail-note">{payouts.failedCount} payout{payouts.failedCount === 1 ? '' : 's'} failed — Stripe usually retries after the bank details are fixed in your Stripe setup.</p>
            {/if}
        {/if}
    {/if}
</section>

<style>
    .payouts-page { max-width: 72rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
    .page-head h1 { font-size: var(--text-3xl, 1.9rem); color: var(--ink); margin: 0 0 0.35rem 0; letter-spacing: -0.01em; }
    .subtitle { font-size: var(--text-md); color: var(--ink-3); margin: 0 0 2rem 0; max-width: 46rem; }
    .schedule-note { font-size: var(--text-sm); color: var(--ink-3); margin: 0 0 1rem 0; }
    h3.table-title { font-size: var(--text-2lg); color: var(--ink); margin: 2.5rem 0 1rem 0; letter-spacing: -0.01em; }
    .empty-note { font-size: var(--text-md); color: var(--ink-3); }
    .fail-note { font-size: var(--text-sm); color: var(--err); margin-top: 0.75rem; }
    .state-card { border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); padding: 1.5rem; max-width: 36rem; }
    .state-card h2 { font-size: var(--text-xl); color: var(--ink); margin: 0 0 0.5rem 0; }
    .state-card p { font-size: var(--text-md); color: var(--ink-3); margin: 0 0 1rem 0; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 1rem; margin-top: 1.5rem; }
    .stat-card { border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); padding: 1rem 1.1rem; display: grid; gap: 0.3rem; }
    .stat-label { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-3); font-weight: 600; }
    .stat-value { font-size: var(--text-2lg); color: var(--ink); font-weight: 700; }
    .stat-sub { font-size: var(--text-xs); color: var(--ink-3); }
    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); }
    .money-table { width: 100%; border-collapse: collapse; font-size: var(--text-md); }
    .money-table th { text-align: left; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-3); font-weight: 600; padding: 0.875rem 1rem; border-bottom: 1px solid var(--border); white-space: nowrap; }
    .money-table td { padding: 0.875rem 1rem; border-bottom: 1px solid var(--border); color: var(--ink-2); vertical-align: middle; }
    .money-table tbody tr:last-child td { border-bottom: none; }
    .money-table .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .money-table th.num { text-align: right; }
    .pill { display: inline-block; font-size: var(--text-xs); font-weight: 600; padding: 0.2rem 0.6rem; border-radius: 999px; background: var(--surface-2); color: var(--ink-2); }
    .pill-success { background: var(--ok-quiet); color: var(--ok); }
    .pill-muted { background: var(--surface-2); color: var(--ink-3); }
    .pill-err { background: color-mix(in srgb, var(--err) 14%, transparent); color: var(--err); }
    .tnum { font-variant-numeric: tabular-nums; }
</style>
