// src/lib/invoices.js
//
// SERVER-ONLY. Invoice lifecycle: issue -> pay -> release.
//
// The studio issues an invoice against a project. The client pays through a
// Stripe Checkout Session created as a DESTINATION CHARGE on the platform
// account, with the funds routed to the studio's Connect account via
// transfer_data.destination and the platform take baked in as
// application_fee_amount. A verified webhook (see
// api/webhooks/stripe-connect) flips the invoice to paid and releases the
// project's locked vault files through the single release path in
// $lib/vaultRelease.js.
//
// Never import from client code: this module reaches the service_role client
// and the platform Stripe secret.
import { errorText } from './log.js';
import { platformStripe } from '$lib/connect.js';
import { createHash } from 'node:crypto';
import { takeRateBpsForAgency, applicationFeeFor, canTransitionInvoice } from '$lib/billing.js';
import { sendEmail, portalBaseUrl, buildInvoiceEmail, sendInvoiceEmail } from '$lib/email.js';
import { syncInvoiceToQbo } from './qboSync.js';

/**
 * Match live invoice ids against failure activity descriptions. The webhook
 * RPC (record_invoice_payment_failed) writes only the first 8 chars of the
 * invoice id into the description ("A payment attempt failed for invoice
 * abc12345…"), so the match is on that same prefix. Pure — unit-tested.
 * @param {string[]} liveInvoiceIds ids of invoices still payable (sent/overdue)
 * @param {string[]} activityDescriptions descriptions of invoice_payment_failed activities
 * @returns {string[]} the live ids that have a recorded failure
 */
export function matchFailedLiveInvoices(liveInvoiceIds, activityDescriptions) {
	const descs = (activityDescriptions || []).filter(Boolean);
	return (liveInvoiceIds || []).filter((id) =>
		descs.some((d) => d.includes(`invoice ${String(id).slice(0, 8)}`))
	);
}

/**
 * Load the agency user row with the fields invoicing needs.
 * @param {any} admin
 * @param {string} agencyId
 */
export async function getInvoiceAgency(admin, agencyId) {
	const { data, error } = await admin
		.from('users')
		.select(
			'id, email, plan, is_founding, founding_take_rate_bps, stripe_connect_account_id, stripe_connect_onboarded, studio_name, hide_mise_branding'
		)
		.eq('id', agencyId)
		.maybeSingle();
	if (error) { console.error('agency lookup failed:', errorText(error)); throw new Error('agency lookup failed.'); }
	return data;
}

/**
 * Count the vault files an invoice would release on payment. Mirrors the
 * release predicate in apply_invoice_payment() (migration 019): vault,
 * locked, not trashed, milestone-scoped. Keeps the invoice email's release
 * promise honest — zero files, zero promise.
 * @returns {Promise<number | null>} the count, or null when it could not be read
 * @param {any} admin @param {string} projectId @param {string | null} milestoneId
 */
export async function countReleasableFiles(admin, projectId, milestoneId) {
	let q = admin
		.from('project_files')
		.select('id', { count: 'exact', head: true })
		.eq('project_id', projectId)
		.eq('is_vault', true)
		.is('released_at', null)
		.is('deleted_at', null);
	q = milestoneId ? q.eq('milestone_id', milestoneId) : q.is('milestone_id', null);
	const { count, error } = await q;
	if (error) {
		console.error('releasable file count failed:', error.message);
		return null;
	}
	return count ?? 0;
}

/**
 * Issue an invoice: snapshot the take rate, create the row as sent, notify
 * the client. The Checkout Session itself is created on demand (sessions
 * expire), via createCheckoutSession().
 *
 * @param {{ admin: any, project: any, agency: any, amountCents: number, dueAt?: string | null, milestoneId?: string | null, retainerId?: string | null, retainerLabel?: string | null }} args
 */
export async function issueInvoice({ admin, project, agency, amountCents, dueAt = null, milestoneId = null, retainerId = null, retainerLabel = null }) {
	if (project.is_archived) throw new Error('Archived projects cannot receive new invoices.');
	if (!agency?.stripe_connect_onboarded || !agency?.stripe_connect_account_id) {
		throw new Error('Connect Stripe before issuing invoices.');
	}
	if (!Number.isFinite(amountCents) || Math.round(amountCents) < 100) {
		throw new Error("Invoices must be at least $1.00 — Stripe can't process smaller card charges.");
	}

	// Milestone-gated invoice: the milestone must belong to this project and
	// must not already be paid. Paying this invoice releases ONLY the
	// milestone's files - a general invoice never touches milestone files.
	let milestoneTitle = null;
	if (milestoneId) {
		const { data: ms, error: msError } = await admin
			.from('project_milestones')
			.select('id, title, paid_at, project_id')
			.eq('id', milestoneId)
			.eq('project_id', project.id)
			.maybeSingle();
		if (msError || !ms) throw new Error('Milestone not found on this project.');
		if (ms.paid_at) throw new Error(`Milestone "${ms.title}" is already paid.`);
		milestoneTitle = ms.title;
		// One open invoice per milestone. Migration 014's partial unique
		// index (invoices_active_milestone_uidx) is the race-proof
		// backstop; this pre-check returns the friendly error the
		// migration promised, and the insert-error translation below
		// covers the concurrent-submit loser.
		const { data: openInvoices, error: openError } = await admin
			.from('invoices')
			.select('id')
			.eq('milestone_id', milestoneId)
			.in('status', ['sent', 'overdue'])
			.limit(1);
		if (openError) { console.error('open milestone invoice lookup failed:', errorText(openError)); throw new Error('invoice issue failed.'); }
		if (openInvoices?.length) throw new Error('This milestone already has an open invoice. Collect it or void it before issuing another.');
	}

	const takeBps = takeRateBpsForAgency(agency);
	// milestone_id only exists once migration 014 is applied — including the
	// key against a pre-014 database breaks every invoice insert, so it is
	// only sent when this is actually a milestone invoice. Same guard for
	// retainer_id (migration 027): only sent on retainer invoices.
	/** @type {{ project_id: any, agency_id: any, amount_cents: number, currency: string, status: string, take_rate_bps: number, stripe_connected_account_id: any, due_at: string | null, sent_at: string, milestone_id?: string, retainer_id?: string }} */
	const row = {
		project_id: project.id,
		agency_id: agency.id,
		amount_cents: Math.round(amountCents),
		currency: 'usd',
		status: 'sent',
		take_rate_bps: takeBps,
		stripe_connected_account_id: agency.stripe_connect_account_id,
		due_at: dueAt,
		sent_at: new Date().toISOString()
	};
	if (milestoneId) row.milestone_id = milestoneId;
	if (retainerId) row.retainer_id = retainerId;
	const { data: invoice, error } = await admin
		.from('invoices')
		.insert(row)
		.select('*')
		.single();

	if (error) {
		// Concurrent double-issue: both passed the pre-check, the loser
		// hit the partial unique index — same friendly words (mirrors
		// the retainer-create translation).
		if (milestoneId && /invoices_active_milestone_uidx/i.test(error.message || '')) {
			throw new Error('This milestone already has an open invoice. Collect it or void it before issuing another.');
		}
		console.error('invoice issue failed:', errorText(error)); throw new Error('invoice issue failed.');
	}

	await admin.from('project_activities').insert({
		project_id: project.id,
		action_type: 'invoice_issued',
		description:
			`Invoice issued for $${(invoice.amount_cents / 100).toFixed(2)} — due ${dueAt ? new Date(dueAt).toLocaleDateString() : 'on receipt'}` +
			(milestoneTitle ? ` (milestone: ${milestoneTitle} — paying releases its files)` : '')
	});

	// Best-effort: a failed send is logged, never thrown.
	const releasableCount = await countReleasableFiles(admin, project.id, milestoneId);
	await sendInvoiceEmail({ project, agency, invoice, milestoneTitle, releasableCount, retainerLabel });

	// QuickBooks mirror (behind quickbooks_sync). Fire-and-forget and
	// non-throwing: a QBO outage must never fail the invoice issue.
	// clientName is the BUYER's QBO DisplayName; no buyer-name field exists
	// yet, so null falls back to the client email. Never the studio's name.
	syncInvoiceToQbo({
		agencyId: project.agency_id,
		invoice,
		project,
		event: 'created',
		clientName: null
	});

	return invoice;
}

/**
 * Re-send an existing invoice email (bounced/lost mail). Only live
 * invoices (sent/overdue) can be resent; paid/voided ones are history.
 * @param {{ admin: any, invoiceId: string, projectId: string }} args
 */
export async function resendInvoice({ admin, invoiceId, projectId }) {
	const invoice = await getProjectInvoice(admin, invoiceId, projectId);
	if (!invoice) throw new Error('Invoice not found on this project.');
	if (!['sent', 'overdue'].includes(invoice.status)) {
		throw new Error(`Only sent or overdue invoices can be resent (this one is ${invoice.status}).`);
	}
	const { data: project } = await admin
		.from('projects')
		.select('id, project_name, client_email, agency_id')
		.eq('id', projectId)
		.maybeSingle();
	if (!project) throw new Error('Project not found.');
	const agency = await getInvoiceAgency(admin, project.agency_id);

	let milestoneTitle = null;
	if (invoice.milestone_id) {
		const { data: ms } = await admin
			.from('project_milestones')
			.select('title')
			.eq('id', invoice.milestone_id)
			.maybeSingle();
		milestoneTitle = ms?.title ?? null;
	}

	const releasableCount = await countReleasableFiles(admin, projectId, invoice.milestone_id);
	await sendInvoiceEmail({ project, agency, invoice, milestoneTitle, releasableCount });

	// The notice genuinely went out again — stamp it so the row's "Sent {date}"
	// reflects the latest send instead of the original one.
	await admin.from('invoices').update({ sent_at: new Date().toISOString() }).eq('id', invoiceId);

	await admin.from('project_activities').insert({
		project_id: projectId,
		action_type: 'invoice_resent',
		description: `Re-sent the $${(invoice.amount_cents / 100).toFixed(2)} invoice email to the client`
	});

	return invoice;
}

/**
 * Void a live invoice (sent/overdue). Paid is terminal — money moved, so
 * there is no un-pay; the state machine enforces it. The client is told the
 * invoice was voided so they never pay a dead link.
 * @param {{ admin: any, invoiceId: string, projectId: string }} args
 */
export async function voidInvoice({ admin, invoiceId, projectId }) {
	const invoice = await getProjectInvoice(admin, invoiceId, projectId);
	if (!invoice) throw new Error('Invoice not found on this project.');
	if (!canTransitionInvoice(invoice.status, 'void')) {
		throw new Error(`A ${invoice.status} invoice cannot be voided.`);
	}

	const { data: voided, error } = await admin
		.from('invoices')
		.update({ status: 'void' })
		.eq('id', invoiceId)
		.eq('project_id', projectId)
		.in('status', ['sent', 'overdue'])
		.select('id');
	if (error) { console.error('invoice void failed:', errorText(error)); throw new Error('invoice void failed.'); }
	if (!voided || voided.length === 0) {
		// The guarded update matched nothing: the invoice changed under us
		// between the read above and this write (most likely the webhook just
		// marked it paid). Re-read and report the truth instead of writing a
		// void activity/email for an invoice that is actually live or paid.
		const fresh = await getProjectInvoice(admin, invoiceId, projectId);
		throw new Error(
			fresh
				? `Invoice is now ${fresh.status}; the void did not apply.`
				: 'Invoice not found on this project.'
		);
	}

	// Expire the open Checkout session so the voided invoice can't be paid
	// after the fact. A client with the Stripe tab still open lands on a
	// "session expired" page instead of completing a charge against a dead
	// invoice. Best-effort: the void itself must never fail on this.
	if (invoice.stripe_checkout_session_id) {
		try {
			await platformStripe().checkout.sessions.expire(invoice.stripe_checkout_session_id);
		} catch (err) {
			console.error('void: checkout session expire failed:', (/** @type {any} */ (err))?.message ?? err);
		}
	}

	await admin.from('project_activities').insert({
		project_id: projectId,
		action_type: 'invoice_voided',
		description: `Voided the $${(invoice.amount_cents / 100).toFixed(2)} invoice — it can no longer be paid`
	});

	// Tell the client so a stale email never turns into a mistaken payment.
	const { data: project } = await admin
		.from('projects')
		.select('id, project_name, client_email, agency_id')
		.eq('id', projectId)
		.maybeSingle();
	// Hoisted out of the if below: the QuickBooks mirror needs the same project
	// and agency, and one lookup beats two.
	const agency = project?.agency_id ? await getInvoiceAgency(admin, project.agency_id) : null;
	if (project?.client_email) {
		const studioName = agency?.studio_name || 'Your studio';
		const whiteLabel = agency?.hide_mise_branding === true && agency?.plan === 'whitelabel';
		const amount = (invoice.amount_cents / 100).toFixed(2);
		try {
			await sendEmail(
				project.client_email,
				`${studioName} — invoice voided for ${project.project_name}`,
				`Hello,\n\n${studioName} has voided your $${amount} invoice for ${project.project_name}` +
					(invoice.milestone_id ? ' (milestone invoice)' : '') +
					`. It can no longer be paid — please disregard the earlier email.\n\n` +
					`If a corrected invoice is needed, ${studioName} will send a new one.\n\n` +
					`Thank you,\n${studioName}` +
					(whiteLabel ? '' : '\nPowered by Mise'),
				whiteLabel ? studioName : 'Mise Portal',
				agency?.email ?? null,
				// Without the agency id this client-facing email skipped Gmail
				// routing entirely and always went out from the system mailbox.
				agency?.id ?? project.agency_id ?? null
			);
		} catch (err) {
			console.error('invoice void email failed:', errorText(err));
		}
	}

	// QuickBooks mirror (behind quickbooks_sync). Voids the document we pushed
	// at issue time; non-throwing for the same reason as issueInvoice.
	// clientName: buyer's QBO DisplayName; null falls back to client email.
	if (project?.agency_id) {
		syncInvoiceToQbo({
			agencyId: project.agency_id,
			invoice,
			project,
			event: 'voided',
			clientName: null
		});
	}

	return { ...invoice, status: 'void' };
}

/**
 * Create a fresh Checkout Session for a sent/overdue invoice and record the
 * session id. Destination charge: the session is created on the PLATFORM
 * account and the studio's connected account receives the funds via
 * transfer_data.destination; the platform take rides along as
 * application_fee_amount.
 *
 * @param {{ admin: any, invoice: any, project: any, origin: string, payerEmail?: string | null, _idemRetried?: boolean }} args
 * @returns {Promise<string | null>} the Checkout URL (null when Stripe gives none)
 */
export async function createCheckoutSession({ admin, invoice, project, origin, payerEmail = null, _idemRetried = false }) {
	if (!['sent', 'overdue'].includes(invoice.status)) {
		throw new Error(`Invoice is ${invoice.status}; only sent or overdue invoices can be paid.`);
	}
	if (!invoice.stripe_connected_account_id) {
		throw new Error('Invoice has no connected account.');
	}

	const stripe = platformStripe();

	// Idempotency: a payment may already be in flight (the client clicked Pay,
	// went to Stripe, and came back before the webhook landed). Re-present the
	// still-open session instead of minting a second one — a second session is
	// a second real charge for the same invoice. A session that already
	// completed means the webhook just hasn't flipped the invoice yet: report
	// processing instead of minting another payable session. An expired stored
	// session falls through to a fresh one below.
	if (invoice.stripe_checkout_session_id) {
		let existing = null;
		try {
			existing = await stripe.checkout.sessions.retrieve(invoice.stripe_checkout_session_id);
		} catch (err) {
			// Fail closed: only a confirmed-gone session is safe to replace.
			// Any other lookup failure is transient — minting a fresh session
			// without knowing the old one's state risks a second real charge
			// for the same invoice. The client retries and we re-check.
			const gone =
				err != null &&
				(/** @type {any} */ (err).code === 'resource_missing' ||
					/no such/i.test(/** @type {any} */ (err).message ?? ''));
			if (!gone) {
				console.error('in-flight checkout session lookup failed; refusing to mint fresh:', errorText(err));
				throw new Error('Could not verify the existing checkout session — please try again.');
			}
			console.error('in-flight checkout session gone; minting fresh:', errorText(err));
		}
		if (existing) {
			if (existing.status === 'open' && existing.url) {
				return existing.url;
			}
			if (existing.status === 'complete') {
				throw new Error(
					'A payment for this invoice is already processing — your files will unlock automatically once it is confirmed.'
				);
			}
		}
	}

	const fee = applicationFeeFor(invoice.amount_cents, invoice.take_rate_bps);

	// Milestone context rides along for webhook cross-checks and debugging;
	// the RPC re-reads the authoritative milestone_id from the invoice row.
	/** @type {{ invoice_id: any, project_id: any, milestone_id?: string }} */
	const md = { invoice_id: invoice.id, project_id: project.id };
	if (invoice.milestone_id) md.milestone_id = invoice.milestone_id;

	// Destination charge: the session is created on the PLATFORM account and
	// the studio's connected account receives the funds via transfer_data.
	// Direct charges (stripeAccount) are blocked by Stripe for new platforms.
	//
	// Stripe idempotency key: stable for identical retries (double-click,
	// retry after a lost response) so they get the SAME session back instead
	// of two live sessions (a double charge). It incorporates a fingerprint
	// of the session params — if the params change (code fix, different
	// invoice state), the key changes too, so a key poisoned by a failed
	// attempt with old params can never block the corrected retry.
	// It rotates once a session id is recorded, so a legitimately fresh
	// session after expiry/completion gets its own key.
	const sessionParams = {
				mode: 'payment',
				ui_mode: 'hosted_page',
				billing_address_collection: 'auto',
				phone_number_collection: { enabled: false },
				automatic_tax: { enabled: false },
				allow_promotion_codes: false,
				submit_type: 'auto',
				integration_identifier: 'hosted_web_0001',
				origin_context: 'web',
				line_items: [
					{
						price_data: {
							currency: invoice.currency || 'usd',
							product_data: { name: `Invoice — ${project.project_name}` },
							unit_amount: invoice.amount_cents
						},
						quantity: 1
					}
				],
				payment_intent_data: {
					application_fee_amount: fee,
					transfer_data: { destination: invoice.stripe_connected_account_id },
					metadata: { ...md }
				},
				metadata: { ...md },
				// P2 (CodeRabbit, PR #9 r2): this must be stable across retries —
				// Stripe rejects a key reuse with different full params. The
				// payer still gets our system's receipt via paid_by_email.
				customer_email: project.client_email || undefined,
				// Premium checkout customization: invoice-specific messaging on
				// the Stripe-hosted page. Brand logo/colors come from the Stripe
				// Dashboard (Settings → Branding); this is the per-invoice copy.
				// Stripe requires consent_collection.terms_of_service='required'
// whenever custom_text.terms_of_service_acceptance is set — without
// it every checkout session creation is rejected (found 2026-10-10
// via the client's "Pay now" dead-end).
				consent_collection: { terms_of_service: 'required' },
				custom_text: {
					submit: {
						message: `Payment for ${project.project_name} — your files unlock immediately after payment is confirmed.`
					},
					terms_of_service_acceptance: {
						message: `By paying this invoice you agree to the studio's terms of service.`
					}
				},
				// The invoice id rides along so the post-return poll can verify THIS
				// invoice specifically, not just "any recent payment on the project".
				// P2-remaining (CodeRabbit, PR #9 r3): use the canonical portal
				// origin, not the request origin — Stripe rejects a key reuse
				// with different return URLs (apex vs www).
				success_url: `${portalBaseUrl()}/project/${project.id}?invoice=paid&invoice_id=${invoice.id}`,
				cancel_url: `${portalBaseUrl()}/project/${project.id}?invoice=cancelled`
			};
	// P1 (CodeRabbit, PR #9 r2): success_url/cancel_url embed the request
	// origin (miseportal.com vs www.miseportal.com) — concurrent payers on
	// different hosts must NOT fork the key. Fingerprint the charge-defining
	// params only: amount, currency, destination, fee, mode, metadata.
	// customer_email, success_url, cancel_url are routing/presentation.
	// P2 (CodeRabbit, PR #9 r2): Stripe compares the FULL params on a key
	// retry, including customer_email. A payer-specific email here means a
	// second payer's retry (after a failed DB save) hits a param-mismatch
	// error instead of reusing the session. customer_email is therefore the
	// stable project.client_email, not the payer — the payer still gets our
	// system's receipt via paid_by_email.
	const { customer_email: _receiptRouting, success_url: _okUrl, cancel_url: _cancelUrl, ...chargeParams } = sessionParams;
	const paramsFingerprint = createHash('sha256')
		.update(JSON.stringify(chargeParams), 'utf8')
		.digest('hex')
		.slice(0, 12);
	const idempotencyKey = `mise-checkout-${invoice.id}-${invoice.stripe_checkout_session_id ?? 'none'}-${paramsFingerprint}`;
	let session;
	try {
		session = await stripe.checkout.sessions.create(sessionParams, { idempotencyKey });
	} catch (err) {
		// idempotency_key_in_use: another request is concurrently using this
		// key (same params, in flight). Re-read once — the other request may
		// have stored a session we can re-present — and let the normal guards
		// decide. Never mint another session blindly.
		if ((/** @type {any} */ (err))?.code === 'idempotency_key_in_use' && !_idemRetried) {
			const fresh = await getProjectInvoice(admin, invoice.id, project.id);
			if (!fresh) throw new Error('Invoice not found on this project.');
			return createCheckoutSession({ admin, invoice: fresh, project, origin, payerEmail, _idemRetried: true });
		}
		// Sanitize: Stripe's raw API errors (param names, validation details)
		// must never reach the client. Log fully server-side; the client
		// gets a generic message. Business-logic errors thrown above keep
		// their specific (safe, hand-written) messages.
		console.error('Stripe checkout session create failed:', errorText(err));
		throw new Error("Could not start checkout — please try again, or contact your studio if it keeps failing.");
	}

	// Guarded save: only an invoice that is STILL payable may gain a session
	// id. A concurrent void or payment that landed first makes this match
	// zero rows — the fresh session is then orphaned and must be expired so
	// it can never become a charge.
	const { data: updated, error } = await admin
		.from('invoices')
		.update({ stripe_checkout_session_id: session.id })
		.eq('id', invoice.id)
		.in('status', ['sent', 'overdue'])
		.select('id');
	if (error) {
		// Transient DB failure: the session is live in Stripe but untracked.
		// Do NOT expire it — a retry with the same idempotency key recovers
		// this exact session from Stripe and can persist it. Fail loudly
		// instead of handing the client an untracked URL.
		console.error('Could not record the checkout session:', errorText(error));
		throw new Error('Could not record the checkout session.');
	}
	if (!updated || updated.length === 0) {
		// The invoice stopped being payable between session creation and the
		// save. Expire the orphan (best-effort) and report the authoritative
		// status — never a generic error, never a usable URL.
		try {
			await stripe.checkout.sessions.expire(session.id);
		} catch (expireErr) {
			console.error('checkout session cleanup expire failed:', (/** @type {any} */ (expireErr))?.message ?? expireErr);
		}
		const fresh = await getProjectInvoice(admin, invoice.id, project.id).catch(() => null);
		const status = fresh?.status ?? invoice.status;
		throw new Error(
			status === 'paid'
				? 'This invoice has already been paid.'
				: status === 'void'
					? 'This invoice was voided and can no longer be paid.'
					: `This invoice is ${status} and can no longer be paid.`
		);
	}

	// Record who initiated this checkout so the money emails can reach the
	// actual payer (magic-invite members can pay; client_email may be a
	// different person or empty). Best-effort and tolerant of a pre-023
	// schema: a missing paid_by_email column must never break checkout —
	// the webhook simply falls back to client_email-only behavior.
	// P2 race (CodeRabbit, PR #9 r4): two concurrent payers share one
	// session — first claim wins for paid_by_email, so a later clicker
	// can't overwrite the initiator's identity before payment completes.
	if (payerEmail) {
		try {
			const { error: payerError } = await admin
				.from('invoices')
				.update({ paid_by_email: payerEmail })
				.eq('id', invoice.id)
				.is('paid_by_email', null);
			if (payerError) console.error('paid_by_email persist failed (non-fatal):', (/** @type {any} */ (payerError)).message);
		} catch (err) {
			console.error('paid_by_email persist failed (non-fatal):', (/** @type {any} */ (err))?.message ?? err);
		}
	}

	return session.url;
}

/**
 * Pure classifier: what the client should see for an invoice that has a
 * Stripe Checkout session id stored.
 *
 * - 'open'     -> 'pending'    (the client started checkout but hasn't paid;
 *                              show "Payment pending" + a Resume button)
 * - 'complete' -> 'processing' (paid at Stripe, webhook hasn't flipped the
 *                              invoice yet; show "Confirming payment")
 * - anything else (expired, etc.) -> null (behave as if no session exists;
 *                              the next Pay click mints a fresh session)
 *
 * @param {string | null | undefined} sessionStatus the Stripe session status
 * @returns {'pending' | 'processing' | null}
 */
export function classifyCheckoutSessionStatus(sessionStatus) {
	if (sessionStatus === 'open') return 'pending';
	if (sessionStatus === 'complete') return 'processing';
	return null;
}

/**
 * Annotate payable invoice rows with their live checkout state so the portal
 * can show "Payment pending" instead of a bare "Pay now" after the client
 * clicks through to Stripe and comes back.
 *
 * Fail-closed: any Stripe or config error leaves the row unannotated and the
 * UI falls back to today's behavior. Only invoices that are still payable
 * (sent/overdue) with a stored session id are checked.
 *
 * @param {Array<any>} invoices mutable invoice rows; each may gain `payment_state`
 */
export async function annotateInvoicePaymentStates(invoices) {
	const payable = (invoices || []).filter(
		(inv) => ['sent', 'overdue'].includes(inv?.status) && inv?.stripe_checkout_session_id
	);
	if (payable.length === 0) return;
	let stripe;
	try {
		stripe = platformStripe();
	} catch {
		return;
	}
	await Promise.all(
		payable.map(async (inv) => {
			try {
				const session = await stripe.checkout.sessions.retrieve(inv.stripe_checkout_session_id);
				const state = classifyCheckoutSessionStatus(session?.status);
				if (state) inv.payment_state = state;
			} catch (err) {
				console.error('checkout session state lookup failed (non-fatal):', (/** @type {any} */ (err))?.message ?? err);
			}
		})
	);
}

/**
 * Load an invoice by id, scoped to a project (tenant guard).
 * @param {any} admin
 * @param {string} invoiceId
 * @param {string} projectId
 */
export async function getProjectInvoice(admin, invoiceId, projectId) {
	const { data, error } = await admin
		.from('invoices')
		.select('*')
		.eq('id', invoiceId)
		.eq('project_id', projectId)
		.maybeSingle();
	if (error) { console.error('invoice lookup failed:', errorText(error)); throw new Error('invoice lookup failed.'); }
	return data;
}
