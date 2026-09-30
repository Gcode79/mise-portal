<!-- Branded error page: replaces SvelteKit's raw default for 403/404/etc. -->
<script>
    import { page } from '$app/state';

    const status = $derived(page.status ?? 500);
    const headline = $derived(
        status === 404 ? 'This page is out of place.'
        : status === 403 ? 'You don\u2019t have access here.'
        : 'Something went off the rails.'
    );
    const detail = $derived(
        status === 404
            ? 'The link you followed doesn\u2019t exist or was moved. Everything else is still right where you left it.'
            : status === 403
              ? 'This area is restricted. If you believe you should have access, ask your studio owner.'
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
        <div class="error-actions">
            <a href="/dashboard" class="btn-primary">Back to Dashboard</a>
            <a href="/" class="btn-ghost">Mise home</a>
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
        background: #0a0a0a;
        color: #fafafa;
        padding: 2rem;
        font-family: Inter, system-ui, sans-serif;
    }
    .error-card {
        text-align: center;
        max-width: 26rem;
        background: rgba(255,255,255,0.03);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 12px;
        padding: 3rem 2.5rem;
    }
    .error-code {
        font-size: 4rem;
        font-weight: 800;
        letter-spacing: -0.03em;
        background: linear-gradient(135deg, #7DD3FC, #6366F1);
        -webkit-background-clip: text;
        background-clip: text;
        color: transparent;
    }
    h1 { font-size: 1.25rem; margin: 0.75rem 0 0.5rem; letter-spacing: -0.01em; }
    p { color: rgba(255,255,255,0.65); font-size: 0.9375rem; line-height: 1.6; margin: 0 0 1.75rem; }
    .error-actions { display: flex; gap: 0.75rem; justify-content: center; flex-wrap: wrap; }
    .btn-primary {
        background: linear-gradient(135deg, #7DD3FC, #6366F1);
        color: #06121f;
        padding: 0.75rem 1.5rem;
        border-radius: 8px;
        font-weight: 600;
        text-decoration: none;
        font-size: 0.9375rem;
    }
    .btn-ghost {
        border: 1px solid rgba(255,255,255,0.15);
        color: rgba(255,255,255,0.85);
        padding: 0.75rem 1.5rem;
        border-radius: 8px;
        text-decoration: none;
        font-size: 0.9375rem;
    }
    .error-foot { color: rgba(255,255,255,0.35); font-size: 0.8125rem; }
</style>
