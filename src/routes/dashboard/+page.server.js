import { redirect, error, fail } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { applyPendingGrants } from '$lib/grants.js';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ locals }) => {
    const user = locals.user;
    if (!user) throw redirect(303, '/login');

    // Promote brand-new agencies whose grant is waiting (paid before first login).
    try {
        await applyPendingGrants(getAdminClient(), user);
    } catch (e) {
        console.error('grant apply failed:', e);
    }

    const role = await getUserRole(locals.supabase, user);

    let userProfile = null;
    {
        const withColumn = await locals.supabase
            .from('users')
            .select('subscription_status, stripe_customer_id, role, plan, email, created_at, subscription_past_due_since, studio_name, avatar_url')
            .eq('email', user.email)
            .single();
        if (!withColumn.error) {
            userProfile = withColumn.data;
        } else {
            // Migration 013 pending: fall back without the new column.
            const withoutColumn = await locals.supabase
                .from('users')
                .select('subscription_status, stripe_customer_id, role, plan, email, created_at, studio_name, avatar_url')
                .eq('email', user.email)
                .single();
            if (withoutColumn.error && withoutColumn.error.code !== 'PGRST116') {
                console.error('Dashboard profile load error:', withoutColumn.error);
            }
            userProfile = withoutColumn.data;
        }
    }

    let query = locals.supabase
        .from('projects')
        .select('id, project_name, status, created_at, client_email, client_id')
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
        query = query.eq('client_id', user.id);
    }

    // A silent failure here renders as "Create your first project" on a
    // non-empty workspace — the exact symptom that misdiagnosed the
    // is_archived NULL issue. Never swallow this error again.
    const { data: projects, error: projectsError } = await query;
    if (projectsError) {
        console.error('Dashboard projects query failed:', projectsError);
    }

    const { data: activities } = await locals.supabase
        .from('project_activities')
        .select('id, action_type, description, created_at, project_id')
        .order('created_at', { ascending: false })
        .limit(10);

    // Onboarding drive: progress toward the first paid delivery, the moment
    // that sells the product. Four cheap existence checks, best-effort —
    // never fails the page. The checklist card renders while hasPayment is
    // false; once money has moved, the studio has graduated.
    let onboarding = null;
    if ((role === ROLE_AGENCY || role === ROLE_ADMIN) && (projects || []).length > 0) {
        try {
            const projectIds = projects.map((p) => p.id);
            // Invoices AND invites are read through the admin client, scoped to
            // this tenant's own project ids: both tables have RLS enabled
            // with no user-facing SELECT policies, so user-scoped counts
            // silently return 0 and the checklist steps can never complete.
            // projectIds already came from the tenant-scoped projects query,
            // so no cross-tenant leak. (project_files keeps its working
            // tenant RLS policies, so it stays on the user client.)
            const admin = getAdminClient();
            const [filesRes, invitesRes, invoicesRes, paidRes] = await Promise.all([
                locals.supabase.from('project_files').select('id', { count: 'exact', head: true }).in('project_id', projectIds),
                admin.from('project_invites').select('id', { count: 'exact', head: true }).in('project_id', projectIds),
                admin.from('invoices').select('id', { count: 'exact', head: true }).in('project_id', projectIds),
                admin.from('invoices').select('id', { count: 'exact', head: true }).in('project_id', projectIds).eq('status', 'paid'),
            ]);
            // "Invite your client" is done when the studio actually acted: an
            // invite link was created, or a client joined the project. Merely
            // having the client's email on file is not an invitation.
            const hasClient = (invitesRes.count || 0) > 0 || (projects || []).some((p) => p.client_id);
            onboarding = {
                hasProject: true,
                hasUpload: (filesRes.count || 0) > 0,
                hasClient,
                hasInvoice: (invoicesRes.count || 0) > 0,
                hasPayment: (paidRes.count || 0) > 0,
            };
        } catch (e) {
            console.error('onboarding progress failed:', e);
        }
    }

    return {
        user,
        role,
        userProfile: userProfile || null,
        projects: projects || [],
        activities: activities || [],
        onboarding,
        // Agencies with nothing to show get a guided first-run state instead of
        // an empty list. `owned` is the agency/admin-owned count, which is what
        // the first-run copy is about — a client seeing someone else's project in
        // the list is not a first-run situation.
        ownedProjectCount: role === ROLE_ADMIN || role === ROLE_AGENCY ? (projects || []).length : 0
    };
};

/** @type {import('./$types').Actions} */
export const actions = {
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
                        await locals.supabase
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
