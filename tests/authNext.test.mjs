// tests/authNext.test.mjs — audit dedupe: the open-redirect validator
// existed as two mirrored copies (/auth/callback, /login). Single
// implementation in $lib/authNext now, semantics preserved exactly.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { sanitizeNext } from '../src/lib/authNext.js';

describe('sanitizeNext', () => {
	it('accepts same-origin absolute paths (incl. query/hash)', () => {
		assert.equal(sanitizeNext('/dashboard'), '/dashboard');
		assert.equal(sanitizeNext('/project/abc?x=1#vault'), '/project/abc?x=1#vault');
		assert.equal(sanitizeNext('/invite/tok-123'), '/invite/tok-123');
	});

	it('rejects protocol-relative, backslash, absolute, and empty values', () => {
		for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', 'evil.com', '', '/', null, undefined]) {
			assert.equal(sanitizeNext(bad), null, JSON.stringify(bad));
			assert.equal(sanitizeNext(bad, '/dashboard'), '/dashboard', JSON.stringify(bad));
		}
	});

	it('both redirect sinks use the shared validator (no inline copies remain)', async () => {
		for (const f of ['src/routes/auth/callback/+server.js', 'src/routes/login/+page.server.js']) {
			const src = await readFile(f, 'utf8');
			assert.match(src, /sanitizeNext/, f);
			assert.ok(!src.includes('[^/\\\\]'), `${f} still carries an inline copy`);
		}
	});
});
