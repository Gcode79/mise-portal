// tests/activityFeed.test.mjs
// Activity rail presentation logic — title mapping (real Mise events),
// time-column parts, client-safe filtering, tone passthrough.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { activityTitle, activityTimeParts, buildRailEntries } from '../src/lib/activityFeed.js';

describe('activityTitle', () => {
	it('maps the five headline events to their rail titles', () => {
		assert.equal(activityTitle('invoice_paid'), 'Payment received');
		assert.equal(activityTitle('vault_release'), 'Files released');
		assert.equal(activityTitle('contract_signed'), 'Contract signed');
		assert.equal(activityTitle('add_milestone'), 'Milestone added');
		assert.equal(activityTitle('revision_requested'), 'Revision requested');
	});
	it('humanizes unmapped types instead of blanking', () => {
		assert.equal(activityTitle('some_new_event'), 'Some new event');
	});
	it('falls back to a generic title for missing types', () => {
		assert.equal(activityTitle(null), 'Activity');
		assert.equal(activityTitle(''), 'Activity');
	});
});

describe('activityTimeParts', () => {
	const now = new Date('2026-10-13T15:00:00');
	it('labels today and yesterday', () => {
		assert.equal(activityTimeParts('2026-10-13T09:05:00', now).day, 'Today');
		assert.equal(activityTimeParts('2026-10-12T09:05:00', now).day, 'Yesterday');
	});
	it('labels older days by date and always gives a time', () => {
		const p = activityTimeParts('2026-10-02T14:41:00', now);
		assert.equal(p.day, 'Oct 2');
		assert.match(p.time, /2:41\sPM/);
	});
	it('survives garbage input', () => {
		assert.deepEqual(activityTimeParts('nope', now), { time: '', day: '' });
	});
});

describe('buildRailEntries', () => {
	const rows = [
		{ id: 3, action_type: 'invoice_payment_failed', description: 'Card declined', created_at: '2026-10-13T10:00:00' },
		{ id: 2, action_type: 'invoice_paid', description: 'Invoice #4 paid — $2,500.00', created_at: '2026-10-13T09:00:00' },
		{ id: 1, action_type: 'vault_release', description: '3 files released', created_at: '2026-10-12T09:00:00' }
	];
	it('maps rows to entries with title, detail, and tone', () => {
		const out = buildRailEntries(rows, { now: new Date('2026-10-13T15:00:00') });
		assert.equal(out.length, 3);
		assert.equal(out[1].title, 'Payment received');
		assert.equal(out[1].detail, 'Invoice #4 paid — $2,500.00');
		assert.equal(out[1].tone, 'success');
		assert.equal(out[0].tone, 'danger');
	});
	it('tones a signed contract as forward progress', () => {
		const out = buildRailEntries([
			{ id: 9, action_type: 'contract_signed', description: 'Signed.', created_at: '2026-10-13T09:00:00' }
		]);
		assert.equal(out[0].tone, 'success');
	});
	it('hides studio-internal events from client viewers', () => {
		const out = buildRailEntries(rows, { isClient: true });
		assert.deepEqual(out.map((e) => e.title), ['Payment received', 'Files released']);
	});
	it('respects the limit and tolerates empty input', () => {
		assert.equal(buildRailEntries(rows, { limit: 2 }).length, 2);
		assert.deepEqual(buildRailEntries(null), []);
		assert.deepEqual(buildRailEntries(undefined), []);
	});
});
