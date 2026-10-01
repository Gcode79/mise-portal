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
import {
	samePanelUrl,
	pushPanelHistory,
	popPanelHistory,
	isBreakoutPath,
	classifyFrameClick
} from '../src/lib/slideover.js';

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

describe('samePanelUrl', () => {
	it('treats relative and absolute forms of the same URL as equal', () => {
		assert.equal(
			samePanelUrl('/privacy', 'https://miseportal.com/privacy', 'https://miseportal.com'),
			true
		);
	});

	it('distinguishes different paths and query strings', () => {
		assert.equal(
			samePanelUrl('/privacy', 'https://miseportal.com/terms', 'https://miseportal.com'),
			false
		);
		assert.equal(samePanelUrl('/a?x=1', '/a?x=2', 'https://miseportal.com'), false);
	});

	it('falls back to string comparison for unparseable URLs', () => {
		assert.equal(samePanelUrl(':::', ':::'), true);
		assert.equal(samePanelUrl(':::', '???'), false);
	});
});

describe('pushPanelHistory', () => {
	it('pushes a new entry for a new URL', () => {
		const next = pushPanelHistory(
			[{ url: '/privacy', title: 'Privacy' }],
			'https://miseportal.com/terms',
			'Terms',
			'https://miseportal.com'
		);
		assert.equal(next.length, 2);
		assert.equal(next[1].url, 'https://miseportal.com/terms');
		assert.equal(next[1].title, 'Terms');
	});

	it('ignores the initial load (relative open href vs absolute frame URL)', () => {
		const stack = [{ url: '/privacy', title: 'Privacy' }];
		assert.equal(
			pushPanelHistory(stack, 'https://miseportal.com/privacy', 'Privacy', 'https://miseportal.com'),
			stack
		);
	});

	it('ignores reloads of the current entry', () => {
		const stack = [
			{ url: '/a', title: 'A' },
			{ url: '/b', title: 'B' }
		];
		assert.equal(pushPanelHistory(stack, 'https://x/b', 'B', 'https://x'), stack);
	});

	it('starts a fresh stack from a non-array', () => {
		assert.deepEqual(pushPanelHistory(null, '/a', 'A'), [{ url: '/a', title: 'A' }]);
	});
});

describe('popPanelHistory', () => {
	it('pops one entry and returns the new current', () => {
		const res = popPanelHistory([
			{ url: '/a', title: 'A' },
			{ url: '/b', title: 'B' }
		]);
		assert.deepEqual(res.current, { url: '/a', title: 'A' });
		assert.equal(res.stack.length, 1);
	});

	it('returns null when there is nowhere to go back to', () => {
		assert.equal(popPanelHistory([{ url: '/a', title: 'A' }]), null);
		assert.equal(popPanelHistory([]), null);
		assert.equal(popPanelHistory(null), null);
	});
});

describe('isBreakoutPath', () => {
	it('breaks out the primary surfaces', () => {
		for (const p of ['/', '/login', '/signup', '/dashboard']) {
			assert.equal(isBreakoutPath(p), true, p);
		}
	});

	it('keeps related content inside the panel', () => {
		for (const p of [
			'/privacy',
			'/terms',
			'/dashboard/abc',
			'/project/x',
			'/dashboard/abc/settings',
			'/login/extra'
		]) {
			assert.equal(isBreakoutPath(p), false, p);
		}
	});

	it('rejects non-string pathnames', () => {
		assert.equal(isBreakoutPath(null), false);
		assert.equal(isBreakoutPath(undefined), false);
		assert.equal(isBreakoutPath(42), false);
	});
});

describe('classifyFrameClick', () => {
	const ORIGIN = 'https://miseportal.com';
	const frame = (overrides = {}) => ({
		href: '/privacy',
		hasDownload: false,
		target: null,
		button: 0,
		metaKey: false,
		ctrlKey: false,
		shiftKey: false,
		altKey: false,
		base: `${ORIGIN}/terms`,
		origin: ORIGIN,
		...overrides
	});

	it('breaks out primary surfaces with pathname + search + hash', () => {
		assert.deepEqual(classifyFrameClick(frame({ href: '/' })), {
			kind: 'breakout',
			dest: '/'
		});
		assert.deepEqual(classifyFrameClick(frame({ href: '/login' })), {
			kind: 'breakout',
			dest: '/login'
		});
		assert.deepEqual(classifyFrameClick(frame({ href: '/signup?plan=studio' })), {
			kind: 'breakout',
			dest: '/signup?plan=studio'
		});
	});

	it('navigates related content in place, preserving query and hash', () => {
		assert.deepEqual(classifyFrameClick(frame({ href: '/privacy' })), {
			kind: 'in-place',
			dest: '/privacy'
		});
		assert.deepEqual(classifyFrameClick(frame({ href: '/terms#refunds' })), {
			kind: 'in-place',
			dest: '/terms#refunds'
		});
	});

	it('resolves relative hrefs against the frame location', () => {
		assert.deepEqual(classifyFrameClick(frame({ href: 'privacy', base: `${ORIGIN}/terms` })), {
			kind: 'in-place',
			dest: '/privacy'
		});
	});

	it('keeps native behavior for downloads, new-tab targets, and modified clicks', () => {
		for (const overrides of [
			{ hasDownload: true },
			{ target: '_blank' },
			{ target: '_top' },
			{ button: 1 },
			{ metaKey: true },
			{ ctrlKey: true },
			{ shiftKey: true },
			{ altKey: true }
		]) {
			const { kind, dest } = classifyFrameClick(frame(overrides));
			assert.equal(kind, 'native', JSON.stringify(overrides));
			assert.equal(dest, '');
		}
	});

	it('keeps native behavior for external, mailto, and missing hrefs', () => {
		for (const href of [
			'https://example.com/privacy',
			'//example.com/privacy',
			'mailto:hello@miseportal.com',
			null,
			''
		]) {
			const { kind } = classifyFrameClick(frame({ href }));
			assert.equal(kind, 'native', String(href));
		}
	});
});
