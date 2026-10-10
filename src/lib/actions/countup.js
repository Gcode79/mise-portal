// src/lib/actions/countup.js
//
// Soft count-up for anchor figures (pricing, founding 3% — motion treatment
// 2026-10-09). Counts 0 → target over 800ms with an ease-out, once, when the
// element scrolls into view. The final text is written into the element, so
// format the target with a formatter: use:countup={{ value: 29, format: (n) => `$${n}` }}.

/** @param {HTMLElement} node @param {{ value?: number, format?: (n: number) => string, duration?: number }} [opts] */
export function countup(node, { value = 0, format = (n) => String(n), duration = 800 } = {}) {
	let raf = 0;
	let done = false;

	/** @param {number} n */
	const render = (n) => {
		node.textContent = format(Math.round(n));
	};

	// Static final value until (and if) the animation runs — no-JS safe.
	render(value);

	const run = () => {
		if (done) return;
		done = true;
		const start = performance.now();
		/** @param {number} now */
		const tick = (now) => {
			const t = Math.min(1, (now - start) / duration);
			// easeOutCubic — fast start, soft landing.
			const eased = 1 - Math.pow(1 - t, 3);
			render(value * eased);
			if (t < 1) raf = requestAnimationFrame(tick);
			else render(value);
		};
		raf = requestAnimationFrame(tick);
	};

	if (typeof IntersectionObserver === 'undefined') return {};

	const io = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting) {
					run();
					io.disconnect();
				}
			}
		},
		{ threshold: 0.4 }
	);
	io.observe(node);

	return {
		destroy() {
			io.disconnect();
			cancelAnimationFrame(raf);
		}
	};
}
