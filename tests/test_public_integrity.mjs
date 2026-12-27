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

test('all remaining disputes have a guarded decision and consistent totals',()=>{
  const {parts,reviewed_on}=JSON.parse(readFileSync(new URL('../tools/catalog_reconciliation.json',import.meta.url)));
  const apply=p=>catalog.prepare({components:{test:[p]}});
  const counts={weight_g:0,price_usd:0};
  assert.equal(Object.keys(parts).length,2989);
  assert.ok(Number.isFinite(Date.parse(reviewed_on)));
  for(const [pid,r] of Object.entries(parts)) {
    const [weight_g,nested]=r.weight_g?.prior || [];
    const [price_usd,approx_price]=r.price_usd?.prior || [];
    const category = r.scope?.category ?? (r.scope?.kind === 'included' ? 'receivers' : 'test');
    const item={pid,name:r.name,link:r.listing,category,
      ...(r.scope?.tag && {manufacturer:r.scope.manufacturer,form_factor:r.scope.form_factor,tags:[r.scope.tag]}),...r.hardware?.expected,...r.identifiers?.expected,weight_g,schema_data:{...r.identifiers?.expected?.schema_data,weight_g:nested},price_usd,approx_price};
    const part=structuredClone(item);
    apply(part);
    for (const field of Object.keys(counts)) {
      const decision=r[field];
      if (!decision) continue;
      counts[field]++;
      const {prior,value,status,source,note}=decision;
      assert.equal(prior.length,2,pid);
      assert.notEqual(prior[0],prior[1],pid);
      assert.ok(prior.every(Number.isFinite),pid);
      assert.ok(note.trim() && status.trim(),pid);
      if (source) {
        const url=new URL(source);
        assert.equal(url.protocol,'https:');
        assert.equal(url.username+url.password+url.hash,'',pid);
        if (url.search) {
          // Matek identifies products with a portfolio slug in the query string.
          assert.equal(url.origin+url.pathname,'https://www.mateksys.com/',pid);
          assert.match(url.search,/^\?portfolio=[a-z0-9-]+$/,pid);
        }
        assert.doesNotMatch(source,/%3f|%23|srsltid|utm_/i,pid);
      }
      if (value!==null) assert.ok(source && value>0 && Number.isFinite(value),pid);
      assert.equal(status==='supported',value!==null,pid);
      const scope=field==='weight_g' && r.scope;
      const evidence={prior,source,note,status,reviewed_on};
      if (scope) {
        assert.equal(value,null,pid);
        assert.ok(source && r.references?.length,pid);
        assert.ok(['software','included'].includes(scope.kind),pid);
        evidence.scope=scope.kind;
        if (scope.hosts) evidence.hosts=[]; // no host rows in this fixture
      }
      assert.deepEqual(part.catalog_review[field],evidence,pid);
      assert.equal(part[field],value,pid);
      assert.equal(field==='weight_g'?part.schema_data.weight_g:part.approx_price,value,pid);
      assert.deepEqual(part.catalog_conflicts?.[field],value===null&&!scope?prior:undefined,pid);
      const total=values.totals(values.rows([{pid,qty:3}],[part]));
      assert.equal(field==='weight_g'?total.weight:total.price,3*(value??0),pid);
      assert.equal(field==='weight_g'?total.unknownWeights:total.unknownPrices,Number(value===null),pid);
      const updated=structuredClone(item);
      updated[field]=prior[1];
      apply(updated);
      assert.equal(updated[field],prior[1],pid);
      assert.equal(updated.catalog_review?.[field],undefined,pid);
      const changed=structuredClone(item);
      changed[field]=prior[0]+12345;
      apply(changed);
      assert.equal(changed.catalog_review?.[field],undefined,pid);
      assert.equal(changed[field],null,pid);
    }
    const again=structuredClone(part);
    apply(again);
    assert.deepEqual(again,part,pid);
  }
  assert.deepEqual(counts,{weight_g:2987,price_usd:87});
  for (const override of [{pid:'another'},{name:'another'},{link:'https://example.org/another'}]) {
    const r=parts['FRM-1001'];
    const p={pid:'FRM-1001',name:r.name,link:r.listing,weight_g:r.weight_g.prior[0],
      schema_data:{weight_g:r.weight_g.prior[1]},...override};
    apply(p);
    assert.equal(p.catalog_review,undefined);
    assert.equal(values.weight(p),null);
  }
  assert.equal(parts['FRM-1001'].weight_g.value,13.11);
  assert.equal(parts['CAM-1003'].price_usd.value,49.99);
  assert.equal(parts['VTX-1049'].price_usd.value,null);
  assert.equal(parts['TCAM-0023'].weight_g.status,'limit');
});

test('source decisions distinguish net, configured, and maximum weights',()=>{
  const {parts}=JSON.parse(readFileSync(new URL('../tools/catalog_reconciliation.json',import.meta.url)));
  for (const [pid,expected,detail] of [
    ['PRP-1010',4.2,/clear variant/],
    ['ANT-1015',42,/pair.*packaging/],
    ['VTX-1014',8.2,/excluding lens mount/],
    ['VTX-1050',32,/Pro air unit/],
    ['BAT-1301',69.9,/tested INR-21700-P50B/],
    ['BAT-1300',68,/maximum of 70 g/],
    ['BAT-1313',65.2,/tested 40PL.*maximum of 67 g/],
    ['MTR-1048',null,/depending on winding/],
    ['PRP-1085',0.83,/1\.66 g per pair/],
    ['SENS-0021',245,/Camera only/],
    ['SENS-0022',460,/Camera with DLS 2/],
  ]) {
    const {value,note}=parts[pid].weight_g;
    assert.equal(value,expected,pid);
    assert.match(note,detail,pid);
  }
  assert.equal(parts['GPS-1048'].weight_g.source,'https://www.mateksys.com/?portfolio=m10-5883');
});

test('calculated assembly weights match the cited component masses',()=>{
  const {parts}=JSON.parse(readFileSync(new URL('../tools/catalog_reconciliation.json',import.meta.url)));
  let checked=0, averages=0;
  for(const [pid,{weight_g:field}] of Object.entries(parts)){
    if (field?.note.includes('average per propeller')) {
      const [,grams,count]=field.note.match(/\(([\d.]+) g for (\d+) pieces\)/);
      assert.equal(field.value,Number((Number(grams)/Number(count)).toFixed(3)),pid);
      averages++;
    }
    if (!field?.note.includes(' + ') || !field.note.includes(' g)')) continue;
    const terms=field.note.match(/\(([\d. ×+]+) g\)/);
    if (!terms) continue;
    const mass=terms[1].split(' + ').reduce((sum,term)=>
      sum+term.split(' × ').reduce((product,v)=>product*Number(v),1),0);
    assert.ok(field.value>0 && Math.abs(mass-field.value)<1e-8,pid);
    checked++;
  }
  assert.ok(checked>=81);
  assert.ok(averages>=18);
});

test('reviewed descriptions drop obsolete mass claims and preserve revised copy',()=>{
  const {parts}=JSON.parse(readFileSync(new URL('../tools/catalog_reconciliation.json',import.meta.url)));
  for (const pid of ['MTR-1253','MTR-1254','MTR-1265','MTR-1271']) {
    const r=parts[pid];
    const motor={pid,name:r.name,link:r.listing,description:'The TMotor F40 PRO II - 1600KV Brushless Motor.',
      weight_g:r.weight_g.prior[0],schema_data:{weight_g:r.weight_g.prior[1]}};
    const newer={...structuredClone(motor),description:'Revised motor description.'};
    catalog.prepare({components:{motors:[motor]}});
    catalog.prepare({components:{motors:[newer]}});
    assert.equal(motor.description,'The TMotor F40 PRO II Brushless Motor.');
    assert.equal(newer.description,'Revised motor description.');
  }
  const updated=parts['PRP-1227'];
  const prop={pid:'PRP-1227',name:updated.name,link:updated.listing,
    description:'Hurricane, and only weighs 1.7g each (3g with the included M5 adapters).',
    weight_g:updated.weight_g.prior[0],schema_data:{weight_g:updated.weight_g.prior[1]}};
  catalog.prepare({components:{propellers:[prop]}});
  assert.equal(prop.description,'Hurricane.');
  assert.equal(prop.weight_g,1.8);
  const pid='PRP-1034', r=parts[pid];
  for(const [description,expected] of [['Propellers, weighing only 2.3g each.', 'Propellers.'],
      ['Revised product description.', 'Revised product description.']]) {
    const part={pid,name:r.name,link:r.listing,description,weight_g:r.weight_g.prior[0],
      schema_data:{weight_g:r.weight_g.prior[1]}};
    catalog.prepare({components:{propellers:[part]}});
    assert.equal(part.description,expected);
    assert.equal(part.weight_g,4.2);
  }
});

test('LightWare companion records match manufacturer offers and respect newer data',()=>{
  const mirrors=JSON.parse(readFileSync(new URL('../tools/catalog_mirrors.json',import.meta.url)));
  const {parts}=JSON.parse(readFileSync(new URL('../tools/catalog_reconciliation.json',import.meta.url)));
  assert.equal(Object.keys(mirrors).length,13);
  for (const [pid,row] of Object.entries(mirrors)) {
    const r=parts[row.primary];
    assert.equal(row.name,r.name);
    assert.match(r.weight_g.source,/^https:\/\/lightwarelidar\.com\/shop\/[a-z0-9-]+\/$/);
    const p={pid,name:row.name,link:row.listing,weight_g:row.oldMass,price_usd:row.oldPrice,
      description:'Nominal weight '+row.oldMass+'g.'};
    const main={pid:row.primary,name:r.name,url:r.listing,weight_g:r.weight_g.prior[0],
      schema_data:{weight_g:r.weight_g.prior[1]},price_usd:r.price_usd?.prior[0]??995,
      approx_price:r.price_usd?.prior[1]??995};
    const fresh={...p,weight_g:22,price_usd:85};
    catalog.prepare({components:{catalog:[main,p]}});
    catalog.prepare({components:{catalog:[fresh]}});
    assert.equal(fresh.weight_g,22);
    assert.equal(fresh.price_usd,85);
    assert.equal(p.weight_g,main.weight_g);
    assert.equal(p.description,'Nominal weight '+main.weight_g+'g.');
    assert.equal(main.url,r.weight_g.source);
    assert.equal(p.price_usd,row.price);
    assert.equal(main.price_usd,row.price);
  }
});

test('selected windings on the example parts lists retain motor quantity and scope', () => {
  const db = JSON.parse(readFileSync(new URL('../forge-source/forge_database.json',import.meta.url)));
  catalog.prepare(db);
  const motors = new Map(db.components.motors.map(m => [m.pid, m]));
  const examples = new Map(db.drone_models.map(m => [m.pid, m.relations?.motors]));
  for (const [pid, motor, total] of [
    ['MDL-1008','MTR-1102-K1300',244.4],
    ['MDL-1010','MTR-1048-K1300',190.4]
  ]) {
    assert.deepEqual(examples.get(pid),[{pid:motor,quantity:4}]);
    const chosen = motors.get(motor);
    assert.equal(chosen.kv,1300);
    assert.equal(4 * values.weight(chosen),total);
    assert.equal(values.weight(motors.get(chosen.catalog_variant.parent)),null);
  }
  assert.match(values.weightNote(motors.get('MTR-1048-K1300')),/Excludes leads/);
  assert.equal(examples.get('MDL-1004')[0].pid,'MTR-1006');
  assert.equal(values.weight(motors.get('MTR-1006')), null);
});
