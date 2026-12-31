// Premium V2 · B4 — instrumentation: track.js, the rev_/vol_ funnels,
// and the ledger-only checkout.session.expired webhook branch.
//
// The webhook branch is driven behaviorally through the REAL POST
// handler with a signed fixture event (the cancellation-journey rig
// pattern, minimized): $lib/stripeMode.js is doubled so getStripe()
// returns a real SDK instance (signature verification is genuine,
// offline crypto) and $lib/supabaseAdmin.js is doubled with a
// recording admin. Assertions: the expired plan checkout is CLAIMED
// in the ledger and touches no other table; invoice-owned and
// plan-less sessions are not claimed.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import Stripe from 'stripe';

import { track } from '../src/lib/track.js';
import { revFunnel, volFunnel } from '../src/lib/metrics.js';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// ---------------------------------------------------------------- track.js
describe('B4 · track.js wrapper', () => {
	it('no-ops without a window (SSR/node) and never throws', () => {
		assert.equal(typeof window, 'undefined');
		assert.doesNotThrow(() => track('prd_trial_intent', { plan: 'studio' }));
	});

	it('forwards to window.umami.track when present; no-ops when absent/blocked', () => {
		const seen = [];
		globalThis.window = { umami: { track: (e, p) => seen.push([e, p]) } };
		try {
			track('prd_plan_selected', { plan: 'solo' });
			assert.deepEqual(seen, [['prd_plan_selected', { plan: 'solo' }]]);
			globalThis.window = {}; // ad-blocked shape
			assert.doesNotThrow(() => track('prd_plan_selected', { plan: 'solo' }));
			assert.equal(seen.length, 1);
			globalThis.window = { umami: { track: () => { throw new Error('blocked'); } } };
			assert.doesNotThrow(() => track('prd_error_shown', { surface: 'signup', error_code: '400' }));
		} finally {
			delete globalThis.window;
		}
	});

	it('the five prd_ events are wired at their firing points', () => {
		const signup = read('src/routes/signup/+page.svelte');
		assert.match(signup, /track\('prd_plan_selected', \{ plan: key \}\)/);
		assert.match(signup, /track\('prd_trial_intent', \{ plan, card_required: kind === 'primary' \}\)/);
		assert.match(read('src/lib/components/FormShell.svelte'), /track\('prd_error_shown', \{ surface: surface \?\? 'form', error_code: String\(result\.status \?\? 'unknown'\) \}\)/);
		assert.match(read('src/routes/dashboard/new/+page.svelte'), /track\('prd_project_created', \{ studio_id: data\.user\?\.id \}\)/);
		assert.match(read('src/routes/settings/+page.svelte'), /track\('prd_branding_saved', \{ studio_id: data\.user\?\.id \}\)/);
	});

	it('PORTAL_EVENTS_QUEUE is untouched by the prd_ wiring (integrations bus, not analytics)', () => {
		for (const rel of ['src/lib/track.js', 'src/lib/components/FormShell.svelte', 'src/routes/signup/+page.svelte']) {
			assert.ok(!read(rel).includes('PORTAL_EVENTS_QUEUE'), `${rel} must not reference the queue`);
		}
	});
});

// ---------------------------------------------------------------- funnels
const NOW = new Date('2026-12-18T12:00:00Z');

describe('B4 · revFunnel (rev_ family only)', () => {
	const users = [
		{ created_at: '2026-12-18T08:00:00Z' },
		{ created_at: '2026-12-17T08:00:00Z' },
		{ created_at: '2026-10-01T08:00:00Z' } // outside the 30d window
	];
	const ledger = [
		{ type: 'checkout.session.completed', created_at: '2026-12-18T09:00:00Z' },
		{ type: 'checkout.session.expired', created_at: '2026-12-18T10:00:00Z' },
		{ type: 'checkout.session.expired', created_at: '2026-12-17T10:00:00Z' },
		{ type: 'invoice.payment_failed', created_at: '2026-12-17T11:00:00Z' },
		{ type: 'customer.subscription.deleted', created_at: '2026-12-16T11:00:00Z' },
		{ type: 'charge.refunded', created_at: '2026-12-18T11:00:00Z' } // not a funnel stage
	];

	it('buckets per UTC day inside the window, zero-filled, with family totals', () => {
		const f = revFunnel(users, ledger, { days: 30, now: NOW });
		assert.equal(f.days.length, 30);
		assert.equal(f.days[29].day, '2026-12-18');
		assert.deepEqual(f.totals, {
			accountsCreated: 2,
			checkoutsCompleted: 1,
			checkoutsAbandoned: 2,
			paymentsFailed: 1,
			subscriptionsCancelled: 1
		});
		const d18 = f.days.find((d) => d.day === '2026-12-18');
		assert.equal(d18.accountsCreated, 1);
		assert.equal(d18.checkoutsAbandoned, 1);
	});

	it('carries NO volume fields — the families cannot be summed by accident', () => {
		const f = revFunnel(users, ledger, { days: 30, now: NOW });
		for (const k of Object.keys(f.totals)) {
			assert.ok(!/invoice|paidCents|issuedCents|fee|volume/i.test(k), `rev_ totals leak vol_ field: ${k}`);
		}
	});
});

describe('B4 · volFunnel (vol_ family only)', () => {
	const invoices = [
		{ sent_at: '2026-12-18T08:00:00Z', paid_at: '2026-12-18T09:00:00Z', amount_cents: 100000, take_rate_bps: 300 },
		{ sent_at: '2026-12-17T08:00:00Z', paid_at: null, amount_cents: 50000, take_rate_bps: 300 },
		{ sent_at: null, paid_at: null, amount_cents: 99900, take_rate_bps: 300 } // draft: neither issued nor paid
	];
	const released = [{ released_at: '2026-12-18T09:05:00Z' }, { released_at: '2026-12-18T09:06:00Z' }, { released_at: null }];

	it('derives issued/paid from sent_at/paid_at and accrues the fee on paid volume', () => {
		const f = volFunnel(invoices, released, { days: 30, now: NOW });
		assert.deepEqual(f.totals, {
			invoicesIssued: 2,
			issuedCents: 150000,
			invoicesPaid: 1,
			paidCents: 100000,
			feeAccruedCents: 3000, // 3% of the PAID invoice only
			filesReleased: 2
		});
	});

	it('carries NO revenue fields', () => {
		const f = volFunnel(invoices, released, { days: 30, now: NOW });
		for (const k of Object.keys(f.totals)) {
			assert.ok(!/account|checkout|subscription|mrr/i.test(k), `vol_ totals leak rev_ field: ${k}`);
		}
	});

	it('the admin page renders the families as separate panels with separate totals', () => {
		const page = read('src/routes/admin/metrics/+page.svelte');
		assert.match(page, /Revenue Journey — last 30 days \(rev_\)/);
		assert.match(page, /Client-Payment Volume — last 30 days \(vol_\)/);
		assert.match(page, /data\.revFunnel\.totals\.checkoutsAbandoned/);
		assert.match(page, /data\.volFunnel\.totals\.paidCents/);
		assert.ok(!/revFunnel\.totals\.[a-zA-Z]+ \+ data\.volFunnel/.test(page), 'no cross-family sum in the page');
		const server = read('src/routes/admin/metrics/+page.server.js');
		assert.match(server, /revFunnel\(users \|\| \[\], ledgerEvents \|\| \[\]/);
		assert.match(server, /volFunnel\(funnelInvoices \|\| \[\], releasedFiles \|\| \[\]/);
	});
});

// ------------------------------------------------- webhook expired branch
const WEBHOOK_SECRET = 'whsec_b4_fixture_secret';
process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.STRIPE_SECRET_KEY = 'sk_test_b4_fake';
process.env.STRIPE_MODE = 'test';

// Rig (the cancellation-journey pattern): the stripeMode double's
// getStripe() returns the client installed on globalThis.__b4Stripe —
// a REAL Stripe SDK instance, so signature verification in the
// handler is genuine offline crypto. The supabaseAdmin double returns
// the recording admin on globalThis.__b4Admin.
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
	if (!declared) throw new Error('Stripe mode is not declared for this environment (STRIPE_MODE). Billing is refused.');
	const actual = keyMode(secretKey);
	if (!actual) throw new Error('Stripe secret key has no recognizable mode prefix. Billing is refused.');
	if (actual !== declared) throw new Error('Stripe mode crossover refused.');
	return declared;
}
export function getStripe() { return globalThis.__b4Stripe; }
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
const fakeAdminModule = `
export function getAdminClient() { return globalThis.__b4Admin; }
`;
const fakeEmailModule = `
export function portalBaseUrl() { return 'https://miseportal.com'; }
export async function sendEmail() {}
export function buildInvoiceEmail() { return {}; }
export async function sendInvoiceEmail() {}
export async function notifyStudioPaymentFailed() {}
export async function notifyStudioPaymentRecovered() {}
`;
const b4Hooks = `
const fakes = {
	'$lib/stripeMode.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeStripeModeModule))},
	'$lib/supabaseAdmin.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeAdminModule))},
	'$lib/email.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeEmailModule))}
};
export async function resolve(specifier, context, nextResolve) {
	if (Object.prototype.hasOwnProperty.call(fakes, specifier)) return { url: fakes[specifier], shortCircuit: true };
	return nextResolve(specifier, context);
}
`;
register('data:text/javascript,' + encodeURIComponent(b4Hooks));
globalThis.__b4Stripe = new Stripe('sk_test_b4_fake');

function makeRecordingAdmin() {
	const calls = [];
	return {
		calls,
		from(table) {
			return {
				insert: async (row) => {
					calls.push({ table, op: 'insert', row });
					return { error: null };
				},
				select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
				update: async (row) => {
					calls.push({ table, op: 'update', row });
					return { error: null };
				}
			};
		}
	};
}

async function postEvent(POST, eventObject) {
	const payload = JSON.stringify({
		id: eventObject.id,
		type: eventObject.type,
		livemode: false,
		created: Math.floor(Date.now() / 1000),
		data: { object: eventObject.object }
	});
	const header = new Stripe('sk_test_b4_fake').webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
	const request = new Request('http://localhost/api/webhooks/stripe', {
		method: 'POST',
		headers: { 'stripe-signature': header, 'content-type': 'application/json' },
		body: payload
	});
	return POST({ request });
}

describe('B4 · checkout.session.expired — ledger-only branch', () => {
	let POST;
	before(async () => {
		({ POST } = await import('../src/routes/api/webhooks/stripe/+server.js'));
	});

	it('a plan checkout expiry is claimed in the ledger and writes NOTHING else', async () => {
		globalThis.__b4Admin = makeRecordingAdmin();
		const res = await postEvent(POST, {
			id: 'evt_b4_expired_1',
			type: 'checkout.session.expired',
			object: { id: 'cs_test_expired_1', mode: 'subscription', metadata: { plan: 'studio', email: 'buyer@example.com' } }
		});
		assert.equal(res.status, 200);
		const calls = globalThis.__b4Admin.calls;
		assert.equal(calls.length, 1, `expected exactly the ledger claim, got ${JSON.stringify(calls)}`);
		assert.equal(calls[0].table, 'processed_stripe_events');
		assert.deepEqual(calls[0].row, { event_id: 'evt_b4_expired_1', type: 'checkout.session.expired' });
	});

	it('an invoice-owned session expiry is NOT claimed here (Connect owns it)', async () => {
		globalThis.__b4Admin = makeRecordingAdmin();
		const res = await postEvent(POST, {
			id: 'evt_b4_expired_2',
			type: 'checkout.session.expired',
			object: { id: 'cs_test_expired_2', mode: 'payment', metadata: { invoice_id: 'inv_1', plan: 'studio' } }
		});
		assert.equal(res.status, 200);
		assert.equal(globalThis.__b4Admin.calls.length, 0);
	});

	it('a plan-less session expiry is not claimed', async () => {
		globalThis.__b4Admin = makeRecordingAdmin();
		const res = await postEvent(POST, {
			id: 'evt_b4_expired_3',
			type: 'checkout.session.expired',
			object: { id: 'cs_test_expired_3', mode: 'subscription', metadata: {} }
		});
		assert.equal(res.status, 200);
		assert.equal(globalThis.__b4Admin.calls.length, 0);
	});
});
