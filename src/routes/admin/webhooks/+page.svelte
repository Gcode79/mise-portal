<script>
    let { data } = $props();
    const st = $derived(data.stats);
    /** @param {string | null} iso @returns {string} */
    const dayTime = (iso) =>
        iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
</script>

<svelte:head>
    <title>Webhook health · Mise Admin</title>
</svelte:head>

<section class="admin-page">
    <p class="back"><a href="/admin">← Observatory</a></p>

    <header class="page-head">
        <div>
            <h1>Webhook health</h1>
            <p class="subtitle">What our Stripe webhook handlers have processed, counted from the delivery claims they write after handling an event. Counts only — there is no health score, because the stored data doesn't support one.</p>
        </div>
    </header>

    <div class="blindspots">
        <h4>What this page cannot see</h4>
        <ul>
            <li><strong>Failed deliveries.</strong> A claim is written only after an event is handled successfully (claim-after). An event whose handler failed leaves no row here — Stripe retries it, and the successful retry is what gets counted.</li>
            <li><strong>Stripe-side attempts.</strong> Delivery attempts, retries, and endpoint errors are recorded only in Stripe — see the <a href="https://dashboard.stripe.com/webhooks" target="_blank" rel="noreferrer">Webhooks page in the Stripe Dashboard</a>.</li>
            <li><strong>Event contents.</strong> Only the event id, type, and claim time are stored — no payloads — so this panel counts deliveries; it cannot inspect or replay an event.</li>
            <li><strong>Handler error logs.</strong> Errors go to the Worker's logs, which are not retained (Workers Observability is off). A failure that never succeeds on retry is visible only in Stripe's delivery log.</li>
        </ul>
    </div>

    <div class="stats-grid">
        <div class="stat-card">
            <span class="stat-label">Events handled</span>
            <span class="stat-value tnum">{st.totalEvents.toLocaleString('en-US')}</span>
            <span class="stat-sub">all time, both webhook endpoints</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Last 24 hours</span>
            <span class="stat-value tnum">{st.last24h.toLocaleString('en-US')}</span>
            <span class="stat-sub">claims in the trailing 24h window</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Last 7 days</span>
            <span class="stat-value tnum">{st.last7d.toLocaleString('en-US')}</span>
            <span class="stat-sub">claims in the trailing 7d window</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Event types</span>
            <span class="stat-value tnum">{st.typeCount}</span>
            <span class="stat-sub">last event {dayTime(st.lastEventAt)}</span>
        </div>
    </div>

    <h3 class="table-title">Deliveries by event type</h3>
    {#if st.types.length === 0}
        <p class="empty-note">No webhook events have been claimed yet. When Stripe delivers an event and a handler processes it, its type appears here.</p>
    {:else}
        <div class="table-wrap">
            <table class="money-table">
                <thead>
                    <tr>
                        <th>Event type</th>
                        <th class="num">Total</th>
                        <th class="num">24h</th>
                        <th class="num">7d</th>
                        <th>Last handled</th>
                    </tr>
                </thead>
                <tbody>
                    {#each st.types as t}
                        <tr>
                            <td><span class="mono">{t.type}</span></td>
                            <td class="num">{t.total.toLocaleString('en-US')}</td>
                            <td class="num">{t.last24h.toLocaleString('en-US')}</td>
                            <td class="num">{t.last7d.toLocaleString('en-US')}</td>
                            <td>{dayTime(t.lastAt)}</td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>
    {/if}

    <h3 class="table-title">Dunning ledger feed</h3>
    <p class="subtitle">The detail recorded by the W2-2 ledger (platform payment failures, recoveries, disputes). This is the handled subset the dunning queue reads — a quiet feed here with claims flowing above means no studio payment failures, not a broken pipe.</p>
    {#if data.ledger.length === 0}
        <p class="empty-note">No dunning events recorded yet — the ledger began with the W2-2 deploy.</p>
    {:else}
        <div class="table-wrap">
            <table class="money-table">
                <thead>
                    <tr>
                        <th>Event type</th>
                        <th class="num">Recorded</th>
                        <th>Last recorded</th>
                    </tr>
                </thead>
                <tbody>
                    {#each data.ledger as l}
                        <tr>
                            <td><span class="mono">{l.type}</span></td>
                            <td class="num">{l.count.toLocaleString('en-US')}</td>
                            <td>{dayTime(l.lastAt)}</td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>
        {#if data.ledgerCapped}
            <p class="empty-note">Counts cover the most recent 2,000 ledger rows.</p>
        {/if}
    {/if}
</section>

<style>
    .admin-page { max-width: 72rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
    .back { margin: 0 0 1rem 0; font-size: var(--text-sm); }
    .back a { color: var(--ink-3); text-decoration: none; }
    .back a:hover { text-decoration: underline; }
    .page-head h1 { font-size: var(--text-3xl, 1.9rem); color: var(--ink); margin: 0 0 0.35rem 0; letter-spacing: -0.01em; }
    h3.table-title { font-size: var(--text-2lg); color: var(--ink); margin: 2.5rem 0 1rem 0; letter-spacing: -0.01em; }
    .subtitle { font-size: var(--text-md); color: var(--ink-3); margin: 0 0 2rem 0; }
    .empty-note { font-size: var(--text-md); color: var(--ink-3); }
    .blindspots { border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); padding: 1rem 1.25rem; margin-bottom: 1.5rem; }
    .blindspots h4 { font-size: var(--text-md); color: var(--ink); margin: 0 0 0.5rem 0; }
    .blindspots ul { margin: 0; padding-left: 1.1rem; display: grid; gap: 0.4rem; }
    .blindspots li { font-size: var(--text-sm); color: var(--ink-3); }
    .blindspots a { color: var(--ink-2); }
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
    .mono { font-family: var(--font-mono, monospace); font-size: var(--text-sm); }
    .tnum { font-variant-numeric: tabular-nums; }
</style>
