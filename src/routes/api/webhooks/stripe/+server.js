import { json } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { claimStripeEvent } from '$lib/stripeWebhook.js';
import { planKeyFromPriceId, planAndIntervalFromPriceId, resolveSubscriptionPlan } from '$lib/stripePlans.js';
import { notifyStudioPaymentFailed, notifyStudioPaymentRecovered } from '$lib/email.js';
import { ROLE_ADMIN } from '$lib/roles.js';
import { isFeatureEnabled, FLAG_MISE_PARTNERS } from '$lib/features.js';
import { normalizeRefCode, recordAttributionForFirstPayment, clawbackAttribution } from '$lib/affiliates.js';
import { recordDunningEvent, dunningRowFromInvoiceEvent, dunningRowFromDisputeEvent } from '$lib/dunningLedger.js';

export const POST = async ({ request }) => {
	// Resolved per-request: `$env/dynamic/private` compiles to an empty object
	// in this build, which made every secret read look missing at runtime.
	const { env } = serverEnv();

	const sig = request.headers.get('stripe-signature');
	if (!sig) {
		console.error('Stripe webhook: missing stripe-signature header');
		return json({ error: 'Missing signature' }, { status: 400 });
	}
	if (!env.STRIPE_WEBHOOK_SECRET) {
		console.error('Stripe webhook: STRIPE_WEBHOOK_SECRET not configured');
		return json({ error: 'Server misconfigured' }, { status: 500 });
	}

	let admin;
	try {
		admin = getAdminClient();
	} catch (e) {
		console.error('Stripe webhook: Supabase admin not configured:', /** @type {any} */ (e).message);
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
		let handled = true;
		switch (event.type) {
			case 'checkout.session.completed': {
				const session = event.data.object;
				// Invoice payments are owned by /api/webhooks/stripe-connect.
				// If the session carries invoice metadata, this is not a plan
				// purchase — skip it entirely. Claiming the event ID here
				// would poison the Connect handler's idempotency: its
				// apply_invoice_payment RPC dedups on the same
				// processed_stripe_events table and would see this event as
				// already handled, silently dropping a real payment.
				if (session.metadata?.invoice_id) {
					handled = false;
					break;
				}
				const customerId = typeof session.customer === 'string' ? session.customer : session.customer?.id;
				// Lowercased to match users.email, which the handle_new_user
				// trigger stores from the auth record and signup already
				// normalises. A Payment Link lets a buyer type any casing, and
				// grants.js looks the grant up by exact email match — without
				// this, "Josh@Studio.com" parks a grant no login can ever claim.
				const email = (session.metadata?.email || session.customer_details?.email || '')
					.trim()
					.toLowerCase() || null;

				// Resolve the plan.
				//
				// A Stripe Payment Link (used by the founding-cohort offer) sends
				// NO metadata, so `session.metadata?.plan` is always null there.
				// The price ID is the only signal, resolved against the same
				// STRIPE_PRICE_* env vars the app's own checkout uses — so both
				// entry points converge on one plan key.
				//
				// Order: explicit session metadata (app checkout) -> subscription
				// metadata -> line-item price IDs (Payment Link). Every line item
				// is checked, not just the first, so a bundled link still resolves.
				let planKey = session.metadata?.plan ?? null;
				if (!planKey && session.subscription) {
					try {
						const subId = typeof session.subscription === 'string' ? session.subscription : session.subscription.id;
						const subscription = await stripe.subscriptions.retrieve(subId);
						planKey = subscription.metadata?.plan ?? null;
						if (!planKey) {
							for (const item of subscription.items?.data ?? []) {
								const fromPrice = planKeyFromPriceId(item?.price?.id, env);
								if (fromPrice) {
									planKey = fromPrice;
									break;
								}
							}
						}
					} catch (err) {
						console.error('plan lookup failed:', err);
					}
				}
				if (!planKey) {
					// A live recurring link always yields a subscription, so this is
					// unexpected. Log it loudly: the buyer still gets role='agency'
					// below, but with no plan set.
					console.error('checkout.session.completed: could not resolve plan', event.id);
				}

				if (email && customerId) {
					const { data: existing } = await admin.from('users').select('role, ref_code').eq('email', email).maybeSingle();
					if (existing) {
						// Returning user: activate + promote to agency (never demote an admin).
						// Derive subscription_status from the live Stripe subscription
						// instead of hardcoding 'active' — a trialing/$0 checkout
						// (e.g. a 7-day trial) must read as trialing, not active.
						let subscriptionStatus = 'active';
						if (session.subscription) {
							try {
								const subId = typeof session.subscription === 'string' ? session.subscription : session.subscription.id;
								const liveSub = await stripe.subscriptions.retrieve(subId);
								if (liveSub?.status) subscriptionStatus = liveSub.status;
							} catch (err) {
								console.error('subscription status lookup failed, defaulting to active:', err);
							}
						}
						/** @type {{ subscription_status: string; stripe_customer_id: string; plan?: string; role?: string; ref_code?: string }} */
						const updates = { subscription_status: subscriptionStatus, stripe_customer_id: customerId };
						if (planKey) updates.plan = planKey;
						if (existing.role !== ROLE_ADMIN) updates.role = 'agency';
						// Mise Partners: persist the referral code from checkout
						// metadata so first-payment attribution can find it.
						// Never overwrite a code already on the row.
						const checkoutRef = normalizeRefCode(session.metadata?.ref_code);
						if (checkoutRef && !existing.ref_code) updates.ref_code = checkoutRef;
						const { error: updateError } = await admin.from('users').update(updates).eq('email', email);
						if (updateError) {
							// Fail the webhook so Stripe retries. Returning 200 here would
							// leave the subscription out of sync with no recovery path —
							// the pending grant below must not be deleted on failure.
							throw new Error(`webhook user update failed: ${updateError.message}`);
						}
						// Clickwrap audit trail: user row exists, log acceptance directly.
						// Idempotent via the stripe event claim (webhook redeliveries
						// won't re-run this block).
						if (session.metadata?.tos_version) {
							const { data: userRow } = await admin.from('users').select('id').eq('email', email).single();
							if (userRow) {
								await admin.from('terms_acceptances').insert({
									user_id: userRow.id,
									email,
									ip_address: session.metadata?.consent_ip || null,
									accepted_at: session.metadata?.consent_at || new Date().toISOString(),
									tos_version: session.metadata.tos_version,
									privacy_version: session.metadata?.privacy_version || 'unknown',
									user_agent: session.metadata?.consent_ua || null
								});
							}
						}
						await admin.from('pending_agency_grants').delete().eq('email', email);
					} else {
						// Brand-new agency: no user row yet (created on first login).
						// Park the grant; applyPendingGrants() applies it on first page load.
						// Consent metadata rides along so the acceptance can be audit-logged.
						const { error: grantError } = await admin.from('pending_agency_grants').upsert(
							{
								email,
								plan: planKey,
								stripe_customer_id: customerId,
								ref_code: normalizeRefCode(session.metadata?.ref_code) || null,
								tos_version: session.metadata?.tos_version || null,
								privacy_version: session.metadata?.privacy_version || null,
								consent_ip: session.metadata?.consent_ip || null,
								consent_ua: session.metadata?.consent_ua || null,
								consent_at: session.metadata?.consent_at || null
							},
							{ onConflict: 'email' }
						);
						if (grantError) {
							throw new Error(`grant upsert failed: ${grantError.message}`);
						}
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
					// ATOMIC: set status AND grace timestamp in one update.
					// The old code did two separate updates: flip status, then
					// stamp the timestamp. If customer.subscription.updated
					// arrived first and set past_due, this handler's .neq()
					// guard skipped the flip AND the timestamp — leaving the
					// grace period undated and access permitted indefinitely.
					// One update closes the race regardless of event order.
					const { data: flipped, error } = await admin
						.from('users')
						.update({
							subscription_status: 'past_due',
							subscription_past_due_since: new Date(event.created * 1000).toISOString()
						})
						.eq('stripe_customer_id', customerId)
						.neq('subscription_status', 'past_due')
						.select('id, email, studio_name, plan');
					if (error) {
						// Fail the webhook so Stripe retries. Returning 200
						// here would leave the subscription out of sync with
						// no recovery path.
						throw new Error(`past_due update failed: ${error.message}`);
					}
					if (flipped && flipped.length > 0) {
						// The grace clock just started — the owner must hear
						// about it now, not discover a locked account later.
						// The row count is the send-once gate: a redelivered
						// event re-runs harmlessly and never re-sends.
						const owner = flipped[0];
						await notifyStudioPaymentFailed({
							email: owner.email,
							studioName: owner.studio_name,
							plan: owner.plan
						});
					}
					// W2-2 ledger: record the failure WITH its detail
					// (amount due, attempt count, next attempt, decline
					// code) for the observatory dunning queue. Only
					// events whose customer resolves to a studio are
					// recorded (B4 stream 1 purity). Fail-soft: the
					// guarded flip above is the money path and keeps
					// its own fail-hard semantics.
					try {
						const { data: agency } = await admin
							.from('users')
							.select('id')
							.eq('stripe_customer_id', customerId)
							.maybeSingle();
						if (agency) {
							let declineCode = invoice.last_finalization_error?.decline_code || invoice.last_finalization_error?.code || null;
							if (!declineCode) {
								try {
									const piRef = (/** @type {any} */ (invoice)).payment_intent;
									const piId = typeof piRef === 'string' ? piRef : piRef?.id;
									if (piId) {
										const pi = await stripe.paymentIntents.retrieve(piId);
										declineCode = pi.last_payment_error?.decline_code || pi.last_payment_error?.code || null;
									}
								} catch (piErr) {
									console.error('dunning decline lookup failed:', /** @type {any} */ (piErr)?.message ?? piErr);
								}
							}
							await recordDunningEvent(admin, dunningRowFromInvoiceEvent(event, { agencyId: agency.id, declineCode }));
						}
					} catch (ledgerErr) {
						console.error('dunning ledger (payment_failed) failed:', /** @type {any} */ (ledgerErr)?.message ?? ledgerErr);
					}
				} else {
					// No customer id: fall back to the email on the Stripe
					// invoice (brand-new agency that never logged in). The
					// synthetic claim is the send-once gate — no user row to
					// guard a flip against.
					const fallbackEmail = (invoice.customer_email || '').trim().toLowerCase() || null;
					if (fallbackEmail) {
						try {
							if (
								await claimStripeEvent(admin, {
									id: `dunning-email:${invoice.id}`,
									type: 'studio_payment_failed_email'
								})
							) {
								await notifyStudioPaymentFailed({ email: fallbackEmail });
							}
						} catch (e) {
							console.error('fallback dunning email failed:', /** @type {any} */ (e)?.message ?? e);
						}
					}
				}
				break;
			}

			case 'invoice.payment_succeeded': {
				// Recovery: Stripe retried a past_due subscription and got paid.
				// Without this, a studio that recovers stays past_due forever.
				// Guarded flip: only a past_due user changes rows, and only
				// that transition sends the recovery email — closing the loop
				// the dunning email opened, exactly once per episode.
				const invoice = event.data.object;
				const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
				if (customerId) {
					const { data: recovered, error } = await admin
						.from('users')
						.update({ subscription_status: 'active' })
						.eq('stripe_customer_id', customerId)
						.eq('subscription_status', 'past_due')
						.select('id, email, studio_name');
					if (error) {
						throw new Error(`recovery update failed: ${error.message}`);
					} else {
						// Clear the grace clock separately: migration 013 may
						// not be applied yet, and a missing column must never
						// break the status flip.
						if (recovered && recovered.length > 0) {
							try {
								await admin
									.from('users')
									.update({ subscription_past_due_since: null })
									.eq('stripe_customer_id', customerId);
							} catch (e) {
								console.warn('past_due_since clear skipped (migration 013 pending?):', /** @type {any} */ (e)?.message);
							}
							const owner = recovered[0];
							await notifyStudioPaymentRecovered({
								email: owner.email,
								studioName: owner.studio_name
							});
						}
					}
				}
				// W2-2 ledger: record the payment (amount paid, attempt
				// count). Recoveries are derived at read time — a paid
				// invoice with attempt_count > 1, or an earlier failure
				// row for the same invoice, is a recovery. Studio-
				// resolved only (B4 stream 1). Fail-soft, as above.
				try {
					const { data: agency } = await admin
						.from('users')
						.select('id')
						.eq('stripe_customer_id', customerId)
						.maybeSingle();
					if (agency) {
						await recordDunningEvent(admin, dunningRowFromInvoiceEvent(event, { agencyId: agency.id }));
					}
				} catch (ledgerErr) {
					console.error('dunning ledger (payment_succeeded) failed:', /** @type {any} */ (ledgerErr)?.message ?? ledgerErr);
				}
				// Mise Partners: first paid invoice → one-time attribution.
				// Flag-gated; idempotent per customer via UNIQUE(user_id), so
				// renewals and redeliveries are no-ops. A throw here fails the
				// webhook so Stripe retries — attribution is a money path and
				// must not silently drop.
				if (await isFeatureEnabled(FLAG_MISE_PARTNERS)) {
					const amountPaid = invoice.amount_paid ?? 0;
					const subscriptionRef = invoice.parent?.subscription_details?.subscription
						?? (/** @type {{subscription?: string | {id: string}}} */ (invoice)).subscription;
					if (amountPaid > 0 && subscriptionRef) {
						const subId = typeof subscriptionRef === 'string' ? subscriptionRef : subscriptionRef.id;
						let priceId = null;
						try {
							const sub = await stripe.subscriptions.retrieve(subId);
							priceId = sub.items?.data?.[0]?.price?.id ?? null;
						} catch (err) {
							console.error('attribution subscription lookup failed:', err);
						}
						const { plan, interval } = planAndIntervalFromPriceId(priceId, env);
						if (plan && plan !== 'whitelabel') {
							const { data: user } = await admin.from('users').select('id').eq('stripe_customer_id', customerId).maybeSingle();
							if (user) {
								const attributed = await recordAttributionForFirstPayment(admin, {
									userId: user.id,
									plan,
									interval,
									amountCents: amountPaid
								});
								if (attributed) {
									console.log('affiliate attribution created', attributed.id, 'commission_cents', attributed.commission_cents);
								}
							}
						}
					}
				}
				break;
			}

			case 'charge.refunded':
			case 'charge.dispute.created': {
				// Resolve the charge ONCE for this event: a refund
				// event's object IS the charge; a dispute carries its
				// charge id and needs one retrieve, shared by the
				// Partners clawback below and the W2-2 dunning ledger.
				const charge = event.type === 'charge.dispute.created'
					? (typeof event.data.object.charge === 'string'
						? await stripe.charges.retrieve(event.data.object.charge) : event.data.object.charge)
					: event.data.object;
				const customerId = typeof charge.customer === 'string' ? charge.customer : charge.customer?.id;
				// Mise Partners clawback: a refund/chargeback within 30 days
				// of attribution voids the pending bounty.
				if (await isFeatureEnabled(FLAG_MISE_PARTNERS)) {
					if (customerId) {
						const clawed = await clawbackAttribution(admin, customerId);
						if (clawed) console.log('affiliate attribution clawed back for customer', customerId);
					}
				}
				// W2-2 ledger: a platform dispute is stream 1 — record
				// it with its response deadline. Studio-resolved only,
				// the same rule as the invoice events. Fail-soft.
				if (event.type === 'charge.dispute.created' && customerId) {
					try {
						const { data: agency } = await admin.from('users').select('id').eq('stripe_customer_id', customerId).maybeSingle();
						if (agency) {
							await recordDunningEvent(admin, dunningRowFromDisputeEvent(event, { agencyId: agency.id, customerId }));
						}
					} catch (ledgerErr) {
						console.error('dunning ledger (dispute) failed:', /** @type {any} */ (ledgerErr)?.message ?? ledgerErr);
					}
				}
				break;
			}

			case 'charge.dispute.closed': {
				// W2-2 ledger: the dispute's outcome (won / lost /
				// warning_closed) completes its story in the dunning
				// view. Same handling and resolution rule as created.
				try {
					const dispute = event.data.object;
					const chargeId = typeof dispute.charge === 'string' ? dispute.charge : dispute.charge?.id;
					let disputeCustomerId = null;
					if (chargeId) {
						const disputeCharge = await stripe.charges.retrieve(chargeId);
						disputeCustomerId = typeof disputeCharge.customer === 'string' ? disputeCharge.customer : (disputeCharge.customer?.id ?? null);
					}
					if (disputeCustomerId) {
						const { data: agency } = await admin.from('users').select('id').eq('stripe_customer_id', disputeCustomerId).maybeSingle();
						if (agency) {
							await recordDunningEvent(admin, dunningRowFromDisputeEvent(event, { agencyId: agency.id, customerId: disputeCustomerId }));
						}
					}
				} catch (ledgerErr) {
					console.error('dunning ledger (dispute closed) failed:', /** @type {any} */ (ledgerErr)?.message ?? ledgerErr);
				}
				break;
			}

			case 'customer.subscription.updated': {
				// Keep plan + status in sync after checkout: upgrades,
				// downgrades, trial conversions, pauses.
				const subscription = event.data.object;
				const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer?.id;
				if (customerId) {
					/** @type {{ subscription_status: string; plan?: string | null; subscription_past_due_since?: string | null }} */
					const updates = { subscription_status: subscription.status };
					const pendingPlan = subscription.metadata?.pending_plan || null;
					// The active price is the source of truth. metadata.plan goes
					// stale on out-of-band changes (Dashboard edits, coupons), so
					// it is only a fallback when the price doesn't resolve.
					const planKey = resolveSubscriptionPlan(subscription, env);
					if (planKey) updates.plan = planKey;
					// Leaving past_due clears the grace clock.
					if (subscription.status !== 'past_due') updates.subscription_past_due_since = null;
					const { error } = await admin.from('users').update(updates).eq('stripe_customer_id', customerId);
					if (error) {
						throw new Error(`subscription sync failed: ${error.message}`);
					}

					// The scheduled change has landed (the active price now
					// matches the pending plan): clear the markers. The
					// resulting subscription.updated re-enters this handler
					// without pending_plan and resolves the same plan, so a
					// redelivery is a harmless no-op.
					if (pendingPlan && planKey === pendingPlan) {
						try {
							await stripe.subscriptions.update(subscription.id, {
								metadata: {
									...(subscription.metadata ?? {}),
									plan: pendingPlan,
									pending_plan: '',
									pending_schedule: ''
								}
							});
						} catch (metaErr) {
							console.error('pending-plan marker clear failed:', /** @type {any} */ (metaErr)?.message ?? metaErr);
						}
					}
				}
				break;
			}

			case 'customer.subscription.deleted': {
				const subscription = event.data.object;
				const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer?.id;
				if (customerId) {
					const { error } = await admin
						.from('users')
						.update({ subscription_status: 'canceled', plan: 'none', subscription_past_due_since: null })
						.eq('stripe_customer_id', customerId);
					if (error) {
						// Fail the webhook so Stripe retries. A failed
						// cancellation that returns 200 leaves paid access
						// enabled with no delivery retry.
						throw new Error(`canceled update failed: ${error.message}`);
					}
				}
				break;
			}

			default:
				console.log(`Unhandled Stripe event: ${event.type}`);
				handled = false;
		}

		// Idempotency, claim-AFTER: every case above is idempotent (guarded
		// flips, upserts, idempotent deletes, send-once email gates), so a
		// redelivery that arrives before the claim simply re-runs harmlessly.
		// Claiming after — not before — means a mid-processing crash still
		// retries instead of being swallowed as a duplicate. A failed claim
		// never fails the webhook: the work already succeeded.
		//
		// Only claim events this endpoint actually handled. Claiming an
		// unhandled event (or an invoice payment owned by stripe-connect)
		// would poison the shared processed_stripe_events dedup table and
		// cause the owning handler to skip it as a duplicate.
		if (handled) {
			try {
				await claimStripeEvent(admin, event);
			} catch (claimErr) {
				console.error('Stripe webhook: event claim failed:', /** @type {any} */ (claimErr)?.message ?? claimErr);
			}
		}

		return json({ received: true });
	} catch (err) {
		console.error('Stripe webhook handler error:', err);
		return json({ error: 'Handler failed' }, { status: 500 });
	}
};
