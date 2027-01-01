import { errorText } from '../../../lib/log.js';
import { error, fail, redirect } from '@sveltejs/kit';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY, ROLE_CLIENT } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canRunDestructiveControls, SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { listInvites, listMembers } from '$lib/invites.js';
import { resendInvoice, voidInvoice } from '$lib/invoices.js';
import { requireStudioWriteAccess, loadSubscriptionProfile } from '$lib/subscription.js';
import { vaultCapForPlan, studioUsage, formatBytes, canAccessProject } from '$lib/vault.js';
import { sendEmail, portalBaseUrl } from '$lib/email.js';
import { agencyBrand } from '$lib/vaultRelease.js';
import { isArchivedProject, archivedProjectRedirectTarget } from '$lib/projectGuards.js';

/** Agency-side access — DENIAL form (Pass 2 Item 2 remediation,
 * 2026-11-07): strictly the owning studio (agency_id match). This page
 * is retired (its load redirects); its still-live actions are denied to
 * everyone else — including a cross-studio admin, with or without a
 * support session. Removal of the duplicate actions is a separate
 * product decision; this is containment, not removal.
 * @param {any} locals @param {any} project
 */
const isOwner = async (locals, project) => {
    return project?.agency_id === locals.user?.id;
};

export const load = async ({ params, locals }) => {
    const { id } = params;

    // P2 RETIREMENT (2026-10-14): this view is retired — every function
    // it owned (milestones, invoice resend/void, the vault file
    // lifecycle, upload) is homed on /project/[id], whose load enforces
    // access. The actions below stay in place (no data path deleted);
    // the page itself is a redirect now.
    if (id) throw redirect(303, `/project/${id}`);

    const { data: project, error: projectError } = await locals.supabase
        .from('projects')
        .select('*')
        .eq('id', id)
        .single();

    if (projectError || !project) {
        throw error(404, 'Workspace not found or access denied');
    }

    const role = await getUserRole(locals.supabase, locals.user);
    const owner = await isOwner(locals, project);

    // Role-gated to 'client' on purpose. An unscoped client_email comparison
    // would admit any authenticated user whose address was recorded as this
    // project's client_email, including an agency or admin that does not own
    // it. Admins and owning agencies already returned true via isOwner().
    const isClient =
        role === ROLE_CLIENT &&
        !!project?.client_email &&
        project.client_email.toLowerCase() === locals.user?.email?.toLowerCase();

    if (!owner && !isClient) {
        throw error(403, 'Unauthorized: You do not have access to this workspace.');
    }

    // Archived projects are read-only history: bounce to the dashboard,
    // where View archived offers Restore. Matches the archive action's own
    // post-archive redirect, so arriving at an archived project behaves the
    // same as archiving it. Without this, the page renders an archived
    // project as ACTIVE (the portal correctly 410s it) — the two surfaces
    // disagree about the same row.
    const archivedTarget = archivedProjectRedirectTarget(project);
    if (archivedTarget) {
        throw redirect(303, archivedTarget);
    }

    // PERF-1 (light touch — this view retires with P2): the section
    // reads below the access gates are mutually independent; they
    // launch together. The return's prop loaders start now too.
    /** @type {any[]} */ let filesWithPreview = [];
    /** @type {any} */ let milestonesData = null;
    /** @type {any} */ let activitiesData = null;
    /** @type {any[]} */ let trashedFiles = [];
    /** @type {any[]} */ let liveInvoiceMilestoneIds = [];
    /** @type {any[]} */ let invoices = [];
    let connectOnboarded = false;
    const mediaLightboxP = loadMediaLightboxPref(project?.agency_id);
    const studioNameP = loadStudioName(project?.agency_id);
    const avatarUrlP = loadAvatarUrl(locals.user);
    const invitesP = owner ? loadInvites(id) : Promise.resolve([]);
    const membersP = owner ? loadMembers(id) : Promise.resolve([]);

    const filesTask = (async () => {
        const { data: files, error: filesError } = await locals.supabase
            .from('project_files')
            .select('*')
            .eq('project_id', id)
            .is('deleted_at', null)
            .order('created_at', { ascending: false });

        if (filesError) {
            console.error('Files load error:', errorText(filesError));
        }

        // Premium touch: every file name opens an instant preview. The bucket is
        // private, so mint a short-lived inline signed URL per file here — the
        // lightbox opens with zero additional round-trips when clicked.
        const admin = getAdminClient();
        filesWithPreview = await Promise.all(
            (files || []).map(async (f) => {
                let previewUrl = null;
                // Lock-bypass fix: a client must never receive a bearer signed
                // URL to an unreleased original. Locked files get no previewUrl
                // on the client leg — clients open locked files through
                // /vault/[projectId]/preview/[fileId], which enforces the lock
                // and transform caps. Owners are unaffected.
                const lockedForClient = isClient && !f.released_at;
                if (f.file_path && !lockedForClient) {
                    try {
                        const { data: signed } = await admin.storage
                            .from('workspace_files')
                            .createSignedUrl(f.file_path, 3600);
                        previewUrl = signed?.signedUrl ?? null;
                    } catch (err) {
                        console.error('preview URL failed for', f.id, errorText(err));
                    }
                }
                return { ...f, previewUrl, lockedForClient };
            })
        );
    })();
    const trashTask = (async () => {
        // Trash: soft-deleted files, owner-only. Bytes still exist in storage
        // until permanent delete, so these still count toward the storage cap.
        /** @type {any[]} */
        trashedFiles = [];
        if (owner) {
            const { data: trash, error: trashError } = await locals.supabase
                .from('project_files')
                .select('id, file_name, file_size, file_path, deleted_at')
                .eq('project_id', id)
                .not('deleted_at', 'is', null)
                .order('deleted_at', { ascending: false });
            if (trashError) {
                console.error('Trash load error:', errorText(trashError));
            } else {
                trashedFiles = trash || [];
            }
        }
    })();
    const milestonesTask = (async () => {
        const { data: milestones, error: milestonesError } = await locals.supabase
            .from('project_milestones')
            .select('*')
            .eq('project_id', id)
            .order('created_at', { ascending: true });

        if (milestonesError) {
            console.error('Milestones load error:', errorText(milestonesError));
        }
        milestonesData = milestones;
    })();
    const liveInvTask = (async () => {
        // Milestones carrying a live (sent/overdue) invoice must not offer the
        // "Invoice $X" button again — the issueInvoice action would reject it
        // server-side, so offering it is a dead end. Read via the admin client:
        // invoices has RLS enabled with no user-facing SELECT policies, so a
        // user-scoped read silently returns nothing here.
        /** @type {any[]} */
        liveInvoiceMilestoneIds = [];
        {
            const { data: liveInvs, error: liveInvError } = await getAdminClient()
                .from('invoices')
                .select('milestone_id')
                .eq('project_id', id)
                .in('status', ['sent', 'overdue'])
                .not('milestone_id', 'is', null);
            if (liveInvError) {
                console.error('live invoice lookup failed:', errorText(liveInvError));
            } else {
                liveInvoiceMilestoneIds = [...new Set((liveInvs || []).map(/** @param {any} r */ (r) => r.milestone_id))];
            }
        }
    })();
    const invoicesTask = (async () => {
        // Invoices for this project (history + per-invoice actions). Invoices
        // has RLS enabled with no user-facing SELECT policies, so this reads
        // through the admin client scoped to this project id.
        invoices = [];
        connectOnboarded = false;
        {
            const admin = getAdminClient();
            const { data: invs, error: invError } = await admin
                .from('invoices')
                .select('id, amount_cents, currency, status, due_at, sent_at, paid_at, milestone_id')
                .eq('project_id', id)
                .order('created_at', { ascending: false });
            if (invError) {
                console.error('project invoices lookup failed:', errorText(invError));
            } else {
                invoices = invs || [];
            }
            if (project?.agency_id) {
                const { data: agency } = await admin
                    .from('users')
                    .select('stripe_connect_onboarded')
                    .eq('id', project.agency_id)
                    .maybeSingle();
                connectOnboarded = agency?.stripe_connect_onboarded === true;
            }
        }
    })();
    const activitiesTask = (async () => {
        const { data: activities, error: activitiesError } = await locals.supabase
            .from('project_activities')
            .select('*')
            .eq('project_id', id)
            .order('created_at', { ascending: false });

        if (activitiesError) {
            console.error('Activities load error:', errorText(activitiesError));
        }
        activitiesData = activities;
    })();

    await Promise.all([filesTask, trashTask, milestonesTask, liveInvTask, invoicesTask, activitiesTask]);

    return {
        project,
        files: filesWithPreview,
        trashedFiles,
        milestones: milestonesData || [],
        invoices,
        connectOnboarded,
        activities: activitiesData || [],
        user: locals.user,
        role,
        liveInvoiceMilestoneIds,
        mediaLightbox: await mediaLightboxP,
        studioName: await studioNameP,
        avatarUrl: await avatarUrlP,
        invites: await invitesP,
        members: await membersP
    };
};

/** Studio's lightbox preference. Best-effort: defaults to on pre-011.
 * @param {string | null | undefined} agencyId
 */
const loadMediaLightboxPref = async (agencyId) => {
    if (!agencyId) return true;
    try {
        const { data, error } = await getAdminClient()
            .from('users')
            .select('pref_media_lightbox')
            .eq('id', agencyId)
            .maybeSingle();
        if (error) return true;
        return data?.pref_media_lightbox !== false;
    } catch (e) {
        console.error('lightbox pref load failed:', errorText(e));
        return true;
    }
};

/** Studio's display name for the nav brand. Best-effort: null when unset.
 * @param {string | null | undefined} agencyId
 */
const loadStudioName = async (agencyId) => {
    if (!agencyId) return null;
    try {
        const { data, error } = await getAdminClient()
            .from('users')
            .select('studio_name')
            .eq('id', agencyId)
            .maybeSingle();
        if (error) return null;
        return data?.studio_name || null;
    } catch (e) {
        console.error('studio name load failed:', errorText(e));
        return null;
    }
};

/** Logged-in user's nav photo. Uploaded avatar first, Google OAuth picture
 * as fallback. Best-effort: '' when unset so the initial renders instead.
 * @param {{ id?: string, user_metadata?: Record<string, any> } | null | undefined} user
 */
const loadAvatarUrl = async (user) => {
    if (!user) return '';
    try {
        const { data, error } = await getAdminClient()
            .from('users')
            .select('avatar_url')
            .eq('id', user.id)
            .maybeSingle();
        if (error) return '';
        return (
            data?.avatar_url ??
            user.user_metadata?.avatar_url ??
            user.user_metadata?.picture ??
            ''
        );
    } catch (e) {
        console.error('avatar load failed:', errorText(e));
        return '';
    }
};

/** Best-effort invite/member lists for the studio. Never fails the page.
 * @param {string} projectId
 */
const loadInvites = async (projectId) => {
    try {
        return await listInvites(getAdminClient(), projectId);
    } catch (e) {
        console.error('invites load failed:', errorText(e));
        return [];
    }
};

const loadMembers = async (/** @type {string} */ projectId) => {
    try {
        return await listMembers(getAdminClient(), projectId);
    } catch (e) {
        console.error('members load failed:', errorText(e));
        return [];
    }
};

export const actions = {
    upload: async ({ request, params, locals }) => {
        const { id } = params;
        const formData = await request.formData();
        const file = /** @type {File | null} */ (formData.get('file'));
        // "Lock until paid" checkbox from the upload form (default checked).
        // Checked → the file lands in the vault (is_vault = true) and the
        // payment-triggered release will unlock it. Unchecked → a plain
        // visible file (contracts, briefs). An unchecked checkbox sends no
        // field at all, so presence = locked.
        const lockUntilPaid = formData.has('lock_until_paid');

        if (!file || !file.name || file.size === 0) {
            return fail(400, { error: 'No valid file provided.' });
        }

        // Ownership and the subscription gate run BEFORE bytes hit storage:
        // a blocked studio must never leave orphaned objects behind.
        /** @type {any} */
        const { data: project } = await locals.supabase
            .from('projects')
            .select('client_email, project_name, agency_id, is_archived')
            .eq('id', id)
            .single();

        const owner = await isOwner(locals, project);

        // Entitlement (defense in depth): studio owners AND email-matched
        // clients may upload — client uploads of briefs/assets are a designed
        // feature (they stay visible, never vault-locked, and count against
        // the studio's storage cap). Magic-invite members cannot upload: they
        // 404 on dashboard/[id] (no RLS leg) and the member portal
        // (project/[id]) has no upload action. Without this check, any
        // signed-in user who reached this action could write bytes into
        // another studio's project folder, trigger a notification email to
        // the victim studio, and burn the victim's storage cap. Member
        // upload as a real feature is an explicit product decision (deferred
        // by the owner), not an oversight.
        if (!owner) {
            const access = await canAccessProject(locals.supabase, locals.user, project);
            if (!access.allowed) return fail(403, { error: 'Unauthorized' });
        }

        // Archived projects are read-only history: fail closed before any
        // bytes hit storage or any mutation runs. JS-property check (never a
        // query filter) — is_archived may not exist pre-migration-016, and a
        // filter on a missing column would 500.
        if (isArchivedProject(project)) {
            return fail(410, { error: 'This project has been archived and is no longer accessible.' });
        }

        // Subscription gate: a studio past grace can't upload new deliverables.
        // Client uploads (briefs, assets) are never gated.
        if (owner) {
            const role = await getUserRole(locals.supabase, locals.user);
            const profile = await loadSubscriptionProfile(locals.supabase, /** @type {any} */ (locals.user).id);
            const blocked = requireStudioWriteAccess(
                { role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
                fail
            );
            if (blocked) return blocked;
        }

        const timestamp = Date.now();
        const safeName = file.name.replace(/[^a-zA-Z0-9.\-_]/g, '_');
        const filePath = `${id}/${timestamp}-${safeName}`;

        // Studio-wide storage cap, enforced BEFORE bytes hit storage. The
        // trg_storage_cap trigger (migration 015) is the atomic backstop;
        // this pre-check avoids a wasted upload and names the numbers.
        // Client uploads count too — the bytes land in the studio's storage.
        {
            const admin = getAdminClient();
            const { data: agency } = project.agency_id
                ? await admin.from('users').select('plan').eq('id', project.agency_id).maybeSingle()
                : { data: null };
            const cap = vaultCapForPlan(agency?.plan ?? 'solo');
            const used = await studioUsage(admin, project.agency_id);
            if (used + file.size > cap) {
                return fail(413, {
                    error: `Storage full. This upload is ${formatBytes(file.size)}, which would exceed the studio's ${formatBytes(cap)} cap (${formatBytes(used)} already used across all projects).`
                });
            }
        }

        // Vault lock applies to studio deliverables only. Client uploads
        // (briefs, assets) stay visible — locking a client's own file until
        // they pay makes no sense.
        const vaultLocked = owner && lockUntilPaid;

        // SECURITY: create the metadata row BEFORE uploading bytes.
        // The storage RLS policy denies reads for locked vault files, but
        // only when a project_files row exists. If bytes upload first, there
        // is a window where the object exists with no metadata row, and the
        // policy falls back to project-access-only — exposing a locked file.
        // Inserting the locked row first closes that window.
        const { error: dbError } = await locals.supabase
            .from('project_files')
            .insert({
                project_id: id,
                file_name: file.name,
                file_size: file.size,
                file_path: filePath,
                is_vault: vaultLocked,
                uploaded_by: locals.user?.id
            });

        if (dbError) {
            console.error('Metadata error:', errorText(dbError));
            // The trg_storage_cap trigger is the atomic backstop behind the
            // pre-check above; a concurrent upload may have filled the cap
            // between the check and this insert.
            if (/STORAGE_CAP_EXCEEDED/.test(dbError.message || '')) {
                return fail(413, { error: 'Storage full — the studio cap was reached. Upgrade the plan for more space.' });
            }
            return fail(500, { error: 'Failed to vault file.' });
        }

        const { error: uploadError } = await locals.supabase.storage
            .from('workspace_files')
            .upload(filePath, file);

        if (uploadError) {
            console.error('Storage error:', errorText(uploadError));
            // Best-effort cleanup: the metadata row was created but bytes
            // failed, so remove the row rather than leaving an orphan.
            const { error: cleanupError } = await locals.supabase
                .from('project_files')
                .delete()
                .eq('project_id', id)
                .eq('file_path', filePath);
            if (cleanupError) console.error('Orphan row cleanup failed:', errorText(cleanupError));
            return fail(500, { error: 'Failed to vault file.' });
        }

        // 1. Insert Activity Log with identity context (best-effort, logged).
        {
            const { error: actError } = await locals.supabase.from('project_activities').insert({
                project_id: id,
                action_type: 'upload',
                description: owner
                    ? `Agency uploaded document: ${file.name}${vaultLocked ? ' — locked until paid' : ''}`
                    : `Client uploaded document: ${file.name}`
            });
            if (actError) console.error('upload activity log failed:', errorText(actError));
        }

        // 2. Smart Email Routing via Resend:
        //    agency upload -> notify the client; client upload -> notify the agency owner.
        let recipientEmail = null;
        if (owner) {
            recipientEmail = project?.client_email ?? null;
        } else if (project?.agency_id) {
            try {
                const { data: agency } = await getAdminClient()
                    .from('users')
                    .select('email')
                    .eq('id', project.agency_id)
                    .single();
                recipientEmail = agency?.email ?? null;
            } catch (e) {
                console.error('agency email lookup failed:', errorText(e));
            }
        }

        const emailSubject = owner ? `New Document Vaulted: ${project?.project_name}` : `Client Uploaded File: ${project?.project_name}`;

        // Notification email via the shared sender: white-label branding,
        // a portal link (the old version had none), and reply-to the studio
        // for client-facing mail.
        if (recipientEmail) {
            try {
                const brand = await agencyBrand(getAdminClient(), project?.agency_id);
                const fromName = brand.whiteLabel ? brand.studioName : 'Mise Portal';
                const portalLink = owner
                    ? `${portalBaseUrl()}/project/${id}`
                    : `${portalBaseUrl()}/dashboard/${id}`;
                const emailText = owner
                    ? `A new document (${file.name}) has been securely vaulted for your project "${project?.project_name}".\n\nView it in your portal:\n${portalLink}`
                    : `Your client just uploaded a new document (${file.name}) to "${project?.project_name}".\n\nView it:\n${portalLink}`;
                await sendEmail(
                    recipientEmail,
                    emailSubject,
                    emailText,
                    fromName,
                    owner ? brand.ownerEmail : null
                );
            } catch (err) {
                console.error('upload notification email failed:', errorText(err));
            }
        }

        return { success: true };
    },

    download: async ({ request, params, locals }) => {
        const formData = await request.formData();
        const path = /** @type {string} */ (formData.get('file_path'));
        const fileName = /** @type {string | boolean | undefined} */ (formData.get('file_name') || true);

        // Verify the path belongs to a live (non-trashed) file on this
        // project. Without this, a crafted file_path could mint a signed
        // URL for a trashed file — or any other path in the bucket.
        {
            const { data: project } = await locals.supabase.from('projects').select('agency_id').eq('id', params.id).single();
            // Owner-only: clients download through the /vault/[projectId]/…
            // routes (signed URLs minted in load), never this form action. A
            // previous isClient leg was dead code — project.client_email was
            // never selected, so it always 403'd — and has been removed
            // rather than left misleading future readers.
            if (!(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });

            const { data: row } = await getAdminClient()
                .from('project_files')
                .select('id')
                .eq('project_id', params.id)
                .eq('file_path', path)
                .is('deleted_at', null)
                .maybeSingle();
            if (!row) return fail(404, { error: 'File not found.' });
        }

        // The { download: fileName } option forces the Content-Disposition: attachment header
        const { data, error } = await locals.supabase.storage
            .from('workspace_files')
            .createSignedUrl(path, 60, { download: fileName });

        if (error || !data) {
            console.error('Download error:', errorText(error));
            return fail(500, { error: 'Failed to generate secure link.' });
        }

        throw redirect(303, data.signedUrl);
    },

    addMilestone: async ({ request, params, locals }) => {
        const { data: project, error: projectError } = await locals.supabase.from('projects').select('agency_id').eq('id', params.id).single();
        if (projectError || !(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });

        // Subscription gate: a studio past grace can't add milestones.
        {
            const role = await getUserRole(locals.supabase, locals.user);
            const profile = await loadSubscriptionProfile(locals.supabase, /** @type {any} */ (locals.user).id);
            const blocked = requireStudioWriteAccess(
                { role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
                fail
            );
            if (blocked) return blocked;
        }

        const { id } = params;
        const formData = await request.formData();
        const title = (formData.get('title') || '').toString().trim();
        const dueDateRaw = (formData.get('due_date') || '').toString().trim();
        const amountRaw = (formData.get('amount') || '').toString().trim();

        if (!title) return fail(400, { error: 'Title is required' });

        let amountCents = null;
        if (amountRaw) {
            const dollars = Number(amountRaw);
            if (!Number.isFinite(dollars) || dollars <= 0) {
                return fail(400, { error: 'Milestone amount must be greater than zero.' });
            }
            amountCents = Math.round(dollars * 100);
        }

        // Tier cap (Solo 3 / Studio 10 / White-Label unlimited) is enforced
        // atomically inside create_project_milestone(): the project row is
        // locked first, so concurrent inserts serialize instead of both
        // passing a count check. Cap breaches raise MILESTONE_CAP_EXCEEDED.
        const admin = getAdminClient();
        const { error } = await admin.rpc('create_project_milestone', {
            p_project_id: id,
            p_title: title,
            p_amount_cents: amountCents,
            p_due_date: dueDateRaw || null
        });

        if (error) {
            if (error.message && error.message.includes('MILESTONE_CAP_EXCEEDED')) {
                return fail(400, { error: 'Your plan has reached its milestone limit for this project. Upgrade for more.' });
            }
            console.error('addMilestone failed:', errorText(error));
            return fail(500, { error: 'Failed to add milestone' });
        }

        await admin.from('project_activities').insert({
            project_id: id,
            action_type: 'add_milestone',
            description:
                'Added roadmap milestone: ' + title +
                (amountCents ? ` ($${(amountCents / 100).toFixed(2)})` : '')
        });

        return { success: true };
    },

    // Explicit file -> milestone assignment. The studio assigns; nothing is
    // inferred. A file on a milestone releases ONLY via that milestone's paid
    // invoice - a general invoice never touches it.
    assignFileMilestone: async ({ request, params, locals }) => {
        const { data: project, error: projectError } = await locals.supabase.from('projects').select('agency_id').eq('id', params.id).single();
        if (projectError || !(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });

        // Subscription gate: a studio past grace can't reassign files.
        {
            const role = await getUserRole(locals.supabase, locals.user);
            const profile = await loadSubscriptionProfile(locals.supabase, /** @type {any} */ (locals.user).id);
            const blocked = requireStudioWriteAccess(
                { role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
                fail
            );
            if (blocked) return blocked;
        }

        const formData = await request.formData();
        const fileId = (formData.get('file_id') || '').toString();
        const milestoneRaw = (formData.get('milestone_id') || '').toString().trim();
        if (!fileId) return fail(400, { error: 'File is required.' });

        const admin = getAdminClient();

        const { data: file, error: fileError } = await admin
            .from('project_files')
            .select('id, released_at')
            .eq('id', fileId)
            .eq('project_id', params.id)
            .is('deleted_at', null)
            .maybeSingle();
        if (fileError) {
            console.error('assignFileMilestone file lookup failed:', errorText(fileError));
            return fail(500, { error: 'Could not verify the file. Try again.' });
        }
        if (!file) return fail(404, { error: 'File not found on this project.' });
        if (file.released_at) {
            return fail(400, { error: 'Released files cannot be reassigned to a milestone.' });
        }

        let milestoneId = null;
        let milestoneTitle = null;
        if (milestoneRaw) {
            const { data: ms, error: msError } = await admin
                .from('project_milestones')
                .select('id, title, paid_at')
                .eq('id', milestoneRaw)
                .eq('project_id', params.id)
                .maybeSingle();
            if (msError) {
                console.error('assignFileMilestone milestone lookup failed:', errorText(msError));
                return fail(500, { error: 'Could not verify the milestone. Try again.' });
            }
            if (!ms) return fail(400, { error: 'Milestone not found on this project.' });
            if (ms.paid_at) return fail(400, { error: 'Cannot assign files to an already-paid milestone.' });
            milestoneId = ms.id;
            milestoneTitle = ms.title;
        }

        const { error } = await admin
            .from('project_files')
            .update({ milestone_id: milestoneId })
            .eq('id', fileId)
            .eq('project_id', params.id)
            .is('deleted_at', null);

        if (error) return fail(500, { error: 'Failed to assign milestone.' });

        {
            const { error: actError } = await admin.from('project_activities').insert({
                project_id: params.id,
                action_type: 'update_milestone',
                description: milestoneId
                    ? `Assigned a file to milestone "${milestoneTitle}".`
                    : 'Removed a file from its milestone.'
            });
            if (actError) console.error('assignFileMilestone activity log failed:', errorText(actError));
        }

        return { success: true };
    },

    updateMilestone: async ({ request, params, locals }) => {
        const { data: project, error: projectError } = await locals.supabase.from('projects').select('agency_id').eq('id', params.id).single();
        if (projectError || !(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });

        // Subscription gate: a studio past grace can't edit milestones.
        {
            const role = await getUserRole(locals.supabase, locals.user);
            const profile = await loadSubscriptionProfile(locals.supabase, /** @type {any} */ (locals.user).id);
            const blocked = requireStudioWriteAccess(
                { role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
                fail
            );
            if (blocked) return blocked;
        }

        const { id } = params;
        const formData = await request.formData();
        const milestoneId = (formData.get('milestone_id') || '').toString();
        const status = (formData.get('status') || '').toString();
        const amountRaw = (formData.get('amount') || '').toString().trim();

        if (!milestoneId) return fail(400, { error: 'Milestone is required.' });

        const admin = getAdminClient();
        const { data: ms, error: msError } = await admin
            .from('project_milestones')
            .select('id, title, amount_cents, paid_at')
            .eq('id', milestoneId)
            .eq('project_id', id)
            .maybeSingle();
        if (msError || !ms) return fail(404, { error: 'Milestone not found on this project.' });

        const patch = {};
        if (status && ['pending', 'in_progress', 'completed'].includes(status)) {
            patch.status = status;
        }
        if (formData.has('amount')) {
            let nextCents = null;
            if (amountRaw) {
                const dollars = Number(amountRaw);
                if (!Number.isFinite(dollars) || dollars <= 0) {
                    return fail(400, { error: 'Milestone amount must be greater than zero.' });
                }
                nextCents = Math.round(dollars * 100);
            }
            if (nextCents !== ms.amount_cents) {
                // The amount is locked once money has moved: the invoice was
                // issued for exactly this number, so changing it would orphan
                // the invoice/milestone link.
                if (ms.paid_at) {
                    return fail(400, { error: 'A paid milestone\u2019s amount cannot be changed.' });
                }
                const { data: liveInv, error: liveInvError } = await admin
                    .from('invoices')
                    .select('id')
                    .eq('milestone_id', milestoneId)
                    .in('status', ['sent', 'overdue'])
                    .limit(1)
                    .maybeSingle();
                if (liveInvError) {
                    console.error('updateMilestone live-invoice lookup failed:', errorText(liveInvError));
                    return fail(500, { error: 'Could not verify the milestone\u2019s invoices. Try again.' });
                }
                if (liveInv) {
                    return fail(400, { error: 'Void the milestone\u2019s invoice before changing its amount.' });
                }
                patch.amount_cents = nextCents;
            }
        }

        if (Object.keys(patch).length === 0) return { success: true };

        const { error } = await admin
            .from('project_milestones')
            .update(patch)
            .eq('id', milestoneId)
            .eq('project_id', id);

        if (error) return fail(500, { error: 'Failed to update milestone' });

        const changes = [];
        if (patch.status) changes.push(`status to ${patch.status}`);
        if ('amount_cents' in patch) {
            changes.push(
                patch.amount_cents
                    ? `amount to $${(patch.amount_cents / 100).toFixed(2)}`
                    : 'amount cleared'
            );
        }
        {
            const { error: actError } = await admin.from('project_activities').insert({
                project_id: id,
                action_type: 'update_milestone',
                description: `Updated milestone "${ms.title}" (${changes.join(', ')})`
            });
            if (actError) console.error('updateMilestone activity log failed:', errorText(actError));
        }

        return { success: true };
    },

    // Soft delete: the file moves to trash (deleted_at set) instead of being
    // destroyed. The studio can restore it or permanently delete it from
    // the trash section. Idempotent: deleting an already-trashed file is a
    // no-op success, never an error.
    deleteFile: async ({ request, params, locals }) => {
        const { data: project } = await locals.supabase.from('projects').select('agency_id').eq('id', params.id).single();
        if (!(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });

        const { id } = params;
        const formData = await request.formData();
        const fileId = formData.get('file_id');

        if (!fileId) return fail(400, { error: 'Missing file identifier' });

        const admin = getAdminClient();
        const { data: file, error: lookupError } = await admin
            .from('project_files')
            .select('id, file_name, deleted_at')
            .eq('id', fileId)
            .eq('project_id', id)
            .maybeSingle();

        if (lookupError) {
            console.error('Trash lookup failed:', errorText(lookupError));
            return fail(500, { error: 'Could not move file to trash.' });
        }
        if (!file) return fail(404, { error: 'File not found on this project.' });
        if (file.deleted_at) return { success: true, trashed: true };

        const { error: trashError } = await admin
            .from('project_files')
            .update({ deleted_at: new Date().toISOString() })
            .eq('id', fileId)
            .eq('project_id', id)
            .is('deleted_at', null);

        if (trashError) {
            console.error('Trash update failed:', errorText(trashError));
            return fail(500, { error: 'Could not move file to trash.' });
        }

        await admin.from('project_activities').insert({
            project_id: id,
            action_type: 'delete_file',
            description: `Moved "${file.file_name}" to trash`
        });

        return { success: true, trashed: true };
    },

    // Restore a trashed file back to the vault.
    restoreFile: async ({ request, params, locals }) => {
        const { data: project } = await locals.supabase.from('projects').select('agency_id').eq('id', params.id).single();
        if (!(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });

        const { id } = params;
        const formData = await request.formData();
        const fileId = formData.get('file_id');

        if (!fileId) return fail(400, { error: 'Missing file identifier' });

        const admin = getAdminClient();
        const { data: file, error: lookupError } = await admin
            .from('project_files')
            .select('id, file_name, deleted_at')
            .eq('id', fileId)
            .eq('project_id', id)
            .maybeSingle();

        if (lookupError) {
            console.error('Restore lookup failed:', errorText(lookupError));
            return fail(500, { error: 'Could not restore file.' });
        }
        if (!file) return fail(404, { error: 'File not found on this project.' });
        if (!file.deleted_at) return fail(400, { error: 'That file is not in trash.' });

        const { error: restoreError } = await admin
            .from('project_files')
            .update({ deleted_at: null })
            .eq('id', fileId)
            .eq('project_id', id)
            .not('deleted_at', 'is', null);

        if (restoreError) {
            console.error('Restore update failed:', errorText(restoreError));
            return fail(500, { error: 'Could not restore file.' });
        }

        await admin.from('project_activities').insert({
            project_id: id,
            action_type: 'restore_file',
            description: `Restored "${file.file_name}" from trash`
        });

        return { success: true, restored: true };
    },

    // Permanent delete: only from trash, never directly. This is the one
    // irreversible step — storage bytes are removed first, then the row.
    // Requiring trash-first kills the misclick-to-destroy path entirely.
    permanentDeleteFile: async ({ request, params, locals }) => {
        const { data: project } = await locals.supabase.from('projects').select('agency_id').eq('id', params.id).single();
        if (!(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });

        const { id } = params;
        const formData = await request.formData();
        const fileId = formData.get('file_id');

        if (!fileId) return fail(400, { error: 'Missing file identifier' });

        const admin = getAdminClient();
        const { data: file, error: lookupError } = await admin
            .from('project_files')
            .select('id, file_name, file_path, deleted_at')
            .eq('id', fileId)
            .eq('project_id', id)
            .maybeSingle();

        if (lookupError) {
            console.error('Permanent delete lookup failed:', errorText(lookupError));
            return fail(500, { error: 'Could not delete file.' });
        }
        if (!file) return fail(404, { error: 'File not found on this project.' });
        if (!file.deleted_at) {
            return fail(400, { error: 'Move the file to trash first — permanent delete is only available from trash.' });
        }

        const { error: storageError } = await admin.storage
            .from('workspace_files')
            .remove([file.file_path]);

        if (storageError) {
            console.error('Storage Deletion Error:', errorText(storageError));
            return fail(500, { error: 'Failed to remove file from vault.' });
        }

        const { error: dbError } = await admin
            .from('project_files')
            .delete()
            .eq('id', fileId)
            .not('deleted_at', 'is', null);

        if (dbError) {
            console.error('Database Deletion Error:', errorText(dbError));
            return fail(500, { error: 'File removed, but metadata cleanup failed.' });
        }

        await admin.from('project_activities').insert({
            project_id: id,
            action_type: 'delete_file',
            description: `Permanently deleted "${file.file_name}"`
        });

        return { success: true, deleted: true };
    },

    archiveProject: async ({ params, locals }) => {
        const { data: project } = await locals.supabase.from('projects').select('agency_id').eq('id', params.id).single();
        // B1 (2026-10-29): archive is owner-only (agency match). Admin on
        // another studio's project: the locked support-view reason.
        if (!canRunDestructiveControls(locals.user?.id, project)) {
            const role = await getUserRole(locals.supabase, locals.user);
            return fail(403, { error: role === ROLE_ADMIN ? SUPPORT_VIEW_BLOCK_REASON : 'Unauthorized' });
        }
        const { id } = params;

        const { data: archivedRows, error } = await locals.supabase.from('projects').update({ is_archived: true }).eq('id', id).select('id');
        if (error) { console.error('project archive failed:', errorText(error)); return fail(500, { error: 'Could not archive the project. Please try again.' }); }
        if (!archivedRows?.length) return fail(500, { error: 'Archive did not take effect — nothing was changed.' });

        throw redirect(303, '/dashboard');
    },

    suspendClient: async ({ params, locals }) => {
        const { data: project } = await locals.supabase.from('projects').select('agency_id, project_name').eq('id', params.id).single();
        if (!(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });
        const { id } = params;

        const { error } = await locals.supabase.from('projects').update({ client_suspended: true }).eq('id', id);
        if (error) { console.error('client suspension failed:', errorText(error)); return fail(500, { error: 'Could not suspend client access. Please try again.' }); }

        // Every important state change leaves a record — no silent failures.
        const { error: actError } = await getAdminClient().from('project_activities').insert({
            project_id: id,
            action_type: 'client_suspended',
            description: `Client access suspended for ${project?.project_name ?? 'the project'} — the studio keeps working, the client sees a suspended wall.`
        });
        if (actError) console.error('suspend activity log failed:', errorText(actError));

        return { success: true, clientSuspended: true };
    },

    resumeClient: async ({ params, locals }) => {
        const { data: project } = await locals.supabase.from('projects').select('agency_id, project_name').eq('id', params.id).single();
        if (!(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });
        const { id } = params;

        const { error } = await locals.supabase.from('projects').update({ client_suspended: false }).eq('id', id);
        if (error) { console.error('client reinstatement failed:', errorText(error)); return fail(500, { error: 'Could not reinstate client access. Please try again.' }); }

        const { error: actError } = await getAdminClient().from('project_activities').insert({
            project_id: id,
            action_type: 'client_reinstated',
            description: `Client access reinstated for ${project?.project_name ?? 'the project'}.`
        });
        if (actError) console.error('resume activity log failed:', errorText(actError));

        return { success: true, clientSuspended: false };
    },

    resendInvoice: async ({ request, params, locals }) => {
        const { data: project } = await locals.supabase.from('projects').select('agency_id').eq('id', params.id).single();
        if (!(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });

        const formData = await request.formData();
        const invoiceId = (formData.get('invoice_id') || '').toString();
        if (!invoiceId) return fail(400, { error: 'Invoice is required.' });

        try {
            await resendInvoice({ admin: getAdminClient(), invoiceId, projectId: params.id });
            return { success: true, resent: true };
        } catch (e) {
            console.error('resendInvoice failed:', errorText(e));
            return fail(400, { error: e instanceof Error ? e.message : 'Could not re-send the invoice.' });
        }
    },

    voidInvoice: async ({ request, params, locals }) => {
        const { data: project } = await locals.supabase.from('projects').select('agency_id').eq('id', params.id).single();
        if (!(await isOwner(locals, project))) return fail(403, { error: 'Unauthorized' });

        const formData = await request.formData();
        const invoiceId = (formData.get('invoice_id') || '').toString();
        if (!invoiceId) return fail(400, { error: 'Invoice is required.' });

        try {
            await voidInvoice({ admin: getAdminClient(), invoiceId, projectId: params.id });
            return { success: true, voided: true };
        } catch (e) {
            console.error('voidInvoice failed:', errorText(e));
            return fail(400, { error: e instanceof Error ? e.message : 'Could not void the invoice.' });
        }
    }
};
