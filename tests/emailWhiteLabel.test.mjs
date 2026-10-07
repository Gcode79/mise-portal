// tests/emailWhiteLabel.test.mjs
//
// White-label email sending-domain, exercised through the REAL sendEmail
// (imported via relative path to bypass the $lib/email.js test double).
// globalThis.fetch is stubbed to serve canned PostgREST + Resend responses —
// no database, no network. Run with: npm test
//
// Covers: a studio with an active + email-DNS-verified custom domain sends
// from hello@<domain>; anything else (unverified, pending, unknown agency,
// no agency) falls back to the shared auth@miseportal.com mailbox —
// never a half-configured domain.

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// Real module under test — relative import dodges the test-double hook.
import { sendEmail } from '../src/lib/email.js';

const RESEND_URL = 'https://api.resend.com/emails';

/** @type {Array<{ from: string }>} */
let sentPayloads;
let domainRow;

function stubFetch() {
	sentPayloads = [];
	globalThis.fetch = async (url, init) => {
		const u = String(url);
		if (u.startsWith('https://fake.supabase.co/rest/v1/studio_domains')) {
			// PostgREST maybeSingle → single object or empty body.
			const body = domainRow ? JSON.stringify(domainRow) : '';
			return {
				ok: true,
				status: 200,
				headers: { get: () => null },
				text: async () => body,
				json: async () => domainRow
			};
		}
		if (u === RESEND_URL) {
			sentPayloads.push(JSON.parse(/** @type {string} */ (init.body)));
			return {
				ok: true,
				status: 200,
				headers: { get: () => null },
				json: async () => ({ id: 're_test_123' })
			};
		}
		throw new Error(`unexpected fetch: ${u}`);
	};
}

const REAL_FETCH = globalThis.fetch;

beforeEach(() => {
	process.env.RESEND_API_KEY = 're_test_key';
	process.env.PUBLIC_SUPABASE_URL = 'https://fake.supabase.co';
	process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-key';
	domainRow = null;
	stubFetch();
});

afterEach(() => {
	globalThis.fetch = REAL_FETCH;
	delete process.env.RESEND_API_KEY;
	delete process.env.PUBLIC_SUPABASE_URL;
	delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

describe('sendEmail white-label sending domain', () => {
	it('sends from hello@<domain> when the studio domain is active + email-verified', async () => {
		domainRow = { domain: 'portal.studio.com' };
		await sendEmail('client@example.com', 'Invoice', 'Body', 'Studio One', null, 'agency-1');
		assert.equal(sentPayloads.length, 1);
		assert.equal(sentPayloads[0].from, 'Studio One <hello@portal.studio.com>');
	});

	it('falls back to the shared mailbox when no domain row exists', async () => {
		domainRow = null;
		await sendEmail('client@example.com', 'Invoice', 'Body', 'Studio One', null, 'agency-1');
		assert.equal(sentPayloads[0].from, 'Studio One <auth@miseportal.com>');
	});

	it('falls back to the shared mailbox when no agencyId is given', async () => {
		domainRow = { domain: 'portal.studio.com' };
		await sendEmail('client@example.com', 'Invoice', 'Body', 'Mise Portal', null, null);
		assert.equal(sentPayloads[0].from, 'Mise Portal <auth@miseportal.com>');
	});

	it('still throws (never silently succeeds) when Resend is unconfigured', async () => {
		delete process.env.RESEND_API_KEY;
		await assert.rejects(
			sendEmail('client@example.com', 'Invoice', 'Body', 'Mise Portal'),
			/Resend not configured/
		);
		assert.equal(sentPayloads.length, 0);
	});
});
