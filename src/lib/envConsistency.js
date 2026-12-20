// Environment-consistency assertion (corrective record Step 2(e), prepared
// 2026-12-13 — NOT deployed; layers on the crossover candidate).
//
// The preflight (env_preflight.py, QA-accepted 2026-12-12) checks identity
// from OUTSIDE, at placement time. This module is the same rule set enforced
// from INSIDE, at request time, on the paths that can move money or write
// auth state: any mismatch — or any UNKNOWN — refuses with a 503-shaped
// error (the proven containment shape) instead of proceeding.
//
// Mirrored rules (kept in step with env_preflight.py by the fixture tests):
//   production <-> production Supabase ref + live Stripe mode/key class
//   staging    <-> staging Supabase ref + test Stripe mode/key class
//   absent/unrecognized declared environment fails closed (QA-N2 class)
// The queue binding is not name-readable from inside a Worker, so the queue
// leg stays with the external preflight; this module covers identity legs
// that ARE measurable at runtime (declared name, Supabase ref, Stripe mode,
// key class).
import { declaredStripeMode, keyMode } from '$lib/stripeMode.js';

export const PROD_SUPABASE_REF = 'zhfpvkiqumzemknpfitp';
export const STAGING_SUPABASE_REF = 'zglgvfnhsrhobhimudrm';

export class EnvConsistencyError extends Error {
	/** @param {string[]} violations */
	constructor(violations) {
		super(`Environment consistency refused: ${violations.join('; ')}`);
		this.name = 'EnvConsistencyError';
		this.status = 503;
		this.violations = violations;
	}
}

/** @param {Record<string, any>} env @returns {'production'|'staging'|null} */
export function declaredEnvironment(env) {
	const name = String((env && env.ENVIRONMENT_NAME) || '').trim().toLowerCase();
	return name === 'production' || name === 'staging' ? name : null;
}

/** @param {Record<string, any>} env @returns {string|null} the Supabase project ref in PUBLIC_SUPABASE_URL */
export function measuredSupabaseRef(env) {
	try {
		const host = new URL(String((env && env.PUBLIC_SUPABASE_URL) || '')).hostname;
		return host.endsWith('.supabase.co') ? host.split('.')[0] : null;
	} catch {
		return null;
	}
}

/** @param {Record<string, any>} env @returns {string[]} violations (empty = consistent) */
export function environmentViolations(env) {
	const v = [];
	const declared = declaredEnvironment(env);
	if (!declared) {
		v.push('environment identity is not declared (ENVIRONMENT_NAME) — fail closed');
		return v;
	}
	const expectedRef = declared === 'production' ? PROD_SUPABASE_REF : STAGING_SUPABASE_REF;
	const ref = measuredSupabaseRef(env);
	if (ref !== expectedRef) {
		v.push(`Supabase destination mismatch: ${declared} expects project ${expectedRef}, measured ${ref ?? 'UNKNOWN'}`);
	}
	const expectedMode = declared === 'production' ? 'live' : 'test';
	const mode = declaredStripeMode(env);
	if (mode !== expectedMode) {
		v.push(`Stripe mode mismatch: ${declared} expects declared mode "${expectedMode}", measured ${mode ?? 'UNDECLARED'}`);
	}
	const secret = env && env.STRIPE_SECRET_KEY;
	if (!secret) {
		v.push('Stripe secret key is absent — UNKNOWN identity on a guarded path, fail closed');
	} else if (keyMode(secret) !== expectedMode) {
		v.push(`Stripe key class mismatch: ${declared} expects a "${expectedMode}" key, measured ${keyMode(secret) ?? 'UNRECOGNIZED'}`);
	}
	return v;
}

/**
 * Staging-only paid-signup test opt-in. Paid signup containment stays intact
 * everywhere else: the opt-in flag alone proves nothing unless the runtime
 * identity is the declared staging environment (staging Supabase, test
 * Stripe mode and test key class) with no consistency violations. Production,
 * undeclared or mismatched environments fail closed.
 * @param {Record<string, any>} env
 * @returns {boolean}
 */
export const STAGING_PAID_SIGNUP_TEST_FLAG = 'PAID_SIGNUP_STAGING_TEST';
export function isStagingPaidSignupTestAuthorized(env) {
	const flag = String((env && env[STAGING_PAID_SIGNUP_TEST_FLAG]) || '').trim();
	if (flag !== 'enabled') return false;
	if (declaredEnvironment(env) !== 'staging') return false;
	// Require the exact HTTPS destination, not a hostname prefix/suffix match.
	const url = String(env.PUBLIC_SUPABASE_URL || '');
	const origin = `https://${STAGING_SUPABASE_REF}.supabase.co`;
	if (url !== origin && url !== origin + '/') return false;
	return environmentViolations(env).length === 0;
}

/**
 * Guard for payment and auth-write paths. Throws EnvConsistencyError
 * (status 503) on any violation; returns the declared environment when
 * consistent.
 * @param {Record<string, any>} env @returns {'production'|'staging'}
 */
export function assertEnvironmentConsistency(env) {
	const violations = environmentViolations(env);
	const declared = declaredEnvironment(env);
	if (violations.length || !declared) throw new EnvConsistencyError(violations);
	return declared;
}
