<script>
    import { enhance } from '$app/forms';
    import { inkForBrand } from '$lib/contrast.js';
    import NavBar from '$lib/components/NavBar.svelte';
    let { data, form } = $props();
    let isSubmitting = $state(false);
    let confirmingDelete = $state(false);
    let confirmName = $state('');
    let isDeleting = $state(false);

    const expectedName = $derived((data.project.project_name || '').trim());
    const deleteReady = $derived(confirmName.trim() === expectedName && expectedName !== '');

    function cancelDelete() {
        confirmingDelete = false;
        confirmName = '';
    }
</script>

<svelte:head>
    <title>Project settings — Mise Portal</title>
</svelte:head>

<NavBar
    brandName={data.project.project_name || 'Mise Portal'}
    backHref="/dashboard/{data.project.id}"
    backLabel="Back to Project"
    userEmail={data.userEmail ?? ''}
/>

<div class="admin-layout" style="--brand-color: {data.project.brand_color}; --brand-ink: {inkForBrand(data.project.brand_color)};">
    <section class="admin-panel fade-in-up">
        <div class="panel-header">
            <span class="brand-mark">Project Settings</span>
        </div>
        
        <h2>Edit Configuration</h2>
        <form method="POST" action="?/updateProject" class="provision-form" use:enhance={() => {
            isSubmitting = true;
            return async ({ update }) => { await update(); isSubmitting = false; };
        }}>
            {#if form?.error && !form?.deleteProject}<div class="error-banner">{form.error}</div>{/if}

            <div class="input-group">
                <label>Project Name
                <input type="text" name="project_name" value={data.project.project_name} required />
                </label>
            </div>
            <div class="input-group">
                <label>Client Email
                <input type="email" name="client_email" value={data.project.client_email || ''} />
                </label>
            </div>
            <div class="input-group">
                <label>Brand Color
                <input type="color" name="brand_color" value={data.project.brand_color} />
                </label>
            </div>
            <div class="input-group">
                <label>Logo URL
                <input type="url" name="logo_url" value={data.project.logo_url || ''} />
                </label>
            </div>
            <div class="input-group">
                <label for="booking_url">Booking link <span class="hint">(Calendly / Cal.com URL)</span></label>
                <input
                    type="url"
                    id="booking_url"
                    name="booking_url"
                    value={data.project.booking_url || ''}
                    placeholder="https://calendly.com/yourstudio/intro"
                />
            </div>

            <button type="submit" class="submit-btn" disabled={isSubmitting}>
                {isSubmitting ? 'Saving...' : 'Save Changes'}
            </button>
        </form>
    </section>

    <section class="admin-panel danger-panel">
        <div class="panel-header">
            <span class="brand-mark danger-mark">Danger zone</span>
        </div>

        {#if !confirmingDelete}
            <p class="danger-desc">
                Deleting a project is permanent. It removes the client portal, vault files,
                invoices, contracts, retainers and intake records. Projects with paid
                invoices can't be deleted — archive those instead.
            </p>
            <button type="button" class="delete-btn" onclick={() => (confirmingDelete = true)}>
                Delete project
            </button>
        {:else}
            <p class="danger-desc">
                This can't be undone. Type <strong>{expectedName}</strong> below to confirm.
            </p>
            <form method="POST" action="?/deleteProject" class="provision-form" use:enhance={() => {
                isDeleting = true;
                return async ({ update }) => { await update(); isDeleting = false; };
            }}>
                {#if form?.deleteProject && form?.error}<div class="error-banner">{form.error}</div>{/if}

                <div class="input-group">
                    <label for="confirm_name">Project name</label>
                    <input
                        type="text"
                        id="confirm_name"
                        name="confirm_name"
                        bind:value={confirmName}
                        placeholder={expectedName}
                        autocomplete="off"
                    />
                </div>

                <div class="danger-actions">
                    <button type="submit" class="delete-confirm-btn" disabled={isDeleting || !deleteReady}>
                        {isDeleting ? 'Deleting...' : 'Permanently delete'}
                    </button>
                    <button type="button" class="cancel-btn" onclick={cancelDelete}>Cancel</button>
                </div>
            </form>
        {/if}
    </section>
</div>

<style>
    .admin-layout { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.5rem; padding: 2rem; }
    .admin-panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 2.5rem; width: 100%; max-width: 500px; }
    .panel-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 2rem; }
    .brand-mark { font-weight: 700; color: var(--brand-color); }
    h2 { font-size: var(--text-2xl); margin: 0 0 1.5rem; color: var(--ink); }
    .provision-form { display: flex; flex-direction: column; gap: 1.5rem; }
    .input-group { display: flex; flex-direction: column; gap: 0.5rem; }
    label { font-size: var(--text-sm); font-weight: 500; color: var(--ink); }
    label .hint { font-weight: 400; color: var(--ink-4); }
    input { background: var(--bg-raise); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.6rem 1rem; color: var(--ink); transition: border-color var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); }
    input:hover { border-color: var(--border-2); }
    input:focus-visible { border-color: var(--border-2); box-shadow: var(--focus-ring); outline: none; }
    .submit-btn { background: var(--brand-color); color: var(--brand-ink); border: none; padding: 0.75rem; border-radius: var(--radius-control); cursor: pointer; transition: filter var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); }
    .submit-btn:hover:not(:disabled) { filter: brightness(1.08); }
    .submit-btn:active:not(:disabled) { transform: scale(0.97); }
    .submit-btn:focus-visible { box-shadow: var(--focus-ring); outline: none; }
    .error-banner { background: var(--err-quiet); color: var(--err); padding: 0.75rem; border-radius: var(--radius-control); border: 1px solid var(--err-line); }
    .danger-panel { border-color: var(--err-line); }
    .danger-mark { color: var(--err); }
    .danger-desc { font-size: var(--text-md); color: var(--ink-3); margin: 0 0 1.25rem; line-height: 1.5; }
    .danger-desc strong { color: var(--ink); }
    .delete-btn { background: transparent; color: var(--err); border: 1px solid var(--err-line); padding: 0.75rem; border-radius: var(--radius-control); cursor: pointer; transition: filter var(--dur-press) var(--ease-out), background var(--dur-press) var(--ease-out); }
    .delete-btn:hover { filter: brightness(1.1); background: var(--err-quiet); }
    .delete-btn:active { transform: scale(0.97); }
    .delete-confirm-btn { background: var(--err); color: #fff; border: none; padding: 0.75rem 1.25rem; border-radius: var(--radius-control); cursor: pointer; flex: 1; transition: filter var(--dur-press) var(--ease-out); }
    .delete-confirm-btn:hover:not(:disabled) { filter: brightness(1.08); }
    .delete-confirm-btn:active:not(:disabled) { transform: scale(0.97); }
    .delete-confirm-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .cancel-btn { background: transparent; color: var(--ink); border: 1px solid var(--border); padding: 0.75rem 1.25rem; border-radius: var(--radius-control); cursor: pointer; transition: filter var(--dur-press) var(--ease-out); }
    .cancel-btn:hover { filter: brightness(1.1); }
    .cancel-btn:active { transform: scale(0.97); }
    .danger-actions { display: flex; gap: 0.75rem; }
</style>
