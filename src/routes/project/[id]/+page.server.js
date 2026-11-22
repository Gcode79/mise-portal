// src/routes/project/[id]/+page.server.js
import { fail, error, redirect } from '@sveltejs/kit';
import { getSupabase } from '$lib/supabaseClient.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canAccessProject, canManageVault, canWriteProject, isClientSuspended, loadProjectForUser, sniffContent, vaultCapForPlan, studioUsage, formatBytes } from '$lib/vault.js';
import { intakeLimitMessage, planIntakeBatch } from '$lib/fileIntake.js';
import { getInvoiceAgency, issueInvoice, matchFailedLiveInvoices, annotateInvoicePaymentStates, resendInvoice as resendInvoiceLib, voidInvoice as voidInvoiceLib } from '$lib/invoices.js';
import { createRetainer, pauseRetainer, resumeRetainer, cancelRetainer } from '$lib/retainers.js';
import { DEFAULT_BRAND_COLOR } from '$lib/brandDefaults.js';
import { resolveBrandColor } from '$lib/brandColor.js';
import { createSupportSession, endActiveSupportSession } from '$lib/supportAccess.js';
import {
	createContract,
	sendContract,
	signContract,
	voidContract,
	listContracts,
	verifyContract,
	CONTRACT_DRAFT,
	contractStatusLabel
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
import { getUserRole, ROLE_CLIENT, ROLE_AGENCY, ROLE_ADMIN } from '$lib/roles.js';
import { isArchivedProject, canRunDestructiveControls, SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { requireStudioWriteAccess, loadSubscriptionProfile } from '$lib/subscription.js';
import { isFeatureEnabled, FLAG_DRIVE_IMPORT } from '$lib/features.js';
import { listInvites } from '$lib/invites.js';
import { validateProjectDeletion } from '$lib/projectDeletion.js';
import { foundingPillLabel } from '$lib/billing.js';
import { sweepStorageCleanup } from '$lib/storageCleanup.js';
import { releaseVaultFile } from '$lib/vaultRelease.js';
import { nextVersionNumber, applyApprovalDecision, approvalDecisionGuard, approvalSendGuard, isApprovalPreviewable, shapeApprovalHistory, actionablePendingApprovals } from '$lib/approvals.js';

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

	// Client Intake (Wave 3, Ruling 4): an anonymous visitor reaches
	// this load only because hooks verified this project's intake is
	// enabled. They receive the drop zone and NOTHING else — no
	// project data beyond the names the zone itself prints, no file
	// lists, no invoices. The toggle is re-read here (never trust
	// the guard alone), and a closed zone collapses to the same
	// not-found shape as a missing project.
	if (!locals.user) {
		const admin = getAdminClient();
		const { data: proj } = await admin
			.from('projects')
			.select('id, project_name, agency_id, intake_enabled, is_archived, brand_color')
			.eq('id', params.id)
			.maybeSingle();
		if (proj?.intake_enabled && !proj.is_archived) {
			const { data: studio } = await admin
				.from('users')
				.select('studio_name, email, plan')
				.eq('id', proj.agency_id)
				.maybeSingle();
			const cap = vaultCapForPlan(studio?.plan ?? 'solo');
			let remaining = cap;
			try {
				remaining = Math.max(0, cap - (await studioUsage(admin, proj.agency_id)));
			} catch (e) {
				console.error('intake allowance failed:', e);
			}
			return {
				// The page shell reads project.brand_color while it
				// initializes — every load return carries a project
				// field, and this one is no exception. The object
				// holds only what the drop zone itself prints.
				project: { id: proj.id, project_name: proj.project_name ?? null, brand_color: proj.brand_color ?? null },
				intakeOnly: true,
				intakeZone: {
					projectId: proj.id,
					projectName: proj.project_name ?? 'This project',
					studioName: studio?.studio_name || studio?.email || 'Your studio',
					remainingBytes: remaining
				}
			};
		}
		return { project: null, deliverable: null, vaultFiles: [], milestones: [], error: 'Project not found.' };
	}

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
		// Support gate (Ruling 2): an admin opening another studio's
		// project without opt-in or a live session gets the entry gate —
		// no project data renders in this state.
		if (access.supportGate) {
			return {
				project: null,
				deliverable: null,
				vaultFiles: [],
				milestones: [],
				supportGate: access.supportGate
			};
		}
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

	// PERF-1: everything below the entitlement gates is mutually
	// independent — each block needs only the project row, the access
	// verdict, or the caller's identity, never another block's result
	// (the one exception chains explicitly: the failed-payment match
	// awaits the invoices task). They used to run as ~14 sequential
	// round-trips; they now launch together and settle together. Every
	// block's body is unchanged, fallbacks included.
	let deliverableRow = null;
	let canIssue = false;
	let connectOnboarded = false;
	let canManageProject = false;
	let canDestructive = false;
	/** @type {any[]} */ let vaultRows = [];
	let vaultLoadFailed = false;
	/** @type {any[]} */ let milestoneRows = [];
	/** @type {any[]} */ let invoiceRows = [];
	/** @type {string | null} */ let studioName = null;
	let whiteLabel = false;
	/** @type {string | null} */ let foundingLabel = null;
	/** @type {string[]} */ let failedInvoiceIds = [];
	/** @type {any} */ let retainerRow = null;
	/** @type {any[]} */ let contractRows = [];
	/** @type {any[]} */ let trashedRows = [];
	/** @type {any} */ let usageObj = null;
	let driveState = { enabled: false, connected: false };
	/** @type {any[]} */ let intakeQuestions = [];
	/** @type {any[]} */ let intakeResponses = [];
	/** @type {any} */ let intakeAnswers = {};
	/** @type {any[]} */ let activityRows = [];
	/** @type {any[]} */ let approvalRows = [];
	/** @type {import('$lib/invites.js').InviteRow[]} */ let projectInvites = [];
	const admin = getAdminClient();

	const deliverableTask = (async () => {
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
			// Legacy boundary: rows anchored to a project file are managed
			// by the approval loop (migration 066) — their state lives in
			// deliverable_versions, never in this legacy status, and they
			// must never surface in this panel.
			.is('project_file_id', null)
			.order('created_at', { ascending: false })
			.limit(1)
			.single();
			deliverableRow = deliverable;
	})();
	const vaultTask = (async () => {
		// Vault entries for this project. METADATA ONLY - never the bytes, never a
		// URL. A locked file is listed so the client can see it is coming, but the
		// byte route at /vault/[projectId]/f/[fileId] refuses them until released.
		// The admin client is used here because the studio (not the client) needs to
		// see locked rows too, which the per-user RLS policy would otherwise hide.
		// milestone_id only exists once migration 014 is applied — fall back to
		// the pre-014 select rather than breaking the portal.
		vaultRows = [];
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
				vaultLoadFailed = true;
			} else {
				vaultRows = withMs.data || [];
			}
		}
	})();
	const milestonesTask = (async () => {
		// Milestones the client can see: title, amount, and paid state. The client
		// needs to know which milestone gates which files. amount_cents/paid_at
		// only exist once migration 014 is applied — same fallback as above.
		milestoneRows = [];
		{
			const withAmt = await getAdminClient()
				.from('project_milestones')
				.select('id, title, amount_cents, paid_at, status, due_date')
				.eq('project_id', project.id)
				.order('created_at', { ascending: true });
			if (withAmt.error && /amount_cents|paid_at/i.test(withAmt.error.message || '')) {
				const { data } = await getAdminClient()
					.from('project_milestones')
					.select('id, title, status')
					.eq('project_id', project.id)
					.order('created_at', { ascending: true });
				milestoneRows = (data || []).map(/** @param {any} r */ (r) => ({ ...r, amount_cents: null, paid_at: null, due_date: null }));
			} else if (withAmt.error) {
				console.error('project milestones load failed:', withAmt.error);
			} else {
				milestoneRows = withAmt.data || [];
			}
		}
	})();
	const invoicesTask = (async () => {
		// It's okay if there's no pending deliverable; the UI handles it.
		// Invoices for this project (metadata only). Served via the admin client
		// like the vault rows; entitlement was already checked above.
		//
		// Milestone columns only exist once migration 014 is applied, so a
		// schema-error falls back to the pre-014 select instead of breaking
		// the portal.
		invoiceRows = [];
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
	})();
	const connectTask = (async () => {
		// The studio's Connect state gates the "issue invoice" form.
		canIssue = canManageVault(access);
		if (canIssue && project.agency_id) {
			const agency = await getInvoiceAgency(admin, project.agency_id);
			connectOnboarded = agency?.stripe_connect_onboarded === true;
		}
	})();
	const brandingTask = (async () => {
		// Studio branding for the client portal. Best-effort: before migration
		// 011 these columns do not exist, so a failed select falls back to
		// neutral branding rather than failing the page.
		studioName = null;
		whiteLabel = false;
		foundingLabel = null;
		try {
			const { data: agencyRow, error: agencyErr } = await admin
				.from('users')
				.select('studio_name, hide_mise_branding, plan, is_founding, founding_take_rate_bps')
				.eq('id', project.agency_id)
				.maybeSingle();
			if (!agencyErr && agencyRow) {
				studioName = agencyRow.studio_name ?? null;
				// Wave 3 Item 3 (Ruling 3): the workspace header pill —
				// the label of the studio whose workspace this is;
				// null unless that studio is founding.
				foundingLabel = foundingPillLabel(agencyRow);
				// The toggle only takes effect on the White-Label plan — enforced
				// here, not just in the settings UI.
				whiteLabel = agencyRow.hide_mise_branding === true && agencyRow.plan === 'whitelabel';
			}
		} catch (err) {
			console.error('agency branding lookup failed:', err);
		}
	})();
	const failedTask = (async () => {
		await invoicesTask;
		// "Last payment attempt failed" — scoped to the SPECIFIC invoice. The
		// webhook RPC writes only the first 8 chars of the invoice id into the
		// activity description, so match live (sent/overdue) invoices against
		// recent failure activities by that prefix. A failure on an invoice that
		// is now paid or voided must never keep nagging the client.
		failedInvoiceIds = [];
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
	})();
	const approvalsTask = (async () => {
		// Approval loop (migration 066): versioned deliverable records
		// for this project. Read via the admin client like the vault and
		// invoice rows — entitlement was already decided by
		// canAccessProject() above, and the deliverable_versions RLS
		// policies have the same missing member leg as deliverables.
		// Fail-soft pre-066 (or on any read error): the approvals section
		// renders empty rather than failing the portal.
		approvalRows = [];
		try {
			await vaultTask;
			const { data: versions, error: versionsError } = await admin
				.from('deliverable_versions')
				.select('id, deliverable_id, project_id, project_file_id, version_number, status, sent_by, created_at, decided_by, decided_at')
				.eq('project_id', project.id)
				.order('created_at', { ascending: false });
			if (versionsError) {
				console.error('approval versions load failed:', versionsError);
			} else if ((versions || []).length > 0) {
				const deliverableIds = [...new Set((versions || []).map(/** @param {any} v */ (v) => v.deliverable_id))];
				const { data: dels } = await admin
					.from('deliverables')
					.select('id, title')
					.in('id', deliverableIds);
				const titleById = new Map((dels || []).map(/** @param {any} d */ (d) => [d.id, d.title ?? null]));
				const fileById = new Map((vaultRows || []).map(/** @param {any} f */ (f) => [f.id, f]));
				approvalRows = (versions || []).map(/** @param {any} v */ (v) => ({
					...v,
					title: titleById.get(v.deliverable_id) ?? null,
					file_name: fileById.get(v.project_file_id)?.file_name ?? null,
					preview_kind: fileById.get(v.project_file_id)?.preview_kind ?? null,
					content_type: fileById.get(v.project_file_id)?.content_type ?? null,
					file_released_at: fileById.get(v.project_file_id)?.released_at ?? null
				}));
			}
		} catch (e) {
			console.error('approval versions load failed:', e);
		}
	})();
	const retainerTask = (async () => {
		// Retainer for this project (studio management). Retainers has RLS enabled
		// with no user-facing policies, so this reads via the admin client. The
		// newest non-cancelled row is the live one; cancelled rows are history.
		retainerRow = null;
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
	})();
	const contractsTask = (async () => {
		// Contracts for this project. Same posture as retainers: RLS enabled with
		// no user-facing policies, read via the admin client. The listing is
		// fail-open (empty section) pre-migration-028 rather than 500ing the page.
		contractRows = [];
		{
			try {
				contractRows = await listContracts(getAdminClient(), project.id);
			} catch (contractError) {
				console.error('contract lookup failed:', /** @type {any} */ (contractError).message);
				contractRows = [];
			}
		}
	})();
	const intakeTask = (async () => {
		// Intake questionnaire. Questions are visible to both legs; the studio
		// additionally sees grouped responses, the client sees only their own
		// answers. Fail-open pre-migration-029.
		intakeQuestions = [];
		intakeResponses = [];
		intakeAnswers = {};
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
	})();
	const activitiesTask = (async () => {
		// Activity rail feed (UI mirror): this project's project_activities,
		// newest first, read through the RLS client so each viewer only sees
		// what their membership allows. Best-effort — the rail never fails the
		// page; an empty feed renders an honest empty state.
		/** @type {Array<any>} */
		activityRows = [];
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
	})();
	const trashTask = (async () => {
		// P2: the vault trash list, homed from the legacy project view.
		// Read server-side for every viewer; the RETURN below only exposes
		// it to the owner (canManageProject), matching the legacy gate.
		trashedRows = [];
		try {
			const { data } = await getAdminClient()
				.from('project_files')
				.select('id, file_name, file_size, file_path, deleted_at')
				.eq('project_id', project.id)
				.not('deleted_at', 'is', null)
				.order('deleted_at', { ascending: false });
			trashedRows = data || [];
		} catch (e) {
			console.error('trash load failed:', e);
		}
	})();
	const usageTask = (async () => {
		// AC-5: the vault page's storage meter, homed into the Files panel.
		// Same computation as /vault/[projectId]: the agency's plan sets
		// the cap; usage is the studio-wide aggregate (trash included).
		usageObj = null;
		try {
			const { data: agency } = project.agency_id
				? await admin.from('users').select('plan').eq('id', project.agency_id).maybeSingle()
				: { data: null };
			const plan = agency?.plan ?? 'solo';
			const cap = vaultCapForPlan(plan);
			const used = await studioUsage(admin, project.agency_id);
			usageObj = { used, cap, plan, usedLabel: formatBytes(used), capLabel: formatBytes(cap) };
		} catch (e) {
			console.error('vault usage load failed:', e);
		}
		// Drive picker availability, same rule as the vault page: shown
		// to vault managers behind the drive_import flag.
		driveState = { enabled: false, connected: false };
		if (canManageVault(access) && (await isFeatureEnabled(FLAG_DRIVE_IMPORT))) {
			let conn = null;
			try {
				const { getConnection } = await import('$lib/googleDrive.js');
				conn = locals.user ? await getConnection(admin, locals.user.id) : null;
			} catch (e) {
				console.error('drive connection check failed:', /** @type {any} */ (e)?.message);
			}
			driveState = { enabled: true, connected: !!conn };
		}
	})();
	const ownerTask = (async () => {
		// P1: the project-management surface homed from the legacy project
		// view (dashboard/[id]) — owner-gated exactly like that view: its
		// invites list loads only for the owner, and the management actions
		// below re-check the same gate server-side.
		canManageProject = await p1CanManage(supabase, locals.user, project);
		canDestructive = canRunDestructiveControls(locals.user?.id, project);
		/** @type {import('$lib/invites.js').InviteRow[]} */
		projectInvites = [];
		if (canManageProject) {
			try {
				projectInvites = await listInvites(getAdminClient(), project.id);
			} catch (e) {
				console.error('invites load failed:', e);
			}
		}
	})();

	// Client intake files (Wave 3): guest-drop rows. Read for every
	// viewer like the trash; the RETURN exposes them to managers
	// only — a client never sees the intake list (write-only).
	/** @type {any[]} */ let intakeFileRows = [];
	const intakeFilesTask = (async () => {
		try {
			const { data } = await getAdminClient()
				.from('project_files')
				.select('id, file_name, file_size, content_type, created_at')
				.eq('project_id', project.id)
				.eq('is_intake', true)
				.is('deleted_at', null)
				.order('created_at', { ascending: false });
			intakeFileRows = data || [];
		} catch (e) {
			console.error('intake files load failed:', e);
		}
	})();

	await Promise.all([deliverableTask, vaultTask, milestonesTask, invoicesTask, connectTask, brandingTask, failedTask, retainerTask, contractsTask, intakeTask, activitiesTask, ownerTask, trashTask, usageTask, intakeFilesTask, approvalsTask]);

	// Approval loop: the shaped pending projection (review block)
	// and, derived from it in the return below, the actionable
	// subset that drives the next-action card.
	const pendingShaped = approvalRows
		.filter(/** @param {any} v */ (v) => v.status === 'pending')
		.map(/** @param {any} v */ (v) => ({
			id: v.id,
			deliverableId: v.deliverable_id,
			projectFileId: v.project_file_id,
			title: v.title ?? v.file_name ?? null,
			fileName: v.file_name ?? null,
			previewKind: v.preview_kind ?? null,
			// Image eligibility by the preview route's own predicate:
			// only previewable pendings render a review surface.
			previewable: isApprovalPreviewable(v),
			fileReleasedAt: v.file_released_at ?? null,
			versionNumber: v.version_number,
			status: v.status,
			sentAt: v.created_at ?? null
		}));

	return {
		project,
		canDestructive,
		canManageProject,
		projectInvites,
		// P2 + AC-5 homes: trash (owner-only), the vault storage meter
		// (studio seats only — it exposes the studio's plan + totals),
		// Drive picker state, and the live-invoice milestone set the
		// milestone editor's guards present in the UI.
		trashedFiles: canManageProject ? trashedRows : [],
		intakeFiles: canManageProject ? intakeFileRows : [],
		intakeEnabled: !!project.intake_enabled,
		usage: canIssue ? usageObj : null,
		drive: driveState,
		liveInvoiceMilestoneIds: [...new Set((invoiceRows || []).filter(/** @param {any} i */ (i) => i.milestone_id && (i.status === 'sent' || i.status === 'overdue')).map(/** @param {any} i */ (i) => i.milestone_id))],
		activities: activityRows,
		clientSuspended: !!project.client_suspended,
		deliverable: deliverableRow || null,
		// Approval loop (migration 066): pending versions drive the
		// client's next-action card and the review block; the history is
		// the read-only record of every version and its decision.
		pendingApprovals: pendingShaped,
		// The actionable projection for the next-action card: the
		// subset of pendings the client can still decide (locked,
		// live, previewable files only). Released or trashed files'
		// stored pending versions stay in pendingApprovals for the
		// review block's informational notes and in the history,
		// but they can never prompt for an impossible decision.
		actionableApprovals: actionablePendingApprovals(pendingShaped),
		approvalHistory: shapeApprovalHistory(approvalRows, locals.user?.id ? { [locals.user.id]: 'You' } : {}),
		vaultFiles: vaultRows || [],
		milestones: milestoneRows || [],
		vaultRole: access.role,
		supportView: access.supportView ?? false,
		supportStudioName: access.studioName ?? null,
		supportSessionExpiresAt: access.supportSession?.expiresAt ?? null,
		vaultLoadFailed,
		// MSG-1: the Messages thread's own-detection compares
		// msg.sender_id === data.userId. The messages API stamps
		// sender_id from locals.user.id — the load must surface the
		// SAME id or the comparison runs against undefined and every
		// row renders as incoming (the MSG-1 defect).
		userId: locals.user?.id ?? null,
		invoices: invoiceRows || [],
		retainer: retainerRow,
		// CERT-3 (PR #76): the contracts panel's "Verified" pill used to
		// render for any status === 'signed' — it asserted the status
		// column, never the hash — while the certificate page computed
		// the real check and could say FAILED about the same document.
		// Both surfaces now tell the same story from the same function:
		// each row carries its verifyContract() result.
		contracts: contractRows
			// Q1-2 (cycle-3 board): drafts never reach the client seat —
			// an unsent agreement (body included) is the studio's working
			// paper, not the client's reading. Sent/signed/void stay:
			// the client reads what they were sent and what they signed.
			.filter((/** @type {any} */ c) => access.role !== 'client' || c.status !== CONTRACT_DRAFT)
			.map((/** @type {any} */ c) => ({ ...c, verified: verifyContract(c), statusLabel: contractStatusLabel(c.status) })),
		intakeQuestions,
		intakeResponses,
		intakeAnswers,
		failedInvoiceIds,
		canIssueInvoice: canIssue,
		connectOnboarded,
		branding: {
			studioName,
			brandColor: project.brand_color || DEFAULT_BRAND_COLOR,
			logoUrl: project.logo_url || null,
			whiteLabel,
			foundingLabel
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
		{ role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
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
		{ role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
		fail
	);
	if (blocked) return { failed: blocked };

	const admin = getAdminClient();
	const agency = await getInvoiceAgency(admin, project.agency_id);
	if (!agency) return { failed: fail(400, { error: 'Studio account not found.' }) };
	return { project, agency, admin };
}

/**
 * Pass 2 Item 2 remediation (2026-11-07): the management gate is the
 * canAccessProject verdict plus canWriteProject — the owning agency and
 * the admin's own workspace pass; a cross-studio admin is refused
 * regardless of support-session state (support sessions never authorize
 * writes), and a support-view verdict fails every action below. This
 * replaces the legacy owner gate whose 'admin always' leg bypassed the
 * support-view architecture. Gates the management load above and every
 * P1 action below.
 * @param {any} supabase @param {any} user @param {any} project
 */
async function p1CanManage(supabase, user, project) {
	const access = await canAccessProject(supabase, user, project);
	return canWriteProject(access);
}

/**
 * B1 gate for the destructive controls (archive / delete; revoke lives in
 * the invites API). Returns null when the caller owns the project
 * (agency_id match — an admin inside its own workspace matches), otherwise
 * the refusal to surface: the locked support-view reason for an admin
 * looking at another studio's project, 'Unauthorized' for anyone else.
 * Never silent — the caller fails the action with this string.
 * @param {any} supabase @param {any} user @param {any} project
 * @returns {Promise<string | null>}
 */
async function p1DestructiveBlock(supabase, user, project) {
	if (canRunDestructiveControls(user?.id, project)) return null;
	const role = await getUserRole(supabase, user);
	return role === ROLE_ADMIN ? SUPPORT_VIEW_BLOCK_REASON : 'Unauthorized';
}

/**
 * P2: the milestone actions' subscription gate, factored out of the
 * legacy bodies (identical check in all three): a studio past grace
 * can't add/edit milestones or reassign files.
 * @param {any} supabase @param {any} locals
 */
async function p2SubscriptionGate(supabase, locals) {
	const role = await getUserRole(supabase, locals.user);
	const profile = await loadSubscriptionProfile(supabase, /** @type {any} */ (locals.user).id);
	return requireStudioWriteAccess(
		{ role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
		fail
	);
}

export const actions = {
	// ── Support view (Ruling 2): the admin-side entry + exit. Entry
	// writes the support_sessions row that unlocks the read-only
	// guard; exit ends it. The session helpers re-verify the studio's
	// toggle and the reason server-side — the gate form is not trusted.
	enterSupportView: async ({ request, params, cookies, locals }) => {
		if (!locals.user) return fail(401, { error: 'Not signed in.', supportError: 'Not signed in.' });
		if (locals.user.role !== 'admin') return fail(403, { error: 'Support view is an admin path.', supportError: 'Support view is an admin path.' });
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) return fail(404, { error: 'Project not found.', supportError: 'Project not found.' });
		const formData = await request.formData();
		const res = await createSupportSession(getAdminClient(), {
			adminId: locals.user.id,
			agencyId: project.agency_id,
			reason: formData.get('reason')
		});
		if ('error' in res) return fail(400, { error: res.error, supportError: res.error });
		throw redirect(303, `/project/${params.id}`);
	},

	exitSupportView: async ({ params, cookies, locals }) => {
		if (!locals.user) return fail(401, { error: 'Not signed in.' });
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (project) {
			await endActiveSupportSession(getAdminClient(), {
				adminId: locals.user.id,
				agencyId: project.agency_id
			});
		}
		throw redirect(303, '/admin');
	},
	// ── P1: management actions homed from the legacy project view ──────
	// Semantics mirror dashboard/[id] and its settings route (same gate,
	// same writes, same activity records). Only the landing targets
	// differ: the user is already on the project page, so update/suspend
	// stay here; archive/delete leave for the dashboard, as before.
	archiveProject: async ({ params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) return fail(404, { error: 'Project not found' });
		const block = await p1DestructiveBlock(supabase, locals.user, project);
		if (block) return fail(403, { error: block });
		const { data: archivedRows, error: upErr } = await supabase.from('projects').update({ is_archived: true }).eq('id', params.id).select('id');
		if (upErr) return fail(500, { error: upErr.message });
		if (!archivedRows?.length) return fail(500, { error: 'Archive did not take effect — nothing was changed.' });
		throw redirect(303, '/dashboard');
	},

	suspendClient: async ({ params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project || !(await p1CanManage(supabase, locals.user, project))) return fail(403, { error: 'Unauthorized' });
		const { error: upErr } = await supabase.from('projects').update({ client_suspended: true }).eq('id', params.id);
		if (upErr) return fail(500, { error: upErr.message });
		// Every important state change leaves a record — no silent failures.
		const { error: actError } = await getAdminClient().from('project_activities').insert({
			project_id: params.id,
			action_type: 'client_suspended',
			description: `Client access suspended for ${project.project_name ?? 'the project'} — the studio keeps working, the client sees a suspended wall.`
		});
		if (actError) console.error('suspend activity log failed:', actError);
		return { success: true, clientSuspended: true };
	},

	resumeClient: async ({ params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project || !(await p1CanManage(supabase, locals.user, project))) return fail(403, { error: 'Unauthorized' });
		const { error: upErr } = await supabase.from('projects').update({ client_suspended: false }).eq('id', params.id);
		if (upErr) return fail(500, { error: upErr.message });
		const { error: actError } = await getAdminClient().from('project_activities').insert({
			project_id: params.id,
			action_type: 'client_reinstated',
			description: `Client access reinstated for ${project.project_name ?? 'the project'}.`
		});
		if (actError) console.error('resume activity log failed:', actError);
		return { success: true, clientSuspended: false };
	},

	updateProject: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project || !(await p1CanManage(supabase, locals.user, project))) return fail(403, { error: 'Unauthorized' });

		const formData = await request.formData();
		const project_name = formData.get('project_name');
		// Lowercase: client access is matched on email (auth emails are
		// lowercase) — a mixed-case value here would silently revoke the
		// client's portal access.
		const client_email = (formData.get('client_email') || '').toString().trim().toLowerCase() || null;
		const brand = resolveBrandColor(formData, '#171717');
		if (brand.error) return fail(400, { error: brand.error });
		const brand_color = brand.color;
		const logo_url = formData.get('logo_url') || null;
		const booking_url = (formData.get('booking_url') || '').toString().trim() || null;
		if (booking_url) {
			if (booking_url.length > 500) return fail(400, { error: 'Booking link too long.' });
			if (!/^https:\/\//i.test(booking_url)) return fail(400, { error: 'Booking link must start with https://' });
		}

		const { error: upErr } = await supabase.from('projects').update({
			project_name, client_email, brand_color, logo_url, booking_url
		}).eq('id', params.id);

		if (upErr) {
			if (/booking_url/i.test(upErr.message)) {
				return fail(500, { error: 'Booking links need migration 010 applied first — nothing was saved. Apply 010, then retry.' });
			}
			return fail(500, { error: upErr.message });
		}
		throw redirect(303, `/project/${params.id}`);
	},

	deleteProject: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) return fail(404, { error: 'Project not found', deleteProject: true });
		const deleteBlock = await p1DestructiveBlock(supabase, locals.user, project);
		if (deleteBlock) return fail(403, { error: deleteBlock, deleteProject: true });

		const formData = await request.formData();
		const typedName = (formData.get('confirm_name') || '').toString();

		// Financial guard: any paid invoice blocks deletion (admin client —
		// invoices RLS is deny-all for user-scoped reads; see the settings
		// route's identical guard).
		const admin = getAdminClient();
		const { count: paidCount, error: paidErr } = await admin
			.from('invoices')
			.select('id', { count: 'exact', head: true })
			.eq('project_id', params.id)
			.eq('status', 'paid');
		if (paidErr) return fail(500, { error: 'Could not verify invoice history — deletion aborted.', deleteProject: true });

		const guardError = validateProjectDeletion({
			expectedName: project.project_name,
			typedName,
			paidInvoiceCount: paidCount ?? 0
		});
		if (guardError) return fail(400, { error: guardError, deleteProject: true });

		// Atomic wipe (migration 031): the RPC re-verifies ownership, the
		// typed name, and the paid-invoice guard inside one transaction.
		const { data: queued, error: rpcErr } = await admin.rpc('delete_project', {
			p_project_id: params.id,
			p_actor_id: locals.user?.id ?? null,
			p_typed_name: typedName
		});
		if (rpcErr) {
			console.error('project delete: atomic wipe failed', params.id, rpcErr.message);
			return fail(500, { error: 'Project could not be deleted — nothing was changed. Try again or contact support.', deleteProject: true });
		}

		if ((queued ?? 0) > 0) {
			const sweep = await sweepStorageCleanup(admin, { projectId: params.id });
			if (!sweep.ok) console.error('project delete: immediate storage sweep failed', params.id);
		}

		throw redirect(303, '/dashboard');
	},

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
		//    outside this project. The legacy boundary scopes it further:
		//    a loop-managed row (project_file_id set, migration 066) matches
		//    no row either and is rejected the same way, unmutated — its
		//    approval state lives in deliverable_versions.
		const { data: deliverable, error } = await (viaMemberFallback ? getAdminClient() : supabase)
			.from('deliverables')
			.update({ status: 'approved' })
			.eq('id', deliverableId)
			.eq('project_id', project.id)
			.is('project_file_id', null)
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
			// Legacy boundary (migration 066): loop-managed rows are not
			// this surface's to unapprove — they match no row here.
			.is('project_file_id', null)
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

		// Confirm the deliverable belongs to this project before touching it —
		// and that it is a legacy (unanchored) deliverable. A loop-managed
		// row (project_file_id set, migration 066) reads as not found here,
		// so this action rejects it before any activity is logged or the
		// studio is notified; revisions on loop rows belong to the loop.
		const { data: deliverable } = await (viaMemberFallback ? getAdminClient() : supabase)
			.from('deliverables')
			.select('id, title')
			.eq('id', deliverableId)
			.eq('project_id', project.id)
			.is('project_file_id', null)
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
				{ role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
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
	},

	// ── P2: legacy-only management functions homed from dashboard/[id]
	// and vault/[projectId] ──────────────────────────────────────────
	// Ports, not rewrites: the guard semantics, messages, activity
	// records, and lib delegates are the legacy ones; only the gate
	// idiom follows this file's P1 pattern (loadProjectForUser +
	// p1CanManage, or canManageVault for the vault-page functions).

	addMilestone: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project || !(await p1CanManage(supabase, locals.user, project))) return fail(403, { error: 'Unauthorized' });
		const blocked = await p2SubscriptionGate(supabase, locals);
		if (blocked) return blocked;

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
		const { error: rpcError } = await admin.rpc('create_project_milestone', {
			p_project_id: params.id,
			p_title: title,
			p_amount_cents: amountCents,
			p_due_date: dueDateRaw || null
		});

		if (rpcError) {
			if (rpcError.message && rpcError.message.includes('MILESTONE_CAP_EXCEEDED')) {
				return fail(400, { error: 'Your plan has reached its milestone limit for this project. Upgrade for more.' });
			}
			console.error('addMilestone failed:', rpcError);
			return fail(500, { error: 'Failed to add milestone' });
		}

		await admin.from('project_activities').insert({
			project_id: params.id,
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
	assignFileMilestone: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project || !(await p1CanManage(supabase, locals.user, project))) return fail(403, { error: 'Unauthorized' });
		const blocked = await p2SubscriptionGate(supabase, locals);
		if (blocked) return blocked;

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
			console.error('assignFileMilestone file lookup failed:', fileError);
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
				console.error('assignFileMilestone milestone lookup failed:', msError);
				return fail(500, { error: 'Could not verify the milestone. Try again.' });
			}
			if (!ms) return fail(400, { error: 'Milestone not found on this project.' });
			if (ms.paid_at) return fail(400, { error: 'Cannot assign files to an already-paid milestone.' });
			milestoneId = ms.id;
			milestoneTitle = ms.title;
		}

		const { error: assignError } = await admin
			.from('project_files')
			.update({ milestone_id: milestoneId })
			.eq('id', fileId)
			.eq('project_id', params.id)
			.is('deleted_at', null);

		if (assignError) return fail(500, { error: 'Failed to assign milestone.' });

		{
			const { error: actError } = await admin.from('project_activities').insert({
				project_id: params.id,
				action_type: 'update_milestone',
				description: milestoneId
					? `Assigned a file to milestone "${milestoneTitle}".`
					: 'Removed a file from its milestone.'
			});
			if (actError) console.error('assignFileMilestone activity log failed:', actError);
		}

		return { success: true };
	},

	updateMilestone: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project || !(await p1CanManage(supabase, locals.user, project))) return fail(403, { error: 'Unauthorized' });
		const blocked = await p2SubscriptionGate(supabase, locals);
		if (blocked) return blocked;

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
			.eq('project_id', params.id)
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
					return fail(400, { error: 'A paid milestone’s amount cannot be changed.' });
				}
				const { data: liveInv, error: liveInvError } = await admin
					.from('invoices')
					.select('id')
					.eq('milestone_id', milestoneId)
					.in('status', ['sent', 'overdue'])
					.limit(1)
					.maybeSingle();
				if (liveInvError) {
					console.error('updateMilestone live-invoice lookup failed:', liveInvError);
					return fail(500, { error: 'Could not verify the milestone’s invoices. Try again.' });
				}
				if (liveInv) {
					return fail(400, { error: 'Void the milestone’s invoice before changing its amount.' });
				}
				patch.amount_cents = nextCents;
			}
		}

		if (Object.keys(patch).length === 0) return { success: true };

		const { error: updError } = await admin
			.from('project_milestones')
			.update(patch)
			.eq('id', milestoneId)
			.eq('project_id', params.id);

		if (updError) return fail(500, { error: 'Failed to update milestone' });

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
				project_id: params.id,
				action_type: 'update_milestone',
				description: `Updated milestone "${ms.title}" (${changes.join(', ')})`
			});
			if (actError) console.error('updateMilestone activity log failed:', actError);
		}

		return { success: true };
	},

	// Soft delete: the file moves to trash (deleted_at set) instead of being
	// destroyed. The studio can restore it or permanently delete it from
	// the trash section. Idempotent: deleting an already-trashed file is a
	// no-op success, never an error.
	deleteFile: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project || !(await p1CanManage(supabase, locals.user, project))) return fail(403, { error: 'Unauthorized' });

		const formData = await request.formData();
		const fileId = formData.get('file_id');

		if (!fileId) return fail(400, { error: 'Missing file identifier' });

		const admin = getAdminClient();
		const { data: file, error: lookupError } = await admin
			.from('project_files')
			.select('id, file_name, deleted_at')
			.eq('id', fileId)
			.eq('project_id', params.id)
			.maybeSingle();

		if (lookupError) {
			console.error('Trash lookup failed:', lookupError);
			return fail(500, { error: 'Could not move file to trash.' });
		}
		if (!file) return fail(404, { error: 'File not found on this project.' });
		if (file.deleted_at) return { success: true, trashed: true };

		const { error: trashError } = await admin
			.from('project_files')
			.update({ deleted_at: new Date().toISOString() })
			.eq('id', fileId)
			.eq('project_id', params.id)
			.is('deleted_at', null);

		if (trashError) {
			console.error('Trash update failed:', trashError);
			return fail(500, { error: 'Could not move file to trash.' });
		}

		await admin.from('project_activities').insert({
			project_id: params.id,
			action_type: 'delete_file',
			description: `Moved "${file.file_name}" to trash`
		});

		return { success: true, trashed: true };
	},

	// Restore a trashed file back to the vault.
	restoreFile: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project || !(await p1CanManage(supabase, locals.user, project))) return fail(403, { error: 'Unauthorized' });

		const formData = await request.formData();
		const fileId = formData.get('file_id');

		if (!fileId) return fail(400, { error: 'Missing file identifier' });

		const admin = getAdminClient();
		const { data: file, error: lookupError } = await admin
			.from('project_files')
			.select('id, file_name, deleted_at')
			.eq('id', fileId)
			.eq('project_id', params.id)
			.maybeSingle();

		if (lookupError) {
			console.error('Restore lookup failed:', lookupError);
			return fail(500, { error: 'Could not restore file.' });
		}
		if (!file) return fail(404, { error: 'File not found on this project.' });
		if (!file.deleted_at) return fail(400, { error: 'That file is not in trash.' });

		const { error: restoreError } = await admin
			.from('project_files')
			.update({ deleted_at: null })
			.eq('id', fileId)
			.eq('project_id', params.id)
			.not('deleted_at', 'is', null);

		if (restoreError) {
			console.error('Restore update failed:', restoreError);
			return fail(500, { error: 'Could not restore file.' });
		}

		await admin.from('project_activities').insert({
			project_id: params.id,
			action_type: 'restore_file',
			description: `Restored "${file.file_name}" from trash`
		});

		return { success: true, restored: true };
	},

	// Permanent delete: only from trash, never directly. This is the one
	// irreversible step — storage bytes are removed first, then the row.
	// Requiring trash-first kills the misclick-to-destroy path entirely.
	permanentDeleteFile: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) return fail(403, { error: 'Unauthorized' });
		// Permanent delete is a destructive control: owner-only (B1),
		// like archive/delete — not the general management gate.
		const deleteBlock = await p1DestructiveBlock(supabase, locals.user, project);
		if (deleteBlock) return fail(403, { error: deleteBlock });

		const formData = await request.formData();
		const fileId = formData.get('file_id');

		if (!fileId) return fail(400, { error: 'Missing file identifier' });

		const admin = getAdminClient();
		const { data: file, error: lookupError } = await admin
			.from('project_files')
			.select('id, file_name, file_path, deleted_at')
			.eq('id', fileId)
			.eq('project_id', params.id)
			.maybeSingle();

		if (lookupError) {
			console.error('Permanent delete lookup failed:', lookupError);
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
			console.error('Storage Deletion Error:', storageError);
			return fail(500, { error: 'Failed to remove file from vault.' });
		}

		const { error: dbError } = await admin
			.from('project_files')
			.delete()
			.eq('id', fileId)
			.not('deleted_at', 'is', null);

		if (dbError) {
			console.error('Database Deletion Error:', dbError);
			return fail(500, { error: 'File removed, but metadata cleanup failed.' });
		}

		await admin.from('project_activities').insert({
			project_id: params.id,
			action_type: 'delete_file',
			description: `Permanently deleted "${file.file_name}"`
		});

		return { success: true, deleted: true };
	},

	resendInvoice: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project || !(await p1CanManage(supabase, locals.user, project))) return fail(403, { error: 'Unauthorized' });

		const formData = await request.formData();
		const invoiceId = (formData.get('invoice_id') || '').toString();
		if (!invoiceId) return fail(400, { error: 'Invoice is required.' });

		try {
			await resendInvoiceLib({ admin: getAdminClient(), invoiceId, projectId: params.id });
			return { success: true, resent: true };
		} catch (e) {
			console.error('resendInvoice failed:', e);
			return fail(400, { error: e instanceof Error ? e.message : 'Could not re-send the invoice.' });
		}
	},

	voidInvoice: async ({ request, params, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project || !(await p1CanManage(supabase, locals.user, project))) return fail(403, { error: 'Unauthorized' });

		const formData = await request.formData();
		const invoiceId = (formData.get('invoice_id') || '').toString();
		if (!invoiceId) return fail(400, { error: 'Invoice is required.' });

		try {
			await voidInvoiceLib({ admin: getAdminClient(), invoiceId, projectId: params.id });
			return { success: true, voided: true };
		} catch (e) {
			console.error('voidInvoice failed:', e);
			return fail(400, { error: e instanceof Error ? e.message : 'Could not void the invoice.' });
		}
	},

	// Client Intake toggle (Wave 3, Ruling 4): the owning studio
	// opens or closes this project's drop zone. Manager gate, which
	// also vetoes read-only support view.
	setIntake: async ({ request, params, cookies, locals }) => {
		if (!locals.user) return fail(401, { error: 'Not signed in.' });
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) return fail(404, { error: 'Project not found.' });
		const access = await canAccessProject(supabase, locals.user, project);
		if (!access.allowed || !canManageVault(access)) return fail(403, { error: 'Only the owning studio can manage client intake.' });

		const formData = await request.formData();
		const enabled = formData.get('enabled') === 'true';
		const admin = getAdminClient();
		const { error: upErr } = await admin.from('projects').update({ intake_enabled: enabled }).eq('id', project.id);
		if (upErr) {
			console.error('setIntake failed:', upErr);
			return fail(500, { error: 'Could not save that setting. Please try again.' });
		}
		return { intakeSaved: true, intakeEnabled: enabled };
	},

	// Remove one intake file (soft delete, same shape as the trash):
	// the studio can clear junk out of the drop zone. Manager gate.
	deleteIntakeFile: async ({ request, params, cookies, locals }) => {
		if (!locals.user) return fail(401, { error: 'Not signed in.' });
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) return fail(404, { error: 'Project not found.' });
		const access = await canAccessProject(supabase, locals.user, project);
		if (!access.allowed || !canManageVault(access)) return fail(403, { error: 'Only the owning studio can manage client intake.' });

		const formData = await request.formData();
		const fileId = String(formData.get('fileId') ?? '');
		const admin = getAdminClient();
		const { data: row } = await admin
			.from('project_files')
			.select('id')
			.eq('id', fileId)
			.eq('project_id', project.id)
			.eq('is_intake', true)
			.is('deleted_at', null)
			.maybeSingle();
		if (!row) return fail(404, { error: 'That intake file was not found.' });
		const { error: delErr } = await admin
			.from('project_files')
			.update({ deleted_at: new Date().toISOString() })
			.eq('id', row.id);
		if (delErr) {
			console.error('deleteIntakeFile failed:', delErr);
			return fail(500, { error: 'Could not remove that file. Please try again.' });
		}
		return { intakeFileRemoved: true };
	},

	// Client Intake drop (Wave 3, Ruling 4 + B5): the ONE action on
	// this page that runs without a session. Authorization is the
	// toggle itself, re-verified here on every POST — never trust
	// that hooks checked. Write-only: the success response carries
	// a receipt count and nothing else (no ids, no list, no URLs),
	// and no read path for guests exists anywhere.
	submitIntakeFiles: async ({ request, params }) => {
		const admin = getAdminClient();
		const { data: project } = await admin
			.from('projects')
			.select('id, agency_id, intake_enabled, is_archived')
			.eq('id', params.id)
			.maybeSingle();
		if (!project?.intake_enabled || project.is_archived) {
			return fail(403, { error: 'This drop zone is not open.', intakeFailed: true });
		}
		const { data: studio } = await admin
			.from('users')
			.select('studio_name, email, plan')
			.eq('id', project.agency_id)
			.maybeSingle();
		const studioName = studio?.studio_name || studio?.email || 'Your studio';
		const cap = vaultCapForPlan(studio?.plan ?? 'solo');

		const formData = await request.formData();
		const files = formData.getAll('files').filter((f) => f instanceof File && f.size > 0);

		let used = 0;
		try {
			used = await studioUsage(admin, project.agency_id);
		} catch (e) {
			console.error('intake usage check failed:', e);
			return fail(500, { error: 'Upload failed. Please try again.', intakeFailed: true });
		}
		const plan = planIntakeBatch(/** @type {File[]} */ (files), { usedBytes: used, capBytes: cap });
		if (!plan.ok) {
			if (plan.reason === 'empty') return fail(400, { error: 'Choose at least one file to send.', intakeFailed: true });
			// B5: every size refusal speaks the same neutral sentence —
			// the portal's remaining allowance, never the studio's plan.
			return fail(413, { error: intakeLimitMessage(cap - used, studioName), intakeFailed: true });
		}

		/** @type {Array<{ file: File, contentType: string, previewKind: string, objectPath: string }>} */
		const written = [];
		try {
			for (const file of /** @type {File[]} */ (files)) {
				const head = new Uint8Array(await file.slice(0, 512).arrayBuffer());
				const { contentType, previewKind } = sniffContent(head);
				const safeName = file.name.replace(/[^\w.\-]+/g, '_').slice(0, 120);
				const objectPath = `${project.id}/intake/${crypto.randomUUID()}-${safeName}`;
				const { error: upErr } = await admin.storage
					.from('workspace_files')
					.upload(objectPath, file, { contentType, upsert: false });
				if (upErr) throw upErr;
				written.push({ file, contentType, previewKind, objectPath });
			}
		} catch (e) {
			await admin.storage.from('workspace_files').remove(written.map((w) => w.objectPath));
			console.error('intake storage write failed:', e);
			return fail(500, { error: 'Upload failed. Please try again.', intakeFailed: true });
		}

		const { error: insErr } = await admin.from('project_files').insert(
			written.map((w) => ({
				project_id: project.id,
				file_name: w.file.name,
				file_size: w.file.size,
				file_path: w.objectPath,
				uploaded_by: null,
				content_type: w.contentType,
				preview_kind: w.previewKind,
				is_vault: false,
				is_intake: true,
				released_at: null
			}))
		);
		if (insErr) {
			await admin.storage.from('workspace_files').remove(written.map((w) => w.objectPath));
			// The migration-015 trigger is the atomic backstop: a race
			// filled the cap between the pre-check and this insert.
			if (/STORAGE_CAP_EXCEEDED/.test(insErr.message || '')) {
				return fail(413, { error: intakeLimitMessage(cap - used, studioName), intakeFailed: true });
			}
			console.error('intake row insert failed:', insErr);
			return fail(500, { error: 'Upload could not be recorded. Please try again.', intakeFailed: true });
		}

		await admin.from('project_activities').insert({
			project_id: project.id,
			action_type: 'intake_upload',
			description: `Client intake: ${files.length} file${files.length === 1 ? '' : 's'} received through the drop zone (${formatBytes(plan.totalBytes)})`
		});

		return { intakeDone: true, intakeCount: files.length };
	},

	// Vault upload, homed from /vault/[projectId] (AC-5): same gate
	// (canManageVault), same subscription gate, same cap pre-check,
	// same sniff + UUID object key + locked landing.
	uploadFile: async ({ request, params, cookies, locals }) => {
		if (!locals.user) return fail(401, { error: 'Not signed in.', uploadFailed: true });
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) return fail(404, { error: 'Project not found.', uploadFailed: true });
		const access = await canAccessProject(supabase, locals.user, project);
		if (!access.allowed || !canManageVault(access)) return fail(403, { error: 'Only the owning studio can manage the vault.', uploadFailed: true });

		const blocked = await p2SubscriptionGate(supabase, locals);
		if (blocked) return blocked;

		const formData = await request.formData();
		const file = formData.get('file');

		// No extension or MIME allowlist. Every format is accepted; the lock is
		// on access, never on type.
		if (!(file instanceof File) || file.size === 0) {
			return fail(400, { error: 'Choose a file to upload.', uploadFailed: true });
		}

		const admin = getAdminClient();

		// Enforce the studio-wide cap BEFORE writing bytes. The
		// trg_storage_cap trigger (migration 015) is the atomic backstop;
		// this pre-check gives the friendly message without a wasted upload.
		const { data: agency } = project.agency_id
			? await admin.from('users').select('plan').eq('id', project.agency_id).maybeSingle()
			: { data: null };
		const cap = vaultCapForPlan(agency?.plan ?? 'solo');
		const used = await studioUsage(admin, project.agency_id);

		if (used + file.size > cap) {
			return fail(413, {
				error: `Storage full. This upload is ${formatBytes(file.size)}, which would exceed your ${formatBytes(cap)} ${agency?.plan ?? 'solo'} studio cap (${formatBytes(used)} already used across all projects).`,
				uploadFailed: true
			});
		}

		// Sniff the real bytes. The extension and the browser's Content-Type
		// are attacker-controlled and are never trusted.
		const head = new Uint8Array(await file.slice(0, 512).arrayBuffer());
		const { contentType, previewKind } = sniffContent(head);

		// Unpredictable object key: the path is a random UUID, so a stored
		// file is not reachable by guessing a name.
		const safeName = file.name.replace(/[^\w.\-]+/g, '_').slice(0, 120);
		const objectPath = `${project.id}/vault/${crypto.randomUUID()}-${safeName}`;

		const { error: upErr } = await admin.storage
			.from('workspace_files')
			.upload(objectPath, file, { contentType, upsert: false });
		if (upErr) {
			console.error('vault upload failed:', upErr);
			return fail(500, { error: 'Upload failed. Please try again.', uploadFailed: true });
		}

		const { data: row, error: insErr } = await admin
			.from('project_files')
			.insert({
				project_id: project.id,
				file_name: file.name,
				file_size: file.size,
				file_path: objectPath,
				uploaded_by: locals.user.id,
				content_type: contentType,
				preview_kind: previewKind,
				is_vault: true,
				released_at: null
			})
			.select('id, file_name, file_size, content_type, preview_kind, released_at, created_at')
			.single();

		if (insErr) {
			// Do not leave an orphaned object behind if the row failed.
			await admin.storage.from('workspace_files').remove([objectPath]);
			console.error('vault row insert failed:', insErr);
			// The trg_storage_cap trigger is the atomic backstop behind the
			// pre-check above; a concurrent upload may have filled the cap
			// between the check and this insert.
			if (/STORAGE_CAP_EXCEEDED/.test(insErr.message || '')) {
				return fail(413, { error: 'Storage full — your studio cap was reached. Upgrade your plan for more space.', uploadFailed: true });
			}
			return fail(500, { error: 'Upload could not be recorded. Please try again.', uploadFailed: true });
		}

		await admin.from('project_activities').insert({
			project_id: project.id,
			action_type: 'vault_upload',
			description: `Uploaded ${file.name} (${formatBytes(file.size)}) to the vault — locked until released`
		});

		return { success: true, uploaded: true, file: row };
	},

	// Manual release, homed from /vault/[projectId]'s ?/release: the
	// single release path ($lib/vaultRelease.js) — guarded update,
	// activity trail, and client email live there, shared with the
	// payment webhook so the triggers can never drift apart.
	releaseFile: async ({ request, params, cookies, locals }) => {
		if (!locals.user) return fail(401, { error: 'Not signed in.' });
		const supabase = getSupabase(cookies);
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) return fail(404, { error: 'Project not found.' });
		const access = await canAccessProject(supabase, locals.user, project);
		if (!access.allowed || !canManageVault(access)) return fail(403, { error: 'Only the owning studio can manage the vault.' });

		const formData = await request.formData();
		const fileId = formData.get('file_id');
		if (!fileId || typeof fileId !== 'string') {
			return fail(400, { error: 'Missing file id.' });
		}

		try {
			const { released, fileName } = await releaseVaultFile({
				project,
				fileId,
				releasedBy: locals.user.id
			});
			if (!released) return fail(400, { error: 'That file is already released.' });
			return { success: true, releasedId: fileId, fileName };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not release that file.';
			console.error('vault release failed:', message);
			if (message === 'File not found in this vault.') {
				return fail(404, { error: message });
			}
			return fail(500, { error: 'Could not release that file.' });
		}
	},

	// Approval loop (migration 066): the studio sends an existing vault
	// file for client approval. The first send for a file creates the
	// deliverable anchoring its lineage (title = the file name); every
	// send adds a new PENDING deliverable_versions row whose number
	// increments per lineage. Studio-leg only, via the shared studio
	// management gate (owning studio, not archived, subscription write
	// access). Sending never releases the file.
	sendForApproval: async ({ request, params, cookies, locals }) => {
		if (!locals.user) return fail(401, { error: 'Not signed in.', approvalFailed: true });
		const gate = await requireStudioManage({ params, cookies, locals }, 'deliverable approvals');
		if (gate.failed) return gate.failed;
		const { project, admin } = gate;

		const formData = await request.formData();
		const fileId = formData.get('file_id');
		if (!fileId || typeof fileId !== 'string') {
			return fail(400, { error: 'Missing file id.', approvalFailed: true });
		}

		const { data: file } = await admin
			.from('project_files')
			.select('id, project_id, file_name, is_vault, deleted_at, released_at, preview_kind, content_type')
			.eq('id', fileId)
			.eq('project_id', project.id)
			.maybeSingle();

		const supabase = getSupabase(cookies);
		const access = await canAccessProject(supabase, locals.user, project);
		const guardError = approvalSendGuard({ role: access.role, file, projectId: project.id });
		if (guardError) {
			return fail(!file ? 404 : 403, { error: guardError, approvalFailed: true });
		}

		// Find-or-create the deliverable anchoring this file's lineage.
		// deliverables.project_file_id exists only once migration 066 is
		// applied; before that every write below fails closed with the
		// prepare error rather than corrupting the legacy table.
		let deliverable = null;
		{
			const { data } = await admin
				.from('deliverables')
				.select('id, title')
				.eq('project_id', project.id)
				.eq('project_file_id', file.id)
				.maybeSingle();
			deliverable = data ?? null;
		}
		if (!deliverable) {
			const { data: created, error: createError } = await admin
				.from('deliverables')
				.insert({ project_id: project.id, title: file.file_name ?? 'Deliverable', project_file_id: file.id })
				.select('id, title')
				.single();
			if (created) {
				deliverable = created;
			} else if (createError?.code === '23505') {
				// Concurrent first send: the unique lineage index
				// (migration 066, one deliverable per project/file)
				// means the winning send's deliverable now exists —
				// adopt it and continue on the SAME lineage instead
				// of failing or splitting the lineage.
				const { data: raced } = await admin
					.from('deliverables')
					.select('id, title')
					.eq('project_id', project.id)
					.eq('project_file_id', file.id)
					.maybeSingle();
				deliverable = raced ?? null;
			}
			if (!deliverable) {
				console.error('approval deliverable create failed:', createError);
				return fail(500, { error: 'Could not prepare that deliverable for approval.', approvalFailed: true });
			}
		}

		// Version allocation: UNIQUE(deliverable_id, version_number)
		// makes a racing send collide instead of duplicating a number.
		// On a collision, recompute from a fresh read and retry —
		// bounded, and any non-collision failure is final.
		let version = null;
		let versionNumber = 0;
		let lastInsertError = null;
		for (let attempt = 0; attempt < 3 && !version; attempt++) {
			const { data: existing } = await admin
				.from('deliverable_versions')
				.select('version_number')
				.eq('deliverable_id', deliverable.id);
			versionNumber = nextVersionNumber(existing || []);

			const { data: inserted, error: insertError } = await admin
				.from('deliverable_versions')
				.insert({
					deliverable_id: deliverable.id,
					project_id: project.id,
					project_file_id: file.id,
					version_number: versionNumber,
					status: 'pending',
					sent_by: locals.user.id
				})
				.select('id')
				.single();
			if (inserted) {
				version = inserted;
			} else {
				lastInsertError = insertError;
				if (insertError?.code !== '23505') break;
			}
		}
		if (!version) {
			console.error('approval version insert failed:', lastInsertError);
			return fail(500, { error: 'Could not send that file for approval.', approvalFailed: true });
		}

		// Correspondence log, best effort — never fails the send.
		try {
			await admin.from('project_activities').insert({
				project_id: project.id,
				action_type: 'deliverable_version_sent',
				description: `Sent "${file.file_name ?? 'a file'}" for approval (version ${versionNumber}).`
			});
		} catch (activityError) {
			console.error('Approval send activity log failed:', activityError);
		}

		return { success: true, approvalSent: true, versionId: version.id, versionNumber };
	},

	// Approval loop (migration 066): the client records ONE decision on
	// a pending deliverable version — approve, or request changes. The
	// review itself happens against the downscaled/watermarked preview
	// served by /vault/[projectId]/preview/[fileId]; this action only
	// records the outcome. Approval never releases the file: unlocking
	// stays payment-driven through vaultRelease.
	decideApproval: async ({ request, params, cookies, locals }) => {
		if (!locals.user) return fail(401, { error: 'Not signed in.', approvalFailed: true });
		const supabase = getSupabase(cookies);
		const formData = await request.formData();
		const versionId = formData.get('version_id');
		const decision = formData.get('decision');

		if (!versionId || typeof versionId !== 'string') {
			return fail(400, { error: 'Missing approval version.', approvalFailed: true });
		}
		if (decision !== 'approved' && decision !== 'changes_requested') {
			return fail(400, { error: 'Choose Approve or Request changes.', approvalFailed: true });
		}

		// Same entitlement chain as the legacy approve action: project
		// from the URL, access verdict, archived + client-leg +
		// suspended gates — a crafted POST from anyone but the project's
		// own client fails closed before any row is touched.
		const { project } = await loadProjectForUser(supabase, locals.user, params.id);
		if (!project) {
			return fail(404, { error: 'Project not found or access denied.', approvalFailed: true });
		}
		const access = await canAccessProject(supabase, locals.user, project);
		if (!access.allowed) {
			return fail(403, { error: 'You do not have access to this project.', approvalFailed: true });
		}
		const archived = failIfArchived(project);
		if (archived) return archived;
		const clientOnly = requireClientLeg(access, 'decide deliverable approvals');
		if (clientOnly) return clientOnly;
		const suspendedFail = failIfClientSuspended(project, access);
		if (suspendedFail) return suspendedFail;

		const admin = getAdminClient();
		// Scoped to BOTH the version id and the entitled project: a
		// version id from another tenant matches no row here and
		// collapses to the same 404 as a missing version.
		const { data: version } = await admin
			.from('deliverable_versions')
			.select('id, deliverable_id, project_id, project_file_id, version_number, status, sent_by, created_at, decided_by, decided_at')
			.eq('id', versionId)
			.eq('project_id', project.id)
			.maybeSingle();

		// Decision-time revalidation: the version's file eligibility is
		// re-read NOW, scoped to this project — never trusted from the
		// page data rendered when the review card was drawn. A file
		// released or trashed after the send, or one that was never an
		// image, cannot receive a decision.
		let versionFile = null;
		if (version) {
			const { data: fileRow } = await admin
				.from('project_files')
				.select('id, project_id, preview_kind, content_type, released_at, deleted_at')
				.eq('id', version.project_file_id)
				.eq('project_id', project.id)
				.maybeSingle();
			versionFile = fileRow ?? null;
		}

		const guardError = approvalDecisionGuard({ role: access.role, version, projectId: project.id, file: versionFile });
		if (guardError) {
			return fail(!version ? 404 : 400, { error: guardError, approvalFailed: true });
		}

		const decided = applyApprovalDecision(version, decision, locals.user.id, new Date().toISOString());
		if (!decided) {
			return fail(400, { error: 'That version has already been decided.', approvalFailed: true });
		}

		// The status='pending' predicate makes the write itself the
		// second line of defence: a double-submit or a race can never
		// overwrite a recorded decision.
		const { data: updated, error: updateError } = await admin
			.from('deliverable_versions')
			.update({ status: decided.status, decided_by: decided.decided_by, decided_at: decided.decided_at })
			.eq('id', version.id)
			.eq('project_id', project.id)
			.eq('status', 'pending')
			.select('id')
			.maybeSingle();

		if (updateError || !updated) {
			if (updateError) console.error('approval decision write failed:', updateError);
			return fail(400, { error: 'That version has already been decided.', approvalFailed: true });
		}

		// Correspondence log, best effort — logging must never fail the
		// decision itself (same posture as the legacy approve action).
		try {
			await admin.from('project_activities').insert({
				project_id: project.id,
				action_type: decision === 'approved' ? 'deliverable_version_approved' : 'deliverable_version_changes_requested',
				description:
					decision === 'approved'
						? `Client approved deliverable version ${version.version_number}.`
						: `Client requested changes on deliverable version ${version.version_number}.`
			});
		} catch (activityError) {
			console.error('Approval decision activity log failed:', activityError);
		}

		return { success: true, approvalDecision: decision, versionId: version.id };
	}
};
