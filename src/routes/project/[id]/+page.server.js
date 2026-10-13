// src/routes/project/[id]/+page.server.js
import { fail, error } from '@sveltejs/kit';
import { getSupabase } from '$lib/supabaseClient.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canAccessProject, canManageVault, isClientSuspended, loadProjectForUser } from '$lib/vault.js';
import { getInvoiceAgency, issueInvoice, matchFailedLiveInvoices, annotateInvoicePaymentStates } from '$lib/invoices.js';
import { createRetainer, pauseRetainer, resumeRetainer, cancelRetainer } from '$lib/retainers.js';
import {
	createContract,
	sendContract,
	signContract,
	voidContract,
	listContracts,
	verifyContract
} from '$lib/contracts.js';
import {
	addIntakeQuestion,
	deleteIntakeQuestion,
	listIntakeQuestions,
	listIntakeResponses,
	getRespondentAnswers,
	submitIntakeAnswers,
	QUESTION_TYPES
} from '$lib/intake.js';
import { getConnectState } from '$lib/connect.js';
import { sendEmail, portalBaseUrl, sendContractEmail, notifyStudioContractSigned, notifyStudioIntakeSubmitted } from '$lib/email.js';
import { getUserRole, ROLE_CLIENT } from '$lib/roles.js';
import { isArchivedProject } from '$lib/projectGuards.js';
import { requireStudioWriteAccess, loadSubscriptionProfile } from '$lib/subscription.js';
import { isFeatureEnabled, FLAG_UI_MIRROR } from '$lib/features.js';

/**
 * Entitlement for this project is decided by canAccessProject() in
 * $lib/vault.js, which is now the single source of truth shared with
 * dashboard/[id] and the vault routes. The rule it encodes:
 *
 *   admin     -> always
 *   agency    -> only the owning agency (project.agency_id === user.id)
 *   client    -> only when their email matches project.client_email
 *   otherwise -> denied
 *
 * The role gate on the client_email branch is load-bearing: without it, any
 * authenticated user whose address happened to be recorded as a project's
 * client_email would be let in, including an agency or admin that does not own
 * the project.
 *
 * This is deliberately in code as well as in RLS: RLS is the backstop, and a
 * route that trusts it alone is one policy regression away from an IDOR.
 */

/**
 * Client-only actions (approve / unapprove / requestRevision): the caller
 * must be the client leg, not the studio owner. canAccessProject() already
 * returns the authoritative role; the portal UI gates the same way
 * (isClientViewer = vaultRole === 'client').
 * @param {{ allowed: boolean, role: string | null }} access
 * @param {string} what the action being attempted, for the error message
 */
function requireClientLeg(access, what) {
	if (access.role !== ROLE_CLIENT) {
		return fail(403, { error: `Only the project client can ${what}.` });
	}
	return null;
}

/**
 * Archived projects are read-only history — not payable, not mutable.
 * load enforces this with a 410, but SvelteKit form actions do not re-run
 * load, so every mutating action calls this instead. A crafted POST against
 * an archived project must fail closed.
 * JS property check (not a query filter): is_archived may not exist
 * pre-migration-016, and a missing-column filter would 500; a check on a
 * possibly-undefined property is safe.
 * @param {{ is_archived?: boolean } | null | undefined} project
 */
function failIfArchived(project) {
	if (isArchivedProject(project)) {
		return fail(410, { error: 'This project has been archived and is no longer accessible.' });
	}
	return null;
}

/**
 * Suspended client leg: a client-leg caller whose project is suspended must
 * fail closed on every mutating action. The studio leg is unaffected.
 * SvelteKit form actions do not re-run load, so every client action calls
 * this — a crafted POST against a suspended project must fail closed.
 * JS property check (not a query filter): client_suspended may not exist
 * pre-migration-033, and a missing-column filter would 500; a check on a
 * possibly-undefined property is safe.
 * @param {{ client_suspended?: boolean } | null | undefined} project
 * @param {{ allowed: boolean, role: string | null }} access
 */
function failIfClientSuspended(project, access) {
	if (isClientSuspended(project, access)) {
		return fail(403, { error: 'Client access to this project is suspended. Contact your studio.' });
	}
	return null;
}
/** @type {import('./$types').PageServerLoad} */
export const load = async ({ params, cookies, locals }) => {
	// Auth is enforced by src/hooks.server.js before this runs.
	const supabase = getSupabase(cookies);

	// Magic-invite members have no leg in the user-scoped projects RLS
	// policy, so loadProjectForUser() falls back to a membership-gated
	// admin read of this project id only. Non-members still get the
	// original soft-fail "Project not found."
	const { project, viaMemberFallback } = await loadProjectForUser(supabase, locals.user, params.id);

	// Not-found keeps its original soft-fail contract. RLS already hides other
	// tenants' rows from this user-scoped client, and the member fallback
	// only serves verified members, so this branch means the id does not
	// exist rather than that it belongs to someone else.
	if (!project) {
		return { project: null, deliverable: null, vaultFiles: [], milestones: [], error: 'Project not found.' };
	}

	// Archived projects are read-only history — not payable, not browsable.
	// JS property check (not a query filter): is_archived may not exist
	// pre-migration-016, and a missing-column filter would 500; a check on a
	// possibly-undefined property is safe.
	if (project.is_archived) {
		throw error(410, 'This project has been archived and is no longer accessible.');
	}

	// Defence in depth: RLS already scopes this select, but the route checks
	// entitlement itself so a policy regression cannot expose other tenants.
	const access = await canAccessProject(supabase, locals.user, project);
	if (!access.allowed) {
		// Render in-portal (not a bare error page) and name the signed-in
		// identity: the usual cause is the client signing in with a different
		// address than the studio has on file. The expected address is never
		// revealed here — that stays the studio's to share.
		return {
			project: null,
			deliverable: null,
			vaultFiles: [],
			milestones: [],
			error: `You're signed in as ${locals.user?.email ?? 'an unknown address'}, but this project was shared with a different email address. Ask your studio which email they have on file, or sign in with that address.`
		};
	}

	// Suspended client leg: the studio keeps working, but a client-leg caller
	// (client_email match or invite member) hits the suspended wall instead
	// of the portal. Rendered in-portal, not a bare error page.
	if (isClientSuspended(project, access)) {
		return {
			project: null,
			deliverable: null,
			vaultFiles: [],
			milestones: [],
			suspended: true,
			projectName: project.project_name ?? 'This project'
		};
	}

	// The deliverables RLS policy has the same missing member leg as projects,
	// so a magic-invite member's user-scoped read would silently return no
	// rows. Entitlement was already decided by canAccessProject() above, so
	// the member fallback reads through the admin client scoped to this
	// project id — same scoping, no wider access.
	const { data: deliverable } = await (viaMemberFallback ? getAdminClient() : supabase)
		.from('deliverables')
		.select('*')
		.eq('project_id', project.id)
		// In this MVP, we grab the most recent pending deliverable
		.eq('status', 'pending_approval')
		.order('created_at', { ascending: false })
		.limit(1)
		.single();

	// Vault entries for this project. METADATA ONLY - never the bytes, never a
	// URL. A locked file is listed so the client can see it is coming, but the
	// byte route at /vault/[projectId]/f/[fileId] refuses them until released.
	// The admin client is used here because the studio (not the client) needs to
	// see locked rows too, which the per-user RLS policy would otherwise hide.
	// milestone_id only exists once migration 014 is applied — fall back to
	// the pre-014 select rather than breaking the portal.
	let vaultRows = [];
	{
		const withMs = await getAdminClient()
			.from('project_files')
			.select('id, file_name, file_size, content_type, preview_kind, released_at, created_at, milestone_id')
			.eq('project_id', project.id)
			.eq('is_vault', true)
			.is('deleted_at', null)
			.order('created_at', { ascending: false });
		if (withMs.error && /milestone_id/i.test(withMs.error.message || '')) {
			const { data } = await getAdminClient()
				.from('project_files')
				.select('id, file_name, file_size, content_type, preview_kind, released_at, created_at')
				.eq('project_id', project.id)
				.eq('is_vault', true)
				.is('deleted_at', null)
				.order('created_at', { ascending: false });
			vaultRows = (data || []).map(/** @param {any} r */ (r) => ({ ...r, milestone_id: null }));
		} else if (withMs.error) {
			console.error('project vault files load failed:', withMs.error);
		} else {
			vaultRows = withMs.data || [];
		}
	}

	// Milestones the client can see: title, amount, and paid state. The client
	// needs to know which milestone gates which files. amount_cents/paid_at
	// only exist once migration 014 is applied — same fallback as above.
	let milestoneRows = [];
	{
		const withAmt = await getAdminClient()
			.from('project_milestones')
			.select('id, title, amount_cents, paid_at, status')
			.eq('project_id', project.id)
			.order('created_at', { ascending: true });
		if (withAmt.error && /amount_cents|paid_at/i.test(withAmt.error.message || '')) {
			const { data } = await getAdminClient()
				.from('project_milestones')
				.select('id, title, status')
				.eq('project_id', project.id)
				.order('created_at', { ascending: true });
			milestoneRows = (data || []).map(/** @param {any} r */ (r) => ({ ...r, amount_cents: null, paid_at: null }));
		} else if (withAmt.error) {
			console.error('project milestones load failed:', withAmt.error);
		} else {
			milestoneRows = withAmt.data || [];
		}
	}

	// It's okay if there's no pending deliverable; the UI handles it.
	// Invoices for this project (metadata only). Served via the admin client
	// like the vault rows; entitlement was already checked above.
	//
	// Milestone columns only exist once migration 014 is applied, so a
	// schema-error falls back to the pre-014 select instead of breaking
	// the portal.
	const admin = getAdminClient();
	let invoiceRows = [];
	{
		const withMs = await admin
			.from('invoices')
			.select('id, amount_cents, currency, status, due_at, sent_at, paid_at, created_at, stripe_checkout_session_id, milestone_id, project_milestones(title)')
			.eq('project_id', project.id)
			.order('created_at', { ascending: false });
		if (withMs.error && /milestone_id|project_milestones/i.test(withMs.error.message || '')) {
			const { data } = await admin
				.from('invoices')
				.select('id, amount_cents, currency, status, due_at, sent_at, paid_at, created_at, stripe_checkout_session_id')
				.eq('project_id', project.id)
				.order('created_at', { ascending: false });
			invoiceRows = (data || []).map(/** @param {any} r */ (r) => ({ ...r, milestone_id: null, milestone_title: null }));
		} else if (withMs.error) {
			console.error('project invoice load failed:', withMs.error);
		} else {
			invoiceRows = (withMs.data || []).map(/** @param {any} r */ (r) => ({
				...r,
				milestone_title: r.project_milestones?.title ?? null
			}));
		}
	}
	// Live checkout state: an invoice with an open Stripe session shows
	// "Payment pending" (+ Resume) instead of a bare "Pay now", so a client
	// who went to Stripe and came back never thinks the payment vanished.
	// Fail-closed inside: rows stay unannotated on any Stripe/config error.
	await annotateInvoicePaymentStates(invoiceRows);

	// The studio's Connect state gates the "issue invoice" form.
	const canIssue = canManageVault(access);
	let connectOnboarded = false;
	if (canIssue && project.agency_id) {
		const agency = await getInvoiceAgency(admin, project.agency_id);
		connectOnboarded = agency?.stripe_connect_onboarded === true;
	}

	// Studio branding for the client portal. Best-effort: before migration
	// 011 these columns do not exist, so a failed select falls back to
	// neutral branding rather than failing the page.
	let studioName = null;
	let whiteLabel = false;
	try {
		const { data: agencyRow, error: agencyErr } = await admin
			.from('users')
			.select('studio_name, hide_mise_branding, plan')
			.eq('id', project.agency_id)
			.maybeSingle();
		if (!agencyErr && agencyRow) {
			studioName = agencyRow.studio_name ?? null;
			// The toggle only takes effect on the White-Label plan — enforced
			// here, not just in the settings UI.
			whiteLabel = agencyRow.hide_mise_branding === true && agencyRow.plan === 'whitelabel';
		}
	} catch (err) {
		console.error('agency branding lookup failed:', err);
	}

	// "Last payment attempt failed" — scoped to the SPECIFIC invoice. The
	// webhook RPC writes only the first 8 chars of the invoice id into the
	// activity description, so match live (sent/overdue) invoices against
	// recent failure activities by that prefix. A failure on an invoice that
	// is now paid or voided must never keep nagging the client.
	let failedInvoiceIds = [];
	{
		const admin = getAdminClient();
		const { data: failRows } = await admin
			.from('project_activities')
			.select('description')
			.eq('project_id', project.id)
			.eq('action_type', 'invoice_payment_failed')
			.order('created_at', { ascending: false })
			.limit(20);
		failedInvoiceIds = matchFailedLiveInvoices(
			(invoiceRows || []).filter(/** @param {any} i */ (i) => i.status === 'sent' || i.status === 'overdue').map(/** @param {any} i */ (i) => i.id),
			(failRows || []).map(/** @param {any} r */ (r) => r.description || '')
		);
	}

	// Retainer for this project (studio management). Retainers has RLS enabled
	// with no user-facing policies, so this reads via the admin client. The
	// newest non-cancelled row is the live one; cancelled rows are history.
	let retainerRow = null;
	{
		const admin = getAdminClient();
		const { data: retRow, error: retError } = await admin
			.from('retainers')
			.select('id, amount_cents, currency, cadence, description, status, next_run_at, last_run_at, last_error, created_at, cancelled_at')
			.eq('project_id', project.id)
			.neq('status', 'cancelled')
			.order('created_at', { ascending: false })
			.limit(1)
			.maybeSingle();
		if (retError) {
			console.error('retainer lookup failed:', retError.message);
		} else {
			retainerRow = retRow ?? null;
		}
	}

	// Contracts for this project. Same posture as retainers: RLS enabled with
	// no user-facing policies, read via the admin client. The listing is
	// fail-open (empty section) pre-migration-028 rather than 500ing the page.
	let contractRows = [];
	{
		try {
			contractRows = await listContracts(getAdminClient(), project.id);
		} catch (contractError) {
			console.error('contract lookup failed:', /** @type {any} */ (contractError).message);
			contractRows = [];
		}
	}

	// Intake questionnaire. Questions are visible to both legs; the studio
	// additionally sees grouped responses, the client sees only their own
	// answers. Fail-open pre-migration-029.
	let intakeQuestions = [];
	let intakeResponses = [];
	let intakeAnswers = {};
	{
		try {
			const admin = getAdminClient();
			intakeQuestions = await listIntakeQuestions(admin, project.id);
			if (canManageVault(access)) {
				intakeResponses = await listIntakeResponses(admin, project.id);
			} else if (locals.user?.email) {
				intakeAnswers = await getRespondentAnswers(admin, project.id, locals.user.email);
			}
		} catch (intakeError) {
			console.error('intake lookup failed:', /** @type {any} */ (intakeError).message);
			intakeQuestions = [];
			intakeResponses = [];
			intakeAnswers = {};
		}
	}

	// Activity rail feed (UI mirror): this project's project_activities,
	// newest first, read through the RLS client so each viewer only sees
	// what their membership allows. Best-effort — the rail never fails the
	// page; an empty feed renders an honest empty state.
	/** @type {Array<any>} */
	let activityRows = [];
	try {
		const { data: acts } = await supabase
			.from('project_activities')
			.select('id, action_type, description, created_at')
			.eq('project_id', project.id)
			.order('created_at', { ascending: false })
			.limit(30);
		activityRows = acts || [];
	} catch (actErr) {
		console.error('activity feed lookup failed:', /** @type {any} */ (actErr)?.message);
		activityRows = [];
	}

	return {
		project,
		// UI mirror Phase 1 (flag-gated, default off): shell + tabs + panels + pills.
		uiMirror: await isFeatureEnabled(FLAG_UI_MIRROR),
		activities: activityRows,
		clientSuspended: !!project.client_suspended,
		deliverable: deliverable || null,
		vaultFiles: vaultRows || [],
		milestones: milestoneRows || [],
		vaultRole: access.role,
		invoices: invoiceRows || [],
		retainer: retainerRow,
		contracts: contractRows,
		intakeQuestions,
		intakeResponses,
		intakeAnswers,
		failedInvoiceIds,
		canIssueInvoice: canIssue,
		connectOnboarded,
		branding: {
			studioName,
			brandColor: project.brand_color || '#EA580C',
			logoUrl: project.logo_url || null,
			whiteLabel
		}
	};
};

/** @type {import('./$types').Actions} */
/**
 * Shared guards for studio retainer management (create/pause/resume/cancel).
 * Mirrors the issueInvoice guards: studio-only, not archived, subscription
 * write access. Returns { project, agency, admin } or a fail() response.
 */
/** @param {object} args @param {any} args.params @param {any} args.cookies @param {any} args.locals */
async function requireRetainerManage({ params, cookies, locals }) {
	const supabase = getSupabase(cookies);
	const { project } = await loadProjectForUser(supabase, locals.user, params.id);
	if (!project) {
		return { failed: fail(404, { error: 'Project not found or access denied.' }) };
	}
	const access = await canAccessProject(supabase, locals.user, project);
	if (!canManageVault(access)) {
		return { failed: fail(403, { error: 'Only the owning studio can manage retainers.' }) };
	}
	const archived = failIfArchived(project);
	if (archived) return { failed: archived };
	const role = await getUserRole(supabase, locals.user);
	const profile = await loadSubscriptionProfile(supabase, /** @type {any} */ (locals.user).id);
	const blocked = requireStudioWriteAccess(
		{ role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since },
		fail
	);
	if (blocked) return { failed: blocked };

	const admin = getAdminClient();
	const agency = await getInvoiceAgency(admin, project.agency_id);
	if (!agency) return { failed: fail(400, { error: 'Studio account not found.' }) };
	return { project, agency, admin };
}

/**
 * Shared guards for studio management actions (contracts, intake, ...).
 * Owning studio, not archived, subscription write access.
 * Returns { project, agency, admin } or fail(). The `noun` names the
 * feature in the 403 message (e.g. 'contracts', 'intake questions').
 */
/** @param {object} args @param {any} args.params @param {any} args.cookies @param {any} args.locals @param {string} noun */
async function requireStudioManage({ params, cookies, locals }, noun) {
	const supabase = getSupabase(cookies);
	const { project } = await loadProjectForUser(supabase, locals.user, params.id);
	if (!project) {
		return { failed: fail(404, { error: 'Project not found or access denied.' }) };
	}
	const access = await canAccessProject(supabase, locals.user, project);
	if (!canManageVault(access)) {
		return { failed: fail(403, { error: `Only the owning studio can manage ${noun}.` }) };
	}
	const archived = failIfArchived(project);
	if (archived) return { failed: archived };
	const role = await getUserRole(supabase, locals.user);
	const profile = await loadSubscriptionProfile(supabase, /** @type {any} */ (locals.user).id);
	const blocked = requireStudioWriteAccess(
		{ role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since },
		fail
	);
	if (blocked) return { failed: blocked };

	const admin = getAdminClient();
	const agency = await getInvoiceAgency(admin, project.agency_id);
	if (!agency) return { failed: fail(400, { error: 'Studio account not found.' }) };
	return { project, agency, admin };
}

export const actions = {
	approve: async ({ request, params, platform, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const formData = await request.formData();
		const deliverableId = formData.get('deliverable_id');

		if (!deliverableId || typeof deliverableId !== 'string') {
			return fail(400, { error: 'Missing deliverable ID' });
		}

		// The route lives under /project/[id], so the project in scope comes from
		// the URL rather than from form data. Check entitlement on it before
		// touching any deliverable.
		// Member fallback: magic-invite members have no leg in the
		// user-scoped projects RLS policy (see loadProjectForUser).
		const { project, viaMemberFallback } = await loadProjectForUser(supabase, locals.user, params.id);

		if (!project) {
			return fail(404, { error: 'Project not found or access denied.' });
		}
		const access = await canAccessProject(supabase, locals.user, project);
		if (!access.allowed) {
			return fail(403, { error: 'You do not have access to this project.' });
		}
		// Archived projects are read-only history — same invariant load
		// enforces (failIfArchived). Form actions do not re-run load.
		const archived = failIfArchived(project);
		if (archived) return archived;
		const clientOnly = requireClientLeg(access, 'approve deliverables');
		if (clientOnly) return clientOnly;
		const suspendedFail = failIfClientSuspended(project, access);
		if (suspendedFail) return suspendedFail;

		// 1. Update the deliverable status, scoped to BOTH the deliverable id and
		//    the entitled project. A deliverable id from another tenant matches
		//    no row here and is rejected below, so the update cannot reach
		//    outside this project.
		const { data: deliverable, error } = await (viaMemberFallback ? getAdminClient() : supabase)
			.from('deliverables')
			.update({ status: 'approved' })
			.eq('id', deliverableId)
			.eq('project_id', project.id)
			.select('*')
			.single();

		if (error || !deliverable) {
			console.error('DB Update Error:', error);
			return fail(500, { error: 'Failed to approve deliverable.' });
		}

		// Correspondence log: an approval is the strongest client-engagement
		// signal, and the milestone standing rule reads it from here. Best
		// effort — logging must never fail the approval itself.
		try {
			const { error: activityError } = await supabase.from('project_activities').insert({
				project_id: project.id,
				action_type: 'deliverable_approved',
				description: `Deliverable approved: "${deliverable.title || 'deliverable'}"`
			});
			if (activityError) console.error('Approval activity log failed:', activityError);
		} catch (activityError) {
			console.error('Approval activity log failed:', activityError);
		}

		// 2. Construct the "Fat Payload" for OpenCode & Zapier
		const eventPayload = {
			event_id: `evt_${crypto.randomUUID()}`,
			type: 'deliverable.approved',
			// Use the current environment time to log when it happened
			occurred_at: new Date().toISOString(),
			data: deliverable,
			previous_attributes: {
				status: 'pending_approval'
			}
		};

		// 3. Drop the payload into the Cloudflare Queue asynchronously
		if (platform?.env?.PORTAL_EVENTS_QUEUE) {
			try {
				await platform.env.PORTAL_EVENTS_QUEUE.send(eventPayload);
			} catch (queueError) {
				console.error('Queue delivery failed:', queueError);
				// We log the error but don't fail the client's approval action
			}
		} else {
			console.warn('CRITICAL: PORTAL_EVENTS_QUEUE binding is missing. Webhooks will not fire.');
		}

		return { success: true, deliverableId };
	},

	// Undo an accidental approval: flip an approved deliverable back to
	// pending_approval. Guarded to approved-only so it cannot resurrect
	// anything else, and scoped to the entitled project like approve.
	unapprove: async ({ request, params, platform, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const formData = await request.formData();
		const deliverableId = formData.get('deliverable_id');

		if (!deliverableId || typeof deliverableId !== 'string') {
			return fail(400, { error: 'Missing deliverable ID' });
		}

		// Member fallback: magic-invite members have no leg in the
		// user-scoped projects RLS policy (see loadProjectForUser).
		const { project, viaMemberFallback } = await loadProjectForUser(supabase, locals.user, params.id);

		if (!project) {
			return fail(404, { error: 'Project not found or access denied.' });
		}
		const access = await canAccessProject(supabase, locals.user, project);
		if (!access.allowed) {
			return fail(403, { error: 'You do not have access to this project.' });
		}
		// Archived projects are read-only history — same invariant load
		// enforces (failIfArchived). Form actions do not re-run load.
		const archived = failIfArchived(project);
		if (archived) return archived;
		const clientOnly = requireClientLeg(access, 'withdraw approvals');
		if (clientOnly) return clientOnly;
		const suspendedFail = failIfClientSuspended(project, access);
		if (suspendedFail) return suspendedFail;

		const { data: deliverable, error } = await (viaMemberFallback ? getAdminClient() : supabase)
			.from('deliverables')
			.update({ status: 'pending_approval' })
			.eq('id', deliverableId)
			.eq('project_id', project.id)
			.eq('status', 'approved')
			.select('*')
			.single();

		if (error || !deliverable) {
			return fail(400, { error: 'Nothing to undo — the asset is not approved.' });
		}

		await supabase.from('project_activities').insert({
			project_id: project.id,
			action_type: 'approval_withdrawn',
			description: `Approval withdrawn on "${deliverable.title || 'deliverable'}" — back to review.`
		});

		if (platform?.env?.PORTAL_EVENTS_QUEUE) {
			try {
				await platform.env.PORTAL_EVENTS_QUEUE.send({
					event_id: `evt_${crypto.randomUUID()}`,
					type: 'deliverable.unapproved',
					occurred_at: new Date().toISOString(),
					data: deliverable,
					previous_attributes: { status: 'approved' }
				});
			} catch (queueError) {
				console.error('Queue delivery failed:', queueError);
			}
		}

		return { success: true, unapproved: true, deliverableId };
	},

	requestRevision: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const formData = await request.formData();
		const deliverableId = formData.get('deliverable_id');
		const notes = (formData.get('notes') || '').toString().trim();

		if (!deliverableId || typeof deliverableId !== 'string') {
			return fail(400, { error: 'Missing deliverable ID' });
		}
		if (!notes) {
			return fail(400, { error: 'Please describe the changes you would like.' });
		}

		// Member fallback: magic-invite members have no leg in the
		// user-scoped projects RLS policy (see loadProjectForUser).
		const { project, viaMemberFallback } = await loadProjectForUser(supabase, locals.user, params.id);

		if (!project) {
			return fail(404, { error: 'Project not found or access denied.' });
		}
		const access = await canAccessProject(supabase, locals.user, project);
		if (!access.allowed) {
			return fail(403, { error: 'You do not have access to this project.' });
		}
		// Archived projects are read-only history — same invariant load
		// enforces (failIfArchived). Form actions do not re-run load.
		const archived = failIfArchived(project);
		if (archived) return archived;
		const clientOnly = requireClientLeg(access, 'request revisions');
		if (clientOnly) return clientOnly;
		const suspendedFail = failIfClientSuspended(project, access);
		if (suspendedFail) return suspendedFail;

		// Confirm the deliverable belongs to this project before touching it.
		const { data: deliverable } = await (viaMemberFallback ? getAdminClient() : supabase)
			.from('deliverables')
			.select('id, title')
			.eq('id', deliverableId)
			.eq('project_id', project.id)
			.maybeSingle();
		if (!deliverable) {
			return fail(404, { error: 'Deliverable not found.' });
		}

		const admin = getAdminClient();

		// Double-submit dedup: an identical revision request (same deliverable
		// + same notes) recorded in the last 60 seconds is a re-click, not a
		// new request — acknowledge it without inserting a duplicate or
		// re-notifying the studio.
		{
			const cutoff = new Date(Date.now() - 60_000).toISOString();
			const signature = `"${deliverable.title || 'deliverable'}": ${notes}`;
			const { data: recent } = await admin
				.from('project_activities')
				.select('description')
				.eq('project_id', project.id)
				.eq('action_type', 'revision_requested')
				.gt('created_at', cutoff)
				.order('created_at', { ascending: false })
				.limit(5);
			if ((recent || []).some(/** @param {any} r */ (r) => (r.description || '').includes(signature))) {
				return { success: true, revisionSent: true };
			}
		}

		await admin.from('project_activities').insert({
			project_id: project.id,
			action_type: 'revision_requested',
			description: `Revision requested on "${deliverable.title || 'deliverable'}": ${notes}`
		});

		// Notify the studio — best-effort, never fails the client's request.
		try {
			const { data: agency } = await admin
				.from('users')
				.select('email, studio_name')
				.eq('id', project.agency_id)
				.maybeSingle();
			if (agency?.email) {
				const studioName = agency.studio_name || 'Studio';
				await sendEmail(
					agency.email,
					`Revision requested — ${project.project_name}`,
					`Hello ${studioName},\n\nYour client has requested revisions on "${deliverable.title || 'a deliverable'}" for ${project.project_name}.\n\n` +
						`Their notes:\n"${notes}"\n\n` +
						`Review the project:\n${portalBaseUrl()}/dashboard/${project.id}\n`
				);
			}
		} catch (err) {
			console.error('revision notification failed:', err);
		}

		return { success: true, revisionSent: true };
	},

	issueInvoice: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		// Member fallback: magic-invite members have no leg in the
		// user-scoped projects RLS policy (see loadProjectForUser).
		const { project, viaMemberFallback } = await loadProjectForUser(supabase, locals.user, params.id);

		if (!project) {
			return fail(404, { error: 'Project not found or access denied.' });
		}
		const access = await canAccessProject(supabase, locals.user, project);
		if (!canManageVault(access)) {
			return fail(403, { error: 'Only the owning studio can issue invoices.' });
		}
		// Archived projects are read-only history — same invariant load
		// enforces (failIfArchived). Form actions do not re-run load.
		const archived = failIfArchived(project);
		if (archived) return archived;

		// Subscription gate: a studio past grace can't issue new invoices.
		{
			const role = await getUserRole(supabase, locals.user);
			const profile = await loadSubscriptionProfile(supabase, /** @type {any} */ (locals.user).id);
			const blocked = requireStudioWriteAccess(
				{ role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since },
				fail
			);
			if (blocked) return blocked;
		}

		const formData = await request.formData();
		const amountRaw = (formData.get('amount') || '').toString().trim();
		const dueRaw = (formData.get('due_date') || '').toString().trim();
		const milestoneRaw = (formData.get('milestone_id') || '').toString().trim();

		const admin = getAdminClient();

		// Milestone-gated invoice: the milestone must belong to this project,
		// carry an amount, and have no live invoice yet. The invoice is ALWAYS
		// issued for the milestone's stored amount — one number, no drift
		// (the trg_invoice_milestone trigger rejects anything else).
		let milestoneId = null;
		let amountCents;
		if (milestoneRaw) {
			const { data: ms, error: msError } = await admin
				.from('project_milestones')
				.select('id, title, amount_cents, paid_at')
				.eq('id', milestoneRaw)
				.eq('project_id', params.id)
				.maybeSingle();
			if (msError) {
				console.error('milestone lookup failed:', msError);
				return fail(500, { error: 'Could not verify the milestone. Try again.' });
			}
			if (!ms) return fail(400, { error: 'Milestone not found on this project.' });
			if (ms.paid_at) return fail(400, { error: `Milestone "${ms.title}" is already paid.` });
			if (!ms.amount_cents) {
				return fail(400, { error: `Set an amount on "${ms.title}" before invoicing it.` });
			}
			const { data: liveInv, error: liveError } = await admin
				.from('invoices')
				.select('id')
				.eq('milestone_id', ms.id)
				.in('status', ['sent', 'overdue'])
				.limit(1)
				.maybeSingle();
			if (liveError) {
				console.error('milestone invoice lookup failed:', liveError);
				return fail(500, { error: 'Could not verify the milestone. Try again.' });
			}
			if (liveInv) {
				return fail(400, { error: `An unpaid invoice already exists for "${ms.title}".` });
			}
			milestoneId = ms.id;
			amountCents = ms.amount_cents;
		} else {
			const amountDollars = Number(amountRaw);
			if (!Number.isFinite(amountDollars) || amountDollars < 1) {
				return fail(400, { error: 'Enter an invoice amount of at least $1.00.' });
			}
			amountCents = Math.round(amountDollars * 100);
		}
		let dueAt = null;
		if (dueRaw) {
			const parsed = new Date(`${dueRaw}T00:00:00`);
			if (Number.isNaN(parsed.getTime())) {
				return fail(400, { error: 'Invalid due date.' });
			}
			dueAt = parsed.toISOString();
		}

		const agency = await getInvoiceAgency(admin, project.agency_id);
		if (!agency) return fail(400, { error: 'Studio account not found.' });

		// Guardrail, scoped to what the payment will actually release: a
		// milestone invoice releases that milestone's files; a general
		// invoice releases only unassigned files. Warn instead of letting
		// the client pay for nothing (2026-09-29: $400 paid, zero released).
		let vaultWarning = null;
		try {
			// No totalFiles prerequisite: an empty vault must warn too —
			// paying with zero releasable files is exactly what this gate
			// exists to catch, not just mis-scoped files.
			let releasableQuery = admin
				.from('project_files')
				.select('id', { count: 'exact', head: true })
				.eq('project_id', params.id)
				.eq('is_vault', true)
				.is('released_at', null)
				.is('deleted_at', null);
			releasableQuery = milestoneId
				? releasableQuery.eq('milestone_id', milestoneId)
				: releasableQuery.is('milestone_id', null);
			const { count: releasable, error: releasableError } = await releasableQuery;
			if (releasableError) throw releasableError;
			if ((releasable ?? 0) === 0) {
				vaultWarning = milestoneId
					? 'No locked files are assigned to this milestone — the client will pay but nothing will unlock. Assign files to the milestone first.'
					: 'No releasable files for a general invoice — every locked file is assigned to a milestone, or the vault is empty. Invoice the milestone instead.';
			}
		} catch (e) {
			console.error('vault guardrail check failed:', e);
		}

		// Zero-release confirm gate: paying an invoice that releases nothing
		// is exactly the 2026-09-29 incident ($400 paid, zero released). When
		// the guardrail fires, do NOT issue — return the warning so the UI
		// can ask "Issue anyway?" and re-submit with confirmed=true.
		const confirmed = (formData.get('confirmed') || '').toString() === 'true';
		if (vaultWarning && !confirmed) {
			return {
				needsConfirm: true,
				warning: vaultWarning,
				amount: amountRaw,
				dueDate: dueRaw,
				milestoneId: milestoneId ?? ''
			};
		}

		try {
			const invoice = await issueInvoice({
				admin,
				project,
				agency,
				amountCents,
				dueAt,
				milestoneId
			});
			return { success: true, invoiceId: invoice.id, issued: true, warning: vaultWarning };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not issue invoice.';
			console.error('issue invoice failed:', message);
			return fail(400, { error: message });
		}
	},

	// Retainer management (studio only). All four actions share the
	// requireRetainerManage guards: owning studio, not archived, subscription
	// write access. No proration in v1 — mid-cycle changes are cancel +
	// create, stated in the UI copy.
	createRetainer: async ({ request, params, cookies, locals }) => {
		const gate = await requireRetainerManage({ params, cookies, locals });
		if (gate.failed) return gate.failed;
		const { project, agency, admin } = gate;

		const formData = await request.formData();
		const amountRaw = (formData.get('amount') || '').toString().trim();
		const descriptionRaw = (formData.get('description') || '').toString().trim();
		const startRaw = (formData.get('start_date') || '').toString().trim();

		const amountDollars = Number(amountRaw);
		if (!Number.isFinite(amountDollars) || amountDollars < 1) {
			return fail(400, { error: 'Enter a retainer amount of at least $1.00 per month.', retainerForm: true });
		}
		if (!startRaw) {
			return fail(400, { error: 'Choose a start date.', retainerForm: true });
		}
		const startDate = new Date(`${startRaw}T00:00:00`);
		if (Number.isNaN(startDate.getTime())) {
			return fail(400, { error: 'Invalid start date.', retainerForm: true });
		}

		try {
			const retainer = await createRetainer({
				admin,
				project,
				agency,
				amountCents: Math.round(amountDollars * 100),
				description: descriptionRaw || null,
				startDate
			});
			return { success: true, retainerStarted: true, retainerId: retainer.id };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not start retainer.';
			console.error('create retainer failed:', message);
			return fail(400, { error: message, retainerForm: true });
		}
	},

	pauseRetainer: async ({ request, params, cookies, locals }) => {
		const gate = await requireRetainerManage({ params, cookies, locals });
		if (gate.failed) return gate.failed;
		const formData = await request.formData();
		const retainerId = (formData.get('retainer_id') || '').toString().trim();
		if (!retainerId) return fail(400, { error: 'Missing retainer.', retainerForm: true });
		try {
			await pauseRetainer({ admin: gate.admin, retainerId, projectId: params.id });
			return { success: true, retainerPaused: true };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not pause retainer.';
			console.error('pause retainer failed:', message);
			return fail(400, { error: message, retainerForm: true });
		}
	},

	resumeRetainer: async ({ request, params, cookies, locals }) => {
		const gate = await requireRetainerManage({ params, cookies, locals });
		if (gate.failed) return gate.failed;
		const formData = await request.formData();
		const retainerId = (formData.get('retainer_id') || '').toString().trim();
		if (!retainerId) return fail(400, { error: 'Missing retainer.', retainerForm: true });
		try {
			await resumeRetainer({ admin: gate.admin, retainerId, projectId: params.id });
			return { success: true, retainerResumed: true };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not resume retainer.';
			console.error('resume retainer failed:', message);
			return fail(400, { error: message, retainerForm: true });
		}
	},

	cancelRetainer: async ({ request, params, cookies, locals }) => {
		const gate = await requireRetainerManage({ params, cookies, locals });
		if (gate.failed) return gate.failed;
		const formData = await request.formData();
		const retainerId = (formData.get('retainer_id') || '').toString().trim();
		if (!retainerId) return fail(400, { error: 'Missing retainer.', retainerForm: true });
		try {
			await cancelRetainer({ admin: gate.admin, retainerId, projectId: params.id });
			return { success: true, retainerCancelled: true };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not cancel retainer.';
			console.error('cancel retainer failed:', message);
			return fail(400, { error: message, retainerForm: true });
		}
	},

	// Contract management (studio only, except signContract which is the
	// client leg). Guards mirror the retainer actions: owning studio, not
	// archived, subscription write access.
	createContract: async ({ request, params, cookies, locals }) => {
		const gate = await requireStudioManage({ params, cookies, locals }, 'contracts');
		if (gate.failed) return gate.failed;
		const formData = await request.formData();
		const title = (formData.get('title') || '').toString();
		const body = (formData.get('body') || '').toString();
		try {
			const contract = await createContract(gate.admin, {
				projectId: gate.project.id,
				agencyId: gate.agency.id,
				title,
				body
			});
			return { success: true, contractCreated: true, contractId: contract.id };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not create contract.';
			console.error('create contract failed:', message);
			return fail(400, { error: message, contractForm: true });
		}
	},

	sendContract: async ({ request, params, cookies, locals }) => {
		const gate = await requireStudioManage({ params, cookies, locals }, 'contracts');
		if (gate.failed) return gate.failed;
		const formData = await request.formData();
		const contractId = (formData.get('contract_id') || '').toString().trim();
		if (!contractId) return fail(400, { error: 'Missing contract.', contractForm: true });
		try {
			const contract = await sendContract(gate.admin, contractId, gate.project.id);
			// Best-effort client email — never fails the send.
			if (gate.project.client_email) {
				await sendContractEmail({
					email: gate.project.client_email,
					projectName: gate.project.project_name,
					contractTitle: contract.title,
					studioName: gate.agency.studio_name,
					studioEmail: gate.agency.email,
					agencyId: gate.project.agency_id,
					whiteLabel: gate.agency.hide_mise_branding === true && gate.agency.plan === 'whitelabel'
				});
			}
			return { success: true, contractSent: true };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not send contract.';
			console.error('send contract failed:', message);
			return fail(400, { error: message, contractForm: true });
		}
	},

	voidContract: async ({ request, params, cookies, locals }) => {
		const gate = await requireStudioManage({ params, cookies, locals }, 'contracts');
		if (gate.failed) return gate.failed;
		const formData = await request.formData();
		const contractId = (formData.get('contract_id') || '').toString().trim();
		if (!contractId) return fail(400, { error: 'Missing contract.', contractForm: true });
		try {
			const contract = await voidContract(gate.admin, contractId, gate.project.id);
			return { success: true, contractVoided: true };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not void contract.';
			console.error('void contract failed:', message);
			return fail(400, { error: message, contractForm: true });
		}
	},

	// Client leg: only the project's client can sign, and the signature is
	// bound to their authenticated email server-side.
	signContract: async ({ request, params, cookies, locals, getClientAddress }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) {
			return fail(404, { error: 'Project not found or access denied.' });
		}
		const access = await canAccessProject(supabase, locals.user, project);
		const legFail = requireClientLeg(access, 'sign contracts');
		if (legFail) return legFail;
		const suspendedFail = failIfClientSuspended(project, access);
		if (suspendedFail) return suspendedFail;
		const archived = failIfArchived(project);
		if (archived) return archived;

		const formData = await request.formData();
		const contractId = (formData.get('contract_id') || '').toString().trim();
		const signerName = (formData.get('signer_name') || '').toString().trim();
		const esignConsent = formData.get('esign_consent');
		const signatureMode = (formData.get('signature_mode') || 'draw').toString().trim();
		let signatureImage = (formData.get('signature_image') || '').toString().trim();
		if (!contractId) return fail(400, { error: 'Missing contract.', contractForm: true });
		if (!esignConsent) return fail(400, { error: 'You must agree to use electronic signatures.', contractForm: true });
		if (!signerName) return fail(400, { error: 'Type your full name to sign.', contractForm: true });
		if (!['draw', 'type', 'upload'].includes(signatureMode)) {
			return fail(400, { error: 'Invalid signature method.', contractForm: true });
		}
		// Validate signature image: must be a PNG data URL, max 200KB
		if (signatureImage) {
			if (!signatureImage.startsWith('data:image/png;base64,') || signatureImage.length > 200 * 1024) {
				return fail(400, { error: 'Invalid signature image.', contractForm: true });
			}
		} else {
			signatureImage = '';
		}

		const admin = getAdminClient();
		try {
			const contract = await signContract(admin, {
				contractId,
				projectId: project.id,
				signerName: /** @type {string} */ (signerName),
				signerEmail: /** @type {any} */ (locals.user).email,
				ip: request.headers.get('cf-connecting-ip') ?? getClientAddress(),
				userAgent: request.headers.get('user-agent'),
				signatureImage: signatureImage || null
			});
			// Best-effort studio notification — never fails the signing.
			try {
				const agency = await getInvoiceAgency(admin, project.agency_id);
				if (agency?.email) {
					await notifyStudioContractSigned({
						email: agency.email,
						studioName: agency.studio_name,
						contractTitle: contract.title,
						signerName: contract.signer_name,
						projectName: project.project_name
					});
				}
			} catch (notifyErr) {
				console.error('contract-signed studio notify failed:', notifyErr);
			}
			return { success: true, contractSigned: true };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not sign contract.';
			console.error('sign contract failed:', message);
			return fail(400, { error: message, contractForm: true });
		}
	},

	// Intake questionnaire. Studio builds the questions; the client answers.
	addIntakeQuestion: async ({ request, params, cookies, locals }) => {
		const gate = await requireStudioManage({ params, cookies, locals }, 'intake questions');
		if (gate.failed) return gate.failed;
		const formData = await request.formData();
		try {
			await addIntakeQuestion(gate.admin, {
				projectId: gate.project.id,
				agencyId: gate.agency.id,
				text: /** @type {string} */ (formData.get('question_text')),
				type: (formData.get('question_type') || '').toString(),
				optionsRaw: formData.get('options'),
				isRequired: formData.get('is_required') !== null
			});
			return { success: true, intakeQuestionAdded: true };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not add question.';
			console.error('add intake question failed:', message);
			return fail(400, { error: message, intakeForm: true });
		}
	},

	deleteIntakeQuestion: async ({ request, params, cookies, locals }) => {
		const gate = await requireStudioManage({ params, cookies, locals }, 'intake questions');
		if (gate.failed) return gate.failed;
		const formData = await request.formData();
		const questionId = (formData.get('question_id') || '').toString().trim();
		if (!questionId) return fail(400, { error: 'Missing question.', intakeForm: true });
		try {
			await deleteIntakeQuestion(gate.admin, {
				questionId,
				projectId: gate.project.id,
				actorId: gate.agency.id
			});
			return { success: true, intakeQuestionDeleted: true };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not delete question.';
			console.error('delete intake question failed:', message);
			return fail(400, { error: message, intakeForm: true });
		}
	},

	// Client leg: submit the whole intake form. The RPC validates and
	// replaces the respondent's answers atomically.
	submitIntake: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) {
			return fail(404, { error: 'Project not found or access denied.' });
		}
		const access = await canAccessProject(supabase, locals.user, project);
		const legFail = requireClientLeg(access, 'answer intake questions');
		if (legFail) return legFail;
		const suspendedFail = failIfClientSuspended(project, access);
		if (suspendedFail) return suspendedFail;
		const archived = failIfArchived(project);
		if (archived) return archived;
		if (!locals.user?.email) {
			return fail(401, { error: 'Not signed in.', intakeForm: true });
		}

		const formData = await request.formData();
		/** @type {Record<string, string>} */
		const answers = {};
		for (const [key, value] of formData.entries()) {
			if (key.startsWith('answer_') && typeof value === 'string') {
				answers[key.slice('answer_'.length)] = value;
			}
		}

		const admin = getAdminClient();
		try {
			const hadAnswers = Object.keys(await getRespondentAnswers(admin, project.id, locals.user.email)).length > 0;
			const { questionCount } = await submitIntakeAnswers(admin, {
				projectId: project.id,
				respondentEmail: locals.user.email,
				answers,
				actorId: locals.user.id
			});
			// Best-effort studio notification — never fails the submission.
			try {
				const agency = await getInvoiceAgency(admin, project.agency_id);
				if (agency?.email) {
					await notifyStudioIntakeSubmitted({
						email: agency.email,
						studioName: agency.studio_name,
						projectName: project.project_name,
						respondentEmail: locals.user.email,
						questionCount,
						isNew: !hadAnswers
					});
				}
			} catch (notifyErr) {
				console.error('intake-submitted studio notify failed:', notifyErr);
			}
			return { success: true, intakeSubmitted: true };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not submit answers.';
			console.error('submit intake failed:', message);
			return fail(400, { error: message, intakeForm: true });
		}
	}
};
