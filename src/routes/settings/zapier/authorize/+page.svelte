<!-- Zapier OAuth consent screen. Reached only via /api/zapier/authorize,
     which forwards here after checking the client_id allowlist. -->
<script>
    import { enhance } from '$app/forms';

    let { data, form } = $props();

    /** @param {string} scope */
    const copy = (scope) => ({
        read: 'Read your projects, invoices, and vault activity.',
        write: 'Create projects and invoices on your behalf.'
    })[scope] ?? scope;
</script>

<svelte:head>
    <title>Connect Zapier — Mise Portal</title>
</svelte:head>

<main class="consent">
    <h1>Connect {data.clientName}</h1>
    <p class="lede">
        <strong>{data.clientName}</strong> wants access to your Mise workspace
        ({data.studioEmail}).
    </p>

    <h2>This will allow it to:</h2>
    <ul class="scopes">
        {#each data.scopes as scope (scope)}
            <li><span class="scope-name">{scope}</span> — {copy(scope)}</li>
        {/each}
    </ul>

    <p class="warn">
        Zapier will hold a token that lets it read this data and run the actions
        you approve. You can revoke it at any time from Settings, which
        immediately stops every Zap using this connection.
    </p>

    {#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}

    <form method="POST" action="?/approve" use:enhance>
        <input type="hidden" name="client_id" value={data.clientId} />
        <input type="hidden" name="redirect_uri" value={data.redirectUri} />
        <input type="hidden" name="state" value={data.state} />
        {#each data.scopes as scope (scope)}
            <input type="hidden" name="scopes" value={scope} />
        {/each}
        <button type="submit" class="btn-primary">Allow access</button>
    </form>
    <form method="POST" action="?/decline">
        <button type="submit" class="btn-ghost">Cancel</button>
    </form>
</main>

<style>
    .consent {
        max-width: 34rem;
        margin: 3rem auto;
        padding: 2rem;
        border: 1px solid var(--border);
        border-radius: var(--radius-card, 12px);
        background: var(--surface-2);
    }
    h1 { margin: 0 0 0.5rem; font-size: var(--text-2xl); }
    h2 { margin: 1.5rem 0 0.5rem; font-size: var(--text-lg); }
    .lede { color: var(--muted); margin: 0 0 0.5rem; }
    .scopes { margin: 0 0 1rem; padding-left: 1.25rem; display: flex; flex-direction: column; gap: 0.5rem; }
    .scope-name {
        font-family: ui-monospace, monospace;
        font-size: var(--text-sm);
        background: var(--surface-3);
        border-radius: 4px;
        padding: 0.1rem 0.35rem;
    }
    .warn {
        font-size: var(--text-md);
        color: var(--muted);
        border-left: 3px solid var(--accent);
        padding-left: 0.75rem;
        margin: 0 0 1.5rem;
    }
    form { display: inline-block; margin-right: 0.5rem; }
</style>