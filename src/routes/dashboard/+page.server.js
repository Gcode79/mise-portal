import { redirect, error, fail } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canRunDestructiveControls, SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { applyPendingGrants } from '$lib/grants.js';
import { applyNoCardTrial, TRIAL_INTENT_COOKIE } from '$lib/noCardTrial.js';
import { isFeatureEnabled, FLAG_NO_CARD_TRIAL } from '$lib/features.js';
import { daysOverdue, foundingPillLabel } from '$lib/billing.js';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ locals, cookies }) => {
    const user = locals.user;
    if (!user) throw redirect(303, '/login');

    // Promote brand-new agencies whose grant is waiting (paid before first login).
    try {
        await applyPendingGrants(getAdminClient(), user);
    } catch (e) {
        console.error('grant apply failed:', e);
    }

    // No-card trial: apply a pending intent carried from /signup in a
    // cookie. The cookie is consumed either way; the apply re-checks the
    // flag and eligibility against the live users row.
    const trialIntent = cookies.get(TRIAL_INTENT_COOKIE);
    if (trialIntent) {
        cookies.delete(TRIAL_INTENT_COOKIE, { path: '/' });
        try {
            if (await isFeatureEnabled(FLAG_NO_CARD_TRIAL)) {
                /** @type {any} */ let consent = null;
                try { consent = JSON.parse(trialIntent); } catch { consent = null; }
                await applyNoCardTrial(getAdminClient(), user, consent);
            }
        } catch (e) {
            console.error('no-card trial apply failed:', e);
        }
    }

    const role = await getUserRole(locals.supabase, user);

    // PERF-1: profile, projects, and the activity feed are mutually
    // independent once the role is known — launch together, settle
    // together. (Grants stay first: they can change the role.)
    /** @type {any[] | null} */ let projects = [];
    /** @type {any} */ let projectsError = null;
    /** @type {any} */ let userProfile = null;
    /** @type {any[] | null} */ let activities = [];
    const profileTask = (async () => {
        userProfile = null;
        {
            const withColumn = await locals.supabase
                .from('users')
                .select('subscription_status, stripe_customer_id, role, plan, email, created_at, subscription_past_due_since, trial_ends_at, studio_name, avatar_url, is_founding, founding_take_rate_bps')
                .eq('email', user.email)
                .single();
            if (!withColumn.error) {
                userProfile = withColumn.data;
            } else {
                // Migration 013 pending: fall back without the new column.
                const withoutColumn = await locals.supabase
                    .from('users')
                    .select('subscription_status, stripe_customer_id, role, plan, email, created_at, studio_name, avatar_url, is_founding, founding_take_rate_bps')
                    .eq('email', user.email)
                    .single();
                if (withoutColumn.error && withoutColumn.error.code !== 'PGRST116') {
                    console.error('Dashboard profile load error:', withoutColumn.error);
                }
                userProfile = withoutColumn.data;
            }
        }
    })();

    const projectsTask = (async () => {
        let query = locals.supabase
            .from('projects')
            .select('id, project_name, status, created_at, client_email, client_id, logo_url')
            // NULL-safe: rows predating the is_archived backfill (migration 016)
            // read as not archived. Without this, studios whose projects all carry
            // NULL see "Create your first project" on a non-empty workspace.
            .or('is_archived.is.false,is_archived.is.null')
            .order('created_at', { ascending: false });

        if (role === ROLE_ADMIN) {
            // Platform admin: sees every workspace.
        } else if (role === ROLE_AGENCY) {
            query = query.eq('agency_id', user.id);
        } else {
            // Client leg: no write path ever populated projects.client_id, so the
            // RLS-backed query below always returned zero rows and every client
            // landed on an empty dashboard. Backfill it from the email match
            // (case-insensitive; auth emails are lowercase) before querying.
            // Best-effort: a failed backfill just renders the empty state.
            // LIKE wildcards in the email are escaped so ilike is an exact match.
            try {
                const admin = getAdminClient();
                const pattern = /** @type {string} */ (user.email).replace(/[\\%_]/g, (c) => `\\${c}`);
                await admin
                    .from('projects')
                    .update({ client_id: user.id })
                    .is('client_id', null)
                    .ilike('client_email', pattern);
            } catch (e) {
                console.error('dashboard client_id backfill failed:', /** @type {any} */ (e)?.message ?? e);
            }
            query = query.eq('client_id', user.id);
        }

        // A silent failure here renders as "Create your first project" on a
        // non-empty workspace — the exact symptom that misdiagnosed the
        // is_archived NULL issue. Never swallow this error again.
        // Migration 016 fallback: if the column doesn't exist yet (42703), retry
        // WITHOUT the archive filter — every project counts as unarchived. The
        // archived-projects section below degrades to empty on the same error.
        ({ data: projects, error: projectsError } = await query);
        if (projectsError?.code === '42703') {
            console.error('Dashboard: projects.is_archived missing (migration 016 pending) — showing all projects:', projectsError.message);
            const retry = locals.supabase
                .from('projects')
                .select('id, project_name, status, created_at, client_email, client_id, logo_url')
                .order('created_at', { ascending: false });
            const retryQuery =
                role === ROLE_ADMIN ? retry : role === ROLE_AGENCY ? retry.eq('agency_id', user.id) : retry.eq('client_id', user.id);
            const retryRes = await retryQuery;
            projects = retryRes.data;
            projectsError = retryRes.error;
        }
        if (projectsError) {
            console.error('Dashboard projects query failed:', projectsError);
        }
    })();

    const activitiesTask = (async () => {
        ({ data: activities } = await locals.supabase
            .from('project_activities')
            .select('id, action_type, description, created_at, project_id')
            .order('created_at', { ascending: false })
            .limit(10));
    })();

    await Promise.all([profileTask, projectsTask, activitiesTask]);

    // PERF-1 (cont.): the role-scoped blocks below the projects settle
    // are mutually independent — each reads only `projects`/`role` —
    // so they launch together too. Gates stay inside each block.
    /** @type {any} */ let onboarding = null;
    /** @type {any} */ let money = null;
    /** @type {any[]} */ let actionItems = [];
    /** @type {any[]} */ let archivedProjects = [];
    /** @type {any[]} */ let outstandingInvoices = [];

    const onboardingTask = (async () => {
        // Onboarding drive: progress toward the first paid delivery, the moment
        // that sells the product. Scoped PER PROJECT — the checklist follows the
        // project the studio has selected on the dashboard, so a step can never
        // complete because of work done on an unrelated project. Best-effort —
        // never fails the page. The checklist card renders while hasPayment is
        // false; once money has moved, the studio has graduated.
        onboarding = null;
        if ((role === ROLE_AGENCY || role === ROLE_ADMIN) && (projects || []).length > 0) {
            try {
                const projectIds = (projects || []).map((p) => p.id);
                // Invoices AND invites are read through the admin client, scoped to
                // this tenant's own project ids: both tables have RLS enabled
                // with no user-facing SELECT policies, so user-scoped counts
                // silently return 0 and the checklist steps can never complete.
                // projectIds already came from the tenant-scoped projects query,
                // so no cross-tenant leak. (project_files keeps its working
                // tenant RLS policies, so it stays on the user client.)
                const admin = getAdminClient();
                const [filesRes, invitesRes, invoicesRes] = await Promise.all([
                    // "Upload a file to the vault" means a VAULT file: is_vault
                    // rows can only be created by the studio side (the vault
                    // upload action is manager-gated). Legacy project_files rows
                    // and trashed files don't count.
                    locals.supabase.from('project_files').select('project_id').in('project_id', projectIds).eq('is_vault', true).is('deleted_at', null).limit(5000),
                    admin.from('project_invites').select('project_id, revoked_at, expires_at').in('project_id', projectIds).limit(5000),
                    admin.from('invoices').select('project_id, status').in('project_id', projectIds).limit(5000),
                ]);
                const byProject = /** @type {Object.<string, any>} */ ({});
                for (const p of (projects || [])) {
                    byProject[p.id] = {
                        hasProject: true,
                        hasUpload: false,
                        // "Invite your client" is done when the studio actually
                        // acted: a usable invite link, or a client already on the
                        // project. Merely having the client's email on file is not
                        // an invitation.
                        hasClient: !!p.client_id,
                        hasInvoice: false,
                        hasPayment: false,
                    };
                }
                const now = new Date();
                for (const f of filesRes.data || []) {
                    if (byProject[f.project_id]) byProject[f.project_id].hasUpload = true;
                }
                for (const inv of invitesRes.data || []) {
                    // Revoked or expired invites are not invitations — they must
                    // not count the step as complete. (A NULL expires_at means
                    // never expires, same rule as isInviteUsable().)
                    if (
                        byProject[inv.project_id] &&
                        !inv.revoked_at &&
                        (!inv.expires_at || new Date(inv.expires_at) > now)
                    ) {
                        byProject[inv.project_id].hasClient = true;
                    }
                }
                for (const inv of invoicesRes.data || []) {
                    if (!byProject[inv.project_id]) continue;
                    byProject[inv.project_id].hasInvoice = true;
                    if (inv.status === 'paid') byProject[inv.project_id].hasPayment = true;
                }
                onboarding = byProject;
            } catch (e) {
                console.error('onboarding progress failed:', e);
            }
        }
    })();
    const moneyTask = (async () => {
        // Client-money glance: outstanding / overdue / collected across the
        // studio's projects. Invoices has RLS enabled with no user-facing
        // SELECT policies, so this reads through the admin client scoped to
        // the tenant's own project ids (same scoping as the onboarding
        // counts above — no cross-tenant leak).
        money = null;
        if ((role === ROLE_AGENCY || role === ROLE_ADMIN) && (projects || []).length > 0) {
            try {
                const projectIds = (projects || []).map((p) => p.id);
                const { data: invs, error: invErr } = await getAdminClient()
                    .from('invoices')
                    .select('amount_cents, status, recovered_via_dunning')
                    .in('project_id', projectIds);
                if (invErr) throw invErr;
                let pendingCents = 0;
                let overdueCents = 0;
                let paidCents = 0;
                let overdueCount = 0;
                let recoveredCents = 0;
                for (const inv of invs || []) {
                    const cents = inv.amount_cents || 0;
                    if (inv.status === 'sent') pendingCents += cents;
                    else if (inv.status === 'overdue') { overdueCents += cents; overdueCount += 1; }
                    else if (inv.status === 'paid') paidCents += cents;
                    // Recovered-by-Mise attribution (dunning ladder, migration 026):
                    // paid AFTER at least one dunning touch. A subset of paidCents,
                    // surfaced separately as the take-rate justification number.
                    if (inv.recovered_via_dunning) recoveredCents += cents;
                }
                money = { pendingCents, overdueCents, paidCents, overdueCount, recoveredCents };
            } catch (e) {
                console.error('dashboard money glance failed:', e);
            }
        }
    })();
    const actionItemsTask = (async () => {
        // Action inbox: items needing studio attention
        actionItems = [];
        if ((role === ROLE_AGENCY || role === ROLE_ADMIN) && (projects || []).length > 0) {
            try {
                const projectIds = (projects || []).map((p) => p.id);
                const admin = getAdminClient();
            
                // Overdue invoices
                const { data: overdueInvs } = await admin
                    .from('invoices')
                    .select('id, amount_cents, project_id, due_at')
                    .in('project_id', projectIds)
                    .eq('status', 'overdue')
                    .order('due_at', { ascending: true })
                    .limit(5);
            
                for (const inv of overdueInvs || []) {
                    const proj = (projects || []).find(p => p.id === inv.project_id);
                    // due_at can be null ("due on receipt") — never fabricate
                    // a day count from it (defect D2: epoch math printed
                    // "Invoice overdue 20739 days" on the studio dashboard).
                    const days = daysOverdue(inv.due_at);
                    actionItems.push({
                        id: `inv-${inv.id}`,
                        type: 'overdue_invoice',
                        title: days !== null && days > 0 ? `Invoice overdue ${days} days` : 'Invoice overdue',
                        detail: `${proj?.project_name || 'Project'} — $${((inv.amount_cents || 0) / 100).toFixed(2)}`,
                        projectId: inv.project_id,
                        priority: days !== null && days > 14 ? 'high' : 'medium'
                    });
                }
            
                // Unsigned contracts (sent, awaiting signature)
                const { data: sentContracts } = await admin
                    .from('contracts')
                    .select('id, title, project_id, sent_at')
                    .in('project_id', projectIds)
                    .eq('status', 'sent')
                    .order('sent_at', { ascending: true })
                    .limit(5);
            
                for (const c of sentContracts || []) {
                    const proj = (projects || []).find(p => p.id === c.project_id);
                    actionItems.push({
                        id: `contract-${c.id}`,
                        type: 'unsigned_contract',
                        title: 'Contract awaiting signature',
                        detail: `${proj?.project_name || 'Project'} — ${c.title}`,
                        projectId: c.project_id,
                        priority: 'medium'
                    });
                }
            
                // Sort by priority
                actionItems.sort((a, b) => (a.priority === 'high' ? 0 : 1) - (b.priority === 'high' ? 0 : 1));
            } catch (e) {
                console.error('dashboard action inbox failed:', e);
            }
        }
    })();
    const archivedTask = (async () => {
        // Archived projects, with a self-serve restore path. Archive used to be
        // one-way in the UI — a misclick needed a database trip to undo.
        /** @type {any[]} */
        archivedProjects = [];
        if (role === ROLE_AGENCY || role === ROLE_ADMIN) {
            try {
                let archivedQuery = locals.supabase
                    .from('projects')
                    .select('id, project_name, client_email, created_at')
                    .eq('is_archived', true)
                    .order('created_at', { ascending: false });
                if (role === ROLE_AGENCY) archivedQuery = archivedQuery.eq('agency_id', user.id);
                const { data: archived, error: archErr } = await archivedQuery;
                if (archErr) throw archErr;
                archivedProjects = archived || [];
            } catch (e) {
                console.error('archived projects load failed:', e);
            }
        }
    })();
    const outstandingTask = (async () => {
        // Client outstanding balance: unpaid invoices across the client's
        // projects, surfaced directly on the dashboard so paying doesn't require
        // drilling into each project. Invoices has RLS enabled with no
        // user-facing SELECT policies, so this reads through the admin client
        // scoped to the client's own project ids (same pattern as the money
        // glance above — no cross-tenant leak).
        /** @type {any[]} */
        outstandingInvoices = [];
        if (role !== ROLE_ADMIN && role !== ROLE_AGENCY && (projects || []).length > 0) {
            try {
                const projectIds = (projects || []).map((p) => p.id);
                /** @type {Object.<string, string>} */
                const projectNames = {};
                for (const p of (projects || [])) projectNames[p.id] = p.project_name;
                const { data: unpaid, error: unpaidErr } = await getAdminClient()
                    .from('invoices')
                    .select('id, project_id, amount_cents, status, due_date, created_at')
                    .in('project_id', projectIds)
                    .in('status', ['sent', 'overdue'])
                    .order('created_at', { ascending: false });
                if (unpaidErr) throw unpaidErr;
                outstandingInvoices = (unpaid || []).map(
                    /** @param {any} inv @returns {any} */
                    (inv) => ({
                    id: inv.id,
                    project_id: inv.project_id,
                    project_name: projectNames[inv.project_id] || 'Project',
                    amount_cents: inv.amount_cents || 0,
                    status: inv.status,
                    due_date: inv.due_date || null,
                }));
            } catch (e) {
                console.error('dashboard outstanding invoices failed:', e);
            }
        }
    })();

    await Promise.all([onboardingTask, moneyTask, actionItemsTask, archivedTask, outstandingTask]);

    // Dashboard alignment (2026-10-13): the D1 mirror feeds
    // (mirrorRecentInvoices / mirrorRecentFiles) are retired — the
    // aligned composition (stat row, insight cards from actionItems,
    // Project Workspace from projects) needs no extra queries. The
    // Recent Invoices / Vault Files composition lives on the project
    // Overview (D1/V1), fed by that page's own load.

    // The studio's brand logo lives on its projects (settings' updateBranding
    // fans one logo out to every project), so any project carrying one is the
    // workspace logo the sidebar chrome renders.
    const studioLogoUrl = (projects || []).find((p) => p.logo_url)?.logo_url ?? null;

    return {
        user,
        role,
        studioLogoUrl,
        userProfile: userProfile || null,
        // Wave 3 Item 3 (Ruling 3): the header pill label for the
        // viewer's own studio row — non-null only when founding.
        foundingPillLabel: foundingPillLabel(userProfile),
        projects: projects || [],
        activities: activities || [],
        onboarding,
        money,
        actionItems,
        archivedProjects,
        outstandingInvoices,
        // Agencies with nothing to show get a guided first-run state instead of
        // an empty list. `owned` is the agency/admin-owned count, which is what
        // the first-run copy is about — a client seeing someone else's project in
        // the list is not a first-run situation.
        ownedProjectCount: role === ROLE_ADMIN || role === ROLE_AGENCY ? (projects || []).length : 0,
    };
};

/** @type {import('./$types').Actions} */
export const actions = {
    unarchiveProject: async ({ request, locals }) => {
        const user = locals.user;
        if (!user) return fail(401, { error: 'Unauthorized' });
        const formData = await request.formData();
        const projectId = (formData.get('project_id') || '').toString();
        if (!projectId) return fail(400, { error: 'Project is required.' });

        const role = await getUserRole(locals.supabase, user);
        const { data: project } = await locals.supabase
            .from('projects')
            .select('agency_id')
            .eq('id', projectId)
            .maybeSingle();
        // B1 (2026-10-29): restore pairs with archive — owner-only.
        if (!canRunDestructiveControls(user.id, project))
            return fail(403, { error: role === ROLE_ADMIN ? SUPPORT_VIEW_BLOCK_REASON : 'Unauthorized' });

        const { error } = await locals.supabase
            .from('projects')
            .update({ is_archived: false })
            .eq('id', projectId);
        if (error) return fail(500, { error: 'Could not restore the project.' });
        return { success: true, restored: true };
    },

    customerPortal: async ({ request, locals, url }) => {
        const { env } = serverEnv();
        try {
            const user = locals.user;
            if (!user) return fail(401, { error: 'Unauthorized' });

            // Constructed inside the action (not at module scope) so a missing
            // or invalid key fails here with a friendly message instead of
            // crashing the whole route at import time.
            if (!env.STRIPE_SECRET_KEY) {
                console.error('Dashboard: missing STRIPE_SECRET_KEY env var');
                return fail(500, { error: 'Billing is not configured yet.' });
            }
            const stripe = new Stripe(env.STRIPE_SECRET_KEY);

            let customerId = null;

            const { data: userRecord } = await locals.supabase
                .from('users')
                .select('stripe_customer_id')
                .eq('email', user.email)
                .single();

            if (userRecord?.stripe_customer_id) {
                customerId = userRecord.stripe_customer_id;
            }

            if (!customerId) {
                try {
                    const customers = await stripe.customers.list({ email: user.email, limit: 1 });
                    if (customers.data.length > 0) {
                        customerId = customers.data[0].id;
                        // Server-only write: stripe_customer_id is not writable by
                        // the authenticated role (revoked in migration 035) to
                        // prevent ID substitution attacks on the billing portal.
                        await getAdminClient()
                            .from('users')
                            .upsert({ email: user.email, stripe_customer_id: customerId });
                    }
                } catch {
                    // customer lookup failed
                }
            }

            if (!customerId) {
                return fail(400, { error: 'No Stripe customer found.' });
            }

            const session = await stripe.billingPortal.sessions.create({
                customer: customerId,
                return_url: `${url.origin}/dashboard`
            });

            throw redirect(303, session.url);
        } catch (err) {
            if (err && typeof err === 'object' && 'status' in err && err.status === 303) throw err;
            return fail(500, { error: 'Failed to launch portal.' });
        }
    }
};
