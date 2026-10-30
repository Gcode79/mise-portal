// src/lib/brandColor.js
//
// One rule for project brand colors, shared by every form that writes
// one (W1-2, 2026-10-29). Pure and import-free — safe in server code
// and directly unit-testable.
//
// The defect this closes: the create/edit forms offered ONLY a native
// color picker and the actions silently fell back to '#171717' — a
// brand hex you could not type could not be set exactly, and a missing
// or unusable value became the near-black default without a word.
// The house pattern already existed on /settings (picker + typeable
// text field, text authoritative, #RRGGBB validated server-side); this
// module is that rule, extracted so all four write paths share it.
//
// Contract: forms render BOTH inputs bound to one value — the picker
// (name="brand_color") and the text field (name="brand_color_text").
// The text field is authoritative when non-empty (it is the one a
// human typed); empty text falls back to the picker; both empty falls
// back to the caller's default. An invalid candidate is an ERROR, never
// a silent default — the caller fails the form visibly.

export const BRAND_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
export const BRAND_COLOR_ERROR = 'Invalid brand color format — use #RRGGBB.';

/**
 * @param {FormData} formData
 * @param {string} fallback used when neither field carries a value
 * @returns {{ color: string, error?: undefined } | { color?: undefined, error: string }}
 */
export function resolveBrandColor(formData, fallback) {
	const text = (formData.get('brand_color_text') || '').toString().trim();
	const picked = (formData.get('brand_color') || '').toString().trim();
	const candidate = text || picked || fallback;
	if (!BRAND_COLOR_RE.test(candidate)) return { error: BRAND_COLOR_ERROR };
	return { color: candidate };
}
