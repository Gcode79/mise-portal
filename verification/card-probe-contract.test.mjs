// Contract + STYLED render exercise for the card probe.
//
// Attempt 12's probe matched the literal prefix
// '<div class="client-action-card"' and found zero
// containers live: the page styles the card in its own
// <style> block, so Svelte appends a scoped hash class to
// the rendered class attribute. Attempt 12's exercise
// missed that because it rendered the markup WITHOUT the
// styles. This exercise renders the candidate's verbatim
// card markup WITH the page's actual <style> block, using
// the project's Svelte compiler, and asserts the generated
// scoped class is present on the card BEFORE probing:
// the old selector must fail on that output and the
// corrected token-matching probe must succeed.
//
// States come from the candidate's real pipeline
// (actionablePendingApprovals -> getClientActionState);
// the review block's conflicting subtitle is present in
// every assembled page. Stated limitation: this renders
// the card fragment with its styles, not the full page
// (which needs the SvelteKit runtime and a database).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { probeActionCard, cardIsCaughtUp, cardPromptsApproval, cardDiagnostics } from './card-probe.mjs';
import { actionablePendingApprovals } from '../src/lib/approvals.js';
import { getClientActionState } from '../src/lib/clientPortal.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const pageSrc = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
const start = pageSrc.indexOf('{#if isClientViewer && clientActionState}');
const end = pageSrc.indexOf('{#if !isClientViewer && data.project}');
assert.ok(start !== -1 && end > start, 'card block located');
const cardMarkup = pageSrc.slice(start, end).trim();
const styleMatch = /<style>[\s\S]*?<\/style>/.exec(pageSrc);
assert.ok(styleMatch, 'page style block located');
const subtitleMatch = /<p class="section-sub">Review and approve[^<]*<\/p>/.exec(pageSrc);
assert.ok(subtitleMatch, 'review-block subtitle located');
const subtitle = subtitleMatch[0];

const dir = mkdtempSync(new URL('./.render-tmp-', import.meta.url).pathname);
const componentSrc = `<script>
	let { clientActionState, isClientViewer = true } = $props();
	let activeTab = $state('vault');
</script>
${cardMarkup}
${styleMatch[0]}`;
const compiled = compile(componentSrc, { generate: 'server' });
writeFileSync(`${dir}/Card.mjs`, compiled.js.code);
const { default: Card } = await import(`${dir}/Card.mjs`);

async function renderCard(state) {
	const { body } = await render(Card, { props: { clientActionState: state, isClientViewer: true } });
	return body;
}
const page = (cardHtml, extra = '') => `<!doctype html><html><body>${cardHtml}<section>${subtitle}</section>${extra}</body></html>`;

const orphanEntry = { status: 'pending', previewable: true, fileReleasedAt: '2026-11-22T10:26:47Z', title: 'Menu photo', versionNumber: 2 };
const lockedEntry = { status: 'pending', previewable: true, fileReleasedAt: null, title: 'Menu photo', versionNumber: 1 };
const orphanCard = await renderCard(getClientActionState([], [], [], actionablePendingApprovals([orphanEntry])));
const actionableCard = await renderCard(getClientActionState([], [], [], actionablePendingApprovals([lockedEntry])));

test('styled render: the generated scoped class is present on the card, the attempt-12 selector fails, the token probe succeeds', () => {
	const m = /<div[^>]*class="([^"]*)"/.exec(actionableCard);
	assert.ok(m, 'card div rendered');
	assert.ok(m[1].split(/\s+/).includes('client-action-card'), `token present in: ${m[1]}`);
	assert.match(m[1], /svelte-[a-z0-9]+/, `scoped hash class present in: ${m[1]}`);
	assert.equal(actionableCard.includes('<div class="client-action-card"'), false, 'attempt-12 exact selector cannot match the styled output');
	const probe = probeActionCard(page(actionableCard));
	assert.equal(probe.ok, true, JSON.stringify(probe));
	assert.equal(probe.matchCount, 1);
});

test('orphan-only state: card caught-up while the subtitle still says Review and approve', () => {
	const html = page(orphanCard);
	assert.equal(cardIsCaughtUp(probeActionCard(html)), true);
	assert.equal(html.includes('Review and approve'), true);
});

test('actionable state: card shows title/version and the Review action', () => {
	const probe = probeActionCard(page(actionableCard));
	assert.equal(cardPromptsApproval(probe), true, JSON.stringify(probe));
	assert.equal(probe.text, 'Review and approve: Menu photo (v1)');
	assert.equal(probe.buttonLabel, 'Review');
});

test('post-decision state: card clears while orphan/history remain on the page', () => {
	const html = page(orphanCard, '<div class="history">Menu photo v2 · Awaiting review</div>');
	assert.equal(cardIsCaughtUp(probeActionCard(html)), true);
});

test('negative: extra classes and reordered class tokens still match', () => {
	const edited = actionableCard.replace(/class="([^"]*)"/, (whole, cls) => `class="extra-one ${cls.split(/\s+/).reverse().join(' ')} extra-two"`);
	assert.notEqual(edited, actionableCard);
	assert.equal(cardPromptsApproval(probeActionCard(page(edited))), true);
});

test('negative: a near-match token does not match', () => {
	const edited = actionableCard.replace('client-action-card', 'client-action-card-extra');
	assert.equal(probeActionCard(page(edited)).ok, false);
	assert.equal(probeActionCard(page(edited)).matchCount, 0);
});

test('negative: missing and duplicate containers fail closed', () => {
	assert.equal(probeActionCard(page('')).ok, false);
	const dup = probeActionCard(page(actionableCard + orphanCard));
	assert.equal(dup.ok, false);
	assert.equal(dup.matchCount, 2);
});

test('negative: a prompting card fails the silence check; outside review text cannot satisfy surfacing', () => {
	assert.equal(cardIsCaughtUp(probeActionCard(page(actionableCard))), false);
	assert.equal(cardPromptsApproval(probeActionCard(page(orphanCard))), false);
});

test('negative: malformed input fails rather than reading as an absent prompt', () => {
	for (const bad of ['', 'not html at all', '<div class="client-action-card"', '<div class="client-action-card data-x="1">', '<div class="client-action-card" data-action-type="approval">']) {
		const probe = probeActionCard(bad);
		assert.equal(probe.ok, false, JSON.stringify(bad));
		assert.equal(cardIsCaughtUp(probe), false);
		assert.equal(cardPromptsApproval(probe), false);
	}
});

test('diagnostics: bounded readings pass sanitize -> pattern-gate; a poisoned diagnostic fails the gate', () => {
	const lines = [
		cardDiagnostics(probeActionCard(page(orphanCard)), 200),
		cardDiagnostics(probeActionCard(page(actionableCard)), 200),
		cardDiagnostics(probeActionCard(page('<p>no card here</p>')), 200)
	];
	assert.match(lines[2], /probe FAILED: expected exactly one card container, found 0/);
	const stage = (files) => {
		const raw = mkdtempSync(join(tmpdir(), 'diag-raw-'));
		const secrets = join(raw, 'secrets.txt');
		writeFileSync(secrets, 'hunter2-registered-secret\n');
		for (const [name, content] of Object.entries(files)) writeFileSync(join(raw, name), content);
		const out = join(raw, 'sanitized');
		execFileSync('node', [join(HERE, 'sanitize.mjs'), '--raw', raw, '--secrets', secrets, '--out', out, '--files', Object.keys(files).join(',')], { stdio: 'pipe' });
		return out;
	};
	const gate = (d) => spawnSync('node', [join(HERE, 'pattern-gate.mjs'), d], { encoding: 'utf8' });
	const clean = gate(stage({ 'results.json': JSON.stringify({ v17: lines }) }));
	assert.equal(clean.status, 0, clean.stdout + clean.stderr);
	const FAKE_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJ0cmFuc2Zvcm1hdGlvbnMiOiJoZWlnaHQ6MTAyNCIsInVybCI6InN5bnRoZXRpYyJ9.cynthetic-signature-0123456789abcdef';
	const poisoned = gate(stage({ 'results.json': JSON.stringify({ v17: [...lines, `leak ${FAKE_JWT}`] }) }));
	assert.equal(poisoned.status, 1);
	assert.match(poisoned.stdout, /jwt/);
});

test('cleanup render scratch', () => { rmSync(dir, { recursive: true, force: true }); });
