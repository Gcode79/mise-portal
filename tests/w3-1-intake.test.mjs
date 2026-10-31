// tests/w3-1-intake.test.mjs
//
// Wave 3 item 1: Client Intake (Ruling 4 + B5). A per-project
// toggle opens a write-only, no-login drop zone on /project/[id].
// Guests upload; they cannot list, read, download, or delete.
// Intake bytes count against the studio's tier cap because the
// rows live in project_files (studioUsage sums the table) and the
// migration-015 trigger backstops the insert. Every size refusal
// speaks B5's neutral sentence verbatim in shape.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { MAX_INTAKE_FILE_BYTES, intakeLimitMessage, planIntakeBatch, formatAllowance } from '../src/lib/fileIntake.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const MB = 1024 * 1024;

describe('B5 rules', () => {
	it('the limit message is the neutral sentence, verbatim in shape', () => {
		assert.equal(
			intakeLimitMessage(42 * MB + 999_999, 'Impossible Interiors'),
			'This file exceeds the maximum upload allowance for this portal (42 MB remaining). Please contact Impossible Interiors or upload a smaller batch.'
		);
		assert.ok(!intakeLimitMessage(0, 'X').includes('plan'));
		assert.ok(!intakeLimitMessage(0, 'X').includes('storage'));
	});
	it('the batch planner enforces ceiling then cap, in that order', () => {
		const cap = 100 * MB;
		assert.deepEqual(planIntakeBatch([], { usedBytes: 0, capBytes: cap }).ok, false);
		assert.equal(planIntakeBatch([{ size: MAX_INTAKE_FILE_BYTES + 1 }], { usedBytes: 0, capBytes: 10 * cap }).reason, 'file_too_large');
		assert.equal(planIntakeBatch([{ size: 60 * MB }, { size: 50 * MB }], { usedBytes: 0, capBytes: cap }).reason, 'cap_exceeded');
		assert.equal(planIntakeBatch([{ size: 10 * MB }], { usedBytes: 95 * MB, capBytes: cap }).reason, 'cap_exceeded');
		const ok = planIntakeBatch([{ size: 10 * MB }], { usedBytes: 80 * MB, capBytes: cap });
		assert.equal(ok.ok, true);
		assert.equal(ok.totalBytes, 10 * MB);
	});
});

describe('allowance formatting (rider, 2026-10-30)', () => {
	it('human units the way the vault meter reads: a 2 TB cap is "2.0 TB", never raw MB', () => {
		assert.equal(formatAllowance(2 * 1024 * 1024 * 1024 * 1024), '2.0 TB');
		assert.equal(formatAllowance(500 * 1024 * 1024), '500 MB');
		assert.equal(formatAllowance(5 * 1024 * 1024), '5.0 MB');
		assert.equal(formatAllowance(0), '0 B');
	});
});

describe('storage + gates', () => {
	it('migration 064: toggle, intake flag, guest-nullable uploader', () => {
		const sql = read('../migrations/064_client_intake.sql');
		assert.match(sql, /projects[\s\S]*intake_enabled boolean NOT NULL DEFAULT false/i);
		assert.match(sql, /project_files[\s\S]*is_intake boolean NOT NULL DEFAULT false/i);
		assert.match(sql, /uploaded_by DROP NOT NULL/i);
	});
	it('hooks: anonymous pass ONLY for an intake-open project page, fail-closed', () => {
		const hooks = read('../src/hooks.server.js');
		assert.match(hooks, /Client Intake exemption/);
		assert.match(hooks, /select\('intake_enabled'\)/);
		assert.match(hooks, /intakeOpen = data\?\.intake_enabled === true/);
	});
	it('the public action re-verifies the toggle and writes guest rows', () => {
		const server = read('../src/routes/project/[id]/+page.server.js');
		assert.match(server, /submitIntakeFiles: async/);
		assert.match(server, /if \(!project\?\.intake_enabled \|\| project\.is_archived\)/);
		assert.match(server, /uploaded_by: null/);
		assert.match(server, /is_intake: true/);
		assert.match(server, /is_vault: false/);
		assert.match(server, /action_type: 'intake_upload'/);
		assert.match(server, /STORAGE_CAP_EXCEEDED/);
		assert.match(server, /intakeLimitMessage\(cap - used, studioName\)/);
	});
	it('the anonymous load returns the zone and nothing else', () => {
		const server = read('../src/routes/project/[id]/+page.server.js');
		const branch = server.slice(server.indexOf('if (!locals.user) {'), server.indexOf('Magic-invite members'));
		assert.match(branch, /intakeOnly: true/);
		// The zone payload is names + allowance only: no project data
		// collections ride along (the branch's other return is the
		// empty not-found shape, which carries no rows either).
		const zone = branch.slice(branch.indexOf('intakeZone: {'), branch.indexOf('};', branch.indexOf('intakeZone: {')));
		assert.match(zone, /projectName/);
		assert.match(zone, /studioName/);
		assert.match(zone, /remainingBytes/);
		assert.ok(!zone.includes('invoice'));
		assert.ok(!zone.includes('contract'));
		assert.ok(!zone.includes('file'));
	});
	it('the intake return carries the page-shell project field (the 2026-10-30 acceptance 500)', () => {
		const server = read('../src/routes/project/[id]/+page.server.js');
		const branch = server.slice(server.indexOf('if (!locals.user) {'), server.indexOf('Magic-invite members'));
		// The page shell reads project.brand_color while it initializes;
		// a return without a project field 500s the guest page before
		// the zone can render (acceptance finding, 2026-10-30).
		assert.match(branch, /project: \{ id: proj\.id, project_name: proj\.project_name \?\? null, brand_color: proj\.brand_color \?\? null \}/);
		assert.match(branch, /select\('id, project_name, agency_id, intake_enabled, is_archived, brand_color'\)/);
	});
	it('manager exposure only: intake files follow the trash pattern', () => {
		const server = read('../src/routes/project/[id]/+page.server.js');
		assert.match(server, /intakeFiles: canManageProject \? intakeFileRows : \[\]/);
		assert.match(server, /intakeEnabled: !!project\.intake_enabled/);
	});
	it('the intake byte route is manager-only and intake-only', () => {
		const route = read('../src/routes/project/[id]/intake/[fileId]/+server.js');
		assert.match(route, /canManageVault\(access\)/);
		assert.match(route, /eq\('is_intake', true\)/);
	});
	it('the zone is write-only in copy and the toggle carries the ruling label', () => {
		const page = read('../src/routes/project/[id]/+page.svelte');
		assert.match(page, /one-way drop box/);
		assert.match(page, /Enable Client Intake/);
		assert.match(page, /action="\?\/submitIntakeFiles"/);
		assert.match(page, /action="\?\/setIntake"/);
	});
});
