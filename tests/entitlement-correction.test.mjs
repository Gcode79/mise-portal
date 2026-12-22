import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { applyBoundCheckoutGrant, resolveSignupBinding } from '../src/lib/entitlement.js';

// In-memory stand-in for the service-role client, with the exact chain
// shapes $lib/entitlement.js uses. Records every write for assertions.
function fakeAdmin({ users = [], failUpdate = false } = {}) {
	const state = {
		users: new Map(users.map((u) => [u.id, { ...u }])),
		terms: [],
		updates: []
	};
	const admin = {
		from(table) {
			if (table === 'users') {
				return {
					select: () => ({
						eq: (col, val) => ({
							single: async () => {
								const row = state.users.get(val);
								return row ? { data: { ...row }, error: null } : { data: null, error: { message: 'not found' } };
							}
						})
					}),
					update: (obj) => ({
						eq: async (col, val) => {
							if (failUpdate) return { error: { message: 'update failed' } };
							const row = state.users.get(val);
							if (row) Object.assign(row, obj);
							state.updates.push({ id: val, obj });
							return { error: null };
						}
					})
				};
			}
			if (table === 'terms_acceptances') {
				return {
					select: () => ({
						eq: (c1, v1) => ({
							eq: (c2, v2) => ({
								maybeSingle: async () => ({
									data: state.terms.find((t) => t[c1] === v1 && t[c2] === v2) || null
								})
							})
						})
					}),
					insert: async (row) => {
						state.terms.push(row);
						return { error: null };
					}
				};
			}
			throw new Error(`unexpected table ${table}`);
		}
	};
	return { admin, state };
}

const CONSENT = {
	tos_version: '2026-10-05',
	privacy_version: '2026-09-30',
	consent_ip: '203.0.113.9',
	consent_ua: 'test-agent',
	consent_at: '2026-12-04T00:00:00.000Z'
};
const GRANT = {
	userId: 'user-1',
	email: 'buyer@studio.test',
	planKey: 'studio',
	customerId: 'cus_bound',
	subscriptionStatus: 'trialing',
	consent: CONSENT
};

test('bound grant applies entitlement + terms to the bound user only', async () => {
	const { admin, state } = fakeAdmin({ users: [{ id: 'user-1', email: 'buyer@studio.test', role: 'client' }] });
	const result = await applyBoundCheckoutGrant(admin, GRANT);
	assert.equal(result.applied, true);
	const row = state.users.get('user-1');
	assert.equal(row.role, 'agency');
	assert.equal(row.plan, 'studio');
	assert.equal(row.subscription_status, 'trialing');
	assert.equal(row.stripe_customer_id, 'cus_bound');
	assert.equal(state.terms.length, 1);
	assert.equal(state.terms[0].user_id, 'user-1');
	assert.equal(state.terms[0].tos_version, '2026-10-05');
	assert.equal(state.terms[0].accepted_at, CONSENT.consent_at);
});

test('redelivery is idempotent: no duplicate terms row, values unchanged', async () => {
	const { admin, state } = fakeAdmin({ users: [{ id: 'user-1', email: 'buyer@studio.test', role: 'client' }] });
	await applyBoundCheckoutGrant(admin, GRANT);
	const again = await applyBoundCheckoutGrant(admin, GRANT);
	assert.equal(again.applied, true);
	assert.equal(state.terms.length, 1);
	assert.equal(state.users.get('user-1').stripe_customer_id, 'cus_bound');
});

test('email mismatch between binding and users row: refused, no writes', async () => {
	const { admin, state } = fakeAdmin({ users: [{ id: 'user-1', email: 'other@studio.test', role: 'client' }] });
	const result = await applyBoundCheckoutGrant(admin, GRANT);
	assert.equal(result.applied, false);
	assert.equal(result.reason, 'email_mismatch');
	assert.equal(state.updates.length, 0);
	assert.equal(state.terms.length, 0);
	assert.equal(state.users.get('user-1').role, 'client');
});

test('missing users row: throws so the webhook fails and Stripe retries', async () => {
	const { admin } = fakeAdmin();
	await assert.rejects(() => applyBoundCheckoutGrant(admin, GRANT), /no users row/);
});

test('admin is never demoted; plan, status, and customer still apply', async () => {
	const { admin, state } = fakeAdmin({ users: [{ id: 'user-1', email: 'buyer@studio.test', role: 'admin' }] });
	const result = await applyBoundCheckoutGrant(admin, GRANT);
	assert.equal(result.applied, true);
	assert.equal(state.users.get('user-1').role, 'admin');
	assert.equal(state.users.get('user-1').plan, 'studio');
});

test('users update failure throws (webhook must fail, not swallow a purchase)', async () => {
	const { admin } = fakeAdmin({ users: [{ id: 'user-1', email: 'buyer@studio.test', role: 'client' }], failUpdate: true });
	await assert.rejects(() => applyBoundCheckoutGrant(admin, GRANT), /users update failed/);
});

test('resolveSignupBinding: unauthenticated, mismatch, and the bound case', () => {
	assert.deepEqual(resolveSignupBinding(null, 'a@b.test'), { ok: false, reason: 'unauthenticated' });
	assert.deepEqual(resolveSignupBinding({ id: 'u1', email: 'a@b.test' }, 'c@d.test'), { ok: false, reason: 'email_mismatch' });
	assert.deepEqual(resolveSignupBinding({ id: 'u1', email: 'A@b.test' }, 'a@b.test'), { ok: true, userId: 'u1' });
});

test('wiring: webhook gates the grant on metadata.user_id; signup stamps it from the binding', async () => {
	const webhook = await readFile(new URL('../src/routes/api/webhooks/stripe/+server.js', import.meta.url), 'utf8');
	assert.match(webhook, /session\.metadata\?\.user_id/);
	assert.match(webhook, /applyBoundCheckoutGrant/);
	// The unbound path remains evidence-only containment.
	assert.match(webhook, /containment — evidence only, no account writes/);
	const signup = await readFile(new URL('../src/routes/signup/+page.server.js', import.meta.url), 'utf8');
	assert.match(signup, /user_id: binding\.userId/);
	assert.match(signup, /resolveSignupBinding\(locals\.user, email\)/);
	// The binding check sits below the containment gate, so contained
	// behavior is unchanged until the gate is lifted by a later release.
	assert.ok(signup.indexOf('if (PAID_SIGNUP_CONTAINED)') < signup.indexOf('resolveSignupBinding(locals.user'));
	assert.ok(signup.includes('const PAID_SIGNUP_CONTAINED = true;'));
});

test('the dead email-keyed grant modules are removed', () => {
	assert.equal(existsSync(new URL('../src/routes/admin/grants.js', import.meta.url)), false);
	assert.equal(existsSync(new URL('../src/routes/dashboard/grants.js', import.meta.url)), false);
	// The frozen library copy remains, untouched, as the preserved record.
	assert.equal(existsSync(new URL('../src/lib/grants.js', import.meta.url)), true);
});
