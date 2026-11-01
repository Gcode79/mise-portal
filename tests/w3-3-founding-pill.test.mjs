// Wave 3 Item 3 (Ruling 3, observatory-and-intake-rulings-20261029):
// the Founding marker carried in the app header/workspace — the
// AppSidebar — for founding studios, STUDIO SEAT ONLY. The Settings
// Membership badge already exists (Q1-4); this increment is the
// header/workspace placement. Client-seat invisibility is structural:
// the dashboard mounts the sidebar only when role !== 'client'
// (studioShell), the project page only when !isClientViewer, and
// /settings is a studio-only route — and the pill additionally needs
// a non-null label, which only a founding studio's own row produces.
//
// RATE FIGURE (read with PR #187 / Joshua's 2026-11-01 ruling): the
// pill reads the FOUNDING figure (founding_take_rate_bps ?? the
// founding default), exactly like the Settings badge — never the
// tier-first effective rate. A Founding White-Label studio's pill
// says 3% (its founding lock, unchanged) while its invoices charge
// the 2% tier rate; the pill is the founding-status marker, the
// Payouts panel is where the effective rate is stated.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { foundingPillLabel } from '../src/lib/billing.js';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const sidebar = await read('../src/lib/components/AppSidebar.svelte');
const dashPage = await read('../src/routes/dashboard/+page.svelte');
const dashServer = await read('../src/routes/dashboard/+page.server.js');
const projPage = await read('../src/routes/project/[id]/+page.svelte');
const projServer = await read('../src/routes/project/[id]/+page.server.js');
const setPage = await read('../src/routes/settings/+page.svelte');
const setServer = await read('../src/routes/settings/+page.server.js');

describe('foundingPillLabel — the founding figure, founding studios only', () => {
	it('a founding studio with the standard lock reads 3%', () => {
		assert.equal(foundingPillLabel({ is_founding: true, founding_take_rate_bps: 300 }),
			'Founding Studio · 3% locked for life');
	});
	it('a NULL pinned rate falls back to the founding default (300)', () => {
		assert.equal(foundingPillLabel({ is_founding: true, founding_take_rate_bps: null }),
			'Founding Studio · 3% locked for life');
	});
	it('a custom pinned founding rate is what the pill reads', () => {
		assert.equal(foundingPillLabel({ is_founding: true, founding_take_rate_bps: 250 }),
			'Founding Studio · 2.5% locked for life');
		assert.equal(foundingPillLabel({ is_founding: true, founding_take_rate_bps: 200 }),
			'Founding Studio · 2% locked for life');
	});
	it('a Founding White-Label studio keeps its 3% founding figure (Nov 1 ruling: the pill is the founding marker, not the tier rate)', () => {
		assert.equal(foundingPillLabel({ is_founding: true, founding_take_rate_bps: null, plan: 'whitelabel' }),
			'Founding Studio · 3% locked for life');
	});
	it('non-founding studios and missing rows get no pill', () => {
		assert.equal(foundingPillLabel({ is_founding: false, founding_take_rate_bps: 300 }), null);
		assert.equal(foundingPillLabel({}), null);
		assert.equal(foundingPillLabel(null), null);
		assert.equal(foundingPillLabel(undefined), null);
	});
});

describe('AppSidebar — the pill renders only when a label is passed', () => {
	/** Compile the real sidebar (server build) with $app/navigation stubbed. */
	async function loadSidebar() {
		const source = readFileSync(new URL('../src/lib/components/AppSidebar.svelte', import.meta.url), 'utf8');
		const { js } = compile(source, { generate: 'server', name: 'AppSidebarW33' });
		const dir = new URL('./.render-tmp-w33/', import.meta.url);
		mkdirSync(dir, { recursive: true });
		writeFileSync(new URL('./app-navigation-stub.mjs', dir),
			'export function goto() {}\n');
		writeFileSync(new URL('./AppSidebarW33.mjs', dir),
			js.code.replaceAll("'$app/navigation'", "'./app-navigation-stub.mjs'"));
		const mod = await import(new URL('./AppSidebarW33.mjs', dir).href + `?v=${Date.now()}`);
		return mod.default;
	}

	it('with a founding label: the pill is in the rendered header shell', async () => {
		const AppSidebar = await loadSidebar();
		const { body } = render(AppSidebar, {
			props: { studioName: 'Josh Ortiz', foundingLabel: 'Founding Studio · 3% locked for life' }
		});
		assert.match(body, /sb-founding/);
		assert.ok(body.includes('Founding Studio · 3% locked for life'));
	});
	it('without one (non-founding studio): no pill, no founding text anywhere in the shell', async () => {
		const AppSidebar = await loadSidebar();
		const { body } = render(AppSidebar, { props: { studioName: 'Plain Studio' } });
		assert.doesNotMatch(body, /sb-founding/);
		assert.ok(!body.includes('locked for life'));
	});
	it('render temp dir is removed', () => {
		rmSync(new URL('./.render-tmp-w33/', import.meta.url), { recursive: true, force: true });
	});
});

describe('wiring — every studio-seat sidebar mount passes the label; the seat gates hold', () => {
	it('the sidebar takes the prop and renders it conditionally in the header block', () => {
		assert.match(sidebar, /foundingLabel = null/);
		assert.match(sidebar, /\{#if foundingLabel\}/);
	});
	it('dashboard: the viewer-row selects carry the founding fields and the load returns the label', () => {
		assert.equal(dashServer.split('is_founding, founding_take_rate_bps').length - 1, 2,
			'both profile select variants (with/without the migration-013 column) carry the fields');
		assert.match(dashServer, /foundingPillLabel: foundingPillLabel\(userProfile\)/);
	});
	it('dashboard page: the sidebar mount passes the label — inside the studioShell (non-client) block', () => {
		assert.match(dashPage, /studioShell = \$derived\(role !== 'client'\)/);
		const block = dashPage.slice(dashPage.indexOf('{#if studioShell}'), dashPage.indexOf('<ActivityRail'));
		assert.ok(block.includes('foundingLabel={data.foundingPillLabel}'), 'pill prop rides the studio-shell mount only');
	});
	it('project: the agency branding read carries the founding fields and branding returns the label', () => {
		assert.match(projServer, /select\('studio_name, hide_mise_branding, plan, is_founding, founding_take_rate_bps'\)/);
		assert.match(projServer, /foundingLabel = foundingPillLabel\(agencyRow\)/);
		assert.match(projServer, /branding: \{[^}]*foundingLabel/);
	});
	it('project page: the sidebar mount is client-gated and passes the label', () => {
		const block = projPage.slice(projPage.indexOf('{#if !isClientViewer && data.project}'), projPage.indexOf('<ActivityRail'));
		assert.ok(block.includes('foundingLabel={brand.foundingLabel}'), 'pill prop rides the non-client mount only');
	});
	it('settings: the load returns the label from the same user row as the badge, and the page passes it', () => {
		assert.match(setServer, /foundingPillLabel: foundingPillLabel\(userRecord\)/);
		assert.ok(setPage.includes('foundingLabel={data.foundingPillLabel}'));
	});
});
