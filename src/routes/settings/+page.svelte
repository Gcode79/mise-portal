<script>
    import { enhance } from '$app/forms';
    import { invalidateAll, goto } from '$app/navigation';
    import { formatBillingDate } from '$lib/planChange.js';
    import { PLAN_VAULT_BYTES, formatVaultCap } from '$lib/vaultCaps.js';
    import CustomDomainPanel from '$lib/components/CustomDomainPanel.svelte';
    import FormShell from '$lib/components/FormShell.svelte';
    import PendingConfirm from '$lib/components/PendingConfirm.svelte';
    import { track } from '$lib/track.js';
    import BillingDocs from '$lib/components/BillingDocs.svelte';
    import PayoutsSummary from '$lib/components/PayoutsSummary.svelte';
    import { DEFAULT_BRAND_COLOR } from '$lib/brandDefaults.js';
    import AppSidebar from '$lib/components/AppSidebar.svelte';

    let { data, form } = $props();

    let isBranding = $state(false);
    let isWhiteLabel = $state(false);
    let isAvatar = $state(false);
    let showPlanChange = $state(false);

    // Settings section nav (Oct 31 consistency ruling): four top-level
    // entries — Account and Integrations are categories that open their
    // children; Billing and Payouts are leaves. One category open at a time.
    let openNavGroup = $state('');
    function toggleNavGroup(/** @type {string} */ group) {
        openNavGroup = openNavGroup === group ? '' : group;
    }

    // Google Drive connect/disconnect. Disconnect is a POST endpoint, not a
    // link, so a prefetch can't silently unpair someone's Drive.
    let driveBusy = $state(false);
    let driveError = $state('');

    // Gmail connect/disconnect + one-shot test send.
    let gmailBusy = $state(false);
    let gmailError = $state('');
    let gmailNote = $state('');

    // QuickBooks connect/disconnect.
    let qboBusy = $state(false);
    let qboError = $state('');
    let qboNote = $state('');

    // Zapier disconnect. Connect always starts on zapier.com — the OAuth
    // redirect_uri is Zapier's return URL, which we cannot know from here.
    let zapierBusy = $state(false);
    let zapierError = $state('');
    let zapierNote = $state('');

    async function disconnectZapier() {
        zapierBusy = true;
        zapierError = '';
        zapierNote = '';
        try {
            const res = await fetch('/api/zapier/disconnect', { method: 'POST' });
            if (!res.ok) throw new Error(`disconnect failed (${res.status})`);
            zapierNote = 'Zapier disconnected. Every Zap using this connection has stopped.';
            await invalidateAll();
        } catch {
            zapierError = 'Could not disconnect Zapier. Please try again.';
        } finally {
            zapierBusy = false;
        }
    }

    /** Surface ?connected= / ?error= from the QuickBooks callback redirect. */
    $effect(() => {
        const hash = /** @type {string} */ (location.hash).replace('#', '');
        const [section, query] = hash.split('?');
        if (section !== 'quickbooks' || !query) return;
        const params = new URLSearchParams(query);
        if (params.get('connected')) qboNote = 'QuickBooks connected. New invoices will sync automatically.';
        if (params.get('error')) qboError = params.get('error') ?? '';
        if (params.get('already')) qboError = 'QuickBooks is already connected.';
        invalidateAll();
    });

    async function disconnectQuickbooks() {
        qboBusy = true;
        qboError = '';
        qboNote = '';
        try {
            const res = await fetch('/api/quickbooks/disconnect', { method: 'POST' });
            if (!res.ok) throw new Error(`disconnect failed (${res.status})`);
            qboNote = 'QuickBooks disconnected.';
            await invalidateAll();
        } catch {
            qboError = 'Could not disconnect QuickBooks. Please try again.';
        } finally {
            qboBusy = false;
        }
    }

    /** Surface ?connected= / ?error= from the Gmail callback redirect. */
    $effect(() => {
        const hash = /** @type {string} */ (location.hash).replace('#', '');
        const [section, query] = hash.split('?');
        if (section !== 'gmail' || !query) return;
        const params = new URLSearchParams(query);
        if (params.get('connected')) gmailNote = 'Gmail connected. Client email will send from this address.';
        if (params.get('error')) gmailError = params.get('error') ?? '';
        if (params.get('already')) gmailError = 'Gmail is already connected.';
        invalidateAll();
    });

    async function gmailAction(/** @type {string} */ path) {
        gmailBusy = true;
        gmailError = '';
        gmailNote = '';
        try {
            const res = await fetch(path, { method: 'POST' });
            if (!res.ok) throw new Error(`request failed (${res.status})`);
            return await res.json();
        } catch (e) {
            gmailError = /** @type {any} */ (e)?.message ?? 'Something went wrong. Please try again.';
            return null;
        } finally {
            gmailBusy = false;
        }
    }

    async function disconnectGmail() {
        const body = await gmailAction('/api/gmail/disconnect');
        if (body?.ok) {
            gmailNote = 'Gmail disconnected. Email now goes out from the Mise system address.';
            await invalidateAll();
        }
    }

    async function sendGmailTest() {
        const body = await gmailAction('/api/gmail/test');
        if (body?.ok) gmailNote = `Test email sent to ${body.sentTo}. Check that mailbox.`;
    }

    /** Surface ?connected= / ?error= from the OAuth callback redirect. */
    $effect(() => {
        const hash = /** @type {string} */ (location.hash).replace('#', '');
        const [section, query] = hash.split('?');
        if (section !== 'drive' || !query) return;
        const params = new URLSearchParams(query);
        if (params.get('connected')) driveError = '';
        if (params.get('error')) driveError = params.get('error') ?? '';
        if (params.get('already')) driveError = 'Google Drive is already connected.';
        invalidateAll();
    });

    async function disconnectDrive() {
        driveBusy = true;
        driveError = '';
        try {
            const res = await fetch('/api/drive/disconnect', { method: 'POST' });
            if (!res.ok) throw new Error(`disconnect failed (${res.status})`);
            await invalidateAll();
        } catch {
            driveError = 'Could not disconnect Google Drive. Please try again.';
        } finally {
            driveBusy = false;
        }
    }

    // Two-step plan change: preview the exact billing effect, then confirm.
    let /** @type {any} */ preview = $state(null);
    let previewing = $state(false);
    let confirming = $state(false);

    /** @param {number | null | undefined} cents */
    const formatDollars = (cents) => `$${(Number(cents ?? 0) / 100).toFixed(2)}`;

    /**
     * @returns {(args: { result: any, update: () => Promise<void> }) => Promise<void>}
     */
    function previewSubmit() {
        previewing = true;
        return async ({ result, update }) => {
            await update();
            previewing = false;
            if (result.type === 'success' && result.data?.planPreview) {
                preview = result.data.planPreview;
            }
        };
    }

    /**
     * @returns {(args: { result: any, update: () => Promise<void> }) => Promise<void>}
     */
    function confirmSubmit() {
        confirming = true;
        return async ({ result, update }) => {
            await update();
            confirming = false;
            if (result.type === 'success' && result.data?.success) {
                preview = null;
                showPlanChange = false;
                await invalidateAll();
            }
        };
    }

    // Live brand preview state (mirrors the branding form inputs).
    // nameDraft starts untouched so the field shows the saved value; once
    // the user types, the draft wins. Reset after save picks up fresh data.
    let /** @type {string | undefined} */ nameDraft = $state(undefined);
    const displayName = $derived(nameDraft ?? data.branding?.studioName ?? '');
    // Initialized from saved values: the color text field is the clearable
    // source of truth (empty it to clear), the picker is a visual aid.
    // svelte-ignore state_referenced_locally -- intentional snapshot: these are
    // editable drafts bound with bind:value, not live views of server data.
    let previewColor = $state(data.branding?.brandColor ?? DEFAULT_BRAND_COLOR);
    // svelte-ignore state_referenced_locally -- intentional snapshot (see above).
    let previewLogo = $state(data.branding?.logoUrl ?? '');

    // Checkout return (Premium V2 B3): data.checkoutReturn comes from
    // the load reading ?success / ?canceled. The flag only selects the
    // banner; the success wording renders solely on PendingConfirm's
    // server-confirmed poll of the live subscription state.

    // Derived from data (not snapshots): after an action + invalidateAll(),
    // the membership card, usage bars, and billing date must reflect the
    // fresh load — plain consts go stale until a full page reload.
    const m = $derived(data.membership ?? {});
    const usage = $derived(data.usage ?? { clients: 0, storageBytes: 0 });

    const billingDate = $derived(
        m.billingPeriodEnd
            ? formatBillingDate(Date.parse(m.billingPeriodEnd) / 1000, m.billingTimeZone ?? 'UTC')
            : null
    );

    const takeRatePct = $derived((m.takeRateBps / 100).toFixed(m.takeRateBps % 100 === 0 ? 0 : 1));
    const foundingPct = $derived(
        data.foundingTakeRateBps == null
            ? null
            : (data.foundingTakeRateBps / 100).toFixed(data.foundingTakeRateBps % 100 === 0 ? 0 : 1)
    );
    const clientLimitLabel = $derived(m.clientLimit == null ? 'Unlimited' : m.clientLimit);
    const clientPct = $derived(
        m.clientLimit == null || m.clientLimit === 0
            ? 0
            : Math.min(100, Math.round((usage.clients / m.clientLimit) * 100))
    );
    const storageCap = $derived(PLAN_VAULT_BYTES[m.planKey ?? 'solo'] ?? PLAN_VAULT_BYTES.solo);
    const storagePct = $derived(
        storageCap === 0 ? 0 : Math.min(100, Math.round((usage.storageBytes / storageCap) * 100))
    );

    /** @param {number} bytes */
    function formatBytes(bytes) {
        if (!bytes) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
        return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
    }

    const statusStyles = {
        active: { bg: 'var(--ok-quiet)', border: 'var(--ok-line)', text: 'var(--ok)' },
        none: { bg: 'var(--surface-2)', border: 'var(--border-2)', text: 'var(--ink-3)' },
        canceled: { bg: 'var(--err-quiet)', border: 'var(--err-line)', text: 'var(--err)' }
    };

    /** @param {string} status */
    function getStatusStyle(status) {
        return statusStyles[/** @type {keyof typeof statusStyles} */ (status)] || statusStyles.none;
    }

    const statusLabel = $derived(
        m.subscriptionStatus === 'active'
            ? 'Active'
            : m.subscriptionStatus === 'none'
              ? 'No subscription'
              : m.subscriptionStatus
    );

    // Stripe Connect onboarding: POST for a fresh onboarding link, then hand
    // the browser to Stripe. Runs once after mount.
    $effect(() => {
        const btn = /** @type {HTMLButtonElement | null} */ (document.querySelector('[data-connect-btn]'));
        if (!btn) return;
        btn.addEventListener('click', async () => {
            btn.disabled = true;
            btn.textContent = 'Opening Stripe…';
            const errEl = /** @type {HTMLElement | null} */ (document.querySelector('[data-connect-error]'));
            try {
                const res = await fetch('/api/connect/onboard', { method: 'POST' });
                const body = await res.json();
                if (!res.ok) throw new Error(body?.message || 'Could not start onboarding.');
                window.location.href = body.url;
            } catch (err) {
                btn.disabled = false;
                btn.textContent = 'Connect Stripe';
                if (errEl) {
                    errEl.textContent = err instanceof Error ? err.message : 'Could not start onboarding.';
                    errEl.style.display = 'block';
                }
            }
        });
    });
</script>

<svelte:head>
    <title>Settings — Mise Portal</title>
</svelte:head>

<AppSidebar active="settings" studioName={data.branding?.studioName || 'Mise Portal'} logoUrl={data.branding?.logoUrl || null} cardSubline={data.user?.email ?? ''} foundingLabel={data.foundingPillLabel} onSearch={(/** @type {string} */ term) => goto('/dashboard?q=' + encodeURIComponent(term))} />

<section class="settings-page mirror-on">
    <div class="settings-inner">
        <a href="/dashboard" class="back-link">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
            Back to dashboard
        </a>
        <header class="settings-header">
            <p class="eyebrow">Workspace</p>
            <h1>Settings</h1>
            <p class="lede">Your membership, brand, and how your studio gets paid.</p>

            {#if data.checkoutReturn === 'success'}
                <PendingConfirm
                    pollUrl="/api/billing/subscription-status"
                    pendingText="Confirming your subscription…"
                    confirmedText="Subscription active — your workspace is fully operational."
                />
            {:else if data.checkoutReturn === 'canceled'}
                <PendingConfirm
                    cancelled
                    pollUrl="/api/billing/subscription-status"
                    pendingText=""
                    confirmedText=""
                    cancelledText="Checkout was canceled. No charges were made."
                />
            {/if}

            <!-- Section nav — the house scheme (Oct 31 consistency ruling):
                 one row of top-level entries; an entry is a LEAF (Billing,
                 Payouts — they go somewhere) or a CATEGORY (Account,
                 Integrations — they hold children, shown one level deep in
                 page order when opened). Never wraps to two lines. Items are
                 flag-gated the same way their panels are. -->
            <nav class="settings-sidebar" aria-label="Settings sections">
                <div class="settings-row">
                    <button type="button" class="settings-top" aria-expanded={openNavGroup === 'account'} onclick={() => toggleNavGroup('account')}>Account</button>
                    <a class="settings-top" href="#billing">Billing</a>
                    <a class="settings-top" href="#payouts">Payouts</a>
                    <button type="button" class="settings-top" aria-expanded={openNavGroup === 'integrations'} onclick={() => toggleNavGroup('integrations')}>Integrations</button>
                </div>
                {#if openNavGroup === 'account'}
                    <div class="settings-sub">
                        <a href="#profile">Profile</a>
                        <a href="#branding">Branding</a>
                        <a href="#domain">Custom domain</a>
                        <a href="#preferences">Preferences</a>
                        <a href="#security">Security</a>
                        {#if data.role === 'admin'}<a href="#admin">Admin</a>{/if}
                        <a href="#delete-account">Delete account</a>
                    </div>
                {/if}
                {#if openNavGroup === 'integrations'}
                    <div class="settings-sub">
                        {#if data.drive?.enabled}<a href="#drive">Google Drive</a>{/if}
                        {#if data.gmail?.enabled}<a href="#gmail">Gmail</a>{/if}
                        {#if data.quickbooks?.enabled}<a href="#quickbooks">QuickBooks</a>{/if}
                        <a href="#zapier">Zapier</a>
                        <a href="#integration-request">Request an integration</a>
                    </div>
                {/if}
            </nav>
        </header>

        <!-- Membership hero -->
        <section class="membership" id="billing" aria-label="Billing">
            <div class="membership-main">
                <div>
                    <p class="eyebrow">Billing</p>
                    {#if m.planName}
                        <h2 class="plan-name">{m.planName}</h2>
                        <p class="plan-price tnum">${m.planPrice}<span>/month</span>{#if m.amountDueLabel}<span class="plan-due">{m.amountDueLabel} due</span>{/if}</p>
                    {:else}
                        <h2 class="plan-name">No plan yet</h2>
                        <p class="plan-price muted">Choose a plan below to unlock invoicing and the vault.</p>
                    {/if}
                    <div class="membership-meta">
                        <span
                            class="status-badge"
                            style="background: {getStatusStyle(m.subscriptionStatus).bg}; border: 1px solid {getStatusStyle(
                                m.subscriptionStatus
                            ).border}; color: {getStatusStyle(m.subscriptionStatus).text};"
                        >
                            {statusLabel}
                        </span>
                        {#if m.isFounding && foundingPct}
                            <span class="founding-badge" title="Your take rate is locked at {foundingPct}% for life.">
                                Founding Studio · {foundingPct}% locked for life
                            </span>
                        {:else if m.planName}
                            <span class="take-rate">Mise take: {takeRatePct}% per client payment</span>
                        {/if}
                        {#if m.comped}
                            <span class="take-rate">Comped — $0 due on this plan</span>
                        {/if}
                        {#if billingDate}
                            <span class="renews">Renews {billingDate}</span>
                        {/if}
                        {#if m.pendingPlan && data.plans[/** @type {keyof typeof data.plans} */ (m.pendingPlan)]}
                            <span class="renews">Switching to {data.plans[/** @type {keyof typeof data.plans} */ (m.pendingPlan)].name} on {billingDate}</span>
                        {/if}
                        {#if m.cancelAtPeriodEnd}
                            <span class="renews warn">Cancels at period end</span>
                        {/if}
                    </div>
                </div>
                <div class="membership-actions">
                    {#if m.subscriptionStatus === 'active'}
                        {#if !m.cancelAtPeriodEnd}
                            <button
                                type="button"
                                class="btn btn-secondary"
                                onclick={() => (showPlanChange = !showPlanChange)}
                                aria-expanded={showPlanChange}
                                aria-controls="plan-change-panel"
                            >
                                {showPlanChange ? 'Hide plans' : 'Change plan'}
                            </button>
                        {/if}
                        <form method="POST" action="?/customerPortal">
                            <button type="submit" class="btn btn-primary">Manage billing</button>
                        </form>
                    {:else}
                        <FormShell
                            action="?/subscribe"
                            class="subscribe-form"
                            surface="settings-subscribe"
                            submitLabel="Start subscription"
                            pendingLabel="Opening checkout…"
                            submitClass="btn btn-primary btn-subscribe-cta"
                        >
                            {#if form?.error && form?.subscribe}
                                <div class="banner banner-error" role="alert">{form.error}</div>
                            {/if}
                            <input type="hidden" name="action" value="subscribe" />
                            <label class="field-label" for="plan">Plan</label>
                            <select id="plan" name="plan" class="plan-select">
                                {#each data.planOrder as key}
                                    {@const p = data.plans[/** @type {keyof typeof data.plans} */ (key)]}
                                    <option value={key} selected={key === (m.planKey ?? 'studio')}>
                                        {p.name} — ${p.price}/mo
                                    </option>
                                {/each}
                            </select>
                        </FormShell>
                    {/if}
                </div>
                {#if form?.error && form?.planChange}
                    <div class="banner banner-error" role="alert">{form.error}</div>
                {/if}
                {#if form?.success && form?.planChange}
                    <div class="banner banner-success">{form.message}</div>
                {/if}
                {#if showPlanChange && m.subscriptionStatus === 'active' && !m.cancelAtPeriodEnd}
                    <div class="plan-change" id="plan-change-panel">
                        <p class="plan-change-note">{data.prorationExplainer}</p>

                        {#if !preview}
                            <!-- Step 1: choose a plan, then review the exact billing effect. -->
                            <form
                                method="POST"
                                action="?/previewPlanChange"
                                use:enhance={previewSubmit}
                                class="plan-change-step"
                            >
                                <div class="plan-options" role="radiogroup" aria-label="Choose a plan">
                                    {#each data.planOrder as key}
                                        {@const p = data.plans[/** @type {keyof typeof data.plans} */ (key)]}
                                        {@const delta = p.price - (m.planPrice ?? 0)}
                                        {@const selectable = data.planAvailable?.[/** @type {keyof typeof data.planAvailable} */ (key)] ?? false}
                                        <label
                                            class="plan-option"
                                            class:current={key === m.planKey}
                                            class:disabled={!selectable}
                                        >
                                            <input
                                                type="radio"
                                                name="plan"
                                                value={key}
                                                checked={key === m.planKey}
                                                disabled={!selectable}
                                            />
                                            <span class="plan-option-name">{p.name}</span>
                                            <span class="plan-option-price tnum"
                                                >${p.price}<span>/mo</span></span
                                            >
                                            {#if key === m.planKey}
                                                <span class="plan-option-tag">Current plan</span>
                                            {:else if m.pendingPlan === key}
                                                <span class="plan-option-tag">Starts {billingDate}</span>
                                            {:else if delta > 0}
                                                <span class="plan-option-delta tnum">+${delta}/mo</span>
                                            {:else}
                                                <span class="plan-option-delta tnum">−${Math.abs(delta)}/mo</span>
                                            {/if}
                                        </label>
                                    {/each}
                                </div>
                                <button type="submit" class="btn btn-primary" disabled={previewing}>
                                    {previewing ? 'Reviewing…' : 'Review plan change'}
                                </button>
                            </form>
                        {:else}
                            <!-- Step 2: review the exact billing effect, then confirm. -->
                            <div class="plan-review">
                                <p class="plan-review-title eyebrow">Review your change</p>
                                <p class="plan-review-line">
                                    Switch from <strong>{preview.currentPlanName}</strong> to
                                    <strong>{preview.planName}</strong>.
                                </p>
                                {#if preview.direction === 'upgrade'}
                                    {#if preview.trialing}
                                        <p class="plan-review-line">
                                            Nothing is charged until your trial ends — the new price
                                            applies from here on.
                                        </p>
                                    {:else}
                                        <p class="plan-review-amount tnum">
                                            Due today: {formatDollars(preview.dueTodayCents)}
                                        </p>
                                    {/if}
                                {:else}
                                    <p class="plan-review-line">
                                        Your {preview.currentPlanName} plan stays active until
                                        {preview.startsOn}. The {preview.planName} plan starts that
                                        day — nothing changes today.
                                    </p>
                                {/if}
                                <div class="plan-review-actions">
                                    <form
                                        method="POST"
                                        action="?/changePlan"
                                        use:enhance={confirmSubmit}
                                        class="plan-review-form"
                                    >
                                        <input type="hidden" name="plan" value={preview.planKey} />
                                        <button type="submit" class="btn btn-primary" disabled={confirming}>
                                            {confirming
                                                ? 'Processing…'
                                                : preview.direction === 'upgrade'
                                                  ? 'Confirm and pay'
                                                  : 'Confirm downgrade'}
                                        </button>
                                    </form>
                                    <button
                                        type="button"
                                        class="btn btn-secondary"
                                        onclick={() => (preview = null)}
                                    >
                                        Back
                                    </button>
                                </div>
                            </div>
                        {/if}
                    </div>
                {/if}
            </div>
            <BillingDocs invoices={data.billingDocs?.invoices ?? null} paymentMethod={data.billingDocs?.paymentMethod ?? null} portalAction="?/customerPortal" />
        </section>

        <!-- Usage -->
        {#if m.planName}
            <section class="panel" aria-label="Usage">
                <p class="eyebrow">Usage</p>
                <div class="usage-grid">
                    <div class="usage-item">
                        <div class="usage-top">
                            <span class="usage-label">Active clients</span>
                            <span class="usage-value tnum">{usage.clients} / {clientLimitLabel}</span>
                        </div>
                        {#if m.clientLimit != null}
                            <div class="meter" role="progressbar" aria-valuenow={clientPct} aria-valuemin="0" aria-valuemax="100">
                                <div class="meter-fill" style="width: {clientPct}%"></div>
                            </div>
                        {:else}
                            <p class="usage-note">Unlimited on {m.planName}.</p>
                        {/if}
                    </div>
                    <div class="usage-item">
                        <div class="usage-top">
                            <span class="usage-label">Vault storage</span>
                            <span class="usage-value tnum">{formatBytes(usage.storageBytes)} / {formatVaultCap(storageCap)}</span>
                        </div>
                        <div class="meter" role="progressbar" aria-valuenow={storagePct} aria-valuemin="0" aria-valuemax="100">
                            <div class="meter-fill" style="width: {storagePct}%"></div>
                        </div>
                        <p class="usage-note">Across all projects. Every file format is welcome.</p>
                    </div>
                </div>
            </section>
        {/if}

        <!-- Payouts (Wave 3 item 2): the studio's Connect money, isolated
             from Billing above by the governing split — this panel never
             shows subscription figures, and Billing never shows these. -->
        <section class="panel" id="payouts" aria-label="Payouts">
            <p class="eyebrow">Payouts</p>
            <h2>Payouts</h2>
            <p class="panel-lede">
                Money your clients pay you through the portal, moving through your Stripe
                account to your bank. Paid invoices unlock the project's locked files
                automatically. What you pay Mise for your subscription lives under Billing.
            </p>
            {#if data.connectState?.onboarded}
                <div class="banner banner-success" style="margin: 0;">
                    Payouts connected — you can issue invoices from any project.
                </div>
                <PayoutsSummary summary={data.payoutSummary ?? null} takeRateLabel={`${(m.takeRateBps / 100).toFixed(2).replace(/\.?0+$/, '')}%`} payoutsHref="/payouts" dashboardHref="/dashboard" />
            {:else}
                <p class="panel-lede">
                    {data.connectState?.accountId
                        ? 'Finish Stripe onboarding to start accepting payments.'
                        : 'Set up your Stripe payout account (takes a few minutes).'}
                </p>
                <button type="button" class="btn btn-primary" data-connect-btn>
                    {data.connectState?.accountId ? 'Finish Stripe setup' : 'Connect Stripe'}
                </button>
                <p data-connect-error class="form-error" style="display: none;"></p>
            {/if}
        </section>

        <!-- Profile photo -->
        <section class="panel" id="profile" aria-label="Profile photo">
            <p class="eyebrow">Account</p>
            <h2>Profile photo</h2>
            <p class="panel-lede">
                Your photo appears in the navigation bar on every page. PNG, JPEG,
                GIF, or WebP — 2 MB max.
            </p>
            <div class="avatar-row">
                {#if data.profile?.avatarUrl}
                    <img
                        src={data.profile.avatarUrl}
                        alt="Your profile"
                        class="avatar-preview"
                    />
                {:else}
                    <span class="avatar-preview avatar-fallback" aria-hidden="true">
                        {(data.user?.email ?? '?').trim().charAt(0).toUpperCase()}
                    </span>
                {/if}
                <form
                    method="POST"
                    action="?/uploadAvatar"
                    enctype="multipart/form-data"
                    class="avatar-form"
                    use:enhance={() => {
                        isAvatar = true;
                        return async ({ update }) => {
                            await update();
                            isAvatar = false;
                        };
                    }}
                >
                    <label class="btn btn-primary" for="avatar-file">
                        {#if isAvatar}Uploading…{:else}Upload photo{/if}
                    </label>
                    <input
                        type="file"
                        id="avatar-file"
                        name="avatar"
                        accept="image/png,image/jpeg,image/gif,image/webp"
                        hidden
                        disabled={isAvatar}
                        onchange={(e) => {
                            if (e.currentTarget.files?.length) e.currentTarget.form?.requestSubmit();
                        }}
                    />
                    {#if form?.error && !form?.planChange}
                        <div class="banner banner-error">{form.error}</div>
                    {/if}
                    {#if form?.success}
                        <div class="banner banner-success">Photo saved.</div>
                    {/if}
                </form>
                {#if data.profile?.isUpload}
                    <form
                        method="POST"
                        action="?/removeAvatar"
                        use:enhance={() => {
                            isAvatar = true;
                            return async ({ update }) => {
                                await update();
                                isAvatar = false;
                            };
                        }}
                    >
                        <button type="submit" class="btn" disabled={isAvatar}>
                            Remove
                        </button>
                    </form>
                {/if}
            </div>
        </section>

        <!-- Branding -->
        <section class="panel" id="branding" aria-label="Branding">
            <p class="eyebrow">Brand</p>
            <h2>Studio branding</h2>
            <p class="panel-lede">
                Your studio name appears on every client portal. The color and logo
                below apply to all your projects at once — fine-tune per project in
                each workspace's settings. Empty the color or logo field to clear it.
            </p>
            <div class="brand-grid">
                <form
                    method="POST"
                    action="?/updateBranding"
                    class="brand-form"
                    use:enhance={() => {
                        isBranding = true;
                        return async ({ result, update }) => {
                            // prd_branding_saved (INSTRUMENTATION.md §2.3).
                            if (result.type === 'success') {
                                track('prd_branding_saved', { studio_id: data.user?.id });
                            }
                            await update();
                            nameDraft = undefined;
                            isBranding = false;
                        };
                    }}
                >
                    <div class="form-group">
                        <label for="agency_name">Studio name</label>
                        <input
                            type="text"
                            id="agency_name"
                            name="agency_name"
                            placeholder="e.g., Acme Studio"
                            value={displayName}
                            oninput={(e) => (nameDraft = e.currentTarget.value)}
                            disabled={isBranding}
                        />
                    </div>
                    <div class="form-group">
                        <label for="brand_color">Brand color</label>
                        <div class="color-input-row">
                            <input
                                type="color"
                                id="brand_color"
                                name="brand_color"
                                bind:value={previewColor}
                                disabled={isBranding}
                            />
                            <input
                                type="text"
                                name="brand_color_text"
                                placeholder={DEFAULT_BRAND_COLOR}
                                bind:value={previewColor}
                                disabled={isBranding}
                            />
                        </div>
                    </div>
                    <div class="form-group">
                        <label for="logo_url">Logo URL</label>
                        <input
                            type="url"
                            id="logo_url"
                            name="logo_url"
                            placeholder="https://yourstudio.com/logo.png"
                            bind:value={previewLogo}
                            disabled={isBranding}
                        />
                    </div>

                    {#if form?.error && !form?.planChange}
                        <div class="banner banner-error">{form.error}</div>
                    {/if}
                    {#if form?.success}
                        <div class="banner banner-success">Branding saved.</div>
                    {/if}

                    <button type="submit" class="btn btn-primary" disabled={isBranding}>
                        {#if isBranding}Saving…{:else}Save branding{/if}
                    </button>
                </form>

                <div class="brand-preview" aria-label="Client portal preview">
                    <p class="preview-caption">Client preview</p>
                    <div class="preview-portal">
                        <div class="preview-bar" style="border-color: {previewColor}">
                            {#if previewLogo}
                                <img src={previewLogo} alt="" class="preview-logo" />
                            {:else}
                                <span class="preview-mark" style="background: {previewColor}">M</span>
                            {/if}
                            <span class="preview-name">{displayName || 'Your Studio'}</span>
                        </div>
                        <div class="preview-body">
                            <div class="preview-line" style="width: 55%"></div>
                            <div class="preview-line" style="width: 80%"></div>
                            <div class="preview-cta" style="background: {previewColor}">Pay invoice</div>
                        </div>
                    </div>
                </div>
            </div>

            <form
                method="POST"
                action="?/updateWhiteLabel"
                class="whitelabel-form"
                use:enhance={() => {
                    isWhiteLabel = true;
                    return async ({ update }) => {
                        await update();
                        isWhiteLabel = false;
                    };
                }}
            >
                {#if data.currentPlan === 'whitelabel'}
                    <label class="toggle-row">
                        <div class="toggle-text">
                            <span class="toggle-title">Remove Mise branding</span>
                            <span class="toggle-desc">Hide the “Powered by Mise” badge on your client portals. Also sends client emails under your studio name instead of “Mise Portal”, and removes the Mise watermark from locked previews.</span>
                        </div>
                        <input
                            type="checkbox"
                            name="remove_mise_branding"
                            class="toggle-checkbox"
                            checked={data.branding?.hideMiseBranding}
                            disabled={isWhiteLabel}
                        />
                    </label>
                    <button type="submit" class="btn btn-primary" disabled={isWhiteLabel}>
                        {#if isWhiteLabel}Saving…{:else}Save white-label{/if}
                    </button>
                {:else}
                    <p class="upsell-note">
                        Removing Mise branding from client portals is a
                        <strong>White-Label</strong> plan feature.
                    </p>
                {/if}
            </form>
        </section>

        <!-- Custom domain (White-Label plan only) -->
        {#if data.currentPlan === 'whitelabel'}
            <section class="panel" id="domain" aria-label="Custom domain">
                <p class="eyebrow">Brand</p>
                <h2>Custom domain</h2>
                <p class="panel-lede">
                    Serve your client portal from your own domain — and send client
                    emails from it too. Add the DNS records shown, then verify.
                </p>
                <CustomDomainPanel />
            </section>
        {/if}

        <!-- Admin (admins only). These routes were reachable by typed URL only —
             nothing linked to /admin or its sub-pages. -->
        {#if data.role === 'admin'}
            <section class="panel" id="admin" aria-label="Admin">
                <p class="eyebrow">Admin</p>
                <h2>Admin tools</h2>
                <p class="panel-lede">
                    Internal tooling. Everything here is gated to admin accounts.
                </p>
                <div class="row-gap">
                    <a class="btn-ghost" href="/admin">Admin home</a>
                    <a class="btn-ghost" href="/admin/flags">Feature flags</a>
                    <a class="btn-ghost" href="/admin/metrics">Metrics</a>
                    <a class="btn-ghost" href="/admin/partners">Partner ledger</a>
                </div>
            </section>
        {/if}

        <!-- Integrations — one uniform anatomy for every entry (PR-D):
             brand-mark tile, name, one-line job, status chip + account,
             primary action (Connect/Disconnect, existing handlers), and
             a permissions line whose verbs are pinned to the OAuth
             scopes the connect route actually requests. -->
        <!-- Google Drive (behind drive_import flag) -->
        {#if data.drive?.enabled}
            <section class="panel int-panel" id="drive" aria-label="Google Drive">
                <div class="int-head">
                    <span class="int-mark" style="--int-brand: #34A853" aria-hidden="true">D</span>
                    <div class="int-id">
                        <h2>Google Drive</h2>
                        <p class="int-job">Import files and folders from Drive into any project vault.</p>
                    </div>
                    {#if data.drive.configured}
                        <div class="int-status">
                            <span class="int-chip" class:on={data.drive.connected}>{data.drive.connected ? 'Connected' : 'Not connected'}</span>
                            {#if data.drive.connected && data.drive.email}<span class="int-account">{data.drive.email}</span>{/if}
                        </div>
                    {/if}
                </div>
                {#if !data.drive.configured}
                    <p class="panel-lede">Google Drive is not configured on this deployment.</p>
                {:else if data.drive.connected}
                    <div class="int-actions">
                        <button type="button" class="btn-ghost" onclick={disconnectDrive} disabled={driveBusy}>
                            {driveBusy ? 'Disconnecting…' : 'Disconnect'}
                        </button>
                    </div>
                {:else}
                    <div class="int-actions">
                        <a class="btn btn-primary" href="/api/drive/connect" data-sveltekit-reload>
                            {driveBusy ? 'Connecting…' : 'Connect'}
                        </a>
                    </div>
                {/if}
                <p class="int-perms">Mise can read files you pick in Drive and copy them into project vaults. It can't change, delete, or share anything in your Drive.</p>
                {#if driveError}<p class="error" role="alert">{driveError}</p>{/if}
            </section>
        {/if}

        <!-- Gmail sending (behind gmail_send flag) -->
        {#if data.gmail?.enabled}
            <section class="panel int-panel" id="gmail" aria-label="Gmail sending">
                <div class="int-head">
                    <span class="int-mark" style="--int-brand: #EA4335" aria-hidden="true">M</span>
                    <div class="int-id">
                        <h2>Send from your Gmail</h2>
                        <p class="int-job">Client email — invoices, payment notices, vault releases — goes out from your own address.</p>
                    </div>
                    {#if data.gmail.configured}
                        <div class="int-status">
                            <span class="int-chip" class:on={data.gmail.connected}>{data.gmail.connected ? 'Connected' : 'Not connected'}</span>
                            {#if data.gmail.connected && data.gmail.email}<span class="int-account">{data.gmail.email}</span>{/if}
                        </div>
                    {/if}
                </div>
                {#if !data.gmail.configured}
                    <p class="panel-lede">Google is not configured on this deployment.</p>
                {:else if data.gmail.connected}
                    <div class="int-actions">
                        <button type="button" class="btn-ghost" onclick={disconnectGmail} disabled={gmailBusy}>
                            {gmailBusy ? 'Working…' : 'Disconnect'}
                        </button>
                        <button type="button" class="btn-ghost" onclick={sendGmailTest} disabled={gmailBusy}>
                            {gmailBusy ? 'Sending…' : 'Send a test email'}
                        </button>
                    </div>
                {:else}
                    <div class="int-actions">
                        <a class="btn btn-primary" href="/api/gmail/connect" data-sveltekit-reload>Connect</a>
                    </div>
                {/if}
                <p class="int-perms">Mise can send email from your address. It can't read, search, change, or delete anything in your mailbox.</p>
                {#if gmailNote}<p class="ok" role="status">{gmailNote}</p>{/if}
                {#if gmailError}<p class="error" role="alert">{gmailError}</p>{/if}
            </section>
        {/if}

        <!-- QuickBooks (behind quickbooks_sync flag) -->
        {#if data.quickbooks?.enabled}
            <section class="panel int-panel" id="quickbooks" aria-label="QuickBooks">
                <div class="int-head">
                    <span class="int-mark" style="--int-brand: #2CA01C" aria-hidden="true">Q</span>
                    <div class="int-id">
                        <h2>QuickBooks</h2>
                        <p class="int-job">Every invoice you issue, mark paid, or void is mirrored to QuickBooks — no double entry.</p>
                    </div>
                    {#if data.quickbooks.configured}
                        <div class="int-status">
                            <span class="int-chip" class:on={data.quickbooks.connected}>{data.quickbooks.connected ? 'Connected' : 'Not connected'}</span>
                            {#if data.quickbooks.connected && data.quickbooks.companyName}<span class="int-account">{data.quickbooks.companyName}{#if data.quickbooks.environment} ({data.quickbooks.environment}){/if}</span>{/if}
                        </div>
                    {/if}
                </div>
                {#if !data.quickbooks.configured}
                    <p class="panel-lede">QuickBooks is not configured on this deployment.</p>
                {:else if data.quickbooks.connected}
                    <div class="int-actions">
                        <button type="button" class="btn-ghost" onclick={disconnectQuickbooks} disabled={qboBusy}>
                            {qboBusy ? 'Working…' : 'Disconnect'}
                        </button>
                    </div>
                {:else}
                    <div class="int-actions">
                        <a class="btn btn-primary" href="/api/quickbooks/connect" data-sveltekit-reload>Connect</a>
                    </div>
                {/if}
                <p class="int-perms">Mise can read and update accounting data in QuickBooks — it mirrors each invoice you issue, mark paid, or void, matched to the right client. It can't move money or pay bills.</p>
                {#if qboNote}<p class="ok" role="status">{qboNote}</p>{/if}
                {#if qboError}<p class="error" role="alert">{qboError}</p>{/if}
            </section>
        {/if}

        <!-- Zapier (behind zapier_api flag) -->
        {#if data.zapier?.enabled}
            <section class="panel int-panel" id="zapier" aria-label="Zapier">
                <div class="int-head">
                    <span class="int-mark" style="--int-brand: #FF4A00" aria-hidden="true">Z</span>
                    <div class="int-id">
                        <h2>Zapier</h2>
                        <p class="int-job">Automate Mise across 9,000+ apps — when an invoice is paid, a vault is released, or a project is created.</p>
                    </div>
                    <div class="int-status">
                        <span class="int-chip" class:on={data.zapier.connected}>{data.zapier.connected ? 'Connected' : 'Not connected'}</span>
                        {#if data.zapier.connected && data.zapier.connectedAt}<span class="int-account">since {new Date(data.zapier.connectedAt).toLocaleDateString()}</span>{/if}
                    </div>
                </div>
                {#if data.zapier.connected}
                    <div class="int-actions">
                        <button type="button" class="btn-ghost" onclick={disconnectZapier} disabled={zapierBusy}>
                            {zapierBusy ? 'Working…' : 'Disconnect'}
                        </button>
                    </div>
                {:else if data.zapier.revoked}
                    <p class="panel-lede">
                        Zapier was disconnected. Existing Zaps will stop running until it is
                        connected again.
                    </p>
                {:else}
                    <div class="int-actions">
                        <a class="btn btn-primary" href="https://zapier.com/apps" target="_blank" rel="noopener noreferrer">
                            Connect on Zapier
                        </a>
                    </div>
                {/if}
                <p class="int-perms">Zapier can read your projects and invoices in Mise, and create new projects and invoices from your Zaps. It can't delete anything in Mise.</p>
                {#if zapierNote}<p class="ok" role="status">{zapierNote}</p>{/if}
                {#if zapierError}<p class="error" role="alert">{zapierError}</p>{/if}
            </section>
        {/if}

        <!-- Request an integration — same anatomy, no connection to make.
             Quiet mailto per the long-tail pattern (research section 8). -->
        {#if data.drive?.enabled || data.gmail?.enabled || data.quickbooks?.enabled || data.zapier?.enabled}
            <section class="panel int-panel" id="integration-request" aria-label="Request an integration">
                <div class="int-head">
                    <span class="int-mark int-mark-req" aria-hidden="true">+</span>
                    <div class="int-id">
                        <h2>Request an integration</h2>
                        <p class="int-job">Don't see the tool you run your studio on?</p>
                    </div>
                </div>
                <div class="int-actions">
                    <a class="btn-ghost" href="mailto:support@miseportal.com?subject=Integration%20request">Request it</a>
                </div>
            </section>
        {/if}

        <!-- Preferences -->
        <section class="panel" id="preferences" aria-label="Preferences">
            <p class="eyebrow">Workspace</p>
            <h2>Preferences</h2>
            <form
                method="POST"
                action="?/updatePreferences"
                use:enhance={() => {
                    isWhiteLabel = true;
                    return async ({ update }) => {
                        await update();
                        isWhiteLabel = false;
                    };
                }}
            >
                <label class="toggle-row">
                    <div class="toggle-text">
                        <span class="toggle-title">Media lightbox</span>
                        <span class="toggle-desc">Full-screen browsing and previews for vault files.</span>
                    </div>
                    <input
                        type="checkbox"
                        name="enable_media_lightbox"
                        class="toggle-checkbox"
                        checked={data.branding?.mediaLightbox}
                    />
                </label>

                {#if form?.error && !form?.planChange}
                    <div class="banner banner-error">{form.error}</div>
                {/if}
                {#if form?.success}
                    <div class="banner banner-success">Preferences saved.</div>
                {/if}

                <button type="submit" class="btn btn-primary" disabled={isWhiteLabel}>
                    {#if isWhiteLabel}Saving…{:else}Save preferences{/if}
                </button>
            </form>
        </section>

        <!-- Security -->
        <section class="panel" id="security" aria-label="Security">
            <p class="eyebrow">Security</p>
            <h2>Sign-in &amp; access</h2>
            <div class="info-row">
                <span class="info-label">Administrator</span>
                <span class="info-value">{data.user?.email || '—'}</span>
            </div>
            <div class="info-row">
                <span class="info-label">Sign-in method</span>
                <span class="info-value">Supabase Auth</span>
            </div>
            <div class="info-row">
                <span class="info-label">Environment</span>
                <span class="info-value">Production</span>
            </div>

            <div class="support-block">
                <h3>Mise Support access</h3>
                <p class="panel-lede">
                    When this is on, Mise Support can start a read-only support session on your
                    projects. Every session needs a stated reason, lasts at most 30 minutes, and
                    is recorded in the log below. Support can look — never change or delete your
                    work — in a session.
                </p>
                <form method="POST" action="?/updateSupportAccess" class="support-toggle-form">
                    <label class="support-toggle">
                        <input type="checkbox" name="allow_support_access" checked={data.supportAccess?.allowed} />
                        <span>Allow Mise Support access</span>
                    </label>
                    <button type="submit" class="btn-dark btn-sm">Save</button>
                    {#if form?.supportAccessSaved}<span class="form-success">Saved.</span>{/if}
                    {#if form?.supportAccess && form?.error}<span class="form-error">{form.error}</span>{/if}
                </form>

                <h3>Support Access Log</h3>
                {#if (data.supportAccess?.sessions ?? []).length === 0}
                    <p>Zero support access sessions recorded.</p>
                {:else}
                    <table class="support-log">
                        <thead>
                            <tr><th>Timestamp</th><th>Actor</th><th>Reason / Ticket ID</th><th>Duration</th></tr>
                        </thead>
                        <tbody>
                            {#each data.supportAccess?.sessions ?? [] as s}
                                <tr>
                                    <td>{new Date(s.startedAt).toLocaleString()}</td>
                                    <td>Mise Support</td>
                                    <td>{s.reason}</td>
                                    <td>{s.duration}</td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                {/if}
            </div>
        </section>

        <section class="panel danger-zone" id="delete-account" aria-label="Delete account">
            <p class="eyebrow eyebrow-danger">Danger zone</p>
            <h2>Delete my account</h2>
            <p class="panel-lede">
                Deleting your account locks you out immediately and cannot be undone by you —
                contact support to restore it. Your projects, invoices, and payment history are
                kept for record-keeping. If you have an active subscription, cancel it first
                via Manage Billing.
            </p>
            <form method="POST" action="?/deleteAccount" class="danger-form">
                <label class="field">
                    Type your account email ({data.user?.email}) to confirm
                    <input type="email" name="confirm_email" required autocomplete="off"
                        placeholder={data.user?.email} class="input" />
                </label>
                <button type="submit" class="btn-danger">Delete my account</button>
            </form>
            {#if form?.deleteAccount}
                {#if form?.error}
                    <p class="form-error">{form.error}</p>
                {/if}
            {/if}
        </section>
    </div>
</section>

<style>
    .settings-page {
        min-height: 100vh;
        background: var(--bg);
        color: var(--ink);
        padding: 2.5rem 1.25rem 5rem;
    }
    /* UI mirror treatment: the sidebar owns the left edge (it offsets the
       body itself), the 880px cap lifts to a fluid layout, the header
       takes the mirror display face, and the back link steps aside — the
       sidebar is the way back. Flag off: none of this applies. */
    .settings-page.mirror-on { padding: 2rem 2.5rem 4rem; }
    .settings-page.mirror-on .settings-inner { max-width: none; }
    .settings-page.mirror-on .settings-header h1,
    .settings-page.mirror-on .plan-name,
    .settings-page.mirror-on .panel h2 { font-family: 'Montserrat', -apple-system, sans-serif; }
    .settings-page.mirror-on .back-link { display: none; }

    .settings-inner {
        max-width: 880px;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
        gap: 1.25rem;
    }

    .eyebrow {
        font-size: var(--text-2xs);
        font-weight: 600;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: var(--accent);
        margin: 0 0 0.5rem;
        font-family: 'Montserrat', sans-serif;
    }

    .settings-header h1 {
        font-family: 'Montserrat', sans-serif;
        font-size: var(--text-2xl);
        font-weight: 700;
        letter-spacing: -0.025em;
        color: var(--ink);
        margin: 0 0 0.25rem;
    }

    .lede {
        font-size: var(--text-lg);
        color: var(--ink-3);
        margin: 0;
        font-family: 'Montserrat', sans-serif;
    }

    /* Membership hero */
    .membership {
        border-radius: var(--radius-card);
        padding: 1px;
        background: linear-gradient(135deg, rgba(200, 166, 106, 0.55), rgba(200, 166, 106, 0.06) 45%, rgba(255, 255, 255, 0.1));
    }

    .membership-main {
        background: var(--bg-soft);
        border-radius: calc(var(--radius-card) - 1px);
        padding: 1.75rem;
        display: flex;
        justify-content: space-between;
        gap: 2rem;
        flex-wrap: wrap;
    }

    .plan-name {
        font-family: 'Montserrat', sans-serif;
        font-size: var(--text-xl);
        font-weight: 600;
        letter-spacing: -0.02em;
        color: var(--ink);
        margin: 0;
    }

    .plan-price {
        font-size: var(--text-2lg);
        color: var(--ink-2);
        margin: 0.25rem 0 0;
        font-family: 'Montserrat', sans-serif;
    }

    .plan-price span {
        font-size: var(--text-md);
        color: var(--ink-3);
    }

    .plan-price .plan-due {
        font-size: var(--text-md);
        color: var(--ok);
        margin-left: 0.625rem;
    }

    .plan-price.muted {
        font-size: var(--text-base);
        color: var(--ink-3);
    }

    .membership-meta {
        display: flex;
        align-items: center;
        gap: 0.625rem;
        flex-wrap: wrap;
        margin-top: 1rem;
    }

    .status-badge {
        border-radius: 9999px;
        font-size: var(--text-xs);
        font-weight: 600;
        padding: 0.3rem 0.8rem;
        font-family: 'Montserrat', sans-serif;
    }

    .founding-badge {
        border-radius: 9999px;
        font-size: var(--text-xs);
        font-weight: 600;
        padding: 0.3rem 0.8rem;
        font-family: 'Montserrat', sans-serif;
        color: #1a1206;
        background: linear-gradient(135deg, #f5c86b, #d99a2b);
    }

    .take-rate,
    .renews {
        font-size: var(--text-sm);
        color: var(--ink-3);
        font-family: 'Montserrat', sans-serif;
    }

    .renews.warn {
        color: var(--err);
    }

    .membership-actions {
        display: flex;
        align-items: center;
        gap: 0.75rem;
    }

    /* FormShell carries the layout now (its fieldset is the column);
       this class sets the shell's gap + the form's floor width. */
    .subscribe-form {
        --fs-gap: 0.5rem;
        min-width: 240px;
    }

    .btn-ghost { padding: 0.5rem 1.5rem; border: 1px solid var(--border-2); border-radius: var(--radius-control); color: var(--ink-2); font-weight: 500; background: transparent; cursor: pointer; font-family: inherit; text-decoration: none; display: inline-block; }
    .settings-sidebar a { color: var(--ink-2); text-decoration: none; }
    .settings-sidebar a:hover { color: var(--ink); }
    /* Section nav layout (Oct 31): ONE row of top-level entries — never
       wraps; a category's children ride a single sub-row beneath it. */
    .settings-sidebar { display: flex; flex-direction: column; gap: 0.5rem; }
    .settings-row { display: flex; flex-wrap: nowrap; gap: 1.25rem; overflow-x: auto; }
    .settings-top { font: inherit; font-size: var(--text-md); font-weight: 600; color: var(--ink); background: none; border: none; padding: 0; cursor: pointer; white-space: nowrap; text-decoration: none; }
    button.settings-top { color: var(--ink-2); }
    button.settings-top[aria-expanded="true"] { color: var(--ink); }
    .settings-sub { display: flex; flex-wrap: nowrap; gap: 1rem; overflow-x: auto; padding-left: 0.25rem; font-size: var(--text-sm); white-space: nowrap; }
    .btn-secondary {
        background: var(--surface-2);
        border: 1px solid var(--border-2);
        color: var(--ink);
    }

    .btn-secondary:hover:not(:disabled) {
        border-color: var(--accent);
    }

    .btn-secondary:active:not(:disabled) {
        transform: scale(0.97);
    }

    /* Plan change panel */
    .plan-change {
        margin-top: 1.25rem;
        padding-top: 1.25rem;
        border-top: 1px solid var(--border);
        display: flex;
        flex-direction: column;
        gap: 1rem;
        align-items: flex-start;
    }

    .plan-change-note {
        font-size: var(--text-md);
        color: var(--ink-3);
        line-height: 1.6;
        margin: 0;
        max-width: 60ch;
        font-family: 'Montserrat', sans-serif;
    }

    .plan-options {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 0.75rem;
        width: 100%;
    }

    .plan-option {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.25rem;
        padding: 1rem;
        border: 1px solid var(--border-2);
        border-radius: var(--radius-control);
        cursor: pointer;
        transition: border-color var(--dur-pop) var(--ease-out);
        font-family: 'Montserrat', sans-serif;
    }

    .plan-option:hover {
        border-color: var(--accent);
    }

    .plan-option.current {
        border-color: var(--accent);
        background: var(--accent-quiet);
    }

    .plan-option input[type='radio'] {
        accent-color: var(--accent);
        margin: 0 0 0.5rem;
    }

    .plan-option-name {
        font-size: var(--text-base);
        font-weight: 600;
        color: var(--ink);
    }

    .plan-option-price {
        font-size: var(--text-md);
        color: var(--ink-2);
    }

    .plan-option-price span {
        color: var(--ink-3);
        font-size: var(--text-xs);
    }

    .plan-option-tag {
        font-size: var(--text-2xs);
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--accent);
        margin-top: 0.25rem;
    }

    .plan-option-delta {
        font-size: var(--text-sm);
        color: var(--ink-3);
        margin-top: 0.25rem;
    }

    .plan-option.disabled {
        opacity: 0.55;
        cursor: not-allowed;
    }

    .plan-option.disabled:hover {
        border-color: var(--border-2);
    }

    .plan-change-step {
        display: flex;
        flex-direction: column;
        gap: 1rem;
        align-items: flex-start;
        width: 100%;
    }

    .plan-review {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
        width: 100%;
    }

    .plan-review-title {
        margin: 0;
    }

    .plan-review-line {
        margin: 0;
        font-size: var(--text-base);
        color: var(--ink-2);
        line-height: 1.6;
        font-family: 'Montserrat', sans-serif;
        max-width: 60ch;
    }

    .plan-review-line strong {
        color: var(--ink);
        font-weight: 600;
    }

    .plan-review-amount {
        margin: 0;
        font-size: var(--text-xl);
        font-weight: 700;
        color: var(--ink);
        font-family: 'Montserrat', sans-serif;
    }

    .plan-review-actions {
        display: flex;
        gap: 0.75rem;
        align-items: center;
    }

    .plan-review-form {
        display: contents;
    }

    @media (max-width: 640px) {
        .plan-options {
            grid-template-columns: 1fr;
        }
    }

    .field-label {
        font-size: var(--text-xs);
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--ink-3);
        font-family: 'Montserrat', sans-serif;
    }

    /* Panels */
    .panel {
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: var(--radius-card);
        padding: 1.75rem;
    }

    .panel h2 {
        font-family: 'Montserrat', sans-serif;
        font-size: var(--text-xl);
        font-weight: 600;
        letter-spacing: -0.015em;
        color: var(--ink);
        margin: 0 0 0.5rem;
    }

    /* Integrations — the uniform entry anatomy (PR-D). Every entry:
       mark tile, name + one-line job, status, actions, permissions. */
    .int-head { display: flex; align-items: flex-start; gap: 0.875rem; }
    .int-mark {
        flex: none; width: 2.5rem; height: 2.5rem; border-radius: 0.625rem;
        background: var(--int-brand, var(--surface-3)); color: #fff;
        display: grid; place-items: center;
        font-size: var(--text-2lg); font-weight: 700; letter-spacing: 0;
    }
    .int-mark-req { background: var(--surface-3); color: var(--ink); font-weight: 600; }
    .int-id { flex: 1; min-width: 0; }
    .int-id h2 { margin: 0; }
    .int-job { margin: 0.25rem 0 0; font-size: var(--text-md); line-height: 1.5; color: var(--ink-3); }
    .int-status { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 0.3125rem; }
    .int-chip {
        font-size: var(--text-2xs); font-weight: 600; letter-spacing: 0.07em; text-transform: uppercase;
        color: var(--ink-3); border: 1px solid var(--border-2); border-radius: 999px;
        padding: 0.25rem 0.625rem; white-space: nowrap;
    }
    .int-chip.on { color: var(--ok); border-color: var(--ok); }
    .int-account { font-size: var(--text-xs); color: var(--ink-4); white-space: nowrap; }
    .int-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 1rem; }
    .int-perms {
        margin: 1rem 0 0; padding-top: 0.875rem; border-top: 1px solid var(--border);
        font-size: var(--text-sm); line-height: 1.55; color: var(--ink-3);
    }

    .panel-lede {
        font-size: var(--text-md);
        color: var(--ink-3);
        line-height: 1.6;
        margin: 0 0 1.25rem;
        font-family: 'Montserrat', sans-serif;
        max-width: 60ch;
    }

    /* Profile photo */
    .avatar-row {
        display: flex;
        align-items: center;
        gap: 1.25rem;
        flex-wrap: wrap;
    }

    .avatar-preview {
        width: 72px;
        height: 72px;
        border-radius: 50%;
        object-fit: cover;
        border: 2px solid var(--border-2);
        flex-shrink: 0;
    }

    .avatar-fallback {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: linear-gradient(135deg, #E2C98F, #C8A66A);
        color: var(--ink);
        font-weight: 700;
        font-size: var(--text-3xl);
        font-family: 'Montserrat', sans-serif;
    }

    .avatar-form {
        display: flex;
        align-items: center;
        gap: 0.75rem;
        flex-wrap: wrap;
    }

    .avatar-form label.btn {
        cursor: pointer;
    }

    /* Usage */
    .usage-grid {
        display: grid;
        gap: 1.5rem;
    }

    @media (min-width: 640px) {
        .usage-grid {
            grid-template-columns: 1fr 1fr;
        }
    }

    .usage-top {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        margin-bottom: 0.625rem;
    }

    .usage-label {
        font-size: var(--text-md);
        color: var(--ink-3);
        font-family: 'Montserrat', sans-serif;
    }

    .usage-value {
        font-size: var(--text-base);
        font-weight: 600;
        color: var(--ink);
        font-family: 'Montserrat', sans-serif;
    }

    .usage-note {
        font-size: var(--text-sm);
        color: var(--ink-4);
        margin: 0.5rem 0 0;
        font-family: 'Montserrat', sans-serif;
    }

    .meter {
        height: 8px;
        border-radius: var(--radius-control);
        background: var(--surface-3);
        overflow: hidden;
    }

    .meter-fill {
        height: 100%;
        border-radius: var(--radius-control);
        background: linear-gradient(90deg, #E2C98F, #C8A66A);
        transition: width var(--dur-modal) var(--ease-out);
    }

    /* Branding */
    .brand-grid {
        display: grid;
        gap: 1.75rem;
    }

    @media (min-width: 720px) {
        .brand-grid {
            grid-template-columns: 1fr 1fr;
            align-items: start;
        }
    }

    .brand-form {
        display: flex;
        flex-direction: column;
        gap: 1rem;
    }

    .brand-preview {
        position: sticky;
        top: 1rem;
    }

    .preview-caption {
        font-size: var(--text-xs);
        font-weight: 600;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--ink-4);
        margin: 0 0 0.625rem;
        font-family: 'Montserrat', sans-serif;
    }

    .preview-portal {
        border: 1px solid var(--border);
        border-radius: var(--radius-card);
        overflow: hidden;
        background: #0d0d0d;
    }

    .preview-bar {
        display: flex;
        align-items: center;
        gap: 0.625rem;
        padding: 0.75rem 1rem;
        border-bottom: 2px solid var(--accent);
        background: var(--surface);
    }

    .preview-mark {
        width: 28px;
        height: 28px;
        border-radius: var(--radius-control);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-weight: 700;
        font-size: var(--text-md);
        color: var(--ink);
        font-family: 'Montserrat', sans-serif;
    }

    .preview-logo {
        width: 28px;
        height: 28px;
        border-radius: var(--radius-control);
        object-fit: contain;
        background: var(--bg);
    }

    .preview-name {
        font-size: var(--text-md);
        font-weight: 600;
        color: var(--ink);
        font-family: 'Montserrat', sans-serif;
    }

    .preview-body {
        padding: 1rem;
        display: flex;
        flex-direction: column;
        gap: 0.625rem;
    }

    .preview-line {
        height: 10px;
        border-radius: var(--radius-control);
        background: var(--surface-3);
    }

    .preview-cta {
        margin-top: 0.375rem;
        align-self: flex-start;
        padding: 0.5rem 1rem;
        border-radius: var(--radius-control);
        font-size: var(--text-sm);
        font-weight: 600;
        color: var(--ink);
        font-family: 'Montserrat', sans-serif;
    }

    /* Forms */
    .form-group {
        display: flex;
        flex-direction: column;
        gap: 0.375rem;
    }

    label {
        font-size: var(--text-sm);
        font-weight: 500;
        color: var(--ink-3);
        font-family: 'Montserrat', sans-serif;
    }

    input[type='text'],
    input[type='email'],
    input[type='url'] {
        background: var(--surface-2);
        border: 1px solid var(--border);
        border-radius: var(--radius-control);
        padding: 0.625rem 0.875rem;
        font-size: var(--text-md);
        font-family: 'Montserrat', sans-serif;
        color: var(--ink);
        outline: none;
        transition: border-color var(--dur-pop) var(--ease-out), box-shadow var(--dur-pop) var(--ease-out);
        width: 100%;
        box-sizing: border-box;
    }

    input::placeholder {
        color: var(--ink-4);
    }

    input:focus-visible {
        border-color: var(--accent);
        box-shadow: var(--focus-ring);
        outline: none;
    }

    input:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }

    .color-input-row {
        display: flex;
        gap: 0.5rem;
        align-items: center;
    }

    input[type='color'] {
        width: 52px;
        height: 40px;
        padding: 2px;
        border: 1px solid var(--border);
        border-radius: var(--radius-control);
        cursor: pointer;
        background: var(--surface-2);
    }

    input[type='color']:focus-visible {
        box-shadow: var(--focus-ring);
        outline: none;
    }

    .color-input-row input[type='text'] {
        flex: 1;
    }

    .plan-select {
        background: var(--surface-2);
        border: 1px solid var(--border);
        border-radius: var(--radius-control);
        padding: 0.625rem 0.875rem;
        font-size: var(--text-md);
        font-family: 'Montserrat', sans-serif;
        color: var(--ink);
        outline: none;
        transition: border-color var(--dur-pop) var(--ease-out), box-shadow var(--dur-pop) var(--ease-out);
        width: 100%;
        box-sizing: border-box;
    }

    .plan-select:focus-visible {
        border-color: var(--accent);
        box-shadow: var(--focus-ring);
        outline: none;
    }

    .plan-select option {
        background: var(--bg-raise);
        color: var(--ink);
    }

    .support-block { margin-top: 1.5rem; display: grid; gap: 0.75rem; }
    .support-toggle-form { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
    .support-toggle { display: inline-flex; align-items: center; gap: 0.5rem; font-weight: 600; }
    .support-log { border-collapse: collapse; width: 100%; font-size: var(--text-sm); }
    .support-log th, .support-log td { text-align: left; padding: 0.4rem 0.5rem; border-bottom: 1px solid var(--ink-4); }
    .info-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 0.625rem 0;
        border-bottom: 1px solid var(--border);
    }

    .info-row:last-child {
        border-bottom: none;
    }

    .info-label {
        font-size: var(--text-md);
        color: var(--ink-3);
        font-family: 'Montserrat', sans-serif;
    }

    .info-value {
        font-size: var(--text-md);
        font-weight: 500;
        color: var(--ink);
        font-family: 'Montserrat', sans-serif;
    }

    .toggle-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 1rem;
        cursor: pointer;
        padding: 0.875rem 0;
        border-bottom: 1px solid var(--border);
    }
    .whitelabel-form { margin-top: 1.5rem; border-top: 1px solid var(--border); padding-top: 0.5rem; }
    .upsell-note { font-size: var(--text-md); color: var(--ink-3); margin: 1rem 0 0; }

    .toggle-text {
        display: flex;
        flex-direction: column;
        gap: 0.125rem;
    }

    .toggle-title {
        font-size: var(--text-md);
        font-weight: 500;
        color: var(--ink);
        font-family: 'Montserrat', sans-serif;
    }

    .toggle-desc {
        font-size: var(--text-sm);
        color: var(--ink-3);
        font-family: 'Montserrat', sans-serif;
        line-height: 1.4;
    }

    .toggle-checkbox {
        width: 1.25rem;
        height: 1.25rem;
        cursor: pointer;
        accent-color: var(--accent);
        flex-shrink: 0;
    }

    .toggle-checkbox:focus-visible {
        box-shadow: var(--focus-ring);
        outline: none;
    }

    .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.5rem;
        padding: 0.625rem 1.25rem;
        border-radius: var(--radius-control);
        font-size: var(--text-md);
        font-weight: 500;
        font-family: 'Montserrat', sans-serif;
        cursor: pointer;
        border: none;
        transition: background-color var(--dur-pop) var(--ease-out), transform var(--dur-press) var(--ease-out), box-shadow var(--dur-pop) var(--ease-out), filter var(--dur-pop) var(--ease-out);
    }

    .btn:focus-visible {
        box-shadow: var(--focus-ring);
        outline: none;
    }

    .btn-primary {
        background: var(--accent);
        color: #06121f;
        box-shadow: 0 1px 2px rgba(200, 166, 106, 0.3);
    }

    .btn-primary:hover:not(:disabled) {
        filter: brightness(1.08);
        box-shadow: 0 2px 4px rgba(200, 166, 106, 0.4);
    }

    .btn-primary:active:not(:disabled) {
        transform: scale(0.97);
    }

    .btn-primary:disabled {
        opacity: 0.6;
        cursor: not-allowed;
    }

    .btn-subscribe-cta {
        font-size: var(--text-lg);
        font-weight: 600;
        padding: 0.875rem 2rem;
        box-shadow: 0 4px 12px rgba(200, 166, 106, 0.35);
        animation: pulse-cta 2s ease-in-out infinite;
    }

    .btn-subscribe-cta:hover:not(:disabled) {
        box-shadow: 0 6px 16px rgba(200, 166, 106, 0.45);
    }

    @keyframes pulse-cta {
        0%, 100% { box-shadow: 0 4px 12px rgba(200, 166, 106, 0.35); }
        50% { box-shadow: 0 4px 20px rgba(200, 166, 106, 0.55); }
    }

    .banner {
        padding: 0.75rem 1rem;
        border-radius: var(--radius-control);
        font-size: var(--text-md);
        font-family: 'Montserrat', sans-serif;
        margin-bottom: 1rem;
    }

    .banner-success {
        background: var(--ok-quiet);
        border: 1px solid var(--ok-line);
        color: var(--ok);
    }

    .banner-error {
        background: var(--err-quiet);
        border: 1px solid var(--err-line);
        color: var(--err);
    }

    .form-error {
        font-size: var(--text-md);
        color: var(--err);
        margin-top: 0.75rem;
        font-family: 'Montserrat', sans-serif;
    }

    /* Account deletion danger zone. */
    .danger-zone {
        border-color: var(--err-line);
    }
    .eyebrow-danger {
        color: var(--err);
    }
    .danger-form {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
        max-width: 32rem;
    }
    .danger-form .field {
        display: flex;
        flex-direction: column;
        gap: 0.375rem;
        font-size: var(--text-md);
        color: var(--ink-2);
        font-family: 'Montserrat', sans-serif;
    }
    .danger-form .input {
        background: var(--surface-2);
        border: 1px solid var(--border);
        border-radius: var(--radius-control);
        color: var(--ink);
        padding: 0.625rem 0.75rem;
        font-size: var(--text-md);
        font-family: 'Montserrat', sans-serif;
        transition: border-color var(--dur-pop) var(--ease-out), box-shadow var(--dur-pop) var(--ease-out);
    }
    .danger-form .input:focus-visible {
        border-color: var(--err);
        box-shadow: var(--focus-ring);
        outline: none;
    }
    .btn-danger {
        align-self: flex-start;
        background: var(--err-quiet);
        border: 1px solid var(--err-line);
        color: var(--err);
        padding: 0.625rem 1.25rem;
        border-radius: var(--radius-control);
        font-size: var(--text-md);
        font-weight: 600;
        font-family: 'Montserrat', sans-serif;
        cursor: pointer;
        transition: border-color var(--dur-pop) var(--ease-out), transform var(--dur-press) var(--ease-out);
    }
    .btn-danger:hover {
        border-color: var(--err);
    }
    .btn-danger:active {
        transform: scale(0.97);
    }
    .btn-danger:focus-visible {
        box-shadow: var(--focus-ring);
        outline: none;
    }

    @media (max-width: 640px) {
        .settings-page {
            padding: 1.5rem 1rem 4rem;
        }

        .membership-main,
        .panel {
            padding: 1.25rem;
        }

        .plan-name {
            font-size: var(--text-2xl);
        }
    }

    .back-link {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        margin-bottom: 1.5rem;
        font-size: var(--text-md);
        font-weight: 600;
        color: var(--ink-3);
        text-decoration: none;
        transition: color var(--dur-pop) var(--ease-out);
    }
    .back-link:hover {
        color: var(--ink);
    }
    .back-link:focus-visible {
        box-shadow: var(--focus-ring);
        outline: none;
    }
    /* Side-by-side action buttons inside a panel (admin links, integrations). */
    .row-gap {
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem;
        align-items: center;
    }
</style>
