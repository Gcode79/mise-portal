import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse, stringify } from 'devalue';
import { readAvatar } from '../src/lib/avatar.js';
import { loadClientPayments } from '../src/lib/clientPayments.js';

const png = new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
test('avatar validation reads actual bytes and rejects spoofed or oversized files', async () => {
 const image = await readAvatar(new File([png], 'photo.txt', {type:'text/plain'}));
 assert.equal(image.contentType, 'image/png');
 assert.deepEqual(image.bytes,png);
 await assert.rejects(readAvatar(new File(['<svg></svg>'],'photo.png',{type:'image/png'})), /PNG/);
 await assert.rejects(readAvatar(new File([], 'empty.png')), /Choose a photo/);
 await assert.rejects(readAvatar(new File([new Uint8Array(2*1024*1024+1)],'large.png')), /2 MB/);
});

function paymentDb(rows, dbError = null) {
 return {from(table) {
  assert.equal(table,'invoices');
  const predicates=[];
  const builder = {
   select(columns) { assert.match(columns,/projects!inner\(project_name\)/); return this; },
   eq(key,value) { predicates.push(row=>(key==='projects.client_email'?row.projects.client_email:row[key])===value);return this; },
   ilike(key,value) {const email=value.replace(/\\(.)/g,'$1');predicates.push(row=>String(row[key]).toLowerCase()===email);return this;},
   is(key,value) { return this.eq(key,value); },
   order() {return this;},limit(){return this;},
   then(resolve,reject) {return Promise.resolve({data:rows.filter(row=>predicates.every(p=>p(row))),error:dbError}).then(resolve,reject);}
  };return builder;
 }};
}
test('history includes actual payer and legacy client payments, excludes other payers and unpaid invoices',async()=>{
 const row=(id,payer,client,status='paid')=>({id,paid_by_email:payer,status,paid_at:'2026-10-01',amount_cents:1000,projects:{project_name:'Project '+id,client_email:client}});
 const rows=[row('payer','ME@example.test','other@example.test'),row('legacy',null,'me@example.test'),row('foreign','other@example.test','me@example.test'),row('unpaid','me@example.test','me@example.test','sent')];
 const history=await loadClientPayments(paymentDb(rows),{email:'ME@example.test'});
 assert.deepEqual(history.map(x=>x.id).sort(),['legacy','payer']);
 assert.equal(history[0].projectName,'Project payer');
});
test('history reports database failures instead of claiming no payments',async()=>{
 await assert.rejects(loadClientPayments(paymentDb([],{message:'unavailable'}),{email:'me@example.test'}),/Payment history lookup failed/); // detail logged server-side via errorText, never in the thrown (client-visible) message
 assert.deepEqual(await loadClientPayments({from(){throw new Error('must not query')}},{}),[]);
});

// Exercise the actual UI handler with Stripe and browser I/O replaced. The
// action data uses the installed SvelteKit dependency's wire serialization.
const source=await readFile(new URL('../src/routes/settings/client/+page.svelte',import.meta.url),'utf8');
const handler=source.slice(source.indexOf('async function startAddCard()'),source.indexOf('async function confirmCard()'));
async function startCard(result) {
 const calls=[];let mounts=0;
 const run=new Function('fetch','loadStripe','window','FormData','deserialize','tick',`
 let setupBusy=false,setupError='',showCardForm=false,cardElement=null,cardMounted=false;
 ${handler}
 return startAddCard().then(()=>({setupError,showCardForm,cardMounted}));`);
 const state=await run(async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify(result));},
  async()=>({elements:()=>({create:()=>({mount(){mounts++},destroy(){}})})}),
  {location:{pathname:'/settings/client'}},FormData,
  text=>{const x=JSON.parse(text);if(x.data)x.data=parse(x.data);return x;},async()=>{});
 return {state,calls,mounts};
}
test('Add a card posts once and mounts Stripe only after decoding the successful action',async()=>{
 const {state,calls,mounts}=await startCard({type:'success',status:200,data:stringify({clientSecret:'test_secret'})});
 assert.equal(calls.length,1);assert.equal(calls[0].init.headers.Accept,'application/json');
 assert.equal(state.setupError,'');assert.equal(state.cardMounted,true);assert.equal(mounts,1);
});
test('Add a card displays action failure without mounting a card element',async()=>{
 const {state,calls,mounts}=await startCard({type:'failure',status:503,data:stringify({error:'Please retry'})});
 assert.equal(calls.length,1);assert.equal(state.setupError,'Please retry');assert.equal(mounts,0);
});
