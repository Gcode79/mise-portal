// tests/standing.test.mjs
//
// Unit tests for the pure standing helpers in src/lib/standing.js:
// milestoneStanding() (studio dashboard green/red rule) and timeAgo()
// (client portal relative timestamps). No database, no network.
// Run with: npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	CORRESPONDENCE_WINDOW_MS,
	CLIENT_CORRESPONDENCE_TYPES,
	isMilestoneSettled,
	latestClientActionMs,
	milestoneStanding,
	timeAgo
} from '../src/lib/standing.js';

// Fixed "now" so the 7-day boundary tests are deterministic.
const NOW = new Date('2026-10-01T12:00:00Z').getTime();
const DAY = 24 * 60 * 60 * 1000;
const isoDaysAgo = (d) => new Date(NOW - d * DAY).toISOString();
const ms = (id, extra = {}) => ({ id, status: 'pending', paid_at: null, created_at: isoDaysAgo(30), ...extra });
const file = (milestone_id, released) => ({ milestone_id, released_at: released ? isoDaysAgo(1) : null });
const act = (action_type, daysAgo) => ({ action_type, created_at: isoDaysAgo(daysAgo) });

describe('isMilestoneSettled', () => {
	it('settles on paid_at even with no files', () => {
		assert.equal(isMilestoneSettled(ms('m1', { paid_at: isoDaysAgo(2) })), true);
	});

	it('settles on status completed', () => {
		assert.equal(isMilestoneSettled(ms('m1', { status: 'completed' })), true);
	});

	it('settles when every milestone file is released', () => {
		assert.equal(isMilestoneSettled(ms('m1'), [file('m1', true), file('m1', true)]), true);
	});

	it('does not settle when any file is still locked', () => {
		assert.equal(isMilestoneSettled(ms('m1'), [file('m1', true), file('m1', false)]), false);
	});

	it('does not settle on files alone — needs at least one file', () => {
		assert.equal(isMilestoneSettled(ms('m1'), []), false);
	});

	it('ignores other milestones\u2019 files', () => {
		assert.equal(isMilestoneSettled(ms('m1'), [file('m2', true)]), false);
	});
});

describe('latestClientActionMs', () => {
	it('returns 0 when there is no correspondence', () => {
		assert.equal(latestClientActionMs([], NOW), 0);
		assert.equal(latestClientActionMs(undefined, NOW), 0);
	});

	it('picks the latest of mixed client actions', () => {
		const t = latestClientActionMs([act('deliverable_approved', 10), act('revision_requested', 2)], NOW);
		assert.equal(t, NOW - 2 * DAY);
	});

	it('ignores studio-generated activity — it never resets the clock', () => {
		assert.equal(latestClientActionMs([act('upload', 1), act('invoice_sent', 1)], NOW), 0);
	});

	it('ignores rows with unusable timestamps', () => {
		assert.equal(latestClientActionMs([{ action_type: 'deliverable_approved', created_at: 'not-a-date' }], NOW), 0);
	});

	it('ignores future-dated rows (clock skew)', () => {
		const future = new Date(NOW + DAY).toISOString();
		assert.equal(latestClientActionMs([{ action_type: 'deliverable_approved', created_at: future }], NOW), 0);
	});
});

describe('milestoneStanding', () => {
	it('settled milestones are always green, even with ancient silence', () => {
		const paid = ms('m1', { paid_at: isoDaysAgo(60), created_at: isoDaysAgo(90) });
		assert.equal(milestoneStanding(paid, [], [act('deliverable_approved', 60)], NOW), 'ok');
	});

	it('a completed milestone stays green after the client goes quiet', () => {
		const done = ms('m1', { status: 'completed', created_at: isoDaysAgo(60) });
		assert.equal(milestoneStanding(done, [], [], NOW), 'ok');
	});

	it('recent client action keeps an unsettled milestone green', () => {
		const m = ms('m1', { created_at: isoDaysAgo(30) });
		assert.equal(milestoneStanding(m, [], [act('revision_requested', 3)], NOW), 'ok');
	});

	it('an unsettled milestone goes red after 8 quiet days', () => {
		const m = ms('m1', { created_at: isoDaysAgo(30) });
		assert.equal(milestoneStanding(m, [], [act('deliverable_approved', 8)], NOW), 'stale');
	});

	it('the 7-day boundary is inclusive: exactly 7 days quiet is red', () => {
		const m = ms('m1', { created_at: isoDaysAgo(30) });
		const sevenDaysAgo = new Date(NOW - CORRESPONDENCE_WINDOW_MS).toISOString();
		assert.equal(
			milestoneStanding(m, [], [{ action_type: 'revision_requested', created_at: sevenDaysAgo }], NOW),
			'stale'
		);
	});

	it('a brand-new milestone is not red on arrival', () => {
		const fresh = ms('m1', { created_at: new Date(NOW - 60 * 60 * 1000).toISOString() });
		assert.equal(milestoneStanding(fresh, [], [], NOW), 'ok');
	});

	it('a milestone created 10 days ago with zero client action is red', () => {
		const old = ms('m1', { created_at: isoDaysAgo(10) });
		assert.equal(milestoneStanding(old, [], [], NOW), 'stale');
	});

	it('studio-only activity does not rescue a quiet milestone', () => {
		const m = ms('m1', { created_at: isoDaysAgo(30) });
		assert.equal(milestoneStanding(m, [], [act('upload', 1)], NOW), 'stale');
	});

	it('never claims stale when no timestamps exist at all', () => {
		assert.equal(milestoneStanding({ id: 'm1', status: 'pending' }, [], [], NOW), 'ok');
	});

	it('approval_withdrawn counts as client correspondence', () => {
		const m = ms('m1', { created_at: isoDaysAgo(30) });
		assert.equal(milestoneStanding(m, [], [act('approval_withdrawn', 1)], NOW), 'ok');
	});
});

describe('timeAgo', () => {
	it('says "just now" under a minute', () => {
		assert.equal(timeAgo(new Date(NOW - 30 * 1000).toISOString(), NOW), 'just now');
	});

	it('formats minutes and hours', () => {
		assert.equal(timeAgo(new Date(NOW - 5 * 60 * 1000).toISOString(), NOW), '5m ago');
		assert.equal(timeAgo(new Date(NOW - 3 * 60 * 60 * 1000).toISOString(), NOW), '3h ago');
	});

	it('says "yesterday" for one day', () => {
		assert.equal(timeAgo(isoDaysAgo(1), NOW), 'yesterday');
	});

	it('formats days and weeks', () => {
		assert.equal(timeAgo(isoDaysAgo(3), NOW), '3 days ago');
		assert.equal(timeAgo(isoDaysAgo(9), NOW), 'last week');
		assert.equal(timeAgo(isoDaysAgo(21), NOW), '3 weeks ago');
	});

	it('falls back to an absolute date after 30 days', () => {
		assert.equal(timeAgo(isoDaysAgo(45), NOW), 'Aug 17, 2026');
	});

	it('returns empty for missing or future input', () => {
		assert.equal(timeAgo('', NOW), '');
		assert.equal(timeAgo(null, NOW), '');
		assert.equal(timeAgo(new Date(NOW + DAY).toISOString(), NOW), '');
	});
});

describe('correspondence constants', () => {
	it('tracks approvals, withdrawals, and revision requests — not views', () => {
		assert.ok(CLIENT_CORRESPONDENCE_TYPES.has('deliverable_approved'));
		assert.ok(CLIENT_CORRESPONDENCE_TYPES.has('approval_withdrawn'));
		assert.ok(CLIENT_CORRESPONDENCE_TYPES.has('revision_requested'));
		assert.ok(!CLIENT_CORRESPONDENCE_TYPES.has('viewed'));
	});

	it('the window is exactly 7 days', () => {
		assert.equal(CORRESPONDENCE_WINDOW_MS, 7 * 24 * 60 * 60 * 1000);
	});
});
