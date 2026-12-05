<!-- Branded error page: replaces SvelteKit's raw default for 403/404/etc. -->
<script>
    import { page } from '$app/state';

    const status = $derived(page.status ?? 500);
    // Audit m-3: a signed-out visitor's primary action is Mise home —
    // 'Back to Dashboard' would land them on the sign-in wall, not back
    // anywhere. Signed-in users keep Dashboard as primary.
    // Register 24 ticket (2026-10-28): the signed-out arm drops the
    // Dashboard GHOST too — logged out, any dashboard door is a false
    // door; Mise home is the only action.
    const signedIn = $derived(page.data?.signedIn === true);
    const headline = $derived(
        status === 404 ? 'This page is out of place.'
        : status === 403 ? 'You don\u2019t have access here.'
        : 'Something went off the rails.'
    );
    const detail = $derived(
        status === 404
            ? 'The link you followed doesn\u2019t exist or was moved. Everything else is still right where you left it.'
            : status === 403
              ? 'This area is restricted. If you believe this is a mistake, contact support@miseportal.com.'
              : (page.error?.message || 'An unexpected error occurred. Try again, or head back to safety.')
    );
</script>

<svelte:head>
    <title>{status} — Mise Portal</title>
</svelte:head>

<div class="error-wrap">
    <div class="error-card">
        <div class="error-code">{status}</div>
        <h1>{headline}</h1>
        <p>{detail}</p>
        {#if page.error?.errorId}
            <p class="error-ref">Reference: {page.error.errorId}</p>
        {/if}
        <div class="error-actions">
            {#if signedIn}
                <a href="/dashboard" class="btn-primary">Back to Dashboard</a>
                <a href="/" class="btn-ghost">Mise home</a>
            {:else}
                <a href="/" class="btn-primary">Mise home</a>
            {/if}
        </div>
    </div>
    <div class="error-foot">Mise Portal · Everything in its place.</div>
</div>

<style>
    .error-wrap {
        min-height: 100vh;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2rem;
        background: var(--bg);
        color: var(--ink);
        padding: 2rem;
        font-family: Montserrat, system-ui, sans-serif;
    }
    .error-card {
        text-align: center;
        max-width: 26rem;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 3rem 2.5rem;
    }
    .error-code {
        font-size: 4rem;
        font-weight: 800;
        letter-spacing: -0.03em;
        background: var(--accent);
        -webkit-background-clip: text;
        background-clip: text;
        color: transparent;
    }
    h1 { font-size: var(--text-xl); margin: 0.75rem 0 0.5rem; letter-spacing: -0.01em; }
    p { color: var(--ink-3); font-size: var(--text-base); line-height: 1.6; margin: 0 0 1.75rem; }
    .error-actions { display: flex; gap: 0.75rem; justify-content: center; flex-wrap: wrap; }
    .btn-primary {
        background: var(--accent);
        color: #06121f;
        padding: 0.75rem 1.5rem;
        border-radius: 8px;
        font-weight: 600;
        text-decoration: none;
        font-size: var(--text-base);
    }
    .btn-ghost {
        border: 1px solid var(--border-2);
        color: var(--ink-2);
        padding: 0.75rem 1.5rem;
        border-radius: 8px;
        text-decoration: none;
        font-size: var(--text-base);
    }
    .error-foot { color: var(--ink-4); font-size: var(--text-sm); }
</style>
