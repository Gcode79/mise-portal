// POST /api/webhooks/stripe-connect
// Connect webhook: verified client payments flip invoices to paid and release
// the project's locked vault files automatically.
//
// This is a SEPARATE endpoint (and secret) from the platform billing webhook
// at /api/webhooks/stripe. Each webhook endpoint mints its own
// STRIPE_WEBHOOK_SECRET — never reused across endpoints.
//
// Security properties:
//   - Signature verified with constructEventAsync (Workers-safe async path).
//   - The payment is applied by the public.apply_invoice_payment RPC, which
//     does event-claim + mark-paid + vault release + activity trail in ONE
//     transaction. If anything fails, the claim rolls back with it, so a
//     Stripe retry re-attempts the whole payment instead of being swallowed.
//     A duplicate delivery finds its claimed id and is a no-op.
//   - Events arrive on the PLATFORM account (the webhook endpoint sources
//     "Your account", never "Connected accounts") because checkout uses
//     destination charges: the session and payment intent live on the
//     platform, and funds move via transfer_data.destination. event.account
//     is therefore null; the RPC's connected-account cross-check is NULL-
//     safe and skips in that case. Signature verification plus the amount /
//     metadata checks below are what bind an event to its invoice.
//   - session.amount_total must equal the invoice amount — a metadata-only
//     forgery cannot underpay into a release. The RPC re-checks both against
//     the locked row as defense in depth.
//   - Permanently invalid events (missing metadata, unknown invoice, account
//     or amount mismatch) are logged and answered 200 WITHOUT claiming, so
//     Stripe stops retrying something that can never succeed.
//   - The client email is sent AFTER the RPC commits (never inside the
//     transaction) and is best-effort: a failed send never rolls back money.
import { json } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getProjectInvoice, countReleasableFiles } from '$lib/invoices.js';
import { classifyCheckoutEvent, classifyAsyncPaymentEvent, classifyPaymentIntentEvent } from '$lib/connectWebhook.js';
import { claimStripeEvent } from '$lib/stripeWebhook.js';
import { eventPayerEmail, payerEmailFromStripeObject } from '$lib/moneyRecipients.js';
import { notifyClient, sendPaymentReceipt, notifyOwnerPayment, notifyOwnerPaymentFailed, notifyClientPaymentFailed, notifyOwnerDuplicatePayment, notifyOwnerVoidPayment, notifyClientVoidPayment, notifyClientDuplicatePayment, notifyOwnerInvoiceRefunded, notifyClientInvoiceRefunded, notifyOwnerPartialRefund, notifyOwnerDisputeCreated, notifyClientDisputeCreated, notifyOwnerDisputeWon, notifyOwnerDisputeLost, notifyOwnerRefundUnprocessed, notifyOwnerRefundAttention, notifyOwnerDisputeAttention, notifyOwnerIgnoredPayment } from '$lib/vaultRelease.js';

/** Deliberately ignored event: log loudly, answer 200, claim nothing.
 * @param {string} reason
 * @param {unknown} [detail]
 */
function ignore(reason, detail) {
	console.error(`connect webhook: ignoring event — ${reason}`, detail ?? '');
}

export const POST = async ({ request }) => {
	const { env } = serverEnv();

	const sig = request.headers.get('stripe-signature');
	if (!sig) {
		console.error('Connect webhook: missing stripe-signature header');
		return json({ error: 'Missing signature' }, { status: 400 });
	}
	if (!env.STRIPE_SECRET_KEY) {
		console.error('Connect webhook: missing STRIPE_SECRET_KEY');
		return json({ error: 'Billing is not configured yet.' }, { status: 500 });
	}
	if (!env.STRIPE_CONNECT_WEBHOOK_SECRET) {
		console.error('Connect webhook: missing STRIPE_CONNECT_WEBHOOK_SECRET');
		return json({ error: 'Connect webhook is not configured yet.' }, { status: 500 });
	}

	const stripe = new Stripe(env.STRIPE_SECRET_KEY);
	let event;
	try {
		const body = await request.text();
		event = await stripe.webhooks.constructEventAsync(body, sig, env.STRIPE_CONNECT_WEBHOOK_SECRET);
	} catch (err) {
		if (err instanceof Stripe.errors.StripeSignatureVerificationError) {
			console.error('Connect webhook signature verification failed:', err.message);
			return json({ error: 'Invalid signature' }, { status: 400 });
		}
		console.error('Connect webhook verification error:', err);
		return json({ error: 'Webhook verification error' }, { status: 500 });
	}

	let admin;
	try {
		admin = getAdminClient();
	} catch (e) {
		console.error('Connect webhook: Supabase admin not configured:', e instanceof Error ? e.message : e);
		return json({ error: 'Server misconfigured' }, { status: 500 });
	}

	try {
		// Money moved against a VOIDED invoice: no release, no receipt — a
		// paper trail and a human review, never just a log line. Shared by
		// the session and payment-intent paths.
		/**
		 * @param {string} projectId
		 * @param {any} invoice
		 * @param {string | null} [payerEmail]
		 */
		const alertVoidPayment = async (projectId, invoice, payerEmail = null) => {
			try {
				const { data: voidProject } = await admin
					.from('projects')
					.select('*')
					.eq('id', projectId)
					.maybeSingle();
				if (voidProject) {
					await admin.from('project_activities').insert({
						project_id: projectId,
						action_type: 'void_payment_received',
						description: `Payment of $${(invoice.amount_cents / 100).toFixed(2)} completed against a VOIDED invoice — no files released. Review for a refund.`
					});
					await notifyOwnerVoidPayment({ project: voidProject, invoice });
					await notifyClientVoidPayment({ project: voidProject, invoice, payerEmail: invoice.paid_by_email ?? payerEmail ?? null });
				}
			} catch (alertErr) {
				console.error('connect webhook: void-payment alert failed:', alertErr);
			}
		};

		// Money was captured in Stripe but the event is being ignored
		// (W4): never just a log line. A namespaced send-once claim —
		// `ignored-money:<event id>`, the `dunning-email:` pattern —
		// makes the first delivery write the paper trail and alert the
		// owner, and redeliveries repeat neither. The RAW event ID is
		// never claimed, so the event stays processable if the
		// underlying condition is fixed later.
		/**
		 * @param {string} projectId
		 * @param {any} invoice
		 * @param {string} reason
		 * @param {number | null | undefined} amountCents
		 */
		const alertIgnoredMoney = async (projectId, invoice, reason, amountCents) => {
			try {
				const { error: claimError } = await admin
					.from('processed_stripe_events')
					.insert({ event_id: `ignored-money:${event.id}`, type: event.type });
				if (claimError) {
					if (claimError.code !== '23505') {
						console.error('connect webhook: ignored-money claim failed:', claimError);
					}
					return; // Already alerted on an earlier delivery.
				}
				const { data: project } = await admin
					.from('projects')
					.select('*')
					.eq('id', projectId)
					.maybeSingle();
				if (!project) return;
				await admin.from('project_activities').insert({
					project_id: projectId,
					action_type: 'ignored_payment',
					description:
						`Payment of $${(((amountCents ?? invoice.amount_cents) ?? 0) / 100).toFixed(2)} was captured in Stripe but NOT applied to this invoice (${reason}). ` +
						`The invoice is unchanged and no files were released. Review in Stripe.`
				});
				await notifyOwnerIgnoredPayment({ project, invoice, reason, amountCents: amountCents ?? invoice.amount_cents });
			} catch (alertErr) {
				console.error('connect webhook: ignored-money alert failed:', alertErr);
			}
		};

		// Shared payment application: project fetch, atomic RPC
		// (claim + mark-paid + release + activity in one transaction),
		// then the post-commit email suite. Used by
		// checkout.session.completed, checkout.session.async_payment_succeeded,
		// and the defensive payment_intent.succeeded path.
		/**
		 * @param {{ invoiceId: string | null, projectId: string | null, invoice: any, amountCents: number | null, piId: string | null | undefined, feeCents: number | null, payerEmail?: string | null | undefined }} args
		 */
		const applyInvoicePayment = async ({ invoiceId, projectId, invoice, amountCents, piId, feeCents, payerEmail = null }) => {
			const { data: project } = await admin
				.from('projects')
				.select('*')
				.eq('id', projectId)
				.maybeSingle();
			if (!project) {
				ignore('project not found', { event: event.id, projectId });
				return;
			}

			// Fee-race reconciliation lives INSIDE the RPC (migration
			// 066): when the locked invoice row shows the exact fee-race
			// shape, apply_invoice_payment waives the fee in the same
			// transaction as the payment. (The pre-066 handler attempted
			// the waiver here as a separate non-atomic update, and the
			// classifiers dropped the payment before it could run — W1.)

			// Atomic: claim + mark-paid + release + activity in one transaction.
			// A throw here returns 5xx and Stripe retries; the claim rolls
			// back with the transaction, so the retry re-runs everything.
			const { data, error } = await admin.rpc('apply_invoice_payment', {
				p_event_id: event.id,
				p_event_type: event.type,
				p_invoice_id: invoiceId,
				p_project_id: projectId,
				p_connected_account_id: event.account ?? null,
				p_amount_cents: amountCents,
				p_payment_intent_id: piId ?? null,
				p_application_fee_cents: feeCents
			});
			if (error) throw new Error(`apply_invoice_payment RPC failed: ${error.message}`);

			const row = data?.[0];
			if (!row?.claimed) {
				console.log(`connect webhook: duplicate event ${event.id} — already handled`);
				return;
			}
			if (row.already_paid) {
				// The claim won but the invoice was already paid — a
				// concurrent payment finished first. Same discriminator
				// as the noop path: only a DIFFERENT payment intent is a
				// real double charge worth flagging. The event's own PI is
				// compared, not the session's — this path also serves
				// payment_intent.succeeded events, which have no session.
				// Re-read AFTER the RPC: `invoice` is a pre-webhook
				// snapshot, and the winning webhook stored its payment
				// intent after our snapshot was taken. Reading the stale
				// snapshot here would misclassify a real double charge
				// as "race resolved" and tell nobody.
				const freshRace = await getProjectInvoice(admin, /** @type {string} */ (invoiceId), /** @type {string} */ (projectId));
				const seenPi = freshRace?.stripe_payment_intent_id ?? null;
				if (seenPi && piId && piId !== seenPi) {
					try {
						await admin.from('project_activities').insert({
							project_id: projectId,
							action_type: 'duplicate_payment',
							description: `Duplicate payment detected on invoice ${invoiceId} (payment_intent ${piId}) — already marked paid. Review for a refund.`
						});
						await notifyOwnerDuplicatePayment({ project, invoice });
						await notifyClientDuplicatePayment({ project, invoice, payerEmail: invoice.paid_by_email ?? payerEmail ?? null });
					} catch (flagErr) {
						console.error('connect webhook: duplicate-payment flag failed:', flagErr);
					}
				} else {
					console.log(`connect webhook: invoice ${invoiceId} was already paid (race resolved)`);
				}
				return;
			}

			// Post-commit, best-effort: the client ALWAYS gets a payment
			// receipt (even when no files were released — a paying
			// customer must have a paper trail), plus the files-ready
			// email when files moved. The studio owner is told too —
			// money must never arrive silently.
			let milestoneTitle = null;
			if (invoice?.milestone_id) {
				try {
					const { data: ms } = await admin
						.from('project_milestones')
						.select('title')
						.eq('id', invoice.milestone_id)
						.maybeSingle();
					milestoneTitle = ms?.title ?? null;
				} catch {
					// receipt still goes out without the milestone name
				}
			}
			try {
				await sendPaymentReceipt({
					project,
					invoice: { ...invoice, paid_at: new Date().toISOString() },
					milestoneTitle,
					releasedCount: row.released_count ?? 0,
					payerEmail: invoice.paid_by_email ?? payerEmail ?? null
				});
			} catch (err) {
				console.error('connect webhook: receipt email failed:', err);
			}
			if (row.released_count > 0 && row.file_names?.length > 0) {
				try {
					await notifyClient(project, row.file_names, invoice.paid_by_email ?? payerEmail ?? null);
				} catch (err) {
					console.error('connect webhook: release email failed:', err);
				}
			}
			try {
				await notifyOwnerPayment({
					project,
					invoice,
					releasedCount: row.released_count ?? 0,
					feeCents
				});
			} catch (err) {
				console.error('connect webhook: owner payment email failed:', err);
			}
			console.log(
				`connect webhook: invoice ${invoiceId} paid, released ${row.released_count} file(s)`
			);
		};

		// Refund/dispute RPCs are called defensively: if migration 021 has
		// not been applied yet the function doesn't exist (42883 /
		// PGRST202) and the webhook degrades to a paper-trail + email path
		// instead of crashing. The invoice stays paid until 021 is applied —
		// the owner email says exactly that so the studio reconciles it.
		/** @param {any} err @returns {boolean} */
		const isMissingRpc = (err) =>
			err?.code === '42883' ||
			err?.code === 'PGRST202' ||
			/does not exist|could not find the function/i.test(err?.message ?? '');

		switch (event.type) {
			case 'checkout.session.async_payment_succeeded':
			case 'checkout.session.completed': {
				const session = event.data.object;
				const invoiceId = session.metadata?.invoice_id ?? null;
				const projectId = session.metadata?.project_id ?? null;
				const invoice =
					invoiceId && projectId ? await getProjectInvoice(admin, invoiceId, projectId) : null;

				// Async methods settle after the session completes: the
				// succeeded event is the settlement signal and applies like
				// a paid completion. A completed session with payment_status
				// != 'paid' is ignored — its async event applies it later.
				const decision =
					event.type === 'checkout.session.async_payment_succeeded'
						? classifyAsyncPaymentEvent({
								session,
								eventAccount: event.account ?? null,
								invoice,
								succeeded: true
							})
						: classifyCheckoutEvent({
								session,
								eventAccount: event.account ?? null,
								invoice
							});
				if (decision.action === 'ignore') {
					if (invoice?.status === 'void') {
						await alertVoidPayment(/** @type {string} */ (projectId), invoice, eventPayerEmail(event));
					} else if (
						invoice &&
						(session.payment_status === 'paid' ||
							event.type === 'checkout.session.async_payment_succeeded')
					) {
						// Captured money, not applied (W4): record + alert, once.
						await alertIgnoredMoney(
							/** @type {string} */ (projectId),
							invoice,
							decision.reason,
							session.amount_total
						);
					} else {
						ignore(decision.reason, event.id);
					}
					break;
				}
				if (decision.action === 'noop') {
					// Invoice already paid. A re-delivered event for the SAME
					// payment intent (Stripe retry) is a silent no-op; a
					// DIFFERENT payment intent completing against a paid
					// invoice means the client was charged twice — flag the
					// studio so they can review and refund.
					// Re-read AFTER classification: `invoice` is a pre-webhook
					// snapshot, and a concurrent payment may have stored its
					// payment intent after our snapshot was taken.
					const freshNoop = await getProjectInvoice(admin, /** @type {string} */ (invoiceId), /** @type {string} */ (projectId));
					const seenPi = freshNoop?.stripe_payment_intent_id ?? null;
					const evtPi =
						typeof session.payment_intent === 'string'
							? session.payment_intent
							: (session.payment_intent?.id ?? null);
					if (seenPi && evtPi && evtPi !== seenPi) {
						try {
							const { data: dupProject } = await admin
								.from('projects')
								.select('*')
								.eq('id', projectId)
								.maybeSingle();
							if (dupProject) {
								await admin.from('project_activities').insert({
									project_id: projectId,
									action_type: 'duplicate_payment',
									description: `Duplicate payment detected on invoice ${invoiceId} (payment_intent ${evtPi}) — already marked paid. Review for a refund.`
								});
								await notifyOwnerDuplicatePayment({ project: dupProject, invoice });
								await notifyClientDuplicatePayment({ project: dupProject, invoice, payerEmail: invoice.paid_by_email ?? eventPayerEmail(event) ?? null });
							}
						} catch (flagErr) {
							console.error('connect webhook: duplicate-payment flag failed:', flagErr);
						}
					}
					break; // Already paid — nothing to do.
				}

				// Read the actual fee captured rather than trusting our math.
				// The payment intent lives on the PLATFORM account (destination
				// charge), so no stripeAccount header — that was the direct-charge
				// pattern Stripe blocks for new platforms.
				let applicationFeeCents = null;
				const piId =
					typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
				if (piId) {
					try {
						const pi = await stripe.paymentIntents.retrieve(piId);
						if (typeof pi.application_fee_amount === 'number') {
							applicationFeeCents = pi.application_fee_amount;
						}
					} catch (err) {
						console.error('connect webhook: payment intent lookup failed:', err);
					}
				}

				await applyInvoicePayment({
					invoiceId,
					projectId,
					invoice,
					amountCents: session.amount_total,
					piId,
					feeCents: applicationFeeCents,
					payerEmail: /** @type {string | null} */ (eventPayerEmail(event) ?? null)
				});
				break;
			}

			case 'checkout.session.async_payment_failed': {
				// The async payment failed after the session completed: money
				// never moved, so nothing applies. Record it once so the
				// studio sees the abandoned checkout in the trail, and tell
				// BOTH the studio owner and the client — the client attempted
				// payment and needs a retry path, otherwise the open invoice
				// rots silently. The claim is at-most-once here (cosmetic
				// record, no RPC involved), so a redelivered event cannot
				// re-notify.
				const session = event.data.object;
				const invoiceId = session.metadata?.invoice_id ?? null;
				const projectId = session.metadata?.project_id ?? null;
				if (!invoiceId || !projectId) {
					ignore('missing invoice metadata', event.id);
					break;
				}
				if (!(await claimStripeEvent(admin, event))) {
					console.log(`connect webhook: duplicate event ${event.id} — already logged`);
					break;
				}
				const failedInvoice = await getProjectInvoice(admin, invoiceId, projectId);
				if (failedInvoice && failedInvoice.status !== 'paid') {
					try {
						await admin.from('project_activities').insert({
							project_id: projectId,
							action_type: 'payment_abandoned',
							description: `Async payment failed for the $${(failedInvoice.amount_cents / 100).toFixed(2)} invoice — the client was not charged.`
						});
					} catch (err) {
						console.error('connect webhook: abandonment activity failed:', err);
					}
					try {
						const { data: failedProject } = await admin
							.from('projects')
							.select('id, project_name, client_email, agency_id')
							.eq('id', projectId)
							.maybeSingle();
						if (failedProject) {
							// Milestone-scoped like the release predicate: the
							// unlock promise is conditional on files pending
							// release for THIS invoice.
							const releasableCount = await countReleasableFiles(
								admin,
								projectId,
								failedInvoice.milestone_id ?? null
							);
							await notifyOwnerPaymentFailed({
								project: failedProject,
								invoice: failedInvoice,
								reason: 'async payment failed'
							});
							await notifyClientPaymentFailed({
								project: failedProject,
								invoice: failedInvoice,
								releasableCount,
								payerEmail: failedInvoice.paid_by_email ?? eventPayerEmail(event) ?? null
							});
						}
					} catch (err) {
						console.error('connect webhook: async-failure notify failed:', err);
					}
				}
				break;
			}

			case 'checkout.session.expired': {
				// The client walked away without paying. One activity row so
				// the studio can see the abandoned checkout; the invoice
				// stays open and payable. Claim-first: cosmetic record.
				const session = event.data.object;
				const invoiceId = session.metadata?.invoice_id ?? null;
				const projectId = session.metadata?.project_id ?? null;
				if (!invoiceId || !projectId) {
					ignore('missing invoice metadata', event.id);
					break;
				}
				if (!(await claimStripeEvent(admin, event))) {
					console.log(`connect webhook: duplicate event ${event.id} — already logged`);
					break;
				}
				const expiredInvoice = await getProjectInvoice(admin, invoiceId, projectId);
				if (expiredInvoice && expiredInvoice.status !== 'paid') {
					try {
						await admin.from('project_activities').insert({
							project_id: projectId,
							action_type: 'payment_abandoned',
							description: `Checkout expired unpaid for the $${(expiredInvoice.amount_cents / 100).toFixed(2)} invoice — the client left without paying.`
						});
					} catch (err) {
						console.error('connect webhook: abandonment activity failed:', err);
					}
				}
				break;
			}

			case 'payment_intent.succeeded': {
				// Defensive apply path: if checkout.session.completed was
				// never delivered (event subscriptions are Joshua's Dashboard
				// surface), the succeeded Payment Intent still carries the
				// invoice metadata and applies the payment atomically. The
				// RPC's event claim makes this safe alongside the session
				// handler — whichever arrives second finds the invoice paid
				// and the same-PI check below swallows it quietly.
				const pi = event.data.object;
				const invoiceId = pi.metadata?.invoice_id ?? null;
				const projectId = pi.metadata?.project_id ?? null;
				if (!invoiceId || !projectId) {
					ignore('missing invoice metadata', event.id);
					break;
				}
				const invoice = await getProjectInvoice(admin, invoiceId, projectId);
				const decision = classifyPaymentIntentEvent({
					paymentIntent: pi,
					eventAccount: event.account ?? null,
					invoice
				});
				if (decision.action === 'ignore') {
					if (invoice?.status === 'void') {
						await alertVoidPayment(projectId, invoice, eventPayerEmail(event));
					} else if (invoice && pi.status === 'succeeded') {
						// Captured money, not applied (W4): record + alert, once.
						await alertIgnoredMoney(projectId, invoice, decision.reason, pi.amount_received);
					} else {
						ignore(decision.reason, event.id);
					}
					break;
				}
				if (decision.action === 'noop') {
					console.log(`connect webhook: payment_intent ${pi.id} noop — ${decision.reason}`);
					break;
				}
				await applyInvoicePayment({
					invoiceId,
					projectId,
					invoice,
					amountCents: pi.amount_received,
					piId: pi.id,
					feeCents: typeof pi.application_fee_amount === 'number' ? pi.application_fee_amount : null,
					payerEmail: eventPayerEmail(event)
				});
				break;
			}

			case 'charge.refunded': {
				// The money loop's missing half: a refunded invoice used to
				// stay 'paid' and released forever. Now a FULL refund flips
				// the invoice to refunded and re-locks precisely the files
				// its payment released (migration 021); a PARTIAL refund
				// records the paper trail but leaves the invoice paid.
				const charge = event.data.object;
				const chargePiId =
					typeof charge.payment_intent === 'string'
						? charge.payment_intent
						: (charge.payment_intent?.id ?? null);
				// Resolve the invoice through the Payment Intent's metadata.
				// Charges don't reliably carry our metadata; the PI does.
				let invoiceId = null;
				let projectId = null;
				let refundLookupFailed = false;
				if (chargePiId) {
					try {
						const pi = await stripe.paymentIntents.retrieve(chargePiId);
						invoiceId = pi.metadata?.invoice_id ?? null;
						projectId = pi.metadata?.project_id ?? null;
					} catch (err) {
						refundLookupFailed = true;
						console.error('connect webhook: refund PI lookup failed:', err);
					}
				}
				if (refundLookupFailed) {
					// Transient failure: 500 so Stripe redelivers. Answering 200
					// here would silently drop a real refund — the invoice would
					// stay paid and its files released forever.
					throw new Error('refund PI lookup failed; retrying via Stripe redelivery');
				}
				if (!invoiceId || !projectId) {
					ignore('refund without invoice metadata', event.id);
					break;
				}
				const invoice = await getProjectInvoice(admin, invoiceId, projectId);
				if (!invoice) {
					ignore('invoice not found', event.id);
					break;
				}
				const amountRefunded = charge.amount_refunded ?? 0;
				const amountTotal = charge.amount ?? 0;
				const isFull = amountTotal > 0 && amountRefunded >= amountTotal;

				try {
					const { data, error } = await admin.rpc('apply_invoice_refund', {
						p_event_id: event.id,
						p_event_type: event.type,
						p_invoice_id: invoiceId,
						p_project_id: invoice.project_id,
						p_amount_refunded_cents: amountRefunded,
						p_amount_total_cents: amountTotal,
						// W2: the RPC binds the refund to the charge that
						// actually paid the invoice (migration 065).
						p_payment_intent_id: chargePiId
					});
					if (error) throw error;
					const row = data?.[0];
					if (!row?.claimed) {
						console.log(`connect webhook: duplicate event ${event.id} — already handled`);
						break;
					}
					const { data: project } = await admin
						.from('projects')
						.select('*')
						.eq('id', invoice.project_id)
						.maybeSingle();
					if (!project) break;
					if (row.notice) {
						// 065 recorded the paper trail and changed nothing:
						// the refund hit a charge that did not pay this
						// invoice, the invoice predates PI recording, or
						// its state cannot transition. The owner hears
						// about every one of these — money moved.
						try {
							await notifyOwnerRefundAttention({
								project,
								invoice,
								refundedCents: amountRefunded,
								notice: row.notice
							});
						} catch (err) {
							console.error('connect webhook: refund-attention email failed:', err);
						}
					} else if (row.transitioned) {
						try {
							await notifyOwnerInvoiceRefunded({
								project,
								invoice,
								relockedCount: row.relocked_count ?? 0
							});
							await notifyClientInvoiceRefunded({ project, invoice, payerEmail: invoice.paid_by_email ?? eventPayerEmail(event) ?? null });
						} catch (err) {
							console.error('connect webhook: refund email failed:', err);
						}
					} else if (!isFull) {
						// Partial refund: the RPC wrote the paper trail; the
						// studio just needs the heads-up.
						try {
							await notifyOwnerPartialRefund({ project, invoice, refundedCents: amountRefunded });
						} catch (err) {
							console.error('connect webhook: partial-refund email failed:', err);
						}
					} else {
						console.log(`connect webhook: refund event for already-refunded invoice ${invoiceId}`);
					}
				} catch (err) {
					if (!isMissingRpc(err)) throw err;
					// Migration 021 not applied yet: paper trail + loud log +
					// an owner email that says the invoice needs manual
					// reconciliation. The invoice stays paid — never pretend
					// otherwise.
					console.error(
						'connect webhook: apply_invoice_refund unavailable (migration 021 pending):',
						/** @type {any} */ (err).message
					);
					try {
						if (await claimStripeEvent(admin, event)) {
							await admin.from('project_activities').insert({
								project_id: invoice.project_id,
								action_type: 'refund_unprocessed',
								description: `Refund of $${(amountRefunded / 100).toFixed(2)} detected on the $${(invoice.amount_cents / 100).toFixed(2)} invoice, but the refund handler is not installed (migration 021 pending) — reconcile manually in Stripe.`
							});
							const { data: project } = await admin
								.from('projects')
								.select('*')
								.eq('id', invoice.project_id)
								.maybeSingle();
							if (project) {
								await notifyOwnerRefundUnprocessed({ project, invoice, refundedCents: amountRefunded });
							}
						}
					} catch (fallbackErr) {
						console.error('connect webhook: refund fallback failed:', fallbackErr);
					}
				}
				break;
			}

			case 'charge.dispute.created':
			case 'charge.dispute.closed': {
				// Dispute lifecycle: created marks the invoice disputed
				// (funds contested, NOT yet pulled — no re-lock, so a
				// frivolous claim can't freeze deliverables); won returns it
				// to paid; lost is terminal like a full refund, with the
				// precise re-lock.
				const dispute = event.data.object;
				const outcome = event.type === 'charge.dispute.created'
					? 'created'
					: dispute.status === 'won'
						? 'won'
						: dispute.status === 'lost'
							? 'lost'
							: null;
				if (!outcome) {
					ignore(`unknown dispute status '${dispute.status}'`, event.id);
					break;
				}
				// Resolve the invoice: dispute.charge -> charge ->
				// payment_intent -> our metadata.
				let invoiceId = null;
				let projectId = null;
				let disputePayerEmail = null;
				let disputeLookupFailed = false;
				let disputePiId = null;
				try {
					const chargeId =
						typeof dispute.charge === 'string' ? dispute.charge : (dispute.charge?.id ?? null);
					if (chargeId) {
						const charge = await stripe.charges.retrieve(chargeId);
						disputePayerEmail = payerEmailFromStripeObject(charge);
						disputePiId =
							typeof charge.payment_intent === 'string'
								? charge.payment_intent
								: (charge.payment_intent?.id ?? null);
						if (disputePiId) {
							const pi = await stripe.paymentIntents.retrieve(disputePiId);
							invoiceId = pi.metadata?.invoice_id ?? null;
							projectId = pi.metadata?.project_id ?? null;
						}
					}
				} catch (err) {
					disputeLookupFailed = true;
					console.error('connect webhook: dispute charge lookup failed:', err);
				}
				if (disputeLookupFailed) {
					// Transient failure: 500 so Stripe redelivers. Answering 200
					// here would silently drop a real dispute.
					throw new Error('dispute charge lookup failed; retrying via Stripe redelivery');
				}
				if (!invoiceId || !projectId) {
					ignore('dispute without invoice metadata', event.id);
					break;
				}
				const invoice = await getProjectInvoice(admin, invoiceId, projectId);
				if (!invoice) {
					ignore('invoice not found', event.id);
					break;
				}

				try {
					const { data, error } = await admin.rpc('apply_invoice_dispute', {
						p_event_id: event.id,
						p_event_type: event.type,
						p_invoice_id: invoiceId,
						p_project_id: invoice.project_id,
						p_dispute_outcome: outcome,
						// W2: the RPC binds the dispute to the charge that
						// actually paid the invoice (migration 065).
						p_payment_intent_id: disputePiId
					});
					if (error) throw error;
					const row = data?.[0];
					if (!row?.claimed) {
						console.log(`connect webhook: duplicate event ${event.id} — already handled`);
						break;
					}
					if (row.notice) {
						// 065 recorded the paper trail and changed nothing
						// (non-paying charge, legacy invoice, or a state
						// that cannot transition). Alert the owner — a
						// dispute means money is contested or pulled.
						const { data: noticeProject } = await admin
							.from('projects')
							.select('*')
							.eq('id', invoice.project_id)
							.maybeSingle();
						if (noticeProject) {
							try {
								await notifyOwnerDisputeAttention({
									project: noticeProject,
									invoice,
									outcome,
									notice: row.notice
								});
							} catch (err) {
								console.error('connect webhook: dispute-attention email failed:', err);
							}
						}
						break;
					}
					if (!row.transitioned) {
						console.log(
							`connect webhook: dispute ${outcome} noop for invoice ${invoiceId} (now ${row.new_status})`
						);
						break;
					}
					const { data: project } = await admin
						.from('projects')
						.select('*')
						.eq('id', invoice.project_id)
						.maybeSingle();
					if (!project) break;
					try {
						if (outcome === 'created') {
							await notifyOwnerDisputeCreated({
								project,
								invoice,
								reason: dispute.reason ?? null,
								dueBy: dispute.evidence_details?.due_by
									? new Date(dispute.evidence_details.due_by * 1000).toLocaleDateString()
									: null
							});
							await notifyClientDisputeCreated({ project, invoice, payerEmail: invoice.paid_by_email ?? disputePayerEmail ?? null });
						} else if (outcome === 'won') {
							await notifyOwnerDisputeWon({ project, invoice });
						} else {
							await notifyOwnerDisputeLost({
								project,
								invoice,
								relockedCount: row.relocked_count ?? 0
							});
							await notifyClientInvoiceRefunded({ project, invoice, payerEmail: invoice.paid_by_email ?? disputePayerEmail ?? null });
						}
					} catch (err) {
						console.error('connect webhook: dispute email failed:', err);
					}
				} catch (err) {
					if (!isMissingRpc(err)) throw err;
					console.error(
						'connect webhook: apply_invoice_dispute unavailable (migration 021 pending):',
						/** @type {any} */ (err).message
					);
					try {
						if (await claimStripeEvent(admin, event)) {
							await admin.from('project_activities').insert({
								project_id: invoice.project_id,
								action_type: 'dispute_unprocessed',
								description: `Payment dispute (${outcome}) on the $${(invoice.amount_cents / 100).toFixed(2)} invoice, but the dispute handler is not installed (migration 021 pending) — reconcile manually in Stripe.`
							});
						}
					} catch (fallbackErr) {
						console.error('connect webhook: dispute fallback failed:', fallbackErr);
					}
				}
				break;
			}

			case 'payment_intent.payment_failed': {
				const pi = event.data.object;
				const invoiceId = pi.metadata?.invoice_id ?? null;
				const projectId = pi.metadata?.project_id ?? null;
				if (!invoiceId || !projectId) {
					ignore('missing invoice metadata', event.id);
					break;
				}
				const { data, error } = await admin.rpc('record_invoice_payment_failed', {
					p_event_id: event.id,
					p_event_type: event.type,
					p_project_id: projectId,
					p_invoice_id: invoiceId
				});
				if (error) throw new Error(`record_invoice_payment_failed RPC failed: ${error.message}`);
				if (!data) {
					console.log(`connect webhook: duplicate event ${event.id} — already logged`);
					break;
				}
				// Newly claimed only: a redelivered event must not re-notify
				// the owner and client. Best-effort: tell the studio owner the
				// payment failed so the open invoice gets a follow-up instead
				// of rotting — and tell the CLIENT too, with a safe retry
				// path. The invoice stays open and payable either way.
				try {
					const failedInvoice = await getProjectInvoice(admin, invoiceId, projectId);
					const { data: failedProject } = await admin
						.from('projects')
						.select('id, project_name, client_email, agency_id')
						.eq('id', projectId)
						.maybeSingle();
					if (failedInvoice && failedProject) {
						// The raw Stripe failure message goes to the owner
						// only. The client gets plain, safe copy — processor
						// messages are not written for clients and can leak
						// internal detail. The unlock promise is conditional:
						// only invoices with locked files pending release
						// may claim the files unlock on payment.
						let releasableCount = null;
						try {
							const { count, error: relErr } = await admin
								.from('project_files')
								.select('id', { count: 'exact', head: true })
								.eq('project_id', projectId)
								.eq('is_vault', true)
								.is('released_at', null)
								.is('deleted_at', null);
							if (!relErr) releasableCount = count ?? 0;
						} catch {
							// unknown — the email falls back to neutral copy
						}
						await notifyOwnerPaymentFailed({
							project: failedProject,
							invoice: failedInvoice,
							reason: pi.last_payment_error?.message ?? null
						});
						await notifyClientPaymentFailed({
							project: failedProject,
							invoice: failedInvoice,
							releasableCount,
							payerEmail: failedInvoice.paid_by_email ?? eventPayerEmail(event) ?? null
						});
					}
				} catch (err) {
					console.error('connect webhook: payment-failed email failed:', err);
				}
				break;
			}

			default:
				console.log(`Connect webhook: unhandled event ${event.type}`);
		}

		return json({ received: true });
	} catch (err) {
		console.error('Connect webhook handler error:', err);
		return json({ error: 'Handler failed' }, { status: 500 });
	}
};
