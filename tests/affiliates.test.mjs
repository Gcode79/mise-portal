// tests/affiliates.test.mjs
//
// Mise Partners affiliate-logic tests. Pure logic + in-memory fake admin —
// no database, no network, no SvelteKit. Run with: npm test
//
// Covers: ref-code normalization, unique-code generation (incl. collision
// retry), commission math (200% first month / 30% annual, all tiers
// White-Label included), one-attribution-per-customer idempotency, and the 30-day
// refund clawback. The DB half (migration 042 tables, UNIQUE(user_id), grant
// contract) is verified by the deploy prompt's Phase 1 schema checks.

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
	REF_COOKIE_NAME,
	REF_COOKIE_DAYS,
	PAYOUT_QUALIFY_DAYS,
	CLAWBACK_DAYS,
	normalizeRefCode,
	generateUniqueCode,
	findAffiliateByCode,
	commissionForAttribution,
	recordAttributionForFirstPayment,
	clawbackAttribution
} from '../src/lib/affiliates.js';
import { PLANS } from '../src/lib/pricing.js';

// Minimal in-memory stand-in for the service-role client. Only the query
// shapes affiliates.js uses are implemented.
function makeAdmin(seed = {}) {
	const state = {
		users: seed.users || [],
		affiliates: seed.affiliates || [],
		attributions: seed.attributions || [],
		...seed.extra
	};
	return {
		state,
		from(table) {
			const rows = state[table === 'affiliate_attributions' ? 'attributions' : table];
			const q = {
				_eq: [],
				_select: null,
				matches(r) {
					return q._eq.every(([c, v]) => (c.endsWith(':gte') ? r[c.slice(0, -4)] >= v : r[c] === v));
				},
				select(cols) {
					q._select = cols;
					return q;
				},
				eq(col, val) {
					q._eq.push([col, val]);
					return q;
				},
				gte(col, val) {
					q._eq.push([col + ':gte', val]);
					return q;
				},
				// Thenable: `await q` yields { data: all matching rows }.
				then(resolve) {
					resolve({ data: rows.filter((r) => q.matches(r)), error: null });
				},
				maybeSingle() {
					const found = rows.find((r) => q.matches(r)) || null;
					return Promise.resolve({ data: found, error: null });
				},
				insert(row) {
					// UNIQUE(affiliate_attributions.user_id) — one commission
					// per customer ever, even under redelivered webhooks.
					if (table === 'affiliate_attributions' && rows.some((r) => r.user_id === row.user_id)) {
						return {
							select() {
								return {
									maybeSingle: () =>
										Promise.resolve({
											data: null,
											error: { message: 'duplicate key value violates unique constraint "affiliate_attributions_user_id_key"' }
										})
								};
							}
						};
					}
					rows.push({ ...row });
					return {
						select() {
							return { maybeSingle: () => Promise.resolve({ data: { ...row }, error: null }) };
						}
					};
				},
				update(patch) {
					const u = { _eq: [] };
					u.eq = (col, val) => {
						u._eq.push([col, val]);
						return u;
					};
					u.then = (resolve) => {
						rows.forEach((r) => {
							if (u._eq.every(([c, v]) => r[c] === v)) Object.assign(r, patch);
						});
						resolve({ data: null, error: null });
					};
					return u;
				}
			};
			return q;
		}
	};
}

describe('normalizeRefCode', () => {
	it('uppercases and strips invalid characters', () => {
		assert.equal(normalizeRefCode('maria-7x2q'), 'MARIA-7X2Q');
		assert.equal(normalizeRefCode(' maria 7x2q! '), 'MARIA7X2Q');
	});
	it('caps at 24 chars', () => {
		assert.equal(normalizeRefCode('A'.repeat(40)).length, 24);
	});
	it('empty/null → empty string', () => {
		assert.equal(normalizeRefCode(''), '');
		assert.equal(normalizeRefCode(null), '');
	});
});

describe('generateUniqueCode', () => {
	it('builds FIRSTNAME-XXXX codes from the partner name', async () => {
		const admin = makeAdmin();
		const code = await generateUniqueCode(admin, 'Maria Santos');
		assert.match(code, /^MARIA-[A-Z2-9]{4}$/);
	});
	it('retries on collision', async () => {
		const admin = makeAdmin({ affiliates: [{ code: 'X' }] });
		let calls = 0;
		const orig = admin.from.bind(admin);
		admin.from = (t) => {
			const q = orig(t);
			if (t === 'affiliates') {
				const inner = q.maybeSingle.bind(q);
				q.maybeSingle = () => {
					calls += 1;
					// First two candidates "collide", third is free.
					return Promise.resolve({ data: calls < 3 ? { code: 'taken' } : null, error: null });
				};
			}
			return q;
		};
		const code = await generateUniqueCode(admin, 'Maria');
		assert.match(code, /^MARIA-[A-Z2-9]{4}$/);
		assert.equal(calls, 3);
	});
	it('falls back to PARTNER when the name has no letters', async () => {
		const admin = makeAdmin();
		const code = await generateUniqueCode(admin, '123');
		assert.match(code, /^PARTNER-[A-Z2-9]{4}$/);
	});
});

describe('findAffiliateByCode', () => {
	const seed = () => ({
		affiliates: [
			{ id: 'aff-1', code: 'MARIA-7X2Q', status: 'active', name: 'Maria' },
			{ id: 'aff-2', code: 'PAUSED-1', status: 'paused', name: 'Paused' }
		]
	});
	it('finds an active affiliate, case-insensitively', async () => {
		const admin = makeAdmin(seed());
		const row = await findAffiliateByCode(admin, 'maria-7x2q');
		assert.equal(row?.id, 'aff-1');
	});
	it('returns null for unknown codes', async () => {
		assert.equal(await findAffiliateByCode(makeAdmin(seed()), 'NOPE-1234'), null);
	});
	it('returns null for inactive affiliates', async () => {
		assert.equal(await findAffiliateByCode(makeAdmin(seed()), 'PAUSED-1'), null);
	});
	it('returns null for blank input without hitting the DB', async () => {
		const admin = makeAdmin(seed());
		let queried = false;
		const orig = admin.from.bind(admin);
		admin.from = (...a) => {
			queried = true;
			return orig(...a);
		};
		assert.equal(await findAffiliateByCode(admin, '   '), null);
		assert.equal(queried, false);
	});
});

describe('commissionForAttribution', () => {
	it('pays 200% of the first monthly payment', () => {
		assert.equal(commissionForAttribution(2900, 'month'), 5800); // Solo $29 → $58
		assert.equal(commissionForAttribution(4900, 'month'), 9800); // Studio $49 → $98
		assert.equal(commissionForAttribution(9900, 'month'), 19800); // White-Label $99 → $198
	});
	it('pays 30% of the annual payment', () => {
		assert.equal(commissionForAttribution(29000, 'year'), 8700); // Solo $290 → $87
		assert.equal(commissionForAttribution(49000, 'year'), 14700); // Studio $490 → $147
		assert.equal(commissionForAttribution(99000, 'year'), 29700); // White-Label $990 → $297
	});
	it('rounds annual cents to the nearest cent', () => {
		assert.equal(commissionForAttribution(3333, 'year'), 1000);
	});
	it('pays nothing on zero/invalid amounts', () => {
		assert.equal(commissionForAttribution(0, 'month'), 0);
		assert.equal(commissionForAttribution(-100, 'month'), 0);
		assert.equal(commissionForAttribution(NaN, 'year'), 0);
	});
});

describe('recordAttributionForFirstPayment', () => {
	const seed = () => ({
		users: [{ id: 'user-1', ref_code: 'maria-7x2q' }],
		affiliates: [{ id: 'aff-1', code: 'MARIA-7X2Q', status: 'active' }],
		attributions: []
	});
	it('records one pending attribution with a 60-day payable_at', async () => {
		const admin = makeAdmin(seed());
		const before = Date.now();
		const out = await recordAttributionForFirstPayment(admin, {
			userId: 'user-1',
			plan: 'studio',
			interval: 'month',
			amountCents: 4900
		});
		assert.ok(out?.id);
		assert.equal(out.commission_cents, 9800);
		const row = admin.state.attributions[0];
		assert.equal(row.status, 'pending');
		assert.equal(row.event_type, 'first_payment');
		const payableIn = new Date(row.payable_at).getTime() - before;
		const days = payableIn / 86400000;
		assert.ok(days > PAYOUT_QUALIFY_DAYS - 1 && days < PAYOUT_QUALIFY_DAYS + 1, `payable_at ≈ ${PAYOUT_QUALIFY_DAYS} days out (got ${days.toFixed(2)}d)`);
		assert.equal(PAYOUT_QUALIFY_DAYS, 60);
	});
	it('is idempotent: a second first-payment event for the same customer is a no-op', async () => {
		const admin = makeAdmin(seed());
		const args = { userId: 'user-1', plan: 'studio', interval: 'month', amountCents: 4900 };
		const first = await recordAttributionForFirstPayment(admin, args);
		const second = await recordAttributionForFirstPayment(admin, args);
		assert.ok(first);
		assert.equal(second, null);
		assert.equal(admin.state.attributions.length, 1);
	});
	it('includes White-Label plans at the same terms (tier launched 2026-10-27)', async () => {
		const admin = makeAdmin(seed());
		const out = await recordAttributionForFirstPayment(admin, {
			userId: 'user-1',
			plan: 'whitelabel',
			interval: 'month',
			amountCents: 9900
		});
		assert.ok(out?.id);
		assert.equal(out.commission_cents, 19800); // 200% of $99 = $198
		assert.equal(admin.state.attributions.length, 1);
		assert.equal(admin.state.attributions[0].plan, 'whitelabel');
		assert.equal(admin.state.attributions[0].status, 'pending'); // same 60-day gate + 30-day clawback machinery
	});
	it('ignores customers with no ref_code', async () => {
		const admin = makeAdmin({ users: [{ id: 'user-9', ref_code: null }], affiliates: [], attributions: [] });
		const out = await recordAttributionForFirstPayment(admin, {
			userId: 'user-9',
			plan: 'solo',
			interval: 'month',
			amountCents: 2900
		});
		assert.equal(out, null);
	});
	it('ignores unknown or inactive affiliate codes', async () => {
		const admin = makeAdmin({
			users: [{ id: 'user-1', ref_code: 'dead-code' }],
			affiliates: [{ id: 'aff-9', code: 'DEAD-CODE', status: 'paused' }],
			attributions: []
		});
		assert.equal(
			await recordAttributionForFirstPayment(admin, { userId: 'user-1', plan: 'solo', interval: 'month', amountCents: 2900 }),
			null
		);
	});
});

describe('clawbackAttribution', () => {
	it('voids a pending attribution when the refund lands within 30 days', async () => {
		const attributedAt = new Date(Date.now() - 10 * 86400000).toISOString();
		const admin = makeAdmin({
			users: [{ id: 'user-1', stripe_customer_id: 'cus_123' }],
			affiliates: [],
			attributions: [{ id: 'atr-1', user_id: 'user-1', status: 'pending', created_at: attributedAt }]
		});
		const clawed = await clawbackAttribution(admin, 'cus_123');
		assert.equal(clawed, true);
		assert.equal(admin.state.attributions[0].status, 'clawed_back');
		assert.equal(CLAWBACK_DAYS, 30);
	});
	it('leaves attributions older than 30 days alone', async () => {
		const attributedAt = new Date(Date.now() - 45 * 86400000).toISOString();
		const admin = makeAdmin({
			users: [{ id: 'user-1', stripe_customer_id: 'cus_123' }],
			affiliates: [],
			attributions: [{ id: 'atr-1', user_id: 'user-1', status: 'pending', created_at: attributedAt }]
		});
		const clawed = await clawbackAttribution(admin, 'cus_123');
		assert.equal(clawed, false);
		assert.equal(admin.state.attributions[0].status, 'pending');
	});
	it('returns false when there is nothing to claw back', async () => {
		const admin = makeAdmin({ users: [], affiliates: [], attributions: [] });
		assert.equal(await clawbackAttribution(admin, 'cus_nobody'), false);
	});
});

describe('cookie constants', () => {
	it('matches the spec: mise_ref, 90-day last-click', () => {
		assert.equal(REF_COOKIE_NAME, 'mise_ref');
		assert.equal(REF_COOKIE_DAYS, 90);
	});
});

describe('the six bounty values, welded to the price table (bounty ruling, 2026-10-27)', () => {
	// 3 tiers x 2 paths: monthly = 200% of the monthly price, annual = 30%
	// of the yearly price. Derived from PLANS so a price change breaks
	// this pin until the bounty table is re-ruled — and the literal cents
	// are asserted too, so the published numbers can never drift silently.
	// Annual values live in code/terms only until annual checkout exists;
	// the /partners page publishes the monthly column alone.
	const EXPECTED = {
		solo: { month: 5800, year: 8700 },
		studio: { month: 9800, year: 14700 },
		whitelabel: { month: 19800, year: 29700 }
	};
	for (const [key, want] of Object.entries(EXPECTED)) {
		it(`${key}: $${want.month / 100} monthly / $${want.year / 100} annual`, () => {
			const plan = PLANS[key];
			assert.ok(plan, `PLANS.${key} exists`);
			assert.equal(commissionForAttribution(plan.price * 100, 'month'), want.month);
			assert.equal(commissionForAttribution(plan.yearly * 100, 'year'), want.year);
			assert.equal(want.month, plan.price * 200);
			assert.equal(want.year, Math.round(plan.yearly * 30));
		});
	}
});
