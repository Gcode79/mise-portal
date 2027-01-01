// Premium V2 · B5 — post-checkout first-session issuance (ONBOARDING
// §3, the 5→4 merge). The decision module is exercised behaviorally
// across every leg of its security contract; the endpoint and the
// signup success_url are pinned at source level (their live legs —
// Stripe retrieve, Supabase generateLink, the /auth/callback
// exchange — are integration surfaces, and the callback's own header
// records the PKCE project-setting caveat that keeps B5 flagged
// until QA verifies it live).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { evaluateFirstSessionExchange, FIRST_SESSION_WINDOW_SECONDS } from '../src/lib/firstSession.js';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const NOW = 1_800_000_000; // fixed clock (unix seconds)
const boundSession = (overrides = {}) => ({
	mode: 'subscription',
	status: 'complete',
	created: NOW - 600,
	customer: 'cus_bound_1',
	metadata: {
		user_id: 'user_bound_1',
		environment: 'test',
		plan: 'studio',
		email: 'buyer@example.com'
	},
	...overrides
});
const boundRow = { id: 'user_bound_1', email: 'buyer@example.com', stripe_customer_id: 'cus_bound_1' };
const evaluate = (args) =>
	evaluateFirstSessionExchange({ declaredMode: 'test', nowSeconds: NOW, ...args });

describe('B5 · the happy path', () => {
	it('a bound, complete, fresh, unused session for the webhook-bound account issues', () => {
		const v = evaluate({ session: boundSession(), userRow: boundRow, authUser: { last_sign_in_at: null } });
		assert.deepEqual(v, { ok: true, userId: 'user_bound_1' });
	});
	it('a sign-in BEFORE the checkout was created does not block issuance', () => {
		const before = new Date((NOW - 3600) * 1000).toISOString();
		const v = evaluate({ session: boundSession(), userRow: boundRow, authUser: { last_sign_in_at: before } });
		assert.equal(v.ok, true);
	});
});

describe('B5 · refusals — every leg fails closed', () => {
	it('no binding (Payment Link / legacy session): no_binding', () => {
		const s = boundSession();
		delete s.metadata.user_id;
		assert.equal(evaluate({ session: s, userRow: boundRow, authUser: null }).reason, 'no_binding');
	});
	it('environment crossover: mode_mismatch', () => {
		const s = boundSession();
		s.metadata.environment = 'live';
		assert.equal(evaluate({ session: s, userRow: boundRow, authUser: null }).reason, 'mode_mismatch');
		assert.equal(
			evaluateFirstSessionExchange({ session: boundSession(), userRow: boundRow, authUser: null, declaredMode: null, nowSeconds: NOW }).reason,
			'mode_mismatch'
		);
	});
	it('session not complete (open/expired): not_complete', () => {
		assert.equal(evaluate({ session: boundSession({ status: 'open' }), userRow: boundRow, authUser: null }).reason, 'not_complete');
		assert.equal(evaluate({ session: boundSession({ status: 'expired' }), userRow: boundRow, authUser: null }).reason, 'not_complete');
		assert.equal(evaluate({ session: boundSession({ mode: 'payment' }), userRow: boundRow, authUser: null }).reason, 'not_complete');
	});
	it('outside the issuance window: stale', () => {
		const old = boundSession({ created: NOW - FIRST_SESSION_WINDOW_SECONDS - 1 });
		assert.equal(evaluate({ session: old, userRow: boundRow, authUser: null }).reason, 'stale');
		const edge = boundSession({ created: NOW - FIRST_SESSION_WINDOW_SECONDS });
		assert.equal(evaluate({ session: edge, userRow: boundRow, authUser: { last_sign_in_at: null } }).ok, true, 'the window edge itself still issues');
	});
	it('single-use: an already-stamped session is refused', () => {
		const s = boundSession();
		s.metadata.first_session_issued_at = new Date((NOW - 60) * 1000).toISOString();
		assert.equal(evaluate({ session: s, userRow: boundRow, authUser: null }).reason, 'already_issued');
	});
	it('wrong account: the row must be the bound account (account_missing / customer_mismatch)', () => {
		assert.equal(evaluate({ session: boundSession(), userRow: null, authUser: null }).reason, 'account_missing');
		assert.equal(
			evaluate({ session: boundSession(), userRow: { ...boundRow, id: 'user_other' }, authUser: null }).reason,
			'account_missing'
		);
		// The webhook has not landed: no customer on the row yet.
		assert.equal(
			evaluate({ session: boundSession(), userRow: { ...boundRow, stripe_customer_id: null }, authUser: null }).reason,
			'customer_mismatch'
		);
		// A different customer than the session's: not the bound account's checkout.
		assert.equal(
			evaluate({ session: boundSession(), userRow: { ...boundRow, stripe_customer_id: 'cus_other' }, authUser: null }).reason,
			'customer_mismatch'
		);
	});
	it('expiry of the first-login condition: a sign-in after checkout creation refuses', () => {
		const after = new Date((NOW - 60) * 1000).toISOString(); // signed in 9 min after checkout, before this exchange
		assert.equal(evaluate({ session: boundSession(), userRow: boundRow, authUser: { last_sign_in_at: after } }).reason, 'already_signed_in');
	});
});

describe('B5 · endpoint + signup wiring (source pins)', () => {
	const endpoint = read('src/routes/auth/first-session/+server.js');
	const signup = read('src/routes/signup/+page.server.js');

	it('signup returns to the exchange with Stripe\u2019s session-id substitution', () => {
		assert.match(signup, /success_url: `\$\{url\.origin\}\/auth\/first-session\?session_id=\{CHECKOUT_SESSION_ID\}`/);
		assert.ok(!signup.includes('success_url: `${url.origin}/dashboard?welcome=agency`'), 'the direct-dashboard return is replaced');
	});

	it('the endpoint retrieves the session from Stripe — it trusts no return parameter but the id', () => {
		assert.match(endpoint, /getStripe\(\)\.checkout\.sessions\.retrieve\(sessionId\)/);
		assert.match(endpoint, /\/\^cs_\[A-Za-z0-9_\]\+\$\/\.test\(sessionId\)/);
	});

	it('the single-use stamp is written BEFORE the link is generated', () => {
		const stampAt = endpoint.indexOf('await getStripe().checkout.sessions.update');
		const linkAt = endpoint.indexOf('admin.auth.admin.generateLink');
		assert.ok(stampAt > -1 && linkAt > stampAt, 'stamp precedes issuance');
		assert.match(endpoint, /first_session_issued_at/);
	});

	it('issuance rides the existing callback machinery to the dashboard welcome state', () => {
		assert.match(endpoint, /type: 'magiclink'/);
		assert.match(endpoint, /\/auth\/callback\?next=/);
		assert.match(endpoint, /\/dashboard\?welcome=agency/);
	});

	it('every refusal falls back to the ordinary sign-in path (no dead end)', () => {
		assert.match(endpoint, /const FALLBACK = '\/login\?next=%2Fdashboard';/);
		assert.ok((endpoint.match(/redirect\(303, FALLBACK\)/g) ?? []).length >= 5, 'all refusal paths use the fallback');
	});

	it('the single-use claim is ownership-verified (random token + re-retrieval), never logged raw', () => {
		assert.match(endpoint, /crypto\.randomUUID\(\)/, 'stamp carries a per-exchange random token');
		assert.ok((endpoint.match(/await claimIsOurs\(\)/g) ?? []).length >= 2, 'claim re-checked after stamping and again before handing out the link');
		assert.ok(!endpoint.includes('for session ${session.id}'), 'full cs_ id is never logged');
		assert.match(endpoint, /sessionTag\(session\.id\)/, 'log lines carry only the hashed tag');
	});

	it('paid-signup containment is untouched (a release control, not UX friction)', () => {
		assert.match(signup, /const PAID_SIGNUP_CONTAINED = true;/);
	});
});
