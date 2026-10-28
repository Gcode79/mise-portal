// No-card trial (flag: no_card_trial) — behavior + source pins.
// The pure policy/helpers are exercised directly; the wiring (flag-gated
// signup action, cookie intent applied on the dashboard, migration) is
// pinned at source level, matching how this suite pins flag posture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { studioWriteAccess } from '../src/lib/subscription.js';
import {
	TRIAL_DAYS,
	trialEndsAt,
	isLocalTrial,
	localTrialExpired,
	localTrialDaysLeft,
	noCardTrialEligible
} from '../src/lib/noCardTrial.js';

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.parse('2026-10-25T00:00:00Z');

test('local trial inside its window keeps full write access', () => {
	// The policy reads the real clock, so the in-window end must be in
	// the future relative to now — a fixed calendar date goes stale.
	const access = studioWriteAccess({
		role: 'agency',
		subscription_status: 'trialing',
		trial_ends_at: iso(Date.now() + 3 * DAY)
	});
	assert.equal(access.allowed, true);
	assert.equal(access.status, 'trialing');
});

test('local trial past its end is read-only with the conversion message', () => {
	const access = studioWriteAccess({
		role: 'agency',
		subscription_status: 'trialing',
		trial_ends_at: iso(NOW - 1)
	});
	assert.equal(access.allowed, false);
	assert.match(access.message ?? '', /trial has ended/);
	assert.match(access.message ?? '', /Settings → Billing/);
});

test('Stripe trial (no local end date) is untouched by the local rule', () => {
	const access = studioWriteAccess({ role: 'agency', subscription_status: 'trialing', trial_ends_at: null });
	assert.equal(access.allowed, true);
});

test('an unparseable local end date fails open', () => {
	const access = studioWriteAccess({
		role: 'agency',
		subscription_status: 'trialing',
		trial_ends_at: 'not-a-date'
	});
	assert.equal(access.allowed, true);
});

test('active subscriptions ignore trial_ends_at entirely', () => {
	const access = studioWriteAccess({
		role: 'agency',
		subscription_status: 'active',
		trial_ends_at: iso(NOW - 30 * DAY)
	});
	assert.equal(access.allowed, true);
});

test('trial math: the window is TRIAL_DAYS long and the plan is Studio', async () => {
	const start = new Date(NOW);
	assert.equal(trialEndsAt(start).getTime() - start.getTime(), TRIAL_DAYS * DAY);
	assert.equal(TRIAL_DAYS, 7);
	const { TRIAL_PLAN } = await import('../src/lib/noCardTrial.js');
	assert.equal(TRIAL_PLAN, 'studio');
});

test('local-trial helpers agree with the policy', () => {
	const live = { subscription_status: 'trialing', trial_ends_at: iso(NOW + DAY) };
	const dead = { subscription_status: 'trialing', trial_ends_at: iso(NOW - DAY) };
	const stripe = { subscription_status: 'trialing', trial_ends_at: null };
	assert.equal(isLocalTrial(live), true);
	assert.equal(localTrialExpired(live, new Date(NOW)), false);
	assert.equal(localTrialExpired(dead, new Date(NOW)), true);
	assert.equal(localTrialExpired(stripe, new Date(NOW)), false);
	assert.equal(localTrialDaysLeft(live, new Date(NOW)), 1);
	assert.equal(localTrialDaysLeft(stripe, new Date(NOW)), null);
});

test('eligibility: only never-subscribed, never-trialed, card-free studios', () => {
	assert.equal(noCardTrialEligible({ subscription_status: 'none', trial_ends_at: null, stripe_customer_id: null }), true);
	assert.equal(noCardTrialEligible({ subscription_status: null, trial_ends_at: null, stripe_customer_id: null }), true);
	assert.equal(noCardTrialEligible({ subscription_status: 'trialing', trial_ends_at: iso(NOW), stripe_customer_id: null }), false);
	assert.equal(noCardTrialEligible({ subscription_status: 'none', trial_ends_at: iso(NOW), stripe_customer_id: null }), false);
	assert.equal(noCardTrialEligible({ subscription_status: 'canceled', trial_ends_at: null, stripe_customer_id: 'cus_1' }), false);
	assert.equal(noCardTrialEligible({ subscription_status: 'active', trial_ends_at: null, stripe_customer_id: 'cus_1' }), false);
	assert.equal(noCardTrialEligible(null), false);
});

test('flag + migration wiring is in place', () => {
	const features = readFileSync(new URL('../src/lib/features.js', import.meta.url), 'utf8');
	assert.ok(features.includes("FLAG_NO_CARD_TRIAL = 'no_card_trial'"));
	assert.ok(features.includes("FEATURE_NO_CARD_TRIAL"));
	const migration = readFileSync(new URL('../migrations/056_no_card_trial.sql', import.meta.url), 'utf8');
	assert.ok(migration.includes('trial_ends_at timestamptz'));
	assert.ok(migration.includes("'no_card_trial', false"));
});

test('signup offers the no-card path only behind the flag, and conversion grants no second trial', () => {
	const server = readFileSync(new URL('../src/routes/signup/+page.server.js', import.meta.url), 'utf8');
	assert.ok(server.includes('startTrial'));
	assert.ok(server.includes('FLAG_NO_CARD_TRIAL'));
	assert.ok(server.includes('TRIAL_INTENT_COOKIE'));
	const page = readFileSync(new URL('../src/routes/signup/+page.svelte', import.meta.url), 'utf8');
	assert.ok(page.includes('?/startTrial'));
	assert.ok(page.includes('No card required to start'));
	// The conversion surface (Settings checkout) must never add a trial —
	// the local trial IS the trial.
	const settings = readFileSync(new URL('../src/routes/settings/+page.server.js', import.meta.url), 'utf8');
	assert.ok(!settings.includes('trial_period_days'), 'settings checkout must not grant a second trial');
});

test('dashboard consumes the intent and shows the countdown', () => {
	const server = readFileSync(new URL('../src/routes/dashboard/+page.server.js', import.meta.url), 'utf8');
	assert.ok(server.includes('applyNoCardTrial'));
	assert.ok(server.includes('TRIAL_INTENT_COOKIE'));
	const page = readFileSync(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');
	assert.ok(page.includes('trialDaysLeft'));
	assert.ok(page.includes('trial_ends_at'));
});
