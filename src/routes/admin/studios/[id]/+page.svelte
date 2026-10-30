<script>
    let { data, form } = $props();
    const s = $derived(data.studio);
    /** @param {number} cents @returns {string} */
    const fmt = (cents) =>
        '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    /** @param {string | null} iso @returns {string} */
    const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
    /** @param {number | null} bps @returns {string} */
    const pct = (bps) => (bps === null || bps === undefined ? '—' : (bps / 100).toFixed(2) + '%');
</script>

<svelte:head>
    <title>{s.name} — Studio drill-down · Mise Admin</title>
</svelte:head>

<section class="admin-page">
    <p class="back"><a href="/admin">← Observatory</a></p>

    <header class="page-head">
        <div>
            <h1>{s.name}</h1>
            <p class="subtitle">{s.email} · studio since {day(s.memberSince)} · {s.projectCount} project{s.projectCount === 1 ? '' : 's'}</p>
        </div>
        <div class="head-pills">
            {#if s.comped}
                <span class="pill comp-pill">{s.planName} (${s.planPrice}) · 100% Comp</span>
            {:else}
                <span class="pill">{s.planName}</span>
            {/if}
            <span class="pill {s.subscriptionStatus === 'active' ? 'pill-success' : 'pill-muted'}">{s.subscriptionStatus}</span>
        </div>
    </header>

    <div class="stats-grid">
        <div class="stat-card">
            <span class="stat-label">Paid volume</span>
            <span class="stat-value tnum">{fmt(data.summary.paidCents)}</span>
            <span class="stat-sub">{data.summary.paidCount} paid invoice{data.summary.paidCount === 1 ? '' : 's'}</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Take earned</span>
            <span class="stat-value tnum">{fmt(data.summary.takeCents)}</span>
            <span class="stat-sub">platform fees on paid invoices</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Outstanding</span>
            <span class="stat-value tnum">{fmt(data.summary.pendingCents)}</span>
            <span class="stat-sub">{data.summary.pendingCount} open invoice{data.summary.pendingCount === 1 ? '' : 's'}</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Effective take rate</span>
            <span class="stat-value tnum">{pct(data.effectiveRateBps)}</span>
            <span class="stat-sub">realized on paid volume · configured {pct(data.configuredRateBps)}</span>
        </div>
    </div>

    <h3 class="table-title">Subscription</h3>
    <div class="table-wrap">
        <table class="money-table">
            <tbody>
                <tr>
                    <td class="row-label">Plan</td>
                    <td>
                        {s.planName}{#if s.planUnrecognized} <span class="muted">(not recognized — preview rung applies)</span>{/if}
                    </td>
                </tr>
                <tr>
                    <td class="row-label">Status</td>
                    <td>{s.subscriptionStatus}</td>
                </tr>
                <tr>
                    <td class="row-label">Collected</td>
                    <td>
                        {#if s.collectedCents !== null}
                            {fmt(s.collectedCents)}/mo{#if s.comped} — comped, collects $0{/if}
                        {:else}
                            <span class="muted">Listed basis {fmt(s.planPrice * 100)}/mo (no live Stripe read)</span>
                        {/if}
                    </td>
                </tr>
                <tr>
                    <td class="row-label">Support access</td>
                    <td>{s.supportAllowed ? 'On — the studio allows support sessions' : 'Off'}</td>
                </tr>
            </tbody>
        </table>
    </div>

    <h3 class="table-title">Controls</h3>
    <p class="subtitle">Every control writes to the admin audit log. Suspending blocks the studio's workspace sign-in only — their subscription keeps billing and their clients keep portal access.</p>
    {#if form?.controlError}
        <p class="error-note">{form.controlError}</p>
    {/if}
    {#if form?.controlDone}
        <p class="success-note">{form.controlDone}</p>
    {/if}
    <div class="controls-grid">
        <div class="control-card">
            <h4>Access</h4>
            {#if s.suspendedAt}
                <p class="control-state">Suspended since {day(s.suspendedAt)}.</p>
                <form method="POST" action="?/reinstateStudio" onsubmit={(e) => { if (!confirm('Reinstate this studio? Their workspace sign-in works again immediately.')) e.preventDefault(); }}>
                    <button type="submit" class="btn">Reinstate studio</button>
                </form>
            {:else}
                <p class="control-state">This studio can sign in.</p>
                <form method="POST" action="?/suspendStudio" onsubmit={(e) => { if (!confirm('Suspend this studio? They will be locked out of the workspace immediately; their subscription and their clients\' portal access are not changed.')) e.preventDefault(); }}>
                    <button type="submit" class="btn btn-danger">Suspend studio</button>
                </form>
            {/if}
        </div>
        <div class="control-card">
            <h4>Comp</h4>
            {#if s.comped}
                <p class="control-state">Comped — this studio is charged $0 on its plan.</p>
                <form method="POST" action="?/removeComp" onsubmit={(e) => { if (!confirm('Remove the comp? Normal billing resumes at the next invoice.')) e.preventDefault(); }}>
                    <button type="submit" class="btn">Remove comp</button>
                </form>
            {:else}
                <p class="control-state">No comp on this subscription.</p>
                <form method="POST" action="?/applyComp" onsubmit={(e) => { if (!confirm('Apply a 100% comp to this studio\'s subscription? They will be charged $0 while it is on.')) e.preventDefault(); }}>
                    <button type="submit" class="btn">Apply 100% comp</button>
                </form>
            {/if}
        </div>
        <div class="control-card">
            <h4>Plan</h4>
            <p class="control-state">Currently {s.planName}. Admin changes apply immediately, with Stripe proration.</p>
            <form method="POST" action="?/changePlan" onsubmit={(e) => { if (!confirm('Change this studio\'s plan immediately, with Stripe proration?')) e.preventDefault(); }}>
                <label class="plan-label" for="plan-select">New plan</label>
                <select id="plan-select" name="plan" class="plan-select">
                    {#each data.planOptions as opt}
                        <option value={opt.key} selected={opt.name === s.planName}>{opt.name} — ${opt.price}/mo</option>
                    {/each}
                </select>
                <button type="submit" class="btn">Change plan</button>
            </form>
        </div>
    </div>

    <h3 class="table-title">Invoices</h3>
    {#if data.invoices.length === 0}
        <p class="empty-note">No invoices yet for this studio.</p>
    {:else}
        <div class="table-wrap">
            <table class="money-table">
                <thead>
                    <tr>
                        <th>Ref</th>
                        <th>Project</th>
                        <th>Status</th>
                        <th>Issued</th>
                        <th>Paid</th>
                        <th class="num">Amount</th>
                        <th class="num">Fee</th>
                        <th class="num">Net</th>
                    </tr>
                </thead>
                <tbody>
                    {#each data.invoices as inv}
                        <tr>
                            <td><span class="id-short mono">#{inv.ref}</span>{#if inv.milestoneTitle}<div class="milestone">{inv.milestoneTitle}</div>{/if}</td>
                            <td>{inv.projectName}</td>
                            <td>
                                <span class="pill {inv.status === 'paid' ? 'pill-success' : inv.status === 'overdue' ? 'pill-err' : 'pill-muted'}">{inv.status}</span>
                                {#if inv.failed}<span class="fail-flag">payment failed</span>{/if}
                            </td>
                            <td>{day(inv.sentAt ?? inv.createdAt)}</td>
                            <td>{day(inv.paidAt)}</td>
                            <td class="num">{fmt(inv.amountCents)}</td>
                            <td class="num">{inv.feeCents !== null ? fmt(inv.feeCents) : '—'}</td>
                            <td class="num">{inv.netCents !== null ? fmt(inv.netCents) : '—'}</td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>
    {/if}

    <h3 class="table-title">Client payment problems</h3>
    <p class="subtitle">This studio's clients failing to pay THEM — stream 2 in B4's split. These never appear in the observatory dunning queue, which tracks studios failing to pay Mise.</p>
    {#if data.problems.length === 0}
        <p class="empty-note">No client payment problems.</p>
    {:else}
        <div class="table-wrap">
            <table class="money-table">
                <thead>
                    <tr>
                        <th>Ref</th>
                        <th>Project</th>
                        <th>Problem</th>
                        <th>Due</th>
                        <th class="num">Amount</th>
                    </tr>
                </thead>
                <tbody>
                    {#each data.problems as p}
                        <tr>
                            <td><span class="id-short mono">#{p.ref}</span></td>
                            <td>{p.projectName}</td>
                            <td><span class="fail-flag">{p.problem}</span></td>
                            <td>{day(p.dueAt)}</td>
                            <td class="num">{fmt(p.amountCents)}</td>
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
    .page-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap; }
    .page-head h1 { font-size: var(--text-3xl, 1.9rem); color: var(--ink); margin: 0 0 0.35rem 0; letter-spacing: -0.01em; }
    .head-pills { display: flex; gap: 0.5rem; flex-wrap: wrap; }
    h3.table-title { font-size: var(--text-2lg); color: var(--ink); margin: 2.5rem 0 1rem 0; letter-spacing: -0.01em; }
    .subtitle { font-size: var(--text-md); color: var(--ink-3); margin: 0 0 2rem 0; }
    .empty-note { font-size: var(--text-md); color: var(--ink-3); }
    .muted { color: var(--ink-3); }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 1rem; margin-top: 1.5rem; }
    .stat-card { border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); padding: 1rem 1.1rem; display: grid; gap: 0.3rem; }
    .stat-label { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-3); font-weight: 600; }
    .stat-value { font-size: var(--text-2lg); color: var(--ink); font-weight: 700; }
    .stat-sub { font-size: var(--text-xs); color: var(--ink-4); }
    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); }
    .money-table { width: 100%; border-collapse: collapse; font-size: var(--text-md); }
    .money-table th { text-align: left; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-3); font-weight: 600; padding: 0.875rem 1rem; border-bottom: 1px solid var(--border); white-space: nowrap; }
    .money-table td { padding: 0.875rem 1rem; border-bottom: 1px solid var(--border); color: var(--ink-2); vertical-align: middle; }
    .money-table tbody tr:last-child td { border-bottom: none; }
    .money-table .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .money-table th.num { text-align: right; }
    .row-label { font-weight: 600; color: var(--ink); width: 11rem; }
    .id-short { font-size: var(--text-sm); color: var(--ink-3); }
    .milestone { font-size: var(--text-xs); color: var(--ink-4); }
    .pill { display: inline-block; font-size: var(--text-xs); font-weight: 600; padding: 0.2rem 0.6rem; border-radius: 999px; background: var(--surface-2); color: var(--ink-2); }
    .pill-success { background: var(--ok-quiet); color: var(--ok); }
    .pill-muted { background: var(--surface-2); color: var(--ink-3); }
    .pill-err { background: color-mix(in srgb, var(--err) 14%, transparent); color: var(--err); }
    .comp-pill { background: var(--surface-2); color: var(--ink); border: 1px solid var(--gold); }
    .fail-flag { font-size: var(--text-xs); font-weight: 700; color: var(--err); margin-left: 0.4rem; }
    .controls-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 1rem; }
    .control-card { border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); padding: 1rem 1.1rem; }
    .control-card h4 { font-size: var(--text-md); color: var(--ink); margin: 0 0 0.5rem 0; }
    .control-state { font-size: var(--text-sm); color: var(--ink-3); margin: 0 0 0.75rem 0; }
    .plan-label { display: block; font-size: var(--text-xs); color: var(--ink-3); margin-bottom: 0.3rem; }
    .plan-select { display: block; width: 100%; margin-bottom: 0.75rem; padding: 0.45rem 0.6rem; border-radius: var(--radius-control); border: 1px solid var(--border); background: var(--surface); color: var(--ink); }
    .btn { font-size: var(--text-sm); font-weight: 600; padding: 0.5rem 1rem; border-radius: var(--radius-control); border: 1px solid var(--border); background: var(--surface-2); color: var(--ink); cursor: pointer; }
    .btn-danger { border-color: var(--err); color: var(--err); }
    .success-note { background: var(--ok-quiet); color: var(--ok); padding: 0.75rem; border-radius: var(--radius-control); font-size: var(--text-md); border: 1px solid var(--ok-line); margin-bottom: 0.75rem; }
    .error-note { background: color-mix(in srgb, var(--err) 10%, transparent); color: var(--err); padding: 0.75rem; border-radius: var(--radius-control); font-size: var(--text-md); border: 1px solid var(--err); margin-bottom: 0.75rem; }
    .tnum { font-variant-numeric: tabular-nums; }
</style>
