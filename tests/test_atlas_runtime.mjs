import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

test('Atlas edge runtime serves and caches the scheduled grid without direct feeds',async()=>{
  const source=await readFile(new URL('../workers/atlas-traffic.mjs',import.meta.url),'utf8');
  let calls=0;
  const grid={at:Date.now(),cells:[[15,7]]};
  const runtime=new Miniflare(convertV4MiniflareOptions({
    modules:true,script:source+'\nexport default {fetch:traffic};',
    compatibilityDate:'2026-05-03',compatibilityFlags:['nodejs_compat'],kvNamespaces:['PIE_DB'],
    outboundService:async req=>{
      calls++;
      if(req.url.startsWith('https://raw.githubusercontent.com/'))return Response.json({air:grid,sea:grid});
      return new Response(null,{status:503});
    }
  }));
  try{
    for(let i=0;i<2;i++){
      const response=await runtime.dispatchFetch('https://example.org/api/atlas-traffic');
      assert.equal(response.status,200);
      assert.deepEqual(await response.json(),{air:grid,sea:grid});
      assert.equal(calls,1);
    }
  }finally{await runtime.dispose()}
});
