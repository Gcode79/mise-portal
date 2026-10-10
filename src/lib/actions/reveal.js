// src/lib/actions/reveal.js
//
// The landing page's one reveal primitive (motion treatment 2026-10-09).
// Fade only — no slide, no scale. Slow (900ms) with a soft landing.
// Fires once when ~15% of the element enters the viewport.
//
// The `rv` class is added by the action (not in markup) so content stays
// visible when JS is disabled or the observer never fires.

/** @param {HTMLElement} node @param {{ delay?: number }} [opts] */
export function reveal(node, { delay = 0 } = {}) {
	node.classList.add('rv');
	if (delay > 0) node.style.setProperty('--rv-delay', `${delay}ms`);

	if (typeof IntersectionObserver === 'undefined') {
		node.classList.add('rv-in');
		return {};
	}

	const io = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting) {
					node.classList.add('rv-in');
					io.disconnect();
				}
			}
		},
		{ threshold: 0.15 }
	);
	io.observe(node);

	return {
		destroy() {
			io.disconnect();
		}
	};
}
