// Ticket A (2026-10-15): the signed-in app's sidebar brand slots carry the
// WORKSPACE's uploaded logo, not generic Mise marks. The studio logo lives
// on projects (settings' updateBranding fans one logo out to every
// project); the sidebar resolves it in both slots when set, and the
// current marks (diamond mark + "Mise Portal"; initials avatar) remain the
// fallback when no logo exists.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const sidebar = await read('../src/lib/components/AppSidebar.svelte');
const dash = await read('../src/routes/dashboard/+page.svelte');
const dashServer = await read('../src/routes/dashboard/+page.server.js');
const project = await read('../src/routes/project/[id]/+page.svelte');
const settings = await read('../src/routes/settings/+page.svelte');

describe('Ticket A — sidebar brand slots resolve to the workspace logo', () => {
	it('the sidebar takes a logoUrl prop', () => {
		assert.match(sidebar, /logoUrl = null/);
	});
	it('header slot: logo image + studio name when set, diamond mark + Mise Portal as the fallback', () => {
		assert.match(sidebar, /\{#if logoUrl\}\s*<img class="sb-logo-img" src=\{logoUrl\}/);
		assert.match(sidebar, /<span class="sb-wordmark">\{studioName\}<\/span>/);
		assert.match(sidebar, /\{:else\}\s*<img class="sb-mark-img logo-mark-dark" src="\/images\/mise-diamond-mark\.svg"/);
		assert.match(sidebar, /<img class="sb-mark-img logo-mark-light" src="\/images\/mise-diamond-mark-mono\.svg"/);
		assert.match(sidebar, /<span class="sb-wordmark">Mise Portal<\/span>/);
	});
	it('usercard slot: logo image when set, initials avatar as the fallback', () => {
		assert.match(sidebar, /\{#if logoUrl\}\s*<img class="sb-avatar-img" src=\{logoUrl\}/);
		assert.match(sidebar, /\{:else\}\s*<span class="sb-avatar" aria-hidden="true">\{initials\}<\/span>/);
	});
	it('the logo treatments contain (never crop) the mark', () => {
		assert.match(sidebar, /\.sb-logo-img \{[^}]*object-fit: contain/);
		assert.match(sidebar, /\.sb-avatar-img \{[^}]*object-fit: contain/);
	});
	it('every sidebar host passes the workspace logo it already carries', () => {
		assert.match(dash, /logoUrl=\{data\.studioLogoUrl\}/);
		assert.match(project, /logoUrl=\{brand\.logoUrl\}/);
		assert.match(settings, /logoUrl=\{data\.branding\?\.logoUrl \|\| null\}/);
	});
	it('the dashboard load supplies it: logo_url selected, first carrier wins', () => {
		assert.equal((dashServer.match(/client_id, logo_url/g) || []).length, 2);
		assert.match(dashServer, /const studioLogoUrl = \(projects \|\| \[\]\)\.find\(\(p\) => p\.logo_url\)\?\.logo_url \?\? null;/);
		assert.match(dashServer, /studioLogoUrl,/);
	});
});
