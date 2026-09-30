import { fail, redirect } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { PLANS } from '$lib/pricing.js';
import { previewImageCapForPlan, previewImageLabel, PLAN_VAULT_BYTES, formatBytes } from '$lib/vault.js';

export const load = async ({ locals }) => {
    const role = await getUserRole(locals.supabase, locals.user);
    requireRoles(role, [ROLE_ADMIN]);

    // Money overview: every subscriber, their active clients, and what's
    // pending — so the platform's revenue is visible in one place.
    // service_role is required: this reads across all tenants.
    const admin = getAdminClient();

    const [{ data: studios }, { data: projects }, { data: invoices }] = await Promise.all([
        admin.from('users').select('id, email, studio_name, plan, subscription_status, created_at').eq('role', 'agency'),
        admin.from('projects').select('id, agency_id, project_name, client_email, client_id'),
        admin.from('invoices').select('id, project_id, amount_cents, status, take_rate_bps')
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
            previewRung: previewImageLabel(rungPx),
            storage: formatBytes(PLAN_VAULT_BYTES[key])
        };
    });

    return { money: { rows, totals, ladder } };
};

export const actions = {
    create: async ({ request, locals }) => {
        try {
            const role = await getUserRole(locals.supabase, locals.user);
            requireRoles(role, [ROLE_ADMIN]);

            const formData = await request.formData();
            const projectName = formData.get('project_name');
            const clientEmail = formData.get('client_email');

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
    }
};
