import { json } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { PLAN_PRICE_ENV } from '$lib/pricing.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { ROLE_ADMIN } from '$lib/roles.js';

const planKeyFromPriceId = (priceId, env) =>
	Object.keys(PLAN_PRICE_ENV).find((k) => env[PLAN_PRICE_ENV[k]] === priceId) ?? null;

export const POST = async ({ request }) => {
	// Resolved per-request: `$env/dynamic/private` compiles to an empty object
	// in this build, which made every secret read look missing at runtime.
	const { env } = serverEnv();

	const sig = request.headers.get('stripe-signature');
	if (!sig) {
		console.error('Stripe webhook: missing stripe-signature header');
		return json({ error: 'Missing signature' }, { status: 400 });
	}

	let admin;
	try {
		admin = getAdminClient();
	} catch (e) {
		console.error('Stripe webhook: Supabase admin not configured:', e.message);
		return json({ error: 'Server misconfigured' }, { status: 500 });
	}

	// Constructed per-request (not at module scope) so a missing or invalid
	// key fails here with a clean 500 instead of crashing the route at import time.
	if (!env.STRIPE_SECRET_KEY) {
		console.error('Stripe webhook: missing STRIPE_SECRET_KEY env var');
		return json({ error: 'Billing is not configured yet.' }, { status: 500 });
	}
	const stripe = new Stripe(env.STRIPE_SECRET_KEY);

	let event;
	try {
		const body = await request.text();
		// constructEvent is synchronous and cannot use the async SubtleCrypto that
		// Cloudflare Workers provides, so it throws on the edge runtime. The async
		// variant is the documented API for Workers.
		event = await stripe.webhooks.constructEventAsync(body, sig, env.STRIPE_WEBHOOK_SECRET);
	} catch (err) {
		// Distinguish a genuine bad signature from an SDK/runtime failure. Reporting
		// both as "Invalid signature" sent debugging after a mismatched whsec_ when
		// the real fault was the sync WebCrypto call below.
		if (err instanceof Stripe.errors.StripeSignatureVerificationError) {
			console.error('Stripe webhook signature verification failed:', err.message);
			return json({ error: 'Invalid signature' }, { status: 400 });
		}
		console.error('Stripe webhook verification error (not a signature problem):', err);
		return json({ error: 'Webhook verification error' }, { status: 500 });
	}

	try {
		switch (event.type) {
			case 'checkout.session.completed': {
				const session = event.data.object;
				const customerId = typeof session.customer === 'string' ? session.customer : session.customer?.id;
				const email = session.metadata?.email || session.customer_details?.email || null;

				// Resolve the plan: explicit metadata wins, else match the price ID.
				let planKey = session.metadata?.plan ?? null;
				if (!planKey && session.subscription) {
					try {
						const subId = typeof session.subscription === 'string' ? session.subscription : session.subscription.id;
						const subscription = await stripe.subscriptions.retrieve(subId);
						planKey = subscription.metadata?.plan ?? planKeyFromPriceId(subscription.items.data[0]?.price?.id, env);
					} catch (err) {
						console.error('plan lookup failed:', err);
					}
				}

				if (email && customerId) {
					const { data: existing } = await admin.from('users').select('role').eq('email', email).maybeSingle();
					if (existing) {
						// Returning user: activate + promote to agency (never demote an admin).
						const updates = { subscription_status: 'active', stripe_customer_id: customerId };
						if (planKey) updates.plan = planKey;
						if (existing.role !== ROLE_ADMIN) updates.role = 'agency';
						const { error: updateError } = await admin.from('users').update(updates).eq('email', email);
						if (updateError) console.error('webhook user update failed:', updateError);
						await admin.from('pending_agency_grants').delete().eq('email', email);
					} else {
						// Brand-new agency: no user row yet (created on first login).
						// Park the grant; applyPendingGrants() applies it on first page load.
						const { error: grantError } = await admin.from('pending_agency_grants').upsert(
							{ email, plan: planKey, stripe_customer_id: customerId },
							{ onConflict: 'email' }
						);
						if (grantError) console.error('grant upsert failed:', grantError);
					}
				} else {
					console.error('checkout.session.completed: missing email or customer', event.id);
				}
				break;
			}

			case 'invoice.payment_failed': {
				const invoice = event.data.object;
				const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
				if (customerId) {
					const { error } = await admin
						.from('users')
						.update({ subscription_status: 'past_due' })
						.eq('stripe_customer_id', customerId);
					if (error) console.error('past_due update failed:', error);
				}
				break;
			}

			case 'customer.subscription.deleted': {
				const subscription = event.data.object;
				const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer?.id;
				if (customerId) {
					const { error } = await admin
						.from('users')
						.update({ subscription_status: 'canceled', plan: 'none' })
						.eq('stripe_customer_id', customerId);
					if (error) console.error('canceled update failed:', error);
				}
				break;
			}

			default:
				console.log(`Unhandled Stripe event: ${event.type}`);
		}

		return json({ received: true });
	} catch (err) {
		console.error('Stripe webhook handler error:', err);
		return json({ error: 'Handler failed' }, { status: 500 });
	}
};
