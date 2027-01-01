// tests/security-access-gates.test.mjs
// PR #76 — the broken access-gate class. loadProjectForUser is an RLS
// test: it returns { project: null } for an unauthorized caller and
// never throws. Seven call sites passed the service-role ADMIN client
// (RLS bypassed, first query always succeeds) and ignored the return
// value, so their "access checks" never denied anyone — including a
// CONFIRMED LIVE certificate leak (signer PII + IPs + document hash
// served to an account with no project access). These pins hold the
// fixed shape: USER-scoped client in, result null-checked.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (p) => readFile(new URL('../' + p, import.meta.url), 'utf8');

const FIXED = [
	['src/routes/project/[id]/certificate/[contractId]/+page.server.js', 'certificate page'],
	['src/routes/project/[id]/certificate/[contractId]/pdf/+server.js', 'certificate pdf'],
	['src/routes/api/projects/[id]/sign/+server.js', 'sign'],
	['src/routes/api/projects/[id]/messages/+server.js', 'messages'],
	['src/routes/api/projects/[id]/messages/read/+server.js', 'messages/read'],
	['src/routes/api/projects/[id]/transcript/+server.js', 'transcript']
];

describe('access gates — the fixed routes (PR #76)', () => {
	for (const [path, name] of FIXED) {
		it(`${name}: gate runs on locals.supabase and the result is null-checked`, async () => {
			const src = await read(path);
			assert.doesNotMatch(src, /loadProjectForUser\(admin/, 'the admin client must never feed the RLS gate');
			assert.match(src, /const \{ project \} = await loadProjectForUser\(locals\.supabase, locals\.user/);
			assert.match(src, /if \(!project\) \{\s*throw error\(403, 'Access denied\.'\);/);
		});
	}
	it('sign: narrowed to the client leg (a studio/member session cannot sign as the client)', async () => {
		const src = await read('src/routes/api/projects/[id]/sign/+server.js');
		assert.match(src, /access\.role !== ROLE_CLIENT/, 'sign must refuse non-client roles');
		assert.match(src, /Only the project client can sign\./);
		assert.match(src, /signerEmail: locals\.user\.email/, 'signer identity comes from the session, not the body');
		assert.doesNotMatch(src, /Signer email is required/, 'a body-supplied signer email must not be trusted');
	});

	it('no route anywhere still feeds the admin client to the gate', async () => {
		// Pure Node fs walk — NO external binaries. The first version of
		// this pin spawned the Unix `grep` binary and died with ENOENT on
		// Joshua's Windows machine, stopping deploy #6 at its test gate
		// (634/635). Tests must run identically on the deploy machine.
		const { readdirSync, readFileSync } = await import('node:fs');
		const { join } = await import('node:path');
		const { fileURLToPath } = await import('node:url');
		const srcRoot = fileURLToPath(new URL('../src', import.meta.url));
		/** @type {string[]} */
		const offenders = [];
		/** @param {string} dir */
		function walk(dir) {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const p = join(dir, entry.name);
				if (entry.isDirectory()) walk(p);
				else if (entry.name.endsWith('.js') && /loadProjectForUser\(\s*admin/.test(readFileSync(p, 'utf8'))) {
					offenders.push(p);
				}
			}
		}
		walk(srcRoot);
		assert.equal(offenders.length, 0, `admin client still feeds the RLS gate at: ${offenders.join(', ')}`);
	});
});

describe('certificate integrity (PR #76)', () => {
	it('the certificate loader never writes signature events (a view is not a signing)', async () => {
		const src = await read('src/routes/project/[id]/certificate/[contractId]/+page.server.js');
		assert.doesNotMatch(src, /logSignatureEvent/);
	});
	it('the certificate PDF route does not log downloads as signature events either', async () => {
		const src = await read('src/routes/project/[id]/certificate/[contractId]/pdf/+server.js');
		assert.doesNotMatch(src, /logSignatureEvent/);
	});
	it("both certificate surfaces scope the history to this contract's hash", async () => {
		for (const [path] of FIXED.slice(0, 2)) {
			const src = await read(path);
			assert.match(src, /getSignatureEvents\(admin, params\.id, contract\.signature_hash\)/);
		}
	});
	it('getSignatureEvents applies the document_hash filter when one is given', async () => {
		const lib = await read('src/lib/contracts.js');
		assert.match(lib, /if \(documentHash\) query = query\.eq\('document_hash', documentHash\);/);
	});
});

describe('CERT-3 — both surfaces tell the same verification story (PR #76)', () => {
	it('the project load attaches verifyContract() to every contract row', async () => {
		const src = await read('src/routes/project/[id]/+page.server.js');
		// Deploy #20 PR-B restructured the payload: the client-seat
		// draft filter (Q1-2) now precedes the map, and each row also
		// carries the human statusLabel. The CERT-3 substance is
		// unchanged — verified still comes from verifyContract(c).
		assert.match(src, /\.filter\(\(\/\*\* @type \{any\} \*\/ c\) => access\.role !== 'client' \|\| c\.status !== CONTRACT_DRAFT\)/);
		assert.match(src, /\.map\(\(\/\*\* @type \{any\} \*\/ c\) => \(\{ \.\.\.c, verified: verifyContract\(c\), statusLabel: contractStatusLabel\(c\.status\) \}\)\)/);
	});
	it('the panel pill is gated on the computed result, in both directions', async () => {
		const page = await read('src/routes/project/[id]/+page.svelte');
		// AMENDED 2026-10-17 (Q2-4): the pill markup retired to the shared
		// StatusPill primitive (variant paid/overdue, same labels) — the
		// GATE this pin protects is unchanged: rendered iff c.verified,
		// in both directions, from the same computed boolean.
		assert.match(page, /\{#if c\.verified\}<StatusPill variant="paid" label="Verified" \/>\{:else\}<StatusPill variant="overdue" label="Verification failed" \/>\{\/if\}/);
	});
	it('the certificate page reads the boolean verifyContract returns (not a .valid property)', async () => {
		const page = await read('src/routes/project/[id]/certificate/[contractId]/+page.svelte');
		assert.match(page, /\{#if data\.verification\}/);
		assert.doesNotMatch(page, /data\.verification\.valid/);
	});
});
