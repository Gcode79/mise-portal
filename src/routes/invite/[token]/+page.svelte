<script>
    import { inkForBrand } from '$lib/contrast.js';
    import FormShell from '$lib/components/FormShell.svelte';
    import StatePanel from '$lib/components/StatePanel.svelte';
    let { data, form } = $props();
    // White-label: client-facing title carries the studio name, never Mise.
    const brandSuffix = $derived(data.whiteLabel && data.studioName ? data.studioName : 'Mise Portal');
    // C1: readable text color on the brand accent (same helper the
    // portal header uses) — only consulted by the mirror rules.
    const brandInk = $derived(data.brandColor ? inkForBrand(data.brandColor) : null);
</script>

<svelte:head>
    <title>{data.valid ? `${data.projectName} — ${brandSuffix}` : `This link isn't valid — ${brandSuffix}`}</title>
</svelte:head>

<section class="invite-page mirror-on" style={data.brandColor ? `--brand: ${data.brandColor}; --brand-ink: ${brandInk}` : undefined}>
    <div class="invite-card">
        {#if !data.valid}
            <p class="eyebrow">Invite</p>
            <!-- Premium V2 B3: StatePanel — the invalid state now carries
                 its recovery actions (a fresh-link request path via
                 support), not copy alone. -->
            <StatePanel
                kind="expired"
                title="This link isn't valid"
                class="invite-state"
                actions={[
                    { label: 'Back to home', href: '/', primary: true },
                    { label: 'Contact support', href: 'mailto:support@miseportal.com' }
                ]}
            >
                <p>
                    It may have expired, been revoked, or already reached its join limit. Ask the
                    studio for a fresh invite link — or contact support and we'll help you reach
                    the studio.
                </p>
            </StatePanel>
        {:else}
            <p class="eyebrow">You're invited</p>
            <h1>{data.projectName}</h1>
            <p class="lede">
                You've been invited to collaborate on this project. Sign in to join — you'll get
                access to the vault, bookings, and invoices for this project only.
            </p>

            {#if form?.error}
                <div class="banner banner-error">{form.error}</div>
            {/if}

            {#if data.signedIn}
                <FormShell action="?/accept" surface="invite-accept" submitLabel="Join project" pendingLabel="Joining…" submitClass="btn btn-primary btn-large" />
            {:else}
                <a href={data.loginHref} class="btn btn-primary btn-large">Sign in to join</a>
                <p class="fine-print">New here? You'll create an account as part of signing in.</p>
            {/if}
        {/if}
    </div>
</section>

<style>
    .invite-page {
        min-height: 100vh;
        background: var(--bg);
        color: var(--ink);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 2rem 1.25rem;
    }

    .invite-card {
        max-width: 480px;
        width: 100%;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: var(--radius-card);
        box-shadow: var(--highlight-inset);
        padding: 2.5rem 2rem;
        text-align: center;
    }

    .eyebrow {
        font-size: var(--text-2xs);
        font-weight: 600;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: var(--accent);
        margin: 0 0 0.75rem;
        font-family: 'Montserrat', sans-serif;
    }

    h1 {
        font-family: 'Montserrat', sans-serif;
        font-size: var(--text-2xl);
        font-weight: 700;
        letter-spacing: -0.02em;
        color: var(--ink);
        margin: 0 0 0.75rem;
    }

    .lede {
        font-size: var(--text-base);
        color: var(--ink-3);
        line-height: 1.6;
        margin: 0 0 1.5rem;
        font-family: 'Montserrat', sans-serif;
    }

    .fine-print {
        font-size: var(--text-sm);
        color: var(--ink-4);
        margin: 1rem 0 0;
        font-family: 'Montserrat', sans-serif;
    }

    .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0.625rem 1.25rem;
        border-radius: var(--radius-control);
        font-size: var(--text-md);
        font-weight: 500;
        font-family: 'Montserrat', sans-serif;
        cursor: pointer;
        border: none;
        text-decoration: none;
        background: var(--accent);
        color: #06121f;
        transition: transform var(--dur-press) var(--ease-out), filter var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out);
    }

    .btn:hover {
        filter: brightness(1.08);
    }

    .btn:active {
        transform: scale(0.97);
    }

    .btn:focus-visible {
        outline: none;
        box-shadow: var(--focus-ring);
    }

    .btn-large {
        font-size: var(--text-lg);
        font-weight: 600;
        padding: 0.875rem 2rem;
        width: 100%;
        box-sizing: border-box;
    }

    .banner {
        padding: 0.75rem 1rem;
        border-radius: var(--radius-control);
        font-size: var(--text-md);
        font-family: 'Montserrat', sans-serif;
        margin-bottom: 1rem;
        text-align: left;
    }

    .banner-error {
        background: var(--err-quiet);
        border: 1px solid var(--err-line);
        color: var(--err);
    }

    /* StatePanel renders inside the invite card on the invalid state:
       the card is the surface, so the panel's own chrome flattens and
       its type matches the card's scale. */
    .invite-card :global(.invite-state) {
        border: 0;
        background: transparent;
        padding: 0;
        text-align: center;
    }
    .invite-card :global(.invite-state .sp-title) {
        font-size: var(--text-2xl);
        font-weight: 700;
        letter-spacing: -0.02em;
    }
    .invite-card :global(.invite-state .sp-body) {
        font-size: var(--text-base);
    }
    .invite-card :global(.invite-state .sp-actions) {
        justify-content: center;
    }

    /* C1: the landing speaks the client portal's language —
       Inter headings (the legacy serif is the seam), and the project's
       brand color carries the eyebrow + primary action, exactly as the
       portal behind this page does. Flag-off: rules never apply. */
    .invite-page.mirror-on h1 {
        font-family: 'Montserrat', -apple-system, sans-serif;
        letter-spacing: -0.03em;
    }
    .invite-page.mirror-on .eyebrow {
        color: var(--brand, var(--accent));
    }
    .invite-page.mirror-on .btn {
        background: var(--brand, var(--accent));
        color: var(--brand-ink, #06121f);
    }
</style>
