// POST /api/cron/invoice-reminders
// Scheduled sweep: nudge clients with overdue invoices so the studio never
// has to chase. Fired by an external cron (Cloudflare cron trigger or the
// workspace scheduler) hitting this endpoint.
//
// Guard: Authorization: Bearer <CRON_SECRET>. The secret must be configured
// (wrangler secret put CRON_SECRET); without it the endpoint refuses to run
// rather than running unguarded.
//
// Cadence: at most REMINDER_MAX reminders per invoice, at least
// REMINDER_MIN_GAP_MS apart. A sent invoice past due flips to overdue on the
// first sweep that sees it.
import { json } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { sendEmail, portalBaseUrl } from '$lib/email.js';
import { platformStripe } from '$lib/connect.js';
import { buildDunningEmail } from '$lib/emailContent.js';
import { countReleasableFiles } from '$lib/invoices.js';
import { lateFeeFor, dunningTouchFor, LATE_FEE_BPS, DUNNING_MAX_TOUCHES } from '$lib/billing.js';

const REMINDER_MAX = 4;
const REMINDER_MIN_GAP_MS = 3 * 24 * 60 * 60 * 1000;

/** Constant-time string compare for the bearer token.
 * @param {string} a @param {string} b */
function safeEqual(a, b) {
	if (typeof a !== 'string' || typeof b !== 'string') return false;
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

export const POST = async ({ request }) => {
	const { env } = serverEnv();
	const secret = env.CRON_SECRET;
	if (!secret) {
		console.error('invoice-reminders: CRON_SECRET not configured');
		return json({ error: 'Reminder job is not configured.' }, { status: 500 });
	}
	const auth = request.headers.get('authorization') || '';
	if (!safeEqual(auth, `Bearer ${secret}`)) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const admin = getAdminClient();
	const now = new Date();
	const cutoff = new Date(now.getTime() - REMINDER_MIN_GAP_MS).toISOString();

	// Archived projects are dead — dunning their clients is reputation damage.
	// NULL-safe: rows predating the is_archived backfill read as not archived.
	// Fail CLOSED: if the archived lookup itself errors (e.g. migration 016
	// not applied yet — the column doesn't exist), abort the whole sweep
	// rather than dunning clients of archived projects we couldn't exclude.
	const { data: archivedProjects, error: archivedError } = await admin
		.from('projects')
		.select('id')
		.eq('is_archived', true);
	if (archivedError) {
		console.error('invoice-reminders: archived lookup failed, aborting sweep:', archivedError.message);
		return json({ error: 'Archived-project lookup failed.' }, { status: 500 });
	}
	const archivedIds = new Set((archivedProjects ?? []).map((p) => p.id));

	// Sent invoices past due. Overdue ones already flipped stay overdue and
	// keep their reminder cadence. Invoices with no due date are treated as
	// due immediately — otherwise (NULL never satisfies `< now`) they would
	// sit at `sent` forever, invisible to the sweep.
	const { data: invoices, error } = await admin
		.from('invoices')
		.select('id, project_id, amount_cents, currency, status, due_at, last_reminder_at, reminder_count, milestone_id, dunning_stage, dunning_entered_at, late_fee_cents')
		.in('status', ['sent', 'overdue'])
		.or(`due_at.lt.${now.toISOString()},due_at.is.null`);
	if (error) {
		console.error('invoice-reminders: lookup failed:', error);
		return json({ error: 'Lookup failed.' }, { status: 500 });
	}

	let flipped = 0;
	let reminded = 0;
	let escalated = 0;
	// Studio sender name + reply-to per agency (white-label aware); resolved lazily.
	const brandCache = new Map();
	// Milestone titles per id; resolved lazily.
	const milestoneCache = new Map();

	for (const inv of invoices ?? []) {
		if (archivedIds.has(inv.project_id)) continue;

		// Flip sent -> overdue the first time we see it past due.
		if (inv.status === 'sent') {
			const { error: flipErr } = await admin
				.from('invoices')
				.update({ status: 'overdue' })
				.eq('id', inv.id)
				.eq('status', 'sent');
			if (flipErr) {
				console.error('invoice-reminders: status flip failed:', flipErr);
				continue;
			}
			flipped += 1;
			inv.status = 'overdue';
		}

		// Cadence gate.
		if (inv.reminder_count >= REMINDER_MAX) {
			// The debt went cold: 4 reminders, no payment. Tell the studio
			// owner once so money never rots silently. The activity row is
			// the sent-once marker (no migration needed).
			if (await escalateColdDebt(admin, inv)) escalated += 1;
			continue;
		}
		if (inv.last_reminder_at && inv.last_reminder_at > cutoff) continue;

		const { data: project } = await admin
			.from('projects')
			.select('id, project_name, client_email, agency_id')
			.eq('id', inv.project_id)
			.maybeSingle();
		if (!project?.client_email) continue;

		// White-label: the client sees the studio's name as the sender,
		// never 'Mise Portal'. Replies route to the studio. Resolved once
		// per agency per sweep.
		let replyTo = null;
		let agencyRow = null;
		if (project.agency_id) {
			if (!brandCache.has(project.agency_id)) {
				const { data: ag } = await admin
					.from('users')
					.select('studio_name, hide_mise_branding, plan, email')
					.eq('id', project.agency_id)
					.maybeSingle();
				brandCache.set(project.agency_id, {
					replyTo: ag?.email ?? null,
					agencyRow: ag ?? null
				});
			}
			const brand = brandCache.get(project.agency_id);
			replyTo = brand.replyTo;
			agencyRow = brand.agencyRow;
		}

		// Name the milestone so same-amount invoices are distinguishable.
		let milestoneTitle = null;
		if (inv.milestone_id) {
			if (!milestoneCache.has(inv.milestone_id)) {
				const { data: ms } = await admin
					.from('project_milestones')
					.select('title')
					.eq('id', inv.milestone_id)
					.maybeSingle();
				milestoneCache.set(inv.milestone_id, ms?.title ?? null);
			}
			milestoneTitle = milestoneCache.get(inv.milestone_id);
		}
		// Honest unlock copy lives in buildDunningEmail now: it only promises
		// automatic file unlock when locked vault files are actually pending
		// release for THIS invoice. releasableCount stays milestone-scoped
		// exactly like the release predicate in apply_invoice_payment()
		// (migration 019).
		const releasableCount = await countReleasableFiles(admin, inv.project_id, inv.milestone_id);
		// Payment-race guard: the sweep snapshot may be stale — the invoice
		// could have been paid, voided, or refunded since the sweep read it.
		// Re-read the outstanding state immediately before acting so the cron
		// never duns an invoice that is no longer outstanding. Amount and
		// late_fee_cents come along because the fee touch mutates them.
		let fresh;
		{
			const { data } = await admin
				.from('invoices')
				.select('status, amount_cents, late_fee_cents, stripe_checkout_session_id')
				.eq('id', inv.id)
				.maybeSingle();
			fresh = data;
			if (!fresh || (fresh.status !== 'sent' && fresh.status !== 'overdue')) continue;
		}

		// Dunning ladder: which touch is this, and does the fee land now?
		// dunningTouchFor is idempotent — a re-run can never double-apply.
		const { touch, applyFee } = dunningTouchFor({
			reminderCount: inv.reminder_count,
			lateFeeCents: fresh.late_fee_cents
		});

		// Touch 3 (0-based index 2): apply the one-time 5% late fee.
		// The update is guarded on late_fee_cents = 0 at the DB level, so two
		// concurrent sweeps cannot both apply it. The fee raises amount_cents,
		// which is exactly what the Checkout Session and the take-rate math
		// read — the take covers late fees automatically as invoice revenue.
		if (applyFee) {
			const fee = lateFeeFor(fresh.amount_cents, LATE_FEE_BPS);
			if (fee > 0) {
				const { data: feeRow, error: feeErr } = await admin
					.from('invoices')
					.update({
						amount_cents: fresh.amount_cents + fee,
						late_fee_cents: fee
					})
					.eq('id', inv.id)
					.eq('late_fee_cents', 0)
					.in('status', ['sent', 'overdue'])
					.select('amount_cents, late_fee_cents')
					.maybeSingle();
				if (feeErr) {
					console.error('invoice-reminders: late fee application failed:', feeErr);
					continue;
				}
				if (feeRow) {
					await admin.from('project_activities').insert({
						project_id: inv.project_id,
						action_type: 'late_fee_applied',
						description: `5% late fee of $${(fee / 100).toFixed(2)} applied to the overdue invoice (new total $${(feeRow.amount_cents / 100).toFixed(2)})`
					});
					// The amount owed just changed: an open pre-fee Checkout
					// session would now fail the webhook's amount check —
					// charged but never applied. Expire it (same pattern as
					// invoice void) so the next Pay click mints a fresh
					// fee-inclusive session. Best-effort: the fee itself must
					// never fail on this; the RPC mismatch guard is the
					// backstop.
					if (fresh.stripe_checkout_session_id) {
						try {
							await platformStripe().checkout.sessions.expire(fresh.stripe_checkout_session_id);
						} catch (expireErr) {
							console.error(
								'invoice-reminders: stale session expire failed (non-fatal):',
								expireErr?.message ?? expireErr
							);
						}
					}
				}
				// Authoritative amounts for the email below. Either we won the
				// fee race (feeRow) or a concurrent sweep did — re-read so the
				// touch-3 email never shows stale pre-fee numbers that
				// contradict the invoice.
				const { data: afterFee } = await admin
					.from('invoices')
					.select('amount_cents, late_fee_cents')
					.eq('id', inv.id)
					.maybeSingle();
				if (afterFee) {
					inv.amount_cents = afterFee.amount_cents;
					inv.late_fee_cents = afterFee.late_fee_cents;
				} else if (feeRow) {
					inv.amount_cents = feeRow.amount_cents;
					inv.late_fee_cents = feeRow.late_fee_cents;
				}
			}
		}

		const dunning = buildDunningEmail({
			stage: touch,
			project,
			agency: agencyRow,
			invoice: {
				amount_cents: inv.amount_cents,
				late_fee_cents: inv.late_fee_cents ?? 0,
				due_at: inv.due_at
			},
			milestoneTitle,
			releasableCount,
			baseUrl: portalBaseUrl(),
			lateFeeBps: LATE_FEE_BPS
		});
		try {
			await sendEmail(project.client_email, dunning.subject, dunning.body, dunning.fromName, replyTo);
		} catch (err) {
			console.error('invoice-reminders: email failed:', err);
			continue;
		}

		// First touch stamps dunning_entered_at — the recovery-attribution
		// trigger keys off it. Never overwritten once set.
		const bookkeeping = {
			last_reminder_at: now.toISOString(),
			reminder_count: (inv.reminder_count ?? 0) + 1,
			dunning_stage: touch + 1
		};
		if (!inv.dunning_entered_at) bookkeeping.dunning_entered_at = now.toISOString();
		const { error: updErr } = await admin.from('invoices').update(bookkeeping).eq('id', inv.id);
		if (updErr) {
			console.error('invoice-reminders: reminder bookkeeping failed:', updErr);
			continue;
		}
		reminded += 1;

		await admin.from('project_activities').insert({
			project_id: inv.project_id,
			action_type: 'invoice_reminder',
			description:
				`Dunning touch ${touch + 1} of ${DUNNING_MAX_TOUCHES} sent for the $${(inv.amount_cents / 100).toFixed(2)} invoice` +
				(milestoneTitle ? ` (milestone: ${milestoneTitle})` : '')
		});
	}

	return json({ flipped, reminded, escalated });
};

/**
 * The debt went cold: REMINDER_MAX reminders sent, still unpaid. Tell the
 * studio owner once so it never rots silently. The activity row doubles as
 * the sent-once marker — no migration needed.
 * @returns {Promise<boolean>} true when a new escalation was sent
 */
async function escalateColdDebt(admin, inv) {
	const marker = `invoice:${inv.id}`;
	const { data: already } = await admin
		.from('project_activities')
		.select('id')
		.eq('project_id', inv.project_id)
		.eq('action_type', 'reminder_exhausted')
		.like('description', `%${marker}%`)
		.limit(1);
	if (already && already.length > 0) return false;

	const { data: project } = await admin
		.from('projects')
		.select('id, project_name, client_email, agency_id')
		.eq('id', inv.project_id)
		.maybeSingle();
	if (!project) return false;

	const amount = (inv.amount_cents / 100).toFixed(2);
	const insertMarker = async () => {
		const { error } = await admin.from('project_activities').insert({
			project_id: inv.project_id,
			action_type: 'reminder_exhausted',
			description: `Reminders exhausted for the $${amount} invoice (${marker}) — ${REMINDER_MAX} sent, still unpaid`
		});
		if (error) console.error('invoice-reminders: exhausted-marker insert failed:', error.message);
	};

	// Nobody to alert: terminal state, mark it so the sweep stops here, but
	// do NOT count it as an escalation.
	if (!project.agency_id) {
		await insertMarker();
		return false;
	}
	const { data: agency } = await admin
		.from('users')
		.select('email, studio_name')
		.eq('id', project.agency_id)
		.maybeSingle();
	if (!agency?.email) {
		await insertMarker();
		return false;
	}

	// The email goes out BEFORE the sent-once marker is written. If the send
	// fails the marker is absent, so the next sweep retries instead of the
	// alert rotting silently. Only a delivered alert counts as escalated.
	const studioName = agency.studio_name || 'Your studio';
	try {
		await sendEmail(
			agency.email,
			`Unpaid invoice needs your attention — ${project.project_name} ($${amount})`,
			`Hello ${studioName},\n\nYour client${project.client_email ? ` (${project.client_email})` : ''} hasn't paid the $${amount} invoice for ${project.project_name} after ${REMINDER_MAX} automated reminders.\n\n` +
				`The reminders have stopped so we don't spam them — this one needs a personal follow-up.\n\n` +
				`Review it here:\n${portalBaseUrl()}/dashboard/${project.id}\n`
		);
	} catch (err) {
		console.error('invoice-reminders: escalation email failed:', err);
		return false;
	}
	await insertMarker();
	return true;
}
