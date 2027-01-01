const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const dossiers = require('../forge-source/record-dossiers.js');
const adapter = fs.readFileSync(require.resolve('../forge-source/forge-static-adapter.js'), 'utf8');
const reference = {pid:'MTR-REF',name:'Test motor 90KV',category:'motors',model_only:true};
const regular = {pid:'MTR-REG',name:'Normal motor',category:'motors'};
const parts = [reference, regular];

async function client(directory) {
  const window = {document:{documentElement:{dataset:{catalogDirectory:String(directory)}}}};
  window.fetch = async () => Response.json({components:{motors:parts}});
  const context = {window,schemaData:{},Response,AbortController,URLSearchParams,setTimeout,clearTimeout};
  context.fetch = (...args)=>window.fetch(...args);
  vm.runInNewContext(adapter,context);
  await window.__forgeAdapterReady;
  return context;
}
test('Browse includes reference motors without mutating the original public records',async()=>{
  const {window}=await client(true);
  const data=await (await window.fetch('/api/components/?category=motors')).json();
  assert.equal(data.find(p=>p.pid===reference.pid).schema_data.model_only,true);
  assert.equal(parts.length,2);
});
test('Builder, category API, PID lookup and schema omit reference motors',async()=>{
  const {window,schemaData}=await client(false);
  assert.deepEqual(schemaData.motors,[regular]);
  for (const query of ['category=motors','pids=MTR-REG,MTR-REF']) {
    const rows=await (await window.fetch('/api/components/?'+query)).json();
    assert.deepEqual(rows.map(p=>p.pid),[regular.pid]);
  }
});
test('Model-only motors cannot supply or receive an alternative recommendation',()=>{
  assert.deepEqual(dossiers.candidateAlternatives(regular,parts,'component'),[]);
  assert.deepEqual(dossiers.candidateAlternatives(reference,parts,'component'),[]);
});
test('Direct Builder loading excludes references from both the grid and flat search',()=>{
  const html=fs.readFileSync(require.resolve('../forge-source/index.html'),'utf8');
  const start=html.indexOf('// The category grid and filters');
  const end=html.indexOf('// Retain missing IDs',start);
  assert.ok(start>=0 && end>start);
  const ctx={DB:{components:{motors:parts}},allParts:[]};
  vm.runInNewContext(html.slice(start,end),ctx);
  assert.deepEqual(ctx.DB.components.motors,[regular]);
  assert.deepEqual(Array.from(ctx.allParts,p=>p.pid),[regular.pid]);
});
