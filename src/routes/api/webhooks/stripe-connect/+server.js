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
import { getProjectInvoice } from '$lib/invoices.js';
import { classifyCheckoutEvent } from '$lib/connectWebhook.js';
import { notifyClient, sendPaymentReceipt, notifyOwnerPayment, notifyOwnerPaymentFailed, notifyClientPaymentFailed, notifyOwnerDuplicatePayment, notifyOwnerVoidPayment, notifyClientVoidPayment, notifyClientDuplicatePayment } from '$lib/vaultRelease.js';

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
		switch (event.type) {
			case 'checkout.session.completed': {
				const session = event.data.object;
				const invoiceId = session.metadata?.invoice_id ?? null;
				const projectId = session.metadata?.project_id ?? null;
				const invoice =
					invoiceId && projectId ? await getProjectInvoice(admin, invoiceId, projectId) : null;

				const decision = classifyCheckoutEvent({
					session,
					eventAccount: event.account ?? null,
					invoice
				});
				if (decision.action === 'ignore') {
					// A payment that completed against a VOIDED invoice is money
					// that moved with no release and no receipt. It needs a paper
					// trail and a human review — never just a log line.
					if (invoice?.status === 'void') {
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
								await notifyClientVoidPayment({ project: voidProject, invoice });
							}
						} catch (alertErr) {
							console.error('connect webhook: void-payment alert failed:', alertErr);
						}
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
					const freshNoop = await getProjectInvoice(admin, invoiceId, projectId);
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
									description: `Duplicate payment detected on invoice ${invoiceId} — already marked paid. Review for a refund.`
								});
								await notifyOwnerDuplicatePayment({ project: dupProject, invoice });
								await notifyClientDuplicatePayment({ project: dupProject, invoice });
							}
						} catch (flagErr) {
							console.error('connect webhook: duplicate-payment flag failed:', flagErr);
						}
					}
					break; // Already paid — nothing to do.
				}

				const { data: project } = await admin
					.from('projects')
					.select('*')
					.eq('id', projectId)
					.maybeSingle();
				if (!project) {
					ignore('project not found', { event: event.id, projectId });
					break;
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

				// Atomic: claim + mark-paid + release + activity in one transaction.
				// A throw here returns 5xx and Stripe retries; the claim rolls
				// back with the transaction, so the retry re-runs everything.
				const { data, error } = await admin.rpc('apply_invoice_payment', {
					p_event_id: event.id,
					p_event_type: event.type,
					p_invoice_id: invoiceId,
					p_project_id: projectId,
					p_connected_account_id: event.account ?? null,
					p_amount_cents: session.amount_total,
					p_payment_intent_id: piId ?? null,
					p_application_fee_cents: applicationFeeCents
				});
				if (error) throw new Error(`apply_invoice_payment RPC failed: ${error.message}`);

				const row = data?.[0];
				if (!row?.claimed) {
					console.log(`connect webhook: duplicate event ${event.id} — already handled`);
					break;
				}
				if (row.already_paid) {
					// The claim won but the invoice was already paid — a
					// concurrent payment finished first. Same discriminator
					// as the noop path above: only a DIFFERENT payment
					// intent is a real double charge worth flagging.
					// Re-read AFTER the RPC: `invoice` is a pre-webhook
					// snapshot, and the winning webhook stored its payment
					// intent after our snapshot was taken. Reading the stale
					// snapshot here would misclassify a real double charge
					// as "race resolved" and tell nobody.
					const freshRace = await getProjectInvoice(admin, invoiceId, projectId);
					const seenPi = freshRace?.stripe_payment_intent_id ?? null;
					if (seenPi && piId && piId !== seenPi) {
						try {
							await admin.from('project_activities').insert({
								project_id: projectId,
								action_type: 'duplicate_payment',
								description: `Duplicate payment detected on invoice ${invoiceId} — already marked paid. Review for a refund.`
							});
							await notifyOwnerDuplicatePayment({ project, invoice });
							await notifyClientDuplicatePayment({ project, invoice });
						} catch (flagErr) {
							console.error('connect webhook: duplicate-payment flag failed:', flagErr);
						}
					} else {
						console.log(`connect webhook: invoice ${invoiceId} was already paid (race resolved)`);
					}
					break;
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
						releasedCount: row.released_count ?? 0
					});
				} catch (err) {
					console.error('connect webhook: receipt email failed:', err);
				}
				if (row.released_count > 0 && row.file_names?.length > 0) {
					try {
						await notifyClient(project, row.file_names);
					} catch (err) {
						console.error('connect webhook: release email failed:', err);
					}
				}
				try {
					await notifyOwnerPayment({ project, invoice, releasedCount: row.released_count ?? 0 });
				} catch (err) {
					console.error('connect webhook: owner payment email failed:', err);
				}
				console.log(
					`connect webhook: invoice ${invoiceId} paid, released ${row.released_count} file(s)`
				);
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
						// internal detail.
						await notifyOwnerPaymentFailed({
							project: failedProject,
							invoice: failedInvoice,
							reason: pi.last_payment_error?.message ?? null
						});
						await notifyClientPaymentFailed({ project: failedProject, invoice: failedInvoice });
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
