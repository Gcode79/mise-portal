// tests/log.test.mjs — review item: the structured log helper keeps
// whole error objects (which embed request payloads — recipients,
// tokens) out of the logs, and drops/redacts secret-shaped fields.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { logEvent, errorText, sanitizeFields } from '../src/lib/log.js';

/**
 * @param {() => void} fn
 * @returns {{ level: string, line: string }[]}
 */
function capture(fn) {
	const out = [];
	const orig = { log: console.log, warn: console.warn, error: console.error };
	console.log = (/** @type {unknown} */ ...a) => out.push({ level: 'info', line: a.map(String).join(' ') });
	console.warn = (/** @type {unknown} */ ...a) => out.push({ level: 'warn', line: a.map(String).join(' ') });
	console.error = (/** @type {unknown} */ ...a) => out.push({ level: 'error', line: a.map(String).join(' ') });
	try {
		fn();
	} finally {
		console.log = orig.log;
		console.warn = orig.warn;
		console.error = orig.error;
	}
	return out;
}

describe('errorText', () => {
	it('extracts only the message — never payloads attached to the error', () => {
		const err = Object.assign(new Error('smtp down'), { to: 'lead@example.com', payload: { token: 'x' } });
		assert.equal(errorText(err), 'smtp down');
	});
	it('bounds length and handles non-errors', () => {
		assert.equal(errorText('x'.repeat(1000)).length, 300);
		assert.equal(errorText(null), 'unknown error');
		assert.equal(errorText(42), '42');
	});
});

describe('logEvent', () => {
	it('emits one JSON line at the requested level', () => {
		const [line] = capture(() => logEvent('error', 'email.invoice_failed', { message: 'boom', invoiceId: 'inv-1' }));
		assert.equal(line.level, 'error');
		assert.deepEqual(JSON.parse(line.line), { event: 'email.invoice_failed', message: 'boom', invoiceId: 'inv-1' });
	});
	it('drops secret-shaped keys and redacts bare email values', () => {
		const [line] = capture(() =>
			logEvent('warn', 'x.y', {
				email: 'lead@example.com',
				recipient: 'lead@example.com',
				apiKey: 'placeholder-key',
				note: 'mailed lead@example.com yesterday'
			})
		);
		const parsed = JSON.parse(line.line);
		assert.ok(!('email' in parsed), 'email key dropped');
		assert.ok(!('apiKey' in parsed), 'apiKey key dropped');
		assert.equal(parsed.recipient, '[redacted-email]');
		assert.equal(parsed.note, 'mailed lead@example.com yesterday', 'prose mentioning an address is kept (only bare values redact)');
	});
	it('sanitizeFields defaults cleanly', () => {
		assert.deepEqual(sanitizeFields(), {});
		assert.deepEqual(sanitizeFields({ token: 't', ok: 1 }), { ok: 1 });
	});
});

describe('migrated call sites', () => {
	it('email.js and vaultRelease.js no longer log whole error objects or recipients', async () => {
		for (const f of ['src/lib/email.js', 'src/lib/vaultRelease.js']) {
			const src = await readFile(f, 'utf8');
			assert.ok(!/console\.error\([^)]*,\s*(err|error)\s*\)/.test(src), `${f} still logs a whole error object`);
			assert.ok(!src.includes('failed for ${to}'), `${f} still logs the recipient`);
		}
	});
});
