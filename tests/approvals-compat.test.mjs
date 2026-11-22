// Compatibility correction (2026-11-20): the project_file_id
// boundary between the approval loop (migration 066) and the
// legacy deliverables surface. Production's deliverables table
// carries out-of-band legacy columns (file_url NOT NULL with no
// default; status DEFAULT 'pending_approval') that the committed
// chain never creates. These tests pin the application side of
// the correction in the suite's established source-shape style;
// the database side (conditional check, boundary trigger, both
// rehearsal schemas) is verified against real PostgreSQL by the
// DB harness's run_compat_checks.py.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const serverSrc = read('../src/routes/project/[id]/+page.server.js');
const migrationSrc = read('../migrations/066_deliverable_versions.sql');

const panelSlice = serverSrc.slice(
	serverSrc.indexOf('const deliverableTask'),
	serverSrc.indexOf('const vaultTask')
);
const approveSlice = serverSrc.slice(
	serverSrc.indexOf('\tapprove: async'),
	serverSrc.indexOf('\tunapprove: async')
);
const unapproveSlice = serverSrc.slice(
	serverSrc.indexOf('\tunapprove: async'),
	serverSrc.indexOf('\trequestRevision: async')
);
const revisionSlice = serverSrc.slice(
	serverSrc.indexOf('\trequestRevision: async'),
	serverSrc.indexOf('\tissueInvoice: async')
);
const sendSlice = serverSrc.slice(
	serverSrc.indexOf('sendForApproval: async'),
	serverSrc.indexOf('decideApproval: async')
);

const BOUNDARY = ".is('project_file_id', null)";

describe('legacy panel load — loop rows never surface', () => {
	it('still selects on the legacy pending state', () => {
		assert.ok(panelSlice.includes(".eq('status', 'pending_approval')"));
	});
	it('is scoped to unanchored (legacy) rows only', () => {
		assert.ok(panelSlice.includes(BOUNDARY), 'panel load must carry the boundary filter');
	});
});

describe('the three legacy actions reject loop-managed rows', () => {
	it('approve: the status update is boundary-scoped, so a loop row matches nothing and the action fails without mutating it', () => {
		assert.ok(approveSlice.includes(".update({ status: 'approved' })"));
		assert.ok(approveSlice.includes(BOUNDARY), 'approve update must carry the boundary filter');
	});
	it('unapprove: the status update is boundary-scoped the same way', () => {
		assert.ok(unapproveSlice.includes(".update({ status: 'pending_approval' })"));
		assert.ok(unapproveSlice.includes(BOUNDARY), 'unapprove update must carry the boundary filter');
	});
	it('requestRevision: the confirm-read is boundary-scoped, so a loop row reads as not found before any activity or notification', () => {
		assert.ok(revisionSlice.includes(".select('id, title')"));
		assert.ok(revisionSlice.includes(BOUNDARY), 'revision confirm-read must carry the boundary filter');
	});
});

describe('new-loop creation — the insert shape that must survive production', () => {
	it('anchors the deliverable to its project file and supplies no legacy columns', () => {
		const insert = sendSlice.match(/\.from\('deliverables'\)\s*\.insert\(\{([^}]*)\}\)/);
		assert.ok(insert, 'send action must create the deliverable through one insert');
		assert.ok(insert[1].includes('project_file_id: file.id'));
		assert.ok(!insert[1].includes('file_url'), 'loop inserts must not invent a file_url');
		assert.ok(!insert[1].includes('status'), 'loop inserts must not write the legacy status');
	});
});

describe('migration 066 — the compatibility section is conditional on the observed columns', () => {
	it('guards the file_url relaxation on the column existing (chain schema: no-op)', () => {
		assert.ok(migrationSrc.includes("column_name = 'file_url'"));
		assert.ok(migrationSrc.includes('deliverables_file_url_required_unless_anchored'));
		assert.ok(migrationSrc.includes('check (project_file_id is not null or file_url is not null)'));
	});
	it('guards the legacy-boundary trigger on the status column existing (chain schema: no-op)', () => {
		assert.ok(migrationSrc.includes("column_name = 'status'"));
		assert.ok(migrationSrc.includes('deliverables_legacy_boundary'));
		assert.ok(migrationSrc.includes('new.status := null'));
	});
});
