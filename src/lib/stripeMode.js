// Stripe mode crossover enforcement (standing control, 2026-12-05).
//
// Every environment DECLARES its Stripe mode (STRIPE_MODE = "live" or
// "test", set in that environment's wrangler vars). This module is the
// ONLY place a Stripe client is constructed, and construction refuses
// — before any Stripe call exists — when the configured secret key's
// mode disagrees with the declared mode, or when no mode is declared.
// A staging deployment accidentally given a live key cannot construct
// a client at all; a production deployment given a test key likewise.
//
// Webhook handlers additionally assert each verified event's livemode
// against the declared mode before any processing (assertEventMode),
// and the publishable key is only served when its mode pairs with the
// declared mode (publishableKeyForMode).
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { assertEnvironmentConsistency } from '$lib/envConsistency.js';

/** @param {Record<string, any>} env @returns {'live'|'test'|null} */
export function declaredStripeMode(env) {
	const mode = String((env && env.STRIPE_MODE) || '').trim().toLowerCase();
	return mode === 'live' || mode === 'test' ? mode : null;
}

/** @param {unknown} secretKey @returns {'live'|'test'|null} */
export function keyMode(secretKey) {
	if (typeof secretKey !== 'string') return null;
	if (secretKey.startsWith('sk_live_') || secretKey.startsWith('rk_live_')) return 'live';
	if (secretKey.startsWith('sk_test_') || secretKey.startsWith('rk_test_')) return 'test';
	return null;
}

/** @param {Record<string, any>} env @param {unknown} secretKey @returns {'live'|'test'} */
export function assertKeyMatchesMode(env, secretKey) {
	const declared = declaredStripeMode(env);
	if (!declared) {
		throw new Error('Stripe mode is not declared for this environment (STRIPE_MODE). Billing is refused.');
	}
	const actual = keyMode(secretKey);
	if (!actual) {
		throw new Error('Stripe secret key has no recognizable mode prefix. Billing is refused.');
	}
	if (actual !== declared) {
		throw new Error(
			`Stripe mode crossover refused: this environment declares "${declared}" but the configured key is a "${actual}" key.`
		);
	}
	return declared;
}

/** The single Stripe construction path. Throws on crossover. */
export function getStripe() {
	const { env } = serverEnv();
	assertEnvironmentConsistency(env);
	const secretKey = env.STRIPE_SECRET_KEY;
	if (!secretKey) {
		throw new Error('Billing is not configured yet (STRIPE_SECRET_KEY).');
	}
	assertKeyMatchesMode(env, secretKey);
	return new Stripe(secretKey);
}

/** Webhook gate: a verified event whose livemode disagrees with the
 * declared mode is dropped before any processing or write. */
/** @param {Record<string, any>} env @param {{ livemode?: boolean } | null | undefined} event @returns {boolean} */
export function assertEventMode(env, event) {
	const declared = declaredStripeMode(env);
	if (!declared) return false;
	const eventMode = event && event.livemode ? 'live' : 'test';
	return eventMode === declared;
}

/** Publishable keys pair by prefix with the declared mode. */
/** @param {Record<string, any>} env @returns {string|null} */
export function publishableKeyForMode(env) {
	const declared = declaredStripeMode(env);
	const key = (env && env.STRIPE_PUBLISHABLE_KEY) || '';
	if (!declared || !key) return null;
	if (declared === 'live' && key.startsWith('pk_live_')) return key;
	if (declared === 'test' && key.startsWith('pk_test_')) return key;
	return null;
}
