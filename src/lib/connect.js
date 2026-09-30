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
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';

/** Platform Stripe client (secret key). Throws when billing is unconfigured. */
export function platformStripe() {
	const { env } = serverEnv();
	if (!env.STRIPE_SECRET_KEY) {
		throw new Error('Billing is not configured yet (STRIPE_SECRET_KEY).');
	}
	return new Stripe(env.STRIPE_SECRET_KEY);
}

/**
 * Load the agency's Connect fields. Returns null when there is no email or
 * no row — callers treat that as "not connected".
 * @param {any} admin
 * @param {string | undefined} email
 */
export async function getConnectState(admin, email) {
	if (!email) return null;
	const { data, error } = await admin
		.from('users')
		.select('id, email, stripe_connect_account_id, stripe_connect_onboarded')
		.eq('email', email)
		.maybeSingle();
	if (error) throw new Error(`connect state lookup failed: ${error.message}`);
	return data ?? null;
}

/**
 * Ensure the agency has a Connect Express account; create one when missing.
 * The account id is stored on the user row. Safe to call repeatedly.
 *
 * @param {{ admin: any, agency: any }} args
 * @returns {Promise<string>} the Connect account id
 */
export async function ensureConnectAccount({ admin, agency }) {
	if (agency.stripe_connect_account_id) return agency.stripe_connect_account_id;

	const stripe = platformStripe();
	const account = await stripe.accounts.create({
		type: 'express',
		email: agency.email,
		metadata: { mise_user_id: agency.id }
	});

	const { error } = await admin
		.from('users')
		.update({ stripe_connect_account_id: account.id })
		.eq('id', agency.id);
	if (error) throw new Error(`could not save Connect account: ${error.message}`);

	return account.id;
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
	if (error) throw new Error(`could not save onboarding state: ${error.message}`);
	return enabled;
}
