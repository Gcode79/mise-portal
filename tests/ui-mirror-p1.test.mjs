// tests/ui-mirror-p1.test.mjs
// P1 (Joshua's ruling via the Tech Lead, 2026-10-13): project entry
// alignment. Under ui_mirror the dashboard no longer routes project
// entry through the legacy project view (dashboard/[id]) inside the
// slide-over: the featured project itself is the entry (a direct link
// to /project/[id]), the redundant "Open Project →" link is gone, and
// the onboarding steps navigate directly too. Every action the legacy
// view's slide-over surface carried is homed on the project page
// (owner-gated, same semantics): Open client portal (the page itself),
// Open vault (the vault tab), Edit Project, Archive Project,
// Suspend/Resume client, Client invites + New invite link, and native
// new-tab via the real anchor. Flag-off keeps the legacy behavior
// byte-for-byte.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const dash = await readFile(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');
const page = await readFile(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
const server = await readFile(new URL('../src/routes/project/[id]/+page.server.js', import.meta.url), 'utf8');

describe('P1 — dashboard entry under the mirror', () => {
	it('the featured project block is itself the link to /project/[id]', () => {
		assert.match(dash, /\{#if studioShell\}\s*<a class="workspace-info p1-open" href=\{`\/project\/\$\{activeProject\.id\}`\}/);
	});
	it('the Open Project quick-nav lives in the client-seat branch only', () => {
		const featured = dash.slice(dash.indexOf('workspace-featured'), dash.indexOf('workspace-featured') + 4200);
		assert.match(featured, /\{:else\}[\s\S]*quick-nav[\s\S]*use:slideover[\s\S]*Open Project/);
		const mirrorPart = featured.slice(0, featured.indexOf('{:else}'));
		assert.doesNotMatch(mirrorPart, /quick-nav|slideover|Open Project/);
	});
	it('both dashboard slide-over usages live in client-seat branches (steps + featured)', () => {
		assert.equal((dash.match(/use:slideover/g) || []).length, 2);
	});
	it('onboarding steps navigate directly in the studio shell (vault / invites / invoices panels)', () => {
		assert.match(dash, /studioShell \? `\/project\/\$\{activeProject\.id\}#vault` : `\/dashboard\/\$\{activeProject\.id\}#files`/);
		assert.match(dash, /studioShell \? `\/project\/\$\{activeProject\.id\}#invites` : `\/dashboard\/\$\{activeProject\.id\}#invites`/);
		assert.match(dash, /studioShell \? `\/project\/\$\{activeProject\.id\}#invoices` : `\/dashboard\/\$\{activeProject\.id\}#roadmap`/);
		assert.match(dash, /\{#if studioShell\}\s*<a href=\{step\.href\} class="step-cta">/);
	});
});

describe('P1 — the legacy actions, homed on the project page (server)', () => {
	it('the management gate is the verdict gate (Pass 2 Item 2 remediation: no admin-always leg)', () => {
		assert.match(server, /async function p1CanManage\(supabase, user, project\) \{\s*const access = await canAccessProject\(supabase, user, project\);\s*return canWriteProject\(access\);\s*\}/);
		assert.doesNotMatch(server, /async function p1IsOwner/);
	});
	it('all five management actions exist and re-check the gate', () => {
		for (const name of ['suspendClient', 'resumeClient', 'updateProject']) {
			const at = server.indexOf(`${name}: async`);
			assert.ok(at > 0, `${name} action present`);
			assert.match(server.slice(at, at + 700), /p1CanManage\(supabase, locals\.user, project\)/, `${name} is verdict-gated`);
		}
	});
	it('B1 (2026-10-29): archive + delete re-check the DESTRUCTIVE gate (owner-only)', () => {
		for (const name of ['archiveProject', 'deleteProject', 'permanentDeleteFile']) {
			const at = server.indexOf(`${name}: async`);
			assert.ok(at > 0, `${name} action present`);
			assert.match(server.slice(at, at + 700), /p1DestructiveBlock\(supabase, locals\.user, project\)/, `${name} is destructive-gated`);
		}
		assert.match(server, /canRunDestructiveControls\(user\?\.id, project\)/);
		assert.match(server, /SUPPORT_VIEW_BLOCK_REASON/);
	});
	it('archive + suspend keep the legacy writes (and suspend leaves its activity record)', () => {
		assert.match(server, /update\(\{ is_archived: true \}\)/);
		assert.match(server, /update\(\{ client_suspended: true \}\)/);
		assert.match(server, /update\(\{ client_suspended: false \}\)/);
		assert.match(server, /action_type: 'client_suspended'/);
		assert.match(server, /action_type: 'client_reinstated'/);
		assert.match(server, /throw redirect\(303, '\/dashboard'\)/);
	});
	it('update keeps the legacy guards: lowercased client email, https booking link', () => {
		assert.match(server, /trim\(\)\.toLowerCase\(\) \|\| null/);
		assert.match(server, /Booking link must start with https:\/\//);
	});
	it('delete keeps the financial guard + atomic RPC of the settings route', () => {
		assert.match(server, /validateProjectDeletion\(\{/);
		assert.match(server, /\.eq\('status', 'paid'\)/);
		assert.match(server, /admin\.rpc\('delete_project', \{/);
	});
	it('the load serves the management surface owner-only (invites included)', () => {
		assert.match(server, /canManageProject = await p1CanManage\(supabase, locals\.user, project\);/);
		assert.match(server, /canManageProject,\s*projectInvites,/);
		assert.match(server, /projectInvites = await listInvites\(getAdminClient\(\), project\.id\);/);
	});
});

describe('P1 — the project page surface', () => {
	it('manage + invites cards render owner-only, in the mirror card chrome', () => {
		assert.match(page, /\{#if data\.canManageProject\}\s*<div class="mirror-card">\s*<div class="mirror-card-h"><h2>Project management<\/h2>/);
		assert.match(page, /<div class="mirror-card" id="invites">/);
	});
	it('every legacy form action is present with its confirm guard', () => {
		for (const a of ['?/archiveProject', '?/suspendClient', '?/resumeClient', '?/updateProject', '?/deleteProject']) {
			assert.ok(page.includes(`action="${a}"`), `${a} form present`);
		}
		assert.match(page, /Archive this project\? It will be hidden from the dashboard/);
		assert.match(page, /Suspend client access\? You keep full working access/);
	});
	it('the edit form carries the settings fields verbatim', () => {
		for (const f of ['project_name', 'client_email', 'brand_color', 'logo_url', 'booking_url', 'confirm_name']) {
			assert.ok(page.includes(`name="${f}"`), `field ${f} present`);
		}
	});
	it('invites use the existing API (create + revoke), never a new endpoint', () => {
		assert.match(page, /fetch\(`\/api\/projects\/\$\{data\.project\.id\}\/invites`, \{ method: 'POST' \}\)/);
		assert.match(page, /method: 'DELETE' \}\)/);
	});
});
