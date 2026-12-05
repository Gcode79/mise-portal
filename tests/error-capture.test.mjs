// tests/error-capture.test.mjs
//
// Exception-capture candidate (auth-incident commission, 2026-12-03).
// Three legs: (1) the log record is sanitized — a leaky provider error
// contributes its class name and (safe) code only, never its message;
// (2) CORRELATION — the controlled-exception leg: a synthetic thrown
// error driven through handleServerError produces exactly one console
// record whose errorId EQUALS the id returned for the error page;
// (3) expected errors (< 500) are untouched — no log, default handling.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildErrorLogRecord, createErrorId, handleServerError } from '../src/lib/errorCapture.js';

const hooks = await readFile(new URL('../src/hooks.server.js', import.meta.url), 'utf8');
const errorPage = await readFile(new URL('../src/routes/+error.svelte', import.meta.url), 'utf8');

describe('error capture: sanitization', () => {
	it('a leaky provider error contributes name and code only — never its message', () => {
		const leaky = new Error('duplicate key value violates unique constraint for j.ortiz1148@gmail.com, token sbp_1234567890abcdef');
		leaky.code = '23505';
		const rec = buildErrorLogRecord({ error: leaky, status: 500, routeId: '/project/[id]', errorId: 'E1' });
		const serialized = JSON.stringify(rec);
		assert.equal(rec.errorName, 'Error');
		assert.equal(rec.errorCode, '23505');
		assert.equal(rec.route, '/project/[id]');
		assert.ok(!serialized.includes('j.ortiz1148'), 'no email in the record');
		assert.ok(!serialized.includes('sbp_'), 'no token material in the record');
		assert.ok(!serialized.includes('duplicate key'), 'no message text in the record');
	});
	it('an unsafe code shape is omitted entirely', () => {
		const e = new Error('x');
		// @ts-ignore deliberate hostile shape
		e.code = 'bad code with spaces; DROP';
		const rec = buildErrorLogRecord({ error: e, status: 500, routeId: null, errorId: 'E2' });
		assert.equal('errorCode' in rec, false);
		assert.equal(rec.route, 'unknown');
	});
	it('error ids are unique per event', () => {
		assert.notEqual(createErrorId(), createErrorId());
	});
});

describe('error capture: controlled exception (correlation)', () => {
	it('one synthetic throw → one log record, same errorId returned to the page', () => {
		const lines = [];
		const orig = console.error;
		console.error = (line) => lines.push(line);
		try {
			const boom = new TypeError("Cannot read properties of undefined (reading 'client_email')");
			boom.code = 'PGRST116';
			const out = handleServerError({ error: boom, status: 500, event: { route: { id: '/project/[id]' } } });
			assert.equal(lines.length, 1, 'exactly one log record');
			const rec = JSON.parse(lines[0]);
			assert.equal(rec.errorId, out.errorId, 'the log record and the page carry the SAME correlation id');
			assert.equal(rec.errorName, 'TypeError');
			assert.equal(rec.errorCode, 'PGRST116');
			assert.ok(!lines[0].includes('client_email'), 'the thrown message never reaches the log');
		} finally {
			console.error = orig;
		}
	});
	it('expected errors pass through untouched (no log, undefined return)', () => {
		const lines = [];
		const orig = console.error;
		console.error = (line) => lines.push(line);
		try {
			const out = handleServerError({ error: new Error('nope'), status: 403, event: { route: { id: '/admin' } } });
			assert.equal(out, undefined);
			assert.equal(lines.length, 0);
		} finally {
			console.error = orig;
		}
	});
});

describe('error capture: wiring', () => {
	it('hooks.server.js exports handleError from the capture module', () => {
		assert.match(hooks, /export const handleError = handleServerError/);
	});
	it('the error page renders the correlation reference when present', () => {
		assert.match(errorPage, /page\.error\?\.errorId/);
		assert.match(errorPage, /Reference:/);
	});
});
