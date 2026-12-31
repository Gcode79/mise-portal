// PR-C — P2 legacy retirement + AC-5. The retiring surfaces'
// functions are homed on /project/[id] BEFORE the routes become
// redirects; these pins hold the zero-loss mapping: every homed
// action exists with its legacy guards/delegates, every UI entry
// point exists, the meter is homed, and the three redirects point
// where the inventory says.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const projServer = readFileSync(new URL('../src/routes/project/[id]/+page.server.js', import.meta.url), 'utf8');
const projPage = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
const legacyServer = readFileSync(new URL('../src/routes/dashboard/[id]/+page.server.js', import.meta.url), 'utf8');
const legacySettings = readFileSync(new URL('../src/routes/dashboard/[id]/settings/+page.server.js', import.meta.url), 'utf8');
const vaultServer = readFileSync(new URL('../src/routes/vault/[projectId]/+page.server.js', import.meta.url), 'utf8');
const dashPage = readFileSync(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');

function actionBody(src, name) {
	const start = src.indexOf(`\n\t${name}: async`);
	assert.ok(start > -1, `action ${name} missing`);
	return src.slice(start, start + 4000);
}

describe('PR-C — the four legacy groups, homed with their guards', () => {
	it('(a) milestones: add/update/assign exist, owner + subscription gates, RPC + paid guards intact', () => {
		for (const name of ['addMilestone', 'updateMilestone', 'assignFileMilestone']) {
			const body = actionBody(projServer, name);
			assert.match(body, /p1CanManage\(supabase, locals\.user, project\)/, `${name} verdict gate`);
			assert.match(body, /p2SubscriptionGate\(supabase, locals\)/, `${name} subscription gate`);
		}
		assert.match(projServer, /admin\.rpc\('create_project_milestone'/);
		assert.match(projServer, /MILESTONE_CAP_EXCEEDED/);
		assert.match(projServer, /A paid milestone’s amount cannot be changed\./);
		assert.match(projServer, /Void the milestone’s invoice before changing its amount\./);
		assert.match(projServer, /Released files cannot be reassigned to a milestone\./);
		assert.match(projServer, /Cannot assign files to an already-paid milestone\./);
	});
	it('(b)+(d) invoice resend/void delegate to the shared lib, owner-gated', () => {
		assert.match(projServer, /resendInvoice as resendInvoiceLib, voidInvoice as voidInvoiceLib/);
		assert.match(actionBody(projServer, 'resendInvoice'), /resendInvoiceLib\(\{ admin: getAdminClient\(\), invoiceId, projectId: params\.id \}\)/);
		assert.match(actionBody(projServer, 'voidInvoice'), /voidInvoiceLib\(\{ admin: getAdminClient\(\), invoiceId, projectId: params\.id \}\)/);
	});
	it('(c) vault trash lifecycle: soft delete idempotent, restore guarded, permanent delete trash-first + bytes-first', () => {
		assert.match(actionBody(projServer, 'deleteFile'), /if \(file\.deleted_at\) return \{ success: true, trashed: true \}/);
		assert.match(actionBody(projServer, 'restoreFile'), /That file is not in trash\./);
		const purge = actionBody(projServer, 'permanentDeleteFile');
		assert.match(purge, /Move the file to trash first — permanent delete is only available from trash\./);
		assert.ok(purge.indexOf("storage\n\t\t\t.from('workspace_files')") > -1 || purge.includes(".storage"), 'storage removal present');
		assert.ok(purge.indexOf('.remove([file.file_path])') < purge.indexOf('.delete()'), 'bytes removed before the row');
	});
	it('the vault page functions came too: upload (cap pre-check + sniff + locked) and manual release (shared path)', () => {
		const up = actionBody(projServer, 'uploadFile');
		assert.match(up, /canManageVault\(access\)/);
		assert.match(up, /studioUsage\(admin, project\.agency_id\)/);
		assert.match(up, /sniffContent\(head\)/);
		assert.match(up, /is_vault: true,\s*released_at: null/);
		assert.match(up, /STORAGE_CAP_EXCEEDED/);
		assert.match(projServer, /releaseVaultFile\(\{\s*project,\s*fileId,\s*releasedBy: locals\.user\.id\s*\}\)/);
	});
	it('load side: trash list, live-invoice milestones, and the meter inputs are loaded', () => {
		assert.match(projServer, /trashedFiles: canManageProject \? trashedRows : \[\]/);
		assert.match(projServer, /usage: canIssue \? usageObj : null/);
		assert.match(projServer, /liveInvoiceMilestoneIds/);
		assert.match(projServer, /studioUsage\(admin, project\.agency_id\)/);
		assert.match(projServer, /vaultCapForPlan\(plan\)/);
	});
});

describe('PR-C — UI entry points on /project/[id]', () => {
	it('every homed action has its form in the page', () => {
		for (const a of ['addMilestone', 'updateMilestone', 'assignFileMilestone', 'deleteFile', 'restoreFile', 'permanentDeleteFile', 'resendInvoice', 'voidInvoice', 'releaseFile'])
			assert.ok(projPage.includes(`action="?/${a}"`), `?/${a} form missing`);
		assert.ok(projPage.includes('?/uploadFile'), 'XHR upload targets ?/uploadFile');
		assert.match(projPage, /xhr\.open\('POST', `\?\/uploadFile`\)/);
	});
	it('the Files panel carries the meter (AC-5) with the vault page text format', () => {
		assert.match(projPage, /\{data\.usage\.usedLabel\} of \{data\.usage\.capLabel\} used across all projects/);
		assert.match(projPage, /Trash \(\{?\(?data\.trashedFiles/);
		assert.match(projPage, /Files in trash still count toward your storage until permanently deleted\./);
	});
	it('the Drive picker came with the vault page (list + import endpoints unchanged)', () => {
		assert.match(projPage, /fetch\('\/api\/drive\/list'/);
		assert.match(projPage, /fetch\('\/api\/drive\/import'/);
	});
	it('milestone editor presents the live-invoice state', () => {
		assert.match(projPage, /liveInvoiceMilestoneIds \?\? \[\]\)\.includes\(m\.id\)/);
	});
});

describe('PR-C — the redirects (routes retire, data paths stay)', () => {
	it('/dashboard/[id] redirects to /project/[id]; its actions remain in place', () => {
		assert.match(legacyServer, /if \(id\) throw redirect\(303, `\/project\/\$\{id\}`\);/);
		assert.match(legacyServer, /addMilestone: async/);
		assert.match(legacyServer, /permanentDeleteFile: async/);
	});
	it('/dashboard/[id]/settings redirects to the project page; its actions remain', () => {
		assert.match(legacySettings, /throw redirect\(303, `\/project\/\$\{params\.id\}`\);/);
		assert.match(legacySettings, /updateProject: async/);
	});
	it('/vault/[projectId] redirects to the Files panel; byte routes are separate routes, untouched', () => {
		assert.match(vaultServer, /throw redirect\(303, `\/project\/\$\{params\.projectId\}#vault`\);/);
		// AC-5 completed (findings #3): the retired page's upload/release
		// actions and unreachable load body are DELETED — form actions are a
		// separate entry path from load, so the redirect never gated them.
		// The live copies are ?/uploadFile and ?/releaseFile on /project/[id]
		// (pinned above); byte/preview routes are separate files, untouched.
		assert.ok(!/export const actions/.test(vaultServer), 'vault page exports no form actions');
		assert.ok(!/upload: async|release: async/.test(vaultServer), 'no upload/release action remains');
	});
	it('the dashboard Action-required list finally has its styles (no UA bullets)', () => {
		assert.match(dashPage, /\.action-list \{ list-style: none;/);
		assert.match(dashPage, /\.action-item \{/);
		assert.match(dashPage, /\.action-item\.priority-high \{/);
	});
});
