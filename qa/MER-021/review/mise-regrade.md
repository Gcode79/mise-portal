# MER-021 / 022 / 025 second independent review — HOLD

Node 24.22.3, isolated copy of mise-next src/tests with mise-review dependencies. Original suite command below passed 34/34. The two prior invoice interleavings returned 200, preserved the replacement status and generated zero simulated emails. The older checkout no longer displaced the newer subscription. This is a conflict policy rather than proof of recency. A legitimate new checkout also returned 500 until the old subscription deletion arrived. Redelivery of the same event then succeeded because checkout creation was strictly later than cancellation. Overlapping subscriptions with no deletion need reconciliation. A missing bound user returned 500 and same-event retry granted after row creation.

Three new synthetic invariants failed. I inserted a newly linked user between an empty customer guard read and the write. In src/routes/api/webhooks/stripe/+server.js both subscription.updated and subscription.deleted condition their filters on cancelState being present. Both returned 200 and overwrote sub_new with sub_repro, respectively setting past_due and canceled. The failed invoice branch treats a missing row as a null subscription, changed a newly linked null-identity row to past_due and emitted one simulated notice. These test a timing window, not its production frequency. Skip customer writes and dependent side effects when the guard found no row. Distinguish absent from existing legacy null, and test retry or acknowledgement explicitly.

Run node --test --import ./tests/helpers/register-alias.mjs tests/{cancellation-journey,entitlement-correction}.test.mjs before adding these probes to tests/cancellation-journey.test.mjs. Then rerun with --test-name-pattern='extra ' before the file names. Evidence in mise-recheck/baseline and extra.log.

~~~js
it('extra missing bound',async()=>{
 const a=setup([]);stubSubscription('sub_new');const e=boundCheckout('evt_missing',now);
 assert.equal((await deliver(e)).status,500);assert.equal(a.tables.users.length,0);
 a.tables.users.push(freshUser()); assert.equal((await deliver(e)).status,200);assert.equal(a.tables.users[0].stripe_subscription_id,'sub_new');
});
it('extra replacement',async()=>{
 const a=setup([freshUser({stripe_subscription_id:'sub_repro'})]);stubSubscription('sub_new');
 const e=boundCheckout('evt_next',now+1);
 assert.equal((await deliver(e)).status,500);assert.equal(a.tables.users[0].stripe_subscription_id,'sub_repro');
 assert.equal((await deliver(deletedEvent('evt_cancel',now))).status,200);
 assert.equal((await deliver(e)).status,200);assert.equal(a.tables.users[0].stripe_subscription_id,'sub_new');
});
for(const kind of ['failed','updated','deleted'])it('extra absent race '+kind,async()=>{
 const a=setup([]); const orig=a.from.bind(a);let armed=true;
 a.from=t=>{const b=orig(t);if(t==='users'&&armed){const ms=b.maybeSingle.bind(b);b.maybeSingle=async()=>{const r=await ms();if(armed&&!r.data){armed=false;a.tables.users.push(freshUser({stripe_subscription_id:kind==='failed'?null:'sub_new'}));}return r;};}return b;};
 const e=kind==='failed'?paymentFailed('evt_f',now,'sub_old'):kind==='updated'?subUpdated('evt_u','past_due'):deletedEvent('evt_d');
 const resp=await deliver(e);const row=a.tables.users[0];console.log('observed',kind,resp.status,row.subscription_status,row.stripe_subscription_id,globalThis.__cancelEmails);
 assert.equal(row.subscription_status,'active');
});
~~~

Real entitlement writer and SDK verification with simulated Stripe retrieval, persistence and notifications. No release approval. Recheck fixes, 013 and 065 compatibility, existing legacy rows, actual checkout and cancellation replay with real persistence under MER-024 isolated staging gates. Preserve draft gate and production containment.
