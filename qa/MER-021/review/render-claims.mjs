import { createServer } from 'vite';
import { writeFileSync } from 'node:fs';
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom',optimizeDeps:{noDiscovery:true}});
try {
 const {render}=await server.ssrLoadModule('svelte/server');
 const Page=(await server.ssrLoadModule('/src/routes/+page.svelte')).default;
 for (const whitelabelLive of [false,true]) {
 const result=render(Page,{props:{data:{whitelabelLive,partnersEnabled:false}}});
 writeFileSync('../copy-'+whitelabelLive+'.html',result.head+result.body);
 console.log(whitelabelLive,result.body.length);
 }
}finally{await server.close()}
