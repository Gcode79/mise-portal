<script>
    import { enhance } from '$app/forms';

    let { data, form } = $props();
    let isSubmitting = $state(false);
</script>

<div class="new-project-layout">
    <section class="panel fade-in-up">
        <div class="panel-header">
            <span class="brand-mark">Mise</span>
            <a href="/dashboard" class="back-link">Back to dashboard</a>
        </div>

        <h2>New project</h2>
        <p class="subtitle">
            A project is a private workspace for one client. They'll see only their own
            files and approvals.
        </p>

        <form method="POST" action="?/create" class="project-form" use:enhance={() => {
            isSubmitting = true;
            return async ({ update }) => {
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
                    <input
                        type="color"
                        id="brand_color"
                        name="brand_color"
                        value={form?.brand_color ?? '#171717'}
                        disabled={isSubmitting}
                    />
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
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 2.5rem; width: 100%; max-width: 520px; }
    .fade-in-up { animation: fadeInUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
    @keyframes fadeInUp { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }

    .panel-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 2rem; }
    .brand-mark { font-weight: 700; font-size: 1.125rem; letter-spacing: -0.01em; color: var(--ink); }
    .back-link { font-size: 0.8125rem; color: var(--ink-3); text-decoration: none; transition: color 0.2s; }
    .back-link:hover { color: var(--ink); }

    h2 { font-size: 1.5rem; margin: 0 0 0.375rem 0; color: var(--ink); letter-spacing: -0.02em; }
    .subtitle { font-size: 0.875rem; color: var(--ink-3); margin: 0 0 2rem 0; line-height: 1.6; }

    .project-form { display: flex; flex-direction: column; gap: 1.25rem; }
    .input-group { display: flex; flex-direction: column; gap: 0.5rem; }
    .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    @media (max-width: 560px) { .field-row { grid-template-columns: 1fr; } }

    label { font-size: 0.8125rem; font-weight: 500; color: var(--ink); }
    .optional { font-weight: 400; color: var(--ink-4); font-size: 0.75rem; }
    .hint { font-size: 0.75rem; color: var(--ink-4); margin: 0; line-height: 1.5; }

    input { background: var(--bg-raise); border: 1px solid var(--border-2); border-radius: 8px; padding: 0.6rem 1rem; font-size: 0.875rem; outline: none; transition: border-color 0.2s, box-shadow 0.2s; color: var(--ink); width: 100%; }
    input:focus { border-color: var(--border-2); box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.35); }
    input:disabled { background: var(--surface-2); color: var(--ink-4); cursor: not-allowed; }
    input[type="color"] { padding: 0.25rem; height: 2.5rem; cursor: pointer; }

    .submit-btn { display: flex; align-items: center; justify-content: center; gap: 0.5rem; background: linear-gradient(135deg, #7DD3FC, #6366F1); color: #06121f; border: none; padding: 0.75rem; border-radius: 8px; font-size: 0.875rem; font-weight: 500; cursor: pointer; transition: background 0.2s; margin-top: 0.25rem; }
    .submit-btn:hover:not(:disabled) { filter: brightness(1.08); }
    .submit-btn:disabled { background: #7C2D12; cursor: not-allowed; }

    .error-banner { background: rgba(220,38,38,0.15); color: #F87171; padding: 0.75rem; border-radius: 6px; font-size: 0.875rem; border: 1px solid rgba(220,38,38,0.2); }

    @keyframes spin { to { transform: rotate(360deg); } }
    .spinner { width: 14px; height: 14px; border: 2px solid var(--border-2); border-top-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; }
</style>
