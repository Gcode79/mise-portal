import { errorText } from '../../../../lib/log.js';
import { json } from '@sveltejs/kit';
import Stripe from 'stripe';
import { getStripe, assertEventMode, declaredStripeMode } from '$lib/stripeMode.js';
import { serverEnv } from '$lib/serverEnv.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { claimStripeEvent } from '$lib/stripeWebhook.js';
import { planKeyFromPriceId, planAndIntervalFromPriceId, resolveSubscriptionPlan } from '$lib/stripePlans.js';
import { notifyStudioPaymentFailed, notifyStudioPaymentRecovered } from '$lib/email.js';
import { ROLE_ADMIN } from '$lib/roles.js';
import { isFeatureEnabled, FLAG_MISE_PARTNERS } from '$lib/features.js';
import { normalizeRefCode, recordAttributionForFirstPayment, clawbackAttribution } from '$lib/affiliates.js';
import { recordDunningEvent, dunningRowFromInvoiceEvent, dunningRowFromDisputeEvent } from '$lib/dunningLedger.js';
import { applyBoundCheckoutGrant } from '$lib/entitlement.js';

// ---------------------------------------------------------------
// Cancellation ordering guard (Finding F-1/F-2, 2026-12-16;
// guard v2, 2026-12-17 — GPT isolated-test findings GPT-1..GPT-6).
//
// Stripe does not guarantee delivery order. The subscription sync
// branches below key the users row by stripe_customer_id, so a
// stale subscription.updated / invoice.payment_failed created
// BEFORE a cancellation but delivered AFTER
// customer.subscription.deleted used to resurrect paid access:
// the row flipped back to active (or past_due with a fresh grace
// clock) even though the subscription was gone.
//
// Migration 065 gives the row the two facts ordering needs:
// canceled_at (stamped by the deleted branch from the event's own
// created timestamp) and stripe_subscription_id (the subscription
// the row's state belongs to). The decision for an incoming event
// also depends on its KIND: 'checkout' (a bound
// checkout.session.completed — the only event allowed to REPLACE
// the recorded subscription) or 'sync' (subscription.updated /
// invoice.payment_failed — state reports about a subscription).
//
//   'stale'       acknowledge (200) WITHOUT syncing. Decided when:
//                 - the row is canceled and the event carries NO
//                   subscription identity (GPT-4: an identity-less
//                   event cannot be proven to belong to a
//                   post-cancellation subscription — fail closed);
//                 - the row is canceled and the event names a
//                   DIFFERENT subscription but was created at or
//                   before the cancellation (GPT-1: an older event
//                   for another subscription is not a
//                   resubscription);
//                 - the row is canceled and the event is a 'sync'
//                   event naming a DIFFERENT subscription, at ANY
//                   age (GPT2-9: only a bound checkout can
//                   establish a new subscription — an old
//                   subscription can generate new events
//                   indefinitely, so a post-cancellation timestamp
//                   on a sync event is not proof of creation);
//                 - the row is canceled and the event belongs to
//                   the canceled subscription and was created at
//                   or before the cancellation (the original F-1 /
//                   F-2 out-of-order case);
//                 - there is no cancellation on record, but the
//                   row records a current subscription and a
//                   'sync' event names a DIFFERENT one (GPT-2: a
//                   late event for a superseded subscription must
//                   not sync over the live one).
//   'resubscribe' the row is canceled and the event is a bound
//                 CHECKOUT (kind 'checkout' — the only kind that
//                 can return this) naming a DIFFERENT subscription
//                 created strictly AFTER the cancellation — a
//                 genuine new subscription: clear the cancellation
//                 stamp, adopt the new subscription id, sync
//                 normally.
//   'sync'        everything else: no facts on record to order
//                 against, or a same-subscription event that
//                 post-dates the cancellation (GPT-3: the canceled
//                 subscription's own later lifecycle — e.g. a
//                 Stripe-side reactivation — is real, and Stripe
//                 is the source of truth for that subscription's
//                 state; when such an event syncs a non-canceled
//                 status the branches also clear canceled_at so
//                 later ordering stays coherent).
/**
 * @param {any} admin Supabase admin client (getAdminClient())
 * @param {string} customerId Stripe customer id
 * @returns {Promise<{ id: string, canceled_at: string | null, stripe_subscription_id: string | null } | null>}
 */
async function readCancellationState(admin, customerId) {
	const { data, error } = await admin
		.from('users')
		.select('id, canceled_at, stripe_subscription_id')
		.eq('stripe_customer_id', customerId)
		.maybeSingle();
	if (error) {
		// Fail CLOSED (guard v2, GPT-5 — this REVERSES the v1
		// fail-open choice). A guard that cannot read the ordering
		// facts must not sync unguarded: throw, the handler returns
		// 500, and Stripe retries the delivery — no state is written
		// on a guess. The v1 reasoning ("never worse than pre-fix")
		// optimized for webhook availability; the guard's whole
		// purpose is that an unverifiable event does not move money
		// state, so unverifiable now means not-yet, not anyway.
		console.error('cancellation guard read failed (failing closed):', error.message);
		throw new Error(`cancellation guard read failed: ${error.message}`);
	}
	return data ?? null;
}

/**
 * @param {{ canceled_at?: string | null, stripe_subscription_id?: string | null } | null} row
 * @param {string | null} eventSubId
 * @param {number} eventCreated epoch seconds (the event's `created`)
 * @param {'checkout' | 'sync'} kind
 * @returns {'stale' | 'resubscribe' | 'sync'}
 */
function cancellationDecision(row, eventSubId, eventCreated, kind) {
	if (!row) return 'sync';
	const recorded = row.stripe_subscription_id ?? null;
	if (row.canceled_at) {
		const canceledTs = Math.floor(new Date(row.canceled_at).getTime() / 1000);
		if (Number.isNaN(canceledTs)) return 'sync';
		// GPT-4: no subscription identity while a cancellation is on
		// record — the event cannot be proven to belong to a
		// post-cancellation subscription, so it never syncs.
		if (!eventSubId) return 'stale';
		if (recorded && eventSubId !== recorded) {
			// GPT2-9 (tightened): 'resubscribe' is a CHECKOUT-only
			// classification. A 'sync' event naming a different
			// subscription is a state report about some OTHER
			// subscription — an old subscription can generate new
			// events indefinitely, so a post-cancellation event
			// timestamp is not proof of new subscription creation,
			// and the event is 'stale' at any age. Only a bound
			// checkout establishes a new subscription, and only
			// when it post-dates the cancellation (GPT-1).
			if (kind !== 'checkout') return 'stale';
			return eventCreated > canceledTs ? 'resubscribe' : 'stale';
		}
		// The canceled subscription itself (or no recorded identity
		// to distinguish another): at/before the cancellation it is
		// out-of-order (F-1/F-2); after it, it is that
		// subscription's own later lifecycle (GPT-3) and syncs.
		return eventCreated <= canceledTs ? 'stale' : 'sync';
	}
	// GPT-2: no cancellation on record, but the row belongs to a
	// recorded current subscription. A 'sync' event naming a
	// different subscription is a late report about a superseded
	// subscription and must not overwrite the live one's state.
	// Only a bound checkout (kind 'checkout') may replace the
	// recorded subscription.
	if (recorded && eventSubId && eventSubId !== recorded && kind === 'sync') {
		return 'stale';
	}
	return 'sync';
}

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
	const stripe = getStripe();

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
		console.error('Stripe webhook verification error (not a signature problem):', errorText(err));
		return json({ error: 'Webhook verification error' }, { status: 500 });
	}

	// Crossover gate (2026-12-05): a verified event whose livemode
	// disagrees with this environment's declared mode is dropped before
	// ANY processing or write. 200 so the sender does not retry a
	// permanently misdirected delivery.
	if (!assertEventMode(env, event)) {
		console.error('Stripe webhook mode crossover refused: event livemode does not match the declared mode for this environment.');
		return json({ received: true, dropped: 'mode_crossover' });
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
				// Crossover gate at the grant boundary (2026-12-05): a
				// session stamped by an environment whose declared mode
				// disagrees with this one never grants here. Unstamped
				// sessions (Payment Links, older checkouts) keep today's
				// behavior — the event-mode assertion above already
				// binds them to this deployment's mode.
				if (
					session.metadata?.environment &&
					session.metadata.environment !== declaredStripeMode(env)
				) {
					console.error(
						'checkout.session.completed: mode crossover refused — session environment stamp does not match this environment.'
					);
					handled = true;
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
						console.error('plan lookup failed:', errorText(err));
					}
				}
				if (!planKey) {
					// A live recurring link always yields a subscription, so this is
					// unexpected. Log it loudly: the buyer still gets role='agency'
					// below, but with no plan set.
					console.error('checkout.session.completed: could not resolve plan', event.id);
				}

				if (email && customerId) {
					const boundUserId = session.metadata?.user_id || null;
					if (boundUserId) {
						// BOUND CHECKOUT (the permanent entitlement correction,
						// $lib/entitlement.js): the signup action stamped the
						// authenticated buyer's user id into the session
						// metadata server-side, so this purchase is bound to
						// that account — apply the entitlement directly to
						// their row. The subscription's real status is read
						// from Stripe; if it cannot be read, this throws and
						// Stripe retries rather than recording a guessed
						// state. Sessions without a bound user id fall
						// through to the containment path below.
						const subId = session.subscription
							? typeof session.subscription === 'string'
								? session.subscription
								: session.subscription.id
							: null;
						if (!subId) {
							throw new Error(`bound checkout completed without a subscription: ${session.id}`);
						}
						const boundSub = await stripe.subscriptions.retrieve(subId);
						// Cancellation ordering guard (F-3 leg): a late
						// REDELIVERY of the original checkout, arriving
						// after that subscription was canceled, must not
						// re-apply the grant (it restored the plan field
						// on the canceled row). A checkout created AFTER
						// the cancellation — or one carrying a different
						// subscription — is a genuine new purchase: the
						// grant proceeds and the stamp clears after it
						// (GPT2-8, below). A missing row falls through
						// to the grant, which throws its own loud
						// no-row error.
						const { data: boundRow, error: boundRowError } = await admin
							.from('users')
							.select('id, canceled_at, stripe_subscription_id')
							.eq('id', boundUserId)
							.maybeSingle();
						if (boundRowError) {
							// This read feeds the ordering guard, so it
							// fails closed like every guard read (GPT-5):
							// throw, Stripe retries, no unguarded grant.
							throw new Error(`cancellation guard read failed: ${boundRowError.message}`);
						}
						const checkoutDecision = cancellationDecision(boundRow ?? null, subId, event.created, 'checkout');
						if (checkoutDecision === 'stale') {
							console.log(
								'checkout.session.completed: stale pre-cancellation checkout ignored (ordering guard)',
								JSON.stringify({ event: event.id, session: session.id, user: boundUserId, subscription: subId, canceled_at: boundRow?.canceled_at })
							);
							break;
						}
						const result = await applyBoundCheckoutGrant(admin, {
							userId: boundUserId,
							email,
							planKey,
							customerId,
							subscriptionStatus: boundSub.status,
							consent: {
								tos_version: session.metadata?.tos_version,
								privacy_version: session.metadata?.privacy_version,
								consent_ip: session.metadata?.consent_ip,
								consent_ua: session.metadata?.consent_ua,
								consent_at: session.metadata?.consent_at
							}
						});
						console.log(
							'checkout.session.completed: bound grant processed',
							JSON.stringify({ event: event.id, session: session.id, user: boundUserId, ...result })
						);
						if (boundRow?.canceled_at) {
							// Stamp clearing is the FINAL write of this
							// leg, after the grant has succeeded (GPT2-8).
							// It previously ran BEFORE the grant: a grant
							// failure then left the row unstamped but
							// ungranted — the cancellation evidence
							// destroyed and nothing granted in exchange.
							// Now a failed grant (the throw above) leaves
							// the pre-existing cancellation fully intact,
							// and the redelivery re-runs the whole leg.
							// The clear is conditional on the stamp
							// exactly as read (GPT2-7 pattern): a NEWER
							// cancellation landing concurrently since the
							// guard read is never erased by this older
							// checkout's clear — the clear then matches
							// zero rows, which after a landed grant is
							// the correct end state, so it is logged,
							// not fatal.
							const { data: cleared, error: clearError } = await admin
								.from('users')
								.update({ canceled_at: null, stripe_subscription_id: subId })
								.eq('id', boundUserId)
								.eq('canceled_at', boundRow.canceled_at)
								.select('id');
							if (clearError) {
								throw new Error(`cancellation stamp clear failed: ${clearError.message}`);
							}
							if (!cleared || cleared.length === 0) {
								console.log(
									'checkout.session.completed: cancellation stamp already changed since the guard read; leaving the newer state in place',
									JSON.stringify({ event: event.id, session: session.id, user: boundUserId, subscription: subId })
								);
							}
						}
					} else {
						// LINKAGE CONTAINMENT (2026-11-15), retained for
						// UNBOUND sessions (Payment Link purchases, legacy
						// sessions): an anonymous completed checkout is
						// UNTRUSTED PURCHASE EVIDENCE ONLY. It must not
						// establish or replace account linkage, change
						// entitlements, park a consumable grant, or create
						// account-attributed consent — email equality is not
						// ownership verification. The Stripe-side records and
						// the handled-event claim below preserve the evidence;
						// bindings form only through the documented admin
						// verification process. NO writes to users,
						// pending_agency_grants, or terms_acceptances happen
						// here.
						console.log(
							'checkout.session.completed: containment — evidence only, no account writes',
							JSON.stringify({ event: event.id, session: session.id, customer: customerId, email, plan: planKey })
						);
					}
				} else {
					console.error('checkout.session.completed: missing email or customer', event.id);
				}
				break;
			}

			case 'checkout.session.expired': {
				const session = event.data.object;
				// Ledger-only (Premium V2 B4 — the rev_checkout_abandoned
				// record). An expired Mise checkout is abandonment data:
				// nothing was bought, so there are NO state writes here.
				// The handled-event claim below stamps the event into
				// processed_stripe_events (the ledger schema carries no
				// payload columns; plan + session ride the log line, and
				// the full session stays retrievable in Stripe by id).
				// Invoice checkouts belong to the Connect webhook (see
				// the completed case) — never claim those here; sessions
				// without plan metadata are not Mise plan purchases.
				if (session.metadata?.invoice_id || !session.metadata?.plan) {
					handled = false;
					break;
				}
				console.log(
					'checkout.session.expired: plan checkout abandoned (ledger only, no state writes)',
					JSON.stringify({ event: event.id, session: session.id, plan: session.metadata.plan })
				);
				break;
			}

			case 'invoice.payment_failed': {
				const invoice = event.data.object;
				const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
				if (customerId) {
					// Cancellation ordering guard (F-2): a stale failure
					// event for the canceled subscription, delivered
					// after the deletion, must not flip the row back to
					// past_due (which would stamp a fresh grace clock,
					// restore access inside the window, and re-enter the
					// studio in the dunning population). The whole
					// branch is skipped — no flip, no notice, no ledger
					// row for an event that predates the cancellation.
					// The invoice's subscription identity is read the
					// same way the payment_succeeded branch reads it;
					// older payloads may carry none. Guard v2 (GPT-4):
					// with a cancellation on record an identity-less
					// event is decided 'stale' — it cannot be proven
					// to belong to a post-cancellation subscription;
					// with no stamp on record it syncs as it always
					// has.
					const invoiceSubRef = (/** @type {any} */ (invoice)).parent?.subscription_details?.subscription
						?? (/** @type {any} */ (invoice)).subscription;
					const invoiceSubId = invoiceSubRef
						? typeof invoiceSubRef === 'string' ? invoiceSubRef : invoiceSubRef.id ?? null
						: null;
					const cancelState = await readCancellationState(admin, customerId);
					const decision = cancellationDecision(cancelState, invoiceSubId, event.created, 'sync');
					if (decision === 'stale') {
						console.log(
							'invoice.payment_failed: stale pre-cancellation event ignored (ordering guard)',
							JSON.stringify({ event: event.id, invoice: invoice.id, created: event.created, canceled_at: cancelState?.canceled_at })
						);
						break;
					}
					// (No 'resubscribe' handling exists in this branch
					// since GPT2-9: that classification is checkout-only,
					// so a sync-kind event can no longer return it —
					// the clear-and-adopt block that served it here was
					// removed rather than left as dead code asserting a
					// revoked rule.)
					if (decision === 'sync' && cancelState?.canceled_at) {
						// GPT-3 on this leg: the decision reached 'sync'
						// with a stamp on record only for a
						// same-subscription failure event that
						// post-dates the cancellation (identity-less
						// and different-subscription events are
						// decided above). The flip below syncs the row
						// to past_due — a non-canceled status — so the
						// subscription is billing again and the stamp
						// clears, with the same fail-hard semantics,
						// before the flip. The clear is conditional on
						// the stamp exactly as read (GPT2-7 optimistic
						// concurrency): if the row changed since the
						// guard read, the clear matches zero rows and
						// the webhook fails, so Stripe retries against
						// fresh state instead of clearing a stamp this
						// event never saw.
						const { data: cleared, error: clearError } = await admin
							.from('users')
							.update({ canceled_at: null })
							.eq('stripe_customer_id', customerId)
							.eq('canceled_at', cancelState.canceled_at)
							.select('id');
						if (clearError) {
							throw new Error(`cancellation stamp clear failed: ${clearError.message}`);
						}
						if (!cleared || cleared.length === 0) {
							throw new Error('cancellation stamp clear superseded: the row changed since the guard read');
						}
					}
					// Set status AND grace timestamp in one update when this
					// event is the one that flips the account. The .neq()
					// guard cannot distinguish "already past_due with a
					// running clock" from "already past_due with NO clock"
					// (customer.subscription.updated arrived first) — the
					// clock-initialization update below closes that second
					// case without ever resetting an existing timestamp.
					// The .is('canceled_at', null) condition is the
					// GPT2-7 pattern applied to this branch's money
					// write: on every path reaching the flip the stamp
					// is null (never set, or cleared above), and the
					// condition makes the flip itself conditional on
					// that fact — a cancellation landing concurrently
					// between the guard read and the flip can no longer
					// be overwritten back to past_due; the flip simply
					// matches zero rows and the clock-init / notice
					// legs below no-op against the canceled row.
					const { data: flipped, error } = await admin
						.from('users')
						.update({
							subscription_status: 'past_due',
							subscription_past_due_since: new Date(event.created * 1000).toISOString()
						})
						.eq('stripe_customer_id', customerId)
						.is('canceled_at', null)
						.neq('subscription_status', 'past_due')
						.select('id, email, studio_name, plan, subscription_past_due_since');
					if (error) {
						// Fail the webhook so Stripe retries. Returning 200
						// here would leave the subscription out of sync with
						// no recovery path.
						throw new Error(`past_due update failed: ${error.message}`);
					}
					// ORDER-INDEPENDENCE (ENG-12): if
					// customer.subscription.updated arrived first, the flip
					// above matched no rows and the grace clock was never
					// stamped — leaving the grace period undated and
					// access permitted indefinitely. Initialize a MISSING
					// timestamp without ever resetting an existing one:
					// the IS NULL guard is the no-reset guarantee, and on
					// redelivery both updates are no-ops.
					const { data: initialized, error: initError } = await admin
						.from('users')
						.update({
							subscription_past_due_since: new Date(event.created * 1000).toISOString()
						})
						.eq('stripe_customer_id', customerId)
						.eq('subscription_status', 'past_due')
						.is('subscription_past_due_since', null)
						.select('id, email, studio_name, plan, subscription_past_due_since');
					if (initError) {
						throw new Error(`past_due clock init failed: ${initError.message}`);
					}
					// The episode notification fires exactly once per
					// past_due episode, whichever event order started it:
					// the flip row, the initialized row, or — when
					// subscription.updated stamped the clock first (it
					// never notifies) — the existing row, with the
					// per-episode claim as the send-once gate. A new
					// episode stamps a new timestamp, hence a new claim
					// key, and notifies again. Fail-soft like the other
					// cosmetic sends: the money path above keeps its own
					// fail-hard semantics.
					try {
						let noticeRow = (flipped && flipped[0]) || (initialized && initialized[0]) || null;
						if (!noticeRow) {
							const { data: existing } = await admin
								.from('users')
								.select('id, email, studio_name, plan, subscription_status, subscription_past_due_since')
								.eq('stripe_customer_id', customerId)
								.maybeSingle();
							if (existing && existing.subscription_status === 'past_due' && existing.subscription_past_due_since) {
								noticeRow = existing;
							}
						}
						if (noticeRow) {
							const claimed = await claimStripeEvent(admin, {
								id: `pastdue-notice:${customerId}:${noticeRow.subscription_past_due_since}`,
								type: 'studio_payment_failed_notice'
							});
							if (claimed) {
								await notifyStudioPaymentFailed({
									email: noticeRow.email,
									studioName: noticeRow.studio_name,
									plan: noticeRow.plan
								});
							}
						}
					} catch (noticeErr) {
						console.error('payment_failed notice failed (non-fatal)', errorText(noticeErr));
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
					// Cancellation ordering guard (GPT2-6): this branch
					// previously flipped the row by CUSTOMER alone, with
					// no binding to the subscription the payment belongs
					// to. A recovery success for a SUPERSEDED
					// subscription (an old subscription's final retry
					// succeeding late) would flip the row to active even
					// though the CURRENT subscription is still past_due;
					// and against a canceled row the event is not ours
					// to act on at all. The event now goes through the
					// same decision as the other sync branches — the
					// invoice's subscription identity is read the same
					// way payment_failed reads it, identity-less events
					// against a canceled row are stale (GPT-4) — and a
					// 'stale' decision skips the WHOLE branch: no flip,
					// no recovery email, no ledger row, no attribution.
					// (This corrects the F-1/F-2 fix note that left
					// this branch untouched on the reasoning that its
					// past_due-guarded flip makes a CANCELED row
					// unreachable: true, but a LIVE row belonging to a
					// different subscription was reachable, and was
					// the actual exposure.)
					const succeededSubRef = (/** @type {any} */ (invoice)).parent?.subscription_details?.subscription
						?? (/** @type {any} */ (invoice)).subscription;
					const succeededSubId = succeededSubRef
						? typeof succeededSubRef === 'string' ? succeededSubRef : succeededSubRef.id ?? null
						: null;
					const cancelState = await readCancellationState(admin, customerId);
					const decision = cancellationDecision(cancelState, succeededSubId, event.created, 'sync');
					if (decision === 'stale') {
						console.log(
							'invoice.payment_succeeded: stale event for a superseded or canceled subscription ignored (ordering guard)',
							JSON.stringify({ event: event.id, invoice: invoice.id, subscription: succeededSubId, recorded_subscription: cancelState?.stripe_subscription_id ?? null, canceled_at: cancelState?.canceled_at ?? null })
						);
						break;
					}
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
							console.error('attribution subscription lookup failed:', errorText(err));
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
					// Cancellation ordering guard (F-1): a stale update for
					// the canceled subscription, delivered after the
					// deletion, must not resurrect the account. A
					// different subscription id is NOT an establishment
					// signal here: since GPT2-9 a sync event can never
					// establish a subscription (only a bound checkout
					// can), so a different-subscription sync against a
					// canceled row is stale at any age; the only
					// adoption this branch performs is the recorded
					// subscription's own events, and the GPT-3
					// same-subscription post-cancellation clear below.
					const cancelState = await readCancellationState(admin, customerId);
					const decision = cancellationDecision(cancelState, subscription.id ?? null, event.created, 'sync');
					if (decision === 'stale') {
						console.log(
							'customer.subscription.updated: stale pre-cancellation event ignored (ordering guard)',
							JSON.stringify({ event: event.id, subscription: subscription.id, created: event.created, canceled_at: cancelState?.canceled_at })
						);
						break;
					}
					/** @type {{ subscription_status: string; plan?: string | null; subscription_past_due_since?: string | null; stripe_subscription_id?: string | null; canceled_at?: string | null }} */
					const updates = { subscription_status: subscription.status };
					// Maintain the row's subscription identity on every
					// sync — it is the guard's ordering key.
					updates.stripe_subscription_id = subscription.id ?? null;
					// GPT-3: a 'sync' decision with a stamp on record is
					// a same-subscription event post-dating the
					// cancellation. When it syncs a NON-CANCELED status
					// the subscription has been reactivated (Stripe is
					// the source of truth for its own lifecycle), so
					// the stamp clears in the same update and later
					// ordering stays coherent. A 'canceled' final
					// status report syncs with the stamp retained.
					// ('resubscribe' cannot reach this branch since
					// GPT2-9 — it is checkout-only — so the
					// different-subscription clear that used to sit
					// here was removed.)
					if (cancelState?.canceled_at && subscription.status !== 'canceled') updates.canceled_at = null;
					const pendingPlan = subscription.metadata?.pending_plan || null;
					// The active price is the source of truth. metadata.plan goes
					// stale on out-of-band changes (Dashboard edits, coupons), so
					// it is only a fallback when the price doesn't resolve.
					const planKey = resolveSubscriptionPlan(subscription, env);
					if (planKey) updates.plan = planKey;
					// Leaving past_due clears the grace clock.
					if (subscription.status !== 'past_due') updates.subscription_past_due_since = null;
					// Optimistic concurrency (GPT2-7): the sync write is
					// conditional on the ordering facts exactly as the
					// guard read them. A concurrent event that changed
					// canceled_at or the recorded subscription between
					// the read and this write makes the update match
					// zero rows; the event is then SUPERSEDED — logged
					// and dropped without touching the row, skipping
					// the clock-init and metadata legs below — instead
					// of overwriting the fresher state with this
					// event's stale view.
					let syncWrite = admin.from('users').update(updates).eq('stripe_customer_id', customerId);
					if (cancelState) {
						syncWrite = cancelState.canceled_at
							? syncWrite.eq('canceled_at', cancelState.canceled_at)
							: syncWrite.is('canceled_at', null);
						const recordedAtRead = cancelState.stripe_subscription_id ?? null;
						syncWrite = recordedAtRead
							? syncWrite.eq('stripe_subscription_id', recordedAtRead)
							: syncWrite.is('stripe_subscription_id', null);
					}
					const { data: syncedRows, error } = await syncWrite.select('id');
					if (error) {
						throw new Error(`subscription sync failed: ${error.message}`);
					}
					if (cancelState && (!syncedRows || syncedRows.length === 0)) {
						console.log(
							'customer.subscription.updated: sync superseded — the row changed since the guard read; dropping this event without writing',
							JSON.stringify({ event: event.id, subscription: subscription.id, created: event.created })
						);
						break;
					}

					// ORDER-INDEPENDENCE (ENG-12): entering (or already
					// sitting in) past_due with no grace clock gets one
					// initialized from this event. Whichever of this
					// handler and invoice.payment_failed arrives second
					// finds the clock set and leaves it alone — the
					// IS NULL guard never resets an existing timestamp.
					if (subscription.status === 'past_due') {
						const { error: initError } = await admin
							.from('users')
							.update({
								subscription_past_due_since: new Date(event.created * 1000).toISOString()
							})
							.eq('stripe_customer_id', customerId)
							.eq('subscription_status', 'past_due')
							.is('subscription_past_due_since', null);
						if (initError) {
							throw new Error(`past_due clock init failed: ${initError.message}`);
						}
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
					// Authority check (guard v2, GPT-6): a deletion is
					// only authoritative for the subscription the row
					// currently belongs to. A late deletion of a
					// SUPERSEDED subscription (the customer canceled
					// sub A, subscribed again as sub B, and sub A's
					// deletion is delivered now) must not cancel the
					// live subscription; and a deletion older than a
					// cancellation already on record must not move
					// the stamp backward. The guard read fails closed
					// (GPT-5) like every other guard read.
					const cancelState = await readCancellationState(admin, customerId);
					if (cancelState) {
						const recordedSub = cancelState.stripe_subscription_id ?? null;
						const deletedSubId = subscription.id ?? null;
						if (recordedSub && deletedSubId && deletedSubId !== recordedSub) {
							console.log(
								'customer.subscription.deleted: deletion for a superseded subscription ignored (ordering guard)',
								JSON.stringify({ event: event.id, subscription: deletedSubId, current_subscription: recordedSub })
							);
							break;
						}
						if (cancelState.canceled_at) {
							const canceledTs = Math.floor(new Date(cancelState.canceled_at).getTime() / 1000);
							if (!Number.isNaN(canceledTs) && event.created < canceledTs) {
								console.log(
									'customer.subscription.deleted: older deletion ignored — the cancellation stamp never moves backward (ordering guard)',
									JSON.stringify({ event: event.id, subscription: deletedSubId, created: event.created, canceled_at: cancelState.canceled_at })
								);
								break;
							}
						}
					}
					// Stamp the cancellation facts (migration 065) in the
					// same update: WHICH subscription ended and WHEN the
					// deletion event was created. The ordering guard
					// above orders every later sync event against these
					// two values, so a stale pre-deletion event delivered
					// after this one cannot resurrect the account.
					// Optimistic concurrency (GPT2-7): when the
					// authority read returned a row, the cancellation
					// write is conditional on the ordering facts
					// exactly as read. If the row changed between the
					// read and this write, the update matches zero
					// rows and the webhook FAILS — this branch's
					// standing contract is that a cancellation that
					// did not land must not return 200; Stripe retries,
					// the retry re-reads authority, and it either lands
					// against fresh state or is legitimately ignored
					// (the GPT-6 path) when a newer cancellation has
					// already landed.
					let deletionWrite = admin
						.from('users')
						.update({
							subscription_status: 'canceled',
							plan: 'none',
							subscription_past_due_since: null,
							canceled_at: new Date(event.created * 1000).toISOString(),
							stripe_subscription_id: subscription.id ?? null
						})
						.eq('stripe_customer_id', customerId);
					if (cancelState) {
						deletionWrite = cancelState.canceled_at
							? deletionWrite.eq('canceled_at', cancelState.canceled_at)
							: deletionWrite.is('canceled_at', null);
						const recordedAtRead = cancelState.stripe_subscription_id ?? null;
						deletionWrite = recordedAtRead
							? deletionWrite.eq('stripe_subscription_id', recordedAtRead)
							: deletionWrite.is('stripe_subscription_id', null);
					}
					const { data: deletedRows, error } = await deletionWrite.select('id');
					if (error) {
						// Fail the webhook so Stripe retries. A failed
						// cancellation that returns 200 leaves paid access
						// enabled with no delivery retry.
						throw new Error(`canceled update failed: ${error.message}`);
					}
					if (cancelState && (!deletedRows || deletedRows.length === 0)) {
						throw new Error('canceled update superseded: the row changed since the authority read');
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
		console.error('Stripe webhook handler error:', errorText(err));
		return json({ error: 'Handler failed' }, { status: 500 });
	}
};
