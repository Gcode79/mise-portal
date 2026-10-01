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
