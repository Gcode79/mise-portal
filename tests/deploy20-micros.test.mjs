// Deploy #20 PR-C micros (cycle-3 board Q1-5, Q1-7 + landing F1):
// the founding-band copy names where the badge actually renders
// (studio Settings), the activity furniture references neutral
// tokens instead of spending accent colors as decoration, and the
// FAQ JSON-LD carries the same 12 Q&As as the rendered FAQ.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const home = await read('../src/routes/+page.svelte');
const rail = await read('../src/lib/components/ActivityRail.svelte');
const dash = await read('../src/routes/dashboard/+page.svelte');

describe('Deploy #20 micros — founding copy, accent tokens, FAQ sync', () => {
	it('Q1-5: the founding band names where the badge lives (studio Settings)', () => {
		assert.ok(home.includes('Founding badge in your studio settings.'));
		assert.ok(!home.includes('Founding badge on your portal'), 'the false surface claim is gone');
	});
	it('Q1-7: the rail spine references the neutral border token (no green literal, no --ok duplication)', () => {
		assert.ok(rail.includes('background: var(--border-2);'));
		assert.ok(!rail.includes('rgba(74, 222, 128'), 'the green literal is gone from the rail');
	});
	it('Q1-7: the dashboard timeline marker is a neutral token (no sky hex in the marker rule)', () => {
		assert.match(dash, /\.timeline-marker \{[^}]*background: var\(--ink-3\);/);
		assert.doesNotMatch(dash, /\.timeline-marker \{[^}]*#0EA5E9/);
	});
	it('F1: the FAQ JSON-LD matches the rendered FAQ — 12 questions, verbatim Q&A', () => {
		const visibleQ = [...home.matchAll(/\)\}>([^<]+)<span class="qa-chev"/g)].map((m) => m[1].trim());
		const visibleA = [...home.matchAll(/<div class="qa-a"><p>(.*?)<\/p><\/div>/gs)].map((m) => m[1].trim());
		assert.equal(visibleQ.length, 12, 'rendered FAQ has 12 questions');
		const block = home.match(/<script type="application\/ld\+json">\s*(\{[^<]*FAQPage[^<]*)\s*<\/script>/);
		assert.ok(block, 'FAQPage JSON-LD present');
		const ld = JSON.parse(block[1]);
		assert.equal(ld.mainEntity.length, 12, 'JSON-LD carries all 12');
		assert.deepEqual(ld.mainEntity.map((e) => e.name), visibleQ, 'questions sync verbatim');
		assert.deepEqual(ld.mainEntity.map((e) => e.acceptedAnswer.text), visibleA, 'answers sync verbatim');
	});
});
