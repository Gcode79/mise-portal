<script>
    // White-label custom domain panel (settings). Talks to
    // /api/whitelabel/domains. Shown only on the White-Label plan.
    // Mobile-first: single column, full-width buttons, 44px+ targets.
    import { onMount } from 'svelte';

    let /** @type {any[]} */ domains = $state([]);
    let loading = $state(true);
    let loadError = $state('');
    let newDomain = $state('');
    let adding = $state(false);
    let formError = $state('');
    /** @type {Record<string, boolean>} */
    let busy = $state({});
    /** @type {Record<string, string>} */
    let note = $state({});

    async function load() {
        loading = true;
        loadError = '';
        try {
            const res = await fetch('/api/whitelabel/domains');
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body?.error || 'Could not load domains.');
            domains = body.domains || [];
        } catch (err) {
            loadError = err instanceof Error ? err.message : 'Could not load domains.';
        } finally {
            loading = false;
        }
    }

    /** @param {string} id @param {string} action @param {string} label */
    async function act(id, action, label) {
        busy = { ...busy, [id + action]: true };
        note = { ...note, [id]: '' };
        try {
            const res = await fetch('/api/whitelabel/domains', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action, id })
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body?.error || `${label} failed.`);
            if (action === 'verify') {
                note = {
                    ...note,
                    [id]: body.ok
                        ? 'Domain verified — your client portal now serves from it.'
                        : `Not verified yet. TXT: ${body.checks?.txt ? 'found' : 'missing'} · CNAME: ${body.checks?.cname ? 'found' : 'missing'}. DNS can take a few minutes — try again shortly.`
                };
            } else if (action === 'check-email') {
                note = {
                    ...note,
                    [id]: body.ok
                        ? 'Email DNS verified — client emails now send from this domain.'
                        : `Email DNS status: ${body.status || 'pending'}. Add the records below, then check again.`
                };
            }
            await load();
        } catch (err) {
            note = { ...note, [id]: err instanceof Error ? err.message : `${label} failed.` };
        } finally {
            busy = { ...busy, [id + action]: false };
        }
    }

    async function addDomain() {
        adding = true;
        formError = '';
        try {
            const res = await fetch('/api/whitelabel/domains', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'add', domain: newDomain })
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body?.error || 'Could not add the domain.');
            newDomain = '';
            await load();
        } catch (err) {
            formError = err instanceof Error ? err.message : 'Could not add the domain.';
        } finally {
            adding = false;
        }
    }

    /** @param {string} text */
    async function copy(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            // clipboard unavailable — the values are selectable text anyway
        }
    }
    onMount(() => {
        load();
    });
</script>

<div class="domain-panel">
    {#if loading}
        <p class="muted">Loading domains…</p>
    {:else if loadError}
        <p class="error">{loadError}</p>
        <button class="btn btn-secondary" onclick={load}>Retry</button>
    {:else}
        {#if domains.length === 0}
            <p class="muted">
                Point a subdomain like <strong>portal.yourstudio.com</strong> at Mise and your
                client portal serves from your own domain. Client emails send from it too,
                once email DNS is verified.
            </p>
        {/if}

        {#each domains as d (d.id)}
            <article class="domain-card" aria-label={d.domain}>
                <div class="domain-head">
                    <strong class="domain-name">{d.domain}</strong>
                    {#if d.status === 'active'}
                        <span class="badge badge-ok">Active</span>
                    {:else}
                        <span class="badge badge-pending">DNS pending</span>
                    {/if}
                    {#if d.email_dns_verified}
                        <span class="badge badge-ok">Email verified</span>
                    {/if}
                </div>

                {#if d.status !== 'active' && d.dns_records?.length}
                    <p class="step-label">1 · Add these DNS records at your registrar:</p>
                    <div class="records">
                        {#each d.dns_records as r (r.type + r.host)}
                            <div class="record">
                                <div class="record-meta">
                                    <span class="record-type">{r.type}</span>
                                    <span class="record-host">{r.host}</span>
                                </div>
                                <code class="record-value">{r.value}</code>
                                <button
                                    class="btn btn-ghost btn-sm"
                                    onclick={() => copy(`${r.host} ${r.type} ${r.value}`)}
                                >Copy</button>
                            </div>
                        {/each}
                    </div>
                    <p class="step-label">2 · Then verify:</p>
                    <button
                        class="btn btn-primary btn-block"
                        disabled={busy[d.id + 'verify']}
                        onclick={() => act(d.id, 'verify', 'Verify')}
                    >
                        {#if busy[d.id + 'verify']}Checking DNS…{:else}Verify DNS{/if}
                    </button>
                {/if}

                {#if d.status === 'active' && !d.email_dns_verified}
                    <p class="step-label">
                        Portal is live on this domain. Add email DNS so client emails
                        send from it instead of the shared Mise mailbox:
                    </p>
                    <button
                        class="btn btn-secondary btn-block"
                        disabled={busy[d.id + 'check-email']}
                        onclick={() => act(d.id, 'check-email', 'Check')}
                    >
                        {#if busy[d.id + 'check-email']}Checking…{:else}Check email DNS status{/if}
                    </button>
                    <p class="hint">SPF, DKIM and DMARC records are provided by the email service during setup.</p>
                {/if}

                {#if note[d.id]}
                    <p class="note" class:note-error={/missing|failed|error/i.test(note[d.id])}>{note[d.id]}</p>
                {/if}

                <button
                    class="btn btn-ghost btn-danger"
                    disabled={busy[d.id + 'remove']}
                    onclick={() => {
                        if (confirm(`Remove ${d.domain}? Your portal and emails stop using it immediately.`)) {
                            act(d.id, 'remove', 'Remove');
                        }
                    }}
                >
                    {#if busy[d.id + 'remove']}Removing…{:else}Remove domain{/if}
                </button>
            </article>
        {/each}

        <form
            class="add-form"
            onsubmit={(e) => {
                e.preventDefault();
                addDomain();
            }}
        >
            <label class="add-label" for="new-domain">Add a custom domain</label>
            <input
                id="new-domain"
                class="input"
                type="text"
                inputmode="url"
                autocomplete="off"
                placeholder="portal.yourstudio.com"
                bind:value={newDomain}
                disabled={adding}
            />
            {#if formError}<p class="error">{formError}</p>{/if}
            <button class="btn btn-primary btn-block" type="submit" disabled={adding || !newDomain.trim()}>
                {#if adding}Adding…{:else}Add domain{/if}
            </button>
        </form>
        <p class="hint">
            TLS is terminated by Cloudflare on Mise's side once your CNAME points at the
            target above — no certificate to install. Allow up to 24 hours for first-time
            certificate issuance.
        </p>
    {/if}
</div>

<style>
    .domain-panel { display: grid; gap: 1rem; }
    .muted { color: var(--text-muted, #9aa0a6); font-size: var(--text-base); line-height: 1.5; }
    .error { color: var(--danger, #f87171); font-size: var(--text-base); }
    .domain-card {
        border: 1px solid var(--border, #2a2d34);
        border-radius: 12px;
        padding: 1rem;
        display: grid;
        gap: 0.75rem;
    }
    .domain-head { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
    .domain-name { font-size: var(--text-2lg); overflow-wrap: anywhere; }
    .badge {
        font-size: var(--text-xs);
        font-weight: 600;
        padding: 0.25rem 0.6rem;
        border-radius: 999px;
        line-height: 1.4;
    }
    .badge-ok { background: rgba(74, 222, 128, 0.15); color: var(--ok); }
    .badge-pending { background: rgba(251, 191, 36, 0.15); color: #fbbf24; }
    .step-label { font-size: var(--text-base); font-weight: 600; margin: 0; }
    .records { display: grid; gap: 0.5rem; }
    .record {
        background: var(--bg-elevated, #15171c);
        border: 1px solid var(--border, #2a2d34);
        border-radius: 8px;
        padding: 0.75rem;
        display: grid;
        gap: 0.5rem;
    }
    .record-meta { display: flex; gap: 0.5rem; align-items: baseline; flex-wrap: wrap; }
    .record-type {
        font-size: var(--text-xs);
        font-weight: 700;
        background: var(--accent-dim, #2a2d3a);
        padding: 0.15rem 0.5rem;
        border-radius: 6px;
    }
    .record-host { font-size: var(--text-md); color: var(--text-muted, #9aa0a6); overflow-wrap: anywhere; }
    .record-value {
        font-size: var(--text-sm);
        overflow-wrap: anywhere;
        word-break: break-all;
        user-select: all;
    }
    .add-form { display: grid; gap: 0.5rem; }
    .add-label { font-weight: 600; font-size: var(--text-base); }
    .input {
        width: 100%;
        min-height: 44px;
        padding: 0.65rem 0.85rem;
        border-radius: 8px;
        border: 1px solid var(--border, #2a2d34);
        background: var(--bg-elevated, #15171c);
        color: inherit;
        font-size: var(--text-lg);
    }
    .btn {
        min-height: 44px;
        border-radius: 8px;
        font-weight: 600;
        font-size: var(--text-base);
        cursor: pointer;
        border: 1px solid transparent;
        padding: 0.65rem 1rem;
    }
    .btn-block { width: 100%; }
    .btn-primary { background: var(--accent, #C8A66A); color: #111111; }
    .btn-secondary { background: transparent; border-color: var(--border, #2a2d34); color: inherit; }
    .btn-ghost { background: transparent; color: var(--text-muted, #9aa0a6); min-height: 36px; padding: 0.4rem 0.75rem; }
    .btn-sm { font-size: var(--text-md); justify-self: start; }
    .btn-danger { color: var(--danger, #f87171); justify-self: start; }
    .btn:disabled { opacity: 0.55; cursor: wait; }
    .note { font-size: var(--text-base); line-height: 1.5; margin: 0; }
    .note-error { color: var(--danger, #f87171); }
    .hint { font-size: var(--text-md); color: var(--text-muted, #9aa0a6); line-height: 1.5; margin: 0; }
</style>
