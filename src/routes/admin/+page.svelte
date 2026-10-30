<script>
    import { enhance } from '$app/forms';
    import { inkForBrand } from '$lib/contrast.js';

    let { data, form } = $props();
    let isSubmitting = $state(false);
    let brandColor = $state('#171717');

    const money = $derived(data.money ?? { rows: [], totals: {} });
    const reconcile = $derived(data.reconcile ?? { available: false, stuck: [] });
    /** @param {number} cents @returns {string} */
    const fmt = (cents) =>
        '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
</script>

<svelte:head>
    <title>Admin — Mise Portal</title>
</svelte:head>

<div class="admin-layout" style="--brand-color: #171717; --brand-ink: {inkForBrand('#171717')};">
    <div class="admin-inner fade-in-up">
        <div class="panel-header">
            <span class="brand-mark">Mise Admin</span>
            <a href="/dashboard" class="back-link">Return to Dashboard</a>
        </div>

        <h2>Revenue Overview</h2>
        <p class="subtitle">Every subscriber, their clients, and where the money stands.</p>

        <div class="stat-grid">
            <div class="stat-card">
                <span class="kpi-label">MRR</span>
                <span class="kpi-value tnum">{fmt(money.totals.mrrCents ?? 0)}/mo</span>
                <span class="stat-sub">{money.totals.activeSubscriberCount ?? 0} active subscribers</span>
            </div>
            <div class="stat-card">
                <span class="kpi-label">Invoice volume paid</span>
                <span class="kpi-value tnum">{fmt(money.totals.paidCents ?? 0)}</span>
                <span class="stat-sub">lifetime through the platform</span>
            </div>
            <div class="stat-card highlight">
                <span class="kpi-label">Take earned</span>
                <span class="kpi-value tnum">{fmt(money.totals.takeCents ?? 0)}</span>
                <span class="stat-sub">platform share of paid invoices</span>
            </div>
            <div class="stat-card warning">
                <span class="kpi-label">Outstanding</span>
                <span class="kpi-value tnum">{fmt(money.totals.pendingCents ?? 0)}</span>
                <span class="stat-sub">{money.totals.pendingCount ?? 0} unpaid invoices</span>
            </div>
            <div class="stat-card">
                <span class="kpi-label">Active clients</span>
                <span class="kpi-value tnum">{money.totals.clientCount ?? 0}</span>
                <span class="stat-sub">across {money.totals.subscriberCount ?? 0} studios</span>
            </div>
        </div>

        <h3 class="table-title">Tier ladder</h3>
        <p class="subtitle">Every capability that scales with the plan. The top preview rung is the upsell — White-Label alone reaches 4K.</p>
        <div class="ladder-grid">
            {#each money.ladder as tier}
                <div class="ladder-card {tier.key === 'whitelabel' ? 'ladder-top' : ''}">
                    <div class="ladder-head">
                        <span class="ladder-name">{tier.name}</span>
                        <span class="ladder-price tnum">${tier.price}/mo</span>
                    </div>
                    <ul class="ladder-list">
                        <li><span class="ladder-k">Clients</span> {tier.clientLimit ?? 'Unlimited'}</li>
                        <li><span class="ladder-k">Milestones</span> {tier.milestoneLimit ?? 'Unlimited'} / project</li>
                        <li><span class="ladder-k">Preview</span> <span class="rung">{tier.previewRung}</span></li>
                        <li><span class="ladder-k">Storage</span> {tier.storage}</li>
                    </ul>
                </div>
            {/each}
        </div>

        <p class="dunning-link"><a href="/admin/dunning">Dunning queue — studios failing to pay Mise →</a> · <a href="/admin/webhooks">Webhook health →</a> · <a href="/admin/pulse">Business pulse →</a></p>
        <h3 class="table-title">Subscribers</h3>
        {#if money.rows.length === 0}
            <p class="empty-note">No subscribing studios yet.</p>
        {:else}
            <div class="table-wrap">
                <table class="money-table">
                    <thead>
                        <tr>
                            <th>Studio</th>
                            <th>Plan</th>
                            <th>Preview</th>
                            <th>Status</th>
                            <th class="num">Clients</th>
                            <th class="num">Pending</th>
                            <th class="num">Paid volume</th>
                            <th class="num">Take earned</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each money.rows as r}
                            <tr>
                                <td>
                                    <div class="studio-name"><a class="studio-link" href="/admin/studios/{r.id}" title="Open the per-studio drill-down">{r.studioName}</a></div>
                                    <div class="studio-email">{r.email}</div>
                                    <div class="support-cell">
                                        {#if r.supportSessionActive}
                                            <span class="support-live">Support session active</span>
                                            <form method="POST" action="?/exitSupport">
                                                <input type="hidden" name="studio_id" value={r.id} />
                                                <button type="submit" class="support-mini-btn">Exit</button>
                                            </form>
                                        {:else if r.supportAllowed}
                                            <form method="POST" action="?/enterSupport" class="support-enter">
                                                <input type="hidden" name="studio_id" value={r.id} />
                                                <input name="reason" required minlength="10" placeholder="Reason / ticket" class="support-reason" aria-label="Support session reason for {r.studioName}" />
                                                <button type="submit" class="support-mini-btn">Enter Support View</button>
                                            </form>
                                        {:else}
                                            <span class="muted">Support access off</span>
                                        {/if}
                                    </div>
                                </td>
                                <td>
                                    {#if r.planUnrecognized}
                                        <span class="plan-flag" title="Plan not recognized — clients get the Solo preview rung and this studio contributes $0 to MRR. Fix the plan to restore what they're paying for."><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align: -1px;"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> unrecognized</span>
                                    {:else if r.comped}
                                        <span class="pill comp-pill">{r.plan} (${r.planPrice}) · 100% Comp</span>
                                        <div class="collected-line">{fmt(r.collectedCents)}/mo collected</div>
                                    {:else}
                                        {r.plan}
                                    {/if}
                                </td>
                                <td>
                                    <span class="rung {r.planUnrecognized ? 'rung-flag' : ''}">{r.previewRung}</span>
                                </td>
                                <td>
                                    <span class="pill {r.subscriptionStatus === 'active' ? 'pill-success' : 'pill-muted'}">
                                        {r.subscriptionStatus}
                                    </span>
                                </td>
                                <td class="num">{r.clientCount}</td>
                                <td class="num">
                                    {#if r.pendingCount > 0}
                                        <span class="pending-amt">{fmt(r.pendingCents)}</span>
                                        <span class="pending-count">{r.pendingCount} open</span>
                                    {:else}
                                        <span class="muted">—</span>
                                    {/if}
                                </td>
                                <td class="num">{fmt(r.paidCents)}</td>
                                <td class="num take">{fmt(r.takeCents)}</td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
        {/if}

        <h3 class="table-title">Accounts</h3>
        <p class="subtitle">System-level account deletion. Delete is a soft-delete — the row stays so invoices and retainers remain available. Restore undoes it. Purge permanently removes the account and is refused while any invoices or retainers reference it.</p>
        <div class="table-wrap">
            <table class="money-table">
                <thead>
                    <tr>
                        <th>Studio</th>
                        <th>Status</th>
                        <th>Actions</th>
                    </tr>
                </thead>
                <tbody>
                    {#each money.rows as r}
                        <tr>
                            <td>
                                <div class="studio-name">{r.studioName}</div>
                                <div class="studio-email">{r.email}</div>
                            </td>
                            <td>
                                {#if r.deletedAt}
                                    <span class="pill pill-error">Deleted</span>
                                {:else if r.suspended}
                                    <span class="pill pill-error">Suspended</span>
                                {:else}
                                    <span class="pill pill-success">Active</span>
                                {/if}
                            </td>
                            <td>
                                <div class="account-actions">
                                    {#if r.deletedAt}
                                        <form method="POST" action="?/adminRestore">
                                            <input type="hidden" name="user_id" value={r.id} />
                                            <button type="submit" class="btn-mini">Restore</button>
                                        </form>
                                        <form method="POST" action="?/adminPurge" onsubmit={(e) => { if (!confirm('Permanently purge this account? This cannot be undone. It will be refused if any invoices or retainers exist.')) e.preventDefault(); }}>
                                            <input type="hidden" name="user_id" value={r.id} />
                                            <button type="submit" class="btn-mini btn-mini-danger">Purge</button>
                                        </form>
                                    {:else}
                                        <form method="POST" action="?/adminSoftDelete" onsubmit={(e) => { if (!confirm('Soft-delete this account? They will be locked out immediately; their records stay.')) e.preventDefault(); }}>
                                            <input type="hidden" name="user_id" value={r.id} />
                                            <button type="submit" class="btn-mini">Delete</button>
                                        </form>
                                    {/if}
                                </div>
                            </td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>
        {#if form?.accountDeleted}
            <p class="empty-note">Account soft-deleted — locked out, records kept.</p>
        {/if}
        {#if form?.accountRestored}
            <p class="empty-note">Account restored.</p>
        {/if}
        {#if form?.accountPurged}
            <p class="empty-note">Account purged.</p>
        {/if}
        {#if form?.supportStarted}
            <p class="empty-note">Support session started — it has no project to land on yet, and renders read-only on the studio's projects.</p>
        {/if}
        {#if form?.supportEnded}
            <p class="empty-note">Support session ended.</p>
        {/if}
        {#if form?.support && form?.error}
            <p class="form-error">{form.error}</p>
        {/if}
        {#if form?.error}
            <p class="form-error">{form.error}</p>
        {/if}

        <h3 class="table-title">Admin actions</h3>
        <p class="subtitle">The audit log: admin mutations on admin surfaces, newest first. Support sessions live in each studio's own access log, not here.</p>
        {#if (data.adminActions ?? []).length === 0}
            <p class="empty-note">No admin actions recorded yet.</p>
        {:else}
            <div class="table-wrap">
                <table class="money-table">
                    <thead>
                        <tr>
                            <th>When</th>
                            <th>Actor</th>
                            <th>Action</th>
                            <th>Target</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each data.adminActions as a}
                            <tr>
                                <td>{new Date(a.at).toLocaleString()}</td>
                                <td>{a.actor}</td>
                                <td>{a.action}</td>
                                <td>{a.target ?? '—'}</td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
        {/if}

        <h3 class="table-title">Reconciliation</h3>
        <p class="subtitle">Paid milestone invoices whose files never released — the safety net behind the webhook. This view is a dry run; nothing is fixed until you run it.</p>
        {#if !reconcile.available}
            <p class="empty-note">Reconciliation isn't available yet — migration 014 hasn't been applied to the database.</p>
        {:else if reconcile.stuck.length === 0}
            <p class="empty-note">All clear — every paid milestone invoice has released its files.</p>
        {:else}
            <div class="table-wrap">
                <table class="money-table">
                    <thead>
                        <tr>
                            <th>Invoice</th>
                            <th>Project</th>
                            <th>Milestone</th>
                            <th class="num">Stuck files</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each reconcile.stuck as s}
                            <tr>
                                <td><span class="id-short mono">{s.invoiceId.slice(0, 8)}…</span></td>
                                <td>{s.projectName}</td>
                                <td>{s.milestoneTitle}</td>
                                <td class="num">{s.stuckFiles}</td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
            <form method="POST" action="?/reconcile" class="reconcile-form" use:enhance={() => {
                isSubmitting = true;
                return async ({ update }) => {
                    await update();
                    isSubmitting = false;
                };
            }}>
                {#if form?.error}
                    <div class="error-banner">{form.error}</div>
                {/if}
                {#if form?.reconciled}
                    <div class="success-note">Reconciled {form.fixed} invoice{form.fixed === 1 ? '' : 's'} — stuck files released.</div>
                {/if}
                <button type="submit" class="submit-btn reconcile-btn" disabled={isSubmitting}>
                    {isSubmitting ? 'Reconciling…' : 'Run reconciliation'}
                </button>
            </form>
        {/if}

        <div class="provision-block">
            <h2>Provision New Project</h2>
            <p class="subtitle">Deploy a secure client environment.</p>

            <form method="POST" action="?/create" class="provision-form" use:enhance={() => {
                isSubmitting = true;
                return async ({ update }) => {
                    await update();
                    isSubmitting = false;
                };
            }}>
                {#if form?.error}
                    <div class="error-banner">{form.error}</div>
                {/if}

                <div class="input-group">
                    <label for="project_name">Project Name</label>
                    <input type="text" id="project_name" name="project_name" placeholder="e.g., Acme Corp Implementation" required disabled={isSubmitting} />
                </div>

                <div class="input-group">
                    <label for="client_email">Client Email (Optional)</label>
                    <input type="email" id="client_email" name="client_email" placeholder="client@company.com" disabled={isSubmitting} />
                </div>

                <div class="input-group">
                    <label for="brand_color">Brand Color (Hex)</label>
                    <div class="color-input-row">
                        <input type="color" id="brand_color" name="brand_color" bind:value={brandColor} disabled={isSubmitting} />
                        <input type="text" name="brand_color_text" bind:value={brandColor} placeholder="#171717" disabled={isSubmitting} />
                    </div>
                </div>

                <div class="input-group">
                    <label for="logo_url">Client Logo URL (Optional)</label>
                    <input type="url" id="logo_url" name="logo_url" placeholder="https://..." disabled={isSubmitting} />
                </div>

                <button type="submit" class="submit-btn" disabled={isSubmitting}>
                    {#if isSubmitting}
                        <span class="spinner"></span> Provisioning...
                    {:else}
                        Create Project
                    {/if}
                </button>
            </form>
        </div>
    </div>
</div>

<style>
    .admin-layout { min-height: 100vh; display: flex; justify-content: center; background: var(--bg); padding: 2rem; }
    .color-input-row { display: flex; gap: 0.5rem; align-items: center; }
    .color-input-row input[type="color"] { flex: 0 0 3.25rem; }
    .color-input-row input[type="text"] { flex: 1; min-width: 0; }
    .admin-inner { width: 100%; max-width: 1080px; }
    .fade-in-up { animation: fadeInUp 0.3s var(--ease-out) forwards; }
    @keyframes fadeInUp { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }

    .panel-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 2rem; }
    .brand-mark { font-weight: 700; font-size: var(--text-2lg); color: var(--ink); letter-spacing: -0.01em; }
    .back-link { font-size: var(--text-sm); color: var(--ink-3); text-decoration: none; transition: color var(--dur-pop) var(--ease-out); }
    .back-link:hover { color: var(--ink); }
    .back-link:focus-visible { box-shadow: var(--focus-ring); outline: none; }

    h2 { font-size: var(--text-2xl); margin: 0 0 0.25rem 0; color: var(--ink); letter-spacing: -0.02em; }
    h3.table-title { font-size: var(--text-2lg); color: var(--ink); margin: 2.5rem 0 1rem 0; letter-spacing: -0.01em; }
    .subtitle { font-size: var(--text-md); color: var(--ink-3); margin: 0 0 2rem 0; }
    .empty-note { font-size: var(--text-md); color: var(--ink-3); }
    .success-note { background: var(--ok-quiet); color: var(--ok); padding: 0.75rem; border-radius: var(--radius-control); font-size: var(--text-md); border: 1px solid var(--ok-line); margin-bottom: 0.75rem; }
    .id-short { font-size: var(--text-sm); color: var(--ink-3); }
    .reconcile-form { margin: 1rem 0 0.5rem; max-width: 320px; }
    .reconcile-btn { margin-top: 0; }
    .muted { color: var(--ink-4); }

    .stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 1rem; margin-bottom: 0.5rem; }
    /* Tier ladder + preview rung integrity. Owner lens: the ladder is the
       product lever, and an unrecognized plan is a billing-integrity flag. */
    .ladder-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 1rem; margin-bottom: 1.5rem; }
    .ladder-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); padding: 1rem 1.1rem; }
    .ladder-card.ladder-top { border-color: rgba(234,88,12,0.5); }
    .ladder-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 0.6rem; }
    .ladder-name { font-weight: 700; color: var(--ink); }
    .ladder-price { font-size: var(--text-md); color: var(--ink-3); }
    .ladder-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.35rem; font-size: var(--text-md); color: var(--ink-2); }
    .ladder-k { display: inline-block; min-width: 4.5rem; color: var(--ink-3); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.04em; }
    .rung { display: inline-block; font-weight: 800; font-size: var(--text-sm); color: var(--ink); background: rgba(234,88,12,0.18); border: 1px solid rgba(234,88,12,0.4); border-radius: 0.375rem; padding: 0.1rem 0.5rem; }
    .rung-flag { background: var(--warn-quiet); border-color: var(--warn-line); }
    .plan-flag { color: var(--warn); font-weight: 700; font-size: var(--text-sm); cursor: help; }
    .stat-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); padding: 1.25rem; display: flex; flex-direction: column; gap: 0.25rem; }
    .stat-card.highlight { border-color: var(--ok-line); }
    .stat-card.warning { border-color: var(--warn-line); }
    .stat-card.highlight .kpi-value { color: var(--ok); }
    .stat-card.warning .kpi-value { color: var(--warn); }
    .stat-sub { font-size: var(--text-xs); color: var(--ink-4); }

    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); }
    .money-table { width: 100%; border-collapse: collapse; font-size: var(--text-md); }
    .money-table th { text-align: left; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-3); font-weight: 600; padding: 0.875rem 1rem; border-bottom: 1px solid var(--border); white-space: nowrap; }
    .money-table td { padding: 0.875rem 1rem; border-bottom: 1px solid var(--border); color: var(--ink-2); vertical-align: middle; }
    .money-table tbody tr:last-child td { border-bottom: none; }
    .money-table tbody tr:hover { background: var(--surface); }
    .money-table .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .money-table th.num { text-align: right; }
    .studio-name { font-weight: 600; color: var(--ink); }
    .studio-link { color: inherit; text-decoration: none; }
    .studio-link:hover { text-decoration: underline; }
    .studio-email { font-size: var(--text-xs); color: var(--ink-4); }
    .pending-amt { color: var(--warn); font-weight: 600; display: block; }
    .pending-count { font-size: var(--text-xs); color: var(--ink-4); }
    .take { color: var(--ok); font-weight: 600; }
    .pill { display: inline-block; font-size: var(--text-xs); font-weight: 600; padding: 0.2rem 0.6rem; border-radius: 999px; }
    .pill-success { background: var(--ok-quiet); color: var(--ok); }
    .pill-muted { background: var(--surface-2); color: var(--ink-3); }
    .dunning-link { font-size: var(--text-sm); margin: 1.25rem 0 0 0; }
    .dunning-link a { color: var(--ink-3); text-decoration: none; font-weight: 600; }
    .dunning-link a:hover { text-decoration: underline; }
    .support-cell { margin-top: 0.4rem; display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
    .support-live { font-size: var(--text-xs); font-weight: 700; color: var(--ok); }
    .support-enter { display: inline-flex; gap: 0.4rem; align-items: center; }
    .support-reason { font: inherit; font-size: var(--text-xs); padding: 0.25rem 0.5rem; }
    .support-mini-btn { font: inherit; font-size: var(--text-xs); font-weight: 600; padding: 0.25rem 0.6rem; border-radius: 999px; border: 1px solid var(--gold); background: transparent; color: inherit; cursor: pointer; }
    .comp-pill { background: var(--surface-2); color: var(--ink); border: 1px solid var(--gold); }
    .collected-line { font-size: var(--text-xs); color: var(--ink-3); margin-top: 0.3rem; }
    .pill-error { background: var(--err-quiet); color: var(--err); }

    /* Account management actions. */
    .account-actions { display: flex; gap: 0.5rem; }
    .btn-mini {
        background: var(--surface-2); border: 1px solid var(--border); color: var(--ink);
        font-size: var(--text-xs); font-weight: 600; padding: 0.3rem 0.7rem; border-radius: var(--radius-control); cursor: pointer;
    }
    .btn-mini:hover { border-color: var(--border-2); }
    .btn-mini:focus-visible { box-shadow: var(--focus-ring); outline: none; }
    .btn-mini-danger { color: var(--err); border-color: var(--err-line); }
    .btn-mini-danger:hover { background: var(--err-quiet); }

    .provision-block { margin-top: 3rem; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); padding: 2.5rem; max-width: 500px; }
    .provision-form { display: flex; flex-direction: column; gap: 1.5rem; }
    .input-group { display: flex; flex-direction: column; gap: 0.5rem; }
    label { font-size: var(--text-sm); font-weight: 500; color: var(--ink); }
    input { background: var(--bg-raise); border: 1px solid var(--border-2); border-radius: var(--radius-control); padding: 0.6rem 1rem; font-size: var(--text-md); outline: none; transition: border-color var(--dur-pop) var(--ease-out), box-shadow var(--dur-pop) var(--ease-out); color: var(--ink); }
    input:focus-visible { border-color: var(--border-2); box-shadow: var(--focus-ring); outline: none; }
    input:disabled { background: var(--surface-2); color: var(--ink-4); cursor: not-allowed; }

    .submit-btn { display: flex; align-items: center; justify-content: center; gap: 0.5rem; background: var(--brand-color); color: var(--brand-ink); border: none; padding: 0.75rem; border-radius: var(--radius-control); font-size: var(--text-md); font-weight: 500; cursor: pointer; transition: filter var(--dur-pop) var(--ease-out), transform var(--dur-press) var(--ease-out); margin-top: 0.5rem; }
    .submit-btn:hover:not(:disabled) { filter: brightness(1.15); }
    .submit-btn:active:not(:disabled) { transform: scale(0.97); }
    .submit-btn:focus-visible { box-shadow: var(--focus-ring); outline: none; }
    .submit-btn:disabled { background: var(--surface-3); color: var(--ink-4); cursor: not-allowed; }

    @keyframes spin { to { transform: rotate(360deg); } }
    .spinner { width: 14px; height: 14px; border: 2px solid var(--border-2); border-top-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; }
    .error-banner { background: var(--err-quiet); color: var(--err); padding: 0.75rem; border-radius: var(--radius-control); font-size: var(--text-md); border: 1px solid var(--err-line); }

    @media (max-width: 768px) {
        .admin-layout { padding: 1rem; }
        .provision-block { padding: 1.5rem; }
        .panel-header { flex-direction: column; align-items: flex-start; gap: 0.5rem; }
    }
</style>
