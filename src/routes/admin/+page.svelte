<script>
    import { enhance } from '$app/forms';
    
    let { form } = $props();
    let isSubmitting = false;
</script>

<div class="admin-layout" style="--brand-color: #171717;">
    <section class="admin-panel fade-in-up">
        <div class="panel-header">
            <span class="brand-mark">Mise Admin</span>
            <a href="/dashboard" class="back-link">Return to Dashboard</a>
        </div>
        
        <h2>Provision New Workspace</h2>
        <p class="subtitle">Deploy a secure client environment.</p>

        <form method="POST" action="?/create" class="provision-form" use:enhance={() => {
            isSubmitting = true;
            return async ({ update }) => {
                await update();
                isSubmitting = false;
            };
        }}>
            {#if form?.error}
                <div class="error-banner">{form.error}</div>
            {/if}

            <div class="input-group">
                <label for="project_name">Workspace Name</label>
                <input type="text" id="project_name" name="project_name" placeholder="e.g., Acme Corp Implementation" required disabled={isSubmitting} />
            </div>

            <div class="input-group">
                <label for="client_email">Client Email (Optional)</label>
                <input type="email" id="client_email" name="client_email" placeholder="client@company.com" disabled={isSubmitting} />
            </div>

            <div class="input-group">
                <label for="brand_color">Brand Color (Hex)</label>
                <input type="color" id="brand_color" name="brand_color" value="#171717" disabled={isSubmitting} />
            </div>

            <div class="input-group">
                <label for="logo_url">Client Logo URL (Optional)</label>
                <input type="url" id="logo_url" name="logo_url" placeholder="https://..." disabled={isSubmitting} />
            </div>

            <button type="submit" class="submit-btn" disabled={isSubmitting}>
                {#if isSubmitting}
                    <span class="spinner"></span> Provisioning...
                {:else}
                    Create Workspace
                {/if}
            </button>
        </form>
    </section>
</div>

<style>
    .admin-layout { min-height: 100vh; display: flex; align-items: center; justify-content: center; background: radial-gradient(circle at top, #171717 0%, #0A0A0A 60%); padding: 2rem; }
    .admin-panel { background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 16px; padding: 2.5rem; width: 100%; max-width: 500px; }
    .fade-in-up { animation: fadeInUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
    @keyframes fadeInUp { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }

    .panel-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 2rem; }
    .brand-mark { font-weight: 700; font-size: 1.125rem; color: var(--brand-color); letter-spacing: -0.01em; }
    .back-link { font-size: 0.8125rem; color: #A3A3A3; text-decoration: none; transition: color 0.2s; }
    .back-link:hover { color: #FFFFFF; }

    h2 { font-size: 1.5rem; margin: 0 0 0.25rem 0; color: #FFFFFF; letter-spacing: -0.02em; }
    .subtitle { font-size: 0.875rem; color: #A3A3A3; margin: 0 0 2rem 0; }

    .provision-form { display: flex; flex-direction: column; gap: 1.5rem; }
    .input-group { display: flex; flex-direction: column; gap: 0.5rem; }
    label { font-size: 0.8125rem; font-weight: 500; color: #FFFFFF; }
    input { background: #171717; border: 1px solid #333; border-radius: 8px; padding: 0.6rem 1rem; font-size: 0.875rem; outline: none; transition: border-color 0.2s, box-shadow 0.2s; color: #FFFFFF; }
    input:focus { border-color: #FFFFFF; box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.15); }
    input:disabled { background: #1a1a1a; color: #525252; cursor: not-allowed; }

    .submit-btn { display: flex; align-items: center; justify-content: center; gap: 0.5rem; background: var(--brand-color); color: white; border: none; padding: 0.75rem; border-radius: 8px; font-size: 0.875rem; font-weight: 500; cursor: pointer; transition: filter 0.2s; margin-top: 0.5rem; }
    .submit-btn:hover:not(:disabled) { filter: brightness(1.15); }
    .submit-btn:disabled { background: #262626; color: #525252; cursor: not-allowed; }

    @keyframes spin { to { transform: rotate(360deg); } }
    .spinner { width: 14px; height: 14px; border: 2px solid #FFFFFF; border-top-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; }
    .error-banner { background: rgba(220, 38, 38, 0.15); color: #F87171; padding: 0.75rem; border-radius: 6px; font-size: 0.875rem; border: 1px solid rgba(220, 38, 38, 0.2); }

    @media (max-width: 768px) {
        .admin-layout, .admin-panel { padding: 1rem; }
        .admin-panel { padding: 1.5rem; }
        .panel-header { flex-direction: column; align-items: flex-start; gap: 0.5rem; }
    }
</style>