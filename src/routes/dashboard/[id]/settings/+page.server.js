import { error, fail, redirect } from '@sveltejs/kit';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { validateProjectDeletion, PROJECT_DELETE_CHILD_TABLES } from '$lib/projectDeletion.js';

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
    },

    deleteProject: async ({ request, params, locals: { supabase, user } }) => {
        const role = await getUserRole(supabase, user);
        const { data: project } = await supabase
            .from('projects')
            .select('id, agency_id, project_name')
            .eq('id', params.id)
            .single();
        const owner = role === ROLE_ADMIN || (role === ROLE_AGENCY && project?.agency_id === user?.id);
        if (!owner) return fail(403, { error: 'Unauthorized', deleteProject: true });
        if (!project) return fail(404, { error: 'Project not found', deleteProject: true });

        const formData = await request.formData();
        const typedName = (formData.get('confirm_name') || '').toString();

        // Financial guard: any paid invoice blocks deletion. Money history is
        // never destroyed by a project delete — count only, no row data.
        const { count: paidCount, error: paidErr } = await supabase
            .from('invoices')
            .select('id', { count: 'exact', head: true })
            .eq('project_id', params.id)
            .eq('status', 'paid');
        if (paidErr)
            return fail(500, { error: 'Could not verify invoice history — deletion aborted.', deleteProject: true });

        const guardError = validateProjectDeletion({
            expectedName: project.project_name,
            typedName,
            paidInvoiceCount: paidCount ?? 0
        });
        if (guardError) return fail(400, { error: guardError, deleteProject: true });

        // Privileged wipe: the admin client runs the cascade after the owner
        // check above, so a partially-applied delete can't leave orphaned
        // rows where RLS delete coverage is uncertain. Children first, then
        // the project row.
        const admin = getAdminClient();

        // Collect storage paths before the workspace_files rows disappear.
        const { data: files } = await admin
            .from('workspace_files')
            .select('file_path')
            .eq('project_id', params.id);
        const storagePaths = (files || []).map((f) => f.file_path).filter(Boolean);

        for (const table of PROJECT_DELETE_CHILD_TABLES) {
            const { error: childErr } = await admin.from(table).delete().eq('project_id', params.id);
            if (childErr) {
                return fail(500, {
                    error: `Deletion stopped while clearing ${table} — nothing else was removed. Try again or contact support.`,
                    deleteProject: true
                });
            }
        }

        if (storagePaths.length) {
            const { error: storageErr } = await admin.storage.from('workspace_files').remove(storagePaths);
            if (storageErr) console.error('project delete: storage cleanup failed', params.id, storageErr.message);
        }

        const { error: projectErr } = await admin.from('projects').delete().eq('id', params.id);
        if (projectErr) return fail(500, { error: 'Project could not be deleted.', deleteProject: true });

        // Joshua's call: land back on the project dashboard after deletion.
        throw redirect(303, '/dashboard');
    }
};
