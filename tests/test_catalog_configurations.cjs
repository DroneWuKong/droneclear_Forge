const test = require('node:test');
const assert = require('node:assert/strict');
const {prepare} = require('../tools/prepare_catalog.cjs');
const {parts} = require('../tools/catalog_reconciliation.json');
const values = require('../forge-source/builder-values.js');

function input(pid, extra={}) {
  const r = parts[pid];
  const [weight_g,nested] = r.weight_g.prior;
  const [price_usd,approx_price] = r.price_usd?.prior || [19,19];
  return {pid, name:r.name, link:r.listing, weight_g, schema_data:{weight_g:nested},
    price_usd, approx_price, ndaa_compliant:true, ...extra};
}
function staged(...items) {
  const db = {components:{test:items}};
  prepare(db);
  return items;
}

test('each option has a stable identity, independent values and review evidence', () => {
  const families = Object.keys(parts).filter(i=>parts[i].configurations);
  assert.ok(families.length >= 90);
  const items = staged(...families.map(i=>input(i)));
  const index = new Map(items.map(p=>[p.pid,p]));
  assert.equal(index.size,items.length);
  for (const i of families) {
    const r = parts[i], p = index.get(i);
    const {options} = r.configurations;
    assert.deepEqual(p.variant_ids,options.map(o=>i+'-'+o.id));
    assert.equal(new Set(options.map(o=>o.label)).size,options.length,i);
    for (const o of options) {
      const c = index.get(i+'-'+o.id);
      assert.deepEqual(c.catalog_variant,{parent:i,label:o.label});
      assert.equal(c.category,'test');
      assert.equal(c.ndaa_compliant,null);
      assert.equal(c.weight_g,o.weight_g);
      assert.equal(c.schema_data.weight_g,o.weight_g);
      assert.equal(values.price(c).amount,o.price_usd??null);
      assert.equal(c.catalog_review.weight_g.source,o.source || r.weight_g.source);
      assert.equal(c.hardware_revision,r.weight_g.revision);
      assert.equal(c.kv_rating,o.kv);
      assert.equal(c.continuous_current_a,o.amps);
      assert.equal(c.length_mm,o.length_mm);
      assert.equal(c.frame_size_in,o.inches);
    }
  }
  const snapshot = structuredClone(items);
  assert.deepEqual(staged(...items),snapshot);
});

test('stale identities or observations never assign options or outdated prices', () => {
  for (const extra of [{name:'other revision'},{link:'https://example.com/other'},{weight_g:10001}])
    assert.equal(staged(input('MTR-1048',extra)).length,1);
  const [,vrx,kit] = staged(input('VTX-1025'));
  assert.equal(vrx.price_usd,284.99);
  assert.equal(kit.price_usd,349.99);
  assert.equal(kit.weight_g,null);
  const [,newVrx] = staged(input('VTX-1025',{price_usd:11,approx_price:11}));
  assert.equal(newVrx.price_usd,null);
  assert.throws(()=>staged(input('MTR-1048'),{pid:'MTR-1048-K1300',name:'Collision'}),/duplicate/i);
});

test('no family defaults leak into selected sizes, current ratings or windings', () => {
  const [frame] = staged(input('FRM-1071',{wheelbase_mm:220, size_class:'5_inch',
    tags:['5in','carbon'], compatibility:{prop_size_max_in:5,_compat_soft:['prop_size_max_in']}}));
  assert.deepEqual(frame.tags,['carbon']);
  assert.equal(frame.wheelbase_mm,undefined);
  assert.deepEqual(frame.compatibility,{_compat_soft:[]});
  const [esc,a,b] = staged(input('ESC-1056',{continuous_current_a:45}));
  assert.equal(esc.continuous_current_a,undefined);
  assert.deepEqual([a.continuous_current_a,b.continuous_current_a],[45,60]);
  const items = staged(input('MTR-1048',{kv:1300,kv_rating:1300,tags:['1300kv']}));
  assert.equal(items[0].kv,undefined);
  assert.equal(items[0].kv_rating,undefined);
  assert.equal(values.weight(items[0]),null);
  const build = [{pid:'MTR-1048-K1500',qty:2},{pid:'MTR-1048',qty:1}];
  assert.deepEqual(values.decodeItems(values.encodeItems(build)),build);
  const rows = values.rows(build,items);
  assert.equal(values.totals(rows).weight,93.8);
  assert.equal(values.totals(rows).unknownWeights,1);
  assert.match(values.csv(rows),/1500KV/);
});

test('board versions, packages and complete sets select the documented mass', () => {
  const items = staged(...['FC-1127','FC-1128','FC-1129','FC-1160','SENS-0014','RCV-1161','VTX-1049'].map(i=>input(i)));
  const byId = id=>items.find(p=>p.pid===id);
  assert.match(byId('FC-1127').hardware_revision,/v2A/);
  assert.match(byId('FC-1129').hardware_revision,/v2B/);
  assert.equal(byId('FC-1128').weight_g,31.3+26.5);
  assert.equal(byId('FC-1160-A-LEGACY').weight_g,39.2);
  assert.equal(byId('FC-1160-A-CURRENT').weight_g,42.4);
  assert.match(byId('SENS-0014-OEM').catalog_review.weight_g.source,/oem-ellipse-d/);
  assert.equal(byId('RCV-1161').weight_g,2*23.5);
  assert.equal(byId('VTX-1049-O4PRO').weight_g,536+32);
  assert.equal(byId('VTX-1049-O4').catalog_review.weight_g.references.length,2);
});
