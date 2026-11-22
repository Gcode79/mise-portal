// Contract + render exercise for the card-specific probe.
//
// The card markup under test is EXTRACTED VERBATIM from the
// candidate's src/routes/project/[id]/+page.svelte at test
// time and rendered with Svelte's server renderer, driven
// by states computed through the candidate's real pipeline
// (actionablePendingApprovals -> getClientActionState).
// The review block's static subtitle is likewise taken
// verbatim from the page source. Limitation, stated plainly:
// this renders the card fragment, not the full page (the
// full page needs the SvelteKit runtime and a database);
// the fragment is the exact markup the probe parses in the
// real page, and the surrounding subtitle/history text that
// defeated the old probe is included in every test page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { probeActionCard, cardIsCaughtUp, cardPromptsApproval } from './card-probe.mjs';
import { actionablePendingApprovals } from '../src/lib/approvals.js';
import { getClientActionState } from '../src/lib/clientPortal.js';

const pageSrc = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
const start = pageSrc.indexOf('{#if isClientViewer && clientActionState}');
const end = pageSrc.indexOf('{#if !isClientViewer && data.project}');
assert.ok(start !== -1 && end > start, 'card block located in the page source');
const cardMarkup = pageSrc.slice(start, end).trim();
assert.ok(cardMarkup.includes('client-action-card'), 'extracted markup contains the card');
const subtitleMatch = /<p class="section-sub">Review and approve[^<]*<\/p>/.exec(pageSrc);
assert.ok(subtitleMatch, 'review-block subtitle located in the page source');
const subtitle = subtitleMatch[0];

const dir = mkdtempSync(new URL('./.render-tmp-', import.meta.url).pathname);
const componentSrc = `<script>
	let { clientActionState, isClientViewer = true } = $props();
	let activeTab = $state('vault');
</script>
${cardMarkup}`;
const compiled = compile(componentSrc, { generate: 'server' });
writeFileSync(`${dir}/Card.mjs`, compiled.js.code);
const { default: Card } = await import(`${dir}/Card.mjs`);

async function renderCard(state) {
	const { body } = await render(Card, { props: { clientActionState: state, isClientViewer: true } });
	return body;
}
function page(cardHtml, extra = '') {
	return `<!doctype html><html><body>${cardHtml}<section>${subtitle}</section>${extra}</body></html>`;
}

const orphanEntry = { status: 'pending', previewable: true, fileReleasedAt: '2026-11-22T10:26:47Z', title: 'Menu photo', versionNumber: 2 };
const lockedEntry = { status: 'pending', previewable: true, fileReleasedAt: null, title: 'Menu photo', versionNumber: 1 };
const orphanState = getClientActionState([], [], [], actionablePendingApprovals([orphanEntry]));
const actionableState = getClientActionState([], [], [], actionablePendingApprovals([lockedEntry]));
const orphanCard = await renderCard(orphanState);
const actionableCard = await renderCard(actionableState);

test('control 1: orphan-only page — card caught-up while the block subtitle still says Review and approve', () => {
	const html = page(orphanCard);
	const probe = probeActionCard(html);
	assert.equal(cardIsCaughtUp(probe), true, JSON.stringify(probe));
	// the attempt-11 page-wide substring probe on the SAME html:
	assert.equal(html.includes('Review and approve'), true, 'old probe would (wrongly) see a prompt');
});

test('control 2: actionable approval — card shows title/version and the Review action', () => {
	const probe = probeActionCard(page(actionableCard));
	assert.equal(cardPromptsApproval(probe), true, JSON.stringify(probe));
	assert.equal(probe.type, 'approval');
	assert.equal(probe.text, 'Review and approve: Menu photo (v1)');
	assert.equal(probe.buttonLabel, 'Review');
});

test('control 3: post-decision page — card clears while orphan/history remain on the page', () => {
	const html = page(orphanCard, '<div class="history">Menu photo v2 · Awaiting review</div>');
	assert.equal(cardIsCaughtUp(probeActionCard(html)), true);
});

test('control 4: a card that still prompts fails the absence (silence) check', () => {
	assert.equal(cardIsCaughtUp(probeActionCard(page(actionableCard))), false);
});

test('control 5: missing or duplicate card container fails closed', () => {
	assert.equal(probeActionCard(page('')).ok, false);
	assert.equal(probeActionCard(page(actionableCard + orphanCard)).ok, false);
	assert.equal(probeActionCard('not html at all').ok, false);
});

test('control 6: review text only outside the card cannot satisfy the surfacing check', () => {
	const html = page(orphanCard);
	assert.equal(html.includes('Review and approve'), true);
	assert.equal(cardPromptsApproval(probeActionCard(html)), false);
});

test('cleanup render scratch', () => { rmSync(dir, { recursive: true, force: true }); });
