// tests/slideover.test.mjs
//
// Slide-over interception contract. Pure logic — no database, no network,
// no Svelte. Run with: npm test
//
// The panel must ONLY steal plain left-clicks on same-origin relative
// links. Everything else — external URLs, downloads, modifier/middle
// clicks, already-handled events — keeps native behavior. A wrong call
// here either traps the user in a panel (bad) or breaks their new-tab
// muscle memory (worse).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isPanelableHref, shouldPanelizeClick } from '../src/lib/slideover.js';

const plainClick = { button: 0 };

describe('isPanelableHref', () => {
	it('accepts same-origin relative URLs, including query strings and hashes', () => {
		assert.equal(isPanelableHref('/dashboard/abc'), true);
		assert.equal(isPanelableHref('/privacy'), true);
		assert.equal(isPanelableHref('/dashboard/abc#files'), true);
		assert.equal(isPanelableHref('/signup?plan=studio'), true);
	});

	it('rejects protocol-relative, absolute, and non-http URLs', () => {
		assert.equal(isPanelableHref('//evil.com/x'), false);
		assert.equal(isPanelableHref('https://miseportal.com/privacy'), false);
		assert.equal(isPanelableHref('http://localhost:5173/'), false);
		assert.equal(isPanelableHref('mailto:hello@miseportal.com'), false);
	});

	it('rejects missing and non-string hrefs', () => {
		assert.equal(isPanelableHref(null), false);
		assert.equal(isPanelableHref(undefined), false);
		assert.equal(isPanelableHref(''), false);
		assert.equal(isPanelableHref(42), false);
	});
});

describe('shouldPanelizeClick', () => {
	it('panelizes a plain left-click on a relative link', () => {
		assert.equal(shouldPanelizeClick(plainClick, { href: '/dashboard/abc' }), true);
	});

	it('never panelizes download links', () => {
		assert.equal(
			shouldPanelizeClick(plainClick, { href: '/api/tax-export?year=2026', hasDownload: true }),
			false
		);
	});

	it('lets modifier clicks through for native new-tab behavior', () => {
		for (const mod of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
			assert.equal(
				shouldPanelizeClick({ button: 0, [mod]: true }, { href: '/privacy' }),
				false,
				mod
			);
		}
	});

	it('lets middle-clicks and already-handled events through', () => {
		assert.equal(shouldPanelizeClick({ button: 1 }, { href: '/privacy' }), false);
		assert.equal(
			shouldPanelizeClick({ button: 0, defaultPrevented: true }, { href: '/privacy' }),
			false
		);
	});

	it('rejects external hrefs even on a plain click', () => {
		assert.equal(shouldPanelizeClick(plainClick, { href: 'https://miseportal.com/' }), false);
		assert.equal(shouldPanelizeClick(plainClick, { href: '//cdn.example/x.js' }), false);
	});
});
