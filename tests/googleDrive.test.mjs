// tests/googleDrive.test.mjs
// Pure-logic checks for the Drive OAuth helpers. No network, no secrets.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
	buildConsentUrl,
	MAX_IMPORT_BYTES,
	NATIVE_GOOGLE_TYPES
} from '../src/lib/googleDrive.js';

test('consent url carries offline access, readonly scope, and the state nonce', () => {
	const url = new URL(
		buildConsentUrl('client-123', 'https://miseportal.com/api/drive/callback', 'nonce-abc')
	);

	assert.equal(url.origin, 'https://accounts.google.com');
	assert.equal(url.pathname, '/o/oauth2/v2/auth');
	assert.equal(url.searchParams.get('client_id'), 'client-123');
	assert.equal(url.searchParams.get('redirect_uri'), 'https://miseportal.com/api/drive/callback');
	assert.equal(url.searchParams.get('response_type'), 'code');
	assert.equal(url.searchParams.get('state'), 'nonce-abc');

	// Offline + consent are what make Google return a refresh_token. Without
	// them a second connect silently yields access-only and the studio loses
	// Drive on first expiry.
	assert.equal(url.searchParams.get('access_type'), 'offline');
	assert.equal(url.searchParams.get('prompt'), 'consent');

	const scope = url.searchParams.get('scope');
	// Least privilege: assert the exact scope SET. String matching is unsafe
	// here — 'auth/drive' is a substring of 'auth/drive.readonly', so a naive
	// "must not contain" check either lies or fails for the wrong reason.
	assert.deepEqual(
		new Set(scope.split(' ')),
		new Set([
			'https://www.googleapis.com/auth/drive.readonly',
			'https://www.googleapis.com/auth/userinfo.email'
		])
	);
	// Nothing in the set may grant write/delete/share on Drive.
	for (const s of scope.split(' ')) {
		assert.ok(!/(^|\/)drive$|drive\.file$/.test(s), `scope must not request ${s}`);
	}
});

test('redirect_uri is passed through unmodified (Google matches it exactly)', () => {
	const exact = 'https://miseportal.com/api/drive/callback';
	const url = new URL(buildConsentUrl('c', exact, 's'));
	assert.equal(url.searchParams.get('redirect_uri'), exact);
});

test('state nonce is url-encoded, never dropped', () => {
	const tricky = 'a b&c=d';
	const url = new URL(buildConsentUrl('c', 'https://x.test/cb', tricky));
	assert.equal(url.searchParams.get('state'), tricky);
});

test('native Google editor types are recognised as non-downloadable', () => {
	assert.ok(NATIVE_GOOGLE_TYPES.includes('application/vnd.google-apps.document'));
	assert.ok(NATIVE_GOOGLE_TYPES.includes('application/vnd.google-apps.spreadsheet'));
	assert.ok(NATIVE_GOOGLE_TYPES.includes('application/vnd.google-apps.presentation'));
	// Plain binary files must NOT be caught by this list.
	assert.ok(!NATIVE_GOOGLE_TYPES.includes('image/png'));
	assert.ok(!NATIVE_GOOGLE_TYPES.includes('application/pdf'));
	assert.ok(!NATIVE_GOOGLE_TYPES.includes('application/vnd.google-apps.folder'));
});

test('import size ceiling is a sane, stated number', () => {
	assert.equal(MAX_IMPORT_BYTES, 100 * 1024 * 1024);
});