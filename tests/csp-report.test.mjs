// tests/csp-report.test.mjs — review item: CSP reports must land
// somewhere observable (report-only with no collector is decoration),
// and the sink must never log credential-bearing URL parts. The
// endpoint is executed with fake browser reports in both the legacy
// report-uri shape and the Reporting API shape.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { POST } from '../src/routes/api/csp-report/+server.js';

/** @param {string} body */
const req = (body) =>
	new Request('https://miseportal.com/api/csp-report', { method: 'POST', body });

/**
 * Runs fn while capturing console.warn lines.
 * @param {() => Promise<unknown>} fn
 * @returns {Promise<string[]>}
 */
async function captureWarn(fn) {
	const lines = [];
	const original = console.warn;
	console.warn = (/** @type {unknown} */ ...args) => lines.push(args.map(String).join(' '));
	try {
		await fn();
	} finally {
		console.warn = original;
	}
	return lines;
}

describe('POST /api/csp-report', () => {
	it('accepts a legacy report-uri violation: 204, directive + origins logged, secrets stripped', async () => {
		let status = 0;
		const lines = await captureWarn(async () => {
			const res = await POST({
				request: req(
					JSON.stringify({
						'csp-report': {
							'document-uri': 'https://miseportal.com/invite/SECRET_TOKEN?session_id=cs_secret',
							'violated-directive': 'script-src',
							'blocked-uri': 'https://evil.example.com/payload.js?k=SECRET'
						}
					})
				)
			});
			status = res.status;
		});
		assert.equal(status, 204);
		assert.equal(lines.length, 1);
		const logged = lines[0];
		assert.match(logged, /csp-violation/);
		assert.match(logged, /script-src/);
		assert.match(logged, /evil\.example\.com/);
		assert.ok(!logged.includes('SECRET'), 'no token/query material in the log line');
		assert.ok(!logged.includes('payload'), 'no blocked path in the log line');
		assert.ok(!logged.includes('/invite/'), 'no document path in the log line');
	});

	it('accepts Reporting API batches (camelCase body) and caps entries', async () => {
		const entry = {
			type: 'csp-violation',
			body: {
				documentURL: 'https://miseportal.com/dashboard?x=1',
				effectiveDirective: 'connect-src',
				blockedURI: 'https://unknown.example.net'
			}
		};
		const lines = await captureWarn(async () => {
			const res = await POST({ request: req(JSON.stringify(Array(30).fill(entry))) });
			assert.equal(res.status, 204);
		});
		assert.equal(lines.length, 20, 'entries capped per request');
		assert.match(lines[0], /connect-src/);
	});

	it('keeps inline/eval keywords, drops malformed bodies, always 204', async () => {
		const lines = await captureWarn(async () => {
			const res = await POST({
				request: req(
					JSON.stringify({
						'csp-report': { 'document-uri': 'https://miseportal.com/', 'blocked-uri': 'inline', 'effective-directive': 'script-src' }
					})
				)
			});
			assert.equal(res.status, 204);
		});
		assert.match(lines[0] ?? '', /"inline"/);

		const bad = await POST({ request: req('not json{') });
		assert.equal(bad.status, 204, 'malformed reports still get a quiet 204');

		const huge = await POST({ request: req('x'.repeat(70 * 1024)) });
		assert.equal(huge.status, 204, 'oversized reports are dropped, not errored');
	});
});
