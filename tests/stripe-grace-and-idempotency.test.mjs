// ENG-12 (Finding 1) regression + A12 idempotency coverage.
//
// Part 1 drives the REAL Stripe webhook POST handler
// (src/routes/api/webhooks/stripe/+server.js) and the REAL
// studioWriteAccess (src/lib/subscription.js) against an in-memory
// admin fake, with properly signed test events — the same rig that
// reproduced the grace-period race on 2026-11-30, extended:
//   ORDER A  payment_failed first (was already correct)
//   ORDER B  subscription.updated first (THE DEFECT: the grace clock
//            was never stamped; after the fix the missing timestamp
//            is initialized without resetting an existing one)
//   ORDER B2 subscription.updated stamps first; payment_failed must
//            NOT reset the clock it finds
//   DUPLICATE failure never resets an existing clock
//   RECOVERY clears status and clock
// Part 2 is the A12 recommendation executed: one idempotency case per
// remaining handler case (checkout.session.completed,
// invoice.payment_succeeded, charge.refunded, charge.dispute.created,
// charge.dispute.closed, customer.subscription.deleted) — each event
// is delivered TWICE under the same event id and the second delivery
// must produce no additional effect.
// Shape note: charge.dispute.closed resolves its customer through a
// live Stripe charge retrieve whenever a charge is referenced, which
// this rig cannot serve; its case is executed in the charge-less
// shape (the handler's no-customer path). The retrieve shape remains
// a code-reviewed claim, stated here rather than silently skipped.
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
export async function notifyStudioPaymentFailed() { globalThis.__eng12Emails = globalThis.__eng12Emails || { failed: 0, recovered: 0 }; globalThis.__eng12Emails.failed += 1; }
export async function notifyStudioPaymentRecovered() { globalThis.__eng12Emails = globalThis.__eng12Emails || { failed: 0, recovered: 0 }; globalThis.__eng12Emails.recovered += 1; }
`;
const fakeAdminModule = `
export function getAdminClient() { return globalThis.__eng12Admin; }
`;
const hooks = `
const fakes = {
	'$lib/supabaseAdmin.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeAdminModule))},
	'$lib/email.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeEmailModule))}
};
export async function resolve(specifier, context, nextResolve) {
	if (Object.prototype.hasOwnProperty.call(fakes, specifier)) return { url: fakes[specifier], shortCircuit: true };
	return nextResolve(specifier, context);
}
`;
register('data:text/javascript,' + encodeURIComponent(hooks));

// ---- generic in-memory PostgREST-ish fake (superset of the repro rig:
// adds upsert with ignoreDuplicates on a conflict column) ----
function makeAdmin() {
	const tables = { users: [], processed_stripe_events: [], platform_dunning_events: [], app_features: [] };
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
					return { data: null, error: null }; // ignoreDuplicates
				}
				rows.push({ ...insertRow });
				return { data: null, error: null };
			}
			const hit = rows.filter((r) => filters.every((f) => f(r)));
			if (mode === 'update') { for (const r of hit) Object.assign(r, updateObj); return { data: hit.map((r) => ({ ...r })), error: null }; }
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
			async maybeSingle() { const { data } = run(); return { data: data[0] ?? null, error: null }; },
			async single() { const { data } = run(); return { data: data[0] ?? null, error: null }; },
			then(res) { res(run()); }
		};
		return b;
	}
	return { tables, from: (t) => builder(t) };
}

const stripe = new Stripe('sk_test_repro_fake');
const { POST } = await import('../src/routes/api/webhooks/stripe/+server.js');
const { studioWriteAccess } = await import('../src/lib/subscription.js');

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
function freshUser() {
	return { id: 'u1', email: 'studio@example.com', studio_name: 'Repro Studio', plan: 'studio', role: 'agency', stripe_customer_id: 'cus_repro', subscription_status: 'active', subscription_past_due_since: null };
}
function setup() {
	globalThis.__eng12Admin = makeAdmin();
	globalThis.__eng12Admin.tables.users.push(freshUser());
	globalThis.__eng12Emails = { failed: 0, recovered: 0 };
	return globalThis.__eng12Admin;
}
const failedEvent = (id, created) => ({ id, type: 'invoice.payment_failed', created, data: { object: { id: 'in_repro', customer: 'cus_repro', amount_due: 4900, attempt_count: 1, next_payment_attempt: null, last_finalization_error: null } } });
const subUpdated = (id, status, created = now) => ({ id, type: 'customer.subscription.updated', created, data: { object: { id: 'sub_repro', customer: 'cus_repro', status, metadata: {}, items: { data: [{ price: { id: 'price_unknown' } }] } } } });

describe('ENG-12 grace-period race — event-order independence', () => {
	it('ORDER A (payment_failed first): clock starts; access restricts after 14 days', async () => {
		const admin = setup();
		const res = await deliver(failedEvent('evt_a1', now - 15 * DAY));
		assert.equal(res.status, 200);
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'past_due');
		assert.ok(row.subscription_past_due_since, 'timestamp set by payment_failed');
		assert.equal(studioWriteAccess(row).allowed, false, 'day-15 past_due restricts write access');
		await deliver(subUpdated('evt_a2', 'past_due'));
		assert.equal(admin.tables.users[0].subscription_past_due_since, row.subscription_past_due_since, 'subscription.updated does not move the clock');
	});

	it('ORDER B (subscription.updated first): the missing clock is INITIALIZED, not left null', async () => {
		const admin = setup();
		await deliver(subUpdated('evt_b1', 'past_due', now - 15 * DAY));
		assert.equal(admin.tables.users[0].subscription_past_due_since, iso(now - 15 * DAY), 'subscription.updated initializes the clock it finds missing');
		const res = await deliver(failedEvent('evt_b2', now - 15 * DAY));
		assert.equal(res.status, 200);
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'past_due');
		assert.ok(row.subscription_past_due_since, 'timestamp present');
		assert.equal(studioWriteAccess(row).allowed, false, 'a 15-day-old failure restricts write access in both orders');
		assert.equal(globalThis.__eng12Emails.failed, 1, 'the episode notification is sent exactly once in this order too');
	});

	it('ORDER B2: payment_failed does not reset a clock subscription.updated already stamped', async () => {
		const admin = setup();
		await deliver(subUpdated('evt_b21', 'past_due', now - 15 * DAY));
		await deliver(failedEvent('evt_b22', now - 1 * DAY));
		assert.equal(admin.tables.users[0].subscription_past_due_since, iso(now - 15 * DAY), 'the earlier clock stands');
		assert.equal(globalThis.__eng12Emails.failed, 1, 'and the episode is still notified exactly once');
	});

	it('ORDER B, failure-only arrival after a bare past_due sync: payment_failed initializes and notifies once', async () => {
		const admin = setup();
		// Simulate the pre-fix residue directly: status already past_due, clock null.
		admin.tables.users[0].subscription_status = 'past_due';
		const res = await deliver(failedEvent('evt_b31', now - 15 * DAY));
		assert.equal(res.status, 200);
		const row = admin.tables.users[0];
		assert.equal(row.subscription_past_due_since, iso(now - 15 * DAY), 'payment_failed initializes the missing clock');
		assert.equal(studioWriteAccess(row).allowed, false);
		assert.equal(globalThis.__eng12Emails.failed, 1, 'the episode notification is sent exactly once');
		// Redelivery changes nothing.
		await deliver(failedEvent('evt_b31', now - 15 * DAY));
		assert.equal(globalThis.__eng12Emails.failed, 1);
		assert.equal(admin.tables.users[0].subscription_past_due_since, iso(now - 15 * DAY));
	});

	it('DUPLICATE failure (new event, later date) does not reset an existing clock', async () => {
		const admin = setup();
		await deliver(failedEvent('evt_c1', now - 10 * DAY));
		const first = admin.tables.users[0].subscription_past_due_since;
		await deliver(failedEvent('evt_c2', now - 1 * DAY));
		assert.equal(admin.tables.users[0].subscription_past_due_since, first, 'original clock preserved');
	});

	it('RECOVERY: subscription.updated to active clears status and clock', async () => {
		const admin = setup();
		await deliver(failedEvent('evt_d1', now - 2 * DAY));
		await deliver(subUpdated('evt_d2', 'active'));
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'active');
		assert.equal(row.subscription_past_due_since, null);
		assert.equal(studioWriteAccess(row).allowed, true);
	});
});

describe('A12 idempotency — one executed case per remaining handler case (double delivery)', () => {
	it('checkout.session.completed: containment path writes nothing, claims once', async () => {
		const admin = setup();
		const ev = { id: 'evt_i1', type: 'checkout.session.completed', created: now, data: { object: { id: 'cs_1', customer: 'cus_repro', subscription: null, metadata: { email: 'studio@example.com', plan: 'studio' }, customer_details: { email: 'studio@example.com' } } } };
		assert.equal((await deliver(ev)).status, 200);
		assert.equal((await deliver(ev)).status, 200);
		assert.equal(admin.tables.users.length, 1, 'no user rows created');
		assert.equal(admin.tables.users[0].subscription_status, 'active', 'no account writes');
		assert.equal(globalThis.__eng12Emails.failed + globalThis.__eng12Emails.recovered, 0, 'no emails');
		assert.equal(admin.tables.processed_stripe_events.filter((r) => r.event_id === 'evt_i1').length, 1, 'claimed exactly once');
	});

	it('invoice.payment_succeeded: recovery flip + email exactly once, ledger row once', async () => {
		const admin = setup();
		admin.tables.users[0].subscription_status = 'past_due';
		admin.tables.users[0].subscription_past_due_since = iso(now - 2 * DAY);
		const ev = { id: 'evt_i2', type: 'invoice.payment_succeeded', created: now, data: { object: { id: 'in_ok', customer: 'cus_repro', amount_paid: 4900, attempt_count: 2 } } };
		assert.equal((await deliver(ev)).status, 200);
		assert.equal((await deliver(ev)).status, 200);
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'active');
		assert.equal(row.subscription_past_due_since, null);
		assert.equal(globalThis.__eng12Emails.recovered, 1, 'recovery email sent exactly once');
		assert.equal(admin.tables.platform_dunning_events.filter((r) => r.stripe_event_id === 'evt_i2').length, 1, 'one ledger row');
	});

	it('charge.refunded: double delivery is a no-op beyond the first', async () => {
		const admin = setup();
		const ev = { id: 'evt_i3', type: 'charge.refunded', created: now, data: { object: { id: 'ch_1', customer: 'cus_repro', amount_refunded: 4900 } } };
		assert.equal((await deliver(ev)).status, 200);
		assert.equal((await deliver(ev)).status, 200);
		assert.equal(admin.tables.users[0].subscription_status, 'active', 'no state change');
		assert.equal(admin.tables.processed_stripe_events.filter((r) => r.event_id === 'evt_i3').length, 1);
	});

	it('charge.dispute.created: ledger row recorded exactly once', async () => {
		const admin = setup();
		const ev = { id: 'evt_i4', type: 'charge.dispute.created', created: now, data: { object: { id: 'dp_1', charge: { id: 'ch_1', customer: 'cus_repro' }, amount: 4900, reason: 'fraudulent' } } };
		assert.equal((await deliver(ev)).status, 200);
		assert.equal((await deliver(ev)).status, 200);
		assert.equal(admin.tables.platform_dunning_events.filter((r) => r.stripe_event_id === 'evt_i4').length, 1, 'one ledger row');
	});

	it('charge.dispute.closed: charge-less shape completes twice with no writes', async () => {
		const admin = setup();
		const ev = { id: 'evt_i5', type: 'charge.dispute.closed', created: now, data: { object: { id: 'dp_1', charge: null, status: 'won' } } };
		assert.equal((await deliver(ev)).status, 200);
		assert.equal((await deliver(ev)).status, 200);
		assert.equal(admin.tables.platform_dunning_events.length, 0, 'no customer resolvable, no ledger row');
	});

	it('customer.subscription.deleted: double delivery leaves the same canceled state', async () => {
		const admin = setup();
		const ev = { id: 'evt_i6', type: 'customer.subscription.deleted', created: now, data: { object: { id: 'sub_repro', customer: 'cus_repro', status: 'canceled', metadata: {} } } };
		assert.equal((await deliver(ev)).status, 200);
		assert.equal((await deliver(ev)).status, 200);
		const row = admin.tables.users[0];
		assert.equal(row.subscription_status, 'canceled');
		assert.equal(row.plan, 'none');
		assert.equal(row.subscription_past_due_since, null);
	});
});
