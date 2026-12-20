// Step 2(e) environment-consistency assertion — fixture set mirrors
// env_preflight.py so the runtime gate and the placement gate cannot drift.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	declaredEnvironment,
	measuredSupabaseRef,
	environmentViolations,
	assertEnvironmentConsistency,
	EnvConsistencyError,
	isStagingPaidSignupTestAuthorized
} from '../src/lib/envConsistency.js';

const prod = {
	ENVIRONMENT_NAME: 'production',
	PUBLIC_SUPABASE_URL: 'https://zhfpvkiqumzemknpfitp.supabase.co',
	STRIPE_MODE: 'live',
	STRIPE_SECRET_KEY: 'sk_live_example'
};
const staging = {
	ENVIRONMENT_NAME: 'staging',
	PUBLIC_SUPABASE_URL: 'https://zglgvfnhsrhobhimudrm.supabase.co',
	STRIPE_MODE: 'test',
	STRIPE_SECRET_KEY: 'sk_test_example'
};
const mut = (b, kw) => ({ ...b, ...kw });

describe('environment consistency assertion (Step 2e)', () => {
	it('accepts the measured production and staging identities', () => {
		assert.deepEqual(environmentViolations(prod), []);
		assert.deepEqual(environmentViolations(staging), []);
		assert.equal(assertEnvironmentConsistency(prod), 'production');
	});
	it('fails closed when the environment is not declared (QA-N2 class)', () => {
		assert.equal(declaredEnvironment({}), null);
		assert.ok(environmentViolations(mut(staging, { ENVIRONMENT_NAME: undefined })).length >= 1);
		assert.ok(environmentViolations(mut(prod, { ENVIRONMENT_NAME: 'preview' })).length >= 1);
	});
	it('refuses a staging identity pointed at the production database', () => {
		assert.ok(environmentViolations(mut(staging, { PUBLIC_SUPABASE_URL: prod.PUBLIC_SUPABASE_URL })).length >= 1);
	});
	it('refuses a live key or live mode on staging, a test key on production', () => {
		assert.ok(environmentViolations(mut(staging, { STRIPE_SECRET_KEY: 'sk_live_x' })).length >= 1);
		assert.ok(environmentViolations(mut(staging, { STRIPE_MODE: 'live' })).length >= 1);
		assert.ok(environmentViolations(mut(prod, { STRIPE_SECRET_KEY: 'sk_test_x' })).length >= 1);
	});
	it('refuses an absent key on a guarded path (UNKNOWN fails closed)', () => {
		assert.ok(environmentViolations(mut(staging, { STRIPE_SECRET_KEY: undefined })).length >= 1);
	});
	it('throws a 503-shaped error', () => {
		try {
			assertEnvironmentConsistency(mut(staging, { ENVIRONMENT_NAME: 'preview' }));
			assert.fail('should have thrown');
		} catch (e) {
			assert.ok(e instanceof EnvConsistencyError);
			assert.equal(e.status, 503);
		}
	});
	it('parses the Supabase ref from the URL and rejects non-Supabase hosts', () => {
		assert.equal(measuredSupabaseRef(prod), 'zhfpvkiqumzemknpfitp');
		assert.equal(measuredSupabaseRef({ PUBLIC_SUPABASE_URL: 'https://example.com' }), null);
	});
	it('staging paid-signup test opt-in requires explicit flag AND verified staging identity', () => {
		const flag = { PAID_SIGNUP_STAGING_TEST: 'enabled' };
		for (const endpoint of [staging.PUBLIC_SUPABASE_URL.replace('https:', 'http:'),
			staging.PUBLIC_SUPABASE_URL.replace('.supabase.co', '.other.supabase.co'),
			staging.PUBLIC_SUPABASE_URL + '/other']) {
			assert.equal(isStagingPaidSignupTestAuthorized(mut(staging, { ...flag, PUBLIC_SUPABASE_URL: endpoint })), false);
		}
		assert.equal(isStagingPaidSignupTestAuthorized(mut(staging, flag)), true);
		assert.equal(isStagingPaidSignupTestAuthorized(staging), false);
		assert.equal(isStagingPaidSignupTestAuthorized(mut(staging, { PAID_SIGNUP_STAGING_TEST: 'true' })), false);
		assert.equal(isStagingPaidSignupTestAuthorized(mut(staging, { PAID_SIGNUP_STAGING_TEST: 'enabled ' })), true);
		assert.equal(isStagingPaidSignupTestAuthorized(mut(prod, flag)), false);
		assert.equal(isStagingPaidSignupTestAuthorized(mut(staging, { ...flag, ENVIRONMENT_NAME: undefined })), false);
		assert.equal(isStagingPaidSignupTestAuthorized(mut(staging, { ...flag, STRIPE_MODE: 'live' })), false);
		assert.equal(isStagingPaidSignupTestAuthorized(mut(staging, { ...flag, STRIPE_SECRET_KEY: 'sk_live_x' })), false);
		assert.equal(isStagingPaidSignupTestAuthorized(mut(staging, { ...flag, PUBLIC_SUPABASE_URL: prod.PUBLIC_SUPABASE_URL })), false);
		assert.equal(isStagingPaidSignupTestAuthorized(mut(staging, { ...flag, STRIPE_SECRET_KEY: undefined })), false);
		assert.equal(isStagingPaidSignupTestAuthorized(null), false);
	});
});
