// tests/ui-mirror-settings.test.mjs
// Source contract for the settings surfaces joining the UI mirror
// (2026-10-13 brief): /settings mounts the AppSidebar under the flag and
// takes the fluid/display treatment; /settings/client takes the fluid
// treatment only (clients never see studio chrome). Flag off must render
// legacy exactly — every change is gated on data.uiMirror.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const studioPage = readFileSync('src/routes/settings/+page.svelte', 'utf8');
const studioServer = readFileSync('src/routes/settings/+page.server.js', 'utf8');
const clientPage = readFileSync('src/routes/settings/client/+page.svelte', 'utf8');
const clientServer = readFileSync('src/routes/settings/client/+page.server.js', 'utf8');

describe('settings surfaces join the UI mirror', () => {
	it('studio settings server returns the flag', () => {
		assert.match(studioServer, /FLAG_UI_MIRROR/);
		assert.match(studioServer, /uiMirror = await isFeatureEnabled\(FLAG_UI_MIRROR\)/);
		assert.doesNotMatch(studioServer, /sidebarProjects/);
	});
	it('studio settings mounts AppSidebar only when the flag is on', () => {
		assert.match(studioPage, /let mirrorShell = \$derived\(data\.uiMirror === true\)/);
		assert.match(studioPage, /\{#if mirrorShell\}\s*<AppSidebar/);
		assert.match(studioPage, /class:mirror-on=\{mirrorShell\}/);
		// The sidebar search delegates to the dashboard's deep-linkable ?q=.
		assert.match(studioPage, /onSearch=\{\(\/\*\* @type \{string\} \*\/ term\) => goto\('\/dashboard\?q='/);
	});
	it('studio mirror treatment lifts the cap and takes the display face', () => {
		assert.match(studioPage, /\.settings-page\.mirror-on \.settings-inner \{ max-width: none; \}/);
		assert.match(studioPage, /\.settings-page\.mirror-on \.settings-header h1,\s*\.settings-page\.mirror-on \.plan-name,\s*\.settings-page\.mirror-on \.panel h2 \{ font-family: 'Montserrat', -apple-system, sans-serif; \}/);
	});
	it('client settings server returns the flag', () => {
		assert.match(clientServer, /uiMirror: await isFeatureEnabled\(FLAG_UI_MIRROR\)/);
	});
	it('client settings takes the treatment but NEVER the studio sidebar', () => {
		assert.match(clientPage, /class:mirror-on=\{data\.uiMirror === true\}/);
		assert.doesNotMatch(clientPage, /AppSidebar/);
		assert.match(clientPage, /\.settings-page\.mirror-on \.settings-inner \{ max-width: none; \}/);
		assert.match(clientPage, /\.settings-page\.mirror-on \.settings-header h1,\s*\.settings-page\.mirror-on \.panel h2 \{ font-family: 'Montserrat', -apple-system, sans-serif; \}/);
	});
});
