<script>
    let { data } = $props();
    const sm = $derived(data.summary);
    /** @param {number} cents @returns {string} */
    const fmt = (cents) =>
        '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    /** @param {string | null} iso @returns {string} */
    const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
    /** @param {string | null} iso @returns {string} */
    const dayTime = (iso) =>
        iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
    /** @param {number | null} rate @returns {string} */
    const ratePct = (rate) => (rate === null || rate === undefined ? '—' : (rate * 100).toFixed(1) + '%');
</script>

<svelte:head>
    <title>Dunning queue · Mise Admin</title>
</svelte:head>

<section class="admin-page">
    <p class="back"><a href="/admin">← Observatory</a></p>

    <header class="page-head">
        <div>
            <h1>Dunning queue</h1>
            <p class="subtitle">Studios failing to pay Mise — stream 1 in the B4 split. Client invoices failing to pay a studio live in that studio's drill-down, never here.</p>
        </div>
    </header>

    {#if data.ledgerEmpty}
        <p class="history-note">Recording began with the deploy that shipped this page. Payment failures before that were handled — studios were marked past due and emailed — but their detail was never stored, and it is not backfilled.</p>
    {:else if sm.firstRecordedAt}
        <p class="history-note">Recording since {day(sm.firstRecordedAt)}. Failures before that were handled but not stored, and are not backfilled.</p>
    {/if}

    <div class="stats-grid">
        <div class="stat-card">
            <span class="stat-label">Failed volume</span>
            <span class="stat-value tnum">{fmt(sm.failedVolumeCents)}</span>
            <span class="stat-sub">{sm.failedInvoiceCount} failed invoice{sm.failedInvoiceCount === 1 ? '' : 's'} · {sm.failedEventCount} attempt{sm.failedEventCount === 1 ? '' : 's'}</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Failure rate</span>
            <span class="stat-value tnum">{ratePct(sm.failureRate)}</span>
            <span class="stat-sub">{sm.failureRate === null ? 'no invoice outcomes recorded yet' : 'of invoices that reached a payment outcome'}</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Recovered volume</span>
            <span class="stat-value tnum">{fmt(sm.recoveredVolumeCents)}</span>
            <span class="stat-sub">{sm.recoveredCount} invoice{sm.recoveredCount === 1 ? '' : 's'} paid after a retry</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Recovery rate</span>
            <span class="stat-value tnum">{ratePct(sm.recoveryRate)}</span>
            <span class="stat-sub">{sm.recoveryRate === null ? 'no failures recorded yet' : 'of failed invoices later paid'}</span>
        </div>
    </div>

    <h3 class="table-title">Queue — past due now</h3>
    {#if data.queue.length === 0}
        <p class="empty-note">No studios are past due.</p>
    {:else}
        <div class="table-wrap">
            <table class="money-table">
                <thead>
                    <tr>
                        <th>Studio</th>
                        <th>Plan</th>
                        <th>Past due since</th>
                        <th class="num">Amount due</th>
                        <th class="num">Attempts</th>
                        <th>Next attempt</th>
                        <th>Last decline</th>
                    </tr>
                </thead>
                <tbody>
                    {#each data.queue as q}
                        <tr>
                            <td>
                                <a class="studio-link" href="/admin/studios/{q.id}">{q.name}</a>
                                <div class="studio-email">{q.email}</div>
                            </td>
                            <td>{q.plan}</td>
                            <td>{day(q.pastDueSince)}</td>
                            <td class="num">{q.amountDueCents !== null ? fmt(q.amountDueCents) : '—'}</td>
                            <td class="num">{q.attemptCount ?? '—'}</td>
                            <td>{dayTime(q.nextAttemptAt)}</td>
                            <td>{q.declineCode ?? '—'}</td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>
    {/if}

    <h3 class="table-title">Decline reasons</h3>
    {#if sm.declineBreakdown.length === 0}
        <p class="empty-note">No declines recorded.</p>
    {:else}
        <div class="table-wrap">
            <table class="money-table">
                <thead>
                    <tr>
                        <th>Reason</th>
                        <th class="num">Failures</th>
                        <th class="num">Volume</th>
                    </tr>
                </thead>
                <tbody>
                    {#each sm.declineBreakdown as d}
                        <tr>
                            <td>{d.code === 'not_recorded' ? 'Not recorded' : d.code}</td>
                            <td class="num">{d.count}</td>
                            <td class="num">{fmt(d.volumeCents)}</td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>
    {/if}

    <h3 class="table-title">Disputes on platform charges</h3>
    {#if data.disputes.length === 0}
        <p class="empty-note">No disputes recorded.</p>
    {:else}
        <div class="table-wrap">
            <table class="money-table">
                <thead>
                    <tr>
                        <th>Studio</th>
                        <th>Status</th>
                        <th>Respond by</th>
                        <th>Filed</th>
                        <th class="num">Amount</th>
                    </tr>
                </thead>
                <tbody>
                    {#each data.disputes as d}
                        <tr>
                            <td>{#if d.studioId}<a class="studio-link" href="/admin/studios/{d.studioId}">{d.studioName}</a>{:else}{d.studioName}{/if}</td>
                            <td><span class="pill {d.status === 'needs_response' || d.status === 'warning_needs_response' ? 'pill-err' : 'pill-muted'}">{d.status}</span></td>
                            <td>{day(d.dueBy)}</td>
                            <td>{day(d.filedAt)}</td>
                            <td class="num">{fmt(d.amountCents)}</td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>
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
    .history-note { font-size: var(--text-sm); color: var(--ink-3); border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); padding: 0.75rem 1rem; }
    .empty-note { font-size: var(--text-md); color: var(--ink-3); }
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
    .studio-link { color: var(--ink); font-weight: 600; text-decoration: none; }
    .studio-link:hover { text-decoration: underline; }
    .studio-email { font-size: var(--text-xs); color: var(--ink-3); }
    .pill { display: inline-block; font-size: var(--text-xs); font-weight: 600; padding: 0.2rem 0.6rem; border-radius: 999px; background: var(--surface-2); color: var(--ink-2); }
    .pill-muted { background: var(--surface-2); color: var(--ink-3); }
    .pill-err { background: color-mix(in srgb, var(--err) 14%, transparent); color: var(--err); }
    .tnum { font-variant-numeric: tabular-nums; }
</style>
