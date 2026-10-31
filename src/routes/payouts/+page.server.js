// GET /payouts — the studio's Payouts view (W2-3): money clients paid
// the STUDIO, moving through the studio's own Stripe Connect
// (Express) account to the studio's bank.
//
// This is the Payouts side of the Billing/Payouts split, and the
// split is enforced by construction: this page reads ONLY the
// connected account (balance + payouts, via the platform key with
// the Stripe-Account header). What the studio pays Mise (its
// subscription) is never read here — that is Billing, in Settings.
//
// Why an API mirror and not Stripe's embedded Payouts component:
// the component exists and fits Express accounts, but mounting it
// needs two facts this codebase cannot prove — the publishable key
// actually set in production, and embedded components enabled on
// the platform's Connect settings. An unverifiable render path on
// the money surface fails the bar; the mirror reads the same Stripe
// API the component itself reads, so the numbers are Stripe's
// numbers either way. The evaluation and the swap path are recorded
// in the goal files (w2-3-payout-evaluation-20261030).
//
// States are honest, per the acceptance: no connected account → the
// connect prompt, not an empty table; onboarding incomplete → the
// finish-setup prompt; payouts not enabled on the account → that
// fact, plainly; a failed Stripe read → a load-failed note for that
// section, never a fabricated zero.

import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { platformStripe } from '$lib/connect.js';
import { balanceByCurrency, summarizePayouts, payoutScheduleLabel } from '$lib/payouts.js';
import { takeRateBpsForAgency } from '$lib/billing.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals }) {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Payouts are for studio accounts.');

	const admin = getAdminClient();
	const { data: me } = await admin
		.from('users')
		.select('stripe_connect_account_id, stripe_connect_onboarded, is_founding, founding_take_rate_bps, plan')
		.eq('id', user.id)
		.maybeSingle();

	const accountId = me?.stripe_connect_account_id ?? null;
	if (!accountId) return { state: 'not_connected' };
	if (!me?.stripe_connect_onboarded) return { state: 'not_onboarded' };

	const stripe = platformStripe();
	const opts = { stripeAccount: accountId };

	/** @type {any} */
	let account = null;
	try {
		account = await stripe.accounts.retrieve(accountId);
	} catch (e) {
		console.error('payouts: account retrieve failed:', /** @type {any} */ (e)?.message ?? e);
		return { state: 'load_failed' };
	}
	if (account.payouts_enabled !== true) return { state: 'payouts_disabled', scheduleLabel: payoutScheduleLabel(account) };

	const [balanceRes, payoutsRes] = await Promise.allSettled([
		stripe.balance.retrieve({}, opts),
		stripe.payouts.list({ limit: 50 }, opts)
	]);

	return {
		state: 'ready',
		takeRateBps: takeRateBpsForAgency(me),
		scheduleLabel: payoutScheduleLabel(account),
		balance: balanceRes.status === 'fulfilled' ? balanceByCurrency(balanceRes.value) : null,
		payouts: payoutsRes.status === 'fulfilled' ? summarizePayouts(payoutsRes.value.data ?? []) : null
	};
}
