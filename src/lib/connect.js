// src/lib/connect.js
//
// SERVER-ONLY. Stripe Connect Express onboarding for studios.
//
// Money model: the studio is the merchant of record on their own Connect
// account. Client invoice payments are destination charges created on the
// platform account, with the funds routed to the studio's Connect account via
// transfer_data.destination and the platform take as application_fee_amount.
// Direct charges (stripeAccount) are blocked by Stripe for new platforms.
// Mise never holds client money.
//
// Never import from client code: this module constructs the Stripe client
// from the platform secret key.
import { getStripe } from '$lib/stripeMode.js';
import { serverEnv } from '$lib/serverEnv.js';
import { errorText } from '$lib/log.js';

/** Platform Stripe client (secret key). Throws when billing is unconfigured. */
export function platformStripe() {
	const { env } = serverEnv();
	if (!env.STRIPE_SECRET_KEY) {
		throw new Error('Billing is not configured yet (STRIPE_SECRET_KEY).');
	}
	return getStripe();
}

/**
 * Load the agency's Connect fields by immutable user id (never by
 * email: the stored email is inserted as-is at signup, so an
 * exact-match email lookup can miss on case/format and report a
 * connected agency as not connected). Returns null when there is no
 * id or no row — callers treat that as "not connected".
 * @param {any} admin
 * @param {string | undefined} userId
 */
export async function getConnectState(admin, userId) {
	if (!userId) return null;
	const { data, error } = await admin
		.from('users')
		.select('id, email, stripe_connect_account_id, stripe_connect_onboarded')
		.eq('id', userId)
		.maybeSingle();
	if (error) { console.error('connect state lookup failed:', errorText(error)); throw new Error('connect state lookup failed.'); }
	return data ?? null;
}

/**
 * True when a Stripe error means "this account id is gone" (deleted from the
 * Dashboard, or never existed). Anything else (auth, network, rate limit)
 * must propagate — recreating on a transient failure would orphan a live
 * account and mint duplicates.
 * @param {any} err
 */
function isAccountGoneError(err) {
	const status = err?.statusCode ?? err?.raw?.statusCode;
	if (status === 404) return true;
	const msg = `${err?.message ?? ''} ${err?.raw?.message ?? ''}`.toLowerCase();
	return msg.includes('no such account') || msg.includes('does not exist');
}

/**
 * Decide whether a stored Connect account id can still be trusted.
 * @param {{ retrieve: (id: string) => Promise<unknown> }} stripeAccounts e.g. stripe.accounts
 * @param {string} storedId
 * @returns {Promise<string | null>} the id when Stripe confirms it exists, else null (recreate)
 */
export async function resolveStoredConnectAccount(stripeAccounts, storedId) {
	try {
		await stripeAccounts.retrieve(storedId);
		return storedId;
	} catch (err) {
		if (!isAccountGoneError(err)) throw err;
		return null;
	}
}

/**
 * Ensure the agency has a Connect Express account; create one when missing.
 * The account id is stored on the user row. Safe to call repeatedly.
 *
 * A stored id is verified against Stripe before use: if the account was
 * deleted from the Dashboard after it was saved, we recreate instead of
 * letting every onboarding attempt 500 on a dead id.
 *
 * @param {{ admin: any, agency: any }} args
 * @returns {Promise<string>} the Connect account id
 */
export async function ensureConnectAccount({ admin, agency }) {
	const stripe = platformStripe();

	let accountId = null;
	if (agency.stripe_connect_account_id) {
		accountId = await resolveStoredConnectAccount(stripe.accounts, agency.stripe_connect_account_id);
		if (!accountId) {
			console.warn(
				'stored Connect account no longer exists, recreating:',
				agency.stripe_connect_account_id
			);
		}
	}

	if (!accountId) {
		const account = await stripe.accounts.create({
			type: 'express',
			email: agency.email,
			metadata: { mise_user_id: agency.id }
		});

		const { error } = await admin
			.from('users')
			.update({ stripe_connect_account_id: account.id })
			.eq('id', agency.id);
		if (error) { console.error('could not save Connect account:', errorText(error)); throw new Error('could not save Connect account.'); }
		accountId = account.id;
	}

	return accountId;
}

/**
 * Build a fresh onboarding (or re-onboarding) link for a Connect account.
 * @param {string} accountId
 * @param {string} origin e.g. https://miseportal.com
 */
export function createOnboardingLink(accountId, origin) {
	const stripe = platformStripe();
	return stripe.accountLinks.create({
		account: accountId,
		refresh_url: `${origin}/api/connect/refresh`,
		return_url: `${origin}/api/connect/return`,
		type: 'account_onboarding'
	});
}

/**
 * Refresh the onboarded flag from Stripe's live account state.
 * @param {{ admin: any, agencyId: string, accountId: string }} args
 * @returns {Promise<boolean>} charges_enabled
 */
export async function refreshOnboardedFlag({ admin, agencyId, accountId }) {
	const stripe = platformStripe();
	const account = await stripe.accounts.retrieve(accountId);
	const enabled = account.charges_enabled === true;
	const { error } = await admin
		.from('users')
		.update({ stripe_connect_onboarded: enabled })
		.eq('id', agencyId);
	if (error) { console.error('could not save onboarding state:', errorText(error)); throw new Error('could not save onboarding state.'); }
	return enabled;
}
