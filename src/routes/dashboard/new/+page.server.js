// Self-serve project creation for agencies (and platform admins).
//
// Reached from the dashboard empty state and the "New project" nav link, so a
// new agency never needs /admin. /admin is left untouched and still works.
import { fail, redirect } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { clientCapForPlan, planLabel } from '$lib/vault.js';
import { resolveBrandColor } from '$lib/brandColor.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_NAME = 120;
const MAX_EMAIL = 254;

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ locals }) => {
    const user = locals.user;
    // Expired-session threading (Premium V2 B3): see dashboard load.
    if (!user) throw redirect(303, '/login?next=%2Fdashboard%2Fnew');

    // Fail closed before rendering the form. The action repeats this check,
    // since a load guard alone does not protect the write.
    const role = await getUserRole(locals.supabase, user);
    requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Only studios can create projects.');

    return { user, role };
};

/** @type {import('./$types').Actions} */
import { requireStudioWriteAccess, loadSubscriptionProfile } from '$lib/subscription.js';

export const actions = {
    create: async ({ request, locals }) => {
        const user = locals.user;
        if (!user) return fail(401, { error: 'Unauthorized' });

        const role = await getUserRole(locals.supabase, user);
        requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Only studios can create projects.');

        // Subscription gate: past-due beyond grace / canceled / never-subscribed
        // studios can't start new projects.
        const profile = await loadSubscriptionProfile(locals.supabase, user.id);
        const blocked = requireStudioWriteAccess(
            { role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
            fail
        );
        if (blocked) return blocked;

        const formData = await request.formData();
        const projectName = (formData.get('project_name') || '').toString().trim();
        const rawClientEmail = (formData.get('client_email') || '').toString().trim().toLowerCase();
        const brand = resolveBrandColor(formData, '#171717');
        const brandColor = brand.color ?? '#171717';
        const logoUrl = (formData.get('logo_url') || '').toString().trim();

        const values = {
            project_name: projectName,
            client_email: rawClientEmail,
            brand_color: brandColor,
            logo_url: logoUrl
        };

        if (brand.error) {
            return fail(400, { ...values, error: brand.error });
        }
        if (!projectName) {
            return fail(400, { ...values, error: 'Give the project a name.' });
        }
        if (projectName.length > MAX_NAME) {
            return fail(400, { ...values, error: 'That project name is too long.' });
        }

        // client_email is how a client gets in: dashboard/[id] and
        // project/[id] both compare it against the signed-in user's email, and
        // the pending grant is matched on it too. A project without one is a
        // dead end, so it is required here rather than optional as in /admin.
        if (!rawClientEmail) {
            return fail(400, { ...values, error: "Add the client's email so they can access the project." });
        }
        if (rawClientEmail.length > MAX_EMAIL || !EMAIL_RE.test(rawClientEmail)) {
            return fail(400, { ...values, error: 'Enter a valid client email address.' });
        }

        const clientEmail = rawClientEmail.toLowerCase();
        if (clientEmail === user.email?.toLowerCase()) {
            return fail(400, { ...values, error: "The client email can't be your own address." });
        }

        if (logoUrl.length > 500) {
            return fail(400, { ...values, error: 'Logo link too long.' });
        }
        if (logoUrl && !/^https:\/\//i.test(logoUrl)) {
            return fail(400, { ...values, error: 'Logo link must start with https://' });
        }

        let newProject;
        try {
            const { data, error } = await locals.supabase
                .from('projects')
                .insert({
                    project_name: projectName,
                    client_email: clientEmail,
                    brand_color: brandColor,
                    logo_url: logoUrl || null,
                    status: 'active',
                    client_id: null,
                    // Taken from the authenticated session, never from form data.
                    agency_id: user.id
                })
                .select()
                .single();

            if (error) {
                console.error('Project insert error:', error.message, error.code);
                // The trg_client_cap trigger (migration 015) enforces the
                // per-plan client cap atomically. Map its rejection to a
                // message that names the limit and the way past it.
                if (/CLIENT_CAP_EXCEEDED/.test(error.message || '')) {
                    const { data: me } = await getAdminClient()
                        .from('users')
                        .select('plan')
                        .eq('id', user.id)
                        .maybeSingle();
                    const cap = clientCapForPlan(me?.plan);
                    const label = planLabel(me?.plan);
                    return fail(400, {
                        ...values,
                        error: `Your ${label} plan includes ${cap} clients. Upgrade your plan to take on more.`
                    });
                }
                return fail(500, { ...values, error: 'Could not create the project. Please try again.' });
            }
            newProject = data;
        } catch (e) {
            console.error('Project insert failed:', /** @type {any} */ (e)?.message);
            return fail(500, { ...values, error: 'Could not create the project. Please try again.' });
        }

        if (!newProject?.id) {
            // RLS can allow the write but withhold the row on RETURNING.
            return fail(500, { ...values, error: 'Project was created but its id was not returned. Check RLS policies.' });
        }

        throw redirect(303, `/dashboard/${newProject.id}`);
    }
};
