// Feeling Standard PR-2 (workspace) — behavior pins.
// Plan: feeling-interior-mockup-20261102/plan.md §2.4. The workspace's
// conducted scrolls, the Share LINK CARD under the two-link rule, the
// tactile upload zones, and the vault seal state change — behavior
// layer only; no upload, invite, or money logic changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const project = readFileSync('src/routes/project/[id]/+page.svelte', 'utf8');
const dashId = readFileSync('src/routes/dashboard/[id]/+page.svelte', 'utf8');
const theme = readFileSync('src/lib/theme.css', 'utf8');

test('tab indicator slides on transform, on the signature curve', () => {
	assert.ok(project.includes('tabIndicator.style.transform = `translateX('), 'indicator positioned by transform');
	assert.ok(!project.includes('tabIndicator.style.left'), 'no left positioning remains');
	assert.match(project, /\.tab-indicator \{[^}]*transition: transform 0\.45s var\(--ease-cinema\)/);
});

test('mirror panel and scrim ride the signature curve', () => {
	assert.ok(project.includes('animation: mirrorPop 0.45s var(--ease-cinema);'));
	assert.ok(project.includes('animation: mirrorFade 0.3s var(--ease-cinema);'));
});

test('Share LINK CARD: trigger, two links under the two-link rule, G1 closes', () => {
	assert.ok(project.includes('>Share project</button>'), 'studio-side trigger');
	assert.ok(project.includes('aria-label="Share this project"'), 'card dialog');
	assert.ok(project.includes('Client link — for file drops'), 'client link row (file drops)');
	assert.ok(project.includes('Invite link — for collaborator joins'), 'invite link row (collaborator joins)');
	assert.ok(project.includes('shareKeydown(e);'), 'Escape wired into the window handler');
	assert.ok(project.includes('shareTrigger?.focus();'), 'focus returns to the trigger on close');
	assert.ok(project.includes('onclick={closeShare}'), 'scrim + close control share the close path');
	// The invite row reuses the invites machinery — one source of truth.
	assert.ok(project.includes('onclick={p1CreateInvite}'), 'invite creation reuses p1CreateInvite');
	assert.ok(project.includes('onclick={p1CopyInvite}'), 'invite copy reuses p1CopyInvite');
});

test('vault upload zone: drop feeds the same upload path as the picker', () => {
	assert.ok(project.includes('async function fvOnDrop(e)'), 'drop handler exists');
	assert.ok(project.includes('await fvHandleFile(file)'), 'drop and picker share fvHandleFile');
	assert.ok(project.includes('ondrop={fvOnDrop}'), 'tools zone is the drop target');
	assert.ok(project.includes('class:dragging={fvDragging}'), 'drag state drives the warm border');
});

test('vault seal: canonical fic rules untouched, motion rides additive rules', () => {
	const canon = project.indexOf('.mirror-fic { width: 38px;');
	const additive = project.indexOf('.mirror-fic { transition: background');
	assert.ok(canon > -1 && additive > canon, 'additive transition rule follows the canonical rule');
	assert.ok(project.includes('@keyframes sealSettle'), 'seal settle keyframes');
	assert.ok(project.includes('.mirror-fic.open { animation: sealSettle 0.45s var(--ease-cinema); }'));
});

test('file rows settle in with a stagger', () => {
	assert.ok(project.includes('@keyframes rowSettle'), 'row settle keyframes');
	assert.ok(project.includes('.file-row { animation: rowSettle 0.45s var(--ease-cinema) backwards; }'));
});

test('dashboard/[id]: conducted deep-link scroll + conducted cards, no style block', () => {
	assert.ok(dashId.includes("behavior: reduced ? 'auto' : 'smooth'"), 'smooth scroll, instant under reduced motion');
	assert.ok(!dashId.includes('<style>'), 'the route still carries no <style> block');
	for (const id of ['invites', 'roadmap', 'invoices', 'files'])
		assert.ok(new RegExp(`id="${id}" use:reveal`).test(dashId), `card ${id} conducts in`);
});

test('dropzone tactile profile lives in theme.css globals, token-only', () => {
	assert.match(theme, /\.dropzone \{[^}]*var\(--ease-cinema\)/);
	assert.ok(theme.includes('.dropzone.dragging { border-color: var(--accent); background: var(--surface-2); }'));
});
