// tests/ui-locked-in.test.mjs
// The UI lock-in contract (Joshua, 2026-10-27: "the UI Mirror switch
// should not be an option — UI is locked in"). The workspace UI is the
// only UI: the retired flag leaves no trace in src, the converted
// surfaces render the new UI unconditionally, and the settings surfaces
// keep their locked-in shape (studio settings mounts the sidebar;
// client settings takes the treatment but never the studio chrome).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const read = (rel) => readFileSync(join(SRC, rel), 'utf8');

/** @param {string} dir @returns {string[]} */
function walk(dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const p = join(dir, e.name);
		return e.isDirectory() ? walk(p) : [p];
	});
}

describe('the retired flag leaves no trace in src', () => {
	it('no ui_mirror / uiMirror / UI_MIRROR reference remains anywhere under src/', () => {
		const offenders = walk(SRC).filter((f) => /ui_mirror|uiMirror|UI_MIRROR/.test(readFileSync(f, 'utf8')));
		assert.deepEqual(offenders, []);
	});
	it('features.js declares exactly the live flags', () => {
		const features = read('lib/features.js');
		const keys = [...features.matchAll(/export const FLAG_[A-Z_]+ = '([a-z_]+)'/g)].map((m) => m[1]).sort();
		assert.deepEqual(keys, ['drive_import', 'gmail_send', 'mise_partners', 'no_card_trial', 'quickbooks_sync', 'whitelabel_launch', 'zapier_api']);
	});
	it('the admin flags list carries exactly the six live switches', () => {
		const admin = read('routes/admin/flags/+page.server.js');
		const block = admin.slice(admin.indexOf('const FLAGS = ['));
		const keys = [...block.matchAll(/key: FLAG_([A-Z_]+)/g)].map((m) => m[1]).sort();
		assert.deepEqual(keys, ['DRIVE_IMPORT', 'GMAIL_SEND', 'MISE_PARTNERS', 'QUICKBOOKS_SYNC', 'WHITELABEL_LAUNCH', 'ZAPIER_API']);
	});
});

describe('the converted surfaces render the new UI unconditionally', () => {
	it('studio settings mounts the AppSidebar with no gate, treatment class static', () => {
		const page = read('routes/settings/+page.svelte');
		assert.match(page, /<AppSidebar active="settings"/);
		assert.doesNotMatch(page, /\{#if[^}]*\}\s*<AppSidebar/);
		assert.match(page, /class="settings-page mirror-on"/);
		// The sidebar search delegates to the dashboard's deep-linkable ?q=.
		assert.match(page, /onSearch=\{\(\/\*\* @type \{string\} \*\/ term\) => goto\('\/dashboard\?q='/);
		assert.match(page, /\.settings-page\.mirror-on \.settings-inner \{ max-width: none; \}/);
	});
	it('client settings takes the treatment but NEVER the studio sidebar', () => {
		const page = read('routes/settings/client/+page.svelte');
		assert.match(page, /class="settings-page mirror-on"/);
		assert.doesNotMatch(page, /AppSidebar/);
		assert.match(page, /\.settings-page\.mirror-on \.settings-inner \{ max-width: none; \}/);
	});
	it('dashboard shell split is by role only (studio shell vs client seat)', () => {
		const page = read('routes/dashboard/+page.svelte');
		assert.match(page, /let studioShell = \$derived\(role !== 'client'\)/);
		assert.match(page, /\{#if studioShell\}\s*<AppSidebar/);
	});
	it('project page opens on Overview with the panel tab row', () => {
		const page = read('routes/project/[id]/+page.svelte');
		assert.match(page, /let activeTab = \$state\('overview'\)/);
		assert.match(page, /\{#each mirrorTabs as \[key, label\]\}/);
	});
	it('invite landing carries the treatment class statically', () => {
		const page = read('routes/invite/[token]/+page.svelte');
		assert.match(page, /class="invite-page mirror-on"/);
	});
});
