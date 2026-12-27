import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {gunzipSync,gzipSync} from 'node:zlib';
import {randomBytes,createHash} from 'node:crypto';
import builder from '../tools/build_research_index.cjs';
import ask from '../forge-source/ask-pie-retrieval.js';
import worker from '../workers/forge-data.js';
import {readResearchStaticJSON} from '../workers/research-static-transport.mjs';
import {loadActiveRetrievalPolicy} from '../workers/retrieval-policy.mjs';

const fixture=()=>({schema_version:1,meta:{generated_at:new Date().toISOString(),input_revision:'source-snapshot'},counts:{article:4},
  records:ask.articleRecords(Array.from({length:4},(_,i)=>({aid:String(i),title:'Shahed evidence '+i,
    summary:'Source evidence '.repeat(20),url:'https://source.test/'+i}))).map(ask.compactRecord)});

function files(index) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'research-transport-'));
  builder.writeResearchIndex(index,path.join(dir,'research_index.json'),{encoded:1500,decoded:100000});
  return {dir,metadata:fs.readFileSync(path.join(dir,'research_index.metadata.json')),gzip:fs.readFileSync(path.join(dir,'research_index.json.gzip'))};
}
function assets(data, overrides={}) {
  const calls=[];
  return {calls,fetch:async request=>{
    const name=new URL(request.url).pathname;calls.push(name);
    assert.equal(request.headers.get('Accept-Encoding'),name.endsWith('.json')&&!name.endsWith('metadata.json')?null:'identity');
    if(Object.hasOwn(overrides,name))return overrides[name]();
    if(name==='/research_index.metadata.json')return new Response(data.metadata);
    if(name==='/research_index.json.gzip')return new Response(data.gzip,{headers:{'Content-Type':'application/gzip','Content-Encoding':'identity'}});
    return new Response('missing',{status:404});
  }};
}

test('generator selects lossless gzip, removes stale format, and preserves all search/detail projections',async()=>{
  const index=fixture(), data=files(index);
  try {
    const raw=JSON.stringify(index);
    assert.equal(gunzipSync(data.gzip).toString(),raw);
    assert.equal(fs.existsSync(path.join(data.dir,'research_index.json')),false);
    const binding=assets(data);
    assert.equal(await readResearchStaticJSON(binding,'https://site.test/api/data?type=research_index'),raw);
    assert.equal(binding.calls.length,2);
    const unavailablePolicy=await loadActiveRetrievalPolicy({},'research-index-v1');
    const policyContext={retrievalPolicy:unavailablePolicy.runtime,policyReceipt:unavailablePolicy.receipt};
    for(const query of ['q=Shahed&limit=100','view=summary','record=article:3']) {
      const binding=assets(data);
      const response=await worker.fetch(new Request('https://site.test/api/data?type=research_index&'+query),{ASSETS:binding});
      assert.equal(response.status,200);
      const payload=await response.json();
      assert.equal(payload.source,'static:/research_index.json.gzip');
      const params=new URLSearchParams(query);
      assert.deepEqual(payload.data,JSON.parse(JSON.stringify(ask.projectResearch(index,params,params.has('q')?policyContext:undefined))));
      assert.equal(binding.calls.length,2);
    }
    builder.writeResearchIndex(index,path.join(data.dir,'research_index.json'));
    assert.equal(fs.readFileSync(path.join(data.dir,'research_index.json'),'utf8'),raw);
    assert.equal(fs.existsSync(path.join(data.dir,'research_index.metadata.json')),false);
    assert.equal(fs.existsSync(path.join(data.dir,'research_index.json.gzip')),false);
  } finally {fs.rmSync(data.dir,{recursive:true,force:true});}
});

test('expanding shared fields restores merchant detail, search order and original citations exactly',()=>{
  const data=fixture();
  const input=ask.supplierRecords({suppliers:[{id:'S',name:'Store'}]}, {offers:[{
    supplier_id:'S',offer_id:'SO-CARDS',identity:{name:'Più & portée',sku:'JON-509'},
    price:{amount:'32',currency:'EUR'},availability:{status:'preorder'},
    observed_at:'2026-12-26',expires_at:'2026-12-29',source_url:'https://shop.test/it/offer'
  }]}, {changes:[]}).map(ask.compactRecord);
  data.records.push(...input);
  data.records[0].citations[0].title='Different source headline';
  data.records[1].searchText='alternate searchable words';
  data.records[2].citations.push({...data.records[2].citations[0],url:'https://second.test/'});
  const expected=JSON.parse(JSON.stringify(data));
  const wire=JSON.parse(JSON.stringify(ask.packResearch(data)));
  assert.ok(JSON.stringify(wire).length<JSON.stringify(expected).length);
  assert.deepEqual(ask.expandResearch(wire),expected);
  for(const q of ['q=JON-509','record=supplier_offer:SO-CARDS','view=summary','q=Shahed','q=alternate']){
    const params=new URLSearchParams(q);
    assert.deepEqual(ask.projectResearch(wire,params),ask.projectResearch(expected,params));
  }
  assert.deepEqual(ask.expandResearch(wire),expected);
  assert.throws(()=>ask.expandResearch({...wire,layout:'other'}),/layout/);
});

test('packed pages retain search matches, aliases and detail without changing the shared snapshot',()=>{
  const index=fixture();
  const boilerplate='the information portal for unmanned air system traffic management utm and counter uas c uas systems';
  index.records[0].searchText='dr'+boilerplate+'one';
  index.records[1].searchText='separate words';
  index.records[1].sourceUrl=index.records[0].sourceUrl;
  index.records[2].searchText+=' archive only';
  const packed=JSON.parse(JSON.stringify(ask.packResearch(index)));
  const before=structuredClone(packed);
  for(const query of ['view=summary','q=drone','q=archive+Shahed&limit=1&offset=1',
    'q=only&record_type=article','scope=uas','record=article:3&view=summary','q=missing']) {
    const params=new URLSearchParams(query);
    assert.deepEqual(ask.projectResearch(packed,params),ask.projectResearch(index,params),query);
  }
  assert.equal(ask.projectResearch(packed,new URLSearchParams('q=drone')).total_matches,1);
  assert.deepEqual(packed,before);
  assert.throws(()=>ask.projectResearch({...packed,layout:'unknown'},new URLSearchParams('view=summary')),/layout/);
});

test('expanded supplier catalogs share repeated search fragments without changing text or option pricing',()=>{
  const offer = {
    supplier_id:'SHOP',offer_id:'SO-CATALOG',identity:{name:'Tête & poignée 5 mm',sku:'CZ-802'},
    price:{amount:'12.95',amount_max:'33.40',currency:'EUR'},availability:{status:'preorder'},
    observed_at:'2026-12-26',expires_at:'2026-12-29',source_url:'https://store.test/kit/tete-poignee?lang=it&pack=2'
  };
  const example=fixture();
  example.records.push(...ask.supplierRecords({suppliers:[{id:'SHOP',name:'Fixture'}]}, {offers:[offer]}, {changes:[]}).map(ask.compactRecord));
  const item=example.records.at(-1);
  const prefix=ask.normalize(item.title+' '+item.summary);
  const suffix=' '+[item.sourceUrl,item.sourceUrl,item.title,item.summary,'sku cz 802 truncated produc'].map(ask.normalize).join(' ');
  item.searchText=prefix+suffix;
  const older=JSON.parse(JSON.stringify(example));
  const packed=JSON.parse(JSON.stringify(ask.packResearch(example)));
  assert.equal(packed.layout,'shared-record-fields-v2');
  assert.ok(packed.records.at(-1).fields[6].length<suffix.length/2);
  assert.deepEqual(ask.expandResearch(packed),older);
  for (const query of ['q=CZ-802','q=tete&record_type=supplier_offer','record=supplier_offer:SO-CATALOG']) {
    const params=new URLSearchParams(query);
    assert.deepEqual(ask.projectResearch(packed,params),ask.projectResearch(older,params));
  }

  // A cached v1 snapshot has a literal tail, even when it contains token
  // letters. Keep irregular or non-normalized search terms literal in v2 too.
  const literal=' UST — literal';
  item.searchText=prefix+literal;
  assert.deepEqual(ask.expandResearch(ask.packResearch(example)),example);
  const legacy={...packed,layout:'shared-record-fields-v1',records:[packed.records.at(-1)]};
  legacy.records[0].fields[6]=literal;
  assert.deepEqual(ask.expandResearch(legacy).records,[item]);
});

test('legacy plain index retains its API shape after confirming the manifest is absent',async()=>{
  const index=fixture();let calls=0;
  const response=await worker.fetch(new Request('https://site.test/api/data?type=research_index&q=Shahed'),{ASSETS:{fetch:async request=>{
    calls++;return new URL(request.url).pathname.endsWith('.metadata.json')?new Response('Missing',{status:404}):Response.json(index);
  }}});
  assert.equal(response.status,200);assert.equal(calls,2);
  const unavailablePolicy=await loadActiveRetrievalPolicy({},'research-index-v1');
  const policyContext={retrievalPolicy:unavailablePolicy.runtime,policyReceipt:unavailablePolicy.receipt};
  assert.deepEqual((await response.json()).data,JSON.parse(JSON.stringify(ask.projectResearch(index,new URLSearchParams({q:'Shahed'}),policyContext))));
});

test('generator fails before writing when decoded or encoded bounds would be exceeded',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'research-limit-')),output=path.join(dir,'research_index.json');
  try {
    fs.writeFileSync(output,'last-good');
    assert.throws(()=>builder.writeResearchIndex(fixture(),output,{encoded:1,decoded:10}),/decoded/);
    assert.throws(()=>builder.writeResearchIndex({random:randomBytes(1000).toString('hex')},output,{encoded:40,decoded:3000}),/Pages/);
    assert.equal(fs.readFileSync(output,'utf8'),'last-good');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

for(const variant of ['hash','length','unknown-codec','null-metadata','truncated-gzip','missing-gzip','http-gunzip','metadata-overflow','encoded-overflow']) {
  test('research compressed fallback fails closed for '+variant,async()=>{
    const data=files(fixture());
    try {
      const metadata=JSON.parse(data.metadata),overrides={
        '/research_index.json':()=>Response.json(fixture()),
        '/static/research_index.json':()=>Response.json(fixture()),
      };
      if(variant==='hash')metadata.sha256='0'.repeat(64);
      if(variant==='length')metadata.uncompressed_bytes--;
      if(variant==='unknown-codec')metadata.encoding='brotli';
      data.metadata=JSON.stringify(variant==='null-metadata'?null:metadata);
      if(variant==='truncated-gzip')data.gzip=data.gzip.subarray(0,20);
      if(variant==='missing-gzip')overrides['/research_index.json.gzip']=()=>new Response('missing',{status:404});
      if(variant==='http-gunzip')overrides['/research_index.json.gzip']=()=>new Response(data.gzip,{headers:{'Content-Encoding':'gzip'}});
      if(variant==='metadata-overflow')data.metadata=' '.repeat(1025);
      if(variant==='encoded-overflow')overrides['/research_index.json.gzip']=()=>new Response(data.gzip,{headers:{'Content-Length':String(25*1024*1024+1)}});
      const binding=assets(data,overrides);
      const response=await worker.fetch(new Request('https://site.test/api/data?type=research_index&q=Shahed'),{ASSETS:binding});
      assert.equal(response.status,503);assert.match((await response.json()).error,/integrity/);
      assert.ok(binding.calls.length<=2);
      assert.equal(binding.calls.includes('/research_index.json'),false);
    } finally {fs.rmSync(data.dir,{recursive:true,force:true});}
  });
}

test('encoded body is bounded even without Content-Length and the stream is canceled on overflow',async()=>{
  const data=files(fixture());let canceled=false;
  try {
    const binding=assets(data,{'/research_index.json.gzip':()=>new Response(new ReadableStream({
      pull(controller){controller.enqueue(new Uint8Array(1024*1024));},
      cancel(){canceled=true;}
    }))});
    await assert.rejects(readResearchStaticJSON(binding,'https://site.test/api/data'),/limit/);
    assert.equal(canceled,true);
    assert.equal(binding.calls.length,2);
  } finally {fs.rmSync(data.dir,{recursive:true,force:true});}
});

test('production overlap: current gzip wins over the still-fresh prior plain publication',async t=>{
  const observed=JSON.parse(fs.readFileSync(new URL('./fixtures/research_publication_overlap.json',import.meta.url)));
  t.mock.method(Date,'now',()=>Date.parse(observed.captured_at));
  const current=fixture(), old={schema_version:1,...observed.older_plain,records:[]};
  current.meta.generated_at=observed.captured_at;
  assert.ok(Date.now()-Date.parse(old.meta.generated_at)<72*3600000);
  assert.ok(observed.current_gzip_manifest.uncompressed_bytes>25*1024*1024);
  const data=files(current);
  try {
    const binding=assets(data,{'/research_index.json':()=>Response.json(old),'/static/research_index.json':()=>Response.json(old)});
    const response=await worker.fetch(new Request('https://site.test/api/data?type=research_index&view=summary'),{ASSETS:binding});
    assert.equal(response.status,200);
    const payload=await response.json();
    assert.equal(payload.source,'static:/research_index.json.gzip');
    assert.equal(payload.data.meta.input_revision,'source-snapshot');
    assert.equal(payload.data.counts.article,4);
    assert.deepEqual(binding.calls,['/research_index.metadata.json','/research_index.json.gzip']);
  } finally {fs.rmSync(data.dir,{recursive:true,force:true});}
});

test('compression never bypasses the existing research freshness gate',async()=>{
  const index=fixture();index.meta.generated_at='2020-01-01T00:00:00Z';
  const data=files(index);
  try {
    const response=await worker.fetch(new Request('https://site.test/api/data?type=research_index&q=Shahed'),{ASSETS:assets(data)});
    assert.equal(response.status,503);
    assert.equal(response.headers.get('X-Data-Freshness'),'stale');
  } finally {fs.rmSync(data.dir,{recursive:true,force:true});}
});

test('build accepts the same verified JSON from the compressed Pages publication and rejects corruption',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pages-transport-'));
  try {
    const rows=[{aid:'synthetic',title:'Example record',summary:'Synthetic résumé',url:'https://example.org/a'}];
    const plain=Buffer.from(JSON.stringify(rows));
    const hash=createHash('sha256').update(plain).digest('hex');
    const srcHash='a'.repeat(64);
    const upstreamRef='b'.repeat(40);
    const metadata={schema:'kv-json-gzip-v1',encoding:'gzip',uncompressed_bytes:plain.length,sha256:hash};
    fs.writeFileSync(path.join(dir,'intel_articles.json'),plain);
    fs.writeFileSync(path.join(dir,'publication_inputs.json'),JSON.stringify({schema_version:1,inputs:{
      'intel-db/articles.json':{status:'selected_input',revision_verified:true,upstream_ref:upstreamRef,sha256:srcHash,destinations:['intel_articles.json'],
        projections:{'intel_articles.json':{source_sha256:srcHash,sha256:hash,transform:'intel-article-body-prefix-0-v1',body_prefix_chars:0,transport:'gzip-v1'}}}
    }}));
    const options={generatedAt:'2026-01-01T00:00:00Z'};
    const original=builder.buildResearchIndex(dir,options);
    fs.writeFileSync(path.join(dir,'intel_articles.json.gzip'),gzipSync(plain));
    fs.writeFileSync(path.join(dir,'intel_articles.metadata.json'),JSON.stringify(metadata));
    // A stale plain file must not supersede the attested compressed file.
    fs.writeFileSync(path.join(dir,'intel_articles.json'),'[]');
    const result=builder.buildResearchIndex(dir,options);
    assert.equal(result.meta.inputs.intel_articles.sha256,hash);
    assert.equal(result.meta.inputs.intel_articles.revision_verified,true);
    assert.equal(result.meta.inputs.intel_articles.upstream_ref,upstreamRef);
    assert.deepEqual(result.counts,original.counts);
    fs.writeFileSync(path.join(dir,'intel_articles.metadata.json'),JSON.stringify({...metadata,sha256:'0'.repeat(64)}));
    assert.throws(()=>builder.buildResearchIndex(dir,options),/integrity/);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('framed snapshots have integrity-checked, independently parseable row groups', async t => {
  const input=fixture();
  const data={...input,records:Array.from({length:129},(_,i)=>({...input.records[i%4],id:'R'+i}))};
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'research-rows-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const bytes=Buffer.byteLength(JSON.stringify(data));
  const out=path.join(dir,'research_index.json');
  builder.writeResearchIndex(data,out,{encoded:20000,decoded:bytes-1});
  const manifest=JSON.parse(fs.readFileSync(path.join(dir,'research_index.metadata.json')));
  const compressed=fs.readFileSync(out+'.gzip');
  const raw=gunzipSync(compressed);
  assert.equal(manifest.framing,'research-rows-v1');
  assert.equal(manifest.uncompressed_bytes,raw.length);
  assert.equal(manifest.sha256,createHash('sha256').update(raw).digest('hex'));
  assert.deepEqual(ask.expandResearch(JSON.parse(raw)),data);
  const blocks=raw.toString().split('\n');
  assert.equal(blocks.pop(),']}');
  assert.ok(blocks.shift().endsWith('"records":['));
  assert.deepEqual(blocks.map(line=>JSON.parse('['+line.replace(/,$/,'')+']').length),[64,64,1]);
  const binding=assets({metadata:JSON.stringify({...manifest,framing:'unsupported'}),gzip:compressed});
  await assert.rejects(readResearchStaticJSON(binding,'https://site.test/api/data'),/framing/);
});
