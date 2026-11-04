<script>
    import { enhance } from '$app/forms';
    import { onMount, tick } from 'svelte';
    import { fade, scale } from 'svelte/transition';
    import { PLANS } from '$lib/pricing.js';
    import { studioWriteAccess, GRACE_PERIOD_DAYS } from '$lib/subscription.js';
    import { localTrialDaysLeft } from '$lib/noCardTrial.js';
    import NavBar from '$lib/components/NavBar.svelte';
    import AppSidebar from '$lib/components/AppSidebar.svelte';
    import ActivityRail from '$lib/components/ActivityRail.svelte';
    import StatusPill from '$lib/components/StatusPill.svelte';
    import { CLIENT_SAFE_TYPES, clientActivityDetail } from '$lib/activityFeed.js';
    import { slideover } from '$lib/slideover.svelte.js';
    import { reveal } from '$lib/actions/reveal.js';

    let { data, form } = $props();
    let { user, role, userProfile, projects, activities, ownedProjectCount, onboarding, money, archivedProjects, outstandingInvoices, actionItems } = $derived(data);

    // The sidebar shell replaces the top NavBar for studio roles; the
    // sidebar search filters the project selector.
    // The workspace shell is the studio seat's UI (sidebar + rail). The
    // client seat keeps its own portal presentation — a role split, not a
    // UI generation split (the feature flag retired 2026-10-27).
    let studioShell = $derived(role !== 'client');
    let searchTerm = $state('');

    /* Feeling Standard (2026-11-03): the New Project pop-out card.
       Plain clicks open it in place; modified clicks keep the
       /dashboard/new page (the fallback). */
    let npOpen = $state(false);
    let npError = $state('');
    let npSubmitting = $state(false);
    /** @type {HTMLElement | null} */
    let npTriggerEl = null;
    /** @param {MouseEvent} e */
    function npTrigger(e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        npTriggerEl = /** @type {HTMLElement} */ (e.currentTarget);
        npError = '';
        npOpen = true;
        document.body.style.overflow = 'hidden';
        setTimeout(() => document.getElementById('np-name')?.focus(), 60);
    }
    function npClose() {
        npOpen = false;
        document.body.style.overflow = '';
        npTriggerEl?.focus();
    }
    /** @param {KeyboardEvent} e */
    function npKey(e) {
        if (e.key === 'Escape' && npOpen) npClose();
    }
    onMount(() => {
        const q = new URLSearchParams(window.location.search).get('q');
        if (q) searchTerm = q;
    });
    let visibleProjects = $derived(
        searchTerm.trim()
            ? projects.filter((p) => `${p.project_name ?? ''} ${p.client_email ?? ''}`.toLowerCase().includes(searchTerm.trim().toLowerCase()))
            : projects
    );
    // Svelte's JS transitions ignore the CSS reduced-motion kill-switch, so
    // gate their durations here: reduced motion means instant, not animated.
    const reduceMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let isAdmin = $derived(role === 'admin');
    let isAgency = $derived(role === 'admin' || role === 'agency');
    /** @param {number} cents */
    const formatMoney = (cents) => `$${((cents || 0) / 100).toFixed(2)}`;
    // First run: an agency or admin account that owns no projects yet. The
    // settings cards still render — only the workspace card is replaced.
    let isFirstRun = $derived(isAgency && (ownedProjectCount ?? 0) === 0);
    // Project switcher: the overview surfaces every project, not just the
    // newest. The featured panel (and the onboarding CTAs) follow the
    // selection; defaults to the most recent project.
    let selectedId = $state(null);
    let activeProject = $derived(projects.find((p) => p.id === selectedId) ?? projects[0] ?? null);
    // Radiogroup keyboard support lives with the segmented-control helpers
    // below (segKeydown). Selection follows focus, matching click behavior.
    // Onboarding checklist dismissal: once the studio has outgrown the
    // getting-started list, it can be hidden for good (localStorage).
    let onboardDismissed = $state(false);
    onMount(() => {
        try { onboardDismissed = localStorage.getItem('mise-onboarding-dismissed') === '1'; } catch { /* storage unavailable */ }
    });
    function dismissOnboarding() {
        onboardDismissed = true;
        try { localStorage.setItem('mise-onboarding-dismissed', '1'); } catch { /* storage unavailable */ }
    }
    // Outstanding invoice checkout: same flow as the project page's
    // startCheckout — POST to /api/invoices/[id]/checkout, then navigate to
    // the Stripe URL. Shared so clients can pay from the dashboard without
    // drilling into each project.
    let checkingOut = $state(/** @type {string | null} */ (null));
    let checkoutError = $state('');
    /** @param {string} invoiceId @param {string} projectId */
    async function startCheckout(invoiceId, projectId) {
        checkingOut = invoiceId;
        checkoutError = '';
        try {
            const res = await fetch(`/api/invoices/${invoiceId}/checkout`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ project_id: projectId })
            });
            const resData = await res.json();
            if (!res.ok) throw new Error(resData?.message || 'Checkout failed.');
            if (!resData?.url) throw new Error('Stripe did not return a checkout link.');
            // Break out of any iframe (portal slide-over) — Stripe refuses framing.
            if (window.self !== window.top && window.top) window.top.location.href = resData.url;
            else window.location.href = resData.url;
        } catch (err) {
            checkingOut = null;
            const raw = err instanceof Error ? err.message : '';
            checkoutError =
                (raw ? raw + ' ' : '') +
                "Checkout couldn't start — try again, or contact your studio if it keeps failing.";
        }
    }
    // Studio tools modal state and behavior live near the activity helpers
    // (initial focus, focus trap, Escape, focus restore on close).
    let isActive = $derived(userProfile?.subscription_status === 'active');
    let planName = $derived(userProfile?.plan && PLANS[/** @type {'solo' | 'studio' | 'whitelabel'} */ (userProfile.plan)] ? PLANS[/** @type {'solo' | 'studio' | 'whitelabel'} */ (userProfile.plan)].name : null);
    // Subscription enforcement state: drives the grace banner and read-only notice.
    let access = $derived(
        studioWriteAccess({
            role,
            subscription_status: userProfile?.subscription_status,
            subscription_past_due_since: /** @type {any} */ (userProfile)?.subscription_past_due_since,
            trial_ends_at: /** @type {any} */ (userProfile)?.trial_ends_at
        })
    );
    // No-card trial countdown for the banner (null when not on a local trial).
    let trialDaysLeft = $derived(localTrialDaysLeft(userProfile));
    let subtitle = $derived(
        role === 'admin' ? 'Platform overview across all agencies.'
        : role === 'agency' ? 'Projects overview across your studio.'
        : 'Your project overview.'
    );

    /** @param {string} dateString */
    const formatDate = (dateString) => {
        return new Date(dateString).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };

    /** @param {string} dateString */
    const formatTimeAgo = (dateString) => {
        const now = new Date();
        const date = new Date(dateString);
        const seconds = Math.floor(((/** @type {any} */ (now)) - (/** @type {any} */ (date))) / 1000);
        if (seconds < 60) return 'just now';
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return `${minutes}m ago`;
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return `${hours}h ago`;
        const days = Math.floor(hours / 24);
        return `${days}d ago`;
    };

    // Project segmented control: a sliding indicator follows the selected
    // segment (Linear/Vercel tab idiom). Selection follows focus.
    /** @type {HTMLElement | null} */
    let segWrap = $state(null);
    /** @type {HTMLElement | null} */
    let segIndicator = $state(null);

    function positionSeg() {
        const wrap = segWrap, ind = segIndicator;
        if (!wrap || !ind) return;
        /** @type {HTMLElement | null} */
        const active = wrap.querySelector('[aria-checked="true"]');
        if (!active) { ind.style.opacity = '0'; return; }
        ind.style.opacity = '1';
        ind.style.transform = `translateX(${active.offsetLeft}px)`;
        ind.style.width = `${active.offsetWidth}px`;
    }

    /** @param {KeyboardEvent} e @param {number} i */
    function segKeydown(e, i) {
        const last = projects.length - 1;
        let next = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = i === last ? 0 : i + 1;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = i === 0 ? last : i - 1;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = last;
        if (next === null) return;
        e.preventDefault();
        selectedId = projects[next].id;
        /** @type {HTMLElement | undefined} */ (segWrap?.querySelectorAll('.seg-btn')[next])?.focus();
    }

    $effect(() => {
        // Reposition the indicator when selection or the project list changes.
        selectedId; projects;
        tick().then(positionSeg);
    });

    $effect(() => {
        window.addEventListener('resize', positionSeg);
        return () => window.removeEventListener('resize', positionSeg);
    });

    // Absolute timestamp for tooltips; activity feed shows relative time with
    // the full date available on hover (Stripe/Linear activity idiom).
    /** @param {string} dateString */
    const formatDateTime = (dateString) =>
        new Date(dateString).toLocaleString('en-US', {
            month: 'short', day: 'numeric', year: 'numeric',
            hour: 'numeric', minute: '2-digit'
        });

    /** @param {string} dateString */
    function dayLabel(dateString) {
        const d = new Date(dateString);
        const now = new Date();
        /** @param {Date} a @param {Date} b */
        const sameDay = (a, b) =>
            a.getFullYear() === b.getFullYear() &&
            a.getMonth() === b.getMonth() &&
            a.getDate() === b.getDate();
        if (sameDay(d, now)) return 'Today';
        const yest = new Date(now);
        yest.setDate(yest.getDate() - 1);
        if (sameDay(d, yest)) return 'Yesterday';
        return d.toLocaleDateString('en-US', {
            month: 'long', day: 'numeric',
            year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric'
        });
    }

    /** @param {Array<{ created_at: string }>} list */
    function groupActivities(list) {
        /** @type {Array<{ label: string, items: Array<any> }>} */
        const groups = [];
        for (const a of list ?? []) {
            const label = dayLabel(a.created_at);
            const last = groups[groups.length - 1];
            if (last && last.label === label) last.items.push(a);
            else groups.push({ label, items: [a] });
        }
        return groups;
    }
    // CLIENT-1 (dashboard path): this page's activity feed renders the
    // same project_activities rows the project page's rail gates. For a
    // client-role account the timeline gets the identical treatment —
    // restricted to CLIENT_SAFE_TYPES, details neutralized — so no
    // surface tells the client the studio's story. Studio: verbatim.
    let feedActivities = $derived(
        role === 'client'
            ? (activities ?? [])
                  .filter((a) => CLIENT_SAFE_TYPES.has(a.action_type))
                  .map((a) => ({ ...a, description: clientActivityDetail(a.action_type, a.description) }))
            : (activities ?? [])
    );
    let groupedActivities = $derived(groupActivities(feedActivities));

    // Studio tools modal: full keyboard support — initial focus lands in the
    // dialog, Tab cycles inside it, Escape closes, focus returns to the
    // button that opened it.
    let toolsOpen = $state(false);
    let toolsTab = $state('billing');
    /** @type {HTMLElement | null} */
    let toolsLauncher = $state(null);
    /** @type {HTMLElement | null} */
    let modalCard = $state(null);

    /** @param {string} tab @param {Event} e */
    function openTools(tab, e) {
        toolsLauncher = /** @type {HTMLElement | null} */ (e?.currentTarget ?? null);
        toolsTab = tab;
        toolsOpen = true;
    }

    function closeTools() {
        toolsOpen = false;
        toolsLauncher?.focus();
    }

    const TOOL_TABS = ['billing', 'tax'];

    /** @param {KeyboardEvent} e */
    function tabKeydown(e) {
        const tabs = [...TOOL_TABS, ...((archivedProjects ?? []).length > 0 ? ['archived'] : [])];
        const i = tabs.indexOf(toolsTab);
        let next = null;
        if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
        else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
        if (next === null) return;
        e.preventDefault();
        toolsTab = next;
        tick().then(() => /** @type {HTMLElement | null} */ (modalCard?.querySelector(`[data-tab="${next}"]`))?.focus());
    }

    $effect(() => {
        if (!toolsOpen) return;
        document.body.style.overflow = 'hidden';
        const onKey = /** @param {KeyboardEvent} e */ (e) => {
            if (e.key === 'Escape') { closeTools(); return; }
            if (e.key === 'Tab') {
                const card = modalCard;
                if (!card) return;
                const list = /** @type {HTMLElement[]} */ ([...card.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')])
                    .filter((el) => !(/** @type {HTMLButtonElement} */ (el).disabled) && el.offsetParent !== null);
                if (list.length === 0) return;
                const first = list[0], last = list[list.length - 1];
                if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
            }
        };
        window.addEventListener('keydown', onKey);
        tick().then(() => modalCard?.focus());
        return () => {
            document.body.style.overflow = '';
            window.removeEventListener('keydown', onKey);
        };
    });
</script>

<svelte:head>
    <title>Overview — Mise Portal</title>
</svelte:head>

<svelte:window onkeydown={npKey} />
<div class="app-layout">
    <div class="background-mesh"></div>
    {#if studioShell}
        <AppSidebar
            active="dashboard"
            projectId={activeProject?.id}
            projectName={activeProject?.project_name ?? null}
            studioName={userProfile?.studio_name || 'Mise Portal'}
            logoUrl={data.studioLogoUrl}
            cardSubline={user?.email ?? ''}
            foundingLabel={data.foundingPillLabel}
            searchValue={searchTerm}
            onSearch={(q) => (searchTerm = q)}
        />
        <ActivityRail activities={activities ?? []} isClient={role === 'client'} />
    {:else}
    <NavBar
        brandName={userProfile?.studio_name || 'Mise Portal'}
        extraLinks={role !== 'client' ? [{ href: '/dashboard/new', label: 'New project' }] : []}
        userEmail={user?.email ?? ''}
        avatarUrl={userProfile?.avatar_url ?? user?.user_metadata?.avatar_url ?? user?.user_metadata?.picture ?? ''}
        isClient={role === 'client'}
    />
    {/if}

    <main class="main-content fade-in-up" class:mirror-fluid={studioShell}>
        {#if studioShell && money}
            <!-- Dashboard alignment (demo spec surface 1, transposed):
                 the dashboard is the portal's Projects tab — workspace
                 title + tab row, a stat row with a solid hero card
                 (Collected), insight cards (our action items), and the
                 Project Workspace list. The tab row and the sidebar act
                 on the featured project (P1 entry model). D1's Recent
                 Invoices / Vault Files cards retire from this zone —
                 their composition lives on the project Overview (D1/V1);
                 the legacy dashboard below is untouched. -->
            <section class="mirror-overview" aria-label="Studio overview" use:reveal>
                <div class="da-head">
                    <p class="da-title">{userProfile?.studio_name || 'Mise Portal'}</p>
                    <nav class="da-tabs" aria-label={activeProject ? `Workspace · ${activeProject.project_name}` : 'Workspace'}>
                        <span class="da-tab active" aria-current="page">Projects</span>
                        {#if activeProject}
                            <!-- Workspace tabs scope (2026-11-03): the four tabs
                                 are the SELECTED project's tools, not global
                                 views — the row names that project before
                                 them. Destinations and selection behavior
                                 are unchanged. -->
                            <span class="da-tab-scope">{activeProject.project_name}</span>
                            <a class="da-tab" href={`/project/${activeProject.id}#messages`}>Messages</a>
                            <a class="da-tab" href={`/project/${activeProject.id}#agreements`}>Contracts</a>
                            <a class="da-tab" href={`/project/${activeProject.id}#invoices`}>Invoices</a>
                            <a class="da-tab" href={`/project/${activeProject.id}#vault`}>Vault</a>
                        {/if}
                    </nav>
                </div>
                <div class="da-stats">
                    <div class="da-stat hero"><strong>{formatMoney(money.paidCents)}</strong><p>Collected</p></div>
                    <div class="da-stat"><strong>{formatMoney(money.pendingCents + money.overdueCents)}</strong><p>Outstanding</p></div>
                    <div class="da-stat"><strong class:da-bad={money.overdueCount > 0}>{money.overdueCount}</strong><p>Overdue</p></div>
                    <div class="da-stat"><strong>{formatMoney(money.recoveredCents)}</strong><p>Recovered by Mise</p></div>
                </div>
                {#if actionItems && actionItems.length > 0}
                    {@const insightItems = actionItems.filter((i) => i.type !== 'overdue_invoice')}
                    <div class="da-insights">
                        {#if money && money.overdueCount > 0}
                            <div class="da-insight da-high">
                                <p class="da-insight-t">Overdue invoices</p>
                                <p class="da-insight-s">{money.overdueCount} unpaid — {formatMoney(money.overdueCents)} outstanding</p>
                                <a class="da-outline" href="#action-required">Review</a>
                            </div>
                        {/if}
                        {#each insightItems.slice(0, money && money.overdueCount > 0 ? 3 : 4) as item (item.id)}
                            <div class="da-insight" class:da-high={item.priority === 'high'}>
                                <p class="da-insight-t">{item.title}</p>
                                <p class="da-insight-s">{item.detail}</p>
                                <a class="da-outline" href={`/project/${item.projectId}`}>Review</a>
                            </div>
                        {/each}
                    </div>
                {/if}
                <div class="mirror-card">
                    <div class="mirror-card-h da-card-h">
                        <h2>Project Workspace</h2>
                        <a class="da-new" href="/dashboard/new" onclick={npTrigger}>+ New project</a>
                    </div>
                    {#if visibleProjects.length === 0}
                        <p class="mirror-empty">{projects.length === 0 ? 'No projects yet.' : 'No projects match your search.'}</p>
                    {:else}
                        {#each visibleProjects as p (p.id)}
                            <a class="da-row" href={`/project/${p.id}`}>
                                <span class="da-chip" aria-hidden="true">{(p.project_name ?? 'P').slice(0, 1).toUpperCase()}</span>
                                <span class="da-row-main">
                                    <span class="mirror-row-t">{p.project_name}</span>
                                    <span class="mirror-row-s">{p.client_email ?? ''}</span>
                                </span>
                                <StatusPill variant={p.status === 'active' ? 'done' : 'neutral'} label={p.status} />
                                <span class="da-row-date">{formatDate(p.created_at)}</span>
                            </a>
                        {/each}
                    {/if}
                </div>
            </section>
        {/if}
        <section class="welcome-header" use:reveal>
            <div class="welcome-text">
                <h1>Overview</h1>
                <p class="welcome-subtitle">{subtitle}</p>
            </div>
            <div class="header-actions">
                {#if isAgency}
                    <div class="tools-cluster" role="group" aria-label="Studio tools">
                        <button type="button" class="tool-btn" onclick={(e) => openTools('billing', e)}>Manage billing</button>
                        <button type="button" class="tool-btn" onclick={(e) => openTools('tax', e)}>Export taxes</button>
                        {#if (archivedProjects ?? []).length > 0}
                            <button type="button" class="tool-btn" onclick={(e) => openTools('archived', e)}>View archived ({(archivedProjects ?? []).length})</button>
                        {/if}
                    </div>
                {/if}
                {#if role !== 'client'}
                    <!-- CLIENT-4: subscription state describes the STUDIO's
                         account. A client is a guest of that subscription —
                         the badge (esp. "Not subscribed") is suppressed for
                         client-role accounts. Studio/owner roles unchanged. -->
                    <div class="status-badge {isActive ? 'active' : 'inactive'}">
                        <span class="badge-dot"></span>
                        {isActive ? `Active${planName ? ` — ${planName}` : ''}` : 'Not subscribed'}
                    </div>
                {/if}
            </div>
        </section>

        {#if !isAgency && (outstandingInvoices ?? []).length > 0}
            <section class="outstanding-balance" aria-label="Outstanding balance" use:reveal>
                <div class="outstanding-header">
                    <div>
                        <h2>Outstanding Balance</h2>
                        <p class="outstanding-sub">Paying an invoice releases the locked files it covers automatically.</p>
                    </div>
                    <div class="outstanding-total">
                        {formatMoney((outstandingInvoices ?? []).reduce(/** @param {number} sum @param {{ amount_cents?: number | null }} inv */ (sum, inv) => sum + (inv.amount_cents || 0), 0))}
                    </div>
                </div>
                {#if checkoutError}
                    <p class="checkout-error" role="alert">{checkoutError}</p>
                {/if}
                <ul class="outstanding-list">
                    {#each (outstandingInvoices ?? []) as inv (inv.id)}
                        <li class="outstanding-row">
                            <div class="outstanding-info">
                                <span class="outstanding-project">{inv.project_name}</span>
                                <span class="outstanding-meta">
                                    {formatMoney(inv.amount_cents)}
                                    · {#if inv.status === 'overdue'}Overdue{#if inv.due_date} · due {formatDate(inv.due_date)}{/if}{:else if inv.due_date}Due {formatDate(inv.due_date)}{:else}Due on receipt{/if}
                                </span>
                            </div>
                            <button
                                type="button"
                                class="btn-brand pay-btn"
                                disabled={checkingOut === inv.id}
                                onclick={() => startCheckout(inv.id, inv.project_id)}
                            >{checkingOut === inv.id ? 'Starting checkout…' : 'Pay now'}</button>
                        </li>
                    {/each}
                </ul>
            </section>
        {/if}

        {#if isAgency && !access.allowed}
            <div class="billing-banner billing-banner-locked">
                <div>
                    <strong>Your studio is read-only.</strong>
                    <span>{access.message}</span>
                </div>
                <a href="/settings" class="btn-secondary">Fix billing</a>
            </div>
        {:else if isAgency && trialDaysLeft != null}
            <div class="billing-banner billing-banner-warning">
                <div>
                    <strong>Studio trial — {trialDaysLeft} {trialDaysLeft === 1 ? 'day' : 'days'} left.</strong>
                    <span>Add your card in Settings → Billing before it ends to keep creating without a pause.</span>
                </div>
                <a href="/settings#billing" class="btn-secondary">Add your card</a>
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

        <!-- AC-2: the legacy money strip is retired — the mirror zone above
             carries the single money story (Outstanding = pending +
             overdue). The strip's narrower pending-only figure
             contradicted it on the same page. The actions row
             (Manage billing / Export taxes / plan badge) lives in
             the welcome header and is untouched. -->
        {#if isAgency && actionItems && actionItems.length > 0}
            <section class="action-inbox" id="action-required" aria-label="Action required" use:reveal>
                <h2 class="section-title">Action required</h2>
                <ul class="action-list">
                    {#each actionItems as item}
                        <li class="action-item" class:priority-high={item.priority === 'high'}>
                            <div class="action-content">
                                <span class="action-title">{item.title}</span>
                                <span class="action-detail">{item.detail}</span>
                            </div>
                            <a href="/project/{item.projectId}" class="btn-ghost btn-sm">Review</a>
                        </li>
                    {/each}
                </ul>
            </section>
        {/if}

        {#if !onboardDismissed && onboarding && activeProject && /** @type {Record<string, any>} */ (onboarding)[activeProject.id] && !(/** @type {Record<string, any>} */ (onboarding)[activeProject.id]).hasPayment && projects.length > 0}
            {@const ob = /** @type {Record<string, any>} */ (onboarding)[activeProject.id]}
            {@const steps = [
                { done: ob.hasProject, label: 'Create a project', cta: null },
                { done: ob.hasUpload, label: 'Upload a file to the vault', cta: 'Upload', href: studioShell ? `/project/${activeProject.id}#vault` : `/dashboard/${activeProject.id}#files` },
                { done: ob.hasClient, label: 'Invite your client', cta: 'Invite', href: studioShell ? `/project/${activeProject.id}#invites` : `/dashboard/${activeProject.id}#invites` },
                { done: ob.hasInvoice, label: 'Issue an invoice', hint: 'Milestones need a price before they can be invoiced.', cta: 'Create invoice', href: studioShell ? `/project/${activeProject.id}#invoices` : `/dashboard/${activeProject.id}#roadmap` },
                { done: ob.hasPayment, label: 'Get paid', cta: 'Open project', href: studioShell ? `/project/${activeProject.id}` : `/dashboard/${activeProject.id}` },
            ]}
            {@const doneCount = steps.filter((s) => s.done).length}
            {@const nextStep = steps.find((s) => !s.done)}
            <section class="card onboarding-drive" aria-label="Getting started checklist" use:reveal>
                <div class="onboarding-head">
                    <div>
                        <h2>Your first paid delivery</h2>
                        <p>{doneCount} of {steps.length} steps complete{projects.length > 1 ? ` — ${activeProject.project_name}` : ''}</p>
                    </div>
                    <div class="onboarding-bar" role="progressbar" aria-valuenow={doneCount} aria-valuemax={steps.length} aria-label="Onboarding progress">
                        <div class="onboarding-fill" style="--fill: {steps.length ? doneCount / steps.length : 0}"></div>
                    </div>
                    <button type="button" class="onboard-dismiss" onclick={dismissOnboarding}>Dismiss</button>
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
                                {#if studioShell}
                                    <a href={step.href} class="step-cta">{step.cta} &rarr;</a>
                                {:else}
                                    <a href={step.href} class="step-cta" use:slideover={{ title: activeProject.project_name ?? 'Project', subtitle: step.label }}>{step.cta} &rarr;</a>
                                {/if}
                            {/if}
                        </li>
                    {/each}
                </ol>
            </section>
        {/if}

        <div class="dashboard-grid">
            <section class="card workspace-status" use:reveal>
                <div class="card-head project-head">
                    <h2>{projects.length > 1 ? 'Projects' : 'Active Project'}</h2>
                    {#if projects.length > 1}
                        <span class="count-badge">{projects.length}</span>
                    {/if}
                </div>
                <div class="card-body">
                    {#if projects.length > 0}
                        {#if projects.length > 1}
                            <div class="project-seg" role="radiogroup" aria-label="Select a project" bind:this={segWrap}>
                                <span class="seg-indicator" aria-hidden="true" bind:this={segIndicator}></span>
                                {#each visibleProjects as p, i}
                                    <button
                                        type="button"
                                        role="radio"
                                        aria-checked={p.id === activeProject.id}
                                        tabindex={p.id === activeProject.id ? 0 : -1}
                                        class="seg-btn"
                                        class:selected={p.id === activeProject.id}
                                        title={p.project_name}
                                        onclick={() => (selectedId = p.id)}
                                        onkeydown={(e) => segKeydown(e, i)}
                                    >
                                        <span class="seg-dot" aria-hidden="true"></span>
                                        <span class="seg-name">{p.project_name}</span>
                                    </button>
                                {/each}
                            </div>
                        {/if}
                        <div class="workspace-featured">
                        {#if studioShell}
                            <a class="workspace-info p1-open" href={`/project/${activeProject.id}`}>
                                <div class="workspace-name">{activeProject.project_name}</div>
                                <div class="workspace-meta">
                                    <span class="meta-item">
                                        <span class="meta-dot active"></span>
                                        {activeProject.status}
                                    </span>
                                    <span class="meta-item">Deployed {formatDate(activeProject.created_at)}</span>
                                </div>
                            </a>
                        {:else}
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
                            <a
                                href={role === 'client' ? `/project/${activeProject.id}` : `/dashboard/${activeProject.id}`}
                                class="quick-nav-link"
                                use:slideover={{ title: activeProject.project_name ?? 'Project', subtitle: role === 'client' ? 'Client portal' : 'Project overview' }}
                            >
                                Open Project <span class="arrow">&rarr;</span>
                            </a>
                        </div>
                        {/if}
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
                            <a href="/dashboard/new" class="btn-primary first-run-cta" onclick={npTrigger}>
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


            <section class="card activity-log" use:reveal>
                <div class="card-head">
                    <h2>Recent Activity</h2>
                </div>
                <div class="card-body">
                    {#if groupedActivities.length > 0}
                        <div class="timeline">
                            {#each groupedActivities as group}
                                <div class="timeline-band">{group.label}</div>
                                {#each group.items as activity}
                                    <div class="timeline-item">
                                        <div class="timeline-marker"></div>
                                        <div class="timeline-content">
                                            <p class="timeline-desc">{activity.description}</p>
                                            <span class="timeline-time" title={formatDateTime(activity.created_at)}>{formatTimeAgo(activity.created_at)}</span>
                                        </div>
                                    </div>
                                {/each}
                            {/each}
                        </div>
                    {:else}
                        <p class="empty-note">No recent activity.</p>
                    {/if}
                </div>
            </section>
        </div>

        {#if toolsOpen}
            <div class="modal-backdrop" role="button" tabindex="0" aria-label="Close dialog" in:fade={{ duration: reduceMotion ? 0 : 150 }} out:fade={{ duration: reduceMotion ? 0 : 180 }} onclick={closeTools} onkeydown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') closeTools(); }}>
                <div class="modal-card" role="dialog" aria-modal="true" aria-label="Studio tools" tabindex="-1" bind:this={modalCard} in:scale={{ duration: reduceMotion ? 0 : 220, start: 0.96 }} out:scale={{ duration: reduceMotion ? 0 : 180, start: 0.96 }} onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
                    <div class="modal-head">
                        <div class="modal-tabs" role="tablist" aria-label="Studio tools" tabindex="0" onkeydown={tabKeydown}>
                            <button type="button" role="tab" id="tools-tab-billing" aria-controls="tools-panel-billing" data-tab="billing" aria-selected={toolsTab === 'billing'} tabindex={toolsTab === 'billing' ? 0 : -1} class="modal-tab" class:active={toolsTab === 'billing'} onclick={() => (toolsTab = 'billing')}>Billing</button>
                            <button type="button" role="tab" id="tools-tab-tax" aria-controls="tools-panel-tax" data-tab="tax" aria-selected={toolsTab === 'tax'} tabindex={toolsTab === 'tax' ? 0 : -1} class="modal-tab" class:active={toolsTab === 'tax'} onclick={() => (toolsTab = 'tax')}>Tax export</button>
                            {#if (archivedProjects ?? []).length > 0}
                                <button type="button" role="tab" id="tools-tab-archived" aria-controls="tools-panel-archived" data-tab="archived" aria-selected={toolsTab === 'archived'} tabindex={toolsTab === 'archived' ? 0 : -1} class="modal-tab" class:active={toolsTab === 'archived'} onclick={() => (toolsTab = 'archived')}>Archived</button>
                            {/if}
                        </div>
                        <button type="button" class="modal-close" onclick={closeTools} aria-label="Close studio tools">✕</button>
                    </div>
                    <div class="modal-body">
                        {#if toolsTab === 'billing'}
                            <div role="tabpanel" id="tools-panel-billing" aria-labelledby="tools-tab-billing" tabindex="0">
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
                                    <a href="/settings" class="btn-primary">Manage Settings</a>
                                    <form action="?/customerPortal" method="POST">
                                        <button type="submit" class="btn-primary">Manage Billing</button>
                                    </form>
                                {/if}
                                {#if form?.error}
                                    <p class="form-error">{form.error}</p>
                                {/if}
                            </div>
                            </div>
                        {:else if toolsTab === 'tax'}
                            {@const exportYear = new Date().getFullYear()}
                            {@const exportYears = [exportYear, exportYear - 1, exportYear - 2, exportYear - 3, exportYear - 4]}
                            <div role="tabpanel" id="tools-panel-tax" aria-labelledby="tools-tab-tax" tabindex="0">
                            <div class="tax-panel">
                                <p class="muted-sm">Download every paid invoice as a CSV — one row per payment, plus per-currency totals. Dates are UTC.</p>
                                <div class="tax-years">
                                    {#each exportYears as y (y)}
                                        <a href="/api/tax-export?year={y}" class="btn-primary btn-sm">{y}</a>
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
                                    <button type="submit" class="btn-primary btn-sm">Download range</button>
                                </form>
                                <p class="muted-sm fine-print">Paid invoices only — refunds and adjustments aren't included in v1. Ranges over 5,000 invoices are refused rather than truncated; split the range if that happens.</p>
                            </div>
                            </div>
                        {:else if toolsTab === 'archived'}
                            <div role="tabpanel" id="tools-panel-archived" aria-labelledby="tools-tab-archived" tabindex="0">
                            {#if (archivedProjects ?? []).length > 0}
                                <ul class="archived-rows">
                                    {#each (archivedProjects ?? []) as ap (ap.id)}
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
                            {:else}
                                <p class="empty-note">No archived projects.</p>
                            {/if}
                            </div>
                        {/if}
                    </div>
                </div>
            </div>
        {/if}
    </main>
</div>

<!-- Feeling Standard (2026-11-03): New Project as an in-place pop-out
     card over the REAL /dashboard/new create action — the destination
     comes to the user; the page stays as the fallback (modified clicks
     and no-JS follow the links). G1: scrim, Esc, and the close control
     all close it, and focus returns to the trigger. -->
{#if npOpen}
    <div class="np-overlay">
        <button type="button" class="np-scrim" aria-label="Close" onclick={npClose}></button>
        <div class="np-pop" role="dialog" aria-modal="true" aria-label="New Project">
            <button type="button" class="np-x" aria-label="Close" onclick={npClose}>✕</button>
            <h2 class="np-title">New project</h2>
            <p class="np-sub">A project is a private workspace for one client. They'll see only their own files and approvals.</p>
            <form method="POST" action="/dashboard/new?/create" use:enhance={() => {
                npSubmitting = true;
                return async ({ update, result }) => {
                    if (result.type === 'failure') npError = /** @type {any} */ (result.data)?.error ?? 'Could not create the project.';
                    npSubmitting = false;
                    await update();
                };
            }}>
                {#if npError}<div class="np-error" role="alert">{npError}</div>{/if}
                <div class="np-field">
                    <label for="np-name">Project name</label>
                    <input id="np-name" type="text" name="project_name" placeholder="e.g., Northwind rebrand" required disabled={npSubmitting} />
                </div>
                <div class="np-field">
                    <label for="np-email">Client email</label>
                    <input id="np-email" type="email" name="client_email" placeholder="client@example.com" disabled={npSubmitting} />
                </div>
                <div class="np-field">
                    <label for="np-brand">Brand color</label>
                    <input id="np-brand" type="color" name="brand_color" value="#171717" disabled={npSubmitting} />
                </div>
                <div class="np-field">
                    <label for="np-logo">Logo URL (optional)</label>
                    <input id="np-logo" type="text" name="logo_url" placeholder="https://…" disabled={npSubmitting} />
                </div>
                <button type="submit" class="np-submit" disabled={npSubmitting}>{npSubmitting ? 'Creating...' : 'Create project'}</button>
            </form>
        </div>
    </div>
{/if}

<style>
    /* Feeling Standard (2026-11-03): the New Project pop-out card —
       interior tokens, signature curve, G1 close set in the markup. */
    .np-overlay { position: fixed; inset: 0; z-index: 120; display: flex; align-items: center; justify-content: center; padding: 1rem; }
    .np-scrim { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.55); border: 0; cursor: pointer; animation: np-scrim-in 0.38s var(--ease-cinema); }
    @keyframes np-scrim-in { from { opacity: 0; } to { opacity: 1; } }
    .np-pop { position: relative; width: min(480px, 100%); max-height: calc(100dvh - 3rem); overflow-y: auto; background: var(--bg-soft); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--shadow-overlay); padding: 1.75rem; animation: np-card-in 0.38s var(--ease-cinema); }
    @keyframes np-card-in { from { opacity: 0; transform: translateY(26px) scale(0.975); } to { opacity: 1; transform: translateY(0) scale(1); } }
    .np-x { position: absolute; top: 0.8rem; right: 0.8rem; width: 2.1rem; height: 2.1rem; border-radius: 999px; border: 1px solid var(--border); background: transparent; color: var(--ink-3); cursor: pointer; transition: transform 0.3s var(--ease-cinema), color 0.3s var(--ease-cinema); }
    .np-x:hover { color: var(--ink); transform: scale(1.06); }
    .np-title { font-size: var(--text-2lg); font-weight: 700; margin: 0 0 0.35rem; color: var(--ink); }
    .np-sub { color: var(--ink-3); font-size: var(--text-sm); margin: 0 0 1.15rem; line-height: 1.55; }
    .np-error { background: var(--err-quiet, rgba(220, 80, 80, 0.12)); border: 1px solid var(--err-line, rgba(220, 80, 80, 0.4)); color: var(--ink); border-radius: var(--radius-control); padding: 0.65rem 0.8rem; font-size: var(--text-sm); margin-bottom: 0.9rem; }
    .np-field { margin-bottom: 0.85rem; }
    .np-field label { display: block; font-size: var(--text-2xs); letter-spacing: 0.12em; text-transform: uppercase; color: var(--ink-3); font-weight: 700; margin-bottom: 0.4rem; }
    .np-field input { width: 100%; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-control); color: var(--ink); font: inherit; padding: 0.62rem 0.75rem; }
    .np-field input[type='color'] { padding: 0.25rem; height: 2.6rem; cursor: pointer; }
    .np-submit { width: 100%; background: var(--accent); color: var(--bg); border: 0; font-weight: 700; padding: 0.75rem; border-radius: var(--radius-control); cursor: pointer; transition: transform 0.32s var(--ease-cinema), filter 0.32s var(--ease-cinema); }
    .np-submit:hover { transform: translateY(-1px); filter: brightness(1.06); }
    .np-submit:active { transform: scale(0.98); }
    .np-submit:disabled { filter: saturate(0.3) brightness(0.8); cursor: not-allowed; transform: none; }
    /* Action required list (deploy-#8 observation): the markup always
       carried .action-list/.action-item classes but no styles, so the
       list rendered UA bullet markers. Mirror row treatment: no
       bullets, hairline-separated rows, high priority accented. */
    .action-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .action-item { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.75rem 0; border-bottom: 1px solid var(--border); }
    .action-item:last-child { border-bottom: none; }
    .action-item.priority-high { border-left: 3px solid var(--err); padding-left: 0.75rem; }
    .action-content { display: flex; flex-direction: column; gap: 0.125rem; min-width: 0; }
    .action-title { font-weight: 600; color: var(--ink); font-size: var(--text-base); }
    .action-detail { color: var(--ink-3); font-size: var(--text-sm); }
    .app-layout { min-height: 100vh; position: relative; overflow: hidden; }

    .background-mesh {
        position: absolute; top: 0; left: 0; width: 100%; height: 500px;
        background: radial-gradient(circle at 50% 0%, rgba(255,255,255,0.03) 0%, rgba(10,10,10,0) 100%);
        z-index: -1;
    }

    .main-content { max-width: 1200px; margin: 0 auto; padding: 3rem 2rem; }
    /* UI mirror layout principle: fluid full-width beside the shell. */
    .main-content.mirror-fluid { max-width: none; }
    /* Convergence #3 (preview shell): viewport-height composition — the
       main column scrolls internally at rail/sidebar widths; the page
       itself does not scroll. */
    @media (min-width: 1101px) {
        .main-content.mirror-fluid { height: 100dvh; overflow-y: auto; box-sizing: border-box; }
    }
    /* IF-4 (audit #2): below the shell breakpoint the Activity rail
       un-fixes into an in-flow card that precedes <main> in the DOM.
       As a flex column the shell lets the rail's own order (99 in
       ActivityRail) drop it after the primary content. Desktop
       geometry is untouched — this block exists only <=1100px. */
    @media (max-width: 1100px) {
        .app-layout { display: flex; flex-direction: column; }
    }
    /* Convergence #1: preview Overview composition (tiles + cards + rows). */
    .mirror-overview { display: flex; flex-direction: column; gap: 1.375rem; margin-bottom: 2rem; }
    .mirror-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); overflow: hidden; }
    .mirror-card-h { padding: 1rem 1.25rem; border-bottom: 1px solid var(--border); }
    .mirror-card-h h2 { margin: 0; font-size: var(--text-base); font-weight: 600; color: var(--ink); }
    .mirror-row-t { margin: 0; font-size: var(--text-md); font-weight: 500; color: var(--ink); }
    .mirror-row-s { margin: 0.1875rem 0 0; font-size: var(--text-xs); color: var(--ink-4); }
    .mirror-empty { margin: 0; padding: 1rem 1.25rem; font-size: var(--text-md); color: var(--ink-4); }
    /* Dashboard alignment (demo surface 1 transposed). */
    .da-head { display: flex; flex-direction: column; gap: 0.625rem; }
    .da-title { margin: 0; font-size: var(--text-2xl); font-weight: 700; letter-spacing: -0.02em; color: var(--ink); }
    .da-tabs { display: flex; gap: 1.375rem; border-bottom: 1px solid var(--border); }
    .da-tab { padding: 0.4375rem 0; font-size: var(--text-md); font-weight: 500; color: var(--ink-3); text-decoration: none; }
    a.da-tab:hover { color: var(--ink); }
    .da-tab.active { color: var(--ink); font-weight: 600; border-bottom: 2px solid var(--accent); margin-bottom: -1px; }
    .da-tab-scope { padding: 0.4375rem 0 0.4375rem 1.375rem; font-size: var(--text-md); font-weight: 600; color: var(--ink-3); border-left: 1px solid var(--border); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 16rem; }
    .da-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.875rem; }
    .da-stat { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); padding: 1.125rem; }
    .da-stat strong { display: block; font-size: var(--text-2xl); letter-spacing: -0.02em; color: var(--ink); }
    .da-stat strong.da-bad { color: var(--err); }
    .da-stat p { margin: 0.375rem 0 0; font-size: var(--text-2xs); font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-4); }
    .da-stat.hero { background: var(--ok); border-color: var(--ok); }
    .da-stat.hero strong { color: #0A0A0E; }
    .da-stat.hero p { color: rgba(10, 10, 14, 0.66); }
    .da-insights { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.875rem; }
    .da-insight { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); padding: 1rem 1.125rem; display: flex; flex-direction: column; gap: 0.375rem; align-items: flex-start; }
    .da-insight.da-high { border-color: var(--err-line); }
    .da-insight-t { margin: 0; font-size: var(--text-md); font-weight: 600; color: var(--ink); }
    .da-insight-s { margin: 0; font-size: var(--text-xs); color: var(--ink-4); flex: 1; }
    .da-outline { font-size: var(--text-xs); font-weight: 600; color: var(--ink); text-decoration: none; border: 1px solid var(--border-2); border-radius: var(--radius-control); padding: 0.3125rem 0.75rem; }
    .da-outline:hover { border-color: var(--ink-4); }
    .da-card-h { display: flex; align-items: center; justify-content: space-between; }
    .da-new { font-size: var(--text-sm); font-weight: 600; color: #06121f; background: var(--accent); border-radius: var(--radius-control); padding: 0.375rem 0.8125rem; text-decoration: none; /* Q2-5: 40px touch floor (was ≈32px at every width) */ display: inline-flex; align-items: center; min-height: 40px; box-sizing: border-box; }
    .da-row { display: flex; align-items: center; gap: 0.875rem; padding: 0.8125rem 1.25rem; border-bottom: 1px solid var(--border); text-decoration: none; color: inherit; }
    .da-row:last-child { border-bottom: none; }
    .da-row:hover { background: var(--surface-2); }
    .da-chip { width: 32px; height: 32px; border-radius: 8px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; background: var(--surface-2); border: 1px solid var(--border); color: var(--ink-2); font-size: var(--text-sm); font-weight: 600; }
    .da-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .da-row-date { font-size: var(--text-xs); color: var(--ink-4); white-space: nowrap; }
    @media (max-width: 900px) { .da-stats, .da-insights { grid-template-columns: repeat(2, 1fr); } }
    /* IF-5 (audit #2): all five tabs fit at 390/360 — the desktop
       1.375rem gaps alone overflow a phone once content padding is
       counted. Mobile-only tightening; desktop row unchanged. */
    @media (max-width: 640px) {
        .da-tabs { gap: 0.75rem; }
        .da-tab { font-size: var(--text-sm); }
    }
    .fade-in-up { animation: fadeInUp 0.45s var(--ease-cinema) forwards; }
    @keyframes fadeInUp {
        from { opacity: 0; transform: translateY(16px); }
        to { opacity: 1; transform: translateY(0); }
    }

    .welcome-header {
        display: flex; justify-content: space-between; align-items: center;
        margin-bottom: 2rem; padding-bottom: 1.5rem;
        border-bottom: 1px solid var(--border);
    }
    .welcome-header h1 { font-size: var(--text-xl); font-weight: 600; letter-spacing: -0.02em; margin: 0 0 0.25rem 0; color: var(--ink); }
    .welcome-subtitle { color: var(--ink-3); margin: 0; font-size: var(--text-base); }

    .status-badge {
        display: flex; align-items: center; gap: 0.5rem;
        padding: 0.5rem 1rem; border-radius: 9999px;
        font-size: var(--text-sm); font-weight: 500;
        border: 1px solid var(--border);
    }
    .status-badge.active { background: var(--ok-quiet); color: var(--ok); border-color: var(--ok-line); }
    .status-badge.inactive { background: var(--surface-2); color: var(--ink-3); }
    .badge-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }

    .billing-banner {
        display: flex; align-items: center; justify-content: space-between; gap: 1rem;
        padding: 1rem 1.25rem; border-radius: 12px; margin-bottom: 1.5rem;
        font-size: var(--text-md); border: 1px solid;
    }
    .billing-banner strong { display: block; margin-bottom: 0.15rem; color: var(--ink); }
    .billing-banner span { color: var(--ink-2); }
    .billing-banner-warning { background: var(--warn-quiet); border-color: var(--warn-line); }

    /* Outstanding balance (client): impossible-to-miss payment CTA. */
    .outstanding-balance {
        padding: 1.25rem 1.5rem; border-radius: 14px; margin-bottom: 1.5rem;
        border: 1px solid rgba(200, 166, 106, 0.35);
        background: linear-gradient(180deg, rgba(200, 166, 106, 0.10), rgba(255,255,255,0.02));
    }
    .outstanding-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; margin-bottom: 1rem; }
    .outstanding-header h2 { margin: 0 0 0.25rem; font-size: var(--text-2lg); font-weight: 700; color: var(--ink); }
    .outstanding-sub { margin: 0; font-size: var(--text-sm); color: var(--ink-3); }
    .outstanding-total { font-size: var(--text-2xl); font-weight: 800; color: var(--ink); white-space: nowrap; }
    .outstanding-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.75rem; }
    .outstanding-row {
        display: flex; align-items: center; justify-content: space-between; gap: 1rem;
        padding: 0.875rem 1rem; border-radius: 10px;
        background: var(--surface-2); border: 1px solid var(--line);
    }
    .outstanding-info { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
    .outstanding-project { font-weight: 600; color: var(--ink); font-size: var(--text-base); }
    .outstanding-meta { font-size: var(--text-sm); color: var(--ink-3); }
    .checkout-error { color: var(--err); font-size: var(--text-md); margin: 0 0 0.75rem; }

    .onboarding-drive { margin-bottom: 1.5rem; border-color: rgba(200, 166, 106, 0.28); background: linear-gradient(180deg, rgba(200, 166, 106, 0.07), rgba(255,255,255,0.015)); }
    .onboarding-head { display: flex; align-items: center; justify-content: space-between; gap: 1.5rem; margin-bottom: 1rem; }
    .onboarding-head h2 { margin: 0 0 0.25rem; font-size: var(--text-lg); font-weight: 600; color: var(--ink); }
    .onboarding-head p { margin: 0; font-size: var(--text-sm); color: var(--ink-3); }
    .onboarding-bar { flex: 1; max-width: 280px; height: 6px; border-radius: 999px; background: var(--surface-3); overflow: hidden; }
    /* Feeling Standard: the fill sweeps via scaleX when the card conducts
       in (transform only), instead of animating width. The zero state is
       gated on the reveal action's .rv, so no-JS still shows the fill. */
    .onboarding-fill { height: 100%; width: 100%; border-radius: 999px; background: linear-gradient(90deg, #E2C98F, #C8A66A); transform: scaleX(var(--fill, 0)); transform-origin: left; transition: transform 1s var(--ease-cinema); }
    .onboarding-drive:global(.rv) .onboarding-fill { transform: scaleX(0); }
    .onboarding-drive:global(.rv-in) .onboarding-fill { transform: scaleX(var(--fill, 0)); }
    .onboarding-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .onboarding-steps li { display: flex; align-items: center; gap: 0.75rem; padding: 0.7rem 0.25rem; border-bottom: 1px solid var(--border); }
    .onboarding-steps li:last-child { border-bottom: none; }
    .step-check { width: 22px; height: 22px; border-radius: 50%; border: 1.5px solid var(--border-2); display: inline-flex; align-items: center; justify-content: center; flex: none; color: #06121f; }
    .onboarding-steps li.done .step-check { background: var(--ok); border-color: var(--ok); color: #06121f; }
    .onboarding-steps li.done .step-label { color: var(--ink-3); text-decoration: line-through; }
    .step-label { font-size: var(--text-md); color: var(--ink-2); flex: 1; }
    .onboarding-steps li.next { background: linear-gradient(90deg, rgba(200, 166, 106, 0.08), transparent); }
    .onboarding-steps li.next .step-check { border-color: #C8A66A; box-shadow: 0 0 0 3px rgba(200, 166, 106, 0.2); }
    .step-cta { font-size: var(--text-sm); font-weight: 600; color: var(--accent); text-decoration: none; white-space: nowrap; transition: color 0.15s var(--ease-out); }
    .step-cta:hover { color: var(--ink); }
    .step-cta:focus-visible { outline: none; box-shadow: var(--focus-ring); border-radius: 4px; }
    .step-hint { display: block; font-size: var(--text-xs); color: var(--ink-3); margin-top: 0.15rem; }
    .onboard-dismiss { background: none; border: none; color: var(--ink-3); font-size: var(--text-xs); font-weight: 500; cursor: pointer; padding: 0.25rem 0.5rem; flex: none; border-radius: 4px; transition: color 0.15s var(--ease-out); }
    .onboard-dismiss:hover { color: var(--ink); text-decoration: underline; }
    .onboard-dismiss:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    /* Archived projects. */
    .archived-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
    .archived-row { display: flex; align-items: center; gap: 0.75rem; padding: 0.5rem 0.75rem; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
    .archived-name { font-weight: 700; color: var(--ink-2); font-size: var(--text-md); }
    .archived-meta { font-size: var(--text-xs); color: var(--ink-3); }
    .archived-row form { margin-left: auto; }
    .btn-ghost { padding: 0.5rem 1.5rem; border: 1px solid var(--border-2); border-radius: var(--radius-control); color: var(--ink-2); font-weight: 500; background: transparent; cursor: pointer; font-family: inherit; text-decoration: none; display: inline-block; }
    .btn-ghost.btn-sm { padding: 0.375rem 0.75rem; font-size: var(--text-sm); }
    .btn-sm-restore { font-size: var(--text-xs); padding: 0.35rem 0.8rem; min-height: 32px; }
    .billing-banner-locked { background: var(--err-quiet); border-color: var(--err-line); }
    .billing-banner .btn-secondary { flex-shrink: 0; }

    .dashboard-grid { display: flex; flex-direction: column; gap: 1.5rem; }
    /* Header actions: studio-tools launcher cluster + subscription status. */
    .header-actions { display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; }
    .tools-cluster { display: flex; gap: 0.5rem; flex-wrap: wrap; }
    .tool-btn {
        background: var(--accent);
        border: none;
        color: #06121f;
        font-size: var(--text-sm);
        font-weight: 600;
        padding: 0.5rem 0.875rem;
        border-radius: var(--radius-control);
        cursor: pointer;
        transition: filter 0.15s var(--ease-out), transform 0.12s var(--ease-out);
    }
    .tool-btn:hover { filter: brightness(1.08); }
    .tool-btn:active { transform: scale(0.97); }
    .tool-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    @media (max-width: 768px) { .main-content { padding: 1.5rem; } .welcome-header { flex-direction: column; align-items: flex-start; gap: 1rem; } }

    .card {
        background: var(--surface); border: 1px solid var(--border);
        border-radius: var(--radius-card); box-shadow: var(--highlight-inset);
        padding: 1.5rem; display: flex; flex-direction: column;
        transition: border-color 0.2s var(--ease-out);
    }
    .card:hover { border-color: var(--border-2); }

    .card-head { margin-bottom: 1.25rem; }
    .card-head h2 { font-size: var(--text-lg); font-weight: 600; margin: 0; color: var(--ink); letter-spacing: -0.01em; }
    .project-head { display: flex; align-items: center; gap: 0.625rem; }
    .count-badge {
        font-size: var(--text-xs); font-weight: 600; color: var(--accent);
        background: var(--accent-quiet); border: 1px solid var(--accent-line);
        border-radius: 9999px; padding: 0.125rem 0.5625rem; line-height: 1.4;
    }

    /* Project selector: segmented control with a sliding indicator
       (Linear/Vercel tab idiom) — not a row of pills. */
    .project-seg {
        position: relative; display: inline-flex; gap: 2px; max-width: 100%;
        overflow-x: auto; padding: 4px; margin-bottom: 1.25rem;
        background: var(--surface); border: 1px solid var(--border);
        border-radius: var(--radius-control);
        scrollbar-width: thin; scrollbar-color: var(--ink-4) transparent;
    }
    .seg-indicator {
        position: absolute; top: 4px; bottom: 4px; left: 0; width: 0; opacity: 0;
        background: var(--surface-3); border: 1px solid var(--border-2);
        border-radius: 6px; pointer-events: none;
        transition: transform 0.2s var(--ease-out), width 0.2s var(--ease-out), opacity 0.15s var(--ease-out);
    }
    .seg-btn {
        position: relative; z-index: 1; flex: none; display: inline-flex; align-items: center; gap: 0.5rem;
        max-width: 220px; padding: 0.5rem 0.875rem; border-radius: 6px; /* Q2-5: 40px touch floor (was ≈35px) */ min-height: 40px; box-sizing: border-box;
        background: none; border: none;
        color: var(--ink-3); font-size: var(--text-sm); font-weight: 500;
        cursor: pointer; transition: color 0.15s var(--ease-out);
    }
    .seg-btn:hover { color: var(--ink); }
    .seg-btn.selected { color: var(--ink); }
    .seg-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .seg-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ok); flex: none; }
    .seg-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    .workspace-info { margin-bottom: 1.5rem; }
    .workspace-featured { display: flex; align-items: center; justify-content: space-between; gap: 1.5rem; }
    .workspace-featured .workspace-info { margin-bottom: 0; }
    /* P1: under the mirror the featured project itself is the entry —
       the whole info block is the link (the separate Open Project link
       and its slide-over are gone). */
    .workspace-info.p1-open { display: block; text-decoration: none; color: inherit; cursor: pointer; }
    .workspace-info.p1-open:hover .workspace-name { color: var(--accent); }
    .workspace-featured .quick-nav { margin-top: 0; flex: none; }
    @media (max-width: 640px) { .workspace-featured { flex-direction: column; align-items: flex-start; } }
    .workspace-name { font-size: var(--text-xl); font-weight: 600; color: var(--ink); margin-bottom: 0.5rem; letter-spacing: -0.01em; }
    .workspace-meta { display: flex; flex-direction: column; gap: 0.375rem; }
    .meta-item { font-size: var(--text-sm); color: var(--ink-3); display: flex; align-items: center; gap: 0.375rem; }
    .meta-dot { width: 6px; height: 6px; border-radius: 50%; }
    .meta-dot.active { background: var(--ok); box-shadow: 0 0 8px rgba(74, 222, 128, 0.4); }

    .quick-nav { margin-top: auto; }
    .quick-nav-link { font-size: var(--text-md); font-weight: 500; color: var(--accent); text-decoration: none; display: inline-flex; align-items: center; gap: 0.25rem; transition: color 0.15s var(--ease-out); border-radius: 4px; }
    .quick-nav-link:hover { color: var(--ink); }
    .quick-nav-link:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .arrow { transition: transform 0.15s var(--ease-out); }
    .quick-nav-link:hover .arrow { transform: translateX(4px); }

    .billing-info { margin-bottom: 1.5rem; display: flex; flex-direction: column; gap: 0.75rem; }
    .billing-row { display: flex; justify-content: space-between; align-items: center; }
    .billing-label { font-size: var(--text-sm); color: var(--ink-3); }
    .billing-value { font-size: var(--text-md); font-weight: 500; color: var(--ink); }
    .billing-value.status-active { color: var(--ok); }
    .billing-value.status-inactive { color: var(--ink-3); }

    .billing-actions { display: flex; flex-direction: column; gap: 0.75rem; margin-top: auto; }
    .form-error { color: var(--err); font-size: var(--text-sm); margin: 0; }
    /* Tax export card. */
    /* Tax export panel (inside the studio-tools modal). */
    .tax-panel { display: flex; flex-direction: column; gap: 0.75rem; }
    .tax-panel .muted-sm { color: var(--ink-3); font-size: var(--text-sm); margin: 0; }
    .tax-panel .fine-print { font-size: var(--text-xs); }
    /* Studio tools modal: centered card with underline tab bar, like a
       settings dialog — keeps occasional-use tools off the dashboard page.
       Motion follows the overlay recipe: backdrop fades fast, the card
       settles from 0.96 over ~220ms and exits decisively. */
    .modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.6);
        backdrop-filter: blur(4px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1.5rem;
        z-index: 50;
    }
    .modal-card {
        background: var(--bg-raise);
        border: 1px solid var(--border-2);
        border-radius: var(--radius-card);
        box-shadow: var(--shadow-overlay), var(--highlight-inset);
        width: 100%;
        max-width: 640px;
        max-height: 85vh;
        display: flex;
        flex-direction: column;
        overflow: hidden;
    }
    .modal-card:focus-visible { outline: none; }
    .modal-head {
        display: flex;
        align-items: flex-end;
        justify-content: space-between;
        gap: 1rem;
        padding: 1.25rem 1.5rem 0;
        border-bottom: 1px solid var(--border);
        flex: none;
    }
    .modal-tabs {
        display: flex;
        gap: 1.25rem;
    }
    .modal-tab {
        background: none;
        border: none;
        border-bottom: 2px solid transparent;
        color: var(--ink-3);
        font-size: var(--text-md);
        font-weight: 500;
        padding: 0.5rem 0.125rem 0.875rem;
        cursor: pointer;
        transition: color 0.15s var(--ease-out), border-color 0.15s var(--ease-out);
    }
    .modal-tab:hover { color: var(--ink-2); }
    .modal-tab.active { color: var(--ink); border-bottom-color: var(--accent); }
    .modal-tab:focus-visible { outline: none; box-shadow: var(--focus-ring); border-radius: 4px; }
    .modal-close {
        background: var(--surface-2);
        border: 1px solid var(--border);
        color: var(--ink-2);
        width: 32px;
        height: 32px;
        border-radius: 50%;
        cursor: pointer;
        font-size: var(--text-md);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: none;
        margin-bottom: 0.75rem;
        transition: color 0.15s var(--ease-out), border-color 0.15s var(--ease-out), transform 0.12s var(--ease-out);
    }
    .modal-close:hover { color: var(--ink); border-color: var(--border-2); }
    .modal-close:active { transform: scale(0.94); }
    .modal-close:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .modal-body { padding: 1.5rem; overflow-y: auto; }
    @media (max-width: 640px) {
        .modal-backdrop { padding: 1rem; }
        .modal-card { max-height: 90vh; }
        .modal-body { padding: 1.25rem; }
    }
    .tax-years { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .tax-years .btn-sm { padding: 0.375rem 0.75rem; font-size: var(--text-sm); }
    .tax-years .btn-primary, .tax-range .btn-primary { width: auto; }
    .tax-range { display: flex; flex-wrap: wrap; align-items: end; gap: 0.5rem; }
    .tax-range .field { display: flex; flex-direction: column; gap: 0.25rem; font-size: var(--text-sm); color: var(--ink-2); }
    .tax-range .input {
        background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px;
        color: var(--ink); padding: 0.5rem 0.625rem; font-size: var(--text-md); color-scheme: dark;
        transition: border-color 0.15s var(--ease-out);
    }
    .tax-range .input:focus-visible { outline: none; border-color: var(--accent); box-shadow: var(--focus-ring); }
    .tax-range .btn-sm { padding: 0.5rem 0.875rem; font-size: var(--text-sm); cursor: pointer; }
    .btn-secondary {
        display: inline-flex; justify-content: center; align-items: center;
        background: var(--surface-3); color: var(--ink); text-decoration: none;
        padding: 0.625rem 1rem; border-radius: 8px; font-size: var(--text-md); font-weight: 500;
        border: 1px solid var(--border);
        transition: border-color 0.15s var(--ease-out), transform 0.12s var(--ease-out);
    }
    .btn-secondary:hover { border-color: var(--border-2); }
    .btn-secondary:active { transform: scale(0.97); }
    .btn-secondary:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .btn-primary {
        display: inline-flex; justify-content: center; align-items: center;
        background: var(--accent); color: #06121f; text-decoration: none; border: none;
        padding: 0.625rem 1rem; border-radius: 8px; font-size: var(--text-md); font-weight: 600;
        cursor: pointer; transition: filter 0.15s var(--ease-out), transform 0.12s var(--ease-out); width: 100%;
        box-sizing: border-box;
    }
    .btn-primary:hover { filter: brightness(1.08); }
    .btn-primary:active { transform: scale(0.97); }
    .btn-primary:focus-visible { outline: none; box-shadow: var(--focus-ring); }

    .timeline { display: flex; flex-direction: column; max-height: 320px; overflow-y: auto; }
    .timeline-band { font-size: var(--text-2xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: var(--ink-4); padding: 0.625rem 0 0.375rem; }
    .timeline-band:first-child { padding-top: 0; }
    .timeline-item { display: flex; gap: 0.75rem; align-items: flex-start; padding: 0.625rem 0; border-bottom: 1px solid var(--border); }
    .timeline-band + .timeline-item { padding-top: 0.25rem; }
    .timeline-item:last-child { border-bottom: none; }
    .timeline-marker { width: 8px; height: 8px; border-radius: 50%; background: var(--ink-3); margin-top: 0.375rem; flex-shrink: 0; }
    .timeline-content { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.125rem; }
    .timeline-desc { font-size: var(--text-sm); color: var(--ink); margin: 0; line-height: 1.5; }
    .timeline-time { font-size: var(--text-xs); color: var(--ink-4); font-family: var(--font-mono); cursor: default; }

    .empty-note { font-size: var(--text-md); color: var(--ink-3); margin: 0; }

    .first-run { display: flex; flex-direction: column; align-items: flex-start; gap: 0.875rem; }
    .first-run h3 { font-size: var(--text-2lg); font-weight: 600; color: var(--ink); margin: 0; letter-spacing: -0.01em; }
    .first-run p { font-size: var(--text-md); color: var(--ink-3); margin: 0; line-height: 1.6; }
    .first-run-steps { margin: 0; padding-left: 1.125rem; display: flex; flex-direction: column; gap: 0.375rem; }
    .first-run-steps li { font-size: var(--text-sm); color: var(--ink-3); line-height: 1.5; }
    .first-run-steps li::marker { color: var(--ink-4); }
    .first-run-cta { width: auto; margin-top: 0.25rem; }
</style>
