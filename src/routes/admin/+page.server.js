import { fail, redirect } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { softDeleteUser, restoreUser, purgeUser } from '$lib/accountDeletion.js';
import { PLANS } from '$lib/pricing.js';
import { previewImageCapForPlan, previewImageLabel, PLAN_VAULT_BYTES, formatBytes } from '$lib/vault.js';

export const load = async ({ locals }) => {
    const role = await getUserRole(locals.supabase, locals.user);
    requireRoles(role, [ROLE_ADMIN]);

    // Money overview: every subscriber, their active clients, and what's
    // pending — so the platform's revenue is visible in one place.
    // service_role is required: this reads across all tenants.
    const admin = getAdminClient();

    // deleted_at included: the admin sees deleted accounts too — money
    // records must stay visible regardless (policy rule 3). The column
    // only exists post-migration-030; a schema error falls back to the
    // pre-030 select instead of breaking the admin view.
    let studios = null;
    {
        const withDeleted = await admin.from('users').select('id, email, studio_name, plan, subscription_status, created_at, deleted_at').eq('role', 'agency');
        if (withDeleted.error && /deleted_at/i.test(withDeleted.error.message || '')) {
            const { data } = await admin.from('users').select('id, email, studio_name, plan, subscription_status, created_at').eq('role', 'agency');
            studios = (data || []).map((s) => ({ ...s, deleted_at: null }));
        } else if (withDeleted.error) {
            console.error('admin studios load failed:', withDeleted.error);
            studios = [];
        } else {
            studios = withDeleted.data || [];
        }
    }
    const [{ data: projects }, { data: invoices }, { data: milestones }] = await Promise.all([
        admin.from('projects').select('id, agency_id, project_name, client_email, client_id'),
        admin.from('invoices').select('id, project_id, amount_cents, status, take_rate_bps'),
        admin.from('project_milestones').select('id, project_id, title')
    ]);

    const projectAgency = new Map((projects || []).map((p) => [p.id, p.agency_id]));
    const pendingStatuses = new Set(['sent', 'overdue']);

    const rows = (studios || []).map((s) => {
        const studioProjects = (projects || []).filter((p) => p.agency_id === s.id);
        const studioProjectIds = new Set(studioProjects.map((p) => p.id));
        const studioInvoices = (invoices || []).filter((inv) => studioProjectIds.has(inv.project_id));

        const pending = studioInvoices.filter((inv) => pendingStatuses.has(inv.status));
        const paid = studioInvoices.filter((inv) => inv.status === 'paid');

        const pendingCents = pending.reduce((sum, inv) => sum + inv.amount_cents, 0);
        const paidCents = paid.reduce((sum, inv) => sum + inv.amount_cents, 0);
        const takeCents = paid.reduce(
            (sum, inv) => sum + Math.round((inv.amount_cents * (inv.take_rate_bps ?? 300)) / 10000),
            0
        );

        const planKey = s.plan && PLANS[s.plan] ? s.plan : null;
        // Owner lens: the plan is a bundle of scaled capabilities. planKey null
        // means the studio is NOT on a recognized plan - their clients silently
        // get the lowest preview rung and they contribute $0 to MRR. That is a
        // billing-integrity flag, not a display detail.
        const rungPx = previewImageCapForPlan(planKey);
        return {
            id: s.id,
            studioName: s.studio_name || s.email,
            email: s.email,
            deletedAt: s.deleted_at ?? null,
            plan: planKey ? PLANS[planKey].name : (s.plan || '—'),
            planPrice: planKey ? PLANS[planKey].price : 0,
            planUnrecognized: !planKey,
            previewRung: previewImageLabel(rungPx),
            subscriptionStatus: s.subscription_status || 'unknown',
            clientCount: studioProjects.length,
            pendingCount: pending.length,
            pendingCents,
            paidCents,
            takeCents
        };
    });

    // Most money first.
    rows.sort((a, b) => b.paidCents + b.pendingCents - (a.paidCents + a.pendingCents));

    const activeRows = rows.filter((r) => r.subscriptionStatus === 'active');
    const totals = {
        mrr: activeRows.reduce((sum, r) => sum + r.planPrice, 0),
        subscriberCount: rows.length,
        activeSubscriberCount: activeRows.length,
        clientCount: rows.reduce((sum, r) => sum + r.clientCount, 0),
        pendingCents: rows.reduce((sum, r) => sum + r.pendingCents, 0),
        pendingCount: rows.reduce((sum, r) => sum + r.pendingCount, 0),
        paidCents: rows.reduce((sum, r) => sum + r.paidCents, 0),
        takeCents: rows.reduce((sum, r) => sum + r.takeCents, 0)
    };

    // The tier ladder, as the admin sees it: every capability that scales
    // with the plan. This is the product lever - the top rung sells the tier.
    const ladder = ['solo', 'studio', 'whitelabel'].map((key) => {
        const rungPx = previewImageCapForPlan(key);
        return {
            key,
            name: PLANS[key].name,
            price: PLANS[key].price,
            clientLimit: PLANS[key].clientLimit,
            milestoneLimit: PLANS[key].milestoneLimit,
            previewRung: previewImageLabel(rungPx),
            storage: formatBytes(PLAN_VAULT_BYTES[key])
        };
    });

    const reconcile = await dryRunReconcile();
    return { money: { rows, totals, ladder }, reconcile };

    // Reconciliation dry-run: paid milestone invoices whose files never
    // released (webhook missed, crashed mid-flight, pre-014 data). Read-only
    // here — the fix action below does the writing. If the RPC is missing
    // (42883), migration 014 hasn't been applied yet; show that honestly
    // instead of a fake "all clear".
    async function dryRunReconcile() {
        const projectById = new Map((projects || []).map((p) => [p.id, p]));
        const invoiceById = new Map((invoices || []).map((i) => [i.id, i]));
        const milestoneById = new Map((milestones || []).map((m) => [m.id, m]));
        try {
            const { data, error } = await admin.rpc('reconcile_paid_unreleased', { p_dry_run: true });
            if (error) throw error;
            return {
                available: true,
                stuck: (data || []).map((r) => {
                    const inv = invoiceById.get(r.invoice_id);
                    const proj = inv && projectById.get(inv.project_id);
                    const ms = milestoneById.get(r.milestone_id);
                    return {
                        invoiceId: r.invoice_id,
                        milestoneTitle: ms ? ms.title : '—',
                        projectName: proj ? proj.project_name : '—',
                        stuckFiles: r.stuck_files
                    };
                })
            };
        } catch (e) {
            console.error('reconcile dry-run failed:', e?.message || e);
            return { available: false, stuck: [] };
        }
    }
};

export const actions = {
    create: async ({ request, locals }) => {
        try {
            const role = await getUserRole(locals.supabase, locals.user);
            requireRoles(role, [ROLE_ADMIN]);

            const formData = await request.formData();
            const projectName = formData.get('project_name');
            // Lowercase: client access is matched on email, and auth emails are
            // lowercase — a mixed-case value here would silently lock the
            // client out of their own project.
            const clientEmail = (formData.get('client_email') || '').toString().trim().toLowerCase() || null;

            if (!projectName) {
                return fail(400, { error: 'Workspace name is required.' });
            }

            const brandColor = formData.get('brand_color') || '#171717';
            const logoUrl = formData.get('logo_url');

            const { data: newProject, error } = await locals.supabase.from('projects').insert({
                project_name: projectName,
                client_email: clientEmail || null,
                brand_color: brandColor,
                logo_url: logoUrl || null,
                status: 'active',
                client_id: null,
                agency_id: locals.user.id
            }).select().single();

            if (error) {
                console.error('Project Insert Error:', error);
                if (/CLIENT_CAP_EXCEEDED/.test(error.message || '')) {
                    return fail(400, { error: 'Client cap reached for this studio (migration 015).' });
                }
                return fail(500, { error: `Database Error: ${error.message} (Code: ${error.code})` });
            }

            if (!newProject || !newProject.id) {
                return fail(500, { error: 'Workspace created, but RLS blocked returning the ID. Check Supabase RLS policies.' });
            }

            throw redirect(303, `/dashboard/${newProject.id}`);
        } catch (err) {
            if (err?.status === 303) throw err;

            console.error('Unhandled Action Error:', err);
            return fail(500, { error: `Server Crash: ${err.message}` });
        }
    },

    // Runs the paid-but-unreleased sweeper for real. Admin-only, explicit
    // button press — never automatic. Idempotent: re-running fixes nothing twice.
    reconcile: async ({ locals }) => {
        try {
            const role = await getUserRole(locals.supabase, locals.user);
            requireRoles(role, [ROLE_ADMIN]);

            const admin = getAdminClient();
            const { data, error } = await admin.rpc('reconcile_paid_unreleased', { p_dry_run: false });
            if (error) {
                console.error('reconcile fix failed:', error);
                return fail(500, { error: `Reconciliation failed: ${error.message}` });
            }
            return { reconciled: true, fixed: (data || []).length };
        } catch (err) {
            console.error('Unhandled reconcile error:', err);
            return fail(500, { error: `Server Crash: ${err.message}` });
        }
    },

    // Account deletion policy (Joshua 2026-09-30): only admins delete at the
    // system level, and even then soft-delete is the default — the row stays
    // so money records remain available. A true hard purge is refused while
    // any invoices or retainers reference the user.
    adminSoftDelete: async ({ request, locals }) => {
        const role = await getUserRole(locals.supabase, locals.user);
        requireRoles(role, [ROLE_ADMIN]);
        const userId = (await request.formData()).get('user_id')?.toString().trim();
        if (!userId) return fail(400, { error: 'Missing user.' });
        if (userId === locals.user.id) {
            return fail(400, { error: 'You cannot delete your own admin account from here — use Settings → Delete my account.' });
        }
        try {
            await softDeleteUser(getAdminClient(), userId);
            return { accountDeleted: true };
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Could not delete account.';
            console.error('admin soft-delete failed:', message);
            return fail(400, { error: message });
        }
    },

    adminRestore: async ({ request, locals }) => {
        const role = await getUserRole(locals.supabase, locals.user);
        requireRoles(role, [ROLE_ADMIN]);
        const userId = (await request.formData()).get('user_id')?.toString().trim();
        if (!userId) return fail(400, { error: 'Missing user.' });
        try {
            await restoreUser(getAdminClient(), userId);
            return { accountRestored: true };
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Could not restore account.';
            console.error('admin restore failed:', message);
            return fail(400, { error: message });
        }
    },

    adminPurge: async ({ request, locals }) => {
        const role = await getUserRole(locals.supabase, locals.user);
        requireRoles(role, [ROLE_ADMIN]);
        const userId = (await request.formData()).get('user_id')?.toString().trim();
        if (!userId) return fail(400, { error: 'Missing user.' });
        if (userId === locals.user.id) {
            return fail(400, { error: 'You cannot purge your own admin account.' });
        }
        try {
            await purgeUser(getAdminClient(), userId);
            return { accountPurged: true };
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Could not purge account.';
            console.error('admin purge failed:', message);
            return fail(400, { error: message });
        }
    }
};
