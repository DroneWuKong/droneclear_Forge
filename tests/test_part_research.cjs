const {test} = require('node:test');
const assert = require('node:assert/strict');
const research = require('../forge-source/part-research.js');
const flags = ['tsmc-foundry','flir-boson-640','nvidia-jetson-orin-nx','nvidia-jetson-orin-nx-16gb']
  .map(component_id=>({id:component_id,component_id}));
test('single-letter and brand fragments never identify a part',()=>{
  const resolve=research.index(flags);
  for (const p of [
    {pid:'ANT-1006',name:'ORT Walksnail/Fatshark 5.8GHz',manufacturer:'O.R.T'},
    {pid:'MTR-1023-K1155',name:'T-Motor VELOX V3008 Cinematic Motor — 1155KV',manufacturer:'T-Motor'},
    {pid:'TCAM-0002',manufacturer:'Teledyne FLIR',name:'Teledyne FLIR Boson+ 640'},
    {pid:'x',manufacturer:'NVIDIA',name:'NVIDIA Jetson Orin NX 16GB case'}
  ]) assert.deepEqual(resolve(p).all,[]);
});
test('aliases, exact revisions, namespaces, Unicode and short identifiers',()=>{
  const resolve=research.index([...flags,{id:'a',component_id:'P'}, {id:'b',component_id:'P',component_namespace:'forge'},
    {id:'c',manufacturer:'光学',model:'X2',hardware_revision:'B'}]);
  assert.deepEqual(resolve({pid:'P',manufacturer:'光学',model:'X2',hardware_revision:'B'}).all.map(f=>f.id),['b','c']);
  assert.equal(resolve({manufacturer:'光学',model:'X2',hardware_revision:'A'}).all.length,0);
  for(const name of ['','!!!','generic','unknown','various','x','motor'])assert.equal(research.index([{id:'a',manufacturer:'Acme',model:name}])({manufacturer:'Acme',model:name}).all.length,0);
  const p={pid:'COMP-0007',name:'NVIDIA Jetson Orin NX 16GB',manufacturer:'NVIDIA'};
  assert.deepEqual(resolve(p).all.map(f=>f.scope),['Part','Family']);
  assert.equal(resolve({...p,name:'NVIDIA Jetson Orin NX 8GB'}).all.length,0);
  assert.equal(resolve({pid:'TCAM-0001',manufacturer:'Teledyne FLIR',name:'Teledyne FLIR Boson 640'}).all[0].scope,'Family');
});
test('deduplicate, retain uncapped results and cap categories separately',()=>{
  const a=Array.from({length:6},(_,i)=>({id:String(i),component_id:i<3?'motors':'P',component_namespace:i<3?undefined:'forge',severity:'high',flag_type:'compliance'}));
  const r=research.index([...a,...a])({pid:'P'},'motors');
  assert.equal(r.all.length,6);assert.equal(r.shown.length,4);
  assert.ok(r.shown.filter(f=>f.scope==='Category').length<=2);
});
test('a shared model, a broader scope or another namespace cannot designate one variant',()=>{
  const p={pid:'P',manufacturer:'Acme',model:'X2'};
  const f={id:'match',manufacturer:'Acme',model:'X2'};
  const resolver=research.index([f,{id:'wrong',component_namespace:'other',component_id:'P'},
    {id:'family',scope:'family',forge_pid:'P'},{id:'maker',manufacturer:'Acme',scope:'manufacturer'}],
    [p,{...p,pid:'Q'}]);
  assert.deepEqual(resolver(p).all.map(x=>x.scope),['Manufacturer']);
  assert.equal(research.index([f],[p])(p).all[0].scope,'Part');
});
