import test from 'node:test';
import assert from 'node:assert/strict';
import { sendEmail, sendInvoiceEmail } from '../src/lib/email.js';

test('invoice and receipt delivery does not depend on notification preferences', async () => {
 const originalFetch = globalThis.fetch;
 const originalKey = process.env.RESEND_API_KEY;
 process.env.RESEND_API_KEY = 'synthetic-resend-key';
 const delivered = [];
 let preferenceLookups = 0;
 globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.includes('/rest/v1/users')) {
   preferenceLookups++;
   return new Response(JSON.stringify({role:'client', pref_notify_invoice:false, pref_notify_vault:false, pref_notify_project:false}));
  }
  assert.equal(url, 'https://api.resend.com/emails');
  delivered.push(JSON.parse(init.body));
  return new Response(JSON.stringify({id:'synthetic-message'}));
 };
 try {
  await sendInvoiceEmail({
   project: {client_email:'payer@example.test',project_name:'Synthetic project',id:'project'},
   agency: {studio_name:'Synthetic studio'},
   invoice: {amount_cents:1000}, releasableCount:0
  });
  await sendEmail('payer@example.test', 'Payment receipt', 'Your payment was received.');
  assert.equal(preferenceLookups, 0, 'transactional delivery must not consult optional preferences');
  assert.equal(delivered.length, 2);
  assert.ok(delivered.every(message => message.to === 'payer@example.test'));
  assert.equal(delivered[1].subject, 'Payment receipt');
 } finally {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = originalKey;
 }
});
