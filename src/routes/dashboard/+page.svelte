<script>
    import { enhance } from '$app/forms';
    import { PLANS } from '$lib/pricing.js';
    import { studioWriteAccess, GRACE_PERIOD_DAYS } from '$lib/subscription.js';
    import NavBar from '$lib/components/NavBar.svelte';

    let { data, form } = $props();
    let { user, role, userProfile, projects, activities, ownedProjectCount, onboarding, money, archivedProjects } = $derived(data);
    let isAdmin = $derived(role === 'admin');
    let isAgency = $derived(role === 'admin' || role === 'agency');
    const formatMoney = (cents) => `$${((cents || 0) / 100).toFixed(2)}`;
    // First run: an agency or admin account that owns no projects yet. The
    // settings cards still render — only the workspace card is replaced.
    let isFirstRun = $derived(isAgency && (ownedProjectCount ?? 0) === 0);
    // Project switcher: the overview surfaces every project, not just the
    // newest. The featured panel (and the onboarding CTAs) follow the
    // selection; defaults to the most recent project.
    let selectedId = $state(null);
    let activeProject = $derived(projects.find((p) => p.id === selectedId) ?? projects[0] ?? null);
    // Radiogroup keyboard support for the project pills: arrows move between
    // pills (wrapping), Home/End jump to the ends. Selection follows focus,
    // matching the click behavior.
    function pillKeydown(e, i) {
        const last = projects.length - 1;
        let next = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = i === last ? 0 : i + 1;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = i === 0 ? last : i - 1;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = last;
        if (next === null) return;
        e.preventDefault();
        selectedId = projects[next].id;
        document.querySelectorAll('.project-pill')[next]?.focus();
    }
    let isActive = $derived(userProfile?.subscription_status === 'active');
    let planName = $derived(userProfile?.plan && PLANS[userProfile.plan] ? PLANS[userProfile.plan].name : null);
    // Subscription enforcement state: drives the grace banner and read-only notice.
    let access = $derived(
        studioWriteAccess({
            role,
            subscription_status: userProfile?.subscription_status,
            subscription_past_due_since: userProfile?.subscription_past_due_since
        })
    );
    let subtitle = $derived(
        role === 'admin' ? 'Platform overview across all agencies.'
        : role === 'agency' ? 'Projects overview across your studio.'
        : 'Your project overview.'
    );

    const formatDate = (dateString) => {
        return new Date(dateString).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };

    const formatTimeAgo = (dateString) => {
        const now = new Date();
        const date = new Date(dateString);
        const seconds = Math.floor((now - date) / 1000);
        if (seconds < 60) return 'just now';
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return `${minutes}m ago`;
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return `${hours}h ago`;
        const days = Math.floor(hours / 24);
        return `${days}d ago`;
    };
</script>

<div class="app-layout">
    <div class="background-mesh"></div>
    <NavBar
        brandName={userProfile?.studio_name || 'Mise Portal'}
        extraLinks={role !== 'client' ? [{ href: '/dashboard/new', label: 'New project' }] : []}
        userEmail={user?.email ?? ''}
        avatarUrl={userProfile?.avatar_url ?? user?.user_metadata?.avatar_url ?? user?.user_metadata?.picture ?? ''}
        isClient={role === 'client'}
    />

    <main class="main-content fade-in-up">
        <section class="welcome-header">
            <div class="welcome-text">
                <h1>Welcome back</h1>
                <p class="welcome-subtitle">{subtitle}</p>
            </div>
            <div class="status-badge {isActive ? 'active' : 'inactive'}">
                <span class="badge-dot"></span>
                {isActive ? `Active${planName ? ` — ${planName}` : ''}` : 'Not subscribed'}
            </div>
        </section>

        {#if isAgency && !access.allowed}
            <div class="billing-banner billing-banner-locked">
                <div>
                    <strong>Your studio is read-only.</strong>
                    <span>{access.message}</span>
                </div>
                <a href="/settings" class="btn-secondary">Fix billing</a>
            </div>
        {:else if isAgency && access.status === 'past_due' && access.graceDaysLeft != null}
            <div class="billing-banner billing-banner-warning">
                <div>
                    <strong>Your last payment failed.</strong>
                    <span>Update your payment method within {access.graceDaysLeft} {access.graceDaysLeft === 1 ? 'day' : 'days'} to avoid interruption.</span>
                </div>
                <a href="/settings" class="btn-secondary">Update payment</a>
            </div>
        {/if}

        {#if onboarding && activeProject && onboarding[activeProject.id] && !onboarding[activeProject.id].hasPayment && projects.length > 0}
            {@const ob = onboarding[activeProject.id]}
            {@const steps = [
                { done: ob.hasProject, label: 'Create a project', cta: null },
                { done: ob.hasUpload, label: 'Upload a file to the vault', cta: 'Upload', href: `/dashboard/${activeProject.id}#files` },
                { done: ob.hasClient, label: 'Invite your client', cta: 'Invite', href: `/dashboard/${activeProject.id}#invites` },
                { done: ob.hasInvoice, label: 'Issue an invoice', hint: 'Milestones need a price before they can be invoiced.', cta: 'Create invoice', href: `/dashboard/${activeProject.id}#roadmap` },
                { done: ob.hasPayment, label: 'Get paid', cta: 'Open project', href: `/dashboard/${activeProject.id}` },
            ]}
            {@const doneCount = steps.filter((s) => s.done).length}
            {@const nextStep = steps.find((s) => !s.done)}
            <section class="card onboarding-drive" aria-label="Getting started checklist">
                <div class="onboarding-head">
                    <div>
                        <h2>Your first paid delivery</h2>
                        <p>{doneCount} of {steps.length} steps complete{projects.length > 1 ? ` — ${activeProject.project_name}` : ''}</p>
                    </div>
                    <div class="onboarding-bar" role="progressbar" aria-valuenow={doneCount} aria-valuemax={steps.length} aria-label="Onboarding progress">
                        <div class="onboarding-fill" style="width: {(doneCount / steps.length) * 100}%"></div>
                    </div>
                </div>
                <ol class="onboarding-steps">
                    {#each steps as step}
                        <li class:done={step.done} class:next={step === nextStep}>
                            <span class="step-check" aria-hidden="true">
                                {#if step.done}
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>
                                {/if}
                            </span>
                            <span class="step-label">{step.label}</span>
                            {#if !step.done && step === nextStep && step.hint}
                                <span class="step-hint">{step.hint}</span>
                            {/if}
                            {#if !step.done && step === nextStep && step.cta}
                                <a href={step.href} class="step-cta">{step.cta} &rarr;</a>
                            {/if}
                        </li>
                    {/each}
                </ol>
            </section>
        {/if}

        <div class="dashboard-grid">
            <section class="card workspace-status">
                <div class="card-head project-head">
                    <h2>{projects.length > 1 ? 'Projects' : 'Active Project'}</h2>
                    {#if projects.length > 1}
                        <span class="count-badge">{projects.length}</span>
                    {/if}
                </div>
                <div class="card-body">
                    {#if projects.length > 0}
                        {#if projects.length > 1}
                            <div class="project-pills" role="radiogroup" aria-label="Select a project">
                                {#each projects as p, i}
                                    <button
                                        type="button"
                                        role="radio"
                                        aria-checked={p.id === activeProject.id}
                                        tabindex={p.id === activeProject.id ? 0 : -1}
                                        class="project-pill"
                                        class:selected={p.id === activeProject.id}
                                        title={p.project_name}
                                        onclick={() => (selectedId = p.id)}
                                        onkeydown={(e) => pillKeydown(e, i)}
                                    >
                                        <span class="pill-dot" aria-hidden="true"></span>
                                        <span class="pill-name">{p.project_name}</span>
                                    </button>
                                {/each}
                            </div>
                        {/if}
                        <div class="workspace-info">
                            <div class="workspace-name">{activeProject.project_name}</div>
                            <div class="workspace-meta">
                                <span class="meta-item">
                                    <span class="meta-dot active"></span>
                                    {activeProject.status}
                                </span>
                                <span class="meta-item">Deployed {formatDate(activeProject.created_at)}</span>
                            </div>
                        </div>
                        <div class="quick-nav">
                            <a href="/dashboard/{activeProject.id}" class="quick-nav-link">
                                Open Project <span class="arrow">&rarr;</span>
                            </a>
                        </div>
                    {:else if isFirstRun}
                        <div class="first-run">
                            <h3>Create your first project</h3>
                            <p>
                                A project is a private workspace for one client. Add the client's
                                email and they'll see only their own work when they sign in.
                            </p>
                            <ol class="first-run-steps">
                                <li>Name the project and add the client's email.</li>
                                <li>Share the workspace link so they can sign in.</li>
                                <li>Upload files and collect approvals in one place.</li>
                            </ol>
                            <a href="/dashboard/new" class="btn-primary first-run-cta">
                                Create your first project
                            </a>
                        </div>
                    {:else}
                        <p class="empty-note">
                            {#if isAgency}
                                {#if activities.length > 0}
                                    No active project right now — create one to get started.
                                {:else}
                                    No active project yet.
                                {/if}
                            {:else}
                                No projects have been shared with you yet. Your studio will add you when your project is ready.
                            {/if}
                        </p>
                    {/if}
                </div>
            </section>

            <section class="card billing-shortcut">
                <div class="card-head">
                    <h2>Retainer & Billing</h2>
                </div>
                <div class="card-body">
                    <div class="billing-info">
                        <div class="billing-row">
                            <span class="billing-label">Plan</span>
                            <span class="billing-value">{planName ?? '—'}</span>
                        </div>
                        <div class="billing-row">
                            <span class="billing-label">Status</span>
                            <span class="billing-value status-{isActive ? 'active' : 'inactive'}">
                                {isActive ? 'Active' : 'Inactive'}
                            </span>
                        </div>
                    </div>
                    <div class="billing-actions">
                        {#if role !== 'client'}
                            <a href="/settings" class="btn-secondary">Manage Settings</a>
                            <form action="?/customerPortal" method="POST">
                                <button type="submit" class="btn-primary">Manage Billing</button>
                            </form>
                        {/if}
                        {#if form?.error}
                            <p class="form-error">{form.error}</p>
                        {/if}
                    </div>
                </div>
            </section>

            {#if isAgency}
                {@const exportYear = new Date().getFullYear()}
                {@const exportYears = [exportYear, exportYear - 1, exportYear - 2, exportYear - 3, exportYear - 4]}
                <!--
                Tax-time income export. Paid invoices → CSV for a year or a
                custom range. Plain links/forms — the endpoint returns a
                download, no JS needed. Dates are UTC day boundaries; refunds
                and adjustments are not in v1.
                -->
                <section class="card tax-export" aria-label="Tax export">
                    <div class="card-head">
                        <h2>Tax export</h2>
                    </div>
                    <div class="card-body">
                        <p class="muted-sm">Download every paid invoice as a CSV — one row per payment, plus per-currency totals. Dates are UTC.</p>
                        <div class="tax-years">
                            {#each exportYears as y (y)}
                                <a href="/api/tax-export?year={y}" class="btn-secondary btn-sm">{y}</a>
                            {/each}
                        </div>
                        <form method="GET" action="/api/tax-export" class="tax-range">
                            <label class="field">
                                From
                                <input type="date" name="from" required class="input" />
                            </label>
                            <label class="field">
                                To
                                <input type="date" name="to" required class="input" />
                            </label>
                            <button type="submit" class="btn-secondary btn-sm">Download range</button>
                        </form>
                        <p class="muted-sm fine-print">Paid invoices only — refunds and adjustments aren't included in v1. Ranges over 5,000 invoices are refused rather than truncated; split the range if that happens.</p>
                    </div>
                </section>
            {/if}

            <section class="card activity-log">
                <div class="card-head">
                    <h2>Recent Activity</h2>
                </div>
                <div class="card-body">
                    {#if activities.length > 0}
                        <div class="timeline">
                            {#each activities as activity}
                                <div class="timeline-item">
                                    <div class="timeline-marker"></div>
                                    <div class="timeline-content">
                                        <p class="timeline-desc">{activity.description}</p>
                                        <span class="timeline-time">{formatTimeAgo(activity.created_at)}</span>
                                    </div>
                                </div>
                            {/each}
                        </div>
                    {:else}
                        <p class="empty-note">No recent activity.</p>
                    {/if}
                </div>
            </section>

            {#if isAgency && money}
                <section class="card money-glance" aria-label="Client money overview">
                    <div class="card-head">
                        <h2>Client money</h2>
                    </div>
                    <div class="card-body">
                        <div class="money-rows">
                            <div class="money-row">
                                <span class="money-label">Outstanding</span>
                                <span class="money-value">{formatMoney(money.pendingCents)}</span>
                            </div>
                            <div class="money-row" class:overdue={money.overdueCount > 0}>
                                <span class="money-label">Overdue{money.overdueCount > 0 ? ` (${money.overdueCount})` : ''}</span>
                                <span class="money-value">{formatMoney(money.overdueCents)}</span>
                            </div>
                            <div class="money-row">
                                <span class="money-label">Collected</span>
                                <span class="money-value money-collected">{formatMoney(money.paidCents)}</span>
                            </div>
                            {#if money.recoveredCents > 0}
                                <div class="money-row">
                                    <span class="money-label" title="Invoices paid after Mise's automated dunning touches — money recovered by the collection ladder">Recovered by Mise</span>
                                    <span class="money-value money-collected">{formatMoney(money.recoveredCents)}</span>
                                </div>
                            {/if}
                        </div>
                        {#if money.overdueCount > 0}
                            <p class="money-note">Overdue invoices get automatic reminders — check a project for details.</p>
                        {/if}
                    </div>
                </section>
            {/if}

            {#if isAgency && (archivedProjects ?? []).length > 0}
                <section class="card archived-list" aria-label="Archived projects">
                    <div class="card-head">
                        <h2>Archived projects</h2>
                    </div>
                    <div class="card-body">
                        <ul class="archived-rows">
                            {#each archivedProjects as ap (ap.id)}
                                <li class="archived-row">
                                    <span class="archived-name">{ap.project_name}</span>
                                    <span class="archived-meta">{ap.client_email ?? 'No client email'}</span>
                                    <form method="POST" action="?/unarchiveProject" use:enhance={() => {
                                        return async ({ result, update }) => { await update(); };
                                    }}>
                                        <input type="hidden" name="project_id" value={ap.id} />
                                        <button type="submit" class="btn-secondary btn-sm-restore">Restore</button>
                                    </form>
                                </li>
                            {/each}
                        </ul>
                    </div>
                </section>
            {/if}
        </div>
    </main>
</div>

<style>
    .app-layout { min-height: 100vh; position: relative; overflow: hidden; }

    .background-mesh {
        position: absolute; top: 0; left: 0; width: 100%; height: 500px;
        background: radial-gradient(circle at 50% 0%, rgba(255,255,255,0.03) 0%, rgba(10,10,10,0) 100%);
        z-index: -1;
    }

    .main-content { max-width: 1200px; margin: 0 auto; padding: 3rem 2rem; }
    .fade-in-up { animation: fadeInUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
    @keyframes fadeInUp {
        from { opacity: 0; transform: translateY(16px); }
        to { opacity: 1; transform: translateY(0); }
    }

    .welcome-header {
        display: flex; justify-content: space-between; align-items: center;
        margin-bottom: 2.5rem; padding-bottom: 2rem;
        border-bottom: 1px solid var(--border);
    }
    .welcome-header h1 { font-size: 2rem; font-weight: 600; letter-spacing: -0.03em; margin: 0 0 0.25rem 0; color: var(--ink); }
    .welcome-subtitle { color: var(--ink-3); margin: 0; font-size: 1rem; }

    .status-badge {
        display: flex; align-items: center; gap: 0.5rem;
        padding: 0.5rem 1rem; border-radius: 9999px;
        font-size: 0.8125rem; font-weight: 500;
        border: 1px solid var(--border);
    }
    .status-badge.active { background: rgba(22, 163, 74, 0.15); color: #4ADE80; border-color: rgba(22, 163, 74, 0.30); }
    .status-badge.inactive { background: var(--surface-2); color: var(--ink-3); }
    .badge-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }

    .billing-banner {
        display: flex; align-items: center; justify-content: space-between; gap: 1rem;
        padding: 1rem 1.25rem; border-radius: 12px; margin-bottom: 1.5rem;
        font-size: 0.875rem; border: 1px solid;
    }
    .billing-banner strong { display: block; margin-bottom: 0.15rem; color: var(--ink); }
    .billing-banner span { color: var(--ink-2); }
    .billing-banner-warning { background: rgba(251, 191, 36, 0.08); border-color: rgba(251, 191, 36, 0.30); }

    .onboarding-drive { margin-bottom: 1.5rem; border-color: rgba(99, 102, 241, 0.28); background: linear-gradient(180deg, rgba(99, 102, 241, 0.07), rgba(255,255,255,0.015)); }
    .onboarding-head { display: flex; align-items: center; justify-content: space-between; gap: 1.5rem; margin-bottom: 1rem; }
    .onboarding-head h2 { margin: 0 0 0.25rem; font-size: 1rem; font-weight: 600; color: var(--ink); }
    .onboarding-head p { margin: 0; font-size: 0.8125rem; color: var(--ink-3); }
    .onboarding-bar { flex: 1; max-width: 280px; height: 6px; border-radius: 999px; background: var(--surface-3); overflow: hidden; }
    .onboarding-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #7DD3FC, #6366F1); transition: width 0.4s ease; }
    .onboarding-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
    .onboarding-steps li { display: flex; align-items: center; gap: 0.75rem; padding: 0.625rem 0.875rem; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); }
    .step-check { width: 22px; height: 22px; border-radius: 50%; border: 1.5px solid var(--border-2); display: inline-flex; align-items: center; justify-content: center; flex: none; color: #06121f; }
    .onboarding-steps li.done .step-check { background: #34D399; border-color: #34D399; color: #06121f; }
    .onboarding-steps li.done .step-label { color: var(--ink-3); text-decoration: line-through; }
    .step-label { font-size: 0.875rem; color: var(--ink-2); flex: 1; }
    .onboarding-steps li.next { border-color: rgba(99, 102, 241, 0.45); background: rgba(99, 102, 241, 0.08); }
    .onboarding-steps li.next .step-check { border-color: #6366F1; box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.2); }
    .step-cta { font-size: 0.8125rem; font-weight: 600; color: #7DD3FC; text-decoration: none; white-space: nowrap; }
    .step-cta:hover { color: #A5E3FF; }
    .step-hint { display: block; font-size: 0.75rem; color: var(--ink-3); margin-top: 0.15rem; }
    /* Client-money glance. */
    .money-rows { display: flex; flex-direction: column; gap: 0.5rem; }
    .money-row { display: flex; align-items: center; justify-content: space-between; padding: 0.5rem 0.75rem; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
    .money-label { font-size: 0.8125rem; color: var(--ink-2); font-weight: 600; }
    .money-value { font-size: 0.95rem; font-weight: 800; color: var(--ink); font-variant-numeric: tabular-nums; }
    .money-row.overdue .money-label, .money-row.overdue .money-value { color: #F87171; }
    .money-collected { color: #4ADE80; }
    .money-note { font-size: 0.75rem; color: var(--ink-3); margin: 0.75rem 0 0; }
    /* Archived projects. */
    .archived-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
    .archived-row { display: flex; align-items: center; gap: 0.75rem; padding: 0.5rem 0.75rem; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
    .archived-name { font-weight: 700; color: var(--ink-2); font-size: 0.875rem; }
    .archived-meta { font-size: 0.75rem; color: var(--ink-3); }
    .archived-row form { margin-left: auto; }
    .btn-sm-restore { font-size: 0.75rem; padding: 0.35rem 0.8rem; min-height: 32px; }
    .billing-banner-locked { background: rgba(220, 38, 38, 0.08); border-color: rgba(220, 38, 38, 0.30); }
    .billing-banner .btn-secondary { flex-shrink: 0; }

    .dashboard-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.5rem; }
    @media (max-width: 1024px) { .dashboard-grid { grid-template-columns: 1fr; } }
    @media (max-width: 768px) { .main-content { padding: 1.5rem; } .welcome-header { flex-direction: column; align-items: flex-start; gap: 1rem; } }

    .card {
        background: var(--surface); border: 1px solid var(--border);
        border-radius: 16px; padding: 1.5rem; display: flex; flex-direction: column;
        transition: border-color 0.3s ease;
    }
    .card:hover { border-color: var(--border-2); }

    .card-head { margin-bottom: 1.25rem; }
    .card-head h2 { font-size: 1rem; font-weight: 600; margin: 0; color: var(--ink); letter-spacing: -0.01em; }
    .project-head { display: flex; align-items: center; gap: 0.625rem; }
    .count-badge {
        font-size: 0.75rem; font-weight: 600; color: #7DD3FC;
        background: rgba(125, 211, 252, 0.10); border: 1px solid rgba(125, 211, 252, 0.25);
        border-radius: 9999px; padding: 0.125rem 0.5625rem; line-height: 1.4;
    }

    .project-pills {
        display: flex; gap: 0.5rem; overflow-x: auto;
        padding-bottom: 0.375rem; margin-bottom: 1.25rem;
        scrollbar-width: thin; scrollbar-color: var(--ink-4) transparent;
    }
    .project-pill {
        flex: none; display: inline-flex; align-items: center; gap: 0.5rem;
        max-width: 220px; padding: 0.5rem 0.875rem; border-radius: 9999px;
        background: var(--surface); border: 1px solid var(--border);
        color: var(--ink-2); font-size: 0.8125rem; font-weight: 500;
        cursor: pointer; transition: border-color 0.2s, background 0.2s, color 0.2s, box-shadow 0.2s;
    }
    .project-pill:hover { border-color: rgba(125, 211, 252, 0.40); color: var(--ink); }
    .project-pill.selected {
        background: rgba(99, 102, 241, 0.14); border-color: rgba(125, 211, 252, 0.55);
        color: var(--ink);
        box-shadow: 0 0 0 1px rgba(125, 211, 252, 0.25), 0 4px 16px rgba(99, 102, 241, 0.25);
    }
    .project-pill:focus-visible { outline: 2px solid #7DD3FC; outline-offset: 2px; }
    .pill-dot { width: 6px; height: 6px; border-radius: 50%; background: #10B981; flex: none; box-shadow: 0 0 8px rgba(16, 185, 129, 0.4); }
    .pill-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    .workspace-info { margin-bottom: 1.5rem; }
    .workspace-name { font-size: 1.25rem; font-weight: 600; color: var(--ink); margin-bottom: 0.5rem; letter-spacing: -0.01em; }
    .workspace-meta { display: flex; flex-direction: column; gap: 0.375rem; }
    .meta-item { font-size: 0.8125rem; color: var(--ink-3); display: flex; align-items: center; gap: 0.375rem; }
    .meta-dot { width: 6px; height: 6px; border-radius: 50%; }
    .meta-dot.active { background: #10B981; box-shadow: 0 0 8px rgba(16, 185, 129, 0.4); }

    .quick-nav { margin-top: auto; }
    .quick-nav-link { font-size: 0.875rem; font-weight: 500; color: #7DD3FC; text-decoration: none; display: inline-flex; align-items: center; gap: 0.25rem; transition: color 0.2s; }
    .quick-nav-link:hover { color: #A5E3FF; }
    .arrow { transition: transform 0.2s; }
    .quick-nav-link:hover .arrow { transform: translateX(4px); }

    .billing-info { margin-bottom: 1.5rem; display: flex; flex-direction: column; gap: 0.75rem; }
    .billing-row { display: flex; justify-content: space-between; align-items: center; }
    .billing-label { font-size: 0.8125rem; color: var(--ink-3); }
    .billing-value { font-size: 0.875rem; font-weight: 500; color: var(--ink); }
    .billing-value.status-active { color: #4ADE80; }
    .billing-value.status-inactive { color: var(--ink-3); }

    .billing-actions { display: flex; flex-direction: column; gap: 0.75rem; margin-top: auto; }
    .form-error { color: #F87171; font-size: 0.8125rem; margin: 0; }
    /* Tax export card. */
    .tax-export .card-body { display: flex; flex-direction: column; gap: 0.75rem; }
    .tax-export .muted-sm { color: var(--ink-3); font-size: 0.8125rem; margin: 0; }
    .tax-export .fine-print { font-size: 0.75rem; }
    .tax-years { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .tax-years .btn-sm { padding: 0.375rem 0.75rem; font-size: 0.8125rem; }
    .tax-range { display: flex; flex-wrap: wrap; align-items: end; gap: 0.5rem; }
    .tax-range .field { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.8125rem; color: var(--ink-2); }
    .tax-range .input {
        background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px;
        color: var(--ink); padding: 0.5rem 0.625rem; font-size: 0.875rem; color-scheme: dark;
    }
    .tax-range .btn-sm { padding: 0.5rem 0.875rem; font-size: 0.8125rem; cursor: pointer; }
    .btn-secondary {
        display: inline-flex; justify-content: center; align-items: center;
        background: var(--surface-3); color: var(--ink); text-decoration: none;
        padding: 0.625rem 1rem; border-radius: 8px; font-size: 0.875rem; font-weight: 500;
        border: 1px solid var(--border); transition: background 0.2s, border-color 0.2s;
    }
    .btn-secondary:hover { background: var(--surface-3); border-color: var(--border-2); }
    .btn-primary {
        display: inline-flex; justify-content: center; align-items: center;
        background: linear-gradient(135deg, #7DD3FC, #6366F1); color: #06121f; text-decoration: none; border: none;
        padding: 0.625rem 1rem; border-radius: 8px; font-size: 0.875rem; font-weight: 500;
        cursor: pointer; transition: background 0.2s, transform 0.2s; width: 100%;
    }
    .btn-primary:hover { filter: brightness(1.08); transform: scale(1.02); }
    .btn-primary:focus { outline: none; box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.25); }

    .timeline { display: flex; flex-direction: column; gap: 1rem; max-height: 320px; overflow-y: auto; }
    .timeline-item { display: flex; gap: 0.75rem; align-items: flex-start; }
    .timeline-marker { width: 8px; height: 8px; border-radius: 50%; background: #6366F1; margin-top: 0.375rem; flex-shrink: 0; }
    .timeline-content { flex: 1; min-width: 0; }
    .timeline-desc { font-size: 0.8125rem; color: var(--ink); margin: 0 0 0.125rem 0; line-height: 1.5; }
    .timeline-time { font-size: 0.75rem; color: var(--ink-4); }

    .empty-note { font-size: 0.875rem; color: var(--ink-3); margin: 0; }

    .first-run { display: flex; flex-direction: column; align-items: flex-start; gap: 0.875rem; }
    .first-run h3 { font-size: 1.0625rem; font-weight: 600; color: var(--ink); margin: 0; letter-spacing: -0.01em; }
    .first-run p { font-size: 0.875rem; color: var(--ink-3); margin: 0; line-height: 1.6; }
    .first-run-steps { margin: 0; padding-left: 1.125rem; display: flex; flex-direction: column; gap: 0.375rem; }
    .first-run-steps li { font-size: 0.8125rem; color: var(--ink-3); line-height: 1.5; }
    .first-run-steps li::marker { color: var(--ink-4); }
    .first-run-cta { width: auto; margin-top: 0.25rem; }
</style>
