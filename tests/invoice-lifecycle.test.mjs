// tests/invoice-lifecycle.test.mjs
//
// Unit tests for the two race-sensitive invoice mutations in
// src/lib/invoices.js: voidInvoice (P1 — a lost race must not write a lying
// audit trail) and createCheckoutSession (P0 — idempotency, guarded session
// persistence, no orphan charges).
//
// Hermetic: Supabase and Stripe are fakes (see tests/helpers/). The Stripe
// fake even honors idempotency keys, so the retry-recovery property is
// exercised for real. Run with: npm test

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { voidInvoice, createCheckoutSession, resendInvoice } from '../src/lib/invoices.js';

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

// Chainable supabase-admin double. Per-table behavior:
//   { maybeSingle: {data, error} | [queue...], update: {data, error} | [queue...] }
// Every awaited .update() is recorded in calls.updates with its .in() guard.
function makeAdmin(behavior = {}) {
	const calls = { updates: [], inserts: [] };
	const next = (v) => (Array.isArray(v) ? v.shift() : v);
	function chain(table) {
		const b = behavior[table] || {};
		const state = { updateValues: null, inClause: null };
		const c = {
			update: (values) => {
				state.updateValues = values;
				return c;
			},
			eq: () => c,
			is: () => c,
			in: (col, vals) => {
				state.inClause = { col, vals };
				return c;
			},
			select: () => c,
			insert: (row) => {
				calls.inserts.push({ table, row });
				return c;
			},
			maybeSingle: async () => next(b.maybeSingle) ?? { data: null, error: null },
			then: (resolve, reject) => {
				if (state.updateValues) {
					calls.updates.push({ table, values: state.updateValues, in: state.inClause });
				}
				return Promise.resolve(next(b.update) ?? { data: null, error: null }).then(
					resolve,
					reject
				);
			}
		};
		return c;
	}
	return { calls, from: (table) => chain(table) };
}

// Stripe double with real idempotency-key semantics: same key (+ same params
// shape) returns the SAME session object, like Stripe's 24h idempotency cache.
function makeFakeStripe() {
	const calls = { create: [], retrieve: [], expire: [] };
	const byKey = new Map();
	const sessions = new Map();
	let n = 0;
	return {
		calls,
		__seed(session) {
			sessions.set(session.id, session);
			return session;
		},
		checkout: {
			sessions: {
				create: async (params, opts) => {
					const key = opts?.idempotencyKey;
					calls.create.push({ params, idempotencyKey: key });
					if (key && byKey.has(key)) return byKey.get(key);
					n += 1;
					const s = {
						id: `cs_test_${n}`,
						url: `https://checkout.stripe.com/pay/cs_test_${n}`,
						status: 'open'
					};
					sessions.set(s.id, s);
					if (key) byKey.set(key, s);
					return s;
				},
				retrieve: async (id) => {
					calls.retrieve.push(id);
					const s = sessions.get(id);
					if (!s) {
						const e = new Error(`No such session: ${id}`);
						e.code = 'resource_missing';
						throw e;
					}
					return s;
				},
				expire: async (id) => {
					calls.expire.push(id);
					const s = sessions.get(id);
					if (s) s.status = 'expired';
					return s ?? { id, status: 'expired' };
				}
			}
		}
	};
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const invoice = (over = {}) => ({
	id: 'inv_1',
	project_id: 'proj_1',
	status: 'sent',
	amount_cents: 10000,
	currency: 'usd',
	stripe_connected_account_id: 'acct_1',
	take_rate_bps: 300,
	stripe_checkout_session_id: null,
	...over
});

const project = {
	id: 'proj_1',
	project_name: 'Test Project',
	client_email: 'client@example.com',
	agency_id: 'ag_1'
};

const agency = {
	id: 'ag_1',
	email: 'studio@example.com',
	studio_name: 'Test Studio',
	hide_mise_branding: false,
	plan: 'solo'
};

beforeEach(() => {
	globalThis.__sentEmails = [];
	globalThis.__fakeStripe = makeFakeStripe();
});

// ---------------------------------------------------------------------------
// voidInvoice
// ---------------------------------------------------------------------------

describe('voidInvoice', () => {
	it('voids a payable invoice: one guarded row, activity, void email, session expired', async () => {
		const stripe = globalThis.__fakeStripe;
		stripe.__seed({ id: 'cs_open_1', url: 'https://x/1', status: 'open' });
		const admin = makeAdmin({
			invoices: {
				maybeSingle: { data: invoice({ stripe_checkout_session_id: 'cs_open_1' }), error: null },
				update: { data: [{ id: 'inv_1' }], error: null }
			},
			projects: { maybeSingle: { data: project, error: null } },
			users: { maybeSingle: { data: agency, error: null } }
		});

		const result = await voidInvoice({ admin, invoiceId: 'inv_1', projectId: 'proj_1' });

		assert.equal(result.status, 'void');
		// The status guard is what makes the void atomic under races.
		assert.equal(admin.calls.updates.length, 1);
		assert.deepEqual(admin.calls.updates[0].in, { col: 'status', vals: ['sent', 'overdue'] });
		// Audit trail written because the void really applied.
		assert.ok(admin.calls.inserts.some((i) => i.row.action_type === 'invoice_voided'));
		// Client told, with the studio as reply-to (P1).
		assert.equal(globalThis.__sentEmails.length, 1);
		assert.equal(globalThis.__sentEmails[0].to, 'client@example.com');
		assert.equal(globalThis.__sentEmails[0].replyTo, 'studio@example.com');
		// The open Stripe session is dead so the voided invoice can't be paid.
		assert.deepEqual(stripe.calls.expire, ['cs_open_1']);
	});

	it('loses the race honestly: zero rows moved, invoice now paid → throws, writes nothing', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({
			invoices: {
				// First read (guard check): still sent. Re-read after the
				// failed update: the webhook already marked it paid.
				maybeSingle: [
					{ data: invoice(), error: null },
					{ data: invoice({ status: 'paid' }), error: null }
				],
				update: { data: [], error: null }
			}
		});

		await assert.rejects(
			() => voidInvoice({ admin, invoiceId: 'inv_1', projectId: 'proj_1' }),
			/now paid/i
		);
		// No lying audit trail, no client email, no session expire.
		assert.equal(admin.calls.inserts.length, 0);
		assert.equal(globalThis.__sentEmails.length, 0);
		assert.equal(stripe.calls.expire.length, 0);
	});

	it('refuses a paid invoice before touching the database', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({
			invoices: { maybeSingle: { data: invoice({ status: 'paid' }), error: null } }
		});

		await assert.rejects(
			() => voidInvoice({ admin, invoiceId: 'inv_1', projectId: 'proj_1' }),
			/cannot be voided/i
		);
		assert.equal(admin.calls.updates.length, 0);
		assert.equal(stripe.calls.expire.length, 0);
	});

	it('never calls expire when the invoice has no stored session', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({
			invoices: {
				maybeSingle: { data: invoice(), error: null },
				update: { data: [{ id: 'inv_1' }], error: null }
			},
			projects: { maybeSingle: { data: project, error: null } },
			users: { maybeSingle: { data: agency, error: null } }
		});

		await voidInvoice({ admin, invoiceId: 'inv_1', projectId: 'proj_1' });
		assert.equal(stripe.calls.expire.length, 0);
	});
});

// ---------------------------------------------------------------------------
// resendInvoice — the re-send must leave evidence: the row's sent_at is
// stamped so the UI's "Sent {date}" reflects the latest send, and the
// activity log records it. A paid invoice must not be re-sent.
// ---------------------------------------------------------------------------

describe('resendInvoice', () => {
	it('stamps sent_at and logs the activity on a successful re-send', async () => {
		const admin = makeAdmin({
			invoices: { maybeSingle: { data: invoice({ status: 'overdue' }), error: null } },
			projects: { maybeSingle: { data: project, error: null } },
			users: { maybeSingle: { data: agency, error: null } }
		});

		const before = Date.now();
		const result = await resendInvoice({ admin, invoiceId: 'inv_1', projectId: 'proj_1' });

		assert.equal(result.id, 'inv_1');
		// The notice genuinely went out again — the row says so.
		const stamp = admin.calls.updates.find(
			(u) => u.table === 'invoices' && u.values && 'sent_at' in u.values
		);
		assert.ok(stamp, 'expected an invoices sent_at update');
		const stampedAt = new Date(stamp.values.sent_at).getTime();
		assert.ok(stampedAt >= before - 1000 && stampedAt <= Date.now() + 1000, 'sent_at should be ~now');
		// Audit trail written.
		assert.ok(admin.calls.inserts.some((i) => i.row.action_type === 'invoice_resent'));
	});

	it('refuses a paid invoice: no stamp, no activity, no email', async () => {
		const admin = makeAdmin({
			invoices: { maybeSingle: { data: invoice({ status: 'paid' }), error: null } }
		});

		await assert.rejects(
			() => resendInvoice({ admin, invoiceId: 'inv_1', projectId: 'proj_1' }),
			/only sent or overdue/i
		);
		assert.equal(admin.calls.updates.length, 0);
		assert.equal(admin.calls.inserts.length, 0);
		assert.equal(globalThis.__sentEmails.length, 0);
	});
});

// ---------------------------------------------------------------------------
// createCheckoutSession
// ---------------------------------------------------------------------------

describe('createCheckoutSession', () => {
	it('rejects a paid invoice without touching Stripe', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({});

		await assert.rejects(
			() =>
				createCheckoutSession({
					admin,
					invoice: invoice({ status: 'paid' }),
					project,
					origin: 'https://test.example'
				}),
			/Invoice is paid/
		);
		assert.equal(stripe.calls.create.length, 0);
	});

	it('re-presents an open stored session instead of minting a second one', async () => {
		const stripe = globalThis.__fakeStripe;
		stripe.__seed({ id: 'cs_open_1', url: 'https://x/open', status: 'open' });
		const admin = makeAdmin({});

		const url = await createCheckoutSession({
			admin,
			invoice: invoice({ stripe_checkout_session_id: 'cs_open_1' }),
			project,
			origin: 'https://test.example'
		});

		assert.equal(url, 'https://x/open');
		assert.equal(stripe.calls.create.length, 0);
	});

	it('reports payment processing when the stored session already completed', async () => {
		const stripe = globalThis.__fakeStripe;
		stripe.__seed({ id: 'cs_done_1', url: 'https://x/done', status: 'complete' });
		const admin = makeAdmin({});

		await assert.rejects(
			() =>
				createCheckoutSession({
					admin,
					invoice: invoice({ stripe_checkout_session_id: 'cs_done_1' }),
					project,
					origin: 'https://test.example'
				}),
			/already processing/
		);
		assert.equal(stripe.calls.create.length, 0);
	});

	it('mints with a stable idempotency key and persists through the status guard', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({
			invoices: { update: { data: [{ id: 'inv_1' }], error: null } }
		});

		const url = await createCheckoutSession({
			admin,
			invoice: invoice(),
			project,
			origin: 'https://test.example'
		});

		assert.match(url, /^https:\/\/checkout\.stripe\.com\/pay\//);
		assert.equal(stripe.calls.create.length, 1);
		assert.match(stripe.calls.create[0].idempotencyKey, /^mise-checkout-inv_1-none-[0-9a-f]{12}$/);
		// Stripe rejects custom_text.terms_of_service_acceptance unless
		// consent_collection.terms_of_service is 'required' (broke every
		// Pay now click 2026-10-10). Guard the pairing.
		assert.equal(stripe.calls.create[0].params?.consent_collection?.terms_of_service, 'required');
		assert.equal(admin.calls.updates.length, 1);
		assert.equal(admin.calls.updates[0].values.stripe_checkout_session_id, 'cs_test_1');
		assert.deepEqual(admin.calls.updates[0].in, { col: 'status', vals: ['sent', 'overdue'] });
	});

	it('two payers share one idempotency key: payer email and origin do not fork the key', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({
			invoices: { update: { data: [{ id: 'inv_1' }], error: null } }
		});

		await createCheckoutSession({
			admin,
			invoice: invoice(),
			project,
			origin: 'https://test.example',
			payerEmail: 'payer-a@example.com'
		});
		const keyA = stripe.calls.create[0].idempotencyKey;

		// Reset the fake but keep the invoice unclaimed (no session stored).
		globalThis.__fakeStripe = makeFakeStripe();
		const stripe2 = globalThis.__fakeStripe;
		const admin2 = makeAdmin({
			invoices: { update: { data: [{ id: 'inv_1' }], error: null } }
		});

		await createCheckoutSession({
			admin: admin2,
			invoice: invoice(),
			project,
			origin: 'https://www.test.example',
			payerEmail: 'payer-b@example.com'
		});
		const keyB = stripe2.calls.create[0].idempotencyKey;

		// Same key → Stripe idempotency returns one session, not two.
		assert.equal(keyA, keyB);
		// customer_email is the stable project client_email for both.
		assert.equal(stripe.calls.create[0].params.customer_email, project.client_email);
		assert.equal(stripe2.calls.create[0].params.customer_email, project.client_email);
	});

	it('orphans honestly: concurrent payment beats the save → expire the fresh session, report paid', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({
			invoices: {
				maybeSingle: { data: invoice({ status: 'paid' }), error: null },
				update: { data: [], error: null }
			}
		});

		await assert.rejects(
			() =>
				createCheckoutSession({
					admin,
					invoice: invoice(),
					project,
					origin: 'https://test.example'
				}),
			/already been paid/
		);
		// The orphaned session can never become a charge.
		assert.deepEqual(stripe.calls.expire, ['cs_test_1']);
	});

	it('transient save failure keeps the session alive so a retry recovers it', async () => {
		const stripe = globalThis.__fakeStripe;
		const inv = invoice();
		const admin = makeAdmin({
			invoices: {
				// First attempt: the DB write fails. Retry: it succeeds.
				update: [
					{ data: null, error: { message: 'connection reset' } },
					{ data: [{ id: 'inv_1' }], error: null }
				]
			}
		});
		const args = { admin, invoice: inv, project, origin: 'https://test.example' };

		// Attempt 1: loud failure, session NOT expired (still recoverable).
		await assert.rejects(() => createCheckoutSession(args), /Could not record/);
		assert.equal(stripe.calls.expire.length, 0);

		// Attempt 2 (same idempotency key): Stripe returns the SAME session,
		// the save succeeds, and the client gets a working URL.
		const url = await createCheckoutSession(args);
		assert.equal(stripe.calls.create.length, 2);
		assert.equal(
			stripe.calls.create[0].idempotencyKey,
			stripe.calls.create[1].idempotencyKey,
			'retry reuses the same idempotency key'
		);
		assert.match(url, /^https:\/\/checkout\.stripe\.com\/pay\/cs_test_1$/);
		assert.equal(admin.calls.updates[1].values.stripe_checkout_session_id, 'cs_test_1');
	});

	it('sends Stripe the stable client_email and persists paid_by_email', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({
			invoices: { update: { data: [{ id: 'inv_1' }], error: null } }
		});

		const url = await createCheckoutSession({
			admin,
			invoice: invoice(),
			project,
			origin: 'https://test.example',
			payerEmail: 'member@example.com'
		});

		assert.match(url, /^https:\/\/checkout\.stripe\.com\/pay\//);
		// P2 (CodeRabbit, PR #9 r2): Stripe's customer_email must be stable
		// across retries — the payer gets our system's receipt via
		// paid_by_email, not the Stripe receipt.
		assert.equal(stripe.calls.create[0].params.customer_email, project.client_email);
		// The guarded session save plus the best-effort payer persist.
		assert.equal(admin.calls.updates.length, 2);
		assert.equal(admin.calls.updates[1].values.paid_by_email, 'member@example.com');
	});

	it('falls back to client_email for Stripe and skips the payer persist without one', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({
			invoices: { update: { data: [{ id: 'inv_1' }], error: null } }
		});

		await createCheckoutSession({
			admin,
			invoice: invoice(),
			project,
			origin: 'https://test.example'
		});

		assert.equal(stripe.calls.create[0].params.customer_email, 'client@example.com');
		assert.equal(admin.calls.updates.length, 1);
	});

	it('a failed paid_by_email persist never breaks checkout', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({
			invoices: {
				// Guarded session save succeeds; the best-effort payer
				// persist fails (e.g. pre-023 schema without the column).
				update: [
					{ data: [{ id: 'inv_1' }], error: null },
					{ data: null, error: { message: 'column "paid_by_email" does not exist' } }
				]
			}
		});

		const url = await createCheckoutSession({
			admin,
			invoice: invoice(),
			project,
			origin: 'https://test.example',
			payerEmail: 'member@example.com'
		});

		assert.match(url, /^https:\/\/checkout\.stripe\.com\/pay\//);
		assert.equal(stripe.calls.create.length, 1);
	});

	it('fails closed when the existing session lookup errors: no fresh session minted', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({});
		// A transient Stripe failure (network, timeout) — the stored session
		// may still be open and payable, so minting a replacement would risk
		// a second real charge for the same invoice.
		stripe.checkout.sessions.retrieve = async () => {
			throw new Error('connect ECONNRESET');
		};

		await assert.rejects(
			() =>
				createCheckoutSession({
					admin,
					invoice: invoice({ stripe_checkout_session_id: 'cs_test_old' }),
					project,
					origin: 'https://test.example'
				}),
			/Could not verify the existing checkout session/
		);
		assert.equal(stripe.calls.create.length, 0, 'no replacement session may be minted');
	});

	it('mints a fresh session when the stored one is confirmed gone', async () => {
		const stripe = globalThis.__fakeStripe;
		const admin = makeAdmin({
			invoices: { update: { data: [{ id: 'inv_1' }], error: null } }
		});
		// The fake's retrieve throws code=resource_missing for unseeded ids —
		// Stripe confirming the session no longer exists is safe to replace.
		const url = await createCheckoutSession({
			admin,
			invoice: invoice({ stripe_checkout_session_id: 'cs_test_gone' }),
			project,
			origin: 'https://test.example'
		});

		assert.match(url, /^https:\/\/checkout\.stripe\.com\/pay\//);
		assert.equal(stripe.calls.create.length, 1);
	});
});
