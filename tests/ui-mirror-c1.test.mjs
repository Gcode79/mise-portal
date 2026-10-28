// tests/ui-mirror-c1.test.mjs
// C1 (locked order, 2026-10-13): the client portal batch — the two
// client-facing surfaces outside the project workspace join the mirror.
// /invite/[token]: the client's first screen — Inter heading (the
// Georgia serif is the seam), the project's brand color carrying the
// eyebrow + primary action as the portal behind it does, readable
// brand ink via the shared contrast helper.
// /project/[id]/certificate: the signing certificate presents as the
// product's paper card under the mirror, gains a way back to the
// project, and its status pills join the shared StatusPill language —
// while print output stays exactly the legacy document.
// The treatment is unconditional since the flag retired (2026-10-27).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const inviteServer = await readFile(new URL('../src/routes/invite/[token]/+page.server.js', import.meta.url), 'utf8');
const invitePage = await readFile(new URL('../src/routes/invite/[token]/+page.svelte', import.meta.url), 'utf8');
const certServer = await readFile(new URL('../src/routes/project/[id]/certificate/[contractId]/+page.server.js', import.meta.url), 'utf8');
const certPage = await readFile(new URL('../src/routes/project/[id]/certificate/[contractId]/+page.svelte', import.meta.url), 'utf8');

describe('C1 — invite landing', () => {
	it('server returns the project brand color (and no flag — the UI is locked in)', () => {
		assert.doesNotMatch(inviteServer, /uiMirror|FLAG_UI_MIRROR/);
		assert.match(inviteServer, /brandColor: project\.brand_color \|\| null/);
		assert.match(inviteServer, /\.select\('id, project_name, agency_id, brand_color'\)/);
	});
	it('the pre-auth payload still reveals nothing beyond name + brand (privacy contract intact)', () => {
		const ret = inviteServer.slice(inviteServer.indexOf('return {\n\t\tvalid: true'));
		assert.doesNotMatch(ret, /amount|file|member|invoice|email/i);
	});
	it('treatment rules: Montserrat heading + brand eyebrow/button; the base is Montserrat too (audit #2 VH-5 retired the old serif — the invalid-link state renders the base rule)', () => {
		assert.match(invitePage, /h1 \{\s*font-family: 'Montserrat', sans-serif;\s*font-size: var\(--text-2xl\);/);
		assert.doesNotMatch(invitePage, /font-family: Georgia, 'Times New Roman', serif;/);
		assert.match(invitePage, /\.invite-page\.mirror-on h1 \{\s*font-family: 'Montserrat', -apple-system, sans-serif;/);
		assert.match(invitePage, /\.invite-page\.mirror-on \.eyebrow \{\s*color: var\(--brand, var\(--accent\)\);/);
		assert.match(invitePage, /\.invite-page\.mirror-on \.btn \{\s*background: var\(--brand, var\(--accent\)\);/);
	});
	it('brand text stays readable via the shared contrast helper', () => {
		assert.match(invitePage, /import \{ inkForBrand \} from '\$lib\/contrast\.js'/);
		assert.match(invitePage, /--brand-ink: \$\{brandInk\}/);
	});
});

describe('C1 — certificate of completion', () => {
	it('server returns no flag (the UI is locked in)', () => {
		assert.doesNotMatch(certServer, /uiMirror|FLAG_UI_MIRROR/);
	});
	it('presents as the product paper card (mirror-on is a static class)', () => {
		assert.match(certPage, /class="cert mirror-on"/);
		assert.match(certPage, /\.cert\.mirror-on \{\s*background: var\(--surface\);/);
	});
	it('gains a screen-only way back to the project', () => {
		assert.match(certPage, /<nav class="cert-nav no-print">[\s\S]*?Back to project/);
	});
	it('status pills speak the shared StatusPill language on screen; the legacy pill markup remains for print only', () => {
		assert.match(certPage, /import StatusPill from '\$lib\/components\/StatusPill\.svelte'/);
		assert.match(certPage, /<span class="pill-screen"><StatusPill variant="paid" label="Signed" \/><\/span>/);
		assert.match(certPage, /<StatusPill variant="overdue" label="Verification failed" \/>/);
		// Print twins: legacy pill markup rides along (hidden on screen)
		assert.match(certPage, /<span class="pill-print pill pill-success">Signed<\/span>/);
		assert.match(certPage, /\.cert \.pill-print \{ display: none; \}/);
	});
	it('print restores the legacy paper — resets target .cert.mirror-on itself, padding included, and the print block wins the cascade', () => {
		// The first submission failed exactly here: a plain .cert print
		// reset (0,1,0) loses to the .cert.mirror-on card rule (0,2,0),
		// and a print block placed BEFORE the card rule loses on order.
		// These assertions are built to fail on that stylesheet.
		const printIdx = certPage.indexOf('@media print');
		const cardIdx = certPage.indexOf('.cert.mirror-on {');
		assert.ok(printIdx > cardIdx, 'the @media print block must come after the .cert.mirror-on screen rule');
		const printBlock = certPage.slice(printIdx);
		assert.match(printBlock, /\.cert\.mirror-on \{ padding: 0; background: transparent; border: none; box-shadow: none; border-radius: 0; \}/);
		assert.match(printBlock, /\.cert \.pill-screen \{ display: none; \}/);
		assert.match(printBlock, /\.cert \.pill-print \{ display: inline; \}/);
	});
});
