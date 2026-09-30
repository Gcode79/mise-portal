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
import { sendEmail } from '$lib/email.js';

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

	// Sent invoices past due. Overdue ones already flipped stay overdue and
	// keep their reminder cadence.
	const { data: invoices, error } = await admin
		.from('invoices')
		.select('id, project_id, amount_cents, currency, status, due_at, last_reminder_at, reminder_count, milestone_id')
		.in('status', ['sent', 'overdue'])
		.lt('due_at', now.toISOString());
	if (error) {
		console.error('invoice-reminders: lookup failed:', error);
		return json({ error: 'Lookup failed.' }, { status: 500 });
	}

	let flipped = 0;
	let reminded = 0;
	// Studio sender name per agency (white-label aware); resolved lazily.
	const brandCache = new Map();
	// Milestone titles per id; resolved lazily.
	const milestoneCache = new Map();

	for (const inv of invoices ?? []) {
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
		if (inv.reminder_count >= REMINDER_MAX) continue;
		if (inv.last_reminder_at && inv.last_reminder_at > cutoff) continue;

		const { data: project } = await admin
			.from('projects')
			.select('id, project_name, client_email, agency_id')
			.eq('id', inv.project_id)
			.maybeSingle();
		if (!project?.client_email) continue;

		// White-label: the client sees the studio's name as the sender,
		// never 'Mise Portal'. Resolved once per agency per sweep.
		let fromName = 'Mise Portal';
		if (project.agency_id) {
			if (!brandCache.has(project.agency_id)) {
				const { data: ag } = await admin
					.from('users')
					.select('studio_name, hide_mise_branding, plan')
					.eq('id', project.agency_id)
					.maybeSingle();
				const wl = ag?.hide_mise_branding === true && ag?.plan === 'whitelabel';
				brandCache.set(project.agency_id, wl ? ag?.studio_name || 'Your studio' : 'Mise Portal');
			}
			fromName = brandCache.get(project.agency_id);
		}

		const amount = (inv.amount_cents / 100).toFixed(2);
		const due = inv.due_at ? new Date(inv.due_at).toLocaleDateString() : 'recently';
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
		const invoiceLabel = milestoneTitle ? `"${milestoneTitle}" ($${amount})` : `$${amount}`;
		try {
			await sendEmail(
				project.client_email,
				`Reminder: invoice for ${project.project_name} — ${invoiceLabel} was due ${due}`,
				`A friendly reminder that your invoice for ${project.project_name} was due ${due}.\n\n` +
					`Amount due: $${amount}\n` +
					(milestoneTitle ? `Milestone: ${milestoneTitle}\n` : '') +
					`Sign in to your portal to pay — your files unlock automatically:\nhttps://miseportal.com/project/${project.id}?tab=invoices\n`,
				fromName
			);
		} catch (err) {
			console.error('invoice-reminders: email failed:', err);
			continue;
		}

		const { error: updErr } = await admin
			.from('invoices')
			.update({
				last_reminder_at: now.toISOString(),
				reminder_count: (inv.reminder_count ?? 0) + 1
			})
			.eq('id', inv.id);
		if (updErr) {
			console.error('invoice-reminders: reminder bookkeeping failed:', updErr);
			continue;
		}
		reminded += 1;

		await admin.from('project_activities').insert({
			project_id: inv.project_id,
			action_type: 'invoice_reminder',
			description: `Payment reminder ${inv.reminder_count + 1} of ${REMINDER_MAX} sent for the $${amount} invoice` + (milestoneTitle ? ` (milestone: ${milestoneTitle})` : '')
		});
	}

	return json({ flipped, reminded });
};
