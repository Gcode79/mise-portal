// src/lib/slideover.js
//
// Pure, framework-free decision logic for the site-wide slide-over.
// (Svelte runes in slideover.svelte.js can't run under node:test, so the
// branchy part lives here and is unit-tested.)
//
// A link opens in the slide-over panel only when ALL of these hold:
// - href is a same-origin relative URL: starts with "/" but not "//".
//   Absolute URLs, protocol-relative URLs, mailto:, and friends navigate
//   normally.
// - The link has no `download` attribute (downloads are never panelized).
// - The click is a plain left-click with no modifier keys, so cmd/ctrl-click
//   and middle-click keep their native new-tab behavior.
// - The event wasn't already default-prevented by another handler.

/** @param {unknown} href */
export function isPanelableHref(href) {
	return typeof href === 'string' && href.startsWith('/') && !href.startsWith('//');
}

/**
 * @param {{ button?: number, metaKey?: boolean, ctrlKey?: boolean, shiftKey?: boolean, altKey?: boolean, defaultPrevented?: boolean }} event
 * @param {{ href?: unknown, hasDownload?: boolean }} node
 */
export function shouldPanelizeClick(event, node) {
	if (event.defaultPrevented) return false;
	if ((event.button ?? 0) !== 0) return false;
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
	if (node.hasDownload) return false;
	return isPanelableHref(node.href);
}

// ---------------------------------------------------------------------------
// In-panel navigation history.
//
// The panel is a same-origin iframe, so links inside it navigate the frame —
// without a history the user can wander from e.g. Terms all the way to the
// landing page with no way back but closing. The stack holds { url, title }
// entries; the panel chrome (back arrow, "Open in new tab", title) follows
// the last entry so it always describes what is actually shown.
// ---------------------------------------------------------------------------

/**
 * Compare panel URLs ignoring relative-vs-absolute form. The store opens
 * with a relative href ("/privacy") but the iframe reports an absolute one
 * ("https://miseportal.com/privacy") — without this, the initial load
 * would push a duplicate history entry.
 * @param {string} a
 * @param {string} b
 * @param {string | undefined} base e.g. window.location.origin
 */
export function samePanelUrl(a, b, base) {
	try {
		return new URL(a, base).href === new URL(b, base).href;
	} catch {
		return a === b;
	}
}

/**
 * Push a navigation entry; returns the original stack (same reference)
 * when the URL matches the current entry — initial load, reloads, and
 * back-navigations must not grow the stack.
 * @param {Array<{ url: string, title: string }>} stack
 * @param {string} url
 * @param {string} title
 * @param {string | undefined} base
 */
export function pushPanelHistory(stack, url, title, base) {
	const list = Array.isArray(stack) ? stack : [];
	const last = list[list.length - 1];
	if (last && samePanelUrl(last.url, url, base)) return list;
	return [...list, { url, title }];
}

/**
 * Go back one entry. Returns null when there is nowhere to go back to.
 * @param {Array<{ url: string, title: string }>} stack
 * @returns {{ stack: Array<{ url: string, title: string }>, current: { url: string, title: string } } | null}
 */
export function popPanelHistory(stack) {
	const list = Array.isArray(stack) ? stack : [];
	if (list.length <= 1) return null;
	const next = list.slice(0, -1);
	return { stack: next, current: next[next.length - 1] };
}

// ---------------------------------------------------------------------------
// Breakout rule (contract rule 2).
//
// The panel is a layer, never a browser: a click inside the frame that
// targets a primary surface closes the panel and navigates the page
// beneath instead of rendering the landing page inside a drawer. Related
// content (docs cross-links, nested resource pages) navigates inside the
// panel with the back arrow above.
// ---------------------------------------------------------------------------

/** Primary surfaces: the app's front doors. Exact matches only. */
const BREAKOUT_PATHS = new Set(['/', '/login', '/signup', '/dashboard']);

/**
 * @param {string} pathname e.g. "/login" — never a full URL
 */
export function isBreakoutPath(pathname) {
	return typeof pathname === 'string' && BREAKOUT_PATHS.has(pathname);
}
