// Route-change progress bar (affordance batch) — probe-verified
// contract: fixed 2px Sky bar driven by SvelteKit's navigating
// state; hash-only hops (tab panels) never fire it; completion
// fills then fades 150ms. In this SvelteKit version `navigating`
// is a stable object whose getters null out when idle — the gate
// is `navigating.to`, never truthiness of the object itself (that
// bug pinned the bar on forever; the probe caught it).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const bar = readFileSync(new URL('../src/lib/components/NavProgress.svelte', import.meta.url), 'utf8');
const layout = readFileSync(new URL('../src/routes/+layout.svelte', import.meta.url), 'utf8');

describe('NavProgress — route-change affordance', () => {
	it('is mounted by the root layout', () => {
		assert.match(layout, /import NavProgress from '\$lib\/components\/NavProgress\.svelte'/);
		assert.match(layout, /<NavProgress \/>/);
	});
	it('is driven by the navigating state’s `to` getter, not object truthiness', () => {
		assert.match(bar, /import \{ navigating \} from '\$app\/state'/);
		assert.match(bar, /const to = navigating\.to;/);
		assert.doesNotMatch(bar, /if \(nav|const nav = navigating/);
	});
	it('suppresses hash-only hops (same pathname + search, different hash)', () => {
		assert.match(bar, /from\.url\.pathname === to\.url\.pathname/);
		assert.match(bar, /from\.url\.search === to\.url\.search/);
		assert.match(bar, /from\.url\.hash !== to\.url\.hash/);
		assert.match(bar, /if \(to && !hashOnly\)/);
	});
	it('geometry + Sky + motion are the prescribed values', () => {
		assert.match(bar, /position: fixed;/);
		assert.match(bar, /height: 2px;/);
		assert.match(bar, /background: var\(--accent\);/);
		assert.match(bar, /transform-origin: left;/);
		assert.match(bar, /cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
		assert.match(bar, /transition: opacity 150ms/);
	});
	it('respects reduced motion', () => {
		assert.match(bar, /@media \(prefers-reduced-motion: reduce\)/);
	});
});
