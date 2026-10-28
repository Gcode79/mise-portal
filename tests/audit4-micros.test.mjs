// Design audit #4 cycle 1 — micros: VH-3 (the dashboard carries exactly
// one H1; the studio wordmark is a styled title, not a heading) and
// AC-5 (the CustomDomainPanel primary-button fallback is on-palette).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dash = readFileSync(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');
const domain = readFileSync(new URL('../src/lib/components/CustomDomainPanel.svelte', import.meta.url), 'utf8');

describe('audit #4 · micros', () => {
	it('VH-3: exactly one <h1> in the dashboard route, and it is Overview', () => {
		const h1s = dash.match(/<h1[\s>]/g) ?? [];
		assert.equal(h1s.length, 1);
		assert.match(dash, /<h1>Overview<\/h1>/);
		// The wordmark keeps its class (visual unchanged) on a neutral element.
		assert.match(dash, /<p class="da-title">\{userProfile\?\.studio_name \|\| 'Mise Portal'\}<\/p>/);
		assert.match(dash, /\.da-title \{ margin: 0; font-size: var\(--text-2xl\); font-weight: 700;/);
	});

	it('AC-5: the btn-primary fallback is the Champagne accent value, not indigo', () => {
		assert.match(domain, /\.btn-primary \{ background: var\(--accent, #C8A66A\); color: #111111; \}/);
		assert.ok(!domain.includes('#6366f1'));
	});
});
