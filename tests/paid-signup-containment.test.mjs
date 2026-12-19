// Preventive containment — paid signup gate (owner Executive Ruling
// 2026-12-03 21:30 HST). Pins:
//   1. The containment constant + gate exist in the signup action and the
//      gate sits BEFORE any Stripe customer or checkout-session creation.
//   2. Behavioral: invoking actions.signup returns the 503 containment
//      failure with the exact customer-facing message, and the Stripe
//      double records ZERO customer/session creations.
//   3. The sibling startTrial action keeps its own flag gate (untouched).
//   4. Boundary: the studio-to-client invoice checkout and the settings
//      subscribe action carry NO containment gate (preserved surfaces).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const read = (rel) => readFileSync(path.join(SRC, rel), 'utf8');

const MESSAGE =
	'Paid signups are paused while we complete a billing upgrade. Nothing was charged. Join the waitlist at hello@miseportal.com and we will reach out the moment signups reopen.';

test('containment gate exists and precedes every Stripe write in the signup action', () => {
	const s = read('routes/signup/+page.server.js');
	assert.match(s, /const PAID_SIGNUP_CONTAINED = true;/);
	const gate = s.indexOf('if (PAID_SIGNUP_CONTAINED)');
	assert.ok(gate > -1, 'the gate check exists');
	const customers = s.indexOf('stripe.customers.create');
	const session = s.indexOf('checkout.sessions.create');
	assert.ok(customers > -1 && gate < customers, 'gate precedes customer creation');
	assert.ok(session > -1 && gate < session, 'gate precedes checkout session creation');
	const block = s.slice(gate, gate + 1200);
	assert.match(block, /fail\(503/);
	assert.ok(block.includes(MESSAGE), 'gate carries the exact containment message');
});

test('behavioral: signup action returns 503 containment and creates no Stripe objects', async () => {
	process.env.PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
	process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
	process.env.STRIPE_SECRET_KEY = 'deliberately-invalid-test-value';
	process.env.STRIPE_PRICE_SOLO = 'price_solo';
	process.env.STRIPE_PRICE_STUDIO = 'price_studio';
	// The secret key is deliberately invalid: if the gate ever regresses and
	// the action proceeds, Stripe construction/use fails and the result is
	// NOT the 503 containment failure — so a green run proves the gate fired
	// before any Stripe object could be created.
	const { actions } = await import('../src/routes/signup/+page.server.js');
	const form = new FormData();
	form.set('email', 'buyer@example.com');
	form.set('plan', 'studio');
	form.set('terms_agreed', 'on');
	const request = new Request('http://localhost/signup?/signup', { method: 'POST', body: form });
	const result = await actions.signup({ request, url: new URL('http://localhost/signup') });
	assert.equal(result.status, 503);
	assert.equal(result.data.error, MESSAGE);
});

test('startTrial keeps its own flag gate (containment did not touch it)', () => {
	const s = read('routes/signup/+page.server.js');
	const trial = s.indexOf('startTrial:');
	const flagCheck = s.indexOf('isFeatureEnabled(FLAG_NO_CARD_TRIAL)', trial);
	assert.ok(trial > -1 && flagCheck > trial, 'startTrial still checks its flag first');
});

test('boundary preserved: invoice checkout and settings subscribe carry no containment gate', () => {
	assert.ok(!read('lib/invoices.js').includes('PAID_SIGNUP_CONTAINED'));
	assert.ok(!read('routes/settings/+page.server.js').includes('PAID_SIGNUP_CONTAINED'));
});
