// tests/transcript.test.mjs
// Transcript export + read receipts — unit tests for pure logic.
// DB behavior (RLS, unique receipts, immutable ledger) is enforced by
// migration 054; API access checks reuse loadProjectForUser like the
// messages endpoint (covered by tests/messages-authz.test.mjs).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	csvField,
	buildTranscriptCsv,
	transcriptSlug,
	transcriptFilename
} from '../src/lib/messages.js';

describe('csvField', () => {
	it('passes plain text through', () => {
		assert.equal(csvField('hello'), 'hello');
	});
	it('quotes fields with commas', () => {
		assert.equal(csvField('a, b'), '"a, b"');
	});
	it('doubles embedded quotes', () => {
		assert.equal(csvField('say "hi"'), '"say ""hi"""');
	});
	it('quotes fields with newlines', () => {
		assert.equal(csvField('line1\nline2'), '"line1\nline2"');
	});
	it('treats null/undefined as empty', () => {
		assert.equal(csvField(null), '');
		assert.equal(csvField(undefined), '');
	});
});

describe('buildTranscriptCsv', () => {
	it('starts with BOM and header', () => {
		const csv = buildTranscriptCsv([]);
		assert.equal(csv.charCodeAt(0), 0xfeff);
		assert.ok(csv.includes('sent_at_utc,sender_role,sender_name,sender_email,message,read_at_utc'));
	});
	it('emits one row per message, oldest first as given', () => {
		const rows = [
			{ created_at: '2026-10-11T10:00:00Z', sender_role: 'studio', sender_name: 'Studio', sender_email: 's@x.com', body: 'First', read_at: '2026-10-11T10:05:00Z' },
			{ created_at: '2026-10-11T10:01:00Z', sender_role: 'client', sender_name: 'Client', sender_email: 'c@x.com', body: 'Second', read_at: null }
		];
		const csv = buildTranscriptCsv(rows);
		const lines = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
		assert.equal(lines.length, 3); // header + 2 rows
		assert.ok(lines[1].startsWith('2026-10-11T10:00:00Z,studio,Studio,s@x.com,First,2026-10-11T10:05:00Z'));
		assert.ok(lines[2].endsWith(',Second,')); // unread => empty read_at
	});
	it('quotes bodies with commas, quotes, and newlines', () => {
		const rows = [
			{ created_at: '2026-10-11T10:00:00Z', sender_role: 'client', sender_name: 'C', sender_email: '', body: 'He said "yes", then\nchanged his mind', read_at: null }
		];
		const csv = buildTranscriptCsv(rows);
		assert.ok(csv.includes('"He said ""yes"", then\nchanged his mind"'));
	});
	it('never emits a raw newline inside an unquoted field', () => {
		const rows = [
			{ created_at: '2026-10-11T10:00:00Z', sender_role: 'studio', sender_name: 'S', sender_email: '', body: 'ok', read_at: null }
		];
		const csv = buildTranscriptCsv(rows);
		// CRLF line endings only; bare \n must not appear
		assert.equal(csv.replace(/\r\n/g, '').includes('\n'), false);
	});
});

describe('transcriptSlug', () => {
	it('lowercases and hyphenates', () => {
		assert.equal(transcriptSlug('My Cool Project!'), 'my-cool-project');
	});
	it('falls back for empty input', () => {
		assert.equal(transcriptSlug(''), 'project');
		assert.equal(transcriptSlug(null), 'project');
	});
	it('caps length at 60 chars', () => {
		assert.ok(transcriptSlug('x'.repeat(200)).length <= 60);
	});
});

describe('transcriptFilename', () => {
	it('builds a dated filename', () => {
		const name = transcriptFilename('Acme Rebrand', new Date('2026-10-11T12:00:00Z'));
		assert.equal(name, 'transcript-acme-rebrand-2026-10-11.csv');
	});
});
