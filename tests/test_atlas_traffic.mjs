import {test} from 'node:test';
import assert from 'node:assert/strict';
import {airSample,shipSample,traffic} from '../workers/atlas-traffic.mjs';
const now=Date.UTC(2026,4,1,13,10);
test('suppress sparse cells and strip identifiers, duplicates, old and invalid positions',()=>{
 const ac=Array.from({length:5},(_,i)=>({hex:'id'+i,flight:'example',seen_pos:2,lon:24,lat:52}));
 ac.push(ac[0],{...ac[0],hex:'late',seen_pos:170},{...ac[0],hex:'bad',lat:null},{...ac[0],hex:'alone',lat:1});
 assert.deepEqual(airSample(JSON.stringify({now,ac}),now),{at:now,cells:[[128,5]]});
 assert.throws(()=>airSample(JSON.stringify({now,ac}),now+1900000));
});
test('select the last completed hour and deduplicate reported locations',()=>{
 const lines=[0,1,2,3,4,4].map(i=>'SHIP 2026 05 01 12 52.'+i+' 24 1 2 3 4 5 6 7 8');
 lines.push(lines[0].replace(' 12 ',' 13 '));
 assert.deepEqual(shipSample(lines.join('\n'),now),{at:Date.UTC(2026,4,1,12),cells:[[128,5]]});
});
test('cached response is rebuilt with a strict output schema and independent expiry',async()=>{
 const saved={checked:Date.now(),air:{at:Date.now(),cells:[[10,10,'other'],[11,2],[999,80]],additional:true},sea:{at:1,cells:[]}};
 const env={PIE_DB:{get:async()=>saved}};
 assert.deepEqual(await (await traffic({method:'GET'},env)).json(),{air:{at:saved.air.at,cells:[[10,10]]},sea:null});
 assert.equal((await traffic({method:'POST'},env)).status,405);
});
test('scheduled counts work even with an unavailable edge cache',async t=>{
 const now=Date.now();
 const sample={at:now,cells:[[20,8,'untrusted'],[4,2]]};
 t.mock.method(globalThis,'fetch',async (url,options)=>{
   assert.equal(options.redirect,"manual");
   assert.match(url,/^https:\/\/raw\.githubusercontent\.com\//);
   return Response.json({air:sample,sea:sample});
 });
 const fail=async()=>{throw Error('unavailable')};
 const result=await traffic({method:'GET'},{PIE_DB:{get:fail,put:fail}});
 assert.equal(result.status,200);
 assert.deepEqual((await result.json()).air,{at:now,cells:[[20,8]]});
});
