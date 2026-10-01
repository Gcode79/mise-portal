<script>
    import { enhance } from '$app/forms';
    import { inkForBrand } from '$lib/contrast.js';
    import NavBar from '$lib/components/NavBar.svelte';
    let { data, form } = $props();
    let isSubmitting = $state(false);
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
            {#if form?.error}<div class="error-banner">{form.error}</div>{/if}

            <div class="input-group">
                <label>Project Name</label>
                <input type="text" name="project_name" value={data.project.project_name} required />
            </div>
            <div class="input-group">
                <label>Client Email</label>
                <input type="email" name="client_email" value={data.project.client_email || ''} />
            </div>
            <div class="input-group">
                <label>Brand Color</label>
                <input type="color" name="brand_color" value={data.project.brand_color} />
            </div>
            <div class="input-group">
                <label>Logo URL</label>
                <input type="url" name="logo_url" value={data.project.logo_url || ''} />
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
</div>

<style>
    .admin-layout { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 2rem; }
    .admin-panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 2.5rem; width: 100%; max-width: 500px; }
    .panel-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 2rem; }
    .brand-mark { font-weight: 700; color: var(--brand-color); }
    h2 { font-size: 1.5rem; margin: 0 0 1.5rem; color: var(--ink); }
    .provision-form { display: flex; flex-direction: column; gap: 1.5rem; }
    .input-group { display: flex; flex-direction: column; gap: 0.5rem; }
    label { font-size: 0.8125rem; font-weight: 500; color: var(--ink); }
    label .hint { font-weight: 400; color: var(--ink-4); }
    input { background: var(--bg-raise); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.6rem 1rem; color: var(--ink); transition: border-color var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); }
    input:hover { border-color: var(--border-2); }
    input:focus-visible { border-color: var(--border-2); box-shadow: var(--focus-ring); outline: none; }
    .submit-btn { background: var(--brand-color); color: var(--brand-ink); border: none; padding: 0.75rem; border-radius: var(--radius-control); cursor: pointer; transition: filter var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); }
    .submit-btn:hover:not(:disabled) { filter: brightness(1.08); }
    .submit-btn:active:not(:disabled) { transform: scale(0.97); }
    .submit-btn:focus-visible { box-shadow: var(--focus-ring); outline: none; }
    .error-banner { background: var(--err-quiet); color: var(--err); padding: 0.75rem; border-radius: var(--radius-control); border: 1px solid var(--err-line); }
</style>
