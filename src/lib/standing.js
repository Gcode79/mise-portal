// src/lib/standing.js
//
// Pure helpers for milestone correspondence standing (studio dashboard) and
// relative timestamps (client portal file rows). No database, no network.
//
// Standing rule (approved 2026-10-01):
//   - Green ("ok"): the milestone is settled (paid, completed, or all files
//     released), OR the client acted within the last 7 days.
//   - Red ("stale"): the milestone still awaits something AND there has been
//     no client action for 7 or more days.
// Standing is studio-side only — clients never see a "you've gone quiet"
// signal. Client action is project-level: project_activities rows carry no
// milestone_id, and "quiet" is a property of the client, not of one milestone.

export const CORRESPONDENCE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// Logged actions that count as the client engaging. Deliberately excludes
// studio-generated activity (uploads, invoices, reminders) and passive
// signals — only real client correspondence resets the clock.
export const CLIENT_CORRESPONDENCE_TYPES = new Set([
	'deliverable_approved',
	'approval_withdrawn',
	'revision_requested'
]);

/**
 * @param {string | number | null | undefined} value
 */
function toMs(value) {
	const t = new Date(/** @type {string | number} */ (value ?? 0)).getTime();
	return Number.isFinite(t) ? t : 0;
}

/**
 * A milestone is settled (always green) when it is paid, marked completed,
 * or every attached file has been released to the client.
 * @param {{ id?: string, paid_at?: string | null, status?: string, created_at?: string } | null | undefined} milestone
 * @param {Array<{ milestone_id?: string, released_at?: string | null }>} [files]
 */
export function isMilestoneSettled(milestone, files = []) {
	if (!milestone) return false;
	if (milestone.paid_at) return true;
	if (milestone.status === 'completed') return true;
	const msFiles = (files ?? []).filter((f) => f.milestone_id === milestone.id);
	return msFiles.length > 0 && msFiles.every((f) => f.released_at);
}

// Latest client correspondence timestamp (ms since epoch), 0 when none.
// Future-dated rows (clock skew) are ignored.
/**
 * @param {Array<{ action_type?: string, created_at?: string }>} [activities]
 * @param {number} [nowMs]
 */
export function latestClientActionMs(activities = [], nowMs = Date.now()) {
	let latest = 0;
	for (const a of activities ?? []) {
		if (!a || !CLIENT_CORRESPONDENCE_TYPES.has(a.action_type ?? '')) continue;
		const t = toMs(a.created_at);
		if (t > 0 && t <= nowMs && t > latest) latest = t;
	}
	return latest;
}

/**
 * @param {{ id?: string, paid_at?: string | null, status?: string, created_at?: string } | null | undefined} milestone
 * @param {Array<{ milestone_id?: string, released_at?: string | null }>} [files]
 * @param {Array<{ action_type?: string, created_at?: string }>} [activities]
 * @param {number} [nowMs]
 * @returns {'ok' | 'stale'}
 */
export function milestoneStanding(milestone, files = [], activities = [], nowMs = Date.now()) {
	if (isMilestoneSettled(milestone, files)) return 'ok';
	// No client action yet: anchor to the milestone's own creation so a
	// brand-new milestone is not red on arrival — "quiet 7+ days" requires
	// 7 days to have actually passed.
	const anchor = toMs(milestone?.created_at);
	const since = Math.max(latestClientActionMs(activities, nowMs), anchor);
	if (since <= 0) return 'ok'; // no usable timestamps at all — never claim stale
	return nowMs - since >= CORRESPONDENCE_WINDOW_MS ? 'stale' : 'ok';
}

// Relative "Sent yesterday" timestamps for the Acme-card file rows.
/**
 * @param {string | null | undefined} iso
 * @param {number} [nowMs]
 */
export function timeAgo(iso, nowMs = Date.now()) {
	if (!iso) return '';
	const t = toMs(iso);
	if (!t || t > nowMs) return '';
	const mins = Math.floor((nowMs - t) / 60000);
	if (mins < 1) return 'just now';
	if (mins < 60) return `${mins}m ago`;
	const hrs = Math.floor(mins / 60);
	if (hrs < 24) return `${hrs}h ago`;
	const days = Math.floor(hrs / 24);
	if (days === 1) return 'yesterday';
	if (days < 7) return `${days} days ago`;
	if (days < 30) {
		const w = Math.floor(days / 7);
		return w === 1 ? 'last week' : `${w} weeks ago`;
	}
	return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
