// Card-specific probe for the client next-action card.
//
// History: attempt 11 probed the whole page for a substring
// that also matched the review block's static subtitle.
// Attempt 12 scoped the probe to the card element but
// matched the literal prefix '<div class="client-action-
// card"' — and the real page styles the card in its own
// <style> block, so Svelte's scoped-CSS rendering appends
// a generated hash class to the element's class attribute
// and the bare string never appears live (the probe found
// zero containers on all three readings and failed closed,
// as designed).
//
// This version parses <div> open tags STRUCTURALLY: it
// scans tags quote-aware, parses their attributes, and
// matches 'client-action-card' as a whitespace-delimited
// class TOKEN — independent of class order and of any
// additional classes (scoped-style hashes included). A
// near-match token such as 'client-action-card-extra'
// does not match. Exactly one container is required;
// anything else fails closed. Text, type and button
// readings are scoped to that container only, so
// serialized data, scripts, and review-block content
// elsewhere in the page can neither satisfy nor defeat
// the probe.
//
// Every result carries bounded structural diagnostics:
// { matchCount } always; on success also the card's type,
// visible text and button label; on failure an explicit
// reason. No raw HTML is ever returned.

function scanOpenTags(html, name) {
	const open = `<${name}`;
	const tags = [];
	let i = 0;
	while (true) {
		const start = html.indexOf(open, i);
		if (start === -1) break;
		const next = html[start + open.length];
		if (next !== undefined && !/[\s>]/.test(next)) { i = start + open.length; continue; }
		let j = start + open.length;
		let quote = null;
		while (j < html.length) {
			const ch = html[j];
			if (quote) { if (ch === quote) quote = null; }
			else if (ch === '"' || ch === "'") quote = ch;
			else if (ch === '>') break;
			j++;
		}
		if (j >= html.length) { tags.push({ start, malformed: true }); break; }
		tags.push({ start, end: j + 1, raw: html.slice(start, j + 1) });
		i = j + 1;
	}
	return tags;
}

function parseAttrs(raw) {
	const attrs = {};
	const re = /([a-zA-Z][a-zA-Z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
	let m;
	while ((m = re.exec(raw)) !== null) attrs[m[1]] = m[2] ?? m[3] ?? '';
	return attrs;
}

function decodeEntities(s) {
	return s
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&amp;/g, '&');
}

function stripTags(s) {
	return decodeEntities(s.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}


/** Inner content of the first <name> element whose class
 * tokens include token (or any, when token is null);
 * null when absent or malformed. */
function findElement(html, name, token) {
	for (const tag of scanOpenTags(html, name)) {
		if (tag.malformed) return null;
		const attrs = parseAttrs(tag.raw);
		const tokens = (attrs.class ?? '').split(/\s+/).filter(Boolean);
		if (token !== null && !tokens.includes(token)) continue;
		const close = html.indexOf(`</${name}>`, tag.end);
		if (close === -1) return null;
		return html.slice(tag.end, close);
	}
	return null;
}

/**
 * @param {string} html - a full page's rendered HTML
 * @returns {{ ok: true, matchCount: 1, type: string, text: string, buttonLabel: string | null }
 *          | { ok: false, matchCount: number, error: string }}
 */
export function probeActionCard(html) {
	if (typeof html !== 'string' || html.length === 0) {
		return { ok: false, matchCount: 0, error: 'empty or non-string page' };
	}
	const matches = [];
	for (const tag of scanOpenTags(html, 'div')) {
		if (tag.malformed) return { ok: false, matchCount: matches.length, error: 'malformed <div> open tag (unterminated or unclosed quote)' };

		const attrs = parseAttrs(tag.raw);
		const tokens = (attrs.class ?? '').split(/\s+/).filter(Boolean);
		if (tokens.includes('client-action-card')) matches.push({ tag, attrs });
	}
	if (matches.length !== 1) {
		return { ok: false, matchCount: matches.length, error: `expected exactly one card container, found ${matches.length}` };
	}
	const { tag, attrs } = matches[0];
	const type = attrs['data-action-type'];
	if (!type) return { ok: false, matchCount: 1, error: 'card container lacks data-action-type' };
	const close = html.indexOf('</div>', tag.end);
	if (close === -1) return { ok: false, matchCount: 1, error: 'unterminated card container' };
	const inner = html.slice(tag.end, close);
	if (inner.includes('<div')) {
		return { ok: false, matchCount: 1, error: 'card contains a nested <div>; structure not as expected' };
	}
	const span = findElement(inner, 'span', 'action-text');
	if (!span) return { ok: false, matchCount: 1, error: 'card lacks its action-text span' };
	const text = stripTags(span);
	const button = findElement(inner, 'button', null);
	const buttonLabel = button === null ? null : stripTags(button);
	return { ok: true, matchCount: 1, type, text, buttonLabel };
}

/** The card is in its caught-up (silent) state. */
export function cardIsCaughtUp(probe) {
	return probe.ok && probe.type === 'caught-up' && /caught up/i.test(probe.text) && probe.buttonLabel === null;
}

/** The card is prompting for an approval review. */
export function cardPromptsApproval(probe) {
	return probe.ok && probe.type === 'approval' && probe.text.startsWith('Review and approve') && probe.buttonLabel === 'Review';
}

/** Bounded, allowlisted one-line diagnostic for a reading. */
export function cardDiagnostics(probe, httpStatus) {
	const head = `HTTP ${httpStatus}; card-token matches: ${probe.matchCount}`;
	if (!probe.ok) return `${head}; probe FAILED: ${probe.error}`;
	const text = probe.text.length > 120 ? `${probe.text.slice(0, 120)}…` : probe.text;
	return `${head}; card type=${probe.type}; text="${text}"; button=${probe.buttonLabel ?? 'none'}`;
}
