import assert from 'node:assert/strict';
globalThis.fetch=async()=>{throw Error('offline')};
const {actions}=await import('../mise-validation/src/routes/signup/+page.server.js');
const base={ENVIRONMENT_NAME:'staging',PUBLIC_SUPABASE_URL:'https://zglgvfnhsrhobhimudrm.supabase.co',STRIPE_MODE:'test',STRIPE_SECRET_KEY:'sk_test_fixture',PAID_SIGNUP_STAGING_TEST:'enabled'};
for (const [name,patch,status] of [['production',{ENVIRONMENT_NAME:'production',PUBLIC_SUPABASE_URL:'https://zhfpvkiqumzemknpfitp.supabase.co',STRIPE_MODE:'live',STRIPE_SECRET_KEY:'sk_live_fixture'},503],['unset',{PAID_SIGNUP_STAGING_TEST:''},503],['other',{ENVIRONMENT_NAME:'preview'},503],['path',{PUBLIC_SUPABASE_URL:base.PUBLIC_SUPABASE_URL+'/fake'},503],['live',{STRIPE_SECRET_KEY:'sk_live_fixture'},503],['staging',{},401],['disabled again',{PAID_SIGNUP_STAGING_TEST:''},503]]){
 Object.assign(process.env,base,patch);const body=new FormData();body.set('email','buyer@example.com');body.set('plan','studio');body.set('terms_agreed','on');
 const url=new URL('https://example.invalid/signup');const result=await actions.signup({request:new Request(url,{method:'POST',body}),url,locals:{user:null}});console.log(name,result.status);assert.equal(result.status,status);
}
