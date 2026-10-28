// Subscription access policy — the single source of truth for what a studio
// whose subscription isn't in good standing may do.
//
// Policy (decided 2026-09-29):
// - active / trialing ................. full access
// - trialing with trial_ends_at set ... a LOCAL (no-card) trial: full access
//                                       until the end date, then READ-ONLY.
//                                       Stripe trials leave trial_ends_at
//                                       NULL — Stripe owns their end.
// - past_due, within 14-day grace .... full access (Stripe is retrying)
// - past_due, grace elapsed .......... READ-ONLY: no new projects, uploads,
//                                       invoices, or client invites
// - canceled / unpaid / incomplete ... READ-ONLY immediately
// - never subscribed ................. READ-ONLY (paywall)
// - admin ............................ always full access
//
// Read-only never touches existing client work: the client portal, downloads,
// and released files keep working. Only the studio's ability to create NEW
// billable activity is gated. Clients are never punished for studio billing.

export const GRACE_PERIOD_DAYS = 14;

const FULL_ACCESS = new Set(['active', 'trialing']);
// Anything else (canceled, unpaid, incomplete, incomplete_expired, none,
// unknown, null) is read-only with no grace.

/**
 * @param {{ role?: string|null, subscription_status?: string|null, subscription_past_due_since?: string|null, trial_ends_at?: string|null }} user
 * @returns {{ allowed: boolean, status: string, daysPastDue: number|null, graceDaysLeft: number|null, message: string|null }}
 */
export function studioWriteAccess(user) {
	if (user?.role === 'admin') {
		return { allowed: true, status: user.subscription_status ?? 'active', daysPastDue: null, graceDaysLeft: null, message: null };
	}
	const status = user?.subscription_status ?? 'none';
	if (FULL_ACCESS.has(status)) {
		// Local (no-card) trial: the end date is ours to enforce. An
		// unparseable date fails open — never lock a studio out on data we
		// can't read (the past_due rule below follows the same principle).
		if (status === 'trialing' && user?.trial_ends_at) {
			const ends = new Date(user.trial_ends_at);
			if (!Number.isNaN(ends.getTime()) && Date.now() > ends.getTime()) {
				return {
					allowed: false,
					status,
					daysPastDue: null,
					graceDaysLeft: null,
					message:
						'Your 7-day trial has ended. Add your card in Settings → Billing to keep creating projects, uploading files, and issuing invoices — your existing projects and client portals are untouched.'
				};
			}
		}
		return { allowed: true, status, daysPastDue: null, graceDaysLeft: null, message: null };
	}
	if (status === 'past_due') {
		const since = user?.subscription_past_due_since ? new Date(user.subscription_past_due_since) : null;
		if (!since || Number.isNaN(since.getTime())) {
			// Migration 013 not yet applied (or edge case): fail OPEN — never
			// lock a studio out on data we can't date. Enforcement begins for
			// past_due events recorded after the migration lands.
			return { allowed: true, status, daysPastDue: null, graceDaysLeft: null, message: null };
		}
		const daysPastDue = (Date.now() - since.getTime()) / 86400000;
		if (daysPastDue <= GRACE_PERIOD_DAYS) {
			return {
				allowed: true,
				status,
				daysPastDue,
				graceDaysLeft: Math.max(0, Math.ceil(GRACE_PERIOD_DAYS - daysPastDue)),
				message: null
			};
		}
		return {
			allowed: false,
			status,
			daysPastDue,
			graceDaysLeft: 0,
			message:
				'Your subscription is past due. Update your payment method in Settings → Billing to create projects, upload files, or issue invoices.'
		};
	}
	return {
		allowed: false,
		status,
		daysPastDue: null,
		graceDaysLeft: null,
		message:
			'You need an active subscription to create projects, upload files, or issue invoices. Subscribe in Settings → Billing.'
	};
}

/**
 * Gate for studio write actions. Returns a SvelteKit `fail()`-shaped result
 * when blocked, or null when allowed. Keeps every gated action to one line.
 *
 * @param {{ role?: string|null, subscription_status?: string|null, subscription_past_due_since?: string|null, trial_ends_at?: string|null }} user
 * @param {(status: number, data: any) => any} fail
 */
export function requireStudioWriteAccess(user, fail) {
	const access = studioWriteAccess(user);
	if (!access.allowed) return fail(403, { error: access.message });
	return null;
}

/**
 * Load the subscription fields a gate needs, tolerating migration 013 not
 * being applied yet (the column select would fail). `supabase` is the
 * request-scoped, RLS-bound client; `userId` is the caller's own id.
 *
 * @param {any} supabase
 * @param {string} userId
 */
export async function loadSubscriptionProfile(supabase, userId) {
	const withColumn = await supabase
		.from('users')
		.select('subscription_status, subscription_past_due_since, trial_ends_at')
		.eq('id', userId)
		.maybeSingle();
	if (!withColumn.error) return withColumn.data;
	// Column missing (013 pending) — fall back to status alone; the policy
	// fails open on undatable past_due by design.
	const withoutColumn = await supabase
		.from('users')
		.select('subscription_status')
		.eq('id', userId)
		.maybeSingle();
	return withoutColumn.data ?? null;
}
