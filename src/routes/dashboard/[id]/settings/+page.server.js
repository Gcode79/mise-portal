import { error, fail, redirect } from '@sveltejs/kit';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { validateProjectDeletion } from '$lib/projectDeletion.js';
import { canRunDestructiveControls, SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { resolveBrandColor } from '$lib/brandColor.js';
import { errorText } from '$lib/log.js';
import { sweepStorageCleanup } from '$lib/storageCleanup.js';

export const load = async ({ params, locals: { supabase, user } }) => {
    // P2 RETIREMENT (2026-10-14): project settings live on /project/[id]
    // (the Project management card — Edit/Delete/Suspend/Archive, homed
    // by P1 with identical gates). The actions below stay in place (no
    // data path deleted); the page itself is a redirect now.
    throw redirect(303, `/project/${params.id}`);

    const role = await getUserRole(supabase, user);

    const { data: project } = await supabase.from('projects').select('*').eq('id', params.id).single();
    if (!project) throw error(404, 'Project not found');

    // Pass 2 Item 2 remediation (2026-11-07): strictly the owning studio.
    const owner = project.agency_id === user?.id;
    if (!owner) throw redirect(303, `/dashboard/${params.id}`);

    return { project, userEmail: user?.email ?? '' };
};

export const actions = {
    updateProject: async ({ request, params, locals: { supabase, user } }) => {
        const role = await getUserRole(supabase, user);
        const { data: project } = await supabase.from('projects').select('agency_id').eq('id', params.id).single();
        // Pass 2 Item 2 remediation (2026-11-07): strictly the owning
        // studio — a cross-studio admin is denied regardless of any
        // support session (client_email is the client's access key).
        const owner = project?.agency_id === user?.id;
        if (!owner) return fail(403, { error: 'Unauthorized' });

        const formData = await request.formData();
        const project_name = formData.get('project_name');
        // Lowercase: client access is matched on email (auth emails are
        // lowercase) — a mixed-case value here would silently revoke the
        // client's portal access.
        const client_email = (formData.get('client_email') || '').toString().trim().toLowerCase() || null;
        const brand = resolveBrandColor(formData, '#171717');
        if (brand.error) return fail(400, { error: brand.error });
        const brand_color = brand.color;
        const logo_url = (formData.get('logo_url') || '').toString().trim() || null;
        if (logo_url) {
            if (logo_url.length > 500) return fail(400, { error: 'Logo link too long.' });
            if (!/^https:\/\//i.test(logo_url))
                return fail(400, { error: 'Logo link must start with https://' });
        }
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
            console.error('project settings save failed:', errorText(error));
            return fail(500, { error: 'Could not save settings. Please try again.' });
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
        if (!project) return fail(404, { error: 'Project not found', deleteProject: true });
        // B1 (2026-10-29): delete is owner-only — agency match, no admin
        // bypass. An admin on another studio's project gets the locked
        // support-view reason, never a silent no-op.
        if (!canRunDestructiveControls(user?.id, project))
            return fail(403, { error: role === ROLE_ADMIN ? SUPPORT_VIEW_BLOCK_REASON : 'Unauthorized', deleteProject: true });

        const formData = await request.formData();
        const typedName = (formData.get('confirm_name') || '').toString();

        // Financial guard: any paid invoice blocks deletion. Money history is
        // never destroyed by a project delete — count only, no row data.
        // NOTE: public.invoices has RLS enabled with no user-facing SELECT
        // policies, so this MUST use the admin client. The user-scoped client
        // always counts 0 (RLS deny-all), which would make this guard dead
        // and let the call fall through to the RPC's generic error.
        const admin = getAdminClient();
        const { count: paidCount, error: paidErr } = await admin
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

        // Atomic wipe (migration 031): the RPC re-verifies ownership, the
        // typed name, and the paid-invoice guard inside one transaction,
        // then deletes every child row and the project row. Any failure
        // rolls the whole transaction back — partial deletion is
        // impossible, so "nothing was changed" is finally an honest error.
        // Storage objects are queued in the cleanup ledger in the same
        // transaction; the RPC returns how many were queued.
        const { data: queued, error: rpcErr } = await admin.rpc('delete_project', {
            p_project_id: params.id,
            p_actor_id: user?.id ?? null,
            p_typed_name: typedName
        });
        if (rpcErr) {
            console.error('project delete: atomic wipe failed', params.id, rpcErr.message);
            return fail(500, {
                error: 'Project could not be deleted — nothing was changed. Try again or contact support.',
                deleteProject: true
            });
        }

        // Best-effort immediate storage cleanup. Anything left pending is
        // swept by POST /api/cron/storage-cleanup; the ledger is the
        // record either way, so orphaned objects are never silent.
        if ((queued ?? 0) > 0) {
            const sweep = await sweepStorageCleanup(admin, { projectId: params.id });
            if (!sweep.ok) console.error('project delete: immediate storage sweep failed', params.id);
        }

        // Joshua's call: land back on the project dashboard after deletion.
        throw redirect(303, '/dashboard');
    }
};
