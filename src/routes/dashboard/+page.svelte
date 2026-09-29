<script>
    import { PLANS } from '$lib/pricing.js';
    import { studioWriteAccess, GRACE_PERIOD_DAYS } from '$lib/subscription.js';

    let { data, form } = $props();
    let { user, role, userProfile, projects, activities, ownedProjectCount } = $derived(data);
    let isAdmin = $derived(role === 'admin');
    let isAgency = $derived(role === 'admin' || role === 'agency');
    // First run: an agency or admin account that owns no projects yet. The
    // settings cards still render — only the workspace card is replaced.
    let isFirstRun = $derived(isAgency && (ownedProjectCount ?? 0) === 0);
    let isActive = $derived(userProfile?.subscription_status === 'active');
    let planName = $derived(userProfile?.plan && PLANS[userProfile.plan] ? PLANS[userProfile.plan].name : null);
    // Subscription enforcement state: drives the grace banner and read-only notice.
    let access = $derived(
        studioWriteAccess({
            role,
            subscription_status: userProfile?.subscription_status,
            subscription_past_due_since: userProfile?.subscription_past_due_since
        })
    );
    let subtitle = $derived(
        role === 'admin' ? 'Platform overview across all agencies.'
        : role === 'agency' ? 'Your agency workspace overview.'
        : 'Your project overview.'
    );

    const formatDate = (dateString) => {
        return new Date(dateString).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };

    const formatTimeAgo = (dateString) => {
        const now = new Date();
        const date = new Date(dateString);
        const seconds = Math.floor((now - date) / 1000);
        if (seconds < 60) return 'just now';
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return `${minutes}m ago`;
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return `${hours}h ago`;
        const days = Math.floor(hours / 24);
        return `${days}d ago`;
    };
</script>

<div class="app-layout">
    <div class="background-mesh"></div>
    <header class="glass-nav">
        <div class="nav-content">
            <div class="brand-cluster">
                <div class="brand-logo"></div>
                <span class="brand-mark">Mise Portal</span>
            </div>
            <div class="user-controls">
                {#if role !== 'client'}
                    <a href="/dashboard/new" class="admin-link">New project</a>
                    <a href="/settings" class="admin-link">Settings</a>
                {/if}
                <span class="user-email">{user?.email}</span>
                <form action="/?/logout" method="POST">
                    <button class="logout-btn">Log out</button>
                </form>
            </div>
        </div>
    </header>

    <main class="main-content fade-in-up">
        <section class="welcome-header">
            <div class="welcome-text">
                <h1>Welcome back</h1>
                <p class="welcome-subtitle">{subtitle}</p>
            </div>
            <div class="status-badge {isActive ? 'active' : 'inactive'}">
                <span class="badge-dot"></span>
                {isActive ? `Active${planName ? ` — ${planName}` : ''}` : 'Not subscribed'}
            </div>
        </section>

        {#if isAgency && !access.allowed}
            <div class="billing-banner billing-banner-locked">
                <div>
                    <strong>Your studio is read-only.</strong>
                    <span>{access.message}</span>
                </div>
                <a href="/settings" class="btn-secondary">Fix billing</a>
            </div>
        {:else if isAgency && access.status === 'past_due' && access.graceDaysLeft != null}
            <div class="billing-banner billing-banner-warning">
                <div>
                    <strong>Your last payment failed.</strong>
                    <span>Update your payment method within {access.graceDaysLeft} {access.graceDaysLeft === 1 ? 'day' : 'days'} to avoid interruption.</span>
                </div>
                <a href="/settings" class="btn-secondary">Update payment</a>
            </div>
        {/if}

        <div class="dashboard-grid">
            <section class="card workspace-status">
                <div class="card-head">
                    <h2>Active Project</h2>
                </div>
                <div class="card-body">
                    {#if projects.length > 0}
                        <div class="workspace-info">
                            <div class="workspace-name">{projects[0].project_name}</div>
                            <div class="workspace-meta">
                                <span class="meta-item">
                                    <span class="meta-dot active"></span>
                                    {projects[0].status}
                                </span>
                                <span class="meta-item">Deployed {formatDate(projects[0].created_at)}</span>
                            </div>
                        </div>
                        <div class="quick-nav">
                            <a href="/dashboard/{projects[0].id}" class="quick-nav-link">
                                Open Project <span class="arrow">&rarr;</span>
                            </a>
                        </div>
                    {:else if isFirstRun}
                        <div class="first-run">
                            <h3>Create your first project</h3>
                            <p>
                                A project is a private workspace for one client. Add the client's
                                email and they'll see only their own work when they sign in.
                            </p>
                            <ol class="first-run-steps">
                                <li>Name the project and add the client's email.</li>
                                <li>Share the workspace link so they can sign in.</li>
                                <li>Upload files and collect approvals in one place.</li>
                            </ol>
                            <a href="/dashboard/new" class="btn-primary first-run-cta">
                                Create your first project
                            </a>
                        </div>
                    {:else}
                        <p class="empty-note">
                            {#if activities.length > 0}
                                No active project right now — create one to get started.
                            {:else}
                                No active project yet.
                            {/if}
                        </p>
                    {/if}
                </div>
            </section>

            <section class="card billing-shortcut">
                <div class="card-head">
                    <h2>Retainer & Billing</h2>
                </div>
                <div class="card-body">
                    <div class="billing-info">
                        <div class="billing-row">
                            <span class="billing-label">Plan</span>
                            <span class="billing-value">{planName ?? '—'}</span>
                        </div>
                        <div class="billing-row">
                            <span class="billing-label">Status</span>
                            <span class="billing-value status-{isActive ? 'active' : 'inactive'}">
                                {isActive ? 'Active' : 'Inactive'}
                            </span>
                        </div>
                    </div>
                    <div class="billing-actions">
                        {#if role !== 'client'}
                            <a href="/settings" class="btn-secondary">Manage Settings</a>
                            <form action="?/customerPortal" method="POST">
                                <button type="submit" class="btn-primary">Manage Billing</button>
                            </form>
                        {/if}
                        {#if form?.error}
                            <p class="form-error">{form.error}</p>
                        {/if}
                    </div>
                </div>
            </section>

            <section class="card activity-log">
                <div class="card-head">
                    <h2>Recent Activity</h2>
                </div>
                <div class="card-body">
                    {#if activities.length > 0}
                        <div class="timeline">
                            {#each activities as activity}
                                <div class="timeline-item">
                                    <div class="timeline-marker"></div>
                                    <div class="timeline-content">
                                        <p class="timeline-desc">{activity.description}</p>
                                        <span class="timeline-time">{formatTimeAgo(activity.created_at)}</span>
                                    </div>
                                </div>
                            {/each}
                        </div>
                    {:else}
                        <p class="empty-note">No recent activity.</p>
                    {/if}
                </div>
            </section>
        </div>
    </main>
</div>

<style>
    .app-layout { min-height: 100vh; position: relative; overflow: hidden; }

    .background-mesh {
        position: absolute; top: 0; left: 0; width: 100%; height: 500px;
        background: radial-gradient(circle at 50% 0%, rgba(255,255,255,0.03) 0%, rgba(10,10,10,0) 100%);
        z-index: -1;
    }

    .glass-nav {
        position: sticky; top: 0; z-index: 50;
        background: rgba(255, 255, 255, 0.03);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border-bottom: 1px solid rgba(255,255,255,0.08);
        padding: 1rem 2rem;
    }

    .nav-content { max-width: 1200px; margin: 0 auto; display: flex; justify-content: space-between; align-items: center; }

    .brand-cluster { display: flex; align-items: center; gap: 0.75rem; }
    .brand-logo { width: 24px; height: 24px; background: linear-gradient(135deg, #404040 0%, #737373 100%); border-radius: 6px; }
    .brand-mark { font-weight: 600; font-size: 1rem; letter-spacing: -0.01em; color: rgba(255,255,255,0.92); }

    .user-controls { display: flex; align-items: center; gap: 1.5rem; font-size: 0.875rem; }
    .user-email { color: rgba(255,255,255,0.60); font-weight: 500; }
    .admin-link { color: rgba(255,255,255,0.60); text-decoration: none; font-weight: 500; font-size: 0.875rem; transition: color 0.2s; }
    .admin-link:hover { color: rgba(255,255,255,0.92); }
    .logout-btn { background: none; border: none; color: rgba(255,255,255,0.60); font-weight: 500; cursor: pointer; transition: color 0.2s; }
    .logout-btn:hover { color: rgba(255,255,255,0.92); }

    .main-content { max-width: 1200px; margin: 0 auto; padding: 3rem 2rem; }
    .fade-in-up { animation: fadeInUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
    @keyframes fadeInUp {
        from { opacity: 0; transform: translateY(16px); }
        to { opacity: 1; transform: translateY(0); }
    }

    .welcome-header {
        display: flex; justify-content: space-between; align-items: center;
        margin-bottom: 2.5rem; padding-bottom: 2rem;
        border-bottom: 1px solid rgba(255,255,255,0.08);
    }
    .welcome-header h1 { font-size: 2rem; font-weight: 600; letter-spacing: -0.03em; margin: 0 0 0.25rem 0; color: rgba(255,255,255,0.92); }
    .welcome-subtitle { color: rgba(255,255,255,0.60); margin: 0; font-size: 1rem; }

    .status-badge {
        display: flex; align-items: center; gap: 0.5rem;
        padding: 0.5rem 1rem; border-radius: 9999px;
        font-size: 0.8125rem; font-weight: 500;
        border: 1px solid rgba(255,255,255,0.10);
    }
    .status-badge.active { background: rgba(22, 163, 74, 0.15); color: #4ADE80; border-color: rgba(22, 163, 74, 0.30); }
    .status-badge.inactive { background: rgba(255,255,255,0.05); color: rgba(255,255,255,0.60); }
    .badge-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }

    .billing-banner {
        display: flex; align-items: center; justify-content: space-between; gap: 1rem;
        padding: 1rem 1.25rem; border-radius: 12px; margin-bottom: 1.5rem;
        font-size: 0.875rem; border: 1px solid;
    }
    .billing-banner strong { display: block; margin-bottom: 0.15rem; color: #FFFFFF; }
    .billing-banner span { color: rgba(255,255,255,0.70); }
    .billing-banner-warning { background: rgba(251, 191, 36, 0.08); border-color: rgba(251, 191, 36, 0.30); }
    .billing-banner-locked { background: rgba(220, 38, 38, 0.08); border-color: rgba(220, 38, 38, 0.30); }
    .billing-banner .btn-secondary { flex-shrink: 0; }

    .dashboard-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.5rem; }
    @media (max-width: 1024px) { .dashboard-grid { grid-template-columns: 1fr; } }
    @media (max-width: 768px) { .main-content { padding: 1.5rem; } .welcome-header { flex-direction: column; align-items: flex-start; gap: 1rem; } }

    .card {
        background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08);
        border-radius: 16px; padding: 1.5rem; display: flex; flex-direction: column;
        transition: border-color 0.3s ease;
    }
    .card:hover { border-color: rgba(255,255,255,0.15); }

    .card-head { margin-bottom: 1.25rem; }
    .card-head h2 { font-size: 1rem; font-weight: 600; margin: 0; color: rgba(255,255,255,0.92); letter-spacing: -0.01em; }

    .workspace-info { margin-bottom: 1.5rem; }
    .workspace-name { font-size: 1.25rem; font-weight: 600; color: rgba(255,255,255,0.92); margin-bottom: 0.5rem; letter-spacing: -0.01em; }
    .workspace-meta { display: flex; flex-direction: column; gap: 0.375rem; }
    .meta-item { font-size: 0.8125rem; color: rgba(255,255,255,0.60); display: flex; align-items: center; gap: 0.375rem; }
    .meta-dot { width: 6px; height: 6px; border-radius: 50%; }
    .meta-dot.active { background: #10B981; box-shadow: 0 0 8px rgba(16, 185, 129, 0.4); }

    .quick-nav { margin-top: auto; }
    .quick-nav-link { font-size: 0.875rem; font-weight: 500; color: #EA580C; text-decoration: none; display: inline-flex; align-items: center; gap: 0.25rem; transition: color 0.2s; }
    .quick-nav-link:hover { color: #F97316; }
    .arrow { transition: transform 0.2s; }
    .quick-nav-link:hover .arrow { transform: translateX(4px); }

    .billing-info { margin-bottom: 1.5rem; display: flex; flex-direction: column; gap: 0.75rem; }
    .billing-row { display: flex; justify-content: space-between; align-items: center; }
    .billing-label { font-size: 0.8125rem; color: rgba(255,255,255,0.60); }
    .billing-value { font-size: 0.875rem; font-weight: 500; color: rgba(255,255,255,0.92); }
    .billing-value.status-active { color: #4ADE80; }
    .billing-value.status-inactive { color: rgba(255,255,255,0.60); }

    .billing-actions { display: flex; flex-direction: column; gap: 0.75rem; margin-top: auto; }
    .form-error { color: #F87171; font-size: 0.8125rem; margin: 0; }
    .btn-secondary {
        display: inline-flex; justify-content: center; align-items: center;
        background: rgba(255,255,255,0.08); color: #FFFFFF; text-decoration: none;
        padding: 0.625rem 1rem; border-radius: 8px; font-size: 0.875rem; font-weight: 500;
        border: 1px solid rgba(255,255,255,0.10); transition: background 0.2s, border-color 0.2s;
    }
    .btn-secondary:hover { background: rgba(255,255,255,0.12); border-color: rgba(255,255,255,0.20); }
    .btn-primary {
        display: inline-flex; justify-content: center; align-items: center;
        background: #EA580C; color: #FFFFFF; text-decoration: none; border: none;
        padding: 0.625rem 1rem; border-radius: 8px; font-size: 0.875rem; font-weight: 500;
        cursor: pointer; transition: background 0.2s, transform 0.2s; width: 100%;
    }
    .btn-primary:hover { background: #C2410C; transform: scale(1.02); }
    .btn-primary:focus { outline: none; box-shadow: 0 0 0 2px rgba(234, 88, 12, 0.2); }

    .timeline { display: flex; flex-direction: column; gap: 1rem; max-height: 320px; overflow-y: auto; }
    .timeline-item { display: flex; gap: 0.75rem; align-items: flex-start; }
    .timeline-marker { width: 8px; height: 8px; border-radius: 50%; background: #EA580C; margin-top: 0.375rem; flex-shrink: 0; }
    .timeline-content { flex: 1; min-width: 0; }
    .timeline-desc { font-size: 0.8125rem; color: rgba(255,255,255,0.92); margin: 0 0 0.125rem 0; line-height: 1.5; }
    .timeline-time { font-size: 0.75rem; color: rgba(255,255,255,0.40); }

    .empty-note { font-size: 0.875rem; color: rgba(255,255,255,0.60); margin: 0; }

    .first-run { display: flex; flex-direction: column; align-items: flex-start; gap: 0.875rem; }
    .first-run h3 { font-size: 1.0625rem; font-weight: 600; color: rgba(255,255,255,0.92); margin: 0; letter-spacing: -0.01em; }
    .first-run p { font-size: 0.875rem; color: rgba(255,255,255,0.60); margin: 0; line-height: 1.6; }
    .first-run-steps { margin: 0; padding-left: 1.125rem; display: flex; flex-direction: column; gap: 0.375rem; }
    .first-run-steps li { font-size: 0.8125rem; color: rgba(255,255,255,0.60); line-height: 1.5; }
    .first-run-steps li::marker { color: rgba(255,255,255,0.32); }
    .first-run-cta { width: auto; margin-top: 0.25rem; }
</style>
