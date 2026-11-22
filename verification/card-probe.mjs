// Card-specific probe for the client next-action card.
//
// Attempt 11's revised V1.7 probed the whole page for the
// substring 'Review and approve' — which also matches the
// review block's static subtitle ("Review and approve your
// studio's latest asset."), so its absence legs were
// unsatisfiable whenever the approvals section rendered.
// This probe inspects ONLY the rendered card element:
//
//   <div class="client-action-card" data-action-type="...">
//     <span class="action-text">...</span>
//     [<button ...>Review</button>]
//   </div>
//
// It fails closed: anything other than exactly one card
// container, a card containing a nested <div>, a missing
// action-text span, or malformed attributes returns
// { ok: false } — never a guessed reading. Serialized page
// data, scripts, and review-block content outside the card
// cannot satisfy or defeat it.

const OPEN = '<div class="client-action-card"';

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

/**
 * @param {string} html - a full page's rendered HTML
 * @returns {{ ok: true, type: string, text: string, buttonLabel: string | null }
 *          | { ok: false, error: string }}
 */
export function probeActionCard(html) {
	if (typeof html !== 'string' || html.length === 0) {
		return { ok: false, error: 'empty or non-string page' };
	}
	const starts = [];
	let i = html.indexOf(OPEN);
	while (i !== -1) {
		starts.push(i);
		i = html.indexOf(OPEN, i + OPEN.length);
	}
	if (starts.length !== 1) {
		return { ok: false, error: `expected exactly one card container, found ${starts.length}` };
	}
	const start = starts[0];
	const openEnd = html.indexOf('>', start);
	if (openEnd === -1) return { ok: false, error: 'unterminated card open tag' };
	const openTag = html.slice(start, openEnd + 1);
	const typeMatch = /data-action-type="([^"]+)"/.exec(openTag);
	if (!typeMatch) return { ok: false, error: 'card container lacks data-action-type' };
	const close = html.indexOf('</div>', openEnd);
	if (close === -1) return { ok: false, error: 'unterminated card container' };
	const inner = html.slice(openEnd + 1, close);
	if (inner.includes('<div')) {
		return { ok: false, error: 'card contains a nested <div>; structure not as expected' };
	}
	const textMatch = /<span class="action-text">([\s\S]*?)<\/span>/.exec(inner);
	if (!textMatch) return { ok: false, error: 'card lacks its action-text span' };
	const text = stripTags(textMatch[1]);
	const buttonMatch = /<button[^>]*>([\s\S]*?)<\/button>/.exec(inner);
	const buttonLabel = buttonMatch ? stripTags(buttonMatch[1]) : null;
	return { ok: true, type: typeMatch[1], text, buttonLabel };
}

/** The card is in its caught-up (silent) state. */
export function cardIsCaughtUp(probe) {
	return probe.ok && probe.type === 'caught-up' && /caught up/i.test(probe.text) && probe.buttonLabel === null;
}

/** The card is prompting for an approval review. */
export function cardPromptsApproval(probe) {
	return probe.ok && probe.type === 'approval' && probe.text.startsWith('Review and approve') && probe.buttonLabel === 'Review';
}
