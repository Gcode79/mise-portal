import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as plans from '../src/lib/stripePlans.js';
import { errorText } from '../src/lib/log.js';

// Run the actual route control flow with external dependencies injected.
// Signature verification and provider transport are separate SDK concerns;
// these regressions cover the supported event shapes and retry response.
const source = (await readFile(new URL('../src/routes/api/webhooks/stripe/+server.js', import.meta.url), 'utf8'))
 .replace(/^import .*;\n/gm, '').replace('export const POST', 'const POST');
async function deliver(type, object, lookupFails = false) {
 const lookups = [], attributions = [], clawbacks = [];
 const query = {
  update() { return this; }, eq() { return this; }, select() { return this; },
  async maybeSingle() { return { data: { id: 'user' } }; },
  then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); }
 };
 class Stripe {
  webhooks = { constructEventAsync: async () => ({ id: 'evt_test', type, data: { object } }) };
  subscriptions = { retrieve: async (id) => {
   lookups.push(id); return { items: { data: [{ price: { id: 'annual_studio' } }] } };
  } };
  charges = { retrieve: async (id) => {
   lookups.push(id); if (lookupFails) throw new Error('temporary Stripe failure');
   return { customer: 'cus_payer' };
  } };
 }
 const dependencies = {
  ...plans, Stripe, json: (body, init) => new Response(JSON.stringify(body), init),
  serverEnv: () => ({ env: { STRIPE_SECRET_KEY: 'sk_test_synthetic', STRIPE_MODE: 'test', STRIPE_WEBHOOK_SECRET: 'synthetic', STRIPE_PRICE_STUDIO_ANNUAL: 'annual_studio' } }),
  getAdminClient: () => ({ from: () => query }), claimStripeEvent: async () => true,
  isFeatureEnabled: async () => true, FLAG_MISE_PARTNERS: 'mise_partners', ROLE_ADMIN: 'admin',
  normalizeRefCode: () => null, notifyStudioPaymentFailed: async () => {}, notifyStudioPaymentRecovered: async () => {},
  getStripe: () => new Stripe(), assertEventMode: () => true,
  recordAttributionForFirstPayment: async (_, row) => { attributions.push(row); return null; },
  clawbackAttribution: async (_, customer) => { clawbacks.push(customer); return true; },
  errorText
 };
 const post = new Function(...Object.keys(dependencies), source + '\nreturn POST;')(...Object.values(dependencies));
 const response = await post({ request: new Request('https://example.test/webhook', {
  method: 'POST', headers: { 'stripe-signature': 'synthetic' }, body: '{}'
 }) });
 return { response, lookups, attributions, clawbacks };
}
for (const shape of [
 { parent: { subscription_details: { subscription: 'sub_current' } } },
 { parent: { subscription_details: { subscription: { id: 'sub_current' } } } },
 { subscription: 'sub_current' }
]) {
 test(`paid invoice supports subscription reference ${JSON.stringify(shape)}`, async () => {
  const result = await deliver('invoice.payment_succeeded', { ...shape, amount_paid: 49000, customer: 'cus_payer' });
  assert.equal(result.response.status, 200);
  assert.deepEqual(result.lookups, ['sub_current']);
  assert.equal(result.attributions[0].plan, 'studio');
  assert.equal(result.attributions[0].interval, 'year');
 });
}
test('dispute resolves the charge customer before clawing back attribution', async () => {
 const result = await deliver('charge.dispute.created', { charge: 'ch_disputed' });
 assert.equal(result.response.status, 200);
 assert.deepEqual(result.lookups, ['ch_disputed']);
 assert.deepEqual(result.clawbacks, ['cus_payer']);
});
test('dispute charge lookup failure returns 500 for redelivery', async () => {
 const result = await deliver('charge.dispute.created', { charge: 'ch_disputed' }, true);
 assert.equal(result.response.status, 500);
 assert.deepEqual(result.clawbacks, []);
});
