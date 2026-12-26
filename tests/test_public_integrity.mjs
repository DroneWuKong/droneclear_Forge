import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import catalog from '../tools/prepare_catalog.cjs';
import values from '../forge-source/builder-values.js';
import data from '../workers/forge-data.js';
import {projectDaily} from '../forge-source/patterns-daily.mjs';

test('conflicts survive normalization, never enter totals, and are named in exports',()=>{
  const part = {pid:'x', name:'Test', price_usd:24, approx_price:124.99, weight_g:75, schema_data:{weight_g:101}};
  const items = [{pid:'x',qty:4}];
  const before = values.rows(items,[part]);
  values.normalize(part);
  assert.equal(part.weight_g,null);
  assert.equal(part.price_usd,null);
  assert.deepEqual(values.rows(items,[part]),before);
  assert.deepEqual(values.totals(before),{price:0,weight:0,unknownPrices:1,unknownWeights:1});
  assert.match(values.csv(before),/Price conflict.*Weight conflict/);
  assert.equal(values.normalize({weight_g:9,schema_data:{weight_g:-2}}).weight_g,9);
  assert.equal(values.normalize({price_usd:250,approx_price:'$250–$300'}).price_usd,null);
  assert.equal(values.normalize({price_usd:25}).approx_price,25);
});

test('all example relations resolve, manufacturer profiles stay separate and unknown claims stay unknown',()=>{
  const db = JSON.parse(readFileSync(new URL('../forge-source/forge_database.json',import.meta.url)));
  catalog.prepare(db);
  assert.equal(db.components.uas_nexus_syndicate,undefined);
  const ids = new Set(Object.values(db.components).flat().map(p=>p.pid));
  for (const m of db.drone_models) for (const ref of Object.values(m.relations||{}).flat()) assert.ok(ids.has(ref.pid||ref));
  assert.ok(ids.has('RCV-1000') && ids.has('RCV-1008'));
  const row = {ndaa_compliant:true,compliance:{ndaa_compliant:true,note:'legacy NDAA claim'}};
  catalog.screen(row);
  assert.equal(row.ndaa_compliant,null);
  assert.equal(row.compliance.note,undefined);
  const reviewed = {ndaa_compliant:false,ndaa_evidence:{source_url:'https://example.org/review',scope:'test',
    configuration:'A',reviewed_at:'2025-01-01'}};
  catalog.screen(reviewed);
  assert.equal(reviewed.ndaa_compliant,false);
  assert.throws(()=>catalog.prepare({components:{parts:[{name:'No ID'}]}}),/Invalid or duplicate/);
  assert.throws(()=>catalog.prepare({components:{},drone_models:[{relations:{receivers:[{pid:'missing'}]}}]}),/Unresolved/);
});

test('Pages publication wins over independent fresh KV and rejects mixed, missing and stale files',async()=>{
  const revision = 'c'.repeat(40);
  const payload = stamp => JSON.stringify({generated_at:stamp,overall_score:72});
  const fresh = payload(new Date().toISOString());
  async function request(raw, expected=raw) {
    const manifest = {revision, files:{data_quality_score:createHash('sha256').update(expected).digest('hex')}};
    let reads = 0;
    const result = await data.fetch(new Request('https://uas-patterns.com/api/data?type=data_quality_score'),{
      PIE_OUTPUTS:{get:async()=>{reads++;return fresh;}},
      ASSETS:{fetch:async r=>new URL(r.url).pathname==='/patterns-release.json'?Response.json(manifest):
        raw ? new Response(raw) : new Response('',{status:404})}});
    assert.equal(reads,0);
    return result;
  }
  const response = await request(fresh);
  assert.equal(response.headers.get('x-publication-revision'),revision);
  assert.equal((await response.json()).data.overall_score,72);
  assert.equal((await request(fresh,'different')).status,503);
  assert.equal((await request('')).status,503);
  assert.equal((await request(payload('2001-01-01'))).status,503);
});

test('daily totals respect filters before pagination and preserve global denominators',()=>{
  const rows = Array.from({length:16},(_,i)=>({id:'x'+i,title:'Example',change_schema_version:1,
    change_kind:i?'unchanged':'changed',last_verified_at:'2026-01-02'}));
  const page = projectDaily(rows,new URLSearchParams('state=unchanged&limit=10&offset=10'));
  assert.equal(page.filtered_counts.changed,0);
  assert.equal(page.counts.changed,1);
  assert.equal(page.total,15);
  assert.equal(page.items.length,5);
  const none=projectDaily(rows,new URLSearchParams('q=absent'));
  assert.equal(none.total,0); assert.equal(none.filtered_counts.changed,0);
});

test('reviewed evidence is conditional on identity and the exact conflicting pair',()=>{
  const {parts}=JSON.parse(readFileSync(new URL('../tools/reviewed_catalog.json',import.meta.url)));
  assert.equal(Object.keys(parts).length,82);
  let weights=0, offers=0;
  for(const [pid,r] of Object.entries(parts)) {
    const [weight_g,nested]=r.prior_weight_g;
    const [price_usd,approx_price]=r.prior_price_usd||[];
    const part={pid,name:r.name,weight_g,schema_data:{weight_g:nested},price_usd,approx_price};
    const apply=p=>catalog.prepare({components:{test:[p]}});
    const changed=structuredClone(part);
    changed.name+=' revised';
    apply(changed);
    assert.equal(changed.catalog_review,undefined);
    const fresh=structuredClone(part);
    fresh.weight_g=999;
    apply(fresh);
    assert.equal(fresh.catalog_review?.weight_g,undefined);
    apply(part);
    assert.deepEqual(part.catalog_review.weight_g.prior,r.prior_weight_g);
    assert.equal(part.weight_g,r.weight_g);
    assert.equal(part.schema_data.weight_g,r.weight_g);
    assert.equal(Boolean(part.catalog_conflicts?.weight_g),r.weight_g===null);
    if (r.weight_g) weights++;
    if (r.prior_price_usd) {
      assert.equal(part.price_usd,r.price_usd);
      assert.equal(part.approx_price,r.price_usd);
      if(r.price_usd) offers++;
    }
  }
  assert.deepEqual([weights,offers],[76,6]);
});
