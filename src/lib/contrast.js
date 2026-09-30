// src/lib/contrast.js
//
// Contrast-safe ink color for studio brand surfaces. Studios can pick any
// brand color, so hardcoding white (or dark) text on brand-colored
// backgrounds breaks readability for light (or dark) brands. Pick the ink
// by relative luminance instead.

/**
 * Return a readable text color for a brand-colored background.
 * @param {string | null | undefined} hex - CSS hex color (#rgb or #rrggbb).
 * @returns '#06121f' on light brands, '#fff' on dark/unparseable ones.
 */
export function inkForBrand(hex) {
	const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((hex || '').trim());
	if (!m) return '#fff';
	let h = m[1];
	if (h.length === 3) h = h.split('').map((c) => c + c).join('');
	const r = parseInt(h.slice(0, 2), 16) / 255;
	const g = parseInt(h.slice(2, 4), 16) / 255;
	const b = parseInt(h.slice(4, 6), 16) / 255;
	const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
	return lum > 0.45 ? '#06121f' : '#fff';
}
