import { error, fail, redirect } from '@sveltejs/kit';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';

export const load = async ({ params, locals: { supabase, user } }) => {
    const role = await getUserRole(supabase, user);

    const { data: project } = await supabase.from('projects').select('*').eq('id', params.id).single();
    if (!project) throw error(404, 'Project not found');

    const owner = role === ROLE_ADMIN || (role === ROLE_AGENCY && project.agency_id === user?.id);
    if (!owner) throw redirect(303, `/dashboard/${params.id}`);

    return { project, userEmail: user?.email ?? '' };
};

export const actions = {
    updateProject: async ({ request, params, locals: { supabase, user } }) => {
        const role = await getUserRole(supabase, user);
        const { data: project } = await supabase.from('projects').select('agency_id').eq('id', params.id).single();
        const owner = role === ROLE_ADMIN || (role === ROLE_AGENCY && project?.agency_id === user?.id);
        if (!owner) return fail(403, { error: 'Unauthorized' });

        const formData = await request.formData();
        const project_name = formData.get('project_name');
        // Lowercase: client access is matched on email (auth emails are
        // lowercase) — a mixed-case value here would silently revoke the
        // client's portal access.
        const client_email = (formData.get('client_email') || '').toString().trim().toLowerCase() || null;
        const brand_color = formData.get('brand_color') || '#171717';
        const logo_url = formData.get('logo_url') || null;
        const booking_url = (formData.get('booking_url') || '').toString().trim() || null;
        if (booking_url) {
            if (booking_url.length > 500) return fail(400, { error: 'Booking link too long.' });
            if (!/^https:\/\//i.test(booking_url))
                return fail(400, { error: 'Booking link must start with https://' });
        }

        const { error } = await supabase.from('projects').update({
            project_name, client_email, brand_color, logo_url, booking_url
        }).eq('id', params.id);

        if (error) {
            if (/booking_url/i.test(error.message)) {
                return fail(500, {
                    error: 'Booking links need migration 010 applied first — nothing was saved. Apply 010, then retry.'
                });
            }
            return fail(500, { error: error.message });
        }
        throw redirect(303, `/dashboard/${params.id}`);
    }
};
