// tests/w2-7-pulse.test.mjs
//
// W2-7: business pulse, display-only. Every metric traces to a
// printed definition and stored inputs. The definitions implement
// PR #137's measurement plan in the form the stored record can
// honestly carry: conversion judged on fully-windowed cohorts
// (conversion dates aren't stored); day-1 activation counted by
// the first recorded vault_upload activity (the stored form of
// locking a client file). Rates are null — rendered "not
// recorded" — when a cohort is empty.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { computePulse, DEFINITIONS } from '../src/lib/pulse.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const NOW = new Date('2026-10-30T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();

describe('computePulse', () => {
	it('empty book: nulls and zeros, no invented rates', () => {
		const p = computePulse({ users: [], projects: [], vaultUploads: [], now: NOW });
		assert.equal(p.trialConversion.rate, null);
		assert.equal(p.day1Activation.rate, null);
		assert.equal(p.signupToProject.rate, null);
		assert.equal(p.timeToFirstProject.medianHours, null);
		assert.equal(p.trialsInFlight.length, 0);
	});
	it('trials in flight: trialing + future end, soonest first', () => {
		const p = computePulse({
			users: [
				{ id: 'a', email: 'a@x', created_at: iso(NOW.getTime() - 2 * DAY), subscription_status: 'trialing', trial_ends_at: iso(NOW.getTime() + 5 * DAY) },
				{ id: 'b', email: 'b@x', created_at: iso(NOW.getTime() - 2 * DAY), subscription_status: 'trialing', trial_ends_at: iso(NOW.getTime() + 1 * DAY) },
				{ id: 'c', email: 'c@x', created_at: iso(NOW.getTime() - 9 * DAY), subscription_status: 'active', trial_ends_at: iso(NOW.getTime() - 2 * DAY) }
			],
			projects: [], vaultUploads: [], now: NOW
		});
		assert.deepEqual(p.trialsInFlight.map((x) => x.id), ['b', 'a']);
		assert.equal(p.trialsInFlight[0].daysLeft, 1);
	});
	it('conversion counts only fully-windowed trials, converted = active + Stripe customer', () => {
		const old = iso(NOW.getTime() - 30 * DAY);
		const recent = iso(NOW.getTime() - 3 * DAY);
		const p = computePulse({
			users: [
				{ id: 'a', email: 'a@x', created_at: old, subscription_status: 'active', trial_ends_at: old, stripe_customer_id: 'cus_1' },
				{ id: 'b', email: 'b@x', created_at: old, subscription_status: 'canceled', trial_ends_at: old, stripe_customer_id: 'cus_2' },
				{ id: 'c', email: 'c@x', created_at: recent, subscription_status: 'active', trial_ends_at: recent, stripe_customer_id: 'cus_3' }
			],
			projects: [], vaultUploads: [], now: NOW
		});
		assert.equal(p.trialConversion.trialsStarted, 3);
		assert.equal(p.trialConversion.eligible, 2);
		assert.equal(p.trialConversion.converted, 1);
		assert.equal(p.trialConversion.rate, 0.5);
	});
	it('day-1 activation: first vault upload within 24h of trial start (ends minus 7 days)', () => {
		const ends = NOW.getTime() - 10 * DAY; // trial started 17 days ago
		const start = ends - 7 * DAY;
		const p = computePulse({
			users: [{ id: 'a', email: 'a@x', created_at: iso(start), subscription_status: 'active', trial_ends_at: iso(ends), stripe_customer_id: 'cus_1' }],
			projects: [{ id: 'p1', agency_id: 'a', created_at: iso(start + 3600_000) }],
			vaultUploads: [{ project_id: 'p1', created_at: iso(start + 5 * 3600_000) }],
			now: NOW
		});
		assert.equal(p.day1Activation.rate, 1);
		const late = computePulse({
			users: [{ id: 'a', email: 'a@x', created_at: iso(start), subscription_status: 'active', trial_ends_at: iso(ends), stripe_customer_id: 'cus_1' }],
			projects: [{ id: 'p1', agency_id: 'a', created_at: iso(start + 3600_000) }],
			vaultUploads: [{ project_id: 'p1', created_at: iso(start + 30 * 3600_000) }],
			now: NOW
		});
		assert.equal(late.day1Activation.rate, 0);
	});
	it('signup -> project and time-to-first-project (median + mean)', () => {
		const p = computePulse({
			users: [
				{ id: 'a', email: 'a@x', created_at: iso(NOW.getTime() - 10 * DAY), subscription_status: 'active' },
				{ id: 'b', email: 'b@x', created_at: iso(NOW.getTime() - 10 * DAY), subscription_status: 'active' }
			],
			projects: [{ id: 'p1', agency_id: 'a', created_at: iso(NOW.getTime() - 10 * DAY + 48 * 3600_000) }],
			vaultUploads: [], now: NOW
		});
		assert.equal(p.signupToProject.rate, 0.5);
		assert.equal(p.timeToFirstProject.medianHours, 48);
		assert.equal(p.timeToFirstProject.meanHours, 48);
	});
	it('every metric carries a printed definition', () => {
		for (const key of ['trialsInFlight', 'trialConversion', 'day1Activation', 'signupToProject', 'timeToFirstProject']) {
			assert.ok(DEFINITIONS[key]?.length > 40, key);
		}
		assert.match(DEFINITIONS.day1Activation, /vault upload/);
		assert.match(DEFINITIONS.trialConversion, /14 days/);
	});
});

describe('page contract', () => {
	it('definitions render beside the numbers; nulls read not recorded', () => {
		const page = read('../src/routes/admin/pulse/+page.svelte');
		assert.match(page, /not recorded/);
		assert.match(page, /d\.trialConversion/);
		assert.match(page, /d\.day1Activation/);
		const server = read('../src/routes/admin/pulse/+page.server.js');
		assert.match(server, /requireRoles\(role, \[ROLE_ADMIN\]/);
		assert.match(server, /action_type', 'vault_upload'/);
		assert.match(server, /is\('deleted_at', null\)/);
	});
});
