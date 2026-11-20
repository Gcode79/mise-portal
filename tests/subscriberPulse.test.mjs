// tests/subscriberPulse.test.mjs
//
// Subscriber Pulse tests (spec: pulse-v1-spec.md §§2/4/5/6/8/9).
// Pure logic — no database, no network, no SvelteKit. Every case
// injects `now`, so the suite is deterministic.
// Run with: npm test  (node --test tests/)
//
// Covers the owner's three named areas — throttled last_active_at
// updates, milestone progression (first_project → first_vault_lock →
// first_client_share), nudge idempotency + dunning cross-suppression
// — plus the §9 scoring boundaries, episode reset, weekly cap,
// exclusions, and trial copy-variant selection. The DB half (the
// migration 065 UNIQUE and RLS posture) is covered by the §9 SQL
// harness at deploy time, not here.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	TOUCH_WINDOW_MS,
	WEEKLY_CAP,
	shouldTouchActivity,
	daysInactiveFor,
	tierFor,
	highestMarkFor,
	advancedWatermark,
	nudgeLogKey,
	dueMarkFor,
	episodeStateFor,
	weeklyCapReached,
	milestoneFor,
	dunningSuppressionFor,
	isSuppressedByDunning,
	exclusionReasonFor,
	isExcluded,
	copyVariantFor
} from '../src/lib/subscriberPulse.js';

const NOW = new Date('2026-11-20T19:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** @param {number} ms @returns {string} ISO timestamp ms before NOW */
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();

describe('shouldTouchActivity — throttled last_active_at updates (§2)', () => {
	it('touches when the account has never been observed (null last value)', () => {
		assert.equal(shouldTouchActivity(null, NOW), true);
		assert.equal(shouldTouchActivity(undefined, NOW), true);
	});

	it('does not touch inside the 1-hour window', () => {
		assert.equal(shouldTouchActivity(ago(30 * 60 * 1000), NOW), false);
		assert.equal(shouldTouchActivity(ago(59 * 60 * 1000), NOW), false);
	});

	it('does not touch at exactly one window old — the stored value must be MORE than 1 hour old', () => {
		assert.equal(shouldTouchActivity(ago(TOUCH_WINDOW_MS), NOW), false);
	});

	it('touches once past the window', () => {
		assert.equal(shouldTouchActivity(ago(TOUCH_WINDOW_MS + 1), NOW), true);
		assert.equal(shouldTouchActivity(ago(3 * HOUR), NOW), true);
		assert.equal(shouldTouchActivity(ago(2 * DAY), NOW), true);
	});
});

describe('daysInactiveFor / tierFor — health scoring (§4)', () => {
	it('floors partial days', () => {
		assert.equal(daysInactiveFor(ago(2 * DAY + 23 * HOUR), NOW), 2);
		assert.equal(daysInactiveFor(ago(3 * DAY), NOW), 3);
		assert.equal(daysInactiveFor(ago(7 * DAY + HOUR), NOW), 7);
	});

	it('returns null for a never-observed account (measured from the backfill, never created_at)', () => {
		assert.equal(daysInactiveFor(null, NOW), null);
		assert.equal(tierFor(null), null);
	});

	it('0, 1, 2 days inactive → active, no mark due', () => {
		for (const d of [0, 1, 2]) {
			assert.equal(tierFor(d), 'active');
			assert.equal(highestMarkFor(d), null);
		}
	});

	it('exactly 3 and 4 days → slipping, day-3 mark', () => {
		for (const d of [3, 4]) {
			assert.equal(tierFor(d), 'slipping');
			assert.equal(highestMarkFor(d), 3);
		}
	});

	it('exactly 5 and 6 days → slipping, day-5 mark', () => {
		for (const d of [5, 6]) {
			assert.equal(tierFor(d), 'slipping');
			assert.equal(highestMarkFor(d), 5);
		}
	});

	it('exactly 7 days, and 30 → inactive, day-7 mark', () => {
		for (const d of [7, 30]) {
			assert.equal(tierFor(d), 'inactive');
			assert.equal(highestMarkFor(d), 7);
		}
	});
});

describe('milestoneFor — milestone progression (§§2/7)', () => {
	it('no projects → first_project', () => {
		assert.equal(
			milestoneFor({ hasProject: false, hasVaultLock: false, hasClientShare: false }),
			'first_project'
		);
	});

	it('project only → first_vault_lock', () => {
		assert.equal(
			milestoneFor({ hasProject: true, hasVaultLock: false, hasClientShare: false }),
			'first_vault_lock'
		);
	});

	it('project + lock → first_client_share', () => {
		assert.equal(
			milestoneFor({ hasProject: true, hasVaultLock: true, hasClientShare: false }),
			'first_client_share'
		);
	});

	it('all three → dashboard fallback', () => {
		assert.equal(
			milestoneFor({ hasProject: true, hasVaultLock: true, hasClientShare: true }),
			'dashboard'
		);
	});

	it('the ladder is ordered: a share without a lock still resolves to the lock first', () => {
		assert.equal(
			milestoneFor({ hasProject: true, hasVaultLock: false, hasClientShare: true }),
			'first_vault_lock'
		);
	});
});

describe('nudge idempotency — log key, watermark, due-ness (§§3/5)', () => {
	const streakA = '2026-11-13T19:00:00.000Z';
	const streakB = '2026-11-18T19:00:00.000Z';

	it('the same account + mark + episode start produces the same unique key', () => {
		assert.equal(nudgeLogKey('agency-1', 'day3', streakA), nudgeLogKey('agency-1', 'day3', streakA));
	});

	it('a new episode (different streak start) produces a different key — its insert never collides with the old episode', () => {
		assert.notEqual(nudgeLogKey('agency-1', 'day3', streakA), nudgeLogKey('agency-1', 'day3', streakB));
		assert.notEqual(nudgeLogKey('agency-1', 'day3', streakA), nudgeLogKey('agency-1', 'day5', streakA));
		assert.notEqual(nudgeLogKey('agency-1', 'day3', streakA), nudgeLogKey('agency-2', 'day3', streakA));
	});

	it('the watermark advances monotonically and never moves backward', () => {
		assert.equal(advancedWatermark('none', 'day3'), 'day3');
		assert.equal(advancedWatermark('day3', 'day5'), 'day5');
		assert.equal(advancedWatermark('day3', 'day7'), 'day7');
		assert.equal(advancedWatermark('day5', 'day3'), 'day5');
		assert.equal(advancedWatermark('day7', 'day5'), 'day7');
	});

	it('day 6, nothing sent → day-5 is the highest due mark (not day-3, not both)', () => {
		assert.equal(dueMarkFor({ daysInactive: 6, watermark: 'none', sentKeys: [] }), 'day5');
	});

	it('a second send for the same mark in the same episode is refused — the log blocks it even when the watermark lagged (crash-after-insert)', () => {
		assert.equal(dueMarkFor({ daysInactive: 3, watermark: 'none', sentKeys: ['day3'] }), null);
		assert.equal(dueMarkFor({ daysInactive: 4, watermark: 'none', sentKeys: new Set(['day3']) }), null);
	});

	it('the watermark alone also refuses a repeat', () => {
		assert.equal(dueMarkFor({ daysInactive: 4, watermark: 'day3', sentKeys: [] }), null);
		assert.equal(dueMarkFor({ daysInactive: 9, watermark: 'day7', sentKeys: [] }), null);
	});

	it('day 9 with day-7 already logged → nothing due; lower marks are dead for this streak', () => {
		assert.equal(dueMarkFor({ daysInactive: 9, watermark: 'day7', sentKeys: ['day3', 'day5', 'day7'] }), null);
		assert.equal(dueMarkFor({ daysInactive: 9, watermark: 'day5', sentKeys: ['day7'] }), null);
	});

	it('the next mark in the ladder stays due after the previous one sent', () => {
		assert.equal(dueMarkFor({ daysInactive: 5, watermark: 'day3', sentKeys: ['day3'] }), 'day5');
		assert.equal(dueMarkFor({ daysInactive: 7, watermark: 'day5', sentKeys: ['day3', 'day5'] }), 'day7');
	});

	it('no mark is due before day 3', () => {
		assert.equal(dueMarkFor({ daysInactive: 2, watermark: 'none', sentKeys: [] }), null);
		assert.equal(dueMarkFor({ daysInactive: null, watermark: 'none', sentKeys: [] }), null);
	});
});

describe('episode reset (§5 step 2)', () => {
	it('activity advancing last_active_at opens a fresh watermark cycle', () => {
		const state = episodeStateFor({ lastActiveAt: ago(0), episodeStartedAt: ago(9 * DAY), watermark: 'day5' });
		assert.equal(state.reset, true);
		assert.equal(state.watermark, 'none');
		assert.equal(state.episodeStartedAt, ago(0));
	});

	it('an unchanged last_active_at leaves the cycle untouched', () => {
		const start = ago(6 * DAY);
		const state = episodeStateFor({ lastActiveAt: start, episodeStartedAt: start, watermark: 'day5' });
		assert.equal(state.reset, false);
		assert.equal(state.watermark, 'day5');
	});

	it('no send occurs for the new episode before its own day 3, and its day-3 is due on its own streak', () => {
		assert.equal(dueMarkFor({ daysInactive: 2, watermark: 'none', sentKeys: [] }), null);
		assert.equal(dueMarkFor({ daysInactive: 3, watermark: 'none', sentKeys: [] }), 'day3');
	});
});

describe('weeklyCapReached (§5 step 5)', () => {
	it('2 sends inside 7 days → capped (even across an episode boundary)', () => {
		assert.equal(weeklyCapReached([ago(6 * DAY), ago(1 * DAY)], NOW), true);
		assert.equal(weeklyCapReached([ago(1 * DAY), ago(2 * HOUR)], NOW), true);
	});

	it('1 send inside 7 days → allowed', () => {
		assert.equal(weeklyCapReached([ago(1 * DAY)], NOW), false);
		assert.equal(weeklyCapReached([], NOW), false);
	});

	it('sends older than 7 days do not count', () => {
		assert.equal(weeklyCapReached([ago(8 * DAY), ago(9 * DAY)], NOW), false);
		assert.equal(WEEKLY_CAP, 2);
	});
});

describe('dunning cross-suppression (§6)', () => {
	const clean = { invoices: [{ status: 'paid', due_at: ago(10 * DAY) }], subscriptionStatus: 'active', now: NOW };

	it('an overdue invoice suppresses', () => {
		assert.equal(
			dunningSuppressionFor({ invoices: [{ status: 'overdue', due_at: ago(2 * DAY) }], subscriptionStatus: 'active', now: NOW }),
			'delinquent_invoice'
		);
	});

	it('a sent invoice past its due date suppresses (not yet flipped to overdue)', () => {
		assert.equal(
			dunningSuppressionFor({ invoices: [{ status: 'sent', due_at: ago(HOUR) }], subscriptionStatus: 'active', now: NOW }),
			'delinquent_invoice'
		);
	});

	it('a sent invoice with no due date suppresses (due immediately, the dunning definition)', () => {
		assert.equal(
			dunningSuppressionFor({ invoices: [{ status: 'sent', due_at: null }], subscriptionStatus: 'trialing', now: NOW }),
			'delinquent_invoice'
		);
	});

	it('a subscription gone past_due on the fresh re-read suppresses', () => {
		assert.equal(dunningSuppressionFor({ invoices: [], subscriptionStatus: 'past_due', now: NOW }), 'delinquent_subscription');
	});

	it('an unpaid subscription suppresses', () => {
		assert.equal(dunningSuppressionFor({ invoices: [], subscriptionStatus: 'unpaid', now: NOW }), 'delinquent_subscription');
	});

	it('clean rows → no suppression', () => {
		assert.equal(dunningSuppressionFor(clean), null);
		assert.equal(isSuppressedByDunning(clean), false);
		assert.equal(
			dunningSuppressionFor({ invoices: [{ status: 'sent', due_at: ago(-2 * DAY) }], subscriptionStatus: 'active', now: NOW }),
			null
		);
		assert.equal(
			dunningSuppressionFor({ invoices: [{ status: 'draft', due_at: null }], subscriptionStatus: 'trialing', now: NOW }),
			null
		);
	});

	it('suppression lifts when the delinquency clears — the same rows paid → null', () => {
		const delinquent = { invoices: [{ status: 'overdue', due_at: ago(2 * DAY) }], subscriptionStatus: 'active', now: NOW };
		assert.equal(isSuppressedByDunning(delinquent), true);
		const cleared = { invoices: [{ status: 'paid', due_at: ago(2 * DAY) }], subscriptionStatus: 'active', now: NOW };
		assert.equal(isSuppressedByDunning(cleared), false);
	});
});

describe('exclusions (§8)', () => {
	const list = ['ricodareal56@gmail.com', 'joshortiz56@gmail.com', 'j.ortiz1148@gmail.com'];
	const agency = { role: 'agency', email: 'studio@example.com' };

	it('an excluded email matches case-insensitively, with surrounding space trimmed', () => {
		assert.equal(exclusionReasonFor({ ...agency, email: 'RicoDaReal56@Gmail.com' }, list), 'excluded_email');
		assert.equal(exclusionReasonFor({ ...agency, email: '  joshortiz56@gmail.com ' }, list), 'excluded_email');
	});

	it('is_test = true → never evaluated', () => {
		assert.equal(exclusionReasonFor({ ...agency, isTest: true }, list), 'test');
	});

	it('owner identities → never evaluated', () => {
		assert.equal(isExcluded({ ...agency, email: 'j.ortiz1148@gmail.com' }, list), true);
	});

	it('client guests and platform admins → never evaluated', () => {
		assert.equal(exclusionReasonFor({ role: 'client', email: 'client@example.com' }, list), 'role');
		assert.equal(exclusionReasonFor({ role: 'admin', email: 'admin@example.com' }, list), 'role');
	});

	it('opt-out, deleted, and suspended accounts → never evaluated', () => {
		assert.equal(exclusionReasonFor({ ...agency, optOut: true }, list), 'opt_out');
		assert.equal(exclusionReasonFor({ ...agency, deletedAt: ago(DAY) }, list), 'deleted');
		assert.equal(exclusionReasonFor({ ...agency, suspendedAt: ago(DAY) }, list), 'suspended');
	});

	it('an ordinary agency account is not excluded', () => {
		assert.equal(exclusionReasonFor(agency, list), null);
		assert.equal(isExcluded(agency, list), false);
	});
});

describe('copyVariantFor — trial interplay (§§4/7)', () => {
	const localTrial = { subscriptionStatus: 'trialing', trialEndsAt: ago(-2 * DAY) };
	const stripeTrial = { subscriptionStatus: 'trialing', trialEndsAt: null };
	const paid = { subscriptionStatus: 'active', trialEndsAt: null };

	it('local trial at day 5 → trial variant (names the stored end date)', () => {
		assert.equal(copyVariantFor(localTrial, 'day5'), 'trial');
	});

	it('local trial still trialing at day 7 → trial-ending variant', () => {
		assert.equal(copyVariantFor(localTrial, 'day7'), 'trial_ending');
	});

	it('local trial at day 3 → standard copy (no trial variant exists at day 3)', () => {
		assert.equal(copyVariantFor(localTrial, 'day3'), 'standard');
	});

	it('Stripe-managed trial (no stored end date) → standard copy at every mark, no date invented', () => {
		assert.equal(copyVariantFor(stripeTrial, 'day5'), 'standard');
		assert.equal(copyVariantFor(stripeTrial, 'day7'), 'standard');
	});

	it('paid active account → standard copy, no trial language', () => {
		assert.equal(copyVariantFor(paid, 'day5'), 'standard');
		assert.equal(copyVariantFor(paid, 'day7'), 'standard');
	});
});
