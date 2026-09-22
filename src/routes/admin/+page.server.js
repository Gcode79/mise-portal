import { fail, redirect } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';

export const load = async ({ locals }) => {
    const role = await getUserRole(locals.supabase, locals.user);
    requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);
    return {};
};

export const actions = {
    create: async ({ request, locals }) => {
        try {
            const role = await getUserRole(locals.supabase, locals.user);
            requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);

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
