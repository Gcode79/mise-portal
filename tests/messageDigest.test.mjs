// tests/messageDigest.test.mjs
// Phase 30.5: unit tests for digest grouping, recipient resolution,
// email content, and the cron endpoint's auth guard.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	groupMessagesByProject,
	resolveDigestRecipients,
	buildDigestEmail,
	DIGEST_DELAY_MS
} from '../src/lib/messageDigest.js';
import { requireCronSecret } from '../src/lib/cron.js';

const msg = (id, project_id, sender_role) => ({ id, project_id, sender_role, created_at: new Date().toISOString() });

describe('DIGEST_DELAY_MS', () => {
	it('is 5 minutes', () => {
		assert.equal(DIGEST_DELAY_MS, 5 * 60 * 1000);
	});
});

describe('groupMessagesByProject', () => {
	it('groups messages by project_id', () => {
		const grouped = groupMessagesByProject([
			msg('a', 'p1', 'studio'),
			msg('b', 'p2', 'client'),
			msg('c', 'p1', 'client')
		]);
		assert.equal(grouped.size, 2);
		assert.deepEqual(
			grouped.get('p1').map((m) => m.id),
			['a', 'c']
		);
		assert.deepEqual(
			grouped.get('p2').map((m) => m.id),
			['b']
		);
	});

	it('returns an empty map for empty input', () => {
		assert.equal(groupMessagesByProject([]).size, 0);
		assert.equal(groupMessagesByProject(null).size, 0);
	});

	it('skips rows without a project_id', () => {
		const grouped = groupMessagesByProject([msg('a', null, 'studio'), msg('b', 'p1', 'studio')]);
		assert.equal(grouped.size, 1);
		assert.ok(grouped.has('p1'));
	});
});

describe('resolveDigestRecipients', () => {
	it('studio-only messages notify the client', () => {
		const r = resolveDigestRecipients([msg('a', 'p1', 'studio'), msg('b', 'p1', 'studio')]);
		assert.equal(r.notifyClient, true);
		assert.equal(r.notifyStudio, false);
		assert.equal(r.studioMessageCount, 2);
		assert.equal(r.clientMessageCount, 0);
	});

	it('client-only messages notify the studio', () => {
		const r = resolveDigestRecipients([msg('a', 'p1', 'client')]);
		assert.equal(r.notifyClient, false);
		assert.equal(r.notifyStudio, true);
		assert.equal(r.clientMessageCount, 1);
	});

	it('mixed threads notify both sides with per-side counts', () => {
		const r = resolveDigestRecipients([
			msg('a', 'p1', 'studio'),
			msg('b', 'p1', 'client'),
			msg('c', 'p1', 'client')
		]);
		assert.equal(r.notifyClient, true);
		assert.equal(r.notifyStudio, true);
		assert.equal(r.studioMessageCount, 1);
		assert.equal(r.clientMessageCount, 2);
	});

	it('empty input notifies nobody', () => {
		const r = resolveDigestRecipients([]);
		assert.equal(r.notifyClient, false);
		assert.equal(r.notifyStudio, false);
	});
});

describe('buildDigestEmail', () => {
	it('builds the exact subject and body, singular', () => {
		const { subject, body } = buildDigestEmail({
			projectName: 'Cafe Renovation',
			projectId: 'proj-123',
			count: 1,
			baseUrl: 'https://miseportal.com'
		});
		assert.equal(subject, 'New messages regarding Cafe Renovation');
		assert.equal(
			body,
			'You have 1 new message. Log in to your portal to view and reply:\nhttps://miseportal.com/project/proj-123'
		);
	});

	it('pluralizes the count', () => {
		const { body } = buildDigestEmail({
			projectName: 'Cafe Renovation',
			projectId: 'proj-123',
			count: 3,
			baseUrl: 'https://miseportal.com'
		});
		assert.ok(body.startsWith('You have 3 new messages.'));
	});

	it('falls back when the project has no name', () => {
		const { subject } = buildDigestEmail({
			projectName: null,
			projectId: 'proj-123',
			count: 2,
			baseUrl: 'https://miseportal.com'
		});
		assert.equal(subject, 'New messages regarding your project');
	});

	it('never carries message body text — the builder does not even accept it', () => {
		// The sweep query never selects `body`, and the builder's signature
		// has no body parameter: there is no path for message text to leak.
		const keys = Object.keys(
			buildDigestEmail({ projectName: 'P', projectId: 'x', count: 1, baseUrl: 'https://miseportal.com' })
		);
		assert.deepEqual(keys, ['subject', 'body']);
	});
});

describe('requireCronSecret (message-digest auth guard)', () => {
	const req = (auth) => ({ headers: { get: () => auth } });

	it('refuses to run when CRON_SECRET is not configured', () => {
		const r = requireCronSecret(req('Bearer abc'), {});
		assert.equal(r.ok, false);
		assert.equal(r.status, 500);
	});

	it('rejects a wrong bearer value', () => {
		const r = requireCronSecret(req('Bearer wrong'), { CRON_SECRET: 'right' });
		assert.equal(r.ok, false);
		assert.equal(r.status, 401);
	});

	it('rejects a missing authorization header', () => {
		const r = requireCronSecret(req(null), { CRON_SECRET: 'right' });
		assert.equal(r.ok, false);
		assert.equal(r.status, 401);
	});

	it('accepts the correct bearer value', () => {
		const r = requireCronSecret(req('Bearer right'), { CRON_SECRET: 'right' });
		assert.equal(r.ok, true);
	});
});
