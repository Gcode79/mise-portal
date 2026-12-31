// src/lib/track.js
//
// Product-funnel analytics (Premium V2 B4 — INSTRUMENTATION.md §2.3).
// A tiny wrapper over the already-loaded Umami script's custom events:
// client-side intent/UX events only (prd_ family). Money truth stays
// server-side, derived from webhook-written state — nothing here is a
// money event. Properties carry ids and plan keys only: no emails, no
// names, no free text, and never an error message.
//
// No-ops silently when window.umami is absent (ad-blocked, local dev,
// SSR) — analytics must never break the product.

/**
 * @param {string} event taxonomy event name (prd_*)
 * @param {Record<string, string | number | boolean>} [props]
 */
export function track(event, props) {
	if (typeof window === 'undefined') return;
	try {
		const umami = /** @type {any} */ (window).umami;
		if (umami && typeof umami.track === 'function') {
			umami.track(event, props);
		}
	} catch {
		// A blocked or broken analytics script is not a product error.
	}
}
