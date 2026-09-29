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
//   - Event id claimed in processed_stripe_events BEFORE any state change:
//     a Stripe retry or a replayed event is a no-op.
//   - The event must come from the connected account the invoice was issued
//     against (event.account match) — a cross-account event cannot mark an
//     invoice paid.
//   - session.amount_total must equal the invoice amount — a metadata-only
//     forgery cannot underpay into a release.
//   - applyInvoicePayment() is itself idempotent (paid is terminal, release
//     only touches still-locked rows).
import { json } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { applyInvoicePayment } from '$lib/invoices.js';

/** Claim an event id. Returns true when this worker owns the event.
 * @param {any} admin @param {{ id: string, type: string }} event */
async function claimEvent(admin, event) {
	const { error } = await admin
		.from('processed_stripe_events')
		.insert({ event_id: event.id, type: event.type });
	// Unique violation = another worker (or a replay) already claimed it.
	if (error) {
		if (error.code === '23505') return false;
		throw new Error(`event claim failed: ${error.message}`);
	}
	return true;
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
				if (!(await claimEvent(admin, event))) break;

				const session = event.data.object;
				const invoiceId = session.metadata?.invoice_id ?? null;
				const projectId = session.metadata?.project_id ?? null;
				if (!invoiceId || !projectId) {
					console.error('connect checkout.session.completed: missing invoice metadata', event.id);
					break;
				}

				const { data: invoice } = await admin
					.from('invoices')
					.select('*')
					.eq('id', invoiceId)
					.eq('project_id', projectId)
					.maybeSingle();
				if (!invoice) {
					console.error('connect webhook: invoice not found', invoiceId, event.id);
					break;
				}

				// The event must come from the account the invoice was issued against.
				if (event.account && invoice.stripe_connected_account_id !== event.account) {
					console.error('connect webhook: account mismatch', {
						event: event.id,
						eventAccount: event.account,
						invoiceAccount: invoice.stripe_connected_account_id
					});
					break;
				}

				// The paid amount must match the invoice. No underpay-into-release.
				if (session.amount_total !== invoice.amount_cents) {
					console.error('connect webhook: amount mismatch', {
						event: event.id,
						paid: session.amount_total,
						invoiced: invoice.amount_cents
					});
					break;
				}

				const { data: project } = await admin
					.from('projects')
					.select('*')
					.eq('id', projectId)
					.maybeSingle();
				if (!project) {
					console.error('connect webhook: project not found', projectId, event.id);
					break;
				}

				// Read the actual fee captured rather than trusting our math.
				let applicationFeeCents = null;
				const piId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
				if (piId) {
					try {
						const pi = await stripe.paymentIntents.retrieve(
							piId,
							{},
							{ stripeAccount: invoice.stripe_connected_account_id }
						);
						if (typeof pi.application_fee_amount === 'number') {
							applicationFeeCents = pi.application_fee_amount;
						}
					} catch (err) {
						console.error('connect webhook: payment intent lookup failed:', err);
					}
				}

				const { alreadyPaid, releasedCount } = await applyInvoicePayment({
					admin,
					invoice,
					project,
					paymentIntentId: piId ?? null,
					applicationFeeCents
				});
				console.log(
					`connect webhook: invoice ${invoiceId} paid (alreadyPaid=${alreadyPaid}, released=${releasedCount})`
				);
				break;
			}

			case 'payment_intent.payment_failed': {
				if (!(await claimEvent(admin, event))) break;
				const pi = event.data.object;
				const invoiceId = pi.metadata?.invoice_id ?? null;
				const projectId = pi.metadata?.project_id ?? null;
				if (invoiceId && projectId) {
					await admin.from('project_activities').insert({
						project_id: projectId,
						action_type: 'invoice_payment_failed',
						description: `A payment attempt failed for invoice ${invoiceId.slice(0, 8)}… — no files were released.`
					});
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
