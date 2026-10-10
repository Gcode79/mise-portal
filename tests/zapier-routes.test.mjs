import {test,beforeEach,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {authenticateZapier} from '../src/lib/zapier.js';
import {POST as createInvoice} from '../src/routes/api/zapier/actions/create-invoice/+server.js';
import {POST as createProject} from '../src/routes/api/zapier/actions/create-project/+server.js';

const originalFetch=globalThis.fetch;
let deleted, archived, subscription, projectFailure, writes;
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
beforeEach(()=>{
 deleted=false;archived=false;subscription='active';projectFailure=false;writes=[];
 process.env.FEATURE_ZAPIER_API='true';process.env.PUBLIC_SUPABASE_URL='https://zapier.example.test';process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic-key';
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(String(input)),method=init.method||'GET',select=url.searchParams.get('select')||'';
  if(method!=='GET')writes.push({table:url.pathname,method});
  if(url.pathname.endsWith('/zapier_connections'))return response(method==='GET'?{agency_id:'studio',scopes:'read write',studio_email:'owner@example.test',revoked_at:null}:null);
  if(url.pathname.endsWith('/users')){
   if(select==='role,deleted_at')return response({role:'agency',deleted_at:deleted?'2026-10-01':null});
   if(select.includes('subscription_status'))return response({subscription_status:subscription});
   throw new Error(`Unexpected user query ${select}`);
  }
  if(url.pathname.endsWith('/projects')){
   assert.equal(method,'GET','blocked action must not write a project');
   assert.ok(!select.includes('milestone_id'),'project schema has no milestone_id');
   assert.equal(url.searchParams.get('agency_id'),'eq.studio');
   if(projectFailure)return response({message:'database unavailable'},503);
   return response({id:'project',agency_id:'studio',is_archived:archived});
  }
  throw new Error(`Unexpected request ${url}`);
 };
});
afterEach(()=>{globalThis.fetch=originalFetch;for(const key of ['FEATURE_ZAPIER_API','PUBLIC_SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'])delete process.env[key];});
const req=(body={})=>new Request('https://example.test/api',{method:'POST',headers:{Authorization:'Bearer synthetic-token','Content-Type':'application/json'},body:JSON.stringify(body)});
test('deleted studio cannot use an otherwise valid bearer token',async()=>{
 deleted=true;const result=await authenticateZapier(req());assert.ok('error' in result);
 assert.equal(writes.length,0);
});
test('active studio can authenticate',async()=>{assert.equal((await authenticateZapier(req())).agencyId,'studio');});
test('archived projects cannot receive Zapier invoices',async()=>{
 archived=true;const result=await createInvoice({request:req({project_id:'project',amount_cents:1000})});
 assert.equal(result.status,409);assert.equal((await result.json()).error,'project_archived');
});
test('project database failure is not disguised as a missing project',async()=>{
 projectFailure=true;const result=await createInvoice({request:req({project_id:'project',amount_cents:1000})});assert.equal(result.status,503);
});
test('inactive subscription returns a structured denial for both write actions',async()=>{
 subscription='canceled';
 for(const [action,body] of [[createInvoice,{project_id:'project',amount_cents:1000}],[createProject,{project_name:'Project',client_email:'client@example.test'}]]){
  const result=await action({request:req(body)});assert.equal(result.status,402);assert.equal((await result.json()).error,'subscription_blocked');
 }
 assert.ok(writes.every(x=>x.table.endsWith('/zapier_connections')));
});
