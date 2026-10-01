<script>
    import { enhance } from '$app/forms';
    import { onMount } from 'svelte';
    import { inkForBrand } from '$lib/contrast.js';
    import NavBar from '$lib/components/NavBar.svelte';

    let { data, form } = $props();
    let { project, files, milestones, invoices, activities, user, role } = $derived(data);
    let trashedFiles = $derived(data.trashedFiles ?? []);
    let connectOnboarded = $derived(data.connectOnboarded === true);
    // Friendly invoice status labels — "sent" is studio jargon; the people
    // reading these pills need to know what happens next.
    const invoiceStatusLabel = (s) => s === 'sent' ? 'Awaiting payment' : s === 'overdue' ? 'Overdue' : s === 'paid' ? 'Paid' : s === 'void' ? 'Voided' : s === 'refunded' ? 'Refunded' : s === 'disputed' ? 'Disputed' : s;
    const invoiceStatusPill = (s) => s === 'paid' ? 'pill-success' : s === 'overdue' ? 'pill-error' : s === 'sent' ? 'pill-info' : 'pill-neutral';
    // Contrast-safe text for brand-colored buttons — the studio can pick any
    // brand color, and hardcoded white text breaks on light brands.
    let brandInk = $derived(inkForBrand(project?.brand_color));
    let liveInvoiceMilestoneIds = $derived(data.liveInvoiceMilestoneIds ?? []);
    // Deep links (#files, #invites, #roadmap) must land on their section:
    // SvelteKit hydrates after the browser's native fragment scroll, so on
    // first load the page would otherwise sit at the top.
    onMount(() => {
        const hash = window.location.hash;
        if (hash.length > 1) {
            requestAnimationFrame(() => {
                document.getElementById(hash.slice(1))?.scrollIntoView();
            });
        }
    });
    let studioName = $derived(data.studioName || 'Mise Portal');
    /** @type {Array<{id: string, expires_at: string, revoked_at: string | null, max_uses: number, uses: number, created_at: string}>} */
    let invites = $derived(data.invites ?? []);
    /** @type {Array<{user_id: string, email: string | null, joined_at: string}>} */
    let members = $derived(data.members ?? []);
    // Agency-side viewer (admin or the owning agency). The server load already
    // 403s anyone else, so a non-client role here implies management rights.
    let canManage = $derived(role === 'admin' || role === 'agency');

    // Invite-link studio UI state.
    let newInviteUrl = $state('');
    let inviteBusy = $state(false);
    let inviteError = $state('');

    async function createInviteLink() {
        inviteBusy = true;
        inviteError = '';
        newInviteUrl = '';
        try {
            const res = await fetch(`/api/projects/${project.id}/invites`, { method: 'POST' });
            const body = await res.json();
            if (!res.ok) throw new Error(body?.message || 'Could not create invite.');
            newInviteUrl = body.url;
            invites = [
                {
                    id: body.invite.id,
                    expires_at: body.invite.expires_at,
                    revoked_at: null,
                    max_uses: body.invite.max_uses,
                    uses: body.invite.uses,
                    created_at: new Date().toISOString()
                },
                ...invites
            ];
        } catch (e) {
            inviteError = e instanceof Error ? e.message : 'Could not create invite.';
        } finally {
            inviteBusy = false;
        }
    }

    async function copyInviteLink() {
        try {
            await navigator.clipboard.writeText(newInviteUrl);
            showToast('Invite link copied.');
        } catch {
            showToast('Copy failed — select the link manually.', 'error');
        }
    }

    async function revokeInvite(inviteId) {
        if (!confirm('Revoke this invite link? It will stop working immediately.')) return;
        const res = await fetch(`/api/projects/${project.id}/invites/${inviteId}`, { method: 'DELETE' });
        if (res.ok) {
            invites = invites.map((i) => (i.id === inviteId ? { ...i, revoked_at: new Date().toISOString() } : i));
            showToast('Invite revoked.');
        } else {
            showToast('Could not revoke invite.', 'error');
        }
    }

    async function removeMember(userId, email) {
        if (!confirm(`Remove ${email || 'this member'} from the project?`)) return;
        const res = await fetch(`/api/projects/${project.id}/members/${userId}`, { method: 'DELETE' });
        if (res.ok) {
            members = members.filter((m) => m.user_id !== userId);
            showToast('Member removed.');
        } else {
            showToast('Could not remove member.', 'error');
        }
    }

    function inviteStatus(inv) {
        if (inv.revoked_at) return 'revoked';
        if (new Date(inv.expires_at) <= new Date()) return 'expired';
        if (inv.uses >= inv.max_uses) return 'used up';
        return 'active';
    }

    let selectedMedia = $state(null);
    let mediaType = $state(null);

    function openMedia(fileUrl, fileName) {
        if (!fileUrl) return;
        if (!data.mediaLightbox) {
            window.open(fileUrl, '_blank', 'noopener');
            return;
        }
        selectedMedia = fileUrl;
        const ext = fileName.split('.').pop().toLowerCase();
        if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) mediaType = 'image';
        else if (ext === 'pdf') mediaType = 'pdf';
        else if (['mp4', 'webm'].includes(ext)) mediaType = 'video';
        else mediaType = 'unsupported';
    }

    function closeMedia() {
        selectedMedia = null;
        mediaType = null;
    }

    let isUploading = $state(false);
    let fileInput;

    let isDragging = $state(false);
    let toasts = $state([]);
    // Milestone ids with an invoice issue currently in flight — drives the
    // "Issuing…" label and disables the button so double-clicks can't fire
    // duplicate invoices.
    let invoicing = $state(new Set());
    // Zero-release confirm: the server refuses to issue a milestone invoice
    // that releases no files until the studio confirms. { milestoneId,
    // warning, amount } — rendered as a dialog, re-submitted with
    // confirmed=true.
    let confirmInvoice = $state(null);

    // Client portal slide-over: the owner previews the portal in a
    // right-docked panel (iframe, same-origin so the session carries over)
    // instead of a new tab.
    let showPortalPanel = $state(false);
    let portalCloseBtn = $state(null);

    function openPortalPanel() {
        showPortalPanel = true;
    }

    function closePortalPanel() {
        showPortalPanel = false;
    }

    $effect(() => {
        if (!showPortalPanel) return;
        document.documentElement.style.overflow = 'hidden';
        portalCloseBtn?.focus();
        const onKey = (e) => {
            if (e.key === 'Escape') closePortalPanel();
        };
        window.addEventListener('keydown', onKey);
        return () => {
            document.documentElement.style.overflow = '';
            window.removeEventListener('keydown', onKey);
        };
    });

    function showToast(message, type = 'success') {
        const id = Math.random().toString(36).substr(2, 9);
        toasts.push({ id, message, type });
        setTimeout(() => {
            toasts = toasts.filter(t => t.id !== id);
        }, 3000);
    }

    const formatDate = (dateString) => {
        return new Date(dateString).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };

</script>

<svelte:head>
    <title>{project?.project_name ?? 'Project'} — Mise Portal</title>
</svelte:head>

<div class="app-layout">
    <NavBar
        brandName={studioName}
        backHref="/dashboard"
        backLabel="Back to Projects"
        userEmail={data.user?.email ?? ''}
        avatarUrl={data.avatarUrl ?? ''}
        isClient={role === 'client'}
    />

    <main class="main-content fade-in-up" style="--brand-color: {project.brand_color || '#171717'}; --brand-ink: {brandInk};">
        <header class="workspace-header">
            <div class="title-row">
                {#if project.logo_url}
                    <img src={project.logo_url} alt="Client Logo" class="client-logo" />
                {/if}
                <div class="workspace-header-flex">
                    <div class="title-group" style="display: flex; align-items: center; gap: 1rem;">
                        <h1>{project.project_name}</h1>
                        <div class="status-badge {project.status}">
                            <span class="pulse-dot"></span>
                            {project.status.toUpperCase()}
                        </div>
                    </div>

                    {#if canManage}
                        <div class="admin-controls" style="display: flex; gap: 1rem; align-items: center;">
                            <button type="button" onclick={openPortalPanel} class="admin-link" title="Preview the client portal in a slide-over panel (owner view — clients see the payment-focused version)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg> Open client portal</button>
                            <a href="/dashboard/{project.id}/settings" class="admin-link"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> Edit Project</a>
                            <form method="POST" action="?/archiveProject" use:enhance onsubmit={(e) => { if (!confirm('Archive this project? It will be hidden from the dashboard but client data will safely be preserved.')) e.preventDefault(); }}>
                                <button type="submit" class="danger-btn" style="background: var(--surface-2); color: var(--ink-3); border: 1px solid var(--border); padding: 0.4rem 0.8rem; border-radius: 8px; font-size: 0.8125rem; cursor: pointer;">Archive Project</button>
                            </form>
                        </div>
                    {/if}
                </div>
            </div>
            <p class="meta-info">Environment provisioned on {formatDate(project.created_at)}</p>
        </header>

        {#if canManage}
            <div class="metric-card invite-card" id="invites">
                <div class="card-header-flex">
                    <h3 class="metric-title">Client invites</h3>
                    <button class="invite-btn" onclick={createInviteLink} disabled={inviteBusy}>
                        {inviteBusy ? 'Creating…' : 'New invite link'}
                    </button>
                </div>
                <p class="invite-lede">
                    Share a link — no email needed. The client signs in and joins this project.
                    Links expire after 14 days and allow up to 5 joins.
                </p>

                {#if inviteError}
                    <p class="invite-error">{inviteError}</p>
                {/if}

                {#if newInviteUrl}
                    <div class="invite-new">
                        <input type="text" readonly value={newInviteUrl} class="invite-url" onclick={(e) => e.currentTarget.select()} />
                        <button class="invite-btn" onclick={copyInviteLink}>Copy</button>
                    </div>
                    <p class="invite-note">Copy it now — the full link is never shown again.</p>
                {/if}

                {#if invites.filter((i) => !i.revoked_at).length > 0}
                    <ul class="invite-list">
                        {#each invites.filter((i) => !i.revoked_at) as inv (inv.id)}
                            <li class="invite-row">
                                <span class="invite-meta">
                                    {inv.uses}/{inv.max_uses} joins · expires {formatDate(inv.expires_at)} ·
                                    <span class="invite-status {inviteStatus(inv)}">{inviteStatus(inv)}</span>
                                </span>
                                {#if inviteStatus(inv) === 'active'}
                                    <button class="link-btn danger" onclick={() => revokeInvite(inv.id)}>Revoke</button>
                                {/if}
                            </li>
                        {/each}
                    </ul>
                {/if}

                {#if members.length > 0}
                    <h4 class="members-title">Members ({members.length})</h4>
                    <ul class="invite-list">
                        {#each members as m (m.user_id)}
                            <li class="invite-row">
                                <span class="invite-meta">{m.email || m.user_id} · joined {formatDate(m.joined_at)}</span>
                                <button class="link-btn danger" onclick={() => removeMember(m.user_id, m.email)}>Remove</button>
                            </li>
                        {/each}
                    </ul>
                {/if}
            </div>
        {/if}

        <div class="metrics-grid">
            <div class="metric-card" id="roadmap">
    <div class="card-header-flex">
        <h3 class="metric-title">Project Roadmap</h3>
    </div>
    <div class="metric-body">
        {#snippet addMilestoneForm()}
            <form method="POST" action="?/addMilestone" class="add-milestone-form" use:enhance={() => { return async ({ update }) => { await update({ reset: true }); }; }}>
                <input type="text" name="title" placeholder="Add milestone..." required class="admin-input" />
                <input type="date" name="due_date" class="admin-input date-input" />
                <input type="number" name="amount" min="1" step="0.01" placeholder="$ amount (optional)" class="admin-input amount-input" title="Agreed price — invoicing this milestone releases its files on payment" />
                <button type="submit" class="admin-submit-btn">Add</button>
            </form>
        {/snippet}
        {#if milestones.length === 0}
        <div class="empty-state glass-card">
            <div class="empty-icon"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="6" cy="19" r="3"/><circle cx="18" cy="5" r="3"/><path d="M12 19h4.5a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7H12"/></svg></div>
            <p>No milestones yet.{#if canManage} Add the first one below to start the roadmap.{/if}</p>
        </div>
        {#if canManage}
            <div class="empty-add-wrap">
                {@render addMilestoneForm()}
            </div>
        {/if}
        {:else}
            <ul class="timeline fade-in-up">
                {#each milestones as milestone}
                    {@const msFiles = files.filter((f) => f.milestone_id === milestone.id)}
                    <li class="timeline-item {milestone.status}">
                        <div class="timeline-marker"></div>
                        <div class="timeline-content">
                            <h4 class="timeline-title">{milestone.title}</h4>
                            {#if milestone.due_date}
                                <span class="timeline-date">Target: {new Date(milestone.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</span>
                            {/if}
                            <div class="milestone-meta-row">
                                {#if milestone.amount_cents}
                                    <span class="milestone-amount">${(milestone.amount_cents / 100).toFixed(2)}</span>
                                {/if}
                                <span class="milestone-files">{msFiles.length} file{msFiles.length === 1 ? '' : 's'}</span>
                                {#if milestone.paid_at}
                                    <span class="pill pill-success">Paid</span>
                                {:else if milestone.amount_cents}
                                    <span class="pill pill-warning">Unpaid</span>
                                {/if}
                            </div>
                            {#if canManage}
                                <div class="admin-milestone-controls">
                                    <form method="POST" action="?/updateMilestone" use:enhance class="milestone-edit-form">
                                        <input type="hidden" name="milestone_id" value={milestone.id} />
                                        <select name="status" class="status-select {milestone.status}" onchange={(e) => e.currentTarget.form.requestSubmit()}>
                                            <option value="pending" selected={milestone.status === 'pending'}>Pending</option>
                                            <option value="in_progress" selected={milestone.status === 'in_progress'}>In Progress</option>
                                            <option value="completed" selected={milestone.status === 'completed'}>Completed</option>
                                        </select>
                                        {#if !milestone.paid_at}
                                            <input
                                                type="number" name="amount" min="1" step="0.01" placeholder="$ amount"
                                                value={milestone.amount_cents ? (milestone.amount_cents / 100).toFixed(2) : ''}
                                                class="admin-input amount-input"
                                                title="Agreed price — locked once invoiced or paid"
                                                onchange={(e) => e.currentTarget.form.requestSubmit()}
                                            />
                                        {/if}
                                    </form>
                                    {#if milestone.amount_cents && !milestone.paid_at}
                                        {#if liveInvoiceMilestoneIds.includes(milestone.id)}
                                            <span class="invoice-sent-note" title="This milestone already has an unpaid invoice.">Invoice sent — awaiting payment</span>
                                        {:else if !connectOnboarded}
                                            <span class="invoice-sent-note" title="Connect Stripe in Settings to issue invoices.">Connect Stripe to invoice this milestone — <a href="/settings">Go to Settings →</a></span>
                                        {:else}
                                        <form
                                            method="POST"
                                            action="/project/{project.id}?/issueInvoice"
                                            class="milestone-invoice-form"
                                            use:enhance={() => {
                                                invoicing.add(milestone.id);
                                                return async ({ result, update }) => {
                                                    invoicing.delete(milestone.id);
                                                    if (result.type === 'success') {
                                                        if (result.data?.needsConfirm) {
                                                            // Zero releasable files: not issued. Ask
                                                            // first, re-submit with confirmed=true.
                                                            confirmInvoice = {
                                                                milestoneId: milestone.id,
                                                                warning: result.data.warning,
                                                                amount: (milestone.amount_cents / 100).toFixed(2)
                                                            };
                                                            await update();
                                                        } else {
                                                            showToast(`Invoice issued — $${(milestone.amount_cents / 100).toFixed(2)}.`);
                                                            await update();
                                                        }
                                                    } else if (result.type === 'failure') {
                                                        showToast(result.data?.error ?? 'Could not issue invoice.', 'error');
                                                    } else {
                                                        await update();
                                                    }
                                                };
                                            }}
                                        >
                                            <input type="hidden" name="milestone_id" value={milestone.id} />
                                            <input type="hidden" name="amount" value={(milestone.amount_cents / 100).toFixed(2)} />
                                            <button
                                                type="submit"
                                                class="admin-submit-btn"
                                                disabled={invoicing.has(milestone.id)}
                                                title="Invoice this milestone — paying releases its {msFiles.length} file{msFiles.length === 1 ? '' : 's'}"
                                            >
                                                {invoicing.has(milestone.id) ? 'Issuing…' : `Invoice $${(milestone.amount_cents / 100).toFixed(2)}`}
                                            </button>
                                        </form>
                                        {/if}
                                    {/if}
                                </div>
                            {/if}
                        </div>
                    </li>
                {/each}
                
                {#if canManage}
                    <li class="timeline-item admin-add-milestone">
                        <div class="timeline-marker add-marker">+</div>
                        <div class="timeline-content" style="width: 100%;">
                            {@render addMilestoneForm()}
                        </div>
                    </li>
                {/if}
            </ul>
        {/if}
    </div>
</div>
            
            <div class="metric-card" id="invoices">
                <div class="card-header-flex">
                    <h3 class="metric-title">Invoices</h3>
                </div>
                <div class="metric-body">
                    {#if (invoices ?? []).length === 0}
                        <p class="empty-note">No invoices yet. Issue one from a priced milestone above or the Invoices tab of the client portal.</p>
                    {:else}
                        <ul class="invoice-history">
                            {#each invoices as inv (inv.id)}
                                <li class="invoice-row">
                                    <span class="invoice-amount">${(inv.amount_cents / 100).toFixed(2)}</span>
                                    <span class="pill {invoiceStatusPill(inv.status)}">{invoiceStatusLabel(inv.status)}</span>
                                    <span class="invoice-meta">
                                        {#if inv.status === 'paid' && inv.paid_at}
                                            Paid {new Date(inv.paid_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                        {:else if inv.status === 'void'}
                                            Voided
                                        {:else}
                                            Sent {inv.sent_at ? new Date(inv.sent_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}{inv.due_at ? ` · due ${new Date(inv.due_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ' · due on receipt'}
                                        {/if}
                                    </span>
                                    {#if canManage && (inv.status === 'sent' || inv.status === 'overdue')}
                                        <span class="invoice-actions">
                                            <form method="POST" action="?/resendInvoice" use:enhance={() => {
                                                return async ({ result }) => {
                                                    showToast(result.type === 'success' ? 'Invoice email re-sent.' : (result.data?.error ?? 'Could not re-send.'), result.type === 'success' ? 'success' : 'error');
                                                };
                                            }}>
                                                <input type="hidden" name="invoice_id" value={inv.id} />
                                                <button type="submit" class="mini-btn" title="Re-send the invoice email to the client">Re-send</button>
                                            </form>
                                            <form method="POST" action="?/voidInvoice" use:enhance onsubmit={(e) => { if (!confirm(`Void the $${(inv.amount_cents / 100).toFixed(2)} invoice? It can no longer be paid. The client will be notified.`)) e.preventDefault(); }}>
                                                <input type="hidden" name="invoice_id" value={inv.id} />
                                                <button type="submit" class="mini-btn mini-btn-danger" title="Void this invoice — it can no longer be paid">Void</button>
                                            </form>
                                        </span>
                                    {/if}
                                </li>
                            {/each}
                        </ul>
                    {/if}
                </div>
            </div>

            <div class="metric-card" id="files">
                <div class="card-header-flex">
                    <h3 class="metric-title">Recent Documents</h3>
                    <form method="POST" action="?/upload" enctype="multipart/form-data" use:enhance={() => {
                        isUploading = true;
                        return async ({ result, update }) => {
                            isUploading = false;
                            if (result.type === 'success') {
                                showToast('Document vaulted securely.');
                                await update();
                            } else {
                                showToast('Upload failed.', 'error');
                            }
                        };
                    }}>
                        <div 
                            role="button"
                            tabindex="0"
                            class="dropzone {isDragging ? 'dragging' : ''}" 
                            ondragover={(e) => { e.preventDefault(); isDragging = true; }}
                            ondragleave={() => { isDragging = false; }}
                            ondrop={(e) => { 
                                e.preventDefault(); 
                                isDragging = false; 
                                if (isUploading) return;
                                if (e.dataTransfer.files.length) {
                                    fileInput.files = e.dataTransfer.files;
                                    e.target.closest('form').requestSubmit();
                                }
                            }}
                        >
                            <input type="file" name="file" required bind:this={fileInput} class="hidden-input" id="file-upload" onchange={(e) => { if (!isUploading) e.target.closest('form').requestSubmit(); }} />
                            <label for="file-upload" class="dropzone-label">
                                <span class="icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="12" x2="12" y2="21"/></svg></span>
                                {#if isUploading}
                                <span class="text"><strong>Uploading…</strong></span>
                                {:else}
                                <span class="text">Drag & drop a file here, or <strong>click to browse</strong></span>
                                {/if}
                            </label>
                        </div>
                        {#if canManage}
                        <label class="lock-toggle">
                            <input type="checkbox" name="lock_until_paid" value="1" checked />
                            <span class="lock-label"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg> Lock until the client pays</span>
                        </label>
                        {/if}
                    </form>
                </div>
                
                <div class="metric-body">
                    {#if form?.error}
                        <div class="error-banner">{form.error}</div>
                    {/if}
                    
                    {#if !canManage && files.length === 0}
                        <div class="empty-state glass-card">
                            <div class="empty-icon"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></div>
                            <p>No files securely shared yet.</p>
                        </div>
                    {:else}
                        <ul class="file-list fade-in-up">
                            {#each files as file}
                                <li class="file-item">
                                    <div class="file-info">
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="file-icon"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>
                                        <div class="file-details">
                                            {#if file.lockedForClient}
                                                <span class="file-name" title="Locked until its invoice is paid">🔒 {file.file_name}</span>
                                            {:else}
                                            <button type="button" class="file-link-btn" onclick={() => openMedia(file.previewUrl, file.file_name)} style="background: none; border: none; padding: 0; margin: 0; color: inherit; font: inherit; cursor: pointer; text-align: left; text-decoration: underline;">
                                                <span class="file-name">{file.file_name}</span>
                                            </button>
                                            {/if}
                                            <span class="file-meta">{(file.file_size / 1024).toFixed(1)} KB &bull; {new Date(file.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                                        </div>
                                    </div>
                                    <div class="file-actions">
                                        {#if canManage && !file.released_at && milestones.length > 0}
                                            <form method="POST" action="?/assignFileMilestone" use:enhance class="milestone-assign-form">
                                                <input type="hidden" name="file_id" value={file.id} />
                                                <select
                                                    name="milestone_id"
                                                    class="milestone-select"
                                                    title="Assign to a milestone — only that milestone's paid invoice releases this file"
                                                    onchange={(e) => e.currentTarget.form.requestSubmit()}
                                                >
                                                    <option value="" selected={!file.milestone_id}>No milestone</option>
                                                    {#each milestones as ms}
                                                        <option value={ms.id} selected={file.milestone_id === ms.id} disabled={!!ms.paid_at}>
                                                            {ms.title}{ms.paid_at ? ' (paid)' : ''}
                                                        </option>
                                                    {/each}
                                                </select>
                                            </form>
                                        {:else if file.milestone_id}
                                            {@const fms = milestones.find((m) => m.id === file.milestone_id)}
                                            {#if fms}<span class="file-milestone-tag">{fms.title}</span>{/if}
                                        {/if}
                                        {#if !file.lockedForClient}
                                        <form method="POST" action="?/download">
                                            <input type="hidden" name="file_path" value={file.file_path} />
                                            <input type="hidden" name="file_name" value={file.file_name} />
                                            <button type="submit" class="download-btn">Download</button>
                                        </form>
                                        {/if}
                                        {#if canManage}
                                            <form method="POST" action="?/deleteFile" use:enhance onsubmit={(e) => { if (!confirm(`Move "${file.file_name}" to trash? It will disappear from the vault for everyone, but you can restore it from Trash.`)) e.preventDefault(); }}>
                                                <input type="hidden" name="file_id" value={file.id} />
                                                <button type="submit" class="delete-btn" aria-label="Move file to trash" title="Move to trash">
                                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                                                </button>
                                            </form>
                                        {/if}
                                    </div>
                                </li>
                            {/each}
                        </ul>
                    {/if}
                </div>
            </div>
            
            {#if canManage && trashedFiles.length > 0}
            <div class="metric-card trash-card">
                <div class="card-header-flex">
                    <h3 class="metric-title">Trash ({trashedFiles.length})</h3>
                </div>
                <div class="metric-body">
                    <p class="trash-note">Trashed files are hidden from everyone, including clients. Restore them, or delete them forever. Files in trash still count toward your storage until permanently deleted.</p>
                    <ul class="file-list">
                        {#each trashedFiles as tfile}
                            <li class="file-item">
                                <div class="file-info">
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="file-icon"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>
                                    <div class="file-details">
                                        <span class="file-name">{tfile.file_name}</span>
                                        <span class="file-meta">{(tfile.file_size / 1024).toFixed(1)} KB &bull; trashed {new Date(tfile.deleted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                                    </div>
                                </div>
                                <div class="file-actions">
                                    <form method="POST" action="?/restoreFile" use:enhance>
                                        <input type="hidden" name="file_id" value={tfile.id} />
                                        <button type="submit" class="restore-btn">Restore</button>
                                    </form>
                                    <form method="POST" action="?/permanentDeleteFile" use:enhance onsubmit={(e) => { if (!confirm(`Permanently delete "${tfile.file_name}"? This destroys the file and cannot be undone.`)) e.preventDefault(); }}>
                                        <input type="hidden" name="file_id" value={tfile.id} />
                                        <button type="submit" class="delete-btn" aria-label="Delete forever" title="Delete forever">
                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                                        </button>
                                    </form>
                                </div>
                            </li>
                        {/each}
                    </ul>
                </div>
            </div>
            {/if}

            <div class="metric-card">
                <div class="card-header-flex">
                    <h3 class="metric-title">Activity Log</h3>
                </div>
                <div class="metric-body">
                    {#if activities.length === 0}
                        <div class="empty-metric">
                            <p>No recent activity.</p>
                        </div>
                    {:else}
                        <ul class="activity-list fade-in-up">
                            {#each activities as activity}
                                <li class="activity-item">
                                    <div class="activity-dot"></div>
                                    <div class="activity-details">
                                        <p class="activity-desc">{activity.description}</p>
                                        <span class="activity-time">{new Date(activity.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</span>
                                    </div>
                                </li>
                            {/each}
                        </ul>
                    {/if}
                </div>

<div class="toast-container">
    {#each toasts as toast (toast.id)}
        <div class="toast {toast.type} fade-in-up">
            {#if toast.type === 'success'}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
            {:else}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            {/if}
            <span>{toast.message}</span>
        </div>
    {/each}
</div>

{#if confirmInvoice}
    <!-- Zero-release invoice confirm: the client would pay and nothing would
         unlock. "Issue anyway" re-submits with confirmed=true; the server
         issues it for real this time. -->
    <div class="confirm-backdrop" role="presentation" onclick={() => (confirmInvoice = null)}></div>
    <div class="confirm-dialog" role="dialog" aria-modal="true" aria-label="Confirm invoice with no files to release">
        <p class="confirm-warning">{confirmInvoice.warning}</p>
        <p class="confirm-question">Issue the ${confirmInvoice.amount} invoice anyway?</p>
        <div class="confirm-actions">
            <button type="button" class="link-btn" onclick={() => (confirmInvoice = null)}>Cancel</button>
            <form
                method="POST"
                action="/project/{project.id}?/issueInvoice"
                use:enhance={() => {
                    return async ({ result, update }) => {
                        const warned = confirmInvoice;
                        confirmInvoice = null;
                        if (result.type === 'success') {
                            showToast(`Invoice issued — $${warned?.amount}.`);
                            await update();
                        } else if (result.type === 'failure') {
                            showToast(result.data?.error ?? 'Could not issue invoice.', 'error');
                        } else {
                            await update();
                        }
                    };
                }}
            >
                <input type="hidden" name="milestone_id" value={confirmInvoice.milestoneId} />
                <input type="hidden" name="amount" value={confirmInvoice.amount} />
                <input type="hidden" name="confirmed" value="true" />
                <button type="submit" class="admin-submit-btn">Issue anyway</button>
            </form>
        </div>
    </div>
{/if}
    </main>
</div>

{#if selectedMedia}
    <div class="lightbox-overlay fade-in-up" onclick={closeMedia}>
        <div class="lightbox-content" onclick={(e) => e.stopPropagation()}>
            <button class="close-lightbox" onclick={closeMedia}>✕</button>
            
            {#if mediaType === 'image'}
                <img src={selectedMedia} alt="Preview" />
            {:else if mediaType === 'pdf'}
                <iframe src={selectedMedia} title="PDF Preview" frameborder="0"></iframe>
            {:else if mediaType === 'video'}
                <video src={selectedMedia} controls autoplay></video>
            {:else}
                <div class="unsupported-media">
                    <p>Preview not available for this file type.</p>
                    <a href={selectedMedia} download class="upload-btn" style="text-decoration: none;">Download File</a>
                </div>
            {/if}
        </div>
    </div>
{/if}

{#if showPortalPanel}
    <!-- Client portal slide-over: same panel language as the Muse settings
         card — right-docked, scrim behind, X / click-outside / Escape to
         dismiss. The portal loads lazily in a same-origin iframe only while
         the panel is open. -->
    <div class="portal-backdrop" role="presentation" onclick={closePortalPanel}></div>
    <section class="portal-panel" role="dialog" aria-modal="true" aria-label="Client portal preview">
        <header class="portal-panel-header">
            <div>
                <h2>Client portal</h2>
                <p>Owner view — clients see the payment-focused version.</p>
            </div>
            <div class="portal-panel-actions">
                <a href="/project/{project.id}" target="_blank" rel="noopener" class="admin-link">Open in new tab</a>
                <button type="button" class="portal-close" onclick={closePortalPanel} bind:this={portalCloseBtn} aria-label="Close portal preview">✕</button>
            </div>
        </header>
        <iframe src="/project/{project.id}" title="Client portal preview" class="portal-frame"></iframe>
    </section>
{/if}

<style>
    /* Project Admin Links */
    .admin-link { background: var(--surface-2); color: var(--ink-3); border: 1px solid var(--border); padding: 0.4rem 0.8rem; border-radius: 8px; font-size: 0.8125rem; text-decoration: none; transition: all 0.2s; }
    .admin-link:hover { background: var(--surface-3); color: var(--ink); }

    .app-layout { min-height: 100vh; background: var(--bg); font-family: "Inter", sans-serif; color: var(--ink); }

    .main-content { max-width: 1200px; margin: 0 auto; padding: 4rem 2rem; }
    .fade-in-up { animation: fadeInUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
    @keyframes fadeInUp { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }

    .workspace-header { margin-bottom: 4rem; padding-bottom: 2rem; border-bottom: 1px solid var(--border); }
    .client-logo { height: 32px; width: auto; border-radius: 4px; object-fit: contain; }
    .title-row { display: flex; align-items: center; gap: 1rem; }
    .upload-btn { background: var(--brand-color); color: var(--brand-ink); }
    .pulse-dot { background: var(--brand-color); }
    .status-badge.active .pulse-dot { background: var(--brand-color); }
    .title-row h1 { font-size: 2.25rem; font-weight: 600; letter-spacing: -0.03em; margin: 0; color: var(--ink); }

    .status-badge { display: inline-flex; align-items: center; gap: 0.5rem; padding: 0.35rem 0.875rem; border-radius: 9999px; font-size: 0.75rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; }
    .status-badge.active { background: rgba(16,185,129,0.15); color: #4ADE80; border: 1px solid rgba(16,185,129,0.2); }
    .status-badge.draft { background: rgba(115,115,115,0.15); color: var(--ink-3); border: 1px solid rgba(115,115,115,0.2); }
    .pulse-dot { width: 6px; height: 6px; border-radius: 50%; }
    .active .pulse-dot { background: #10B981; }
    .draft .pulse-dot { background: var(--ink-4); }

    .meta-info { color: var(--ink-3); font-size: 0.875rem; margin: 0; }

    .metrics-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(400px, 1fr)); gap: 1.5rem; }
    
    .metric-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 1.5rem; scroll-margin-top: 5rem; }
    .invite-card { margin-bottom: 1.5rem; }
    .invite-lede { font-size: 0.875rem; color: var(--ink-3); margin: 0 0 1rem; line-height: 1.5; }
    .invite-error { font-size: 0.875rem; color: #F87171; margin: 0 0 1rem; }
    .invite-note { font-size: 0.8125rem; color: var(--ink-4); margin: 0.5rem 0 1rem; }
    .invite-new { display: flex; gap: 0.5rem; }
    .invite-url { flex: 1; background: var(--surface-2); border: 1px solid var(--border-2); border-radius: 8px; padding: 0.5rem 0.75rem; font-size: 0.8125rem; color: var(--ink); font-family: monospace; min-width: 0; }
    .invite-btn { background: linear-gradient(135deg, #7DD3FC, #6366F1); color: #06121f; border: none; border-radius: 8px; padding: 0.5rem 1rem; font-size: 0.8125rem; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .invite-btn:hover:not(:disabled) { filter: brightness(1.08); }
    .invite-btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .invite-list { list-style: none; padding: 0; margin: 0 0 1rem; display: flex; flex-direction: column; gap: 0.5rem; }
    .invite-row { display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: 0.5rem 0; border-bottom: 1px solid var(--border); }
    .invite-row:last-child { border-bottom: none; }
    .invite-meta { font-size: 0.8125rem; color: var(--ink-3); }
    .invite-status { font-weight: 600; }
    .invite-status.active { color: #4ADE80; }
    .invite-status.expired, .invite-status.revoked, .invite-status.used\ up { color: var(--ink-4); }
    .members-title { font-size: 0.875rem; font-weight: 600; color: var(--ink-2); margin: 1rem 0 0.5rem; }
    .link-btn { background: none; border: none; font-size: 0.8125rem; cursor: pointer; padding: 0; }
    .link-btn.danger { color: #F87171; }
    .link-btn.danger:hover { text-decoration: underline; }
    .metric-title { font-size: 0.875rem; font-weight: 600; color: var(--ink); margin: 0 0 1.5rem 0; text-transform: uppercase; letter-spacing: 0.05em; }
    
    .placeholder-skeleton { height: 12px; background: var(--surface-3); border-radius: 4px; margin-bottom: 0.75rem; width: 100%; }
    .placeholder-skeleton.short { width: 60%; }

    .glass-card { background: var(--surface); border: 1px dashed var(--border); border-radius: 12px; padding: 3rem 2rem; text-align: center; }
    .empty-state.glass-card { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 3rem 2rem; margin: 2rem 0; text-align: center; }
    .empty-icon { font-size: 2rem; margin-bottom: 1rem; opacity: 0.5; }
    .empty-state.glass-card p { font-size: 0.875rem; color: var(--ink-3); margin: 0; font-weight: 500; }

    .card-header-flex { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1.5rem; }
    .card-header-flex .metric-title { margin-bottom: 0; }
    .upload-btn { display: flex; align-items: center; gap: 0.35rem; background: var(--brand-color); color: var(--brand-ink); padding: 0.4rem 0.8rem; border-radius: 8px; font-size: 0.75rem; font-weight: 500; cursor: pointer; transition: all 0.2s; border: 1px solid transparent; }
    .upload-btn:hover:not(.uploading) { filter: brightness(0.9); }
    .upload-btn.uploading { background: var(--bg); color: var(--ink-4); border-color: var(--border-2); cursor: not-allowed; }
    
    @keyframes spin { to { transform: rotate(360deg); } }
    .spinner { width: 12px; height: 12px; border: 2px solid var(--border-2); border-top-color: var(--ink-3); border-radius: 50%; animation: spin 0.8s linear infinite; }
    
    .error-banner { background: rgba(220,38,38,0.15); color: #F87171; padding: 0.75rem; border-radius: 6px; font-size: 0.875rem; margin-bottom: 1rem; border: 1px solid rgba(220,38,38,0.2); }
    .file-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 0.5rem; }
    .file-item { display: flex; justify-content: space-between; align-items: center; padding: 0.75rem; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); transition: border-color 0.2s; }
    .file-item:hover { border-color: var(--border-2); }
    .file-info { display: flex; align-items: center; gap: 0.75rem; overflow: hidden; }
    .file-icon { color: var(--ink-3); flex-shrink: 0; }
    .file-details { display: flex; flex-direction: column; overflow: hidden; }
    .file-name { font-size: 0.875rem; font-weight: 500; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .file-meta { font-size: 0.75rem; color: var(--ink-3); }
    .download-btn { background: var(--surface); border: 1px solid var(--border); padding: 0.35rem 0.75rem; border-radius: 8px; font-size: 0.75rem; font-weight: 500; color: var(--ink); cursor: pointer; transition: all 0.2s; }
    .download-btn:hover { background: var(--surface-2); border-color: var(--border-2); }

    .timeline { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 1.25rem; position: relative; }
    .timeline::before { content: ''; position: absolute; left: 7px; top: 8px; bottom: 8px; width: 2px; background: var(--surface-3); z-index: 0; }
    .timeline-item { display: flex; gap: 1rem; position: relative; z-index: 1; }
    .timeline-marker { width: 16px; height: 16px; border-radius: 50%; background: var(--bg-raise); border: 2px solid var(--brand-color); flex-shrink: 0; margin-top: 2px; transition: all 0.2s; }

    .timeline-item.completed .timeline-marker { border-color: #10B981; background: var(--bg-raise); box-shadow: 0 0 0 4px rgba(16,185,129,0.15); }
    .timeline-item.in_progress .timeline-marker { border-color: #3B82F6; border-width: 4px; background: var(--bg-raise); }
    
    .timeline-content { display: flex; flex-direction: column; gap: 0.25rem; padding-bottom: 0.25rem; }
    .timeline-title { font-size: 0.875rem; font-weight: 500; color: var(--ink); margin: 0; transition: color 0.2s; }
    .timeline-item.completed .timeline-title { color: var(--ink-3); text-decoration: line-through; }
    .timeline-date { font-size: 0.75rem; color: var(--ink-3); font-weight: 500; }

    /* Admin Milestone Controls */
    .admin-milestone-controls { margin-top: 0.5rem; display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
    .milestone-edit-form { display: inline-flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; }
    .milestone-edit-form .amount-input { max-width: 7.5rem; flex-grow: 0; min-width: 0; }
    /* Milestone money rail: amount, file count, paid state, invoice button. */
    .milestone-meta-row { display: flex; align-items: center; gap: 0.5rem; margin-top: 0.35rem; flex-wrap: wrap; }
    .milestone-amount { font-weight: 800; color: var(--ink); font-size: 0.9rem; }
    .milestone-files { font-size: 0.75rem; color: var(--ink-3); }
    .milestone-invoice-form { display: inline; }
    .invoice-sent-note {
        display: inline-block;
        font-size: 0.75rem;
        font-weight: 600;
        color: #7DD3FC;
        background: rgba(125, 211, 252, 0.10);
        border: 1px solid rgba(125, 211, 252, 0.25);
        border-radius: 8px;
        padding: 0.3rem 0.7rem;
        white-space: nowrap;
    }
    .invoice-sent-note a { color: inherit; font-weight: 700; }
    /* Invoice history (studio view). */
    .invoice-history { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
    .invoice-row { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; padding: 0.625rem 0.875rem; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
    .invoice-amount { font-weight: 800; color: var(--ink); font-size: 0.95rem; font-variant-numeric: tabular-nums; }
    .invoice-meta { font-size: 0.75rem; color: var(--ink-3); }
    .invoice-actions { display: flex; gap: 0.5rem; margin-left: auto; }
    .invoice-actions form { display: inline; }
    .mini-btn { font-size: 0.75rem; font-weight: 600; padding: 0.35rem 0.75rem; border-radius: 8px; border: 1px solid var(--border-2); background: var(--surface-2); color: var(--ink-2); cursor: pointer; min-height: 32px; }
    .mini-btn:hover { border-color: var(--brand); color: var(--ink); }
    .mini-btn-danger { color: #F87171; border-color: rgba(248, 113, 113, 0.35); }
    .mini-btn-danger:hover { background: rgba(248, 113, 113, 0.1); border-color: #F87171; color: #F87171; }
    .pill { font-size: 0.68rem; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase; padding: 0.2rem 0.6rem; border-radius: 999px; border: 1px solid transparent; white-space: nowrap; }
    .pill-success { color: #4ADE80; background: rgba(74, 222, 128, 0.12); border-color: rgba(74, 222, 128, 0.3); }
    .pill-error { color: #F87171; background: rgba(248, 113, 113, 0.12); border-color: rgba(248, 113, 113, 0.3); }
    .pill-info { color: #7DD3FC; background: rgba(125, 211, 252, 0.12); border-color: rgba(125, 211, 252, 0.3); }
    .pill-neutral { color: var(--ink-3); background: var(--surface-3); border-color: var(--border); }
    .empty-note { font-size: 0.8125rem; color: var(--ink-3); margin: 0; }
    .admin-input.amount-input { max-width: 9rem; }
    .milestone-assign-form { display: inline; }
    .milestone-select {
        background: var(--surface-2);
        border: 1px solid var(--border-2);
        border-radius: 6px;
        color: var(--ink-2);
        font-size: 0.72rem;
        padding: 0.3rem 0.4rem;
        max-width: 10rem;
        cursor: pointer;
    }
    .file-milestone-tag {
        font-size: 0.68rem;
        font-weight: 700;
        color: rgba(234,88,12,0.95);
        background: rgba(234,88,12,0.12);
        border: 1px solid rgba(234,88,12,0.3);
        border-radius: 999px;
        padding: 0.15rem 0.55rem;
        white-space: nowrap;
    }
    .status-select { font-size: 0.75rem; padding: 0.2rem 0.4rem; border-radius: 4px; border: 1px solid var(--border); background: var(--bg-raise); color: var(--ink); cursor: pointer; outline: none; font-weight: 500; transition: all 0.2s; }
    .status-select.completed { background: rgba(16,185,129,0.15); color: #4ADE80; border-color: rgba(16,185,129,0.2); }
    .status-select.in_progress { background: rgba(59,130,246,0.15); color: #60A5FA; border-color: rgba(59,130,246,0.2); }
    .status-select:hover { filter: brightness(1.1); }

    .admin-add-milestone { margin-top: 0.5rem; }
    .empty-add-wrap { margin-top: 0.75rem; }
    .add-marker { display: flex; align-items: center; justify-content: center; background: var(--bg-raise); color: var(--ink-3); font-weight: bold; font-size: 1rem; border: 2px dashed var(--border-2); line-height: 1; }
    .add-milestone-form { display: flex; gap: 0.5rem; width: 100%; flex-wrap: wrap; }
    .admin-input { flex-grow: 1; min-width: 130px; padding: 0.35rem 0.6rem; font-size: 0.8125rem; border: 1px solid var(--border); border-radius: 6px; outline: none; transition: border-color 0.2s; background: var(--bg-raise); color: var(--ink); }
    .admin-input:focus { border-color: var(--brand-color); }
    .admin-input::placeholder { color: var(--ink-4); }
    .date-input { flex-grow: 0; width: auto; color: var(--ink-3); }
    .admin-submit-btn { background: var(--brand-color); color: var(--brand-ink); border: none; border-radius: 8px; padding: 0.35rem 0.875rem; font-size: 0.8125rem; font-weight: 500; cursor: pointer; transition: filter 0.2s; }
    .admin-submit-btn:hover { filter: brightness(1.15); }

    .file-actions { display: flex; align-items: center; gap: 0.5rem; }
    .delete-btn { display: flex; align-items: center; justify-content: center; background: transparent; border: 1px solid transparent; color: var(--ink-3); padding: 0.35rem; border-radius: 8px; cursor: pointer; transition: all 0.2s; }
    .delete-btn:hover { background: #FEF2F2; color: #DC2626; border-color: #FCA5A5; }
    /* Trash section. */
    .trash-note { font-size: 0.8125rem; color: var(--ink-3); margin: 0 0 0.75rem; line-height: 1.5; }
    .restore-btn { background: transparent; border: 1px solid var(--border-2); color: var(--ink-2); font-weight: 600; font-size: 0.75rem; padding: 0.35rem 0.8rem; border-radius: 8px; cursor: pointer; font-family: inherit; min-height: 32px; }
    .restore-btn:hover { border-color: var(--brand); color: var(--brand); }

    /* Zero-release invoice confirm dialog. */
    .confirm-backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.55); z-index: 9990; }
    .confirm-dialog { position: fixed; z-index: 9991; left: 50%; top: 50%; transform: translate(-50%, -50%); max-width: 26rem; width: calc(100vw - 3rem); background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 1.5rem; box-shadow: 0 1.5rem 4rem rgba(0, 0, 0, 0.45); }
    .confirm-warning { font-size: 0.9375rem; color: var(--ink-2); line-height: 1.6; margin: 0 0 0.75rem; }
    .confirm-question { font-size: 0.9375rem; font-weight: 700; color: var(--ink); margin: 0 0 1.25rem; }
    .confirm-actions { display: flex; gap: 0.75rem; justify-content: flex-end; align-items: center; }
    .confirm-actions form { margin: 0; }

    .activity-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 1rem; }
    .activity-item { display: flex; gap: 0.75rem; align-items: flex-start; }
    .activity-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--surface-3); margin-top: 0.35rem; flex-shrink: 0; }
    .activity-details { display: flex; flex-direction: column; gap: 0.15rem; }
    .activity-desc { font-size: 0.8125rem; color: var(--ink); margin: 0; line-height: 1.4; }
    .activity-time { font-size: 0.75rem; color: var(--ink-3); }

    .workspace-header-flex { 
        display: flex; 
        justify-content: space-between; 
        align-items: center; 
        flex-wrap: wrap;
        gap: 2rem; 
        margin-bottom: 2rem; 
    }
    .workspace-header-flex h1 {
        margin: 0;
    }
    .danger-btn { background: rgba(254,242,242,0.1); color: #F87171; border: 1px solid rgba(252,165,165,0.3); padding: 0.4rem 0.8rem; border-radius: 8px; font-size: 0.8125rem; font-weight: 500; cursor: pointer; transition: all 0.2s; }
    .danger-btn:hover { background: rgba(248,113,113,0.15); border-color: rgba(248,113,113,0.5); }

    .dropzone { border: 2px dashed var(--border-2); border-radius: 12px; padding: 2.5rem 2rem; text-align: center; transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1); background: var(--surface); position: relative; cursor: pointer; margin-bottom: 1rem; }
    .dropzone:hover { border-color: var(--brand-color); background: var(--surface-2); }
    .dropzone.dragging { border-color: var(--brand-color); background: var(--surface-2); transform: scale(1.02); box-shadow: 0 10px 25px -5px rgba(0,0,0,0.2); }
    .hidden-input { position: absolute; width: 0; height: 0; opacity: 0; overflow: hidden; }
    .dropzone-label { display: flex; flex-direction: column; align-items: center; gap: 0.75rem; cursor: pointer; color: var(--ink-2) !important; font-size: 0.875rem; width: 100%; height: 100%; }
    .dropzone span, .dropzone label { color: var(--ink-3) !important; }
    .dropzone-label .icon { font-size: 1.75rem; opacity: 0.8; }
    .dropzone-label strong { color: var(--brand-color); font-weight: 600; }
    .lock-toggle { display: flex; align-items: center; gap: 0.5rem; margin-top: 0.6rem; font-size: 0.8rem; color: var(--ink-2); cursor: pointer; }
    .lock-toggle input { accent-color: var(--brand-color); width: 1rem; height: 1rem; cursor: pointer; }
    .lock-label { display: inline-flex; align-items: center; gap: 0.375rem; }

    .toast-container { position: fixed; bottom: 24px; right: 24px; display: flex; flex-direction: column; gap: 8px; z-index: 9999; }
    .toast { background: var(--bg-raise); color: white; padding: 12px 20px; border-radius: 8px; font-size: 0.875rem; font-weight: 500; box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1); display: flex; align-items: center; gap: 8px; }
    .toast.error { background: #DC2626; }

    .lightbox-overlay { position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0, 0, 0, 0.85); backdrop-filter: blur(12px); z-index: 9999; display: flex; align-items: center; justify-content: center; padding: 2rem; box-sizing: border-box; }
    .lightbox-content { position: relative; max-width: 90vw; max-height: 90vh; background: var(--bg-raise); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5); display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .lightbox-content img, .lightbox-content video { max-width: 100%; max-height: 90vh; object-fit: contain; display: block; }
    .lightbox-content iframe { width: 80vw; height: 85vh; border: none; }
    .close-lightbox { position: absolute; top: 1rem; right: 1rem; background: rgba(0,0,0,0.5); color: white; border: 1px solid var(--border-2); width: 36px; height: 36px; border-radius: 50%; font-size: 1.2rem; cursor: pointer; display: flex; align-items: center; justify-content: center; z-index: 10; transition: background 0.2s; }
    .close-lightbox:hover { background: rgba(0,0,0,0.8); }
    .unsupported-media { padding: 4rem; text-align: center; }
    .unsupported-media p { color: var(--ink-3); margin-bottom: 1.5rem; }

    /* Client portal slide-over panel. */
    button.admin-link { display: inline-flex; align-items: center; gap: 0.35rem; font: inherit; cursor: pointer; }
    .portal-backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.6); backdrop-filter: blur(8px); z-index: 9990; animation: portalFade 0.18s ease-out; }
    .portal-panel { position: fixed; z-index: 9991; top: 1rem; right: 1rem; bottom: 1rem; width: min(880px, calc(100vw - 2rem)); background: var(--surface); border: 1px solid var(--border); border-radius: 16px; box-shadow: 0 1.5rem 4rem rgba(0, 0, 0, 0.5); display: flex; flex-direction: column; overflow: hidden; animation: portalSlideIn 0.22s cubic-bezier(0.32, 0.72, 0, 1); }
    .portal-panel-header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 1rem 1.25rem; border-bottom: 1px solid var(--border); flex-shrink: 0; }
    .portal-panel-header h2 { margin: 0; font-size: 1rem; font-weight: 600; color: var(--ink); }
    .portal-panel-header p { margin: 0.15rem 0 0; font-size: 0.78rem; color: var(--ink-3); }
    .portal-panel-actions { display: flex; align-items: center; gap: 0.6rem; flex-shrink: 0; }
    .portal-close { display: inline-flex; align-items: center; justify-content: center; width: 2rem; height: 2rem; border-radius: 8px; border: 1px solid transparent; background: transparent; color: var(--ink-3); font-size: 0.9rem; cursor: pointer; transition: all 0.2s; }
    .portal-close:hover { background: var(--surface-2); color: var(--ink); border-color: var(--border); }
    .portal-frame { flex: 1; width: 100%; min-height: 0; border: 0; background: var(--bg); }
    @keyframes portalSlideIn { from { transform: translateX(4rem); opacity: 0; } to { transform: none; opacity: 1; } }
    @keyframes portalFade { from { opacity: 0; } to { opacity: 1; } }
    @media (max-width: 640px) {
        .portal-panel { top: 0; right: 0; bottom: 0; width: 100vw; border: 0; border-radius: 0; }
        .portal-panel-header p { display: none; }
    }

    @media (max-width: 768px) {
        .app-layout { padding: 1rem; }
        .metrics-grid { grid-template-columns: 1fr; }
        .workspace-header-flex, .card-header-flex { flex-direction: column; align-items: flex-start; gap: 1rem; }
        .danger-btn, .upload-btn, .admin-submit-btn { width: 100%; justify-content: center; }
        .file-item { flex-direction: column; align-items: flex-start; gap: 1rem; }
        .file-actions { width: 100%; justify-content: space-between; }
        .dropzone { padding: 1.5rem 1rem; }
        .toast-container { bottom: 16px; right: 16px; left: 16px; }
        .toast { width: 100%; box-sizing: border-box; justify-content: center; }
    }
</style>
