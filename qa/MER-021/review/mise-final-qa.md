# MER-021 / 022 / 025 final independent recheck

**PASS for the tested ordering and ownership fixes only.** On Node 24.22.3 the corrected mise-next passed 39/39 targeted tests and 8/8 additional owner-interleaving probes in a separate copy using mise-review dependencies. All six prior synthetic failures now pass. The missing bound account and the conflicting checkout return 500 and can succeed on retry after account creation or an earlier-timestamped prior cancellation respectively.

For each invoice failure, invoice recovery, subscription update and deletion I inserted an account after a missing lookup or exchanged the owner while retaining both Stripe identifiers after a successful lookup. All missing lookups returned 200. All replacements preserved the whole user row, sent zero simulated notices and produced zero dunning entries. A deletion that lost its matching owner returned 500 as expected, the other three returned 200. This measures the current attempt. A later retry re-reads authority.

No release approval. Unknown customers are acknowledged and need reconciliation if linked later. Overlapping active subscriptions remain a retry or manual reconciliation case. SDK verification and real grant code ran with simulated retrieval, database and mail. The partner flag lookup lacked live credentials. Validate migrations 013/065, existing rows, real persistence and side effects in MER-024 isolated staging only after staging gates. Preserve containment.

## SHA-256 before extra tests

~~~
47ac35a50d50f1170156bafde62e3715f96445bbbef791ccc160dfab301aec40  src/routes/api/webhooks/stripe/+server.js
1772c5eecac5c5833d6504c29f33b5ed1658d2dc59d0313c902737844502068e  src/lib/entitlement.js
88e4464b2b5680fe2f24aa7edb577bbbdb07f959a35a652abcc0d3e564314e47  tests/cancellation-journey.test.mjs
97fee4e0be93707f2d89dabcd5cf5858b404546ea97a72aa372c23de0062900f  tests/entitlement-correction.test.mjs
6b9d020243655851b536bd8ea8646b0ffa2d5ed822b394c2d249d3e9af48fe1b  migrations/065_users_cancellation_guard.sql
~~~

In a disposable checkout run node --test --import ./tests/helpers/register-alias.mjs tests/{cancellation-journey,entitlement-correction}.test.mjs and then append these probes to tests/cancellation-journey.test.mjs and repeat with --test-name-pattern='owner QA' before the filenames. Local logs in mise-final-ind/baseline and extra.log.

~~~js
for(const kind of ['failed','succeeded','updated','deleted'])for(const absent of [false,true])it('owner QA '+kind+' absent='+absent,async()=>{
 const replacement=freshUser({id:'u2',stripe_subscription_id:absent?null:'sub_repro',subscription_status:kind==='succeeded'?'past_due':'active'});
 const a=setup(absent?[]:[{...replacement,id:'u1'}]); const orig=a.from.bind(a);let armed=true;
 a.from=t=>{const b=orig(t);if(t==='users'&&armed){const ms=b.maybeSingle.bind(b);b.maybeSingle=async()=>{const r=await ms();if(armed){armed=false;a.tables.users.splice(0,1,{...replacement});}return r;};}return b;};
 const e=kind==='failed'?paymentFailed('evt_f',now,'sub_repro'):kind==='succeeded'?paymentSucceeded('evt_s',now,'sub_repro'):kind==='updated'?subUpdated('evt_u','past_due'):deletedEvent('evt_d');
 const resp=await deliver(e);assert.equal(armed,false);
 assert.equal(resp.status,kind==='deleted'&&!absent?500:200);
 assert.deepEqual(a.tables.users,[replacement]);assert.deepEqual(globalThis.__cancelEmails,{failed:0,recovered:0});assert.equal(a.tables.platform_dunning_events.length,0);
});
~~~

## Separate late-write finding — HOLD broader acceptance

A ninth probe failed after the primary update had succeeded. The second grace-clock update in subscription.updated (lines 887–894) still matches customer, past_due status and null clock alone. A replacement past_due subscription with no clock received the previous subscription's day-old timestamp, potentially shortening grace. Require the observed user ID, just-synced subscription ID and null cancellation stamp on this write. Reproduce with the same command filtering 'grace race' and the following test. See mise-final-ind/clock.log.

~~~js
it('grace race',async()=>{
 const a=setup([freshUser({stripe_subscription_id:'sub_repro'})]);const orig=a.from.bind(a);
 a.from=t=>{const b=orig(t);const u=b.update.bind(b);b.update=o=>{if(t==='users'&&o.subscription_past_due_since)Object.assign(a.tables.users[0],{stripe_subscription_id:'sub_new',subscription_status:'past_due',subscription_past_due_since:null});return u(o)};return b};
 const r=await deliver(subUpdated('evt_grace','past_due',now-86400));assert.equal(r.status,200);assert.equal(a.tables.users[0].subscription_past_due_since,null);
});
~~~
