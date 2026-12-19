# MER-021 / 022 / 025 independent engineering decision

**PASS for the reviewed successor changes at the hashes below.** The previously failing grace-clock probe passed. In four fresh probes I confirmed the second write was reached every time. Independently changing the account ID, subscription ID or cancellation timestamp before that write left the clock null. With no change, the clock initialized to the original event timestamp. Eight earlier owner and absent-row probes passed again. No remaining failure in this tested scope.

The shape test adds only a chainable is() method to its query stub. This restores compatibility with the handler without weakening any assertion. That stub checks event handling and cannot verify database filters. The cancellation journey's filtering in-memory double exercised those predicates separately.

Node 24.22.3, isolated copy with mise-review dependencies. 45/45 supplied checks passed with node --test --import ./tests/helpers/register-alias.mjs tests/{cancellation-journey,entitlement-correction,stripe-webhook-shapes}.test.mjs. Append the following to tests/cancellation-journey.test.mjs and repeat with --test-name-pattern='owner QA|clock QA' before the files for 12/12 additional passes. Logs in mise-clock-ind/baseline and extra.log.

This supersedes the specific late-write hold on the prior source. Frozen v4 remains rejected. This local verification covers synthetic events and simulated persistence, retrieval and notifications. Unknown-customer acknowledgement and conflicting active checkout reconciliation remain operational considerations. Real migration compatibility, checkout, cancellation and replay belong to separate MER-024 staging validation. No authorization, deployment or production decision follows.

## SHA-256 of the reviewed files before additional probes

~~~
03b40c751cde91474df7d7cccb125874d996d3d2b0d402fd68ce5a8a6edecc04  src/routes/api/webhooks/stripe/+server.js
1772c5eecac5c5833d6504c29f33b5ed1658d2dc59d0313c902737844502068e  src/lib/entitlement.js
6777ce26a188b1feebd256f896251bb8510b835f396f8a529d6bdf2955201d1e  tests/cancellation-journey.test.mjs
97fee4e0be93707f2d89dabcd5cf5858b404546ea97a72aa372c23de0062900f  tests/entitlement-correction.test.mjs
ccbe40aae3409922abbe0e6d347d3805736226033e73c95df1187c6b488b8e79  tests/stripe-webhook-shapes.test.mjs
6b9d020243655851b536bd8ea8646b0ffa2d5ed822b394c2d249d3e9af48fe1b  migrations/065_users_cancellation_guard.sql
~~~

## Independent probes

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
for(const change of ['id','canceled_at','stripe_subscription_id','none'])it('clock QA '+change,async()=>{
 const a=setup([freshUser({stripe_subscription_id:'sub_repro'})]);const orig=a.from.bind(a);let fired=false;
 a.from=t=>{const b=orig(t);const u=b.update.bind(b);b.update=o=>{if(t==='users'&&o.subscription_past_due_since){fired=true;if(change!=='none')a.tables.users[0][change]=change==='canceled_at'?iso(now):'replacement';}return u(o)};return b};
 const r=await deliver(subUpdated('evt_grace2','past_due',now-86400));assert.equal(r.status,200);assert.equal(fired,true);assert.equal(a.tables.users[0].subscription_past_due_since,change==='none'?iso(now-86400):null);
});
~~~
