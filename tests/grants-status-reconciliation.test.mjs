// tests/grants-status-reconciliation.test.mjs
//
// Regression coverage for applyPendingGrants' apply-time subscription
// status reconciliation (src/lib/grants.js).
//
// Before this fix, applying a parked grant unconditionally wrote
// subscription_status: 'active', discarding the trial state the Stripe
// webhook had derived — and resurrecting access for buyers who had
// already cancelled. The status is now read from Stripe at apply time
// (never stored on the grant, where a delayed first login would make it
// stale), taken ONLY from the subscription created by the exact
// Checkout session the grant was parked from: the session is identified
// by exact metadata equality (email + plan, plus the consent_at string
// the webhook persisted from that session when the grant carries one),
// and its `subscription` field names the exact subscription. Absent or
// ambiguous association leaves the grant parked, unresolved — no users
// writes, no consent insert, no grant deletion, never a guessed status.
// A uniquely associated cancelled subscription mirrors the webhook's
// customer.subscription.deleted outcome.
//
// Isolation: everything is an in-memory fake. The admin client is a fake
// implementing only the method chain grants.js uses; Stripe is a fake
// whose checkout.sessions.list / subscriptions.retrieve return scripted
// results or throw. No network, no real Stripe, no real Supabase. The
// one real module exercised besides grants.js is the pure access policy
// in src/lib/subscription.js, used to prove the cancelled row's actual
// entitlements (it performs no I/O).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyPendingGrants } from '../src/lib/grants.js';
import { studioWriteAccess, requireStudioWriteAccess } from '../src/lib/subscription.js';

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

class FakeQuery {
	/** @param {FakeDb} db @param {string} table */
	constructor(db, table) {
		this.db = db;
		this.table = table;
		this.op = null;
		this.filters = {};
		this.payload = null;
	}
	select() {
		this.op = 'select';
		return this;
	}
	update(payload) {
		this.op = 'update';
		this.payload = payload;
		return this;
	}
	insert(payload) {
		return this.db.insertRow(this.table, payload);
	}
	delete() {
		this.op = 'delete';
		return this;
	}
	eq(col, val) {
		this.filters[col] = val;
		return this;
	}
	async single() {
		return this.db.singleRow(this.table, this.filters);
	}
	// update()/delete() chains are awaited directly by the module.
	then(onFulfilled, onRejected) {
		return this.run().then(onFulfilled, onRejected);
	}
	async run() {
		if (this.op === 'update') return this.db.updateRows(this.table, this.filters, this.payload);
		if (this.op === 'delete') return this.db.deleteRows(this.table, this.filters);
		return { data: null, error: null };
	}
}

class FakeDb {
	constructor() {
		/** @type {Map<string, any>} pending_agency_grants by email */
		this.grants = new Map();
		/** @type {Map<string, any>} users by id */
		this.users = new Map();
		/** @type {any[]} terms_acceptances rows */
		this.acceptances = [];
		/** Every update() payload attempted, in order: { table, payload }. */
		this.updateCalls = [];
		/** Set to an error object to force the users update to fail. */
		this.promoteError = null;
	}
	from(table) {
		return new FakeQuery(this, table);
	}
	matches(row, filters) {
		return Object.entries(filters).every(([col, val]) => row[col] === val);
	}
	singleRow(table, filters) {
		const rows =
			table === 'pending_agency_grants'
				? [...this.grants.values()]
				: table === 'users'
					? [...this.users.values()]
					: [];
		const row = rows.find((r) => this.matches(r, filters));
		return row
			? { data: row, error: null }
			: { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } };
	}
	updateRows(table, filters, payload) {
		this.updateCalls.push({ table, payload });
		if (table === 'users' && this.promoteError) return { data: null, error: this.promoteError };
		for (const row of this.users.values()) {
			if (table === 'users' && this.matches(row, filters)) Object.assign(row, payload);
		}
		return { data: null, error: null };
	}
	deleteRows(table, filters) {
		if (table === 'pending_agency_grants') {
			for (const [email, row] of this.grants) {
				if (this.matches(row, filters)) this.grants.delete(email);
			}
		}
		return { data: null, error: null };
	}
	insertRow(table, payload) {
		if (table === 'terms_acceptances') this.acceptances.push(payload);
		return Promise.resolve({ data: null, error: null });
	}
}

/** Scripted Stripe fake for the exact-association chain:
 *  checkout.sessions.list returns scripted sessions;
 *  subscriptions.retrieve resolves scripted subscriptions by id.
 *  Both record their calls; either can be made to throw. */
function fakeStripe({ sessions = [], subscriptionsById = {}, listThrows = null, retrieveThrows = null } = {}) {
	const listCalls = [];
	const retrieveCalls = [];
	return {
		listCalls,
		retrieveCalls,
		checkout: {
			sessions: {
				list: async (params) => {
					listCalls.push(params);
					if (listThrows) throw listThrows;
					return { data: sessions };
				}
			}
		},
		subscriptions: {
			retrieve: async (id) => {
				retrieveCalls.push(id);
				if (retrieveThrows) throw retrieveThrows;
				const sub = subscriptionsById[id];
				if (!sub) throw new Error(`No such subscription: ${id}`);
				return sub;
			}
		}
	};
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const GRANT = {
	email: 'buyer@example.com',
	plan: 'studio',
	stripe_customer_id: 'cus_test123',
	ref_code: 'REF1',
	tos_version: '2026-01',
	privacy_version: '2026-01',
	consent_ip: '203.0.113.9',
	consent_ua: 'test-agent',
	consent_at: '2026-11-14T00:00:00.000Z',
	// pending_agency_grants.created_at (DEFAULT now() in the schema).
	created_at: '2026-11-14T00:00:00.000Z'
};

// Mixed-case auth email: grant lookup must lowercase before matching.
const USER = { id: 'user-1', email: 'Buyer@Example.com' };

/** The Checkout session the grant was parked from: metadata carries the
 *  same email, plan, and consent_at the webhook persisted onto the grant. */
function grantSession(overrides = {}) {
	return {
		id: 'cs_grant',
		subscription: 'sub_grant',
		metadata: { email: GRANT.email, plan: GRANT.plan, consent_at: GRANT.consent_at },
		...overrides
	};
}

function setup({ userRow, grant: grantOverrides } = {}) {
	const db = new FakeDb();
	db.grants.set(GRANT.email, { ...GRANT, ...(grantOverrides || {}) });
	if (userRow !== null) {
		db.users.set(USER.id, {
			id: USER.id,
			role: 'client',
			plan: null,
			subscription_status: null,
			subscription_past_due_since: null,
			stripe_customer_id: null,
			...(userRow || {})
		});
	}
	return db;
}

/** Run fn with console.error/console.warn silenced (failure paths log). */
async function quietly(fn) {
	const origError = console.error;
	const origWarn = console.warn;
	console.error = () => {};
	console.warn = () => {};
	try {
		return await fn();
	} finally {
		console.error = origError;
		console.warn = origWarn;
	}
}

/** NEVER-ACTIVE invariant for every case where 'active' was not the
 *  verified status of the exactly associated subscription. */
function assertNeverActive(db) {
	assert.ok(
		db.updateCalls.every((c) => c.table !== 'users' || c.payload.subscription_status !== 'active'),
		"no users update carried subscription_status 'active'"
	);
}

/** UNRESOLVED invariant: grant kept, zero users writes, zero consent. */
function assertUnresolved(db, result) {
	assert.equal(result, null);
	assert.equal(db.grants.has(GRANT.email), true, 'grant kept, unresolved');
	assert.equal(db.updateCalls.filter((c) => c.table === 'users').length, 0, 'no users writes');
	assert.equal(db.acceptances.length, 0, 'no consent insert');
	assertNeverActive(db);
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

test('a. unique exact-match session, subscription trialing: trialing applied, plan = grant plan', async () => {
	const db = setup();
	const stripe = fakeStripe({
		sessions: [grantSession()],
		subscriptionsById: { sub_grant: { id: 'sub_grant', status: 'trialing' } }
	});
	const result = await applyPendingGrants(db, USER, stripe);
	assert.equal(result, 'studio');
	assert.deepEqual(stripe.listCalls, [{ customer: 'cus_test123', limit: 100 }]);
	assert.deepEqual(stripe.retrieveCalls, ['sub_grant']);
	const row = db.users.get(USER.id);
	assert.equal(row.role, 'agency');
	assert.equal(row.plan, 'studio');
	assert.equal(row.subscription_status, 'trialing');
	assert.equal(row.subscription_past_due_since, null);
	assert.equal(row.stripe_customer_id, 'cus_test123');
	assert.equal(row.ref_code, 'REF1');
	assert.equal(db.grants.has(GRANT.email), false, 'grant deleted after successful application');
	assert.equal(db.acceptances.length, 1);
	assert.equal(db.acceptances[0].user_id, USER.id);
	assert.equal(db.acceptances[0].tos_version, '2026-01');
	assertNeverActive(db);
});

test("b. unique exact-match session, subscription active: 'active' legitimately written", async () => {
	const db = setup();
	const stripe = fakeStripe({
		sessions: [grantSession()],
		subscriptionsById: { sub_grant: { id: 'sub_grant', status: 'active' } }
	});
	const result = await applyPendingGrants(db, USER, stripe);
	assert.equal(result, 'studio');
	const row = db.users.get(USER.id);
	assert.equal(row.subscription_status, 'active');
	assert.equal(row.plan, 'studio');
	assert.equal(db.grants.has(GRANT.email), false);
	assert.equal(db.acceptances.length, 1);
});

test('c. exact-match subscription CANCELED + another session (different consent_at) with an active subscription: canceled handling; active sub never retrieved; resulting row has NO write access under the real policy', async () => {
	const db = setup();
	const stripe = fakeStripe({
		sessions: [
			grantSession({ id: 'cs_canceled', subscription: 'sub_canceled' }),
			// Same customer, same email+plan, different consent_at: NOT an
			// exact match, so its active subscription is never consulted.
			{
				id: 'cs_other',
				subscription: 'sub_active',
				metadata: { email: GRANT.email, plan: GRANT.plan, consent_at: '2026-11-13T00:00:00.000Z' }
			}
		],
		subscriptionsById: {
			sub_canceled: { id: 'sub_canceled', status: 'canceled' },
			sub_active: { id: 'sub_active', status: 'active' }
		}
	});
	const result = await applyPendingGrants(db, USER, stripe);
	assert.equal(result, 'none');
	assert.deepEqual(stripe.retrieveCalls, ['sub_canceled'], 'only the matched session’s subscription is retrieved');
	const row = db.users.get(USER.id);
	assert.equal(row.role, 'agency', 'the person did buy: role still written');
	assert.equal(row.stripe_customer_id, 'cus_test123');
	assert.equal(row.subscription_status, 'canceled');
	assert.equal(row.plan, 'none');
	assert.equal(row.subscription_past_due_since, null);
	assert.equal(db.acceptances.length, 1, 'consent is still logged');
	assert.equal(db.grants.has(GRANT.email), false, 'grant deleted: this was a successful application');
	assertNeverActive(db);
	// ACCESS PROOF through the REAL policy functions (src/lib/subscription.js):
	// the row this code writes must receive no paid/write entitlement.
	const access = studioWriteAccess(row);
	assert.equal(access.allowed, false, 'canceled agency row has no write access');
	assert.equal(access.status, 'canceled');
	const gate = requireStudioWriteAccess(row, (status, data) => ({ status, data }));
	assert.equal(gate?.status, 403, 'write gate blocks the canceled row');
});

test('d. two sessions, same email+plan, different consent_at: the session whose consent_at equals the grant’s is selected', async () => {
	const db = setup();
	const stripe = fakeStripe({
		sessions: [
			{
				id: 'cs_other',
				subscription: 'sub_other',
				metadata: { email: GRANT.email, plan: GRANT.plan, consent_at: '2026-11-13T00:00:00.000Z' }
			},
			grantSession()
		],
		subscriptionsById: {
			sub_other: { id: 'sub_other', status: 'active' },
			sub_grant: { id: 'sub_grant', status: 'trialing' }
		}
	});
	const result = await applyPendingGrants(db, USER, stripe);
	assert.equal(result, 'studio');
	assert.deepEqual(stripe.retrieveCalls, ['sub_grant']);
	const row = db.users.get(USER.id);
	assert.equal(row.subscription_status, 'trialing');
	assert.equal(row.plan, 'studio');
	assertNeverActive(db);
});

test('e. two sessions both exactly matching (identical consent_at): UNRESOLVED', async () => {
	const db = setup();
	const stripe = fakeStripe({
		sessions: [grantSession(), grantSession({ id: 'cs_dup', subscription: 'sub_dup' })],
		subscriptionsById: {
			sub_grant: { id: 'sub_grant', status: 'trialing' },
			sub_dup: { id: 'sub_dup', status: 'trialing' }
		}
	});
	const result = await quietly(() => applyPendingGrants(db, USER, stripe));
	assertUnresolved(db, result);
	assert.deepEqual(stripe.retrieveCalls, [], 'no subscription retrieved when unresolved');
	assert.equal(db.users.get(USER.id).role, 'client', 'users row untouched');
});

test('f. no session matches (sessions carry no metadata — the Payment Link shape): UNRESOLVED', async () => {
	const db = setup();
	const stripe = fakeStripe({
		sessions: [
			{ id: 'cs_link1', subscription: 'sub_link1', metadata: null },
			{ id: 'cs_link2', subscription: 'sub_link2', metadata: {} }
		],
		subscriptionsById: {
			sub_link1: { id: 'sub_link1', status: 'active' },
			sub_link2: { id: 'sub_link2', status: 'trialing' }
		}
	});
	const result = await quietly(() => applyPendingGrants(db, USER, stripe));
	assertUnresolved(db, result);
	assert.deepEqual(stripe.retrieveCalls, []);
});

test('g. grant.consent_at null + exactly one email+plan session: selected and applied', async () => {
	const db = setup({ grant: { consent_at: null } });
	const stripe = fakeStripe({
		// The session's own consent_at is not compared when the grant
		// carries none — email+plan equality alone defines the match.
		sessions: [grantSession({ metadata: { email: GRANT.email, plan: GRANT.plan, consent_at: '2026-11-10T00:00:00.000Z' } })],
		subscriptionsById: { sub_grant: { id: 'sub_grant', status: 'trialing' } }
	});
	const result = await applyPendingGrants(db, USER, stripe);
	assert.equal(result, 'studio');
	assert.deepEqual(stripe.retrieveCalls, ['sub_grant']);
	assert.equal(db.users.get(USER.id).subscription_status, 'trialing');
	assert.equal(db.grants.has(GRANT.email), false);
	assertNeverActive(db);
});

test('h. grant.consent_at null + two email+plan sessions: UNRESOLVED', async () => {
	const db = setup({ grant: { consent_at: null } });
	const stripe = fakeStripe({
		sessions: [
			grantSession({ metadata: { email: GRANT.email, plan: GRANT.plan } }),
			grantSession({ id: 'cs_2', subscription: 'sub_2', metadata: { email: GRANT.email, plan: GRANT.plan } })
		],
		subscriptionsById: {
			sub_grant: { id: 'sub_grant', status: 'trialing' },
			sub_2: { id: 'sub_2', status: 'trialing' }
		}
	});
	const result = await quietly(() => applyPendingGrants(db, USER, stripe));
	assertUnresolved(db, result);
	assert.deepEqual(stripe.retrieveCalls, []);
});

test('i. sessions.list throws: grant kept, no writes', async () => {
	const db = setup();
	const stripe = fakeStripe({ listThrows: new Error('stripe unavailable') });
	const result = await quietly(() => applyPendingGrants(db, USER, stripe));
	assert.equal(result, null);
	assert.equal(db.grants.has(GRANT.email), true, 'grant kept so the next page load retries');
	assert.equal(db.updateCalls.filter((c) => c.table === 'users').length, 0, 'no users writes');
	assert.equal(db.acceptances.length, 0, 'no consent insert');
	assert.deepEqual(stripe.retrieveCalls, []);
	assertNeverActive(db);
});

test('j. subscriptions.retrieve throws: grant kept, no writes', async () => {
	const db = setup();
	const stripe = fakeStripe({
		sessions: [grantSession()],
		retrieveThrows: new Error('retrieve failed')
	});
	const result = await quietly(() => applyPendingGrants(db, USER, stripe));
	assert.equal(result, null);
	assert.equal(db.grants.has(GRANT.email), true, 'grant kept so the next page load retries');
	assert.deepEqual(stripe.retrieveCalls, ['sub_grant'], 'retrieve was attempted');
	assert.equal(db.updateCalls.filter((c) => c.table === 'users').length, 0, 'no users writes');
	assert.equal(db.acceptances.length, 0, 'no consent insert');
	assertNeverActive(db);
});

test('k. promotion update returns error after a successful selection: grant kept', async () => {
	const db = setup();
	db.promoteError = { message: 'update failed' };
	const stripe = fakeStripe({
		sessions: [grantSession()],
		subscriptionsById: { sub_grant: { id: 'sub_grant', status: 'trialing' } }
	});
	const result = await quietly(() => applyPendingGrants(db, USER, stripe));
	assert.equal(result, null);
	assert.equal(db.grants.has(GRANT.email), true, 'grant kept for retry');
	assert.equal(db.users.get(USER.id).role, 'client', 'promotion did not apply');
	assert.equal(db.acceptances.length, 0, 'consent is logged only after a successful update');
	assertNeverActive(db);
});

test('l. admin user: grant cleared, no promotion, no Stripe calls at all', async () => {
	const db = setup({ userRow: { role: 'admin' } });
	const stripe = fakeStripe({
		sessions: [grantSession()],
		subscriptionsById: { sub_grant: { id: 'sub_grant', status: 'trialing' } }
	});
	const result = await applyPendingGrants(db, USER, stripe);
	assert.equal(result, null);
	assert.deepEqual(stripe.listCalls, [], 'no Stripe call before the admin check');
	assert.deepEqual(stripe.retrieveCalls, []);
	assert.equal(db.grants.has(GRANT.email), false, 'grant cleared');
	const row = db.users.get(USER.id);
	assert.equal(row.role, 'admin', 'admin never demoted');
	assert.equal(row.subscription_status, null);
	assert.equal(db.acceptances.length, 0);
	assertNeverActive(db);
});

test('m. no users row yet: grant kept, no Stripe calls', async () => {
	const db = setup({ userRow: null });
	const stripe = fakeStripe({
		sessions: [grantSession()],
		subscriptionsById: { sub_grant: { id: 'sub_grant', status: 'trialing' } }
	});
	const result = await quietly(() => applyPendingGrants(db, USER, stripe));
	assert.equal(result, null);
	assert.deepEqual(stripe.listCalls, []);
	assert.deepEqual(stripe.retrieveCalls, []);
	assert.equal(db.grants.has(GRANT.email), true, 'grant kept for a later page load');
	assert.equal(db.acceptances.length, 0);
	assertNeverActive(db);
});

test('n. unique exact-match, subscription past_due: status verbatim, past_due_since left null (fail-open, no fabricated grace clock)', async () => {
	const db = setup();
	const stripe = fakeStripe({
		sessions: [grantSession()],
		subscriptionsById: { sub_grant: { id: 'sub_grant', status: 'past_due' } }
	});
	const result = await applyPendingGrants(db, USER, stripe);
	assert.equal(result, 'studio');
	const row = db.users.get(USER.id);
	assert.equal(row.subscription_status, 'past_due');
	assert.equal(row.plan, 'studio');
	// subscription.js fails OPEN on an undatable past_due; the true date is
	// stamped by the webhook from the invoice event, not invented here.
	assert.equal(row.subscription_past_due_since, null);
	assert.equal(db.grants.has(GRANT.email), false);
	assertNeverActive(db);
});
