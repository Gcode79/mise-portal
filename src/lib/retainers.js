// src/lib/retainers.js
//
// Retainer / recurring invoices (v1).
//
// A retainer is a standing monthly billing agreement. The daily sweep issues
// a normal invoice per cycle via issueInvoice() — the single money funnel —
// so Checkout, vault release, dunning, and recovery attribution all apply
// with no extra code. The retainer adds a new invoice-CREATION path, never a
// new money-movement path (no auto-charging, no Stripe subscriptions).

import { issueInvoice, getInvoiceAgency } from '$lib/invoices.js';
import { errorText } from '$lib/log.js';

/** Retainer invoices are due this many days after issue. */
export const RETAINER_DUE_DAYS = 7;

/** Monthly is the only v1 cadence. */
export const RETAINER_CADENCE_MONTHLY = 'monthly';

/**
 * Next monthly run date. Adds one calendar month, clamping the day-of-month
 * to the target month's length (Jan 31 -> Feb 28/29, Mar 31 -> Apr 30,
 * Dec 15 -> Jan 15 next year). Pure — UTC arithmetic, unit tested.
 * @param {Date|string} from
 * @returns {Date}
 */
export function nextMonthlyRun(from) {
	const d = new Date(from);
	const year = d.getUTCFullYear();
	const month = d.getUTCMonth();
	const day = d.getUTCDate();
	const targetMonth = (month + 1) % 12;
	const targetYear = month === 11 ? year + 1 : year;
	// Day 0 of the following month = last day of the target month.
	const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
	return new Date(
		Date.UTC(
			targetYear,
			targetMonth,
			Math.min(day, lastDay),
			d.getUTCHours(),
			d.getUTCMinutes(),
			d.getUTCSeconds(),
			d.getUTCMilliseconds()
		)
	);
}

/**
 * Should this retainer be swept now? Pure — unit tested.
 * @param {{ status: string, next_run_at: string }} retainer
 * @param {Date} now
 */
export function shouldRunRetainer(retainer, now = new Date()) {
	return retainer?.status === 'active' && new Date(retainer.next_run_at) <= now;
}

/**
 * Create a retainer for a project. One active retainer per project — the
 * partial unique index enforces it at the schema level; this pre-check turns
 * the constraint violation into a clean error.
 *
 * If the start date is today or past, the first invoice is issued
 * IMMEDIATELY (validating the whole path at setup time) and next_run_at is
 * one month out. A future start date issues nothing now.
 *
 * @param {object} args
 * @param {any} args.admin
 * @param {any} args.project
 * @param {any} args.agency
 * @param {number} args.amountCents
 * @param {string | null} [args.description]
 * @param {string | Date} args.startDate
 * @returns the created retainer row
 */
export async function createRetainer({ admin, project, agency, amountCents, description = null, startDate }) {
	if (!agency?.stripe_connect_onboarded || !agency?.stripe_connect_account_id) {
		throw new Error('Connect Stripe before starting a retainer.');
	}
	if (!Number.isFinite(amountCents) || Math.round(amountCents) < 100) {
		throw new Error('Retainers must be at least $1.00 per month.');
	}
	const start = new Date(startDate);
	if (Number.isNaN(start.getTime())) throw new Error('Invalid start date.');

	const { data: existing, error: existingError } = await admin
		.from('retainers')
		.select('id')
		.eq('project_id', project.id)
		.eq('status', 'active')
		.limit(1)
		.maybeSingle();
	if (existingError) { console.error('retainer lookup failed:', errorText(existingError)); throw new Error('retainer lookup failed.'); }
	if (existing) throw new Error('This project already has an active retainer. Cancel it first.');

	const now = new Date();
	const issueNow = start <= now;
	const { data: retainer, error } = await admin
		.from('retainers')
		.insert({
			agency_id: agency.id,
			project_id: project.id,
			amount_cents: Math.round(amountCents),
			cadence: RETAINER_CADENCE_MONTHLY,
			description: description?.trim() || null,
			status: 'active',
			next_run_at: (issueNow ? nextMonthlyRun(start) : start).toISOString()
		})
		.select('*')
		.single();
	// Double-submit race: both requests passed the pre-check, the loser hits
	// the partial unique index. Translate the constraint violation into the
	// same clean error — double billing stays impossible, and the studio gets
	// words instead of a constraint name.
	if (error) {
		if (/retainers_one_active_per_project/i.test(error.message || '')) {
			throw new Error('This project already has an active retainer. Cancel it first.');
		}
		console.error('retainer creation failed:', errorText(error));
		throw new Error('retainer creation failed.');
	}

	if (issueNow) {
		try {
			await issueRetainerInvoice({ admin, project, agency, retainer });
		} catch (err) {
			// Roll back: an active retainer with no first invoice is a trap —
			// the studio would retry into "already has an active retainer".
			// Either both happen or neither.
			await admin.from('retainers').delete().eq('id', retainer.id);
			throw err;
		}
	}

	await admin.from('project_activities').insert({
		project_id: project.id,
		action_type: 'retainer_started',
		description: `Monthly retainer started: $${(retainer.amount_cents / 100).toFixed(2)}/mo${retainer.description ? ` — ${retainer.description}` : ''}`
	});

	return retainer;
}

/**
 * Issue one retainer invoice through the standard funnel. The invoice is an
 * ordinary invoice with retainer_id set — dunning, the late fee, and vault
 * release apply automatically.
 * @param {object} args
 * @param {any} args.admin
 * @param {any} args.project
 * @param {any} args.agency
 * @param {any} args.retainer
 */
async function issueRetainerInvoice({ admin, project, agency, retainer }) {
	const dueAt = new Date(Date.now() + RETAINER_DUE_DAYS * 24 * 60 * 60 * 1000).toISOString();
	const invoice = await issueInvoice({
		admin,
		project,
		agency,
		amountCents: retainer.amount_cents,
		dueAt,
		retainerId: retainer.id,
		retainerLabel: `Monthly retainer${retainer.description ? ` — ${retainer.description}` : ''}`
	});
	await admin.from('project_activities').insert({
		project_id: project.id,
		action_type: 'retainer_invoice_issued',
		description: `Retainer invoice issued for $${(invoice.amount_cents / 100).toFixed(2)} — due ${new Date(dueAt).toLocaleDateString()}`
	});
	return invoice;
}

/** Pause a retainer. The sweep skips paused retainers; next_run_at is kept.
 * @param {object} args @param {any} args.admin @param {string} args.retainerId @param {string} args.projectId
 */
export async function pauseRetainer({ admin, retainerId, projectId }) {
	const { data, error } = await admin
		.from('retainers')
		.update({ status: 'paused' })
		.eq('id', retainerId)
		.eq('project_id', projectId)
		.eq('status', 'active')
		.select('*')
		.single();
	if (error) { console.error('retainer pause failed:', errorText(error)); throw new Error('retainer pause failed.'); }
	await admin.from('project_activities').insert({
		project_id: projectId,
		action_type: 'retainer_paused',
		description: 'Monthly retainer paused — no invoices will be generated until resumed.'
	});
	return data;
}

/**
 * Resume a paused retainer. Missed cycles are NOT backfilled: if next_run_at
 * fell behind while paused, it resets to now so the next sweep issues one
 * invoice and the schedule continues monthly from there.
 * @param {object} args @param {any} args.admin @param {string} args.retainerId @param {string} args.projectId
 */
export async function resumeRetainer({ admin, retainerId, projectId }) {
	const { data: retainer, error: fetchError } = await admin
		.from('retainers')
		.select('id, next_run_at')
		.eq('id', retainerId)
		.eq('project_id', projectId)
		.eq('status', 'paused')
		.single();
	if (fetchError || !retainer) throw new Error('No paused retainer found.');
	const nextRunAt =
		new Date(retainer.next_run_at) < new Date() ? new Date().toISOString() : retainer.next_run_at;
	const { data, error } = await admin
		.from('retainers')
		.update({ status: 'active', next_run_at: nextRunAt, last_error: null })
		.eq('id', retainerId)
		.select('*')
		.single();
	if (error) { console.error('retainer resume failed:', errorText(error)); throw new Error('retainer resume failed.'); }
	await admin.from('project_activities').insert({
		project_id: projectId,
		action_type: 'retainer_resumed',
		description: 'Monthly retainer resumed.'
	});
	return data;
}

/** Cancel a retainer. Terminal — history stays, invoices already issued are untouched.
 * @param {object} args @param {any} args.admin @param {string} args.retainerId @param {string} args.projectId
 */
export async function cancelRetainer({ admin, retainerId, projectId }) {
	const { data, error } = await admin
		.from('retainers')
		.update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
		.eq('id', retainerId)
		.eq('project_id', projectId)
		.in('status', ['active', 'paused'])
		.select('*')
		.single();
	if (error) { console.error('retainer cancel failed:', errorText(error)); throw new Error('retainer cancel failed.'); }
	await admin.from('project_activities').insert({
		project_id: projectId,
		action_type: 'retainer_cancelled',
		description: 'Monthly retainer cancelled. Already-issued invoices are unaffected.'
	});
	return data;
}

/**
 * The daily sweep. For each active retainer due to run:
 *   1. claim the run with a guarded next_run_at update (loser of a
 *      concurrent sweep updates zero rows and skips),
 *   2. issue the invoice through the standard funnel,
 *   3. on failure record last_error + a project activity and continue.
 *
 * Claim-before-issue is deliberate: a missed invoice is visible and
 * recoverable; a duplicate invoice is neither.
 *
 * Fail CLOSED on the archived-project lookup, mirroring the dunning sweep.
 * @param {any} admin
 * @param {Date} [now]
 */
export async function runRetainerSweep(admin, now = new Date()) {
	const { data: archivedProjects, error: archivedError } = await admin
		.from('projects')
		.select('id')
		.eq('is_archived', true);
	if (archivedError) {
		console.error('Archived-project lookup failed:', errorText(archivedError));
		throw new Error('Archived-project lookup failed.');
	}
	const archivedIds = new Set((archivedProjects ?? []).map(/** @param {any} p */ (p) => p.id));

	const { data: due, error } = await admin
		.from('retainers')
		.select('id, agency_id, project_id, amount_cents, description, status, next_run_at')
		.eq('status', 'active')
		.lte('next_run_at', now.toISOString());
	if (error) { console.error('Retainer lookup failed:', errorText(error)); throw new Error('Retainer lookup failed.'); }

	let issued = 0;
	let skipped = 0;
	let failed = 0;

	for (const retainer of due ?? []) {
		if (archivedIds.has(retainer.project_id)) {
			skipped++;
			continue;
		}
		if (!shouldRunRetainer(retainer, now)) {
			skipped++;
			continue;
		}

		// Claim the run: advance next_run_at only if nobody else moved it.
		const claimedNext = nextMonthlyRun(retainer.next_run_at).toISOString();
		const { data: claimed, error: claimError } = await admin
			.from('retainers')
			.update({ next_run_at: claimedNext, last_run_at: now.toISOString(), last_error: null })
			.eq('id', retainer.id)
			.eq('next_run_at', retainer.next_run_at)
			.select('id');
		if (claimError) {
			console.error('retainer sweep: claim failed:', claimError.message);
			failed++;
			continue;
		}
		if (!claimed || claimed.length === 0) {
			// Lost the race — another sweep claimed it. Skip silently.
			skipped++;
			continue;
		}

		try {
			const { data: project, error: projectError } = await admin
				.from('projects')
				.select('id, agency_id, project_name, client_email')
				.eq('id', retainer.project_id)
				.single();
			if (projectError || !project) throw new Error('Project not found.');
			// Agencies are studio user rows — getInvoiceAgency selects the
			// exact fields issueInvoice needs (Connect status, take-rate
			// inputs, branding).
			const agency = await getInvoiceAgency(admin, retainer.agency_id);
			if (!agency) throw new Error('Studio account not found.');
			await issueRetainerInvoice({ admin, project, agency, retainer });
			issued++;
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Unknown error';
			console.error(`retainer sweep: issue failed for ${retainer.id}:`, message);
			await admin.from('retainers').update({ last_error: message }).eq('id', retainer.id);
			await admin.from('project_activities').insert({
				project_id: retainer.project_id,
				action_type: 'retainer_run_failed',
				description: `Retainer invoice for $${(retainer.amount_cents / 100).toFixed(2)} could not be issued: ${message}. No invoice was created — issue one manually or fix the cause and the next cycle will run on schedule.`
			});
			failed++;
		}
	}

	return { issued, skipped, failed };
}
