// publication-contract.test.mjs — end-to-end publication
// regression for the signed-URL evidence leak (attempt 6).
//
// The defect: http-verify's V2 record embedded the preview
// route's raw Location — a signed storage URL — into
// results.json and run.log. The literal sanitizer could not
// catch it (the token was never a registered value) and the
// pattern gate had no class for it, so the published artifact
// carried the full signed token (and a fragment in run.log).
// The token addressed only the disposable local stack
// (127.0.0.1:54321, in-run secret, torn down), but the class
// must be impossible, not merely harmless once.
//
// Three layers, each tested here against the REAL pipeline
// programs (sanitize.mjs, pattern-gate.mjs) run as subprocesses:
//   1. the corrected formatter records only safe fields
//      (status, locationPresent, pathname) — source contract;
//   2. the pattern gate independently FAILS publication when a
//      signed URL / JWT / token query reaches the sanitized
//      staging dir, whatever wrote it;
//   3. evidence in the corrected shape passes the full
//      sanitize -> gate pipeline with neither the signed URL
//      nor its token present.
// Run: node --test verification/publication-contract.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJ0cmFuc2Zvcm1hdGlvbnMiOiJoZWlnaHQ6MTAyNCIsInVybCI6InN5bnRoZXRpYyJ9.cynthetic-signature-0123456789abcdef';
const SIGNED_URL = `http://127.0.0.1:54321/storage/v1/render/image/sign/workspace_files/proj/file.png?token=${FAKE_JWT}`;
const SIGN_PATH = '/storage/v1/render/image/sign/workspace_files/proj/file.png';

function stage(files) {
	const raw = mkdtempSync(join(tmpdir(), 'pub-raw-'));
	const secrets = join(raw, 'secrets.txt');
	writeFileSync(secrets, 'hunter2-registered-secret\n');
	for (const [name, content] of Object.entries(files)) writeFileSync(join(raw, name), content);
	const out = join(raw, 'sanitized');
	execFileSync('node', [join(HERE, 'sanitize.mjs'), '--raw', raw, '--secrets', secrets, '--out', out, '--files', Object.keys(files).join(',')], { stdio: 'pipe' });
	return out;
}
const gate = (dir) => spawnSync('node', [join(HERE, 'pattern-gate.mjs'), dir], { encoding: 'utf8' });

test('layer 2: the gate fails publication on a synthetic signed URL, independently of any formatter', () => {
	const out = stage({ 'results.json': JSON.stringify({ detail: `HTTP 302; Location: ${SIGNED_URL}` }) });
	const r = gate(out);
	assert.equal(r.status, 1);
	assert.match(r.stdout, /signed-storage-url/);
	assert.match(r.stdout, /jwt/);
	assert.match(r.stdout, /token-query/);
});

test('layer 2: the gate fails on a bare JWT and on a token query outside any storage URL', () => {
	const out = stage({ 'run.log': `leak ${FAKE_JWT}\nother https://example.invalid/x?token=abcdefghijklmnop1234\n` });
	const r = gate(out);
	assert.equal(r.status, 1);
	assert.match(r.stdout, /jwt/);
	assert.match(r.stdout, /token-query/);
});

test('layer 3: evidence in the corrected shape passes sanitize -> gate with no URL and no token', () => {
	const out = stage({
		'results.json': JSON.stringify({ detail: `HTTP 302; locationPresent: true; path: ${SIGN_PATH}` }),
		'run.log': `PASS V1 preview — final path: ${SIGN_PATH}\n`
	});
	const r = gate(out);
	assert.equal(r.status, 0, r.stdout + r.stderr);
	for (const name of readdirSync(out)) {
		const text = readFileSync(join(out, name), 'utf8');
		assert.equal(text.includes(FAKE_JWT), false);
		assert.equal(text.includes('token='), false);
	}
});

test('layer 1: http-verify records no raw Location anywhere', () => {
	const src = readFileSync(join(HERE, 'http-verify.mjs'), 'utf8');
	assert.equal(/Location: \$\{/.test(src), false, 'no record detail interpolates a raw Location value');
	assert.equal(/`HTTP \$\{raceRes\.status\}; Location:/.test(src), false);
	assert.match(src, /locationPresent: \$\{raceLoc !== null\}/);
	// The one legitimate pathname capture stays pathname-only.
	assert.match(src, /new URL\(preview\.finalUrl\)\.pathname/);
});

test('the literal sanitizer alone does NOT catch an unregistered signed token (the attempt-6 gap, kept visible)', () => {
	const out = stage({ 'results.json': JSON.stringify({ detail: `Location: ${SIGNED_URL}` }) });
	const text = readFileSync(join(out, 'results.json'), 'utf8');
	assert.equal(text.includes(FAKE_JWT), true, 'sanitizer is literal-only by design — the gate is the class control');
});
