import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('SQLite budget serializes concurrent reservations and survives a runtime restart', async () => {
  const source = `export { ModelBudget } from './workers/model-budget.mjs';
    export default { async fetch(req,env) {
      const stub=env.MODEL_BUDGET.get(env.MODEL_BUDGET.idFromName('runtime-test'));
      return Response.json(await stub.reserve({units:26000}));
    }};`;
  const bundled = await build({ stdin: { contents:source, resolveDir:fileURLToPath(new URL('..',import.meta.url)) }, bundle:true, format:'esm', platform:'browser', external:['cloudflare:workers'], write:false });
  const directory = await mkdtemp(join(tmpdir(),'patterns-budget-test-'));
  const options = convertV4MiniflareOptions({ modules:true, script:bundled.outputFiles[0].text, compatibilityDate:'2026-09-09', durableObjects:{ MODEL_BUDGET:{ className:'ModelBudget',useSQLite:true } }, resourcePersistencePath:directory });
  let runtime;
  try {
    runtime = new Miniflare(options);
    const answers = await Promise.all(Array.from({length:30},async () => (await runtime.dispatchFetch('http://localhost/reserve')).json()));
    assert.equal(answers.filter(x=>x.allowed).length,15);
    assert.equal(answers.filter(x=>!x.allowed).length,15);
    await runtime.dispose();
    runtime = new Miniflare(options);
    assert.equal((await (await runtime.dispatchFetch('http://localhost/reserve')).json()).allowed,false);
  } finally {
    await runtime?.dispose();
    await rm(directory,{recursive:true,force:true});
  }
});

test('supplier dollar reservations serialize, settle, and survive a restart', async () => {
  const source = `export { ModelBudget } from './workers/model-budget.mjs';
    export default { async fetch(req,env) {
      const stub=env.MODEL_BUDGET.get(env.MODEL_BUDGET.idFromName('supplier-runtime-test'));
      const body=await req.json();
      return Response.json(await stub[body.method](body.input));
    }};`;
  const bundled = await build({stdin:{contents:source,resolveDir:fileURLToPath(new URL('..',import.meta.url))},bundle:true,format:'esm',platform:'browser',external:['cloudflare:workers'],write:false});
  const directory=await mkdtemp(join(tmpdir(),'supplier-budget-test-'));
  const options=convertV4MiniflareOptions({modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-09-09',durableObjects:{MODEL_BUDGET:{className:'ModelBudget',useSQLite:true}},resourcePersistencePath:directory});
  let runtime;
  const call=async(method,input)=>(await runtime.dispatchFetch('http://localhost/',{method:'POST',body:JSON.stringify({method,input})})).json();
  try {
    runtime=new Miniflare(options);
    const countries=['DE','FR','NL','CZ','PL','AT','BE','BG','HR','CY'];
    const results=await Promise.all(countries.map(country=>call('reserveSupplier',{id:`2026-W44-${country}`,week:'2026-W44',amount:5000000})));
    assert.equal(results.filter(r=>r.allowed).length,5);
    assert.equal((await call('supplierStatus',{})).committed_micro_usd,25000000);
    const index=results.findIndex(r=>r.allowed), id=`2026-W44-${countries[index]}`;
    await call('settleSupplier',{month:results[index].month,id,actual:10000,result:{status:'completed',candidates:[]}});
    assert.equal((await call('supplierStatus',{})).committed_micro_usd,20010000);
    await runtime.dispose();runtime=new Miniflare(options);
    assert.equal((await call('supplierStatus',{})).committed_micro_usd,20010000);
    const retry=await call('reserveSupplier',{id,week:'2026-W44',amount:5000000});
    assert.equal(retry.duplicate,true);assert.equal(retry.entry.status,'settled');
  } finally {await runtime?.dispose();await rm(directory,{recursive:true,force:true});}
});

test('refresh tickets are single-use and simultaneous report requests share one lease',async()=>{
  const source = `export { ModelBudget } from './workers/model-budget.mjs';
    import {coordinator} from './workers/report-refresh.mjs';
    export default { async fetch(req,env) {
      const {method,args} = await req.json();
      return Response.json({result:await coordinator(env)[method](...args)});
    }};`;
  const bundle=await build({stdin:{contents:source,resolveDir:fileURLToPath(new URL('..',import.meta.url))},
    bundle:true,format:'esm',platform:'browser',external:['cloudflare:workers'],write:false});
  const runtime=new Miniflare(convertV4MiniflareOptions({modules:true,script:bundle.outputFiles[0].text,
    compatibilityDate:'2026-09-09',durableObjects:{MODEL_BUDGET:{className:'ModelBudget',useSQLite:true}}}));
  const call=async(method,...args)=>(await (await runtime.dispatchFetch('https://local.test/',{
    method:'POST',body:JSON.stringify({method,args})})).json()).result;
  try {
    const token=await call('issueReportTicket');
    assert.equal(await call('redeemReportTicket','bad'),false);
    const race=await Promise.all(Array.from({length:5},()=>call('redeemReportTicket',token)));
    assert.equal(race.filter(Boolean).length,1);
    const claims=await Promise.all(Array.from({length:10},()=>call('beginReport','a')));
    assert.equal(claims.filter(c=>c.lease).length,1);
    const {lease}=claims.find(c=>c.lease);
    await call('finishReport','other-lease',true);
    assert.equal((await call('beginReport','b')).state,'pending');
    await call('finishReport',lease,true);
    assert.equal((await call('beginReport','a')).state,'pending');
    const next=await call('beginReport','b');
    assert.ok(next.lease);
    await call('finishReport',next.lease,false);
    assert.equal((await call('beginReport','b')).state,'backoff');
    assert.ok((await call('beginReport','c')).lease);
  } finally {await runtime.dispose();}
});

test('scheduled Worker posts its single-use ticket on workerd and rejects redirects',async()=>{
  const source=`import budget,{ModelBudget} from './workers/model-budget.mjs';
    import {coordinator} from './workers/report-refresh.mjs';
    export {ModelBudget};
    export default {async fetch(req,env) {
      try {
        await budget.scheduled({},env);
        return Response.json(await coordinator(env).lastReportCheck());
      } catch(e) {return Response.json({error:e.message},{status:502});}
    }};`;
  const bundle=await build({stdin:{contents:source,resolveDir:fileURLToPath(new URL('..',import.meta.url))},
    bundle:true,format:'esm',platform:'browser',external:['cloudflare:workers'],write:false});
  const calls=[];
  const runtime=new Miniflare(convertV4MiniflareOptions({modules:true,script:bundle.outputFiles[0].text,
    compatibilityDate:'2026-09-09',durableObjects:{MODEL_BUDGET:{className:'ModelBudget',useSQLite:true}},
    outboundService:async req=>{
      calls.push([req.method,req.url,!!req.headers.get('X-Report-Ticket'),req.headers.has('X-Proxy-Secret')]);
      return calls.length===1 ? Response.json({state:'current'}) : Response.redirect('https://other.invalid/',307);
    }}));
  try {
    const run=async()=> (await runtime.dispatchFetch('https://local.test/')).json();
    assert.equal((await run()).state,'current');
    assert.match((await run()).error,/HTTP 307/);
    assert.deepEqual(calls,Array(2).fill(['POST','https://uas-forge.com/api/wingman/report/refresh',true,false]));
  } finally {await runtime.dispose();}
});

test('real Worker responses settle shared reservations once using upstream usage only',async()=>{
  const source=`export { ModelBudget } from './workers/model-budget.mjs';
    import codex from './workers/codex-proxy.js';
    import groq from './workers/groq-proxy.js';
    import {readModelBudget} from './workers/proxy-policy.mjs';
    export default {async fetch(req,env) {
      const path=new URL(req.url).pathname;
      return path==='/budget' ? readModelBudget(req,env) : (path==='/groq'?groq:codex).fetch(req,env);
    }};`;
  const bundle=await build({stdin:{contents:source,resolveDir:fileURLToPath(new URL('..',import.meta.url))},
    bundle:true,format:'esm',platform:'browser',external:['cloudflare:workers'],write:false});
  let incomplete=false;
  const runtime=new Miniflare(convertV4MiniflareOptions({modules:true,script:bundle.outputFiles[0].text,
    compatibilityDate:'2026-09-09',durableObjects:{MODEL_BUDGET:{className:'ModelBudget',useSQLite:true}},
    bindings:{WINGMAN_PROXY_SECRET:'fixture',OPENAI_API_KEY:'fake',GROQ_API_KEY:'fake'},
    outboundService:async req=>req.url.includes('groq.com')
      ? Response.json({choices:[{message:{content:'Answer'}}],usage:incomplete?{}:{prompt_tokens:80,completion_tokens:11,total_tokens:91}})
      : Response.json({status:'completed',output:[{content:[{type:'output_text',text:'Answer'}]}],
        usage:{input_tokens:125,output_tokens:77,total_tokens:202}})}));
  const call=async path=>(await runtime.dispatchFetch('https://local.test/'+path,{method:'POST',headers:{'X-Proxy-Secret':'fixture'},
    body:JSON.stringify({pool:'refresh',usage:{total_tokens:1},messages:[{role:'user',content:'hello'}]})})).json();
  try {
    assert.equal((await call('budget')).limits.units,500000);
    const [primary,backup]=await Promise.all([call('codex'),call('groq')]);
    assert.equal(primary.text,'Answer');assert.equal(backup.choices[0].message.content,'Answer');
    const result=await call('budget');
    assert.equal(result.requests,2);assert.equal(result.settled,2);assert.equal(result.units,293);
    assert.equal(result.groups.chat.units,202);assert.equal(result.groups.groq.units,91);
    assert.equal(result.groups.refresh,undefined);
    incomplete=true;
    await call('groq');
    const missing=await call('budget');
    assert.equal(missing.settled,2);assert.ok(missing.units>1293);
  } finally {await runtime.dispose();}
});
