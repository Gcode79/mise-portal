// Drawer modal behavior set (2026-11-03, audit F1 — newly identified
// requirements): mechanism pins. These prove the mechanisms exist in
// source and are wired together; the rendered 390px scenario is
// exercised separately (component harness) and reported with the PR.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sidebar = readFileSync('src/lib/components/AppSidebar.svelte', 'utf8');

describe('drawer — modal behavior mechanisms', () => {
	it('closed-state inertness is gated on the mobile breakpoint state, never desktop', () => {
		assert.match(sidebar, /inert=\{!drawerOpen && mobileMq\}/);
		assert.match(sidebar, /mobileMq = mq\.matches;/);
	});
	it('focus entry: opening the drawer focuses its first focusable element (phone width only)', () => {
		assert.match(sidebar, /if \(!drawerOpen \|\| !mobileMq\) return;[\s\S]*?drawerFocusables\(\)\[0\]\?\.focus\(\)/);
	});
	it('breakpoint exit: leaving phone width resets an open drawer without focus restoration', () => {
		assert.match(sidebar, /if \(!mq\.matches && drawerOpen\) drawerOpen = false;/);
		assert.equal((sidebar.match(/burgerEl\?\.focus\(\)/g) || []).length, 1, 'focus restoration lives only in closeDrawer');
	});
	it('containment: Tab handling wraps at both ends while open', () => {
		assert.match(sidebar, /if \(e\.key !== 'Tab' \|\| !drawerOpen \|\| !mobileMq\) return;/);
		assert.match(sidebar, /e\.shiftKey && \(active === first/);
		assert.match(sidebar, /last\.focus\(\)/);
		assert.match(sidebar, /first\.focus\(\)/);
	});
	it('restoration: closing returns focus to the trigger, and only when it was open', () => {
		assert.match(sidebar, /function closeDrawer\(\) \{\s*if \(!drawerOpen\) return;\s*drawerOpen = false;\s*burgerEl\?\.focus\(\);/);
		assert.match(sidebar, /bind:this=\{burgerEl\}/);
	});
	it('scroll lock: body overflow is hidden while open and restored on close', () => {
		assert.match(sidebar, /document\.body\.style\.overflow = 'hidden';/);
		assert.match(sidebar, /document\.body\.style\.overflow = prevOverflow;/);
	});
	it('the G1 markers remain (scrim, Escape, destination close, aria-expanded)', () => {
		assert.match(sidebar, /class="sb-scrim"/);
		assert.match(sidebar, /if \(e\.key === 'Escape'\) closeDrawer\(\)/);
		assert.match(sidebar, /aria-expanded=\{drawerOpen\}/);
	});
});
