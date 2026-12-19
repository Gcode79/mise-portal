# MER-021 / 022 / 025 independent QA — HOLD

Checked all nine SHA256SUMS entries under mise-qa/qa/MER-021 and compared mise-replay/src and tests to mise-review (identical). The replay staging workflow matches the evidence base copy. Frozen v4 removes draft protection. Never open a deployment PR from it.

* Finding 1 passes the narrow delayed pre-deletion update test. The update and deletion writes compare stamp and subscription when a guard row exists. Broader ordering fails. In src/routes/api/webhooks/stripe/+server.js the invoice branches decide against one subscription but write by customer and status without checking the same subscription at commit. I switched only the subscription ID after the guard read. Old invoice failure changed the active replacement to past_due and triggered one simulated failure notice. Old success changed a past_due replacement to active and triggered one simulated recovery notice. Both returned 200. Guard all dependent writes and suppress side effects on lost authority.
* Finding 3 fails all four fresh bound-writer checks on frozen v4. The successor passes email refusal, concurrent cancellation and retry, terminal subscription refusal and initial identity persistence with stale replay. src/lib/entitlement.js now conditions one grant on email, stamp and prior identity. Still open for ordering. With both subscriptions active, delivering the older bound checkout 60 seconds out of order replaced sub_new with sub_repro. Both returned 200. Define and enforce authority for overlapping checkouts. The retrieval fixture does not establish actual Stripe customer ownership.
* Removal of src/routes/{admin,dashboard}/grants.js passes static review. Identical copies (SHA-256 prefix 95030d9d), no references found in src/tests, canonical imports use $lib/grants.js. No route build or live navigation proved here.

## Reproduction

Node 24.22.3. In an isolated copy of mise-review run node --test --import ./tests/helpers/register-alias.mjs tests/{cancellation-journey,entitlement-correction}.test.mjs (31/31). Append the following to tests/cancellation-journey.test.mjs and run the same command with --test-name-pattern='QA ' before file names (3/3 fail). For the frozen comparison use the successor tests with mise-v4/src and --test-name-pattern='F-3 bound' (0/4). Local logs in mise-ind/{baseline,probe.log,frozen.log}.

~~~js
for(const kind of ['failed','succeeded']) it('QA '+kind,async()=>{
 const admin=setup([freshUser({stripe_subscription_id:'sub_repro',subscription_status:kind==='failed'?'active':'past_due'})]);
 armInterleave(admin,row=>Object.assign(row,{stripe_subscription_id:'sub_new'}));
 const response=await deliver((kind==='failed'?paymentFailed:paymentSucceeded)('evt_'+kind,now,'sub_repro'));
 const row=admin.tables.users[0];
 console.log(kind,response.status,row.stripe_subscription_id,row.subscription_status,globalThis.__cancelEmails);
 assert.equal(row.subscription_status,kind==='failed'?'active':'past_due');
});
it('QA delayed checkout',async()=>{
 const admin=setup(); stubSubscription('sub_repro');stubSubscription('sub_new');
 await deliver(boundCheckout('evt_newer',now,'sub_new'));
 await deliver(boundCheckout('evt_older',now-60,'sub_repro'));
 assert.equal(admin.tables.users[0].stripe_subscription_id,'sub_new');
});
~~~

Signed synthetic events, real entitlement code, simulated retrieval, database and mail. Full suite counts are supplied logs only. Migration 065 adds two nullable columns without backfill. Verify existing rows and concurrent writes in real persistence. Keep containment until fixes, independent rerun, draft safeguards, P2-2, manual lane and shared-slot clearance, then MER-024 isolated test-mode staging checkout, cancellation, replay and access verification. No production or staging action taken.
