<script>
    import { enhance } from '$app/forms';
    import { untrack } from 'svelte';
    import { track } from '$lib/track.js';

    let { data, form } = $props();
    let isSubmitting = $state(false);
    let brandColor = $state(untrack(() => form?.brand_color ?? '#171717'));
</script>

<svelte:head>
    <title>New project — Mise Portal</title>
</svelte:head>

<div class="new-project-layout">
    <section class="panel fade-in-up">
        <div class="panel-header">
            <span class="brand-mark">Mise</span>
            <a href="/dashboard" class="back-link">Back to dashboard</a>
        </div>

        <h1>New project</h1>
        <p class="subtitle">
            A project is a private workspace for one client. They'll see only their own
            files and approvals.
        </p>

        <form method="POST" action="?/create" class="project-form" use:enhance={() => {
            isSubmitting = true;
            return async ({ result, update }) => {
                // prd_project_created (INSTRUMENTATION.md §2.3): the
                // create action answers success with a redirect to the
                // new project — that redirect IS the success signal.
                if (result.type === 'redirect') {
                    track('prd_project_created', { studio_id: data.user?.id });
                }
                await update();
                isSubmitting = false;
            };
        }}>
            {#if form?.error}
                <div class="error-banner" role="alert">{form.error}</div>
            {/if}

            <div class="input-group">
                <label for="project_name">Project name</label>
                <input
                    type="text"
                    id="project_name"
                    name="project_name"
                    placeholder="e.g., Northwind rebrand"
                    value={form?.project_name ?? ''}
                    required
                    disabled={isSubmitting}
                />
            </div>

            <div class="input-group">
                <label for="client_email">Client email</label>
                <input
                    type="email"
                    id="client_email"
                    name="client_email"
                    placeholder="client@company.com"
                    value={form?.client_email ?? ''}
                    required
                    disabled={isSubmitting}
                />
                <p class="hint">
                    This is how they get in. When they sign in with this address, the
                    project appears in their portal — nobody else can see it.
                </p>
            </div>

            <div class="field-row">
                <div class="input-group">
                    <label for="brand_color">Brand color</label>
                    <div class="color-input-row">
                        <input
                            type="color"
                            id="brand_color"
                            name="brand_color"
                            bind:value={brandColor}
                            disabled={isSubmitting}
                        />
                        <input
                            type="text"
                            name="brand_color_text"
                            bind:value={brandColor}
                            placeholder="#171717"
                            disabled={isSubmitting}
                        />
                    </div>
                </div>

                <div class="input-group">
                    <label for="logo_url">Logo URL <span class="optional">Optional</span></label>
                    <input
                        type="url"
                        id="logo_url"
                        name="logo_url"
                        placeholder="https://..."
                        value={form?.logo_url ?? ''}
                        disabled={isSubmitting}
                    />
                </div>
            </div>

            <button type="submit" class="submit-btn" disabled={isSubmitting}>
                {#if isSubmitting}
                    <span class="spinner"></span> Creating...
                {:else}
                    Create project
                {/if}
            </button>
        </form>
    </section>
</div>

<style>
    .new-project-layout { min-height: 100vh; display: flex; align-items: center; justify-content: center; background: var(--bg); padding: 2rem; }
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 2.5rem; width: 100%; max-width: 520px; }
    .fade-in-up { animation: fadeInUp var(--dur-modal) var(--ease-out) forwards; }
    @keyframes fadeInUp { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }

    .panel-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 2rem; }
    .brand-mark { font-weight: 700; font-size: var(--text-2lg); letter-spacing: -0.01em; color: var(--ink); }
    .back-link { font-size: var(--text-sm); color: var(--ink-3); text-decoration: none; transition: color var(--dur-press) var(--ease-out); }
    .back-link:hover { color: var(--ink); }
    .back-link:focus-visible { box-shadow: var(--focus-ring); outline: none; border-radius: var(--radius-control); }

    h1 { font-size: var(--text-2xl); margin: 0 0 0.375rem 0; color: var(--ink); letter-spacing: -0.02em; }
    .subtitle { font-size: var(--text-md); color: var(--ink-3); margin: 0 0 2rem 0; line-height: 1.6; }

    .project-form { display: flex; flex-direction: column; gap: 1.25rem; }
    .input-group { display: flex; flex-direction: column; gap: 0.5rem; }
    .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    @media (max-width: 560px) { .field-row { grid-template-columns: 1fr; } }

    label { font-size: var(--text-sm); font-weight: 500; color: var(--ink); }
    .optional { font-weight: 400; color: var(--ink-4); font-size: var(--text-xs); }
    .hint { font-size: var(--text-xs); color: var(--ink-4); margin: 0; line-height: 1.5; }

    input { background: var(--bg-raise); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.6rem 1rem; font-size: var(--text-md); outline: none; transition: border-color var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); color: var(--ink); width: 100%; }
    input:hover:not(:disabled) { border-color: var(--border-2); }
    input:focus-visible { border-color: var(--border-2); box-shadow: var(--focus-ring); }
    input:disabled { background: var(--surface-2); color: var(--ink-4); cursor: not-allowed; }
    input[type="color"] { padding: 0.25rem; height: 2.5rem; cursor: pointer; }
    .color-input-row { display: flex; gap: 0.5rem; align-items: center; }
    .color-input-row input[type="color"] { flex: 0 0 3.25rem; }
    .color-input-row input[type="text"] { flex: 1; min-width: 0; }

    .submit-btn { display: flex; align-items: center; justify-content: center; gap: 0.5rem; background: var(--accent); color: var(--bg); border: none; padding: 0.75rem; border-radius: var(--radius-control); font-size: var(--text-md); font-weight: 600; cursor: pointer; transition: filter var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); margin-top: 0.25rem; }
    .submit-btn:hover:not(:disabled) { filter: brightness(1.08); }
    .submit-btn:active:not(:disabled) { transform: scale(0.97); }
    .submit-btn:focus-visible { box-shadow: var(--focus-ring); outline: none; }
    .submit-btn:disabled { background: var(--surface-3); color: var(--ink-4); cursor: not-allowed; }

    .error-banner { background: var(--err-quiet); color: var(--err); padding: 0.75rem; border-radius: var(--radius-control); font-size: var(--text-md); border: 1px solid var(--err-line); }

    @keyframes spin { to { transform: rotate(360deg); } }
    .spinner { width: 14px; height: 14px; border: 2px solid var(--border-2); border-top-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; }
</style>
