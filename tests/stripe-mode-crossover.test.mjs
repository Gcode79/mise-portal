// Crossover enforcement (standing control, 2026-12-05).
// The gate is fail-closed and runs BEFORE any payment-side effect:
// construction refuses on a mode mismatch, webhook events whose
// livemode disagrees are dropped, the publishable key is only served
// when paired, and no Stripe client may be constructed outside
// $lib/stripeMode.js (the census leg below is the permanent guard).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
	declaredStripeMode,
	keyMode,
	assertKeyMatchesMode,
	assertEventMode,
	publishableKeyForMode
} from '../src/lib/stripeMode.js';

describe('stripe mode crossover gate', () => {
	it('declares modes only from an explicit STRIPE_MODE', () => {
		assert.equal(declaredStripeMode({ STRIPE_MODE: 'live' }), 'live');
		assert.equal(declaredStripeMode({ STRIPE_MODE: 'test' }), 'test');
		assert.equal(declaredStripeMode({}), null);
		assert.equal(declaredStripeMode({ STRIPE_MODE: 'banana' }), null);
	});
	it('reads key modes from prefixes, including restricted keys', () => {
		assert.equal(keyMode('sk_live_x'), 'live');
		assert.equal(keyMode('sk_test_x'), 'test');
		assert.equal(keyMode('rk_test_x'), 'test');
		assert.equal(keyMode('whsec_x'), null);
		assert.equal(keyMode(undefined), null);
	});
	it('allows matching pairs and refuses every mismatch', () => {
		assert.equal(assertKeyMatchesMode({ STRIPE_MODE: 'live' }, 'sk_live_x'), 'live');
		assert.equal(assertKeyMatchesMode({ STRIPE_MODE: 'test' }, 'sk_test_x'), 'test');
		assert.throws(() => assertKeyMatchesMode({ STRIPE_MODE: 'test' }, 'sk_live_x'), /crossover refused/);
		assert.throws(() => assertKeyMatchesMode({ STRIPE_MODE: 'live' }, 'sk_test_x'), /crossover refused/);
		assert.throws(() => assertKeyMatchesMode({}, 'sk_test_x'), /not declared/);
		assert.throws(() => assertKeyMatchesMode({ STRIPE_MODE: 'test' }, 'whsec_x'), /no recognizable mode/);
	});
	it('drops webhook events whose livemode disagrees with the declared mode', () => {
		assert.equal(assertEventMode({ STRIPE_MODE: 'test' }, { livemode: false }), true);
		assert.equal(assertEventMode({ STRIPE_MODE: 'test' }, { livemode: true }), false);
		assert.equal(assertEventMode({ STRIPE_MODE: 'live' }, { livemode: true }), true);
		assert.equal(assertEventMode({}, { livemode: true }), false);
	});
	it('serves only a mode-paired publishable key', () => {
		assert.equal(publishableKeyForMode({ STRIPE_MODE: 'test', STRIPE_PUBLISHABLE_KEY: 'pk_test_x' }), 'pk_test_x');
		assert.equal(publishableKeyForMode({ STRIPE_MODE: 'test', STRIPE_PUBLISHABLE_KEY: 'pk_live_x' }), null);
		assert.equal(publishableKeyForMode({ STRIPE_MODE: 'live', STRIPE_PUBLISHABLE_KEY: 'pk_live_x' }), 'pk_live_x');
		assert.equal(publishableKeyForMode({ STRIPE_PUBLISHABLE_KEY: 'pk_test_x' }), null);
	});
	it('census: no Stripe client is constructed outside stripeMode.js', () => {
		const offenders = [];
		const walk = (dir) => {
			for (const name of readdirSync(dir)) {
				const p = join(dir, name);
				if (statSync(p).isDirectory()) walk(p);
				else if (/\.(js|svelte)$/.test(name)) {
					const text = readFileSync(p, 'utf8');
					if (text.includes('new Stripe(') && !p.replaceAll('\\', '/').endsWith('src/lib/stripeMode.js')) offenders.push(p);
				}
			}
		};
		walk('src');
		assert.deepEqual(offenders, []);
	});
});
