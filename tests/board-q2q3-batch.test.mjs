// Board cycle-3 batch (2026-10-17): Q2-1, Q2-2, Q2-3, Q2-4, Q2-5,
// Q3-1, Q3-4, ADD-1 — source pins. Q3-3's pins live in
// board-palette-pins.test.mjs (extended scrub set) and the tightened
// ratchet in board-queue1.test.mjs. Every pin here is a structural or
// numeric fact about the shipped source; rendered behavior is proven
// separately in the PR evidence. Windows-portable: node fs only, paths
// via fileURLToPath.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { invoiceStatusLabel, invoiceStatusVariant } from '../src/lib/invoiceLabels.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = path.join(ROOT, 'src');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const project = read('src/routes/project/[id]/+page.svelte');
const dash = read('src/routes/dashboard/+page.svelte');
const legacy = read('src/routes/dashboard/[id]/+page.svelte');
const landing = read('src/routes/+page.svelte');
const signup = read('src/routes/signup/+page.svelte');
const theme = read('src/lib/theme.css');

function walk(dir, out = []) {
	for (const name of readdirSync(dir)) {
		const p = path.join(dir, name);
		if (statSync(p).isDirectory()) walk(p, out);
		else out.push(p);
	}
	return out;
}

describe('board Q2-1 · invoice forms behind header actions', () => {
	it('both toggles exist with aria-expanded state (Contracts pattern)', () => {
		assert.match(project, /onclick=\{\(\) => \(showIssueForm = !showIssueForm\)\} aria-expanded=\{showIssueForm\}/);
		assert.match(project, /onclick=\{\(\) => \(showRetainerForm = !showRetainerForm\)\} aria-expanded=\{showRetainerForm\}/);
		assert.match(project, /\{showIssueForm \? 'Close' : 'Issue invoice'\}/);
		assert.match(project, /\{showRetainerForm \? 'Close' : 'Start retainer'\}/);
	});
	it('the forms render only inside their toggles; both POST actions survive', () => {
		assert.match(project, /\{#if showIssueForm\}\s*<form method="POST" action="\?\/issueInvoice"/);
		assert.match(project, /\{#if showRetainerForm\}\s*<form method="POST" action="\?\/createRetainer"/);
		assert.equal(project.split('action="?/issueInvoice"').length - 1, 2, 'create + needsConfirm continuation forms');
		assert.equal(project.split('action="?/createRetainer"').length - 1, 1);
	});
	it('post-submit feedback renders outside the toggle (visible after the POST reload)', () => {
		const formAt = project.indexOf('action="?/issueInvoice"');
		assert.ok(project.indexOf('{#if form?.issued}') > formAt, 'issued note after the form');
		assert.ok(project.indexOf('{#if form?.needsConfirm}') > formAt, 'confirm block after the form');
	});
});

describe('board Q2-2 · milestone rows are artifacts at rest', () => {
	it('the editor renders only for the row being edited (same updateMilestone form)', () => {
		assert.match(project, /\{#if editingMilestoneId === m\.id\}\s*<form method="POST" action="\?\/updateMilestone"/);
		assert.match(project, /aria-expanded=\{editingMilestoneId === m\.id\}/);
		assert.equal(project.split('action="?/updateMilestone"').length - 1, 1, 'exactly one milestone editor form');
	});
	it('the add form renders only behind the card header toggle', () => {
		assert.match(project, /\{#if showAddMilestone\}\s*<form method="POST" action="\?\/addMilestone"/);
		assert.match(project, /aria-expanded=\{showAddMilestone\}/);
		assert.match(project, /\{showAddMilestone \? 'Close' : 'Add milestone'\}/);
	});
	it('the row carries a status chip from the shared primitive', () => {
		assert.match(project, /<StatusPill variant=\{m\.status === 'completed' \? 'done' : m\.status === 'in_progress' \? 'pending' : 'neutral'\} label=\{m\.status === 'completed' \? 'Completed' : m\.status === 'in_progress' \? 'In progress' : 'Pending'\} \/>/);
	});
});

describe('board Q2-3 · contract floating sign bar', () => {
	it('the bar is a sticky float (deliverable grammar) inside the contract card', () => {
		assert.match(project, /\.contract-sign-bar \{\s*position: sticky;\s*bottom: 1rem;\s*z-index: 3;/);
		assert.match(project, /\.contract-sign-bar \{[^}]*box-shadow: 0 16px 40px rgba\(2, 8, 23, 0\.35\);/);
	});
	it('the sign form lives in the bar, gated on the bar toggle — not in .retainer-actions', () => {
		const barAt = project.indexOf('class="contract-sign-bar"');
		assert.ok(barAt > 0 && project.indexOf('action="?/signContract"') > barAt, 'sign form inside the bar');
		assert.match(project, /aria-expanded=\{signBarOpenId === c\.id\}/);
		const actionsAt = project.lastIndexOf('class="retainer-actions"', barAt);
		const actionsBlock = project.slice(actionsAt, barAt);
		assert.ok(!actionsBlock.includes('signContract'), 'retainer-actions holds studio forms only');
		assert.ok(actionsBlock.includes('sendContract'), 'the studio send form stayed in retainer-actions');
	});
});

describe('board Q2-4 · one invoice label, one chip primitive', () => {
	it('the mapping behaves (sent is Awaiting payment; studio states preserved)', () => {
		assert.equal(invoiceStatusLabel('sent'), 'Awaiting payment');
		assert.equal(invoiceStatusLabel('paid'), 'Paid');
		assert.equal(invoiceStatusLabel('overdue'), 'Overdue');
		assert.equal(invoiceStatusLabel('void'), 'Voided');
		assert.equal(invoiceStatusLabel('refunded'), 'Refunded');
		assert.equal(invoiceStatusLabel('disputed'), 'Disputed');
		assert.equal(invoiceStatusLabel('draft'), 'draft');
		assert.equal(invoiceStatusVariant('paid'), 'paid');
		assert.equal(invoiceStatusVariant('overdue'), 'overdue');
		assert.equal(invoiceStatusVariant('sent'), 'pending');
		assert.equal(invoiceStatusVariant('void'), 'done');
	});
	it('the mapping is defined in exactly one file in src', () => {
		const hits = walk(SRC)
			.filter((p) => /\.(js|svelte)$/.test(p))
			.filter((p) => readFileSync(p, 'utf8').includes("=== 'sent' ? 'Awaiting payment'"))
			.map((p) => path.relative(SRC, p));
		assert.deepEqual(hits, [path.join('lib', 'invoiceLabels.js')]);
	});
	it('both seats import the shared module; the local variants are gone', () => {
		assert.ok(project.includes("from '$lib/invoiceLabels.js'"));
		assert.ok(legacy.includes("from '$lib/invoiceLabels.js'"));
		assert.ok(!/function invPillVariant|function invPillLabel|const invoiceStatusLabel/.test(project), 'no local label helpers on the project page');
		assert.ok(!/const invoiceStatusLabel/.test(legacy), 'no local label helper on the legacy page');
	});
	it('no mirror-conditional pill switch remains in the invoice table', () => {
		assert.ok(!project.includes("inv.status === 'paid' ? 'pill-success'"), 'the legacy hand-rolled pill branch is retired');
		assert.equal(project.split('<StatusPill variant={invoiceStatusVariant(inv.status)} label={invoiceStatusLabel(inv.status)} />').length - 1, 2, 'overview rows + table render the one primitive');
		assert.ok(!project.includes('Pending Invoices'), 'the metric title uses the one label');
	});
});

describe('board Q2-5 · 40px touch floor', () => {
	it('dashboard .da-new and .seg-btn carry the floor', () => {
		assert.match(dash, /\.da-new \{[^}]*min-height: 40px/);
		assert.match(dash, /\.seg-btn \{[^}]*min-height: 40px/);
	});
	it('landing mobile nav Get started carries the floor', () => {
		assert.match(landing, /\.links \.btn \{[^}]*min-height: 40px/);
	});
	it('signup plan radios fill their card (the tap area is the control box)', () => {
		assert.match(signup, /\.plan-card input \{[^}]*inset: 0;[^}]*width: 100%;[^}]*height: 100%;/);
	});
});

describe('board Q3-1 · --ink-4 clears the contrast floor', () => {
	function parseRgba(block, name) {
		const m = block.match(new RegExp(`${name}:\\s*rgba\\((\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)\\)`));
		assert.ok(m, `${name} found as rgba`);
		return { r: +m[1], g: +m[2], b: +m[3], a: +m[4] };
	}
	function hex(block, name) {
		const m = block.match(new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})`));
		assert.ok(m, `${name} found as hex`);
		return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
	}
	function lum(r, g, b) {
		const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
		return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
	}
	it('--ink-4 composites to >= 4.5:1 on --bg and --bg-raise (dark theme)', () => {
		const dark = theme.slice(theme.indexOf(':root {'), theme.indexOf(":root[data-theme='light']"));
		const ink4 = parseRgba(dark, '--ink-4');
		for (const stop of ['--bg', '--bg-raise']) {
			const [br, bgc, bb] = hex(dark, stop);
			const cr = ink4.a * ink4.r + (1 - ink4.a) * br;
			const cg = ink4.a * ink4.g + (1 - ink4.a) * bgc;
			const cb = ink4.a * ink4.b + (1 - ink4.a) * bb;
			const ratio = (lum(cr, cg, cb) + 0.05) / (lum(br, bgc, bb) + 0.05);
			assert.ok(ratio >= 4.5, `--ink-4 on ${stop} = ${ratio.toFixed(2)}:1 (floor 4.5)`);
		}
	});
	it('lawful --ink-4 uses are the enumerated set (new uses join deliberately)', () => {
		const uses = walk(SRC)
			.filter((p) => p.endsWith('.svelte') || p.endsWith('.css'))
			.filter((p) => readFileSync(p, 'utf8').includes('var(--ink-4'))
			.map((p) => path.relative(SRC, p).split(path.sep).join('/'))
			.sort();
		assert.deepEqual(uses, [
			'lib/components/ActivityRail.svelte',
			'lib/components/AppSidebar.svelte',
			'lib/components/NavBar.svelte',
			'routes/+error.svelte',
			'routes/+layout.svelte',
			'routes/admin/+page.svelte',
			// W2-1 (2026-10-30): the per-studio drill-down joins deliberately —
			// it copies the observatory's own stat idiom (--ink-4 sub-labels).
			'routes/admin/studios/[id]/+page.svelte',
			'routes/dashboard/+page.svelte',
			// dashboard/[id] left this set in this same batch: its only
			// --ink-4 uses lived in the dead style block Q3-3 deleted.
			'routes/dashboard/[id]/settings/+page.svelte',
			'routes/dashboard/new/+page.svelte',
			'routes/invite/[token]/+page.svelte',
			'routes/login/+page.svelte',
			'routes/privacy/+page.svelte',
			'routes/project/[id]/+page.svelte',
			'routes/settings/+page.svelte',
			'routes/signup/+page.svelte',
			'routes/terms/+page.svelte'
		]);
	});
});

describe('board Q3-3 · dead style block (extended pins in board-palette-pins)', () => {
	it('dashboard/[id] carries no <style> block at all (the route 303-redirects)', () => {
		assert.ok(!legacy.includes('<style>'), 'dead block deleted');
	});
});

describe('board Q3-4 · --scrim token', () => {
	it('both hero-scrim layers derive from --scrim; no raw literal remains', () => {
		assert.match(landing, /--scrim: 17, 17, 17;/);
		assert.ok(!landing.includes('rgba(5, 7, 12'), 'no rgba(5, 7, 12, …) literal');
		assert.equal(landing.split('rgba(var(--scrim)').length - 1, 12, '6 stops x 2 rules derive from the token (both layers, since the brand system)');
	});
});

describe('board ADD-1 · mobile stage media box', () => {
	it('the <=860px stage video rule pins aspect-ratio 16/9', () => {
		assert.match(landing, /\.vault-image \{ max-width: 100%; margin: 1\.5rem auto 0\.5rem; aspect-ratio: 16 \/ 9; \}/);
	});
});
