// tests/signatureAudit.test.mjs
//
// Signature audit log tests. Verifies:
// 1. RLS immutability: migration 051 defines INSERT and SELECT policies only (no UPDATE/DELETE)
// 2. IP extraction: CF-Connecting-IP header is the primary source
//
// Run with: npm test

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(join(__dirname, '../migrations/051_signature_audit_log.sql'), 'utf8');

describe('signature_audit_log migration', () => {
	it('creates the table with required fields', () => {
		const required = ['id', 'project_id', 'user_id', 'ip_address', 'user_agent', 'consent_timestamp', 'document_hash'];
		for (const field of required) {
			assert.ok(migration.includes(field), `migration must define field: ${field}`);
		}
	});

	it('enables RLS', () => {
		assert.ok(/enable row level security/i.test(migration), 'RLS must be enabled');
	});

	it('is INSERT-only: no UPDATE policy', () => {
		// Match "for update" as a policy action (not in comments)
		const lines = migration.split('\n').filter(l => !l.trim().startsWith('--'));
		const code = lines.join('\n');
		assert.ok(!/for\s+update/i.test(code), 'No UPDATE policy allowed — table must be immutable');
	});

	it('is INSERT-only: no DELETE policy', () => {
		const lines = migration.split('\n').filter(l => !l.trim().startsWith('--'));
		const code = lines.join('\n');
		assert.ok(!/for\s+delete/i.test(code), 'No DELETE policy allowed — table must be immutable');
	});

	it('allows INSERT by authenticated clients', () => {
		assert.ok(/for\s+insert\s+to\s+authenticated/i.test(migration), 'Authenticated clients must be able to INSERT');
	});

	it('allows SELECT by studio owners', () => {
		assert.ok(/for\s+select\s+to\s+authenticated/i.test(migration), 'Studio owners must be able to SELECT');
	});

	it('revokes public access', () => {
		assert.ok(/revoke all.*from public/i.test(migration), 'Public access must be revoked');
	});
});

describe('CF-Connecting-IP extraction', () => {
	it('API endpoint reads CF-Connecting-IP first (via the central getClientIp, findings #13)', () => {
		const endpoint = readFileSync(
			join(__dirname, '../src/routes/api/projects/[id]/sign/+server.js'),
			'utf8'
		);
		assert.ok(
			endpoint.includes("from '$lib/clientIp.js'") && endpoint.includes('getClientIp(request)'),
			'Must read the audit IP through getClientIp (CF-Connecting-IP first, never client-supplied x-forwarded-for)'
		);
	});

	it('signContract accepts IP parameter', () => {
		const contracts = readFileSync(join(__dirname, '../src/lib/contracts.js'), 'utf8');
		assert.ok(/ip\s*=\s*null/.test(contracts), 'signContract must accept ip parameter');
	});

	it('certificate route does NOT capture IPs or log views (PR #76 — superseded)', () => {
		// This pin used to require the certificate route to read
		// cf-connecting-ip — that capture existed only to feed the
		// view-logging that fabricated "Signature recorded" audit rows
		// on every certificate view. PR #76 removed the logging; the
		// pin now holds the corrected behavior. (The SIGN endpoint's
		// CF-Connecting-IP pin above is untouched — a signing is a real
		// signature event.)
		const cert = readFileSync(
			join(__dirname, '../src/routes/project/[id]/certificate/[contractId]/+page.server.js'),
			'utf8'
		);
		assert.ok(
			!cert.includes('logSignatureEvent') && !cert.includes('cf-connecting-ip'),
			'Certificate route must not log views or capture viewer IPs'
		);
	});
});

describe('pdf-lib edge safety', () => {
	it('uses pdf-lib (pure JS, no Node APIs)', async () => {
		// pdf-lib is pure JavaScript — no WASM, no Node builtins
		const { PDFDocument } = await import('pdf-lib');
		assert.ok(PDFDocument, 'pdf-lib must be importable');
		const doc = await PDFDocument.create();
		assert.ok(doc, 'PDFDocument.create() must work in this environment');
	});

	it('contractPdf module exports generateExecutedPdf', async () => {
		const mod = await import('../src/lib/contractPdf.js');
		assert.ok(typeof mod.generateExecutedPdf === 'function', 'generateExecutedPdf must be exported');
	});
});
