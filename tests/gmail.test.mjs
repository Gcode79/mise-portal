// tests/gmail.test.mjs
// Pure-logic checks for the Gmail send path. No network, no secrets.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
	base64UrlEncode,
	buildMimeMessage,
	sanitizeHeaderValue,
	sanitizeDisplayName
} from '../src/lib/gmail.js';
import { buildConsentUrl, GMAIL_SCOPES, DRIVE_SCOPES } from '../src/lib/googleDrive.js';

test('sanitizeHeaderValue strips CRLF so studio text cannot inject headers', () => {
	assert.equal(sanitizeHeaderValue('Acme Studio'), 'Acme Studio');
	// A project name carrying a newline must not be able to append a Bcc.
	assert.equal(
		sanitizeHeaderValue('Shoot\r\nBcc: attacker@evil.test'),
		'Shoot Bcc: attacker@evil.test'
	);
	assert.equal(sanitizeHeaderValue('a\nb\rc'), 'a b c');
	assert.equal(sanitizeHeaderValue(null), '');
	assert.equal(sanitizeHeaderValue(undefined), '');
});

test('mime message cannot be header-injected via subject or display name', () => {
	const raw = buildMimeMessage({
		to: 'client@studio.test',
		subject: 'Invoice\r\nBcc: attacker@evil.test',
		body: 'hello',
		from: 'owner@studio.test',
		fromName: 'Studio\r\nBcc: attacker@evil.test',
		replyTo: 'owner@studio.test'
	});

	// The injection text survives as part of the header VALUE (flattened onto
	// one line) — what must not happen is a NEW header line being created.
	const [headers] = raw.split('\r\n\r\n');
	const lines = headers.split('\r\n');
	assert.ok(
		!lines.some((l) => /^\s*bcc\s*:/i.test(l)),
		'Bcc must not become its own header line'
	);
	// The From header must carry exactly ONE address — the studio's own.
	// Display-name text is cosmetic; Gmail routes on the bracketed address,
	// so an inert "attacker@..." string inside the name is not an injection.
	const fromLine = lines.find((l) => /^From:/i.test(l));
	assert.ok(fromLine, 'From header present');
	assert.equal((fromLine.match(/</g) || []).length, 1, 'exactly one angle-bracket address');
	assert.equal(fromLine, 'From: Studio Bcc: attacker@evil.test <owner@studio.test>');
	assert.ok(fromLine.endsWith('<owner@studio.test>'), 'routes to the studio address');
	// Exactly the headers we intend — nothing extra was smuggled in.
	assert.deepEqual(
		lines.map((l) => l.split(':')[0]),
		['To', 'Subject', 'From', 'Reply-To', 'MIME-Version', 'Content-Type', 'Content-Transfer-Encoding']
	);
	assert.ok(lines[1].startsWith('Subject: '));
	assert.equal(raw.split('\r\n\r\n')[1], 'hello');
});

test('sanitizeDisplayName strips address delimiters from the From name', () => {
	assert.equal(sanitizeDisplayName('Acme Studio'), 'Acme Studio');
	assert.equal(
		sanitizeDisplayName('Acme\r\nBcc: attacker@evil.test'),
		'Acme Bcc: attacker@evil.test'
	);
	// Angle brackets and commas are address delimiters — never allowed.
	assert.equal(sanitizeDisplayName('a<b>c'), 'abc');
	assert.equal(sanitizeDisplayName('Smith, John'), 'Smith John');
	assert.equal(sanitizeDisplayName('back\\slash'), 'backslash');
	assert.equal(sanitizeDisplayName(null), '');
});

test('mime message carries required headers and CRLF separators', () => {
	const raw = buildMimeMessage({
		to: 'client@studio.test',
		subject: 'Invoice 1',
		body: 'Thanks!',
		from: 'owner@studio.test',
		fromName: 'Acme',
		replyTo: 'owner@studio.test'
	});

	assert.ok(raw.startsWith('To: client@studio.test\r\n'));
	assert.ok(raw.includes('\r\nSubject: Invoice 1\r\n'));
	assert.ok(raw.includes('\r\nFrom: Acme <owner@studio.test>\r\n'));
	assert.ok(raw.includes('\r\nReply-To: owner@studio.test\r\n'));
	assert.ok(raw.includes('MIME-Version: 1.0'));
	assert.ok(raw.includes('charset="UTF-8"'));
	assert.ok(raw.endsWith('\r\n\r\nThanks!'));
});

test('mime message omits optional headers when absent', () => {
	const raw = buildMimeMessage({ to: 'client@studio.test', subject: 'Hi', body: 'x' });
	assert.ok(!raw.includes('From:'));
	assert.ok(!raw.includes('Reply-To:'));
});

test('base64url encodes without padding and with url-safe alphabet', () => {
	const encoded = base64UrlEncode('héllo world');
	assert.ok(!encoded.includes('='), 'must be unpadded');
	assert.ok(!/[+/]/.test(encoded), 'must be url-safe');
	// Round-trips back to the original UTF-8 bytes.
	const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
	const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
	assert.equal(new TextDecoder().decode(bytes), 'héllo world');
});

test('gmail consent requests send-only scope, never mailbox read', () => {
	assert.deepEqual(
		new Set(GMAIL_SCOPES),
		new Set([
			'https://www.googleapis.com/auth/gmail.send',
			'https://www.googleapis.com/auth/userinfo.email'
		])
	);
	// The dangerous ones must not be requested.
	for (const forbidden of [
		'gmail.readonly',
		'gmail.modify',
		'gmail.compose',
		'gmail.settings.basic',
		'mail.google.com',
		'https://mail.google.com/'
	]) {
		assert.ok(!GMAIL_SCOPES.includes(forbidden), `must not request ${forbidden}`);
	}
});

test('consent url defaults to Drive scopes but honours explicit Gmail scopes', () => {
	const drive = new URL(
		buildConsentUrl('c', 'https://miseportal.com/api/drive/callback', 's')
	);
	assert.equal(drive.searchParams.get('scope'), DRIVE_SCOPES.join(' '));

	const gmail = new URL(
		buildConsentUrl('c', 'https://miseportal.com/api/gmail/callback', 's', GMAIL_SCOPES)
	);
	assert.equal(gmail.searchParams.get('scope'), GMAIL_SCOPES.join(' '));
	assert.equal(gmail.searchParams.get('access_type'), 'offline');
	assert.equal(gmail.searchParams.get('prompt'), 'consent');
});