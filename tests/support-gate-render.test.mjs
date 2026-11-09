// Support-gate render regression — PR #200 Prerequisite 1, defect D-C.
//
// The project page component initialized its brand-color state with an
// unguarded dereference (data.project.brand_color). Every load result
// carrying project: null — the support-entry gate, the not-found shape,
// the wrong-email shape, and the suspended shape — therefore threw a
// TypeError during component initialization and returned the app's 500
// page instead of rendering. On staging this made the support gate
// itself unreachable (diagnosis PR200-ACCEPTANCE-DIAGNOSIS-20261109.md
// §5). The fix guards the initializer (data.project?.brand_color; the
// '#171717' fallback already in the expression covers the null case).
//
// This test compiles the real page component for server rendering with
// the repository's own Svelte compiler and renders it with each
// null-project payload shape the load in +page.server.js can return.
// The page's $lib helper imports and child components are stubbed
// (tests/helpers/render-stubs/): the defect lives in the page's own
// initialization, which runs before any child renders, so the stubs
// cannot mask it. If the page gains an import this test does not know
// about, the test fails loudly instead of silently skipping it.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';

const stub = (name) => pathToFileURL(new URL(`./helpers/render-stubs/${name}`, import.meta.url).pathname).href;

const IMPORT_STUBS = new Map([
	['$lib/contrast.js', stub('contrast.mjs')],
	['$lib/invites.js', stub('invites.mjs')],
	['$lib/standing.js', stub('standing.mjs')],
	['$app/navigation', stub('navigation.mjs')],
	['$lib/clientPortal.js', stub('clientPortal.mjs')],
	['$lib/components/AppSidebar.svelte', stub('component.mjs')],
	['$lib/components/StatusPill.svelte', stub('component.mjs')],
	['$lib/invoiceLabels.js', stub('invoiceLabels.mjs')],
	['$lib/projectGuards.js', stub('projectGuards.mjs')],
	['$lib/fileIntake.js', stub('fileIntake.mjs')],
	['$lib/components/ActivityRail.svelte', stub('component.mjs')],
	['$lib/brandDefaults.js', stub('brandDefaults.mjs')]
]);

const pageUrl = new URL('../src/routes/project/[id]/+page.svelte', import.meta.url);
const pageSource = readFileSync(pageUrl, 'utf8');

let Page;
let tmpPath;

before(async () => {
	const { js } = compile(pageSource, { generate: 'server', filename: '+page.svelte' });
	let code = js.code;
	for (const [specifier, url] of IMPORT_STUBS) {
		code = code.split(`'${specifier}'`).join(`'${url}'`).split(`"${specifier}"`).join(`"${url}"`);
	}
	assert.ok(
		!/(from\s+['"]\$lib\/|from\s+['"]\$app\/|from\s+['"][^'"]*\.svelte['"])/.test(code),
		'the compiled page still imports an unstubbed module — extend IMPORT_STUBS in this test'
	);
	tmpPath = new URL(`./.support-gate-render-${process.pid}.mjs`, import.meta.url).pathname;
	writeFileSync(tmpPath, code);
	Page = (await import(pathToFileURL(tmpPath).href)).default;
});

after(() => {
	if (tmpPath) rmSync(tmpPath, { force: true });
});

async function renderPayload(data) {
	const out = await render(Page, { props: { data, form: null } });
	return await out.body;
}

// The null-project payload shapes, copied from the load returns in
// src/routes/project/[id]/+page.server.js.
const base = { deliverable: null, vaultFiles: [], milestones: [] };

describe('project page · null-project payloads render (D-C regression)', () => {
	it('the p1BrandColor initializer reads brand_color through the null guard', () => {
		const line = pageSource.split('\n').find((l) => l.includes('p1BrandColor') && l.includes('$state'));
		assert.ok(line, 'p1BrandColor initializer not found');
		assert.match(line, /data\.project\?\.brand_color/, 'initializer must use data.project?.brand_color');
	});

	it('support-gate payload renders the gate and its entry form', async () => {
		const body = await renderPayload({
			...base,
			project: null,
			supportGate: { agencyId: '00000000-0000-0000-0000-000000000001', studioName: 'Fixture Studio', toggleOn: true }
		});
		assert.ok(body.includes('Support view'), 'gate heading renders');
		assert.ok(body.includes('enterSupportView'), 'support entry form renders');
	});

	it('support-gate payload with the toggle off renders the not-enabled wall', async () => {
		const body = await renderPayload({
			...base,
			project: null,
			supportGate: { agencyId: '00000000-0000-0000-0000-000000000001', studioName: 'Fixture Studio', toggleOn: false }
		});
		assert.ok(body.includes('has not enabled support access'), 'not-enabled wall renders');
	});

	it('not-found payload renders its error instead of throwing', async () => {
		const body = await renderPayload({ ...base, project: null, error: 'Project not found.' });
		assert.ok(body.includes('Project not found.'), 'not-found error renders');
	});

	it('wrong-email payload renders its error instead of throwing', async () => {
		const body = await renderPayload({
			...base,
			project: null,
			error: "You're signed in as someone@example.com, but this project was shared with a different email address. Ask your studio which email they have on file, or sign in with that address."
		});
		assert.ok(body.includes('different email address'), 'wrong-email error renders');
	});

	it('suspended payload renders the suspended wall instead of throwing', async () => {
		const body = await renderPayload({ ...base, project: null, suspended: true, projectName: 'Fixture Project' });
		assert.ok(body.includes('Access suspended'), 'suspended wall renders');
		assert.ok(body.includes('Fixture Project'), 'suspended wall names the project');
	});
});
