<script>
    import { enhance } from '$app/forms';

    let { data, form } = $props();

    let isBranding = $state(false);
    let isWhiteLabel = $state(false);

    const successMsg = data.success === 'true';
    const canceledMsg = data.canceled === 'true';

    const billingDate = data.billingPeriodEnd
        ? new Date(data.billingPeriodEnd).toLocaleDateString('en-US', {
              year: 'numeric',
              month: 'long',
              day: 'numeric'
          })
        : null;

    const statusColors = {
        active: { bg: 'rgba(22, 163, 74, 0.1)', border: 'rgba(22, 163, 74, 0.3)', text: '#16A34A' },
        none: { bg: 'rgba(100, 116, 139, 0.1)', border: 'rgba(100, 116, 139, 0.2)', text: '#64748B' },
        canceled: { bg: 'rgba(239, 68, 68, 0.1)', border: 'rgba(239, 68, 68, 0.3)', text: '#EF4444' }
    };

    /** @param {string} status */
    function getStatusStyle(status) {
        return statusColors[status] || statusColors.none;
    }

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

<section class="settings-page">
    <div class="settings-header">
        <h1>Workspace Settings</h1>
        <p>Manage your subscription, branding, and workspace preferences.</p>

        {#if successMsg}
            <div class="banner banner-success">
                Subscription active! Your workspace is fully operational.
            </div>
        {/if}
        {#if canceledMsg}
            <div class="banner banner-error">
                Checkout was canceled. No charges were made.
            </div>
        {/if}
    </div>

    <div class="cards-grid">
        <!-- Card 1: Billing -->
        <div class="card">
            <h2>Billing &amp; Plan</h2>
            <div class="card-body">
                <div class="billing-row">
                    <span class="billing-label">Plan</span>
                    <span class="billing-value">{data.planName ? data.planName : 'Not subscribed'}</span>
                </div>
                <div class="billing-row">
                    <span class="billing-label">Price</span>
                    <span class="billing-value">{data.planPrice ? data.planPrice : '—'}</span>
                </div>
                {#if billingDate}
                    <div class="billing-row">
                        <span class="billing-label">Renews</span>
                        <span class="billing-value">{billingDate}</span>
                    </div>
                {/if}
                <div class="billing-row">
                    <span class="billing-label">Status</span>
                    <span class="status-badge" style="background: {getStatusStyle(data.subscriptionStatus).bg}; border: 1px solid {getStatusStyle(data.subscriptionStatus).border}; color: {getStatusStyle(data.subscriptionStatus).text}; padding: 0.25rem 0.75rem; border-radius: 9999px; font-size: 0.8125rem; font-weight: 500;">
                        {data.subscriptionStatus === 'active' ? 'Active' : data.subscriptionStatus === 'none' ? 'No Subscription' : data.subscriptionStatus}
                    </span>
                </div>

                {#if data.subscriptionStatus === 'active'}
                    <form method="POST" action="?/customerPortal">
                        <button type="submit" class="btn btn-primary">Open Customer Portal</button>
                    </form>
                {:else}
                    <form method="POST" action="?/subscribe">
                        <input type="hidden" name="action" value="subscribe" />
                        <div class="form-group">
                            <label for="plan">Choose a plan</label>
                            <select id="plan" name="plan" class="plan-select">
                                <option value="solo">Solo — $29/mo (up to 5 clients)</option>
                                <option value="studio" selected>Studio — $49/mo (up to 25 clients)</option>
                                <option value="whitelabel">White-Label — $99/mo (unlimited clients)</option>
                            </select>
                        </div>
                        <button type="submit" class="btn btn-primary btn-subscribe-cta">Start Subscription</button>
                    </form>
                    <form method="POST" action="?/customerPortal" class="customer-portal-disabled">
                        <button type="submit" class="btn btn-primary" disabled>Customer Portal</button>
                    </form>
                {/if}
            </div>
        </div>

        <!-- Card: Client Payments (Stripe Connect) -->
        <div class="card">
            <h2>Client Payments</h2>
            <div class="card-body">
                <p style="font-size: 0.875rem; color: #94a3b8; margin: 0 0 1rem;">
                    Connect Stripe to invoice clients and get paid through the portal.
                    Paid invoices unlock the project's locked files automatically.
                </p>
                {#if data.connectState?.onboarded}
                    <div class="banner banner-success" style="margin: 0;">
                        Payouts connected — you can issue invoices from any project.
                    </div>
                {:else}
                    <p style="font-size: 0.875rem; color: #94a3b8; margin: 0 0 1rem;">
                        {data.connectState?.accountId
                            ? 'Finish Stripe onboarding to start accepting payments.'
                            : 'Set up your Stripe payout account (takes a few minutes).'}
                    </p>
                    <button type="button" class="btn btn-primary" data-connect-btn>
                        {data.connectState?.accountId ? 'Finish Stripe setup' : 'Connect Stripe'}
                    </button>
                    <p data-connect-error style="display: none; font-size: 0.875rem; color: #f87171; margin-top: 0.75rem;"></p>
                {/if}
            </div>
        </div>

        <!-- Card 2: Branding -->
        <div class="card">
            <h2>Agency Branding &amp; White-Labeling</h2>
            <div class="card-body">
                <form
                    method="POST"
                    action="?/updateBranding"
                    use:enhance={() => {
                        isBranding = true;
                        return async ({ update }) => {
                            await update();
                            isBranding = false;
                        };
                    }}
                >
                    <div class="form-group">
                        <label for="agency_name">Agency Name</label>
                        <input type="text" id="agency_name" name="agency_name" placeholder="e.g., Acme Agency" required disabled={isBranding} />
                    </div>

                    <div class="form-group">
                        <label for="support_email">Support Email</label>
                        <input type="email" id="support_email" name="support_email" placeholder="support@agency.com" disabled={isBranding} />
                    </div>

                    <div class="form-group">
                        <label for="brand_primary">Brand Primary Hex Color</label>
                        <div class="color-input-row">
                            <input type="color" id="brand_primary" name="brand_primary" value="#171717" disabled={isBranding} />
                            <input type="text" name="brand_primary_text" placeholder="#171717" disabled={isBranding} />
                        </div>
                    </div>

                    <div class="form-group">
                        <label for="logo_url">Logo URL</label>
                        <input type="url" id="logo_url" name="logo_url" placeholder="https://agency.com/logo.png" disabled={isBranding} />
                    </div>

                    {#if form?.error}
                        <div class="banner banner-error">{form.error}</div>
                    {/if}
                    {#if form?.success}
                        <div class="banner banner-success">Branding saved successfully.</div>
                    {/if}

                    <button type="submit" class="btn btn-primary" disabled={isBranding}>
                        {#if isBranding}Saving...{:else}Save Branding{/if}
                    </button>
                </form>
            </div>
        </div>

        <!-- Card 3: Security -->
        <div class="card">
            <h2>Security &amp; Access Control</h2>
            <div class="card-body">
                <div class="info-row">
                    <span class="info-label">Authorized Administrator</span>
                    <span class="info-value">{data.user?.email || 'N/A'}</span>
                </div>
                <div class="info-row">
                    <span class="info-label">Environment</span>
                    <span class="info-value">Production</span>
                </div>
                <div class="info-row">
                    <span class="info-label">Authentication</span>
                    <span class="info-value">Email + Password</span>
                </div>
                <div class="info-row">
                    <span class="info-label">2FA Status</span>
                    <span class="status-badge" style="background: rgba(22, 163, 74, 0.1); border: 1px solid rgba(22, 163, 74, 0.3); color: #16A34A; padding: 0.25rem 0.75rem; border-radius: 9999px; font-size: 0.8125rem; font-weight: 500;">
                        Not Enrolled
                    </span>
                </div>
            </div>
        </div>

        <!-- Card 4: Anti-Bloat -->
        <div class="card">
            <h2>Anti-Bloat Module Toggles</h2>
            <div class="card-body">
                <form
                    method="POST"
                    action="?/updateWhiteLabel"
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
                            <span class="toggle-title">Media Lightbox</span>
                            <span class="toggle-desc">Enable the media browsing and preview module.</span>
                        </div>
                        <input type="checkbox" name="enable_media_lightbox" class="toggle-checkbox" />
                    </label>

                    <label class="toggle-row">
                        <div class="toggle-text">
                            <span class="toggle-title">Soft Archive Engine</span>
                            <span class="toggle-desc">Enable soft delete and archive functionality.</span>
                        </div>
                        <input type="checkbox" name="enable_soft_archive" class="toggle-checkbox" />
                    </label>

                    {#if form?.error}
                        <div class="banner banner-error">{form.error}</div>
                    {/if}
                    {#if form?.success}
                        <div class="banner banner-success">Preferences saved successfully.</div>
                    {/if}

                    <button type="submit" class="btn btn-primary" disabled={isWhiteLabel}>
                        {#if isWhiteLabel}Saving...{:else}Save Preferences{/if}
                    </button>
                </form>
            </div>
        </div>
    </div>
</section>

<style>
    .settings-page {
        min-height: 100vh;
        background: #0A0A0A;
        color: rgba(255, 255, 255, 0.92);
        padding: 2rem 2rem 4rem 2rem;
    }

    .settings-header {
        max-width: 900px;
        margin: 0 auto 2rem auto;
    }

    h1 {
        font-family: Georgia, 'Times New Roman', serif;
        font-size: 2rem;
        font-weight: 700;
        letter-spacing: -0.025em;
        color: #FFFFFF;
        margin: 0 0 0.5rem 0;
    }

    .settings-header > p {
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 1rem;
        color: rgba(255, 255, 255, 0.6);
        line-height: 1.6;
        margin: 0 0 1.5rem 0;
    }

    .banner {
        padding: 0.75rem 1rem;
        border-radius: 8px;
        font-size: 0.875rem;
        font-family: 'Inter', -apple-system, sans-serif;
        margin-bottom: 1rem;
    }

    .banner-success {
        background: rgba(22, 163, 74, 0.15);
        border: 1px solid rgba(22, 163, 74, 0.4);
        color: #16A34A;
    }

    .banner-error {
        background: rgba(239, 68, 68, 0.15);
        border: 1px solid rgba(239, 68, 68, 0.4);
        color: #EF4444;
    }

    .cards-grid {
        display: grid;
        gap: 1.5rem;
        max-width: 900px;
        margin: 0 auto;
    }

    .card {
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.08);
        backdrop-filter: blur(12px);
        border-radius: 12px;
        padding: 1.5rem;
        box-shadow: 0 4px 6px rgba(0, 0, 0, 0.3), 0 1px 3px rgba(0, 0, 0, 0.2);
        transition: box-shadow 0.2s ease, transform 0.2s ease;
    }

    .card:hover {
        box-shadow: 0 8px 12px rgba(0, 0, 0, 0.4), 0 2px 4px rgba(0, 0, 0, 0.3);
        transform: translateY(-1px);
    }

    .card h2 {
        font-family: Georgia, 'Times New Roman', serif;
        font-size: 1.25rem;
        font-weight: 600;
        letter-spacing: -0.015em;
        color: #FFFFFF;
        margin: 0 0 1rem 0;
        padding-bottom: 0.75rem;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }

    .card-body {
        display: flex;
        flex-direction: column;
        gap: 1rem;
    }

    .billing-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
    }

    .billing-label {
        font-size: 0.875rem;
        color: rgba(255, 255, 255, 0.6);
        font-family: 'Inter', sans-serif;
    }

    .billing-value {
        font-size: 0.875rem;
        font-weight: 500;
        color: rgba(255, 255, 255, 0.92);
        font-family: 'Inter', sans-serif;
    }

    .form-group {
        display: flex;
        flex-direction: column;
        gap: 0.375rem;
    }

    label {
        font-size: 0.8125rem;
        font-weight: 500;
        color: rgba(255, 255, 255, 0.6);
        font-family: 'Inter', sans-serif;
    }

    input[type='text'],
    input[type='email'],
    input[type='url'] {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 8px;
        padding: 0.5rem 0.75rem;
        font-size: 0.875rem;
        font-family: 'Inter', sans-serif;
        color: rgba(255, 255, 255, 0.92);
        outline: none;
        transition: border-color 0.2s, box-shadow 0.2s;
    }

    input[type='text']::placeholder,
    input[type='email']::placeholder,
    input[type='url']::placeholder {
        color: rgba(255, 255, 255, 0.3);
    }

    input[type='text']:focus,
    input[type='email']:focus,
    input[type='url']:focus {
        border-color: #EA580C;
        box-shadow: 0 0 0 3px rgba(234, 88, 12, 0.15);
    }

    input[type='text']:disabled,
    input[type='email']:disabled,
    input[type='url']:disabled {
        background: rgba(255, 255, 255, 0.03);
        color: rgba(255, 255, 255, 0.35);
        cursor: not-allowed;
    }

    .color-input-row {
        display: flex;
        gap: 0.5rem;
        align-items: center;
    }

    input[type='color'] {
        width: 48px;
        height: 36px;
        padding: 0;
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 8px;
        cursor: pointer;
        background: rgba(255, 255, 255, 0.05);
    }

    input[type='color']:disabled {
        cursor: not-allowed;
        opacity: 0.5;
    }

    .color-input-row input[type='text'] {
        flex: 1;
    }

    .plan-select {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 8px;
        padding: 0.5rem 0.75rem;
        font-size: 0.875rem;
        font-family: 'Inter', sans-serif;
        color: rgba(255, 255, 255, 0.92);
        outline: none;
        width: 100%;
        box-sizing: border-box;
    }

    .plan-select:focus {
        border-color: #EA580C;
        box-shadow: 0 0 0 3px rgba(234, 88, 12, 0.15);
    }

    .plan-select option {
        background: #171717;
        color: #FFFFFF;
    }

    .info-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 0.5rem 0;
    }

    .info-label {
        font-size: 0.875rem;
        color: rgba(255, 255, 255, 0.6);
        font-family: 'Inter', sans-serif;
    }

    .info-value {
        font-size: 0.875rem;
        font-weight: 500;
        color: rgba(255, 255, 255, 0.92);
        font-family: 'Inter', sans-serif;
    }

    .toggle-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        cursor: pointer;
        padding: 0.5rem 0;
    }

    .toggle-text {
        display: flex;
        flex-direction: column;
        gap: 0.125rem;
    }

    .toggle-title {
        font-size: 0.875rem;
        font-weight: 500;
        color: rgba(255, 255, 255, 0.92);
        font-family: 'Inter', sans-serif;
    }

    .toggle-desc {
        font-size: 0.8125rem;
        color: rgba(255, 255, 255, 0.6);
        font-family: 'Inter', sans-serif;
        line-height: 1.4;
    }

    .toggle-checkbox {
        width: 1.25rem;
        height: 1.25rem;
        cursor: pointer;
        accent-color: #EA580C;
        flex-shrink: 0;
    }

    .toggle-checkbox:focus {
        outline: 2px solid #EA580C;
        outline-offset: 2px;
    }

    .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.5rem;
        padding: 0.625rem 1.25rem;
        border-radius: 8px;
        font-size: 0.875rem;
        font-weight: 500;
        font-family: 'Inter', sans-serif;
        cursor: pointer;
        border: none;
        transition: background-color 0.2s, transform 0.15s, box-shadow 0.2s;
    }

    .btn-primary {
        background: #EA580C;
        color: #FFFFFF;
        box-shadow: 0 1px 2px rgba(234, 88, 12, 0.3);
    }

    .btn-primary:hover:not(:disabled) {
        background: #C2410C;
        transform: translateY(-1px);
        box-shadow: 0 2px 4px rgba(234, 88, 12, 0.4);
    }

    .btn-primary:focus:not(:disabled) {
        outline: 2px solid #EA580C;
        outline-offset: 2px;
    }

    .btn-primary:active:not(:disabled) {
        transform: translateY(0);
        box-shadow: 0 1px 2px rgba(234, 88, 12, 0.3);
    }

    .btn-primary:disabled {
        background: rgba(234, 88, 12, 0.4);
        cursor: not-allowed;
        opacity: 0.7;
    }

    .btn-subscribe-cta {
        background: #EA580C;
        color: #FFFFFF;
        font-size: 1rem;
        font-weight: 600;
        padding: 0.875rem 2rem;
        box-shadow: 0 4px 12px rgba(234, 88, 12, 0.35);
        animation: pulse-cta 2s ease-in-out infinite;
    }

    .btn-subscribe-cta:hover:not(:disabled) {
        background: #C2410C;
        transform: translateY(-2px);
        box-shadow: 0 6px 16px rgba(234, 88, 12, 0.45);
    }

    .btn-subscribe-cta:focus:not(:disabled) {
        outline: 2px solid #EA580C;
        outline-offset: 2px;
    }

    .btn-subscribe-cta:active:not(:disabled) {
        transform: translateY(0);
    }

    @keyframes pulse-cta {
        0%, 100% { box-shadow: 0 4px 12px rgba(234, 88, 12, 0.35); }
        50% { box-shadow: 0 4px 20px rgba(234, 88, 12, 0.55); }
    }

    .customer-portal-disabled {
        margin-top: 0.5rem;
    }

    .status-badge {
        border-radius: 9999px;
        font-size: 0.8125rem;
        font-weight: 500;
        padding: 0.25rem 0.75rem;
    }

    @media (min-width: 768px) {
        .settings-page {
            padding: 3rem 2rem 5rem 2rem;
        }

        h1 {
            font-size: 2.5rem;
        }

        .cards-grid {
            grid-template-columns: repeat(2, 1fr);
            gap: 1.5rem;
        }

        .card {
            padding: 2rem;
        }

        .card:first-child {
            grid-column: span 2;
        }
    }

    @media (max-width: 767px) {
        .settings-page {
            padding: 1rem 1rem 3rem 1rem;
        }

        h1 {
            font-size: 1.5rem;
        }

        .card h2 {
            font-size: 1.125rem;
        }

        .card {
            padding: 1.25rem;
        }

        .billing-row {
            flex-direction: column;
            align-items: flex-start;
            gap: 0.25rem;
        }

        .info-row {
            flex-direction: column;
            align-items: flex-start;
            gap: 0.25rem;
        }

        .color-input-row {
            flex-direction: row;
        }
    }
</style>
