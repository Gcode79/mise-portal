// tests/clientIp.test.mjs — findings #13: the central audit-IP helper.
// CF-Connecting-IP (edge-set, unforgeable) wins; a client-supplied
// x-forwarded-for first entry must NEVER be used; the SvelteKit
// fallback address is accepted only when the header is absent.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { getClientIp } from '../src/lib/clientIp.js';

/** @param {Record<string, string>} headers */
const req = (headers) => ({
	headers: { get: (/** @type {string} */ n) => headers[n.toLowerCase()] ?? null }
});

describe('getClientIp', () => {
	it('prefers CF-Connecting-IP over a forged x-forwarded-for', () => {
		const r = req({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '1.2.3.4, 203.0.113.7' });
		assert.equal(getClientIp(r), '203.0.113.7');
	});

	it('never returns an x-forwarded-for entry when CF header is absent', () => {
		const r = req({ 'x-forwarded-for': '1.2.3.4' });
		assert.equal(getClientIp(r), null);
	});

	it('falls back to the platform address only when the header is absent', () => {
		assert.equal(getClientIp(req({}), '192.0.2.1'), '192.0.2.1');
	});

	it('trims surrounding whitespace on the header', () => {
		assert.equal(getClientIp(req({ 'cf-connecting-ip': '  203.0.113.9 ' })), '203.0.113.9');
	});

	it('rejects header values with spaces, commas or quotes (injection-shaped)', () => {
		assert.equal(getClientIp(req({ 'cf-connecting-ip': '1.2.3.4, 5.6.7.8' })), null);
		assert.equal(getClientIp(req({ 'cf-connecting-ip': '1.2.3.4"' })), null);
		assert.equal(getClientIp(req({ 'cf-connecting-ip': '' }), '192.0.2.9'), '192.0.2.9');
	});

	it('returns null when nothing is available', () => {
		assert.equal(getClientIp(req({})), null);
		assert.equal(getClientIp({}), null);
		assert.equal(getClientIp(null), null);
	});
});
