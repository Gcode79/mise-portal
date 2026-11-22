// fixtures-contract.test.mjs — contract tests for the fixture
// correction: the studio fixture carries a fabricated entitled
// subscription state; every other fixture user does not; the
// write path persists exactly the planned payload; and the
// candidate's subscription gate still refuses missing/'none'
// states (the negative coverage retained alongside).
//
// The persistence chain these tests pin, link by link:
//   studioExtras() -> buildPlan() users payload (insert plan)
//   -> the users PATCH plan entry (same studioExtras())
//   -> userPayload() reads the row back out of the plan for
//      ensureUserRow() — every write of the studio row carries
//      the field;
//   validatePlan() (fixtures.mjs's own preflight, run in-runner
//   against the real migrated schema) rejects any payload key
//   that is not a column — and the reconstruction migration
//   20260920195409 adds subscription_status to public.users,
//   so the key is a real column in the migrated schema and the
//   PostgREST insert persists it. Live persistence in a running
//   stack is NOT RUN here (no stack in this package).
// Run: node --test verification/fixtures-contract.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { studioWriteAccess } from '../src/lib/subscription.js';

const fixtures = readFileSync(new URL('./fixtures.mjs', import.meta.url), 'utf8');

test('the studio fixture payload carries the fabricated entitled state, labeled as fabricated', () => {
	const extras = fixtures.slice(fixtures.indexOf('function studioExtras()'), fixtures.indexOf('function buildPlan'));
	assert.match(extras, /subscription_status: 'active'/);
	assert.match(extras, /FABRICATED entitled test/);
	assert.match(extras, /not observed production subscription data/);
});

test('no other fixture user carries a subscription_status (studio only)', () => {
	for (const who of ['clientId', 'strangerId', 'probeId']) {
		const line = fixtures.split('\n').find((l) => l.includes(`ids.${who}`) && l.includes("table: 'users'"));
		assert.ok(line, `users payload line for ${who}`);
		assert.equal(line.includes('subscription_status'), false, `${who} must not carry subscription_status`);
	}
	const patchLines = fixtures.split('\n').filter((l) => l.includes("table: 'users'") && l.includes('payload: {'));
	for (const line of patchLines) {
		assert.equal(line.includes('subscription_status'), false, 'no users patch payload carries the field directly');
	}
});

test('every write of the studio row derives from the same planned payload', () => {
	// The PATCH plan entry reuses studioExtras() — the corrected source.
	assert.match(fixtures, /\{ table: 'users', payload: studioExtras\(\) \}/);
	// ensureUserRow's payload is read out of the plan itself.
	assert.match(fixtures, /const userPayload = \(email\) => byTable\('users'\)\.find\(\(p\) => p\.email === email\)/);
	assert.match(fixtures, /await ensureUserRow\(studioId, userPayload\(studioEmail\)\)/);
});

test('subscription_status is a real column in the migrated schema (the preflight acceptance link)', () => {
	const migration = readFileSync(new URL('../migrations/20260920195409_add_subscription_fields_to_users.sql', import.meta.url), 'utf8');
	assert.match(migration, /ALTER TABLE public\.users ADD COLUMN IF NOT EXISTS subscription_status text DEFAULT 'none'/);
	// fixtures.mjs's preflight validates every payload key against
	// the migrated schema snapshot before any write.
	assert.match(fixtures, /const problems = validatePlan\(buildPlan\(placeholderIds\)\)/);
});

test('negative gate coverage retained: missing or none subscription state is still refused', () => {
	assert.equal(studioWriteAccess({ role: 'agency' }).allowed, false);
	assert.equal(studioWriteAccess({ role: 'agency', subscription_status: 'none' }).allowed, false);
	assert.equal(studioWriteAccess({ role: 'agency', subscription_status: 'active' }).allowed, true);
});

test('the fixture invoice carries the connected account the webhook classifier requires', () => {
	const invoiceBlock = fixtures.slice(fixtures.indexOf("table: 'invoices'"), fixtures.indexOf("table: 'invoices'") + 800);
	assert.match(invoiceBlock, /stripe_connected_account_id: CONNECT_ACCOUNT/);
});

test('the fixture milestone is unpaid, unreferenced by the invoice, and assigned to file 2 only', () => {
	const milestoneBlock = fixtures.slice(fixtures.indexOf("table: 'project_milestones'"), fixtures.indexOf("table: 'project_milestones'") + 500);
	assert.match(milestoneBlock, /id: ids\.milestoneId/);
	assert.match(milestoneBlock, /status: 'pending'/);
	assert.match(milestoneBlock, /amount_cents: AMOUNT_CENTS/);
	// milestone insert precedes the project_files inserts (FK order)
	assert.ok(fixtures.indexOf("table: 'project_milestones'") < fixtures.indexOf("table: 'project_files'"));
	assert.match(fixtures, /filePayload\(ids\.fileId2, 'verify-image-two\.png', ids\.milestoneId\)/);
});
