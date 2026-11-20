// src/lib/subscriberPulse.js
//
// Pure computation for Subscriber Pulse (spec: pulse-v1-spec.md,
// ratified 2026-11-19): per-subscriber inactivity scoring, nudge
// due-ness, milestone resolution, dunning cross-suppression, and
// exclusion predicates for subscribing studio accounts
// (public.users rows with role = 'agency').
//
// This module is PURE — no I/O, no Supabase, no email. The sweep
// endpoint (deploy phase) loads rows, calls these functions, and
// performs the writes/sends itself. `now` is injected everywhere
// time matters, so every rule is deterministic under test (the
// src/lib/pulse.js pattern). NOTE: src/lib/pulse.js is a different
// feature (the admin's aggregate business metrics) — no shared code.

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Throttle window for the hooks.server.js activity touch (§2). */
export const TOUCH_WINDOW_MS = 60 * 60 * 1000;

/** Inactivity marks, in days (§4). */
export const MARKS = [3, 5, 7];

/** @type {Record<number, string>} mark (days) -> nudge_key */
export const MARK_KEYS = { 3: 'day3', 5: 'day5', 7: 'day7' };

/** Watermark ladder, lowest to highest (§3/§5). */
export const WATERMARKS = ['none', 'day3', 'day5', 'day7'];

/** Rolling weekly send cap per account (§5 step 5, §8). */
export const WEEKLY_CAP = 2;

/** @param {string | Date} d @returns {number} epoch ms */
const t = (d) => new Date(d).getTime();

/**
 * §2 throttle decision: should the hook write last_active_at now?
 * A null stored value (never observed) always touches; otherwise the
 * stored value must be MORE than the window old — exactly one window
 * old is not a touch.
 *
 * @param {string | Date | null | undefined} lastActiveAt
 * @param {Date} now
 * @param {number} [windowMs]
 * @returns {boolean}
 */
export function shouldTouchActivity(lastActiveAt, now, windowMs = TOUCH_WINDOW_MS) {
	if (lastActiveAt == null) return true;
	return now.getTime() - t(lastActiveAt) > windowMs;
}

/**
 * Whole days between last_active_at and now (§2):
 * floor((now − last_active_at) / 24h). Null when the account has
 * never been observed (the sweep measures from the launch-clock
 * backfilled value, never from created_at).
 *
 * @param {string | Date | null | undefined} lastActiveAt
 * @param {Date} now
 * @returns {number | null}
 */
export function daysInactiveFor(lastActiveAt, now) {
	if (lastActiveAt == null) return null;
	return Math.floor((now.getTime() - t(lastActiveAt)) / DAY_MS);
}

/**
 * Health tier for a days-inactive count (§4). One rule for trials
 * and paid accounts alike — trial state changes copy, never math.
 *
 * @param {number | null} daysInactive
 * @returns {'active' | 'slipping' | 'inactive' | null}
 */
export function tierFor(daysInactive) {
	if (daysInactive == null) return null;
	if (daysInactive >= 7) return 'inactive';
	if (daysInactive >= 3) return 'slipping';
	return 'active';
}

/**
 * The highest mark (in days) a days-inactive count has reached.
 *
 * @param {number | null} daysInactive
 * @returns {3 | 5 | 7 | null}
 */
export function highestMarkFor(daysInactive) {
	if (daysInactive == null) return null;
	if (daysInactive >= 7) return 7;
	if (daysInactive >= 5) return 5;
	if (daysInactive >= 3) return 3;
	return null;
}

/**
 * Position of a watermark on the ladder (none = 0 … day7 = 3).
 *
 * @param {string} watermark
 * @returns {number}
 */
export function watermarkRank(watermark) {
	const i = WATERMARKS.indexOf(watermark);
	return i === -1 ? 0 : i;
}

/**
 * The watermark after a send: it advances to the sent mark and
 * NEVER moves backward within an episode (§5).
 *
 * @param {string} current
 * @param {string} sentKey 'day3' | 'day5' | 'day7'
 * @returns {string}
 */
export function advancedWatermark(current, sentKey) {
	return watermarkRank(sentKey) > watermarkRank(current) ? sentKey : current;
}

/**
 * The idempotency anchor for one nudge (§3/§5): the same string the
 * log's UNIQUE (agency_id, nudge_key, streak_started_at) enforces.
 * Same account + mark + streak start always yields the same key; a
 * new streak (different streak start) yields a different one.
 *
 * @param {string} agencyId
 * @param {string} nudgeKey 'day3' | 'day5' | 'day7'
 * @param {string | Date} streakStartedAt the last_active_at the streak is measured from
 * @returns {string}
 */
export function nudgeLogKey(agencyId, nudgeKey, streakStartedAt) {
	return `${agencyId}|${nudgeKey}|${new Date(streakStartedAt).toISOString()}`;
}

/**
 * Due-ness (§5 step 4): the single mark due for an account, or null.
 * Only the HIGHEST reached mark can be due — lower marks are dead
 * once a higher mark is sent. Both gates must say "not sent": the
 * watermark (cheap) and the log's sent keys for this streak
 * (truthful — a log row blocks a re-send even when a crash left the
 * watermark behind).
 *
 * @param {{
 *   daysInactive: number | null,
 *   watermark: string,
 *   sentKeys: Array<string> | Set<string>
 * }} input sentKeys = nudge_keys already logged for THIS streak
 * @returns {'day3' | 'day5' | 'day7' | null}
 */
export function dueMarkFor({ daysInactive, watermark, sentKeys }) {
	const mark = highestMarkFor(daysInactive);
	if (mark == null) return null;
	const key = MARK_KEYS[mark];
	if (watermarkRank(watermark) >= watermarkRank(key)) return null;
	const sent = sentKeys instanceof Set ? sentKeys : new Set(sentKeys ?? []);
	if (sent.has(key)) return null;
	return /** @type {'day3' | 'day5' | 'day7'} */ (key);
}

/**
 * Episode check (§5 step 2): the watermark belongs to the episode
 * named by episodeStartedAt. When last_active_at has advanced past
 * it, the account was active since — open a fresh cycle (episode =
 * the new last_active_at, watermark back to 'none'). This is the
 * ONLY moment a watermark resets.
 *
 * @param {{
 *   lastActiveAt: string | Date | null | undefined,
 *   episodeStartedAt: string | Date | null | undefined,
 *   watermark: string
 * }} input
 * @returns {{ reset: boolean, episodeStartedAt: string | null, watermark: string }}
 */
export function episodeStateFor({ lastActiveAt, episodeStartedAt, watermark }) {
	if (lastActiveAt == null) {
		return { reset: false, episodeStartedAt: episodeStartedAt ? new Date(episodeStartedAt).toISOString() : null, watermark };
	}
	const lastIso = new Date(lastActiveAt).toISOString();
	if (episodeStartedAt == null || new Date(episodeStartedAt).toISOString() !== lastIso) {
		return { reset: true, episodeStartedAt: lastIso, watermark: 'none' };
	}
	return { reset: false, episodeStartedAt: lastIso, watermark };
}

/**
 * Weekly cap (§5 step 5): true when the account already has CAP or
 * more sends inside the rolling 7 days before now. Counts across
 * episode boundaries — the brake on adjacent-episode mail bursts.
 *
 * @param {Array<string | Date>} sentAts send timestamps (any episodes)
 * @param {Date} now
 * @param {number} [cap]
 * @returns {boolean}
 */
export function weeklyCapReached(sentAts, now, cap = WEEKLY_CAP) {
	const since = now.getTime() - 7 * DAY_MS;
	const count = (sentAts ?? []).filter((s) => t(s) > since && t(s) <= now.getTime()).length;
	return count >= cap;
}

/**
 * Milestone resolution (§2/§7), in ladder order. Inputs are the
 * stored-form existence checks, evaluated fresh at send time:
 * hasProject = any projects row owned by the account (archived
 * counts); hasVaultLock = any vault_upload activity on an owned
 * project; hasClientShare = any project_invites row on an owned
 * project (a later-revoked invite still counts — the milestone is
 * the studio's act of generating the share).
 *
 * @param {{ hasProject: boolean, hasVaultLock: boolean, hasClientShare: boolean }} state
 * @returns {'first_project' | 'first_vault_lock' | 'first_client_share' | 'dashboard'}
 */
export function milestoneFor({ hasProject, hasVaultLock, hasClientShare }) {
	if (!hasProject) return 'first_project';
	if (!hasVaultLock) return 'first_vault_lock';
	if (!hasClientShare) return 'first_client_share';
	return 'dashboard';
}

/**
 * Dunning cross-suppression (§6), evaluated on FRESH state at send
 * time. Pulse sends nothing while either arm reads true:
 * - a client invoice is 'overdue', or 'sent' past due — where a
 *   NULL due_at counts as due immediately (the dunning sweep's own
 *   past-due definition);
 * - the account's own subscription_status is 'past_due' or 'unpaid'.
 *
 * @param {{
 *   invoices: Array<{ status: string, due_at?: string | Date | null }>,
 *   subscriptionStatus: string | null | undefined,
 *   now: Date
 * }} input
 * @returns {'delinquent_invoice' | 'delinquent_subscription' | null} the suppressing reason, or null
 */
export function dunningSuppressionFor({ invoices, subscriptionStatus, now }) {
	for (const inv of invoices ?? []) {
		if (inv.status === 'overdue') return 'delinquent_invoice';
		if (inv.status === 'sent' && (inv.due_at == null || t(inv.due_at) < now.getTime())) {
			return 'delinquent_invoice';
		}
	}
	if (subscriptionStatus === 'past_due' || subscriptionStatus === 'unpaid') {
		return 'delinquent_subscription';
	}
	return null;
}

/**
 * @param {Parameters<typeof dunningSuppressionFor>[0]} input
 * @returns {boolean}
 */
export function isSuppressedByDunning(input) {
	return dunningSuppressionFor(input) !== null;
}

/**
 * Exclusion predicate (§8): accounts that are never evaluated at
 * all — wrong role (client guests, platform admins), controlled
 * test accounts, opt-outs, soft-deleted/suspended rows, and emails
 * on the pulse_exclusions list (matched on lower(trim(email))
 * against the stored lowercased addresses).
 *
 * @param {{
 *   role: string | null | undefined,
 *   email: string | null | undefined,
 *   isTest?: boolean | null,
 *   optOut?: boolean | null,
 *   deletedAt?: string | Date | null,
 *   suspendedAt?: string | Date | null
 * }} account
 * @param {Array<string> | Set<string>} exclusions stored (lowercased) exclusion emails
 * @returns {'role' | 'test' | 'opt_out' | 'deleted' | 'suspended' | 'excluded_email' | null}
 */
export function exclusionReasonFor(account, exclusions) {
	if (account.role !== 'agency') return 'role';
	if (account.isTest) return 'test';
	if (account.optOut) return 'opt_out';
	if (account.deletedAt) return 'deleted';
	if (account.suspendedAt) return 'suspended';
	const email = (account.email ?? '').trim().toLowerCase();
	const list = exclusions instanceof Set ? exclusions : new Set(exclusions ?? []);
	if (email && list.has(email)) return 'excluded_email';
	return null;
}

/**
 * @param {Parameters<typeof exclusionReasonFor>[0]} account
 * @param {Parameters<typeof exclusionReasonFor>[1]} exclusions
 * @returns {boolean}
 */
export function isExcluded(account, exclusions) {
	return exclusionReasonFor(account, exclusions) !== null;
}

/**
 * Copy variant selection (§4/§7). Trial state changes copy, never
 * tier math:
 * - local trial (trialing with a stored trial_ends_at): day-5 mark
 *   gets the 'trial' variant; the day-7 mark gets 'trial_ending'.
 * - Stripe-managed trial (trial_ends_at NULL — end date not stored
 *   locally, never invented): standard copy at every mark.
 * - paid / anything else: standard copy.
 *
 * @param {{
 *   subscriptionStatus: string | null | undefined,
 *   trialEndsAt?: string | Date | null
 * }} account
 * @param {string} markKey 'day3' | 'day5' | 'day7'
 * @returns {'standard' | 'trial' | 'trial_ending'}
 */
export function copyVariantFor(account, markKey) {
	const isLocalTrial = account.subscriptionStatus === 'trialing' && account.trialEndsAt != null;
	if (!isLocalTrial) return 'standard';
	if (markKey === 'day5') return 'trial';
	if (markKey === 'day7') return 'trial_ending';
	return 'standard';
}
