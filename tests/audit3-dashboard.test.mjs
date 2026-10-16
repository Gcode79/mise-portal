// Design audit #3 · AC-3 sweep completion (QC's widened finding): the
// dashboard's interior chrome carried three more indigo (#6366F1)
// instances — the onboarding progress fill, the next-step check ring,
// and the activity timeline marker. All flatten into the sky family.
// Out of scope by ruling: the homepage --indigo brand gradient and the
// #6366F1 product-data defaults live elsewhere and are untouched here.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dash = readFileSync(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');

describe('audit #3 · dashboard indigo sweep', () => {
	it('the onboarding fill gradient ends in the sky family', () => {
		assert.match(dash, /\.onboarding-fill \{[^}]*linear-gradient\(90deg, #7DD3FC, #0EA5E9\)/);
	});

	it('the next-step check ring is sky, border and shadow', () => {
		assert.match(dash, /li\.next \.step-check \{ border-color: #0EA5E9; box-shadow: 0 0 0 3px rgba\(14, 165, 233, 0\.2\); \}/);
	});

	it('the timeline marker is the neutral ink token (Deploy #20 Q1-7: sky retired as decoration)', () => {
		assert.match(dash, /\.timeline-marker \{[^}]*background: var\(--ink-3\);/);
	});

	it('no indigo remains anywhere in the dashboard page', () => {
		assert.ok(!/#6366F1/i.test(dash) && !dash.includes('99, 102, 241'));
	});
});
