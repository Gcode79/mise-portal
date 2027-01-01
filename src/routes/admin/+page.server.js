import { errorText } from '../../lib/log.js';
import { resolveBrandColor } from '$lib/brandColor.js';
import { fail, redirect } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { softDeleteUser, restoreUser, purgeUser } from '$lib/accountDeletion.js';
import { PLANS } from '$lib/pricing.js';
import { collectedByUserId } from '$lib/observatoryBilling.js';
import { summarizeStudioInvoices } from '$lib/studioMoney.js';
import { createSupportSession, endActiveSupportSession } from '$lib/supportAccess.js';
import { logAdminAction } from '$lib/adminAudit.js';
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
        const withDeleted = await admin.from('users').select('id, email, studio_name, plan, subscription_status, created_at, deleted_at, stripe_customer_id, allow_support_access, suspended_at').eq('role', 'agency');
        if (withDeleted.error && /deleted_at/i.test(withDeleted.error.message || '')) {
            const { data } = await admin.from('users').select('id, email, studio_name, plan, subscription_status, created_at, stripe_customer_id, allow_support_access, suspended_at').eq('role', 'agency');
            studios = (data || []).map(/** @param {any} s */ (s) => ({ ...s, deleted_at: null, allow_support_access: s.allow_support_access ?? false }));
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

    // Ruling 1 (2026-10-29): the observatory counts NET-COLLECTED value.
    // The users table carries plan + status but never the coupons, so the
    // collected basis comes from Stripe (fail-soft: studios absent from
    // the map keep the listed-price basis below).
    const collected = await collectedByUserId(studios || []);

    const projectAgency = new Map((projects || []).map(/** @param {{ id: string, agency_id: string }} p */ (p) => [p.id, p.agency_id]));

    const rows = (studios || []).map(
        /** @param {{ id: string, email: string, studio_name: string | null, plan: string | null, subscription_status: string | null, deleted_at: string | null, allow_support_access?: boolean, suspended_at?: string | null }} s */
        (s) => {
        const studioProjects = (projects || []).filter(/** @param {{ agency_id: string }} p */ (p) => p.agency_id === s.id);
        const studioProjectIds = new Set(studioProjects.map(/** @param {{ id: string }} p */ (p) => p.id));
        const studioInvoices = (invoices || []).filter(/** @param {{ project_id: string }} inv */ (inv) => studioProjectIds.has(inv.project_id));

        // One shared derivation (src/lib/studioMoney.js) feeds this row
        // AND the per-studio drill-down, so the two can never disagree.
        const summary = summarizeStudioInvoices(studioInvoices);
        const pendingCents = summary.pendingCents;
        const paidCents = summary.paidCents;
        const takeCents = summary.takeCents;

        /** @type {'solo' | 'studio' | 'whitelabel' | null} */
        const planKey = s.plan && PLANS[/** @type {'solo' | 'studio' | 'whitelabel'} */ (s.plan)]
            ? /** @type {'solo' | 'studio' | 'whitelabel'} */ (s.plan)
            : null;
        const billing = collected.get(s.id);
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
            supportAllowed: s.allow_support_access === true,
            suspended: !!s.suspended_at,
            supportSessionActive: false,
            comped: billing?.comped ?? false,
            // Net-collected monthly value (Ruling 1): the Stripe-derived
            // figure when the lookup succeeded, else the listed price for
            // active studios, else 0. A comped studio contributes 0.
            collectedCents:
                s.subscription_status === 'active'
                    ? (billing ? billing.collectedCents : planKey ? PLANS[planKey].price * 100 : 0)
                    : 0,
            clientCount: studioProjects.length,
            pendingCount: summary.pendingCount,
            pendingCents,
            paidCents,
            takeCents
        };
    });

    // Most money first.
    rows.sort(/** @param {{ paidCents: number, pendingCents: number }} a @param {{ paidCents: number, pendingCents: number }} b */ (a, b) => b.paidCents + b.pendingCents - (a.paidCents + a.pendingCents));

    const activeRows = rows.filter(/** @param {{ subscriptionStatus: string }} r */ (r) => r.subscriptionStatus === 'active');
    const totals = {
        mrrCents: activeRows.reduce(/** @param {number} sum @param {{ collectedCents: number }} r */ (sum, r) => sum + r.collectedCents, 0),
        subscriberCount: rows.length,
        activeSubscriberCount: activeRows.length,
        clientCount: rows.reduce(/** @param {number} sum @param {{ clientCount: number }} r */ (sum, r) => sum + r.clientCount, 0),
        pendingCents: rows.reduce(/** @param {number} sum @param {{ pendingCents: number }} r */ (sum, r) => sum + r.pendingCents, 0),
        pendingCount: rows.reduce(/** @param {number} sum @param {{ pendingCount: number }} r */ (sum, r) => sum + r.pendingCount, 0),
        paidCents: rows.reduce(/** @param {number} sum @param {{ paidCents: number }} r */ (sum, r) => sum + r.paidCents, 0),
        takeCents: rows.reduce(/** @param {number} sum @param {{ takeCents: number }} r */ (sum, r) => sum + r.takeCents, 0)
    };

    // The tier ladder, as the admin sees it: every capability that scales
    // with the plan. This is the product lever - the top rung sells the tier.
    const ladder = /** @type {Array<'solo' | 'studio' | 'whitelabel'>} */ (['solo', 'studio', 'whitelabel']).map((key) => {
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

    // Support sessions live right now for THIS admin (Ruling 2): rows
    // show the state; the banner mounts on the studio's routes.
    try {
        const { data: liveSessions } = await admin
            .from('support_sessions')
            .select('agency_id')
            .eq('admin_user_id', locals.user?.id)
            .is('ended_at', null)
            .gt('expires_at', new Date().toISOString());
        const liveFor = new Set((liveSessions || []).map(/** @param {{ agency_id: string }} s */ (s) => s.agency_id));
        for (const r of rows) if (liveFor.has(r.id)) r.supportSessionActive = true;
    } catch (e) {
        console.error('support session state load failed:', errorText(e));
    }

    // W2-4b: the admin action audit log (recent 20, actor-resolved).
    /** @type {Array<{ at: string, actor: string, action: string, target: string | null }>} */
    let adminActions = [];
    try {
        const { data: acts } = await admin
            .from('admin_actions')
            .select('admin_user_id, action, target, created_at')
            .order('created_at', { ascending: false })
            .limit(20);
        const actorIds = [...new Set((acts || []).map(/** @param {{ admin_user_id: string }} a */ (a) => a.admin_user_id))];
        const { data: actors } = actorIds.length
            ? await admin.from('users').select('id, email').in('id', actorIds)
            : { data: [] };
        const emailById = new Map((actors || []).map(/** @param {{ id: string, email: string }} u */ (u) => [u.id, u.email]));
        adminActions = (acts || []).map(
            /** @param {{ admin_user_id: string, action: string, target: string | null, created_at: string }} a */
            (a) => ({
                at: a.created_at,
                actor: emailById.get(a.admin_user_id) || 'admin',
                action: a.action,
                target: a.target
            })
        );
    } catch (e) {
        console.error('admin actions load failed:', errorText(e));
    }

    const reconcile = await dryRunReconcile();
    return { money: { rows, totals, ladder }, reconcile, adminActions };

    // Reconciliation dry-run: paid milestone invoices whose files never
    // released (webhook missed, crashed mid-flight, pre-014 data). Read-only
    // here — the fix action below does the writing. If the RPC is missing
    // (42883), migration 014 hasn't been applied yet; show that honestly
    // instead of a fake "all clear".
    async function dryRunReconcile() {
        const projectById = new Map((projects || []).map(/** @param {{ id: string }} p */ (p) => [p.id, p]));
        const invoiceById = new Map((invoices || []).map(/** @param {{ id: string }} i */ (i) => [i.id, i]));
        const milestoneById = new Map((milestones || []).map(/** @param {{ id: string }} m */ (m) => [m.id, m]));
        try {
            const { data, error } = await admin.rpc('reconcile_paid_unreleased', { p_dry_run: true });
            if (error) throw error;
            return {
                available: true,
                stuck: (data || []).map(/** @param {{ invoice_id: string, milestone_id: string, stuck_files: any }} r */ (r) => {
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
            /** @type {any} */
            const dryRunErr = e;
            console.error('reconcile dry-run failed:', dryRunErr?.message || dryRunErr);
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

            const brand = resolveBrandColor(formData, '#171717');
            if (brand.error) return fail(400, { error: brand.error });
            const brandColor = brand.color;
            const logoUrl = (formData.get('logo_url') || '').toString().trim() || null;
            if (logoUrl) {
                if (logoUrl.length > 500) return fail(400, { error: 'Logo link too long.' });
                if (!/^https:\/\//i.test(logoUrl))
                    return fail(400, { error: 'Logo link must start with https://' });
            }

            const { data: newProject, error } = await locals.supabase.from('projects').insert({
                project_name: projectName,
                client_email: clientEmail || null,
                brand_color: brandColor,
                logo_url: logoUrl || null,
                status: 'active',
                client_id: null,
                agency_id: locals.user?.id
            }).select().single();

            if (error) {
                console.error('Project Insert Error:', errorText(error));
                if (/CLIENT_CAP_EXCEEDED/.test(error.message || '')) {
                    return fail(400, { error: 'Client cap reached for this studio (migration 015).' });
                }
                return fail(500, { error: 'Could not create the project. Please try again.' });
            }

            await logAdminAction(getAdminClient(), {
                adminId: locals.user?.id,
                action: 'Project provisioned',
                target: `${projectName} (${clientEmail || 'no client email'})`
            });

            if (!newProject || !newProject.id) {
                return fail(500, { error: 'Workspace created, but RLS blocked returning the ID. Check Supabase RLS policies.' });
            }

            throw redirect(303, `/dashboard/${newProject.id}`);
        } catch (err) {
            /** @type {any} */
            const actionErr = err;
            if (actionErr?.status === 303) throw actionErr;

            console.error('Unhandled Action Error:', errorText(actionErr));
            return fail(500, { error: 'Something went wrong. Please try again.' });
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
                console.error('reconcile fix failed:', errorText(error));
                return fail(500, { error: 'Reconciliation failed. Please try again.' });
            }
            await logAdminAction(getAdminClient(), {
                adminId: locals.user?.id,
                action: 'Reconcile run',
                target: `${(data || []).length} project(s) fixed`
            });
            return { reconciled: true, fixed: (data || []).length };
        } catch (err) {
            /** @type {any} */
            const reconcileErr = err;
            console.error('Unhandled reconcile error:', errorText(reconcileErr));
            return fail(500, { error: 'Something went wrong. Please try again.' });
        }
    },

    // Support view entry from the observatory (Ruling 2): the same
    // session the project-page gate creates — toggle + reason verified
    // server-side by the helper. Lands on the studio's most recent
    // project; a studio with no projects starts the session anyway
    // (it renders when a project exists) and returns here.
    enterSupport: async ({ request, locals }) => {
        const role = await getUserRole(locals.supabase, locals.user);
        requireRoles(role, [ROLE_ADMIN]);
        const formData = await request.formData();
        const studioId = formData.get('studio_id')?.toString().trim();
        if (!studioId) return fail(400, { error: 'Missing studio.', support: true });
        const admin = getAdminClient();
        const res = await createSupportSession(admin, {
            adminId: locals.user?.id,
            agencyId: studioId,
            reason: formData.get('reason')
        });
        if ('error' in res) return fail(400, { error: res.error, support: true });
        const { data: latest } = await admin
            .from('projects')
            .select('id')
            .eq('agency_id', studioId)
            .order('created_at', { ascending: false })
            .limit(1);
        if (latest && latest[0]) throw redirect(303, `/project/${latest[0].id}`);
        return { supportStarted: true };
    },

    exitSupport: async ({ request, locals }) => {
        const role = await getUserRole(locals.supabase, locals.user);
        requireRoles(role, [ROLE_ADMIN]);
        const formData = await request.formData();
        const studioId = formData.get('studio_id')?.toString().trim();
        if (!studioId) return fail(400, { error: 'Missing studio.' });
        await endActiveSupportSession(getAdminClient(), { adminId: locals.user?.id, agencyId: studioId });
        return { supportEnded: true };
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
        if (userId === locals.user?.id) {
            return fail(400, { error: 'You cannot delete your own admin account from here — use Settings → Delete my account.' });
        }
        try {
            await softDeleteUser(getAdminClient(), userId);
            await logAdminAction(getAdminClient(), { adminId: locals.user?.id, action: 'Account soft-deleted', target: userId });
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
            await logAdminAction(getAdminClient(), { adminId: locals.user?.id, action: 'Account restored', target: userId });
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
        if (userId === locals.user?.id) {
            return fail(400, { error: 'You cannot purge your own admin account.' });
        }
        try {
            await purgeUser(getAdminClient(), userId);
            await logAdminAction(getAdminClient(), { adminId: locals.user?.id, action: 'Account purged', target: userId });
            return { accountPurged: true };
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Could not purge account.';
            console.error('admin purge failed:', message);
            return fail(400, { error: message });
        }
    }
};
