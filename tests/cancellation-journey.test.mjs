// Cancellation BEHAVIORAL journey test (pre-merge verification set
// item (f), scoped 2026-12-16 in the acceptance-adjacent findings).
//
// The pre-existing coverage of customer.subscription.deleted
// (tests/stripe-grace-and-idempotency.test.mjs, A12) is a
// STATE-RECORDING test: double delivery leaves the users row
// canceled / plan 'none' / clock null. This file tests the JOURNEY
// behaviors around that state, driving the REAL webhook POST
// handler and the REAL entitlement path (studioWriteAccess /
// requireStudioWriteAccess, src/lib/subscription.js — the single
// access policy every studio write gate calls) against the same
// in-memory admin rig:
//   1. Access ends through the entitlement path, not only in the row.
//   2. Ordering: late events delivered AFTER deletion do not
//      resurrect plan or access (subscription.updated leg +
//      checkout.session.completed leg).
//   3. Unknown-customer deletion: 200, zero user writes, no throw.
//   4. Failure semantics: a failing users update returns non-200
//      (Stripe retries); a successful redelivery lands the canceled
//      state exactly once.
//   5. Sweep hygiene: the platform-dunning selection (the admin
//      dunning page's role+status predicate composed with the real
//      buildDunningQueue) no longer picks up the canceled user.
//
// Shape notes (stated, not silently skipped — the same convention
// as the grace file's dispute.closed note):
//   - Bound checkout runs the real grant against an in-memory admin.
//     Stripe signatures use the SDK. Subscription retrieval is stubbed.
//     The fail switch simulates a thrown grant before any write.
//   - Behavior 5 exercises the selection predicate + queue builder
//     composition the admin dunning page performs; the page's own
//     load function (auth, PLANS name mapping) is not importable in
//     this rig.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import Stripe from 'stripe';

process.env.STRIPE_WEBHOOK_SECRET = 'whsec_repro_secret';
process.env.STRIPE_SECRET_KEY = 'sk_test_repro_fake';

const fakeEmailModule = `
export function portalBaseUrl() { return 'https://miseportal.com'; }
export async function sendEmail() {}
export function buildInvoiceEmail() { return {}; }
export async function sendInvoiceEmail() {}
export async function notifyStudioPaymentFailed() { globalThis.__cancelEmails = globalThis.__cancelEmails || { failed: 0, recovered: 0 }; globalThis.__cancelEmails.failed += 1; }
export async function notifyStudioPaymentRecovered() { globalThis.__cancelEmails = globalThis.__cancelEmails || { failed: 0, recovered: 0 }; globalThis.__cancelEmails.recovered += 1; }
`;
const fakeAdminModule = `
export function getAdminClient() { return globalThis.__cancelAdmin; }
`;
// Guard-v3 doubles (see the header note). The stripeMode fake keeps
// the module's PURE functions verbatim from src/lib/stripeMode.js and
// replaces only getStripe(), which returns the hybrid client the
// test installs on globalThis.__cancelStripe. The entitlement fake
// replaces applyBoundCheckoutGrant with a mode-switched double.
const fakeStripeModeModule = `
export function declaredStripeMode(env) {
	const mode = String((env && env.STRIPE_MODE) || '').trim().toLowerCase();
	return mode === 'live' || mode === 'test' ? mode : null;
}
export function keyMode(secretKey) {
	if (typeof secretKey !== 'string') return null;
	if (secretKey.startsWith('sk_live_') || secretKey.startsWith('rk_live_')) return 'live';
	if (secretKey.startsWith('sk_test_') || secretKey.startsWith('rk_test_')) return 'test';
	return null;
}
export function assertKeyMatchesMode(env, secretKey) {
	const declared = declaredStripeMode(env);
	if (!declared) {
		throw new Error('Stripe mode is not declared for this environment (STRIPE_MODE). Billing is refused.');
	}
	const actual = keyMode(secretKey);
	if (!actual) {
		throw new Error('Stripe secret key has no recognizable mode prefix. Billing is refused.');
	}
	if (actual !== declared) {
		throw new Error('Stripe mode crossover refused: this environment declares "' + declared + '" but the configured key is a "' + actual + '" key.');
	}
	return declared;
}
export function getStripe() { return globalThis.__cancelStripe; }
export function assertEventMode(env, event) {
	const declared = declaredStripeMode(env);
	if (!declared) return false;
	const eventMode = event && event.livemode ? 'live' : 'test';
	return eventMode === declared;
}
export function publishableKeyForMode(env) {
	const declared = declaredStripeMode(env);
	const key = (env && env.STRIPE_PUBLISHABLE_KEY) || '';
	if (!declared || !key) return null;
	if (declared === 'live' && key.startsWith('pk_live_')) return key;
	if (declared === 'test' && key.startsWith('pk_test_')) return key;
	return null;
}
`;
globalThis.__realGrant = (await import('../src/lib/entitlement.js')).applyBoundCheckoutGrant;
const fakeEntitlementModule = `
export async function applyBoundCheckoutGrant(admin, grant) {
	const mode = globalThis.__cancelGrantMode || 'ok';
	globalThis.__cancelGrants = globalThis.__cancelGrants || [];
	globalThis.__cancelGrants.push({ userId: grant.userId, planKey: grant.planKey, mode });
	if (mode === 'fail') {
		throw new Error('synthetic bound-grant failure');
	}
	return globalThis.__realGrant(admin, grant);
}
`;
const hooks = `
const fakes = {
	'$lib/supabaseAdmin.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeAdminModule))},
	'$lib/email.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeEmailModule))},
	'$lib/stripeMode.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeStripeModeModule))},
	'$lib/entitlement.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeEntitlementModule))}
};
export async function resolve(specifier, context, nextResolve) {
	if (Object.prototype.hasOwnProperty.call(fakes, specifier)) return { url: fakes[specifier], shortCircuit: true };
	return nextResolve(specifier, context);
}
`;
register('data:text/javascript,' + encodeURIComponent(hooks));

// In-memory PostgREST-ish fake — the grace file's rig, plus two
// additions: failNextUsersUpdates injects update errors on the users
// table so behavior 4 can observe the handler's throw-and-retry
// contract, and failNextUsersSelects injects read errors on the
// users table so GPT-5 can observe the guard's fail-closed read
// contract. Both default to 0; the eight original cases never arm
// the select injector.
function makeAdmin() {
	const tables = { users: [], processed_stripe_events: [], platform_dunning_events: [], app_features: [] };
	const state = { failNextUsersUpdates: 0, failNextUsersSelects: 0 };
	function builder(table) {
		const filters = [];
		let mode = 'select', updateObj = null, insertRow = null, upsertOpts = null;
		const run = () => {
			const rows = tables[table] ?? (tables[table] = []);
			if (mode === 'insert') {
				if (table === 'processed_stripe_events' && rows.some((r) => r.event_id === insertRow.event_id)) {
					return { data: null, error: { code: '23505', message: 'duplicate key' } };
				}
				rows.push({ ...insertRow });
				return { data: null, error: null };
			}
			if (mode === 'upsert') {
				const key = upsertOpts?.onConflict;
				if (key && rows.some((r) => r[key] === insertRow[key])) {
					return { data: null, error: null };
				}
				rows.push({ ...insertRow });
				return { data: null, error: null };
			}
			const hit = rows.filter((r) => filters.every((f) => f(r)));
			if (mode === 'update') {
				if (table === 'users' && state.failNextUsersUpdates > 0) {
					state.failNextUsersUpdates -= 1;
					return { data: null, error: { message: 'synthetic users update failure' } };
				}
				for (const r of hit) Object.assign(r, updateObj);
				return { data: hit.map((r) => ({ ...r })), error: null };
			}
			return { data: hit.map((r) => ({ ...r })), error: null };
		};
		const b = {
			select() { return b; },
			insert(row) { mode = 'insert'; insertRow = row; return Promise.resolve(run()); },
			upsert(row, opts) { mode = 'upsert'; insertRow = row; upsertOpts = opts; return Promise.resolve(run()); },
			update(obj) { mode = 'update'; updateObj = obj; return b; },
			eq(c, v) { filters.push((r) => r[c] === v); return b; },
			neq(c, v) { filters.push((r) => r[c] !== v); return b; },
			is(c, v) { filters.push((r) => (r[c] ?? null) === v); return b; },
			or() { return b; },
			order() { return b; },
			limit() { return b; },
			async maybeSingle() {
				if (table === 'users' && state.failNextUsersSelects > 0) {
					state.failNextUsersSelects -= 1;
					return { data: null, error: { message: 'synthetic users select failure' } };
				}
				const { data } = run(); return { data: data[0] ?? null, error: null };
			},
			async single() {
				if (table === 'users' && state.failNextUsersSelects > 0) {
					state.failNextUsersSelects -= 1;
					return { data: null, error: { message: 'synthetic users select failure' } };
				}
				const { data } = run(); return { data: data[0] ?? null, error: null };
			},
			then(res) { res(run()); }
		};
		return b;
	}
	return { tables, state, from: (t) => builder(t) };
}

const stripe = new Stripe('sk_test_repro_fake');
// Hybrid client served by the stripeMode fake's getStripe(): the
// REAL SDK instance (so constructEventAsync verifies signatures
// exactly as production) with the subscriptions resource replaced by
// registry-backed stubs for the bound-checkout leg.
const hybridStripe = new Stripe('sk_test_repro_fake');
hybridStripe.subscriptions = {
	retrieve: async (id) => {
		const sub = (globalThis.__cancelSubs || {})[id];
		if (!sub) throw new Error('synthetic stripe: no such subscription ' + id);
		return sub;
	},
	update: async () => ({})
};
globalThis.__cancelStripe = hybridStripe;
const { POST } = await import('../src/routes/api/webhooks/stripe/+server.js');
const { studioWriteAccess, requireStudioWriteAccess } = await import('../src/lib/subscription.js');
const { buildDunningQueue } = await import('../src/lib/dunning.js');

async function deliver(event) {
	const payload = JSON.stringify(event);
	const header = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_repro_secret' });
	const request = new Request('https://miseportal.com/api/webhooks/stripe', {
		method: 'POST', headers: { 'stripe-signature': header }, body: payload
	});
	return POST({ request });
}
const DAY = 86400;
const now = Math.floor(Date.now() / 1000);
const iso = (ts) => new Date(ts * 1000).toISOString();
function freshUser(overrides = {}) {
	return {
		id: 'u1', email: 'studio@example.com', studio_name: 'Repro Studio', plan: 'studio', role: 'agency',
		stripe_customer_id: 'cus_repro', subscription_status: 'active', subscription_past_due_since: null,
		...overrides
	};
}
function setup(users = [freshUser()]) {
	globalThis.__cancelAdmin = makeAdmin();
	for (const u of users) globalThis.__cancelAdmin.tables.users.push(u);
	globalThis.__cancelEmails = { failed: 0, recovered: 0 };
	globalThis.__cancelSubs = {};
	globalThis.__cancelGrants = [];
	globalThis.__cancelGrantMode = 'ok';
	return globalThis.__cancelAdmin;
}
const deletedEvent = (id, created = now, customer = 'cus_repro') => ({
	id, type: 'customer.subscription.deleted', created,
	data: { object: { id: 'sub_repro', customer, status: 'canceled', metadata: {} } }
});
const subUpdated = (id, status, created = now) => ({
	id, type: 'customer.subscription.updated', created,
	data: { object: { id: 'sub_repro', customer: 'cus_repro', status, metadata: {}, items: { data: [{ price: { id: 'price_unknown' } }] } } }
});
// Guard-v2 helpers: an updated event for an ARBITRARY subscription,
// and a payment_failed event with an OPTIONAL subscription identity
// (absent entirely when subId is null — the legacy-payload shape).
const subUpdatedFor = (id, subId, status, created) => ({
	id, type: 'customer.subscription.updated', created,
	data: { object: { id: subId, customer: 'cus_repro', status, metadata: {}, items: { data: [{ price: { id: 'price_unknown' } }] } } }
});
const paymentFailed = (id, created, subId = null) => ({
	id, type: 'invoice.payment_failed', created,
	data: {
		object: {
			id: 'in_' + id, customer: 'cus_repro', amount_due: 4900, attempt_count: 1,
			next_payment_attempt: null, last_finalization_error: null,
			...(subId ? { subscription: subId } : {})
		}
	}
});
// Guard-v3 helpers: a payment_succeeded event with an OPTIONAL
// subscription identity, a subscription record for the hybrid
// client's retrieve stub, a bound checkout event (metadata.user_id
// set — the F-3 leg), and the establishment driver that takes a
// canceled row through the ONLY establishment path guard v3 leaves:
// the bound checkout.
const paymentSucceeded = (id, created, subId = undefined) => ({
	id, type: 'invoice.payment_succeeded', created,
	data: {
		object: {
			id: 'in_' + id, customer: 'cus_repro', amount_paid: 4900, attempt_count: 2,
			...(subId !== undefined ? { subscription: subId } : {})
		}
	}
});
function stubSubscription(id, over = {}) {
	(globalThis.__cancelSubs ??= {})[id] = {
		id, status: 'active', metadata: { plan: 'studio' },
		items: { data: [{ price: { id: 'price_unknown' } }] },
		...over
	};
}
const boundCheckout = (id, created, subId = 'sub_new') => ({
	id, type: 'checkout.session.completed', created,
	data: {
		object: {
			id: 'cs_' + id, customer: 'cus_repro', subscription: subId,
			metadata: { user_id: 'u1', email: 'studio@example.com', plan: 'studio' },
			customer_details: { email: 'studio@example.com' }
		}
	}
});
async function establishResubscription(created = now + 120) {
	stubSubscription('sub_new', { status: 'active' });
	globalThis.__cancelGrantMode = 'ok';
	const res = await deliver(boundCheckout('evt_resub_' + created, created));
	assert.equal(res.status, 200, 'the bound checkout establishing the resubscription succeeds');
	return res;
}

describe('Cancellation journey — behavioral coverage (pre-merge item (f))', () => {
	it('1. ACCESS ENDS through the entitlement path after deletion', async () => {
		const admin = setup();
		assert.equal(studioWriteAccess(admin.tables.users[0]).allowed, true, 'precondition: active studio has write access');
		const res = await deliver(deletedEvent('evt_c1'));
		assert.equal(res.status, 200);
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'canceled');
		assert.equal(row.plan, 'none');
		assert.equal(row.subscription_past_due_since, null);
		const access = studioWriteAccess(row);
		assert.equal(access.allowed, false, 'the access policy itself denies the canceled studio');
		assert.equal(access.status, 'canceled');
		const gate = requireStudioWriteAccess(row, (status, data) => ({ status, data }));
		assert.equal(gate?.status, 403, 'the write-action gate the routes call returns 403');
	});

	it('2a. ORDERING: a late subscription.updated (created before deletion, delivered after) does not resurrect plan or access', async () => {
		const admin = setup();
		assert.equal((await deliver(deletedEvent('evt_c2a', now))).status, 200);
		// Stale event: created an hour BEFORE the deletion, delivered after it.
		const res = await deliver(subUpdated('evt_c2b', 'active', now - 3600));
		assert.equal(res.status, 200);
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'canceled', 'canceled state survives the stale update');
		assert.equal(row.plan, 'none', 'plan is not resurrected');
		assert.equal(studioWriteAccess(row).allowed, false, 'write access is not resurrected');
	});

	it('2b. ORDERING: a late UNBOUND checkout.session.completed after deletion writes nothing and resurrects nothing', async () => {
		const admin = setup();
		assert.equal((await deliver(deletedEvent('evt_c3a'))).status, 200);
		const before = JSON.stringify(admin.tables.users);
		const ev = {
			id: 'evt_c3b', type: 'checkout.session.completed', created: now,
			data: { object: { id: 'cs_late', customer: 'cus_repro', subscription: null, metadata: { email: 'studio@example.com', plan: 'studio' }, customer_details: { email: 'studio@example.com' } } }
		};
		assert.equal((await deliver(ev)).status, 200);
		assert.equal(JSON.stringify(admin.tables.users), before, 'containment path: zero user writes');
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'canceled');
		assert.equal(row.plan, 'none');
		assert.equal(studioWriteAccess(row).allowed, false);
	});

	it('3. UNKNOWN CUSTOMER: deletion for an unresolvable customer returns 200 with zero user writes and no throw', async () => {
		const admin = setup();
		const before = JSON.stringify(admin.tables.users);
		const res = await deliver(deletedEvent('evt_c4', now, 'cus_ghost'));
		assert.equal(res.status, 200, 'no throw, no 500 — the delivery is acknowledged');
		assert.equal(JSON.stringify(admin.tables.users), before, 'no user row created or modified');
		assert.equal(admin.tables.users.length, 1);
		assert.equal(admin.tables.platform_dunning_events.length, 0, 'no ledger writes');
		// The processed-event claim is the handler's own bookkeeping
		// (claim-after idempotency), not a user write: exactly one row
		// proves the delivery was processed, not dropped.
		assert.equal(admin.tables.processed_stripe_events.filter((r) => r.event_id === 'evt_c4').length, 1);
	});

	it('4. FAILURE SEMANTICS: a failing users update returns non-200; the redelivery lands canceled exactly once', async () => {
		const admin = setup();
		admin.state.failNextUsersUpdates = 1;
		const ev = deletedEvent('evt_c5');
		const failed = await deliver(ev);
		assert.notEqual(failed.status, 200, 'the handler fails the webhook so Stripe retries');
		assert.equal(failed.status, 500);
		const rowAfterFailure = admin.tables.users[0];
		assert.equal(rowAfterFailure.subscription_status, 'active', 'no partial cancellation was recorded');
		assert.equal(rowAfterFailure.plan, 'studio');
		assert.equal(
			admin.tables.processed_stripe_events.filter((r) => r.event_id === 'evt_c5').length, 0,
			'the failed delivery was never claimed (claim-after), so the retry is not swallowed'
		);
		const retried = await deliver(ev);
		assert.equal(retried.status, 200);
		const landed = JSON.stringify(admin.tables.users[0]);
		assert.equal(admin.tables.users[0].subscription_status, 'canceled');
		assert.equal(admin.tables.users[0].plan, 'none');
		const third = await deliver(ev);
		assert.equal(third.status, 200);
		assert.equal(JSON.stringify(admin.tables.users[0]), landed, 'a further redelivery changes nothing');
		assert.equal(
			admin.tables.processed_stripe_events.filter((r) => r.event_id === 'evt_c5').length, 1,
			'the event is claimed exactly once across all deliveries'
		);
	});

	it('5. SWEEP HYGIENE: the dunning selection no longer picks up the canceled user', async () => {
		const stillPastDue = freshUser({
			id: 'u2', email: 'other@example.com', studio_name: 'Other Studio', plan: 'solo',
			stripe_customer_id: 'cus_other', subscription_status: 'past_due', subscription_past_due_since: iso(now - 2 * DAY)
		});
		const admin = setup([
			freshUser({ subscription_status: 'past_due', subscription_past_due_since: iso(now - 3 * DAY) }),
			stillPastDue
		]);
		// The selection the admin dunning page performs (role + status
		// predicate), composed with the real queue builder.
		const selectQueue = async () => {
			const { data: pastDue } = await admin
				.from('users')
				.select('id, email, studio_name, plan, subscription_past_due_since')
				.eq('role', 'agency')
				.eq('subscription_status', 'past_due');
			return buildDunningQueue(
				(pastDue || []).map((u) => ({ id: u.id, name: u.studio_name || u.email, email: u.email, plan: u.plan, pastDueSince: u.subscription_past_due_since })),
				admin.tables.platform_dunning_events
			);
		};
		assert.deepEqual((await selectQueue()).map((q) => q.id).sort(), ['u1', 'u2'], 'precondition: both past-due studios are in the queue');
		assert.equal((await deliver(deletedEvent('evt_c6'))).status, 200);
		const queue = await selectQueue();
		assert.deepEqual(queue.map((q) => q.id), ['u2'], 'the canceled studio is gone from the dunning queue; the genuinely past-due studio remains');
	});
});

describe('RE-SUBSCRIPTION (the ordering guard must not over-block)', () => {
	it('2d. a genuine re-subscription — established by bound checkout, the only establishment path — restores access legitimately', async () => {
		const admin = setup();
		assert.equal((await deliver(deletedEvent('evt_c8a', now))).status, 200);
		const canceled = admin.tables.users[0];
		assert.equal(canceled.subscription_status, 'canceled');
		assert.equal(canceled.canceled_at, iso(now), 'the deletion stamps the cancellation time (migration 065)');
		assert.equal(canceled.stripe_subscription_id, 'sub_repro', 'the deletion records which subscription ended');
		assert.equal(studioWriteAccess(canceled).allowed, false, 'precondition: canceled studio has no write access');
		// The customer subscribes again. CONSTRUCTION RE-BASED under
		// guard v3 (GPT2-9): this case previously established the new
		// subscription by delivering a subscription.updated for
		// sub_new — the exact mechanism GPT2-9 revoked (a sync event
		// can no longer establish a subscription; GPT2-9's case
		// proves that same event is now stale). Establishment is the
		// bound checkout, driven here through the rig's Stripe /
		// entitlement doubles: the grant lands, then the stamp
		// clears (GPT2-8 ordering). The case's subject is preserved:
		// the guard must not over-block a genuine re-subscription —
		// a naive "skip when canceled" guard would strand this
		// studio.
		await establishResubscription(now + 120);
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'active', 'the bound grant applied the live subscription status');
		assert.equal(row.plan, 'studio', 'the bound grant applied the purchased plan');
		assert.equal(row.canceled_at, null, 'the cancellation stamp is cleared by the genuine re-subscription');
		assert.equal(row.stripe_subscription_id, 'sub_new', 'the row now belongs to the new subscription');
		assert.equal(studioWriteAccess(row).allowed, true, 'write access is legitimately restored');
		// And the established subscription's own lifecycle events
		// sync normally from here — the guard does not over-block
		// the subscription the checkout established:
		assert.equal((await deliver(subUpdatedFor('evt_c8c', 'sub_new', 'past_due', now + 180))).status, 200);
		const after = admin.tables.users[0];
		assert.equal(after.subscription_status, 'past_due', "the established subscription's own events sync");
		assert.equal(after.stripe_subscription_id, 'sub_new');
	});
});

describe('ADJACENT (same root-cause family, recorded as evidence for the finding)', () => {
	it('2c. a late invoice.payment_failed (created before deletion, delivered after) does not resurrect the canceled user into the dunning population', async () => {
		const admin = setup();
		assert.equal((await deliver(deletedEvent('evt_c7a', now))).status, 200);
		const failedEv = {
			id: 'evt_c7b', type: 'invoice.payment_failed', created: now - 3600,
			data: { object: { id: 'in_late', customer: 'cus_repro', amount_due: 4900, attempt_count: 1, next_payment_attempt: null, last_finalization_error: null } }
		};
		assert.equal((await deliver(failedEv)).status, 200);
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'canceled', 'canceled state survives the stale failure event');
		assert.equal(row.subscription_past_due_since, null, 'no new grace clock is stamped');
		assert.equal(studioWriteAccess(row).allowed, false, 'write access is not resurrected via the past_due grace window');
	});
});

// ----------------------------------------------------------------
// GUARD V2 — the six event-ordering weaknesses GPT's isolated tests
// of the v1 guard exposed (2026-12-17), one case per parent ruling.
// The eight cases above are unchanged; these pin the new rules:
//   GPT-1 different-subscription event OLDER than the cancellation
//         is stale, never a resubscription.
//   GPT-2 after a resubscription, late events for the OLD
//         subscription never sync over the live one.
//   GPT-3 a LATER event for the canceled subscription itself
//         syncs (Stripe-side reactivation is real); syncing a
//         non-canceled status clears canceled_at.
//   GPT-4 an identity-less event while canceled_at is set is
//         stale at any age; with no stamp it syncs as before.
//   GPT-5 a guard-read failure fails CLOSED: non-200, zero state
//         change, redelivery succeeds once reads recover.
//   GPT-6 subscription.deleted checks authority: a deletion for a
//         superseded subscription is ignored, and an older
//         deletion never moves the stamp backward.
describe('GUARD V2 — GPT event-ordering cases (2026-12-17)', () => {
	it('GPT-1. an OLDER event for a DIFFERENT subscription is stale, not a resubscription', async () => {
		const admin = setup();
		assert.equal((await deliver(deletedEvent('evt_g1a', now))).status, 200);
		const canceledRow = JSON.stringify(admin.tables.users[0]);
		// A different subscription's update, created an hour BEFORE
		// the cancellation: v1 decided 'resubscribe' on identity
		// alone and would have cleared the stamp and synced.
		const res = await deliver(subUpdatedFor('evt_g1b', 'sub_other', 'active', now - 3600));
		assert.equal(res.status, 200);
		assert.equal(JSON.stringify(admin.tables.users[0]), canceledRow, 'the stale different-subscription update changed nothing');
		// Same for a different subscription's payment failure.
		const res2 = await deliver(paymentFailed('evt_g1c', now - 3600, 'sub_other'));
		assert.equal(res2.status, 200);
		const row = admin.tables.users[0];
		assert.equal(JSON.stringify(row), canceledRow, 'the stale different-subscription failure changed nothing');
		assert.equal(row.subscription_status, 'canceled');
		assert.equal(row.canceled_at, iso(now), 'the cancellation stamp is untouched');
		assert.equal(row.stripe_subscription_id, 'sub_repro', 'the row still belongs to the canceled subscription');
		assert.equal(globalThis.__cancelEmails.failed, 0, 'no dunning notice fired');
		assert.equal(studioWriteAccess(row).allowed, false);
	});

	it('GPT-2. after a resubscription, late events for the OLD subscription do not sync over the live one', async () => {
		const admin = setup();
		assert.equal((await deliver(deletedEvent('evt_g2a', now))).status, 200);
		// Genuine resubscription, established the only way guard v3
		// leaves (GPT2-9): the bound checkout — the grant lands and
		// the stamp clears. (This case previously established via a
		// subscription.updated for sub_new; that classification is
		// exactly what GPT2-9 revoked, so the setup now uses the
		// establishment path. The case's subject and assertions are
		// unchanged.)
		await establishResubscription(now + 120);
		const live = admin.tables.users[0];
		assert.equal(live.subscription_status, 'active');
		assert.equal(live.stripe_subscription_id, 'sub_new');
		assert.equal(live.canceled_at, null);
		// NOW a late event for the OLD subscription arrives, created
		// between the cancellation and the resubscription. There is
		// no cancellation stamp anymore, so v1 synced it — flipping
		// the row to past_due and re-pointing it at the dead sub.
		const res = await deliver(subUpdatedFor('evt_g2c', 'sub_repro', 'past_due', now + 60));
		assert.equal(res.status, 200);
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'active', 'the live subscription state is not overwritten by the old one');
		assert.equal(row.stripe_subscription_id, 'sub_new', 'the row still belongs to the live subscription');
		assert.equal(row.subscription_past_due_since, null, 'no grace clock from the old subscription');
		assert.equal(studioWriteAccess(row).allowed, true, 'write access survives');
		// And a late payment failure for the old subscription:
		// no flip, no notice, no dunning ledger row.
		const res2 = await deliver(paymentFailed('evt_g2d', now + 60, 'sub_repro'));
		assert.equal(res2.status, 200);
		assert.equal(admin.tables.users[0].subscription_status, 'active');
		assert.equal(admin.tables.users[0].subscription_past_due_since, null);
		assert.equal(globalThis.__cancelEmails.failed, 0, 'no dunning notice for the superseded subscription');
		assert.equal(admin.tables.platform_dunning_events.length, 0, 'no dunning ledger rows for the superseded subscription');
	});

	it('GPT-3. a LATER event for the canceled subscription itself syncs; a non-canceled status clears the stamp', async () => {
		const admin = setup();
		assert.equal((await deliver(deletedEvent('evt_g3a', now))).status, 200);
		assert.equal(studioWriteAccess(admin.tables.users[0]).allowed, false, 'precondition: canceled studio has no write access');
		// The deleted subscription's own final status report, created
		// after the deletion: syncs (it agrees with the row) and the
		// stamp is RETAINED — nothing was reactivated.
		assert.equal((await deliver(subUpdated('evt_g3b', 'canceled', now + 60))).status, 200);
		let row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'canceled');
		assert.equal(row.canceled_at, iso(now), 'a canceled final report leaves the stamp in place');
		// A Stripe-side reactivation of the SAME subscription: a
		// later update reporting it active again. Stripe is the
		// source of truth for this subscription's lifecycle, so the
		// event syncs — and the stamp clears so ordering against
		// this subscription stays coherent from here on.
		assert.equal((await deliver(subUpdated('evt_g3c', 'active', now + 120))).status, 200);
		row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'active', 'the reactivation syncs');
		assert.equal(row.canceled_at, null, 'syncing a non-canceled status clears the cancellation stamp');
		assert.equal(row.stripe_subscription_id, 'sub_repro', 'still the same subscription');
		assert.equal(studioWriteAccess(row).allowed, true, 'write access follows the reactivated subscription');
	});

	it('GPT-4. an identity-less event while canceled_at is set is stale at any age; with no stamp it syncs as before', async () => {
		const admin = setup();
		// No stamp yet: an identity-less payment failure syncs
		// exactly as it always has (the legacy-payload path).
		assert.equal((await deliver(paymentFailed('evt_g4a', now - 100))).status, 200);
		let row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'past_due', 'identity-less failure syncs on a live row');
		assert.equal(globalThis.__cancelEmails.failed, 1, 'the dunning notice fired for the live episode');
		// Cancel, then deliver an identity-less failure created
		// AFTER the cancellation. It cannot be proven to belong to
		// a post-cancellation subscription, so v2 fails closed:
		// stale — no flip, no clock, no second notice.
		assert.equal((await deliver(deletedEvent('evt_g4b', now))).status, 200);
		assert.equal((await deliver(paymentFailed('evt_g4c', now + 120))).status, 200);
		row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'canceled', 'the identity-less event did not resurrect the row');
		assert.equal(row.subscription_past_due_since, null, 'no new grace clock');
		assert.equal(globalThis.__cancelEmails.failed, 1, 'no second dunning notice');
		assert.equal(studioWriteAccess(row).allowed, false);
	});

	it('GPT-5. a guard-read failure fails CLOSED: non-200, zero state change, redelivery lands once reads recover', async () => {
		const admin = setup();
		const before = JSON.stringify(admin.tables.users);
		admin.state.failNextUsersSelects = 1;
		const failed = await deliver(subUpdated('evt_g5a', 'past_due', now));
		assert.equal(failed.status, 500, 'the handler fails the webhook so Stripe retries — no unguarded sync');
		assert.equal(JSON.stringify(admin.tables.users), before, 'zero state change on the failed delivery');
		assert.equal(
			admin.tables.processed_stripe_events.filter((r) => r.event_id === 'evt_g5a').length, 0,
			'the failed delivery was never claimed'
		);
		const retried = await deliver(subUpdated('evt_g5a', 'past_due', now));
		assert.equal(retried.status, 200, 'the redelivery succeeds once reads recover');
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'past_due', 'the retried event syncs normally');
		assert.ok(row.subscription_past_due_since, 'the grace clock is stamped by the retried event');
	});

	it('GPT-6. subscription.deleted checks authority: superseded-subscription deletions are ignored and the stamp never moves backward', async () => {
		// Phase A: the row belongs to a live NEW subscription; a
		// late deletion of the OLD subscription must not cancel it.
		const adminA = setup([freshUser({ stripe_subscription_id: 'sub_new' })]);
		const resA = await deliver(deletedEvent('evt_g6a', now));
		assert.equal(resA.status, 200, 'the delivery is acknowledged');
		const rowA = adminA.tables.users[0];
		assert.equal(rowA.subscription_status, 'active', 'the live subscription is not canceled by the old one\u2019s deletion');
		assert.equal(rowA.plan, 'studio');
		assert.equal(rowA.canceled_at ?? null, null, 'no cancellation stamp from a superseded deletion');
		assert.equal(rowA.stripe_subscription_id, 'sub_new');
		assert.equal(studioWriteAccess(rowA).allowed, true);
		// Phase B: a cancellation is on record at T+3600; a deletion
		// for the same subscription created EARLIER (T) arrives late
		// and must not move the stamp backward.
		const admin = setup();
		assert.equal((await deliver(deletedEvent('evt_g6b', now + 3600))).status, 200);
		assert.equal(admin.tables.users[0].canceled_at, iso(now + 3600));
		assert.equal((await deliver(deletedEvent('evt_g6c', now))).status, 200);
		const row = admin.tables.users[0];
		assert.equal(row.canceled_at, iso(now + 3600), 'the stamp never moves backward');
		assert.equal(row.subscription_status, 'canceled');
		assert.equal(studioWriteAccess(row).allowed, false);
	});
});

// ---------------------------------------------------------------------------
// GUARD V3 — GPT residual findings, items 6–9 (2026-12-17). GPT2-9
// tightens the resubscribe classification (checkout-only), GPT2-6
// brings invoice.payment_succeeded under the guard, GPT2-7 makes the
// sync/cancellation writes conditional on the guard-read state, and
// GPT2-8 reorders the bound-checkout stamp clear after the grant.
// Cases 2d and GPT-2 above were re-based onto the bound-checkout
// establishment path (see their in-case notes); GPT-1 needed no
// change (its different-subscription events predate the cancellation
// and are stale under both the v2 and v3 rules).
// ---------------------------------------------------------------------------

// Wraps the admin fake so the FIRST users read (the guard/authority
// read in both branches under test) returns its snapshot and THEN a
// concurrent write lands on the row — the read/check/write interleave
// GPT2-7 hardens against. The fake maps read rows to copies, so the
// handler keeps deciding from the pre-mutation snapshot while its
// conditional write is evaluated against the mutated row.
function armInterleave(admin, mutate) {
	const origFrom = admin.from.bind(admin);
	let armed = true;
	admin.from = (t) => {
		const b = origFrom(t);
		if (t === 'users' && armed) {
			const ms = b.maybeSingle.bind(b);
			b.maybeSingle = async () => {
				const r = await ms();
				if (armed && r && !r.error && r.data) {
					armed = false;
					mutate(admin.tables.users[0]);
				}
				return r;
			};
		}
		return b;
	};
}

describe('GUARD V3 — GPT residual findings (2026-12-17)', () => {
	it('GPT2-9. a different-subscription SYNC event created AFTER the cancellation is stale — sync events never establish subscriptions', async () => {
		const admin = setup();
		assert.equal((await deliver(deletedEvent('evt_h9a', now))).status, 200);
		const before = JSON.stringify(admin.tables.users[0]);
		// A different subscription's updated, created an hour AFTER
		// the cancellation: under the pre-tightening rule this was a
		// 'resubscribe' — it cleared the stamp and synced. An old
		// subscription can generate new events indefinitely, so the
		// timestamp proves nothing; only a bound checkout (GPT2-8 /
		// 2d) establishes.
		assert.equal((await deliver(subUpdatedFor('evt_h9b', 'sub_other', 'active', now + 3600))).status, 200);
		assert.equal(JSON.stringify(admin.tables.users[0]), before, 'a post-cancellation sync event for another subscription changes nothing');
		// Same for a different subscription's payment failure created
		// after the cancellation: no flip, no notice, no ledger row.
		assert.equal((await deliver(paymentFailed('evt_h9c', now + 3600, 'sub_other'))).status, 200);
		const row = admin.tables.users[0];
		assert.equal(JSON.stringify(row), before);
		assert.equal(row.canceled_at, iso(now), 'the stamp is intact');
		assert.equal(globalThis.__cancelEmails.failed, 0, 'no dunning notice fired');
		assert.equal(admin.tables.platform_dunning_events.length, 0, 'no dunning ledger rows');
		assert.equal(studioWriteAccess(row).allowed, false, 'access stays ended');
	});

	it('GPT2-6. invoice.payment_succeeded is bound to the recorded subscription — superseded and identity-less events cannot flip state', async () => {
		// (a) A recovery success for a SUPERSEDED subscription must
		// not flip the row: the CURRENT subscription (sub_new) is
		// still past_due, and the old one's late success says
		// nothing about it.
		const adminA = setup([freshUser({ subscription_status: 'past_due', subscription_past_due_since: iso(now - DAY), stripe_subscription_id: 'sub_new' })]);
		assert.equal((await deliver(paymentSucceeded('evt_h6a', now, 'sub_repro'))).status, 200);
		const rowA = adminA.tables.users[0];
		assert.equal(rowA.subscription_status, 'past_due', 'the superseded subscription’s success does not flip the row');
		assert.equal(rowA.subscription_past_due_since, iso(now - DAY), 'the grace clock is untouched');
		assert.equal(globalThis.__cancelEmails.recovered, 0, 'no recovery email for a payment on another subscription');
		assert.equal(adminA.tables.platform_dunning_events.length, 0, 'no dunning ledger row');
		// (b) The legitimate current subscription's success still
		// recovers exactly as before: flip, clock clear, one
		// recovery email, one ledger row.
		const adminB = setup([freshUser({ subscription_status: 'past_due', subscription_past_due_since: iso(now - DAY), stripe_subscription_id: 'sub_new' })]);
		assert.equal((await deliver(paymentSucceeded('evt_h6b', now, 'sub_new'))).status, 200);
		const rowB = adminB.tables.users[0];
		assert.equal(rowB.subscription_status, 'active', 'the current subscription’s success flips the row');
		assert.equal(rowB.subscription_past_due_since, null, 'the grace clock clears');
		assert.equal(globalThis.__cancelEmails.recovered, 1, 'the recovery email fires once');
		assert.equal(adminB.tables.platform_dunning_events.length, 1, 'the recovery is recorded in the dunning ledger');
		// (c) An identity-less success against a CANCELED row is
		// stale (the GPT-4 rule, extended to this branch): nothing
		// flips, nothing is recorded, nothing is sent.
		const adminC = setup();
		assert.equal((await deliver(deletedEvent('evt_h6c0', now))).status, 200);
		const beforeC = JSON.stringify(adminC.tables.users[0]);
		assert.equal((await deliver(paymentSucceeded('evt_h6c', now + 60))).status, 200);
		assert.equal(JSON.stringify(adminC.tables.users[0]), beforeC, 'the canceled row is untouched');
		assert.equal(globalThis.__cancelEmails.recovered, 0);
		assert.equal(adminC.tables.platform_dunning_events.length, 0);
	});

	it('GPT2-7. sync and cancellation writes are conditional on the guard-read state — a concurrent change supersedes instead of being overwritten', async () => {
		// (a) subscription.updated: the guard read sees a live row;
		// a concurrent deletion lands before the sync write. The
		// conditional update matches zero rows and the event is
		// dropped (200) WITHOUT overwriting the cancellation.
		const adminA = setup([freshUser({ stripe_subscription_id: 'sub_repro' })]);
		armInterleave(adminA, (row) => {
			row.subscription_status = 'canceled';
			row.plan = 'none';
			row.subscription_past_due_since = null;
			row.canceled_at = iso(now + 10);
			row.stripe_subscription_id = 'sub_repro';
		});
		const resA = await deliver(subUpdated('evt_h7a', 'past_due', now));
		assert.equal(resA.status, 200, 'a superseded sync is dropped, not failed');
		const rowA = adminA.tables.users[0];
		assert.equal(rowA.subscription_status, 'canceled', 'the concurrent cancellation was not overwritten by the stale sync');
		assert.equal(rowA.plan, 'none');
		assert.equal(rowA.canceled_at, iso(now + 10), 'the concurrent stamp stands');
		assert.equal(studioWriteAccess(rowA).allowed, false);
		// (b) subscription.deleted: the authority read sees a live
		// row; a NEWER deletion lands first. This (older) deletion's
		// conditional write matches zero rows and the webhook FAILS
		// (this branch's contract: a cancellation that did not land
		// must not return 200). On redelivery, the authority check
		// sees the newer stamp and ignores the event — the stamp
		// never moves backward.
		const adminB = setup([freshUser({ stripe_subscription_id: 'sub_repro' })]);
		armInterleave(adminB, (row) => {
			row.subscription_status = 'canceled';
			row.plan = 'none';
			row.subscription_past_due_since = null;
			row.canceled_at = iso(now + 3600);
			row.stripe_subscription_id = 'sub_repro';
		});
		const ev = deletedEvent('evt_h7b', now);
		assert.equal((await deliver(ev)).status, 500, 'the superseded cancellation write fails the webhook so Stripe retries');
		assert.equal(adminB.tables.users[0].canceled_at, iso(now + 3600), 'the newer stamp was not moved backward by the superseded write');
		assert.equal((await deliver(ev)).status, 200, 'the redelivery is acknowledged');
		const rowB = adminB.tables.users[0];
		assert.equal(rowB.canceled_at, iso(now + 3600), 'authority check: the older deletion is ignored on redelivery');
		assert.equal(rowB.subscription_status, 'canceled');
		assert.equal(studioWriteAccess(rowB).allowed, false);
	});

	it('GPT2-8. the bound-checkout stamp clears only AFTER the grant succeeds — a failed grant leaves the cancellation intact', async () => {
		// Success path: grant lands, then the stamp clears and the
		// new subscription is adopted.
		const adminA = setup();
		assert.equal((await deliver(deletedEvent('evt_h8a', now))).status, 200);
		stubSubscription('sub_new', { status: 'active' });
		assert.equal((await deliver(boundCheckout('evt_h8b', now + 120))).status, 200);
		assert.equal(globalThis.__cancelGrants.length, 1, 'the grant ran');
		const rowA = adminA.tables.users[0];
		assert.equal(rowA.plan, 'studio', 'the grant applied the purchased plan');
		assert.equal(rowA.subscription_status, 'active');
		assert.equal(rowA.canceled_at, null, 'the stamp cleared after the successful grant');
		assert.equal(rowA.stripe_subscription_id, 'sub_new', 'the new subscription is adopted');
		assert.equal(studioWriteAccess(rowA).allowed, true, 'access is restored by the granted checkout');
		// Failure path: the grant throws. Under the old ordering the
		// stamp was already cleared at this point — the row was left
		// unstamped but ungranted. Now the cancellation state is
		// byte-identical to its pre-checkout state, and the
		// redelivery (grant healthy) completes the leg.
		const adminB = setup();
		assert.equal((await deliver(deletedEvent('evt_h8c', now))).status, 200);
		stubSubscription('sub_new', { status: 'active' });
		globalThis.__cancelGrantMode = 'fail';
		const beforeB = JSON.stringify(adminB.tables.users[0]);
		assert.equal((await deliver(boundCheckout('evt_h8d', now + 120))).status, 500, 'a failed grant fails the webhook');
		const rowB = adminB.tables.users[0];
		assert.equal(JSON.stringify(rowB), beforeB, 'the failed grant leaves the cancellation state intact');
		assert.equal(rowB.canceled_at, iso(now), 'the stamp survives the failed grant');
		assert.equal(rowB.stripe_subscription_id, 'sub_repro', 'the old subscription id survives');
		assert.equal(studioWriteAccess(rowB).allowed, false, 'no access from a failed grant');
		globalThis.__cancelGrantMode = 'ok';
		assert.equal((await deliver(boundCheckout('evt_h8d', now + 120))).status, 200, 'the redelivery completes once the grant succeeds');
		const rowB2 = adminB.tables.users[0];
		assert.equal(rowB2.canceled_at, null);
		assert.equal(rowB2.stripe_subscription_id, 'sub_new');
		assert.equal(rowB2.plan, 'studio');
		assert.equal(studioWriteAccess(rowB2).allowed, true);
	});
});

describe('F-3 bound checkout with real entitlement writer', () => {
 it('preserves the cancellation when the bound email differs', async () => {
  const admin = setup([freshUser({ email: 'other@example.com' })]);
  await deliver(deletedEvent('evt_reject_cancel'));
  const before = structuredClone(admin.tables.users);
  stubSubscription('sub_new');
  await deliver(boundCheckout('evt_reject', now + 60));
  assert.deepEqual(admin.tables.users, before);
 });
 it('never grants over a cancellation committed after the guard read', async () => {
  const admin = setup([freshUser({ stripe_subscription_id: 'sub_repro' })]);
  stubSubscription('sub_repro');
  armInterleave(admin, row => Object.assign(row, {
   canceled_at: iso(now+1), subscription_status:'canceled', plan:null
  }));
  const event = boundCheckout('evt_race', now, 'sub_repro');
  const response = await deliver(event);
  const row = admin.tables.users[0];
  assert.equal(row.subscription_status, 'canceled');
  assert.equal(row.plan, null);
  assert.equal(response.status, 500);
  assert.equal((await deliver(event)).status, 200);
  assert.equal(row.plan, null);
 });
 it('ignores a terminal checkout from a superseded subscription', async () => {
  const admin = setup([freshUser({stripe_subscription_id:'sub_new'})]);
  const before = structuredClone(admin.tables.users);
  stubSubscription('sub_old',{status:'canceled'});
  assert.equal((await deliver(boundCheckout('evt_terminal',now,'sub_old'))).status,200);
  assert.deepEqual(admin.tables.users,before);
 });
 it('records the subscription on first checkout and ignores its stale replay after cancellation', async () => {
  const admin = setup([freshUser({plan:null, subscription_status:null})]);
  stubSubscription('sub_repro');
  assert.equal((await deliver(boundCheckout('evt_first', now, 'sub_repro'))).status,200);
  const row = admin.tables.users[0];
  assert.equal(row.stripe_subscription_id, 'sub_repro');
  assert.equal(row.plan, 'studio');
  await deliver(deletedEvent('evt_first_cancel',now+1));
  const before = structuredClone(row);
  assert.equal((await deliver(boundCheckout('evt_old', now, 'sub_repro'))).status,200);
  assert.deepEqual(row,before);
 });
});
for(const kind of ['failed','succeeded']) it('QA '+kind,async()=>{
 const admin=setup([freshUser({stripe_subscription_id:'sub_repro',subscription_status:kind==='failed'?'active':'past_due'})]);
 armInterleave(admin,row=>Object.assign(row,{stripe_subscription_id:'sub_new'}));
 const response=await deliver((kind==='failed'?paymentFailed:paymentSucceeded)('evt_'+kind,now,'sub_repro'));
 const row=admin.tables.users[0];
 console.log(kind,response.status,row.stripe_subscription_id,row.subscription_status,globalThis.__cancelEmails);
 assert.equal(row.subscription_status,kind==='failed'?'active':'past_due');
});
it('QA delayed checkout',async()=>{
 const admin=setup(); stubSubscription('sub_repro');stubSubscription('sub_new');
 await deliver(boundCheckout('evt_newer',now,'sub_new'));
 await deliver(boundCheckout('evt_older',now-60,'sub_repro'));
 assert.equal(admin.tables.users[0].stripe_subscription_id,'sub_new');
});
it('extra missing bound',async()=>{
 const a=setup([]);stubSubscription('sub_new');const e=boundCheckout('evt_missing',now);
 assert.equal((await deliver(e)).status,500);assert.equal(a.tables.users.length,0);
 a.tables.users.push(freshUser()); assert.equal((await deliver(e)).status,200);assert.equal(a.tables.users[0].stripe_subscription_id,'sub_new');
});
it('extra replacement',async()=>{
 const a=setup([freshUser({stripe_subscription_id:'sub_repro'})]);stubSubscription('sub_new');
 const e=boundCheckout('evt_next',now+1);
 assert.equal((await deliver(e)).status,500);assert.equal(a.tables.users[0].stripe_subscription_id,'sub_repro');
 assert.equal((await deliver(deletedEvent('evt_cancel',now))).status,200);
 assert.equal((await deliver(e)).status,200);assert.equal(a.tables.users[0].stripe_subscription_id,'sub_new');
});
for(const kind of ['failed','updated','deleted'])it('extra absent race '+kind,async()=>{
 const a=setup([]); const orig=a.from.bind(a);let armed=true;
 a.from=t=>{const b=orig(t);if(t==='users'&&armed){const ms=b.maybeSingle.bind(b);b.maybeSingle=async()=>{const r=await ms();if(armed&&!r.data){armed=false;a.tables.users.push(freshUser({stripe_subscription_id:kind==='failed'?null:'sub_new'}));}return r;};}return b;};
 const e=kind==='failed'?paymentFailed('evt_f',now,'sub_old'):kind==='updated'?subUpdated('evt_u','past_due'):deletedEvent('evt_d');
 const resp=await deliver(e);const row=a.tables.users[0];console.log('observed',kind,resp.status,row.subscription_status,row.stripe_subscription_id,globalThis.__cancelEmails);
 assert.equal(row.subscription_status,'active');
});
it('grace race',async()=>{
 const a=setup([freshUser({stripe_subscription_id:'sub_repro'})]);const orig=a.from.bind(a);
 a.from=t=>{const b=orig(t);const u=b.update.bind(b);b.update=o=>{if(t==='users'&&o.subscription_past_due_since)Object.assign(a.tables.users[0],{stripe_subscription_id:'sub_new',subscription_status:'past_due',subscription_past_due_since:null});return u(o)};return b};
 const r=await deliver(subUpdated('evt_grace','past_due',now-86400));assert.equal(r.status,200);assert.equal(a.tables.users[0].subscription_past_due_since,null);
});

describe('MER-024 operator reconciliation', () => {
	it('keeps one unmatched claim per event, even on duplicate delivery, without customer data', async () => {
		const admin = setup([]);
		const events = [
			deletedEvent('evt_unlinked_delete'), subUpdated('evt_unlinked_update', 'active'),
			paymentFailed('evt_unlinked_failed', now, 'sub_repro'),
			paymentSucceeded('evt_unlinked_paid', now, 'sub_repro')
		];
		for (const event of events) {
			assert.equal((await deliver(event)).status, 200);
			assert.equal((await deliver(event)).status, 200);
		}
		assert.deepEqual(admin.tables.processed_stripe_events,
			events.map(e => ({ event_id: e.id, type: 'unmatched:' + e.type })));
		assert.deepEqual(admin.tables.users, []);
		assert.deepEqual(globalThis.__cancelEmails, { failed: 0, recovered: 0 });
	});
	it('retries a failed unmatched record and applies cancellation only after the link is restored', async () => {
		const admin = setup([]);
		const original = admin.from.bind(admin);
		admin.from = table => table === 'processed_stripe_events'
			? { insert: async () => ({ error: { code: 'unavailable' } }) } : original(table);
		const event = deletedEvent('evt_restore_link');
		assert.equal((await deliver(event)).status, 500);
		admin.from = original;
		assert.equal((await deliver(event)).status, 200);
		admin.tables.users.push(freshUser({ stripe_subscription_id: 'sub_repro' }));
		assert.equal((await deliver(event)).status, 200);
		assert.equal(admin.tables.users[0].subscription_status, 'canceled');
		assert.equal(admin.tables.processed_stripe_events.length, 1);
	});
	it('does not claim, change accounts or expose customer data on overlapping checkout', async t => {
		const admin = setup([freshUser({ stripe_subscription_id: 'sub_repro' })]);
		const before = structuredClone(admin.tables.users);
		stubSubscription('sub_new');
		const warn = t.mock.method(console, 'warn', () => {});
		const response = await deliver(boundCheckout('evt_concurrent', now + 60));
		assert.equal(response.status, 500);
		assert.deepEqual(admin.tables.processed_stripe_events, []);
		assert.deepEqual(admin.tables.users, before);
		assert.deepEqual(warn.mock.calls[0].arguments, ['billing_reconciliation',
			{ reason: 'overlapping_checkout', event: 'evt_concurrent' }]);
	});
});
