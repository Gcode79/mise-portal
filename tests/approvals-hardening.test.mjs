// tests/approvals-hardening.test.mjs
//
// Approval loop hardening pass (2026-11-20) — regression net for the
// four review findings on the migration-066 approval loop:
//
//   1. Decision immutability at the database boundary — migration 066
//      carries BEFORE INSERT / BEFORE UPDATE triggers (shape,
//      one-time transition, forged-decider binding for user-scoped
//      callers, cross-reference consistency). Pinned by source shape
//      here; the triggers themselves run in Postgres.
//   2. Image-only approvals — isApprovalPreviewable mirrors the
//      preview route's predicate exactly; both guards refuse
//      non-image files, at send AND at decision time.
//   3. Locked-only, server-side — the send guard refuses released
//      files; the decide action revalidates the file's CURRENT row;
//      the preview route 409s an approval-intent request for a file
//      released after page load instead of following the release
//      redirect to the byte route.
//   4. First-send lineage concurrency — the partial UNIQUE index on
//      deliverables (project_id, project_file_id) plus the actions'
//      23505 adopt/retry shapes. Both races are exercised below as
//      executed simulations of the actions' control flow against
//      fake stores enforcing the same uniqueness rules, and pinned
//      to the action source so the shapes cannot drift apart.
//
// Run with: npm test

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
	isApprovalPreviewable,
	approvalSendGuard,
	approvalDecisionGuard,
	nextVersionNumber
} from '../src/lib/approvals.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const serverSrc = read('../src/routes/project/[id]/+page.server.js');
const sendSlice = serverSrc.slice(serverSrc.indexOf('sendForApproval: async'), serverSrc.indexOf('decideApproval: async'));
const decideSlice = serverSrc.slice(serverSrc.indexOf('decideApproval: async'));
const previewSrc = read('../src/routes/vault/[projectId]/preview/[fileId]/+server.js');
const pageSrc = read('../src/routes/project/[id]/+page.svelte');
const migrationSrc = read('../migrations/066_deliverable_versions.sql');

describe('isApprovalPreviewable — mirrors the preview route predicate', () => {
	it('truth table: preview_kind image OR an image content type, nothing else', () => {
		assert.equal(isApprovalPreviewable({ preview_kind: 'image', content_type: 'image/png' }), true);
		// OR semantics, exactly like the route: preview_kind alone decides.
		assert.equal(isApprovalPreviewable({ preview_kind: 'image', content_type: 'application/pdf' }), true);
		// Content-type-only images (preview_kind never computed) count.
		assert.equal(isApprovalPreviewable({ preview_kind: null, content_type: 'image/jpeg' }), true);
		assert.equal(isApprovalPreviewable({ content_type: 'image/png' }), true);
		// Non-images never preview, whatever either field says otherwise.
		assert.equal(isApprovalPreviewable({ preview_kind: 'document', content_type: 'application/pdf' }), false);
		assert.equal(isApprovalPreviewable({ preview_kind: null, content_type: 'video/mp4' }), false);
		assert.equal(isApprovalPreviewable({ preview_kind: null, content_type: null }), false);
		assert.equal(isApprovalPreviewable({}), false);
		assert.equal(isApprovalPreviewable(null), false);
		assert.equal(isApprovalPreviewable(undefined), false);
	});

	it('the preview route still carries the predicate this helper mirrors', () => {
		assert.match(previewSrc, /file\.preview_kind === 'image' \|\| \(file\.content_type \|\| ''\)\.startsWith\('image\/'\)/);
	});
});

describe('approvalSendGuard — crafted-request matrix', () => {
	const sendable = (over = {}) => ({
		id: 'f1', project_id: 'p1', is_vault: true, deleted_at: null,
		released_at: null, preview_kind: 'image', content_type: 'image/png',
		...over
	});

	it('allows a locked image vault file (either image shape)', () => {
		assert.equal(approvalSendGuard({ role: 'agency', file: sendable(), projectId: 'p1' }), null);
		assert.equal(approvalSendGuard({ role: 'admin', file: sendable({ preview_kind: null, content_type: 'image/jpeg' }), projectId: 'p1' }), null);
	});

	it('refuses a released file even when the button was hidden (crafted POST)', () => {
		assert.match(approvalSendGuard({ role: 'agency', file: sendable({ released_at: '2026-11-20T10:00:00.000Z' }), projectId: 'p1' }) ?? '', /already been released/);
	});

	it('refuses non-image files of either metadata shape', () => {
		assert.match(approvalSendGuard({ role: 'agency', file: sendable({ preview_kind: 'document', content_type: 'application/pdf' }), projectId: 'p1' }) ?? '', /Only image files/);
		assert.match(approvalSendGuard({ role: 'agency', file: sendable({ preview_kind: null, content_type: 'video/mp4' }), projectId: 'p1' }) ?? '', /Only image files/);
	});

	it('refuses trashed, wrong-project, missing and non-vault files', () => {
		assert.match(approvalSendGuard({ role: 'agency', file: sendable({ deleted_at: '2026-11-20T09:00:00.000Z' }), projectId: 'p1' }) ?? '', /no longer exists/);
		assert.match(approvalSendGuard({ role: 'agency', file: sendable({ project_id: 'p2' }), projectId: 'p1' }) ?? '', /different project/);
		assert.match(approvalSendGuard({ role: 'agency', file: null, projectId: 'p1' }) ?? '', /no longer exists/);
		assert.match(approvalSendGuard({ role: 'agency', file: sendable({ is_vault: false }), projectId: 'p1' }) ?? '', /Only vault files/);
	});

	it('refuses the client leg even for a perfect file', () => {
		assert.match(approvalSendGuard({ role: 'client', file: sendable(), projectId: 'p1' }) ?? '', /Only the owning studio/);
	});
});

describe('approvalDecisionGuard — decision-time file revalidation', () => {
	const version = (over = {}) => ({
		id: 'v1', deliverable_id: 'd1', project_id: 'p1', project_file_id: 'f1',
		version_number: 1, status: 'pending', sent_by: 'agency1',
		created_at: '2026-11-20T10:00:00.000Z', decided_by: null, decided_at: null,
		...over
	});
	const liveImage = (over = {}) => ({
		id: 'f1', project_id: 'p1', preview_kind: 'image', content_type: 'image/png',
		released_at: null, deleted_at: null,
		...over
	});

	it('allows the client to decide a pending version whose file is a live locked image', () => {
		assert.equal(approvalDecisionGuard({ role: 'client', version: version(), projectId: 'p1', file: liveImage() }), null);
		assert.equal(approvalDecisionGuard({ role: 'client', version: version(), projectId: 'p1', file: liveImage({ preview_kind: null }) }), null);
	});

	it('refuses when the file was released after the send', () => {
		assert.match(approvalDecisionGuard({ role: 'client', version: version(), projectId: 'p1', file: liveImage({ released_at: '2026-11-20T11:00:00.000Z' }) }) ?? '', /already been released/);
	});

	it('refuses when the file was trashed or is gone entirely', () => {
		assert.match(approvalDecisionGuard({ role: 'client', version: version(), projectId: 'p1', file: liveImage({ deleted_at: '2026-11-20T11:00:00.000Z' }) }) ?? '', /no longer exists/);
		assert.match(approvalDecisionGuard({ role: 'client', version: version(), projectId: 'p1', file: null }) ?? '', /no longer exists/);
	});

	it('refuses a decision on a non-image record', () => {
		assert.match(approvalDecisionGuard({ role: 'client', version: version(), projectId: 'p1', file: liveImage({ preview_kind: 'document', content_type: 'application/pdf' }) }) ?? '', /Only image files/);
	});

	it('version-level refusals still fire with a valid file present', () => {
		assert.match(approvalDecisionGuard({ role: 'client', version: version({ project_id: 'p2' }), projectId: 'p1', file: liveImage() }) ?? '', /different project/);
		const decided = version({ status: 'approved', decided_by: 'client1', decided_at: '2026-11-20T11:00:00.000Z' });
		assert.match(approvalDecisionGuard({ role: 'client', version: decided, projectId: 'p1', file: liveImage() }) ?? '', /already been decided/);
		assert.match(approvalDecisionGuard({ role: 'agency', version: version(), projectId: 'p1', file: liveImage() }) ?? '', /Only the project client/);
	});

	it('omitting the file keeps the legacy version-only behaviour', () => {
		assert.equal(approvalDecisionGuard({ role: 'client', version: version(), projectId: 'p1' }), null);
	});
});

describe('concurrency (a) — two concurrent FIRST sends cannot split the lineage', () => {
	// Fake deliverables store enforcing migration 066's partial unique
	// index: uniqueness applies only to non-NULL project_file_id rows.
	function fakeDeliverables() {
		const rows = [];
		return {
			rows,
			select(projectId, fileId) {
				return rows.find((r) => r.project_id === projectId && r.project_file_id === fileId) ?? null;
			},
			insert(row) {
				if (row.project_file_id !== null && rows.some((r) => r.project_id === row.project_id && r.project_file_id === row.project_file_id)) {
					const e = new Error('duplicate key value violates unique constraint');
					// @ts-expect-error - simulating the PostgREST error shape
					e.code = '23505';
					throw e;
				}
				const created = { id: `d${rows.length + 1}`, ...row };
				rows.push(created);
				return created;
			}
		};
	}

	it('both sends look, one creates, the other adopts the winner on 23505', () => {
		const store = fakeDeliverables();
		// The race window: both sends read before either creates.
		assert.equal(store.select('p1', 'f1'), null);
		assert.equal(store.select('p1', 'f1'), null);
		// Sender A creates the lineage.
		const aDel = store.insert({ project_id: 'p1', title: 'logo.png', project_file_id: 'f1' });
		// Sender B's create hits the unique index; B re-reads and adopts.
		let bDel = null;
		try {
			store.insert({ project_id: 'p1', title: 'logo.png', project_file_id: 'f1' });
			assert.fail('the second first-send insert must collide');
		} catch (e) {
			assert.equal(e.code, '23505');
			bDel = store.select('p1', 'f1');
		}
		assert.equal(bDel?.id, aDel.id);
		assert.equal(store.rows.length, 1);
	});

	it('legacy NULL-anchor rows never collide under the partial index', () => {
		const store = fakeDeliverables();
		store.insert({ project_id: 'p1', title: 'legacy one', project_file_id: null });
		store.insert({ project_id: 'p1', title: 'legacy two', project_file_id: null });
		assert.equal(store.rows.length, 2);
	});

	it('the send action implements the adopt-on-23505 shape', () => {
		assert.ok(sendSlice.includes("createError?.code === '23505'"), 'deliverable create handles the unique violation');
		const adoptAt = sendSlice.indexOf("createError?.code === '23505'");
		const reselectAt = sendSlice.indexOf(".eq('project_file_id', file.id)", adoptAt);
		assert.ok(reselectAt > adoptAt, 'the loser re-selects the winning deliverable');
	});
});

describe('concurrency (b) — two concurrent sends in an EXISTING lineage cannot duplicate a version number', () => {
	// Fake versions store enforcing UNIQUE(deliverable_id, version_number).
	function fakeVersions(seed = [{ deliverable_id: 'd1', version_number: 1 }]) {
		const rows = [...seed];
		return {
			rows,
			numbers(deliverableId) {
				return rows.filter((r) => r.deliverable_id === deliverableId);
			},
			insert(row) {
				if (rows.some((r) => r.deliverable_id === row.deliverable_id && r.version_number === row.version_number)) {
					const e = new Error('duplicate key value violates unique constraint');
					// @ts-expect-error - simulating the PostgREST error shape
					e.code = '23505';
					throw e;
				}
				rows.push(row);
				return row;
			}
		};
	}

	it('racing senders interleave to distinct numbers — no duplicate, no lost send', () => {
		const store = fakeVersions();
		// Both senders read the same lineage state and compute the same next number.
		const aNext = nextVersionNumber(store.numbers('d1'));
		const bNext = nextVersionNumber(store.numbers('d1'));
		assert.equal(aNext, 2);
		assert.equal(bNext, 2);
		// A wins the number.
		store.insert({ deliverable_id: 'd1', version_number: aNext });
		// B collides, recomputes from a FRESH read, and lands the next number.
		assert.throws(() => store.insert({ deliverable_id: 'd1', version_number: bNext }), (e) => e.code === '23505');
		const bRetry = nextVersionNumber(store.numbers('d1'));
		assert.equal(bRetry, 3);
		store.insert({ deliverable_id: 'd1', version_number: bRetry });
		const numbers = store.numbers('d1').map((r) => r.version_number).sort((x, y) => x - y);
		assert.deepEqual(numbers, [1, 2, 3]);
	});

	it('the bounded retry converges when a racer grabs the computed number mid-attempt', () => {
		const store = fakeVersions();
		let grabbed = false;
		const racingStore = {
			numbers: (id) => store.numbers(id),
			insert(row) {
				if (!grabbed) {
					grabbed = true;
					// The racer's row lands first; our insert then collides.
					store.insert({ deliverable_id: row.deliverable_id, version_number: row.version_number });
					const e = new Error('duplicate key value violates unique constraint');
					// @ts-expect-error - simulating the PostgREST error shape
					e.code = '23505';
					throw e;
				}
				return store.insert(row);
			}
		};
		// The action's retry shape, mirrored: fresh read, recompute,
		// retry on 23505 only, bounded at 3 attempts.
		let version = null;
		for (let attempt = 0; attempt < 3 && !version; attempt++) {
			const n = nextVersionNumber(racingStore.numbers('d1'));
			try {
				version = racingStore.insert({ deliverable_id: 'd1', version_number: n });
			} catch (e) {
				if (e.code !== '23505') throw e;
			}
		}
		assert.equal(version?.version_number, 3);
		assert.deepEqual(store.numbers('d1').map((r) => r.version_number).sort((x, y) => x - y), [1, 2, 3]);
	});

	it('persistent collisions fail closed after the bound — no row, no success', () => {
		const store = fakeVersions();
		const hostileStore = {
			numbers: (id) => store.numbers(id),
			insert() {
				const e = new Error('duplicate key value violates unique constraint');
				// @ts-expect-error - simulating the PostgREST error shape
				e.code = '23505';
				throw e;
			}
		};
		let version = null;
		let attempts = 0;
		for (let attempt = 0; attempt < 3 && !version; attempt++) {
			attempts++;
			const n = nextVersionNumber(hostileStore.numbers('d1'));
			try {
				version = hostileStore.insert({ deliverable_id: 'd1', version_number: n });
			} catch (e) {
				if (e.code !== '23505') throw e;
			}
		}
		assert.equal(attempts, 3);
		assert.equal(version, null);
		assert.equal(store.numbers('d1').length, 1);
	});

	it('the send action implements the bounded 23505 retry shape', () => {
		assert.match(sendSlice, /for \(let attempt = 0; attempt < 3 && !version; attempt\+\+\)/);
		assert.ok(sendSlice.includes("insertError?.code !== '23505'"), 'only a version collision is retried');
		assert.ok((sendSlice.match(/23505/g) ?? []).length >= 2, 'both 23505 paths (lineage adopt + version retry) are present');
	});
});

describe('source-shape pins — server actions', () => {
	it('send: the file read carries the eligibility fields the guard consumes', () => {
		assert.ok(sendSlice.includes(".select('id, project_id, file_name, is_vault, deleted_at, released_at, preview_kind, content_type')"));
		assert.ok(sendSlice.includes('approvalSendGuard({ role: access.role, file, projectId: project.id })'));
	});

	it('send: sent_by comes from the server-side session identity, never form input', () => {
		assert.ok(sendSlice.includes('sent_by: locals.user.id'));
		assert.doesNotMatch(sendSlice, /formData\.get\('sent_by'\)/);
	});

	it('decide: the version file is re-read, scoped to the project, and handed to the guard', () => {
		assert.ok(decideSlice.includes(".from('project_files')"));
		assert.ok(decideSlice.includes(".eq('id', version.project_file_id)"));
		assert.ok(decideSlice.includes('approvalDecisionGuard({ role: access.role, version, projectId: project.id, file: versionFile })'));
	});

	it('decide: decided_by comes from the server-side session identity, never form input', () => {
		assert.ok(decideSlice.includes('applyApprovalDecision(version, decision, locals.user.id'));
		assert.doesNotMatch(decideSlice, /formData\.get\('decided_by'\)/);
		// The write itself still carries the pending predicate.
		assert.ok(decideSlice.includes(".eq('status', 'pending')"));
	});
});

describe('source-shape pins — preview route release race', () => {
	it('the handler receives the request url', () => {
		assert.match(previewSrc, /export const GET = async \(\{ params, locals, url \}\)/);
	});

	it('approval intent on a released file throws 409 BEFORE the byte-route redirect', () => {
		assert.ok(previewSrc.includes("url.searchParams.get('intent') === 'approval'"));
		assert.ok(previewSrc.includes("throw error(409, 'This file has been released.')"));
		const intentAt = previewSrc.indexOf("url.searchParams.get('intent') === 'approval'");
		const redirectAt = previewSrc.indexOf('throw redirect(302, `/vault/${params.projectId}/f/${params.fileId}`)');
		assert.ok(redirectAt > intentAt, 'the 409 check precedes the redirect it replaces');
	});

	it('the intent branch sits on the client leg only (owner-side returns earlier)', () => {
		const ownerAt = previewSrc.indexOf('if (isOwnerSide)');
		const intentAt = previewSrc.indexOf("url.searchParams.get('intent') === 'approval'");
		assert.ok(ownerAt !== -1 && intentAt > ownerAt, 'owner-side handling is untouched and earlier');
	});

	it('non-intent behaviour is unchanged: the release redirect remains', () => {
		assert.ok(previewSrc.includes('throw redirect(302, `/vault/${params.projectId}/f/${params.fileId}`)'));
	});
});

describe('source-shape pins — svelte approval surface', () => {
	it('the review image actually carries ?intent=approval', () => {
		assert.match(pageSrc, /src="\/vault\/\{data\.project\.id\}\/preview\/\{p\.projectFileId\}\?intent=approval"/);
		assert.doesNotMatch(pageSrc, /preview\/\{p\.projectFileId\}"/, 'no un-flagged approval preview src remains');
	});

	it('decision forms render only for previewable, still-locked pendings', () => {
		const gates = pageSrc.match(/p\.previewable && !p\.fileReleasedAt/g) ?? [];
		assert.ok(gates.length >= 2, 'preview and decision forms share the previewable+locked gate');
	});

	it('the send button renders only for locked image files', () => {
		assert.ok(pageSrc.includes('{#if !f.released_at && isApprovalPreviewable(f)}'));
	});
});

describe('source-shape pins — migration 066 enforcement', () => {
	it('one lineage per (project, file): the partial UNIQUE index replaced the plain index', () => {
		assert.match(migrationSrc, /create unique index if not exists deliverables_project_file_unique\s+on public\.deliverables \(project_id, project_file_id\)\s+where project_file_id is not null/);
		assert.doesNotMatch(migrationSrc, /create index if not exists deliverables_project_file_idx/);
	});

	it('both decision-enforcement triggers are installed on the table', () => {
		assert.match(migrationSrc, /create trigger deliverable_versions_insert_rules\s+before insert on public\.deliverable_versions/);
		assert.match(migrationSrc, /create trigger deliverable_versions_update_rules\s+before update on public\.deliverable_versions/);
	});

	it('inserts are born pending with no decision metadata (no pre-decided rows)', () => {
		assert.match(migrationSrc, /NEW\.status <> 'pending' or NEW\.decided_by is not null or NEW\.decided_at is not null/);
	});

	it('a recorded decision cannot be changed, and lineage fields are immutable', () => {
		assert.match(migrationSrc, /if OLD\.status <> 'pending' then/);
		assert.match(migrationSrc, /NEW\.version_number is distinct from OLD\.version_number/);
		assert.match(migrationSrc, /NEW\.sent_by is distinct from OLD\.sent_by/);
		assert.match(migrationSrc, /NEW\.created_at is distinct from OLD\.created_at/);
	});

	it('user-scoped callers are bound to their own identity; the binding is conditional on auth.uid()', () => {
		const bindings = migrationSrc.match(/auth\.uid\(\) is not null/g) ?? [];
		assert.ok(bindings.length >= 2, 'sent_by and decided_by bindings both exist');
		assert.match(migrationSrc, /NEW\.sent_by is distinct from auth\.uid\(\)/);
		assert.match(migrationSrc, /NEW\.decided_by is distinct from auth\.uid\(\)/);
	});

	it('cross-reference consistency is enforced (deliverable, file, lineage anchor)', () => {
		assert.ok(migrationSrc.includes('deliverable does not belong to the version project'));
		assert.ok(migrationSrc.includes('deliverable lineage file does not match the version file'));
		assert.ok(migrationSrc.includes('project file does not belong to the version project'));
	});

	it('the decision-shape CHECK and the grant contract survive unchanged', () => {
		assert.match(migrationSrc, /constraint deliverable_versions_decision_shape check/);
		assert.match(migrationSrc, /grant update \(status, decided_by, decided_at\) on public\.deliverable_versions to authenticated/);
	});

	it('provenance wording stays narrow: authored only, production not inspected', () => {
		assert.ok(migrationSrc.includes('The production database itself was NOT inspected'));
	});
});
