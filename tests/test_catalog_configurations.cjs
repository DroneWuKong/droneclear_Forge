const test = require('node:test');
const assert = require('node:assert/strict');
const {prepare} = require('../tools/prepare_catalog.cjs');
const {parts} = require('../tools/catalog_reconciliation.json');
const values = require('../forge-source/builder-values.js');

function input(pid, extra={}) {
  const r = parts[pid];
  const [weight_g,nested] = r.weight_g.prior;
  const [price_usd,approx_price] = r.price_usd?.prior || [19,19];
  const scope=r.scope;
  return {pid, ...(scope?.tag && {manufacturer:scope.manufacturer,tags:[scope.tag],
    category:scope.category,form_factor:scope.form_factor}),
    ...(scope?.kind==='included' && {category:scope.category ?? 'receivers'}), name:r.name, link:r.listing, ...r.hardware?.expected,...r.identifiers?.expected, weight_g, schema_data:{...r.identifiers?.expected?.schema_data,weight_g:nested},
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
      assert.equal(c.category,p.category ?? 'test');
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

test('only the documented XT-32 payload with the Sony camera uses the installed system mass', () => {
  const pid='LDR-MFR-Inertial-RESEPI-LITE-XT-32';
  const [payload,scanner,camera]=staged(input(pid));
  assert.equal(values.weight(payload),1700);
  assert.equal(payload.schema_data.weight_g,1700);
  assert.equal(values.weight(scanner),1300);
  assert.equal(values.weight(camera),1700);
  assert.deepEqual(payload.variant_ids,[pid+'-LIDAR',pid+'-CAM']);
  assert.deepEqual(payload.catalog_review.weight_g.prior,[920,206]);
  assert.equal(payload.catalog_conflicts,undefined);
  for (const change of [{camera_model:null},{camera_mp:5},{camera_type:'thermal'},
      {scanner_model:'XT-32M2X'},{payload_system:false},{scanner_channels:16},{manufacturer:'other'}]) {
    const [stale]=staged(input(pid,change));
    assert.equal(values.weight(stale),null);
    assert.deepEqual(stale.catalog_conflicts.weight_g,[920,206]);
    assert.equal(stale.catalog_identifiers,undefined);
  }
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

test('radio profiles distinguish registry hardware, integrated radios and directory products', () => {
  const ids = Object.keys(parts).filter(id=>parts[id].hardware);
  const rows = staged(...ids.map(id=>input(id)));
  const index = new Map(rows.map(p=>[p.pid,p]));
  const original = ids.map(id=>index.get(id));
  assert.equal(original.length,229);
  const registry = original.filter(p=>p.catalog_hardware.registry);
  assert.equal(new Set(registry.map(p=>p.catalog_hardware.target)).size,207);
  assert.equal(registry.filter(p=>p.catalog_hardware.official).length,152);
  for (const p of original) {
    const h = p.catalog_hardware;
    if (h.target) assert.match(h.registry,/\/blob\/[a-f0-9]{40}\/targets\.json#L\d+$/);
    if (h.alias) assert.equal(index.get(h.alias).catalog_hardware.alias,p.pid);
    if (['generic','integrated','directory'].includes(h.kind)) assert.equal(values.weight(p),null);
  }
  assert.equal(registry.filter(p=>p.catalog_hardware.kind==='generic').length,35);
  assert.equal(registry.filter(p=>p.catalog_hardware.kind==='integrated').length,19);
  assert.match(index.get('TX-MAFIA-RADIOMAS-tx16s').catalog_hardware.model,/TX16S MK2/);
  assert.equal(index.get('RX-MAFIA-RADIOMAS-br3').weight_g,5.5);
  const ep = index.get('RX-MAFIA-HAPPYMOD-ep');
  assert.equal(ep.weight_g,null);
  assert.deepEqual(ep.variant_ids.map(id=>index.get(id).weight_g),[.42,.44,.41,.44]);
  for (const id of ep.variant_ids) assert.deepEqual(index.get(id).catalog_hardware,ep.catalog_hardware);
  const snapshot = structuredClone(rows);
  staged(...rows);
  assert.deepEqual(rows,snapshot);
});

test('changed hardware cannot inherit a mass, registry link, band correction or configuration', () => {
  for (const id of ['RX-MAFIA-IFLIGHT-dual500','RX-MAFIA-HAPPYMOD-ep','RX-MAFIA-OXBOT-aio',
      'RX-MAFIA-SPEEDYBE-aio','TX-MAFIA-BETAFPV-nano900','TX-MAFIA-BETAFPV-nano2g4']) {
    for (const key of Object.keys(parts[id].hardware.expected)) {
      const items = staged(input(id,{[key]:'changed',frequency:'500 MHz (non-standard)',frequency_ghz:.9}));
      assert.equal(items.length,1);
      assert.equal(items[0].catalog_hardware,undefined);
      assert.equal(items[0].weight_g,null);
      assert.equal(items[0].frequency,'500 MHz (non-standard)');
    }
  }
  const [a,b,c] = staged(input('RX-MAFIA-FLASHTEC-se4',{frequency:'400 MHz (non-standard)',
    frequency_ghz:.9,tags:['dual_band','non_standard_freq']}),
    input('RX-MAFIA-IFLIGHT-dual500',{frequency:'500 MHz (non-standard)',frequency_ghz:.9}),
    input('RX-MAFIA-FLASHTEC-ft_se4',{frequency:'new observation',frequency_ghz:1.2}));
  assert.equal(a.frequency,'Dual Band (900/2400)');
  assert.equal(a.frequency_ghz,undefined);
  assert.deepEqual(a.tags,['dual_band']);
  assert.equal(b.frequency,'900 MHz');
  assert.equal(c.frequency,'new observation');
  assert.equal(c.frequency_ghz,1.2);
});

test('component masses and assembly citations follow the documented hardware scope', () => {
  const [fc,stack,bundle,imu] = staged(...['FC-1028','STK-1027','VTX-1007','SENS-0020'].map(id=>input(id)));
  assert.equal(stack.weight_g,fc.weight_g+13.4);
  assert.deepEqual(stack.catalog_references,[fc.catalog_review.weight_g.source]);
  assert.equal(bundle.weight_g,83+9.5+15.4);
  assert.match(bundle.catalog_references[0],/walksnail-avatar-vrx\.html/);
  assert.equal(imu.weight_g,null);
  assert.equal(imu.catalog_review.weight_g.status,'limit');
});

test('product codes preserve leading zeroes and are specific to the listing', () => {
  const {validGtin,identifyProduct}=require('../tools/catalog_identifiers.cjs');
  const ids=Object.keys(parts).filter(i=>parts[i].identifiers);
  assert.ok(ids.length>=600);
  const rows=staged(...ids.map(i=>input(i)));
  const index=new Map(rows.map(p=>[p.pid,p]));
  for (const id of ids) {
    const p=index.get(id), codes=p.catalog_identifiers;
    assert.ok(codes,id);
    assert.equal(codes.expected,undefined);
    if (codes.gtin) assert.ok(validGtin(codes.gtin),id);
    for (const variant of p.variant_ids || []) assert.equal(index.get(variant).catalog_identifiers,undefined);
  }
  const camera=index.get('CAM-1145');
  assert.equal(camera.catalog_identifiers.gtin,'032733835710');
  assert.equal(camera.catalog_identifiers.sku,'11176');
  assert.equal(camera.weight_g,4.8);
  assert.equal(index.get('CAM-1144').weight_g,4.3);
  assert.equal(index.get('ANT-1234').catalog_identifiers.gtin,undefined);
  assert.equal(index.get('GPS-1030').catalog_identifiers.part_number,'1141');
  assert.equal(index.get('GPS-1031').catalog_identifiers.part_number,'1142');
  assert.equal(index.get('GPS-1031').weight_g,null);
  assert.equal(index.get('GPS-1070').weight_g,8);
  assert.equal(index.get('GPS-1053').weight_g,17.5);
  assert.equal(index.get('CAM-1128').description,undefined);
  assert.equal(index.get('CAM-1132').weight_g,null);
  const card=parts['CAM-1145'].identifiers;
  for (const bad of ['32733835710','032733835711','000000000000',32733835710]) {
    assert.equal(validGtin(bad),false);
    assert.throws(()=>identifyProduct(input('CAM-1145'),{...card,gtin:bad}),/Invalid catalog/);
  }
  for (const listing of ['https://www.getfpv.com/other.html','https://example.org/dummy-camera-8503.html']) {
    assert.throws(()=>identifyProduct(input('CAM-1145'),{...card,listing}),/Invalid catalog/);
  }
});

test('a different gyro, vendor, part number or GTIN prevents reuse of a reviewed mass', () => {
  for (const [id,change] of [['FC-1377',{imu:'BMI270'}],['CAM-1145',{gtin:'032733835727'}],
      ['CAM-1145',{sku:'11177'}],['FC-1186',{manufacturer:'Another manufacturer'}],
      ['BAT-1305',{mpn:'INR21700-M50T'}],['BAT-1305',{cell_count:2}]]) {
    const [p]=staged(input(id,change));
    assert.equal(p.catalog_identifiers,undefined);
    assert.equal(p.weight_g,null);
    assert.equal(p.catalog_review?.weight_g,undefined);
    assert.ok(p.catalog_conflicts.weight_g);
  }
  const [flywoo,unconfirmed,sample,limit]=staged(...['FC-1377','FC-1066','BAT-1313','TCAM-0023'].map(i=>input(i)));
  assert.equal(flywoo.weight_g,4.9);
  assert.equal(flywoo.catalog_identifiers.sku,undefined);
  assert.equal(unconfirmed.weight_g,null);
  assert.equal(sample.catalog_sample_mass,true);
  assert.equal(sample.weight_g,65.2);
  assert.equal(limit.weight_g,null);
  assert.equal(limit.catalog_sample_mass,undefined);
});

test('repeated retailer SKUs retain both saved IDs and use one reviewed offer', () => {
  const originals = () => ['ANT-1022','VTX-1016','FC-1369','RCV-1139'].map((id,i)=>{
    const price_usd = [17,89.99,35,18][i];
    return input(id,{price_usd,approx_price:price_usd});
  });
  const items = staged(...originals());
  assert.deepEqual(items.map(p=>p.price_usd),[89.99,89.99,null,null]);
  for (const [i,p] of items.entries()) {
    assert.equal(p.catalog_same_product.pid,items[i^1].pid);
    assert.equal(p.approx_price,p.price_usd);
    assert.equal(values.price(p).amount,p.price_usd);
    assert.equal(p.weight_g,i<2 ? null : 2.5);
    assert.match(p.catalog_review.price_usd.source,/^https:\/\/www\.getfpv\.com\//);
  }
  const snapshot=structuredClone(items);
  assert.deepEqual(staged(...items),snapshot);
  for (const change of [{sku:'other'},{manufacturer:'other'},{gtin:'different'},
      {price_usd:99,approx_price:99},{live_price:{source:'getfpv',available:false}}]) {
    const [a,b] = originals();
    Object.assign(b,change);
    staged(a,b);
    assert.equal(a.price_usd,17);
    assert.equal(a.catalog_review.price_usd,undefined);
  }
  for (const [price_usd,approx_price] of [[50,50],[50,139.99]]) {
    const [a,b] = originals();
    Object.assign(b,{price_usd,approx_price});
    staged(a,b);
    assert.equal(a.price_usd,89.99);
    assert.equal(b.price_usd,89.99);
    if (price_usd !== approx_price) assert.deepEqual(b.catalog_review.price_usd.prior,[50,139.99]);
  }
  const [only] = staged(originals()[2]);
  assert.equal(only.price_usd,35);
  assert.equal(only.catalog_same_product,undefined);
});

test('radio profiles and software stay distinct from the selected physical assembly', () => {
  const [ep,jumper,geprc,generic,integrated,software,hermes,...options]=staged(...[
    'RX-MAFIA-HAPPYMOD-ep-dual','RX-MAFIA-JUMPER-nano','RX-MAFIA-GEPRC-geprc-dual',
    'RX-MAFIA-DIY-ttgov1','RX-MAFIA-HAPPYMOD-aio','MESH-1018','RX-MAFIA-HGLRC-hermes'
  ].map(id=>input(id)));
  assert.deepEqual([ep,jumper,geprc].map(values.weight),[1,1.2,1.2]);
  assert.match(values.weightNote(generic),/physical board/);
  assert.match(values.weightNote(integrated),/host assembly/);
  assert.match(values.weightNote(software),/host hardware/);
  assert.match(values.weightNote(hermes),/configuration/);
  assert.deepEqual(options.map(values.weight),[0.8,0.9]);
  const rows=values.rows([generic,integrated,software,hermes],[generic,integrated,software,hermes]);
  assert.equal(values.totals(rows).unknownWeights,4);
  assert.match(values.csv(rows),/host assembly/);
  assert.equal(staged(input(geprc.pid,{platform:'esp32-c3'}))[0].weight_g,null);
  assert.equal(staged(input('MTR-1174',{kv:2450}))[0].weight_g,null);
});


test('specifications and reviewed mass apply together to the matching revision', () => {
  const [antenna,prop,wing,whoop,h7] = staged(...[
    'ANT-1369','PRP-1449','FC-1015','FC-1105','FC-1012'
  ].map(pid=>input(pid)));
  assert.equal(antenna.frequency_ghz,5.8);
  assert.equal(antenna.weight_g,7);
  assert.equal(prop.hub_type,'standard');
  assert.equal(prop.weight_g,3.5);
  assert.equal(wing.esc_firmware,'AM32');
  assert.equal(wing.mounting_pattern_mm,undefined);
  assert.equal(wing.mounting_hole_size,undefined);
  assert.match(wing.catalog_review.weight_g.note,/soldered ESC/);
  assert.equal(wing.weight_g,51);
  assert.equal(wing.catalog_review.weight_g.status,'supported');
  assert.deepEqual(wing.catalog_review.weight_g.prior,[8,10]);
  const drift = staged(input('FC-1015',{sku:'CHANGED'}))[0];
  assert.equal(drift.weight_g,null);
  assert.equal(drift.esc_firmware,'BLHeli_32');
  assert.equal(drift.mounting_pattern_mm,30.5);
  assert.equal(whoop.cell_count_min,1);
  assert.equal(whoop.cell_count_max,1);
  assert.equal(h7.cell_count_max,8);
  assert.equal(h7.weight_g,4);
  for (const delta of [{frequency_ghz:2.4},{sku:'OTHER'},{name:'Another model'},
      {compatibility:{frequency_ghz:2.4}},{schema_data:{frequency_ghz:2.4,weight_g:2}}]) {
    const p=staged(input('ANT-1369',delta))[0];
    assert.equal(p.weight_g,null);
    assert.equal(p.catalog_review?.weight_g,undefined);
    assert.equal(p.frequency_ghz,delta.frequency_ghz ?? 8);
  }
  const [newFeed]=staged(input('PRP-1449',{hub_type:'press-fit'}));
  assert.equal(newFeed.hub_type,'press-fit');
  assert.equal(newFeed.weight_g,null);
});

test('feed corrections update nested compatibility and installed quantities', () => {
  const prop=input('PRP-1449',{compatibility:{hub_type:'T-mount',_compat_hard:['hub_type']},
    tags:['4in','t-mount','2-blade']});
  const fc=input('FC-1105',{compatibility:{mounting_pattern_mm:30.5,_compat_hard:['mounting_pattern_mm','imu']}});
  const [p,b,frame,bare,printed]=staged(prop,fc,input('FRM-1107'));
  assert.equal(p.compatibility.hub_type,'standard');
  assert.deepEqual(p.tags,['4in','2-blade']);
  assert.equal(b.compatibility.mounting_pattern_mm,undefined);
  assert.deepEqual(b.compatibility._compat_hard,['imu']);
  assert.deepEqual(frame.variant_ids,[bare.pid,printed.pid]);
  assert.equal(values.weight(frame),157);
  assert.equal(values.weight(frame),values.weight(printed));
  assert.equal(values.weight(staged(input('FRM-1107',{sku:'unverified'}))[0]),null);
  assert.equal(values.weight(printed)-values.weight(bare),27);
  const rows=values.rows([{pid:printed.pid,qty:1},{pid:p.pid,qty:4}],[printed,p]);
  assert.equal(values.totals(rows).weight,171);
  assert.equal(values.totals(rows).unknownWeights,0);
  assert.match(values.csv(rows),/Per 4×4.5/);
});

test('measured cell, carrier, module length and controller revision determine installed mass', () => {
  const [cell,carrier,card,family,short,long]=staged(
    input('BAT-1301'),input('COMP-0014'),input('COMP-0011',{description:'M.2 2280 form factor at approximately 8g.'}),
    input('AIACCEL-0002')
  );
  assert.equal(cell.catalog_sample_mass,true);
  assert.equal(cell.weight_g,69.9);
  assert.equal(carrier.weight_g,82.8);
  assert.equal(card.weight_g,6);
  assert.equal(card.description,'M.2 2280 form factor.');
  assert.deepEqual([family,short,long].map(values.weight),[null,null,6]);
  assert.match(long.catalog_review.weight_g.source,/2280.pdf$/);
  for (const [pid,current] of [['FC-1173',35],['FC-1174',45]]) {
    const [board]=staged(input(pid,{compatibility:{imu:null,esc_current_a:35,cell_count_min:2,
      mounting_hole_size:'M2',_compat_soft:['mounting_hole_size','cell_count_min']}}));
    assert.equal(board.weight_g,10);
    for (const data of [board,board.compatibility]) {
      assert.equal(data.imu,'MPU6500');
      assert.equal(data.cell_count_min,3);
      assert.equal(data.esc_current_a,current);
      assert.equal(data.mounting_hole_size,undefined);
    }
    assert.deepEqual(board.compatibility._compat_soft,['cell_count_min']);
    for (const delta of [{sku:'other'},{imu:'BMI270'},{compatibility:{imu:'BMI270'}}]) {
      const [changed]=staged(input(pid,delta));
      assert.equal(changed.weight_g,null);
      assert.equal(changed.cell_count_min,2);
    }
  }
});

test('catalog differentiates single props, hand, material, fitted hubs and antenna revisions', () => {
  const [left,right,glass,orange,two,...more]=staged(
    input('PRP-1294'),input('PRP-1295'),input('PRP-1310'),
    input('PRP-1386',{tags:['4in','t-mount','2-blade'],compatibility:{hub_type:'T-mount'}}),
    input('PRP-1340'),input('ANT-1030'),input('ANT-1258'),input('ANT-1259')
  );
  assert.deepEqual([left,right,glass,orange,two].map(values.weight),[5.82,5.82,4.7,1.6,4.1]);
  assert.match(left.catalog_review.weight_g.source,/2ccw-blue/);
  assert.match(right.catalog_review.weight_g.source,/2cw-blue/);
  assert.equal(orange.hub_type,'standard');
  assert.equal(orange.compatibility.hub_type,'standard');
  assert.ok(!orange.tags.includes('t-mount'));
  const records=[left,right,glass,orange,two,...more];
  const rows=values.rows([{pid:left.pid,qty:2},{pid:right.pid,qty:2}],records);
  assert.equal(values.totals(rows).weight,4*5.82);
  assert.match(values.csv(rows),/Per propeller/);
  const find=id=>records.find(p=>p.pid===id);
  assert.equal(find('ANT-1030').weight_g,null);
  assert.deepEqual(find('ANT-1030').variant_ids.map(id=>find(id).weight_g),[8.4,10.6,11.9]);
  assert.equal(find('ANT-1258').weight_g,24);
  assert.equal(find('ANT-1259').weight_g,null);
  for (const key of ['ANT-1258','ANT-1259']) {
    assert.equal(find(key).frequency_ghz,.868);
    assert.equal(find(key).gain_dbi,5.4);
    assert.equal(find(key).antenna_type,'directional');
  }
  for (const drift of [{connector:'U.FL'},{sku:'REPLACEMENT'},{frequency_ghz:2.4},{schema_data:{gain_dbi:3,weight_g:15}}]) {
    const [part]=staged(input('ANT-1258',drift));
    assert.equal(part.weight_g,null);
    assert.equal(part.antenna_type,'omni');
  }
  assert.equal(staged(input('PRP-1423',{blade_count:3}))[0].weight_g,null);
});

test('software retains prior readings without assigning a host mass to the license', () => {
  const [mesh,cloud]=staged(input('MESH-1018'),input('CC-1021',{
    description:'Runs on Raspberry Pi Zero W (42g complete with board, antenna, and power) through RPi 5.'
  }));
  for (const part of [mesh,cloud]) {
    const review=part.catalog_review.weight_g;
    assert.equal(review.scope,'software');
    assert.deepEqual(review.prior,parts[part.pid].weight_g.prior);
    assert.ok(review.source.startsWith('https://'));
    assert.equal(values.weight(part),null);
    assert.equal(part.schema_data.weight_g,null);
    assert.equal(part.catalog_conflicts?.weight_g,undefined);
    assert.match(values.weightNote(part),/host hardware/);
  }
  assert.doesNotMatch(cloud.description,/42g/);
  for (const changed of [{manufacturer:'Other'},{tags:[]},{form_factor:'module'},{category:'flight_controllers'}]) {
    const [part]=staged(input('CC-1021',changed));
    assert.deepEqual(part.catalog_conflicts.weight_g,[42,39]);
    assert.equal(part.catalog_review?.weight_g,undefined);
  }
});

test('only an installed host with the reviewed identity covers a built-in receiver', () => {
  const rx='RX-MAFIA-HDZERO-halo',host='FC-1028',second='FC-1029';
  const board=(pid,extra={})=>input(pid,{category:'flight_controllers',manufacturer:'HDZero',...extra});
  const rows=staged(input(rx),board(host),board(second),input('RX-MAFIA-HDZERO-aio15'),board('FC-1084'));
  const profile=rows[0];
  assert.equal(values.weight(profile),null);
  assert.equal(profile.catalog_conflicts?.weight_g,undefined);
  assert.deepEqual(profile.catalog_review.weight_g.hosts,[host,second]);
  const get=(...ids)=>values.rows(ids.map(id=>({pid:id})),rows);
  for (const id of [host,second]) {
    const build=get(rx,id);
    assert.equal(values.totals(build).weight,5.6);
    assert.equal(values.totals(build).unknownWeights,0);
    assert.match(values.csv(build),new RegExp('Included in '+id));
  }
  assert.equal(values.totals(get(rx,rx,host)).unknownWeights,1);
  assert.equal(values.totals(get(rx,'FC-1084')).unknownWeights,1);
  assert.equal(values.totals(get(rx)).unknownWeights,1);
  assert.equal(values.totals(get('RX-MAFIA-HDZERO-aio15','FC-1084')).weight,7.2);
  const [profile2]=staged(input(rx),board(host,{name:'New revision'}),board(second,{link:'https://example.org/'}));
  assert.deepEqual(profile2.catalog_review.weight_g.hosts,[]);
  const [stale]=staged(input(rx,{firmware:'another'}));
  assert.ok(stale.catalog_conflicts.weight_g);
  assert.equal(stale.catalog_review,undefined);
});

test('the onboard receiver follows its measured board or selected connector option', () => {
  const matrix='FC-1118', superx='FC-1022';
  const beta='RX-MAFIA-BETAFPV-aio', hm='RX-MAFIA-HAPPYMOD-aio';
  const board=(id,delta={})=>input(id,{category:'flight_controllers',...delta});
  const records=staged(input(beta),input(hm),board(matrix),board(superx),board('FC-1073'),board('FC-1169'));
  const get=(...ids)=>values.rows(ids.map(pid=>({pid})),records);
  const find=pid=>records.find(x=>x.pid===pid);
  for (const [profile,host,expected] of [[beta,matrix+'-BARE',3.6],[beta,matrix+'-WIRED',4.6],[hm,superx,3.77]]) {
    const rows=get(profile,host);
    assert.equal(values.totals(rows).weight,expected);
    assert.equal(values.totals(rows).unknownWeights,0);
    assert.match(values.csv(rows),new RegExp('Included in '+host));
  }
  assert.equal(values.totals(get(beta,matrix)).unknownWeights,2);
  assert.equal(values.totals(get(hm,'FC-1169')).unknownWeights,1);
  for (const id of [matrix,superx,'FC-1073']) {
    assert.equal(find(id).cell_count_min,1);
    assert.equal(find(id).cell_count_max,1);
  }
  assert.equal(find('FC-1073').imu,'MPU6000');
  assert.equal(find('FC-1169').esc_firmware,'Bluejay');
  for (const id of [superx,'FC-1073']) assert.equal(find(id).catalog_sample_mass,true);
  for (const drift of [{imu:'new'},{gtin:'different'},{cell_count_min:2},{esc_firmware:'other'}]) {
    const [rx,other]=staged(input(hm),board(superx,drift));
    assert.deepEqual(rx.catalog_review.weight_g.hosts,[]);
    assert.equal(other.weight_g,null);
    assert.equal(other.cell_count_max,6);
  }
});

test('AION Nano TX needs the external 2.4 GHz module identity and excludes the receiver', () => {
  const id = 'TX-MAFIA-JUMPER-nano';
  const [module,rx] = staged(input(id),input('RX-MAFIA-JUMPER-nano'));
  assert.equal(module.catalog_hardware.target,'jumper.tx_2400.nano');
  assert.equal(module.catalog_hardware.kind,'product');
  assert.equal(values.weight(module),37.5);
  assert.equal(module.schema_data.weight_g,37.5);
  assert.equal(values.weight(rx),1.2);
  assert.match(values.weightNote(module),/detachable antenna/);
  assert.deepEqual(module.catalog_review.weight_g.prior,parts[id].weight_g.prior);
  for(const drift of [{category:'receivers'},{freq_band_raw:'900'}, {layout_file:'Nano V2.json'},
    {manufacturer:'other'},{lua_name:'another'},{platform:'esp8285'},{firmware:'other'}]) {
    const [changed] = staged(input(id,drift));
    assert.deepEqual(changed.catalog_conflicts.weight_g,parts[id].weight_g.prior);
    assert.equal(changed.catalog_hardware,undefined);
    assert.equal(values.weight(changed),null);
  }
});

test('Bandit receiver mode needs a housing selection and retains the original family dispute', () => {
  const id = 'RX-MAFIA-RADIOMAS-bandit-nan';
  const [family,nano,micro] = staged(input(id,{price_usd:12,approx_price:12}));
  assert.deepEqual(family.variant_ids,[id+'-NANO',id+'-MICRO']);
  assert.equal(values.weight(family),null);
  assert.deepEqual(family.catalog_conflicts.weight_g,parts[id].weight_g.prior);
  assert.equal(values.totals(values.rows([{pid:id}],[family,nano,micro])).unknownWeights,1);
  assert.equal(family.price_usd,12);
  for (const [item,g,housing] of [[nano,62.5,'Nano'],[micro,78,'Micro']]) {
    assert.equal(item.price_usd,null);
    assert.equal(values.weight(item),g);
    assert.equal(item.schema_data.weight_g,g);
    assert.ok(item.name.includes(housing+' module with T antenna'));
    assert.equal(item.catalog_hardware.target,'radiomaster.rx_900.bandit-nano-rx');
    const lines=values.rows([{pid:item.pid,qty:2}],[family,nano,micro]);
    assert.equal(values.totals(lines).weight,g*2);
    assert.equal(values.totals(lines).unknownPrices,1);
    assert.match(values.csv(lines),/Count the module once/);
  }
  for (const drift of [{category:'control_link_tx'},{freq_band_raw:'2400'},
      {layout_file:'RadioMaster Bandit.json'},{name:'RadioMaster Bandit 900MHz TX'}]) {
    const [other,...choices]=staged(input(id,drift));
    assert.equal(choices.length,0);
    assert.equal(other.variant_ids,undefined);
    assert.deepEqual(other.catalog_conflicts.weight_g,parts[id].weight_g.prior);
  }
});

test('Hummingbird V2 receiver shares only its measured stack mass', () => {
  const id = 'RX-MAFIA-NEWBEEDR-c324d';
  const stack = 'STK-1089';
  const assembly = (extra={}) => input(stack,{category:'stacks',manufacturer:'NewBeeDrone',...extra});
  const [receiver,host] = staged(input(id),assembly());
  assert.equal(receiver.catalog_hardware.target,'newbeedrone.rx_2400.c324d');
  assert.equal(receiver.catalog_hardware.kind,'integrated');
  assert.equal(receiver.weight_g,null);
  assert.deepEqual(receiver.catalog_review.weight_g.prior,parts[id].weight_g.prior);
  assert.deepEqual(receiver.catalog_review.weight_g.hosts,[stack]);
  const rows = values.rows([{pid:id},{pid:stack}],[receiver,host]);
  assert.equal(values.totals(rows).weight,18.7);
  assert.equal(values.totals(rows).unknownWeights,0);
  assert.match(values.csv(rows),/Included in STK-1089/);
  for (const change of [{category:'flight_controllers'},{manufacturer:'other'},
    {link:'https://example.org/revised'},{name:'Hummingbird 200 V3'}]) {
    const [stale] = staged(input(id),assembly(change));
    assert.deepEqual(stale.catalog_review.weight_g.hosts,[]);
  }
  for (const change of [{platform:'esp8285'},{lua_name:'NBD 2400RX'},
    {freq_band_raw:'900'},{layout_file:'Generic C3 2400.json'}]) {
    const [other] = staged(input(id,change));
    assert.deepEqual(other.catalog_conflicts.weight_g,parts[id].weight_g.prior);
    assert.equal(other.catalog_hardware,undefined);
  }
  const [standalone] = staged(input('RX-MAFIA-NEWBEEDR-rx24d'));
  assert.equal(values.weight(standalone),1.6);
  assert.equal(values.totals(values.rows([{pid:id}],[receiver])).unknownWeights,1);
  assert.equal(values.totals(values.rows([{pid:id,qty:2},{pid:stack}],[receiver,host])).unknownWeights,1);
});

test('included handset targets require the matched radio and leave an absent handset unweighed', () => {
  const ids = Object.keys(parts).filter(id=>parts[id].scope?.category === 'control_link_tx');
  assert.equal(ids.length,10);
  for (const id of ids) {
    const [profile] = staged(input(id));
    assert.equal(profile.catalog_review.weight_g.scope,'included');
    assert.equal(profile.catalog_conflicts?.weight_g,undefined);
    assert.equal(values.weight(profile),null);
    const rows = values.rows([{pid:id}],[profile]);
    assert.equal(values.totals(rows).unknownWeights,1);
    assert.match(values.csv(rows),/host assembly/);
    for (const drift of [{category:'receivers'},{layout_file:'new.json'},{firmware:'external'}]) {
      const [stale] = staged(input(id,drift));
      assert.deepEqual(stale.catalog_conflicts.weight_g,parts[id].weight_g.prior);
      assert.equal(stale.catalog_review?.weight_g,undefined);
    }
  }
});

test('Commando 8 profiles apply only to their installed 900 MHz radio revision', () => {
  for (const [revision,layout] of [['plain','iFlight 900.json'],['v2','iFlight 900 V2.json']]) {
    const id = 'TX-MAFIA-IFLIGHT-' + revision;
    const [radio] = staged(input(id));
    assert.equal(radio.catalog_hardware.target,'iflight.tx_900.' + revision);
    assert.equal(radio.catalog_hardware.model,'iFlight Commando 8');
    assert.equal(radio.layout_file,layout);
    assert.equal(radio.catalog_review.weight_g.scope,'included');
    assert.deepEqual(radio.catalog_review.weight_g.prior,parts[id].weight_g.prior);
    assert.equal(radio.weight_g,null);
    assert.equal(radio.schema_data.weight_g,null);
    for (const changed of [{freq_band_raw:'2400'}, {manufacturer:'other'}, {frequency:'2.4 GHz'},
      {layout_file:revision === 'plain' ? 'iFlight 900 V2.json' : 'iFlight 900.json'}]) {
      const [other] = staged(input(id,changed));
      assert.deepEqual(other.catalog_conflicts.weight_g,parts[id].weight_g.prior);
      assert.equal(other.catalog_hardware,undefined);
    }
  }
});

test('the FrSky receiver listing covers the entire Scisky controller', () => {
  const fc = input('FC-1369',{compatibility:{imu:null,mounting_pattern_mm:null,
    cell_count_min:null,cell_count_max:null,_compat_hard:['mounting_pattern_mm'],_compat_soft:['cell_count_min','cell_count_max']}});
  const [board,radio] = staged(fc,input('RCV-1139'));
  for (const p of [board,radio]) {
    assert.equal(p.weight_g,2.5);
    assert.equal(p.schema_data.weight_g,2.5);
    assert.match(values.weightNote(p),/6837/);
    assert.deepEqual(p.catalog_review.weight_g.prior,parts[p.pid].weight_g.prior);
  }
  assert.equal(board.imu,'MPU6500');
  assert.equal(board.compatibility.imu,board.imu);
  for (const key of ['mounting_pattern_mm','mounting_hole_size','cell_count_min','cell_count_max']) {
    assert.ok(!Object.hasOwn(board,key));
    assert.ok(!Object.hasOwn(board.compatibility,key));
  }
  assert.deepEqual(board.compatibility._compat_hard,[]);
  assert.deepEqual(board.compatibility._compat_soft,[]);
  for (const drift of [{imu:'other'},{sku:'6838'},{cell_count_min:2},{schema_data:{weight_g:6,cell_count_max:2}}]) {
    const [stale]=staged(input(board.pid,drift));
    assert.equal(stale.weight_g,null);
    assert.equal(stale.mounting_pattern_mm,30.5);
  }
});

test('duplicate assembly rows keep source readings and never overwrite a revised measurement', () => {
  const retail=(pid,alias,section,extra={})=>{
    const source=input(pid,{description:'Matched board'});
    const copy=input(pid,{pid:alias,link:'https://www.getfpv.com/'+section+'/'+source.link.split('/').pop(),
      description:source.description,imu:undefined,weight_g:3,schema_data:{weight_g:3},...extra});
    return staged(source,copy);
  };
  const make=delta=>retail('FC-1073','VTX-1029','fpv/video-transmitters',delta);
  const [original,copy]=make();
  assert.equal(copy.catalog_same_product.pid,original.pid);
  assert.equal(copy.catalog_sample_mass,true);
  assert.equal(copy.weight_g,4.57);
  assert.deepEqual(copy.catalog_review.weight_g.prior,[3]);
  assert.deepEqual(original.catalog_review.weight_g.prior,[3,4]);
  const snapshot=structuredClone([original,copy]);
  assert.deepEqual(staged(original,copy),snapshot);
  for (const drift of [{name:'different'},{sku:'new'},{imu:'BMI270'},{link:'https://example.org/'},{description:'new'}]) {
    const [main,changed]=make(drift);
    assert.equal(main.catalog_same_product,undefined);
    assert.equal(changed.weight_g,3);
  }
  const [,later]=make({weight_g:5,schema_data:{weight_g:5}});
  assert.equal(later.weight_g,5);
  assert.equal(later.catalog_review,undefined);
  const [video,rx]=staged(input('VTX-1071',{description:'Hybrid'}),input('RCV-1098',{description:'Hybrid',manufacturer:'ImmersionRC'}));
  assert.equal(video.catalog_same_product.pid,rx.pid);
  assert.equal(rx.weight_g,10.3);
  assert.match(values.weightNote(video),/heatsink/);
  assert.notEqual(rx.catalog_review.weight_g.source,video.catalog_review.weight_g.source);
});

test('board revisions, exact frame layouts and pack connectors guard reviewed unit masses', () => {
  for (const [pid,imu,grams] of [['STK-1021','MPU6000',39.24],['STK-1034','MPU6500',23]]) {
    const [item]=staged(input(pid,{compatibility:{imu:'ICM42688P',mounting_hole_size:'M2'}}));
    assert.equal(item.weight_g,grams);
    assert.equal(item.imu,imu);
    assert.equal(item.compatibility.imu,imu);
    assert.equal(item.compatibility.mounting_hole_size,'M3');
    assert.equal(item.mounting_hole_size,'M3');
    for (const conflict of [{sku:'revised'},{mounting_pattern_mm:30.5},
        {compatibility:{imu:'BMI270'}},{schema_data:{weight_g:parts[pid].weight_g.prior[1],mounting_hole_size:'M4'}}]) {
      const [changed]=staged(input(pid,conflict));
      assert.equal(changed.weight_g,null);
      assert.equal(changed.imu,'ICM42688P');
      assert.equal(changed.mounting_hole_size,'M2');
    }
  }
  for (const [pid,distance,grams] of [['FRM-1045',225,130],['FRM-1427',262.6,186],['FRM-1428',255.4,186]]) {
    const [part]=staged(input(pid));
    assert.equal(part.wheelbase_mm,distance);
    assert.equal(part.weight_g,grams);
    assert.equal(staged(input(pid,{wheelbase_mm:270}))[0].weight_g,null);
  }
  const [pack]=staged(input('BAT-1176'));
  assert.equal(pack.weight_g,109);
  for (const delta of [{capacity_mah:900},{cell_count:3},{discharge_rate_c:45},{battery_connector:'XT60'}]) {
    const [unmatched]=staged(input(pack.pid,delta));
    assert.deepEqual(unmatched.catalog_conflicts.weight_g,parts[pack.pid].weight_g.prior);
  }
});

test('Mamba 128K decisions require the reviewed firmware, footprint and exact current rating', () => {
  for (const pid of ['ESC-1049','ESC-1050','ESC-1051']) {
    const [board]=staged(input(pid));
    const record=parts[pid].weight_g;
    assert.equal(board.catalog_identifiers.sku,parts[pid].identifiers.sku);
    assert.deepEqual(board.catalog_review.weight_g.prior,record.prior);
    assert.equal(values.weight(board),15);
    assert.match(values.weightNote(board),/accessory leads/);
    assert.equal(board.schema_data.weight_g,15);
    if (pid==='ESC-1051') {
      assert.match(values.weightNote(board),/12 g/);
      assert.ok(board.catalog_references.includes('https://www.diyfpv.com/product/diatone-mamba-f55-128k-32bit-55a-3-6s-30x30-4in1-esc'));
      assert.equal(staged(input(pid,{image_file:'replacement.jpg'}))[0].weight_g,null);
    }
    for (const variant of [{continuous_current_a:60},{esc_firmware:'AM32'},
        {mounting_pattern_mm:20},{mounting_hole_size:'M2'},{cell_count_max:8}]) {
      const [other]=staged(input(pid,variant));
      assert.equal(other.weight_g,null);
      assert.deepEqual(other.catalog_conflicts.weight_g,record.prior);
      assert.equal(other.catalog_review?.weight_g,undefined);
    }
  }
});

test('Mamba Mini ESC and F740 assemblies require the listed board and mounting pattern', () => {
  const [mini]=staged(input('ESC-1060',{compatibility:{mounting_pattern_mm:30.5}}));
  assert.equal(mini.mounting_pattern_mm,20);
  assert.equal(mini.compatibility.mounting_pattern_mm,20);
  assert.equal(values.weight(mini),6.5);
  const [other]=staged(input('ESC-1060',{compatibility:{mounting_pattern_mm:25.5}}));
  assert.equal(other.mounting_pattern_mm,30.5);
  assert.equal(other.weight_g,null);
  for (const pid of ['FC-1176','FC-1177']) {
    const [board]=staged(input(pid));
    assert.equal(values.weight(board),11);
    assert.equal(board.is_aio,true);
    for (const delta of [{imu:'BMI270'},{is_aio:false},{esc_current_a:45},{gtin:'000000000000'}])
      assert.equal(staged(input(pid,delta))[0].weight_g,null);
  }
});

test('F722 APP stacks count two boards once and reject revision and current drift', () => {
  for (const [pid,amps] of [['STK-1040',45],['STK-1041',55],['STK-1042',65],
      ['STK-1055',65],['STK-1056',55],['STK-1057',45]]) {
    const [stack]=staged(input(pid));
    assert.equal(stack.is_aio,false);
    assert.equal(stack.esc_current_a,amps);
    assert.equal(stack.continuous_current_per_motor_a,amps);
    assert.equal(stack.weight_g,25);
    assert.equal(stack.schema_data.weight_g,25);
    assert.match(values.weightNote(stack),new RegExp('F'+amps+'_128K'));
    for (const change of [{imu:'BMI270'},{continuous_current_per_motor_a:35},{esc_firmware:'AM32'}]) {
      const [changed]=staged(input(pid,change));
      assert.equal(changed.weight_g,null);
      assert.deepEqual(changed.catalog_conflicts.weight_g,parts[pid].weight_g.prior);
    }
  }
});

test('F722 Mini stacks count the selected two boards and keep gyro revisions distinct', () => {
  for (const [pid,gyro,amps,grams] of [
    ['STK-1038','ICM42688P',66,18.5],
    ['STK-1039','MPU6000',66,18.5],
    ['STK-1052','ICM42688P',40,12.5]
  ]) {
    const [stack]=staged(input(pid));
    assert.equal(stack.imu,gyro);
    assert.equal(stack.esc_current_a,amps);
    assert.equal(stack.is_aio,false);
    assert.equal(values.weight(stack),grams);
    assert.equal(stack.schema_data.weight_g,grams);
    assert.match(values.weightNote(stack),new RegExp(gyro));
    assert.deepEqual(stack.catalog_review.weight_g.prior,parts[pid].weight_g.prior);
    for (const change of [{imu:'BMI270'},{mounting_pattern_mm:30.5},
        {esc_current_a:44},{esc_firmware:'AM32'},{image_file:'other.jpg'}]) {
      const [unmatched]=staged(input(pid,change));
      assert.equal(unmatched.weight_g,null);
      assert.equal(unmatched.is_aio,true);
      assert.deepEqual(unmatched.catalog_conflicts.weight_g,parts[pid].weight_g.prior);
    }
  }
});

test('original Nano module weights exclude antennas and both AIO profiles require a host', () => {
  for (const name of ['nano900','nano2g4']) {
    const id='TX-MAFIA-BETAFPV-'+name;
    const [unit] = staged(input(id));
    assert.equal(unit.weight_g,29);
    assert.equal(unit.schema_data.weight_g,29);
    assert.equal(unit.catalog_hardware.kind,'product');
    assert.match(values.weightNote(unit),/antenna separately/);
    assert.equal(unit.catalog_review.weight_g.prior[0],800);
  }
  assert.equal(staged(input('TX-MAFIA-BETAFPV-nanov2'))[0].weight_g,28);
  for (const pid of ['RX-MAFIA-SPEEDYBE-aio','RX-MAFIA-OXBOT-aio']) {
    const [profile]=staged(input(pid));
    assert.equal(profile.catalog_review.weight_g.scope,'included');
    assert.equal(profile.catalog_conflicts?.weight_g,undefined);
    assert.equal(profile.weight_g,null);
    assert.deepEqual(profile.catalog_review.weight_g.prior,parts[pid].weight_g.prior);
    const rows=values.rows([{pid}],[profile]);
    assert.equal(values.totals(rows).unknownWeights,1);
    assert.match(values.csv(rows),/host assembly/);
    const [changed]=staged(input(pid,{category:'another'}));
    assert.deepEqual(changed.catalog_conflicts.weight_g,parts[pid].weight_g.prior);
    assert.equal(changed.catalog_review?.weight_g,undefined);
  }
});

test('kit layouts and lead lengths stay attached to the selected hardware', () => {
  const [evoque,f5d,f5x,f6d,f6x] = staged(input('FRM-1044'));
  assert.equal(values.weight(evoque),null);
  assert.deepEqual(evoque.catalog_conflicts.weight_g,[75,91]);
  assert.deepEqual([f5d,f5x,f6d,f6x].map(values.weight),[242,240,256,252]);
  assert.match(f6d.link,/f6d-v2/);
  assert.match(f6x.link,/f6x-v2/);
  const [aos,small,regular,large] = staged(input('FRM-1130'));
  assert.deepEqual([aos,small,regular,large].map(values.weight),[null,40,115,125]);
  assert.equal(large.frame_size_in,5.5);
  assert.match(large.catalog_review.weight_g.note,/hardware/);

  const [motor,k1300,k1700] = staged(input('MTR-1074'));
  assert.deepEqual([motor,k1300,k1700].map(values.weight),[47.3,47.3,47.3]);
  assert.deepEqual(motor.catalog_review.weight_g.prior,[65,25]);
  assert.match(k1700.catalog_review.weight_g.note,/20 cm/);
});

test('BrotherHobby masses include the original leads and keep the winding evidence separate', () => {
  for (const [pid,grams,windings] of [
    ['MTR-1009',33.5,[2000,2450,2650]],
    ['MTR-1015',33.8,[1750,1920,2500]]
  ]) {
    const [family,...motors] = staged(input(pid));
    assert.deepEqual(family.catalog_review.weight_g.prior,parts[pid].weight_g.prior);
    assert.equal(values.weight(family),grams);
    assert.equal(family.kv,undefined);
    assert.deepEqual(motors.map(m=>m.kv),windings);
    assert.equal(new Set(motors.map(m=>m.link)).size,windings.length);
    for (const m of motors) {
      assert.equal(values.weight(m),grams);
      assert.equal(m.catalog_review.weight_g.status,'supported');
      assert.match(m.catalog_review.weight_g.note,/160 mm/);
      assert.equal(m.catalog_review.weight_g.source,m.link);
      if (m.kv!==2000 && m.kv!==2450)
        assert.ok(m.link.endsWith('-'+m.kv+'kv/'));
      assert.equal(values.totals(values.rows([{pid:m.pid,qty:4}],[m])).weight,grams*4);
    }
    for (const extra of [{sku:'different'},{manufacturer:'another'},{name:family.name+' V2'}]) {
      const changed=staged(input(pid,extra));
      assert.equal(changed.length,1);
      assert.equal(values.weight(changed[0]),null);
      assert.deepEqual(changed[0].catalog_conflicts.weight_g,parts[pid].weight_g.prior);
    }
  }
});

test('CubeNode ETH module and PACER winding use exact product identifiers', () => {
  const [module] = staged(input('FC-1006'));
  assert.equal(module.catalog_identifiers.part_number,'CP-06328');
  assert.equal(values.weight(module),2.7);
  assert.match(module.catalog_review.weight_g.note,/module alone/);
  assert.equal(values.weight(staged(input('FC-1006',{part_number:'CP-06313'}))[0]),null);

  const [single] = staged(input('MTR-1175'));
  const [family,low,mid,silver] = staged(input('MTR-1171'));
  assert.deepEqual([single,family,low,mid,silver].map(values.weight),[39,null,36.9,36.7,39]);
  assert.equal(single.catalog_review.weight_g.source,silver.catalog_review.weight_g.source);
  assert.equal(single.kv,2450);
  assert.equal(silver.kv,2450);
  assert.equal(values.weight(staged(input('MTR-1175',{stator_size:'2207'}))[0]),null);
  assert.equal(values.weight(staged(input('MTR-1175',{kv:2550}))[0]),null);
});

test('antenna length selects the EP1 lead and keeps the receiver separate', () => {
  const [parent,short,long] = staged(input('ANT-1053'));
  assert.deepEqual(parent.catalog_conflicts.weight_g,[18,1]);
  assert.deepEqual(parent.variant_ids,['ANT-1053-L40','ANT-1053-L90']);
  assert.deepEqual([parent,short,long].map(values.weight),[null,0.41,0.56]);
  assert.deepEqual([short.length_mm,long.length_mm],[40,90]);
  assert.deepEqual([values.price(short).amount,values.price(long).amount],[null,null]);
  assert.match(long.catalog_review.weight_g.note,/receiver is separate/);
  for (const extra of [{frequency_ghz:0.9},{connector:'SMA'},{sku:'16229'}])
    assert.equal(staged(input('ANT-1053',extra)).length,1);
});

test('antenna evidence stays scoped to connector, handedness and retail barcode', () => {
  const [single,tri,axii] = staged(input('ANT-1165'),input('ANT-1355'),input('ANT-1271'));
  assert.deepEqual([single,tri,axii].map(values.weight),[18,18,7.8]);
  assert.match(single.catalog_review.weight_g.note,/156 mm/);
  assert.equal(tri.catalog_identifiers.part_number,'SPMVX5861');
  assert.equal(axii.catalog_identifiers.gtin,'082652057700');
  assert.match(axii.catalog_review.weight_g.note,/15\.6 g/);
  for (const [pid,extra] of [['ANT-1165',{polarization:'LHCP'}],['ANT-1355',{part_number:'SPMVX5851'}],
    ['ANT-1271',{connector:'MMCX'}],['ANT-1271',{gtin:'082652057701'}]]) {
    const [different] = staged(input(pid,extra));
    assert.equal(values.weight(different),null);
    assert.deepEqual(different.catalog_conflicts.weight_g,parts[pid].weight_g.prior);
  }
});

test('radio enclosures and the assembled Skynode have explicit mass boundaries', () => {
  const [family,slim,fan,rugged] = staged(input('MESH-1016'));
  assert.deepEqual(family.variant_ids,['MESH-1016-MSLIM','MESH-1016-MFAN','MESH-1016-RFAN']);
  assert.deepEqual([family,slim,fan,rugged].map(values.weight),[null,97,130,270]);
  assert.notEqual(fan.link,rugged.link);
  assert.ok([slim,fan,rugged].every(option => values.price(option).amount===null));
  const items = staged(...['MESH-1013','MESH-1014','MESH-1015','IS-0004','MESH-5006'].map(pid=>input(pid)));
  assert.deepEqual(items.map(values.weight),[119,204,136,38,411]);
  for (const radio of items.slice(0,3))
    assert.match(radio.catalog_review.weight_g.note,new RegExp(radio.name.match(/RF-\d+/)[0]));
  assert.match(items[3].catalog_review.weight_g.note,/14 g.*24 g/);
  assert.match(items[4].catalog_review.weight_g.note,/excluding.*battery.*antenna/);
  assert.equal(values.weight(staged(input('IS-0004',{name:'Auterion Skynode X'}))[0]),null);
});

test('a known motor winding does not supply another winding or the shipping kit', () => {
  const [toka,...small] = staged(input('MTR-1031'));
  assert.deepEqual([toka,...small].map(values.weight),[null,20.8,null,20.8,20.8]);
  for (const option of small.filter(p=>p.weight_g != null))
    assert.ok(option.link.includes(option.kv+'KV_') || option.link.includes('-KV'+option.kv+'_'));
  const [large,...windings] = staged(input('MTR-1152'));
  assert.deepEqual([large,...windings].map(values.weight),[null,36,null,35,null]);
  const [combo,low,high] = staged(input('MTR-1117'));
  assert.deepEqual([combo,low,high].map(values.weight),[null,33.6,33.6]);
  assert.match(low.catalog_review.weight_g.note,/eight motors/);
  assert.equal(values.totals(values.rows([{pid:high.pid,qty:4}],[high])).weight,134.4);
  const cyber = staged(input('MTR-1169'));
  assert.deepEqual(cyber.map(values.weight),[31,31,31,31]);
  assert.deepEqual(cyber.slice(1).map(p=>p.kv),[1777,1999,2555]);
  assert.equal(cyber[0].kv,undefined);
});

test('propulsion masses use the same assembly and units throughout the catalog', () => {
  for (const [pid,g] of [['PROP-0001',1450],['PROP-0003',7300],
    ['PROP-0005',1800],['PROP-0008',3402],
    ['PROP-0009',7800],['PROP-0014',12700],['PROP-0016',null]]) {
    const kg = parts[pid].weight_g.prior[0]/1000;
    const spec = parts[pid].identifiers?.expected;
    const [p] = staged(input(pid,{...spec,weight_kg:kg}));
    assert.equal(p.weight_kg,g===null?null:g/1000);
    assert.equal(p.schema_data.weight_g,g);
    assert.equal(values.weight(p),g);
    assert.equal(p.catalog_review.weight_g.prior[0],kg*1000);
    assert.equal(staged(input(pid,{...spec,weight_kg:kg,name:'other model'}))[0].weight_kg,kg);
  }
  const cell = 'PROP-0005';
  const moduleSpec = parts[cell].identifiers.expected;
  const [larger] = staged(input(cell,{...moduleSpec, power_output_w:1300, weight_kg:2.5}));
  assert.equal(larger.weight_kg, 2.5);
  assert.deepEqual(larger.catalog_conflicts.weight_g, parts[cell].weight_g.prior);
  const [stack,hv,lv] = staged(input('PROP-0004',{weight_kg:2}));
  assert.deepEqual([stack,hv,lv].map(values.weight),[null,2100,2150]);
  assert.equal(stack.weight_kg,null);
  const [rotor,xe,hc] = staged(input('PROP-0013',{weight_kg:15}));
  assert.deepEqual([rotor,xe,hc].map(values.weight),[null,44500,38500]);
  assert.equal(rotor.weight_kg,null);
  assert.match(staged(input('PROP-0009'))[0].catalog_review.weight_g.note,/including the propeller/);
});

test('propeller totals use one rotor at a time across retail pack sizes and materials', () => {
  const byId = new Map(staged(...['PRP-1171','PRP-1329','PRP-1341','PRP-1305','PRP-1353','PRP-1381','PRP-1417','PRP-1350',
    'PRP-1460','PRP-1319','PRP-1320','PRP-1458'].map(pid=>input(pid))).map(o=>[o.pid,o]));
  function mass(pid,qty) {
    return values.totals(values.rows([{pid,qty}],[byId.get(pid)])).weight;
  }
  assert.equal(values.weight(byId.get('PRP-1305')),null);
  assert.equal(mass('PRP-1171',4),14.4);
  assert.equal(byId.get('PRP-1171').catalog_identifiers.part_number,'PMPC5152');
  for (const pid of ['PRP-1329','PRP-1341']) {
    assert.equal(mass(pid,2),3.2);
    assert.equal(byId.get(pid).hub_type,'standard');
    assert.equal(values.weight(staged(input(pid,{description:'Counter-rotating glass fiber pair'}))[0]),null);
  }
  for (const id of ['PRP-1171','PRP-1329','PRP-1341']) {
    for (const change of [{gtin:'900000000000'},{blade_count:3},{pitch_in:4},{mounting_hole_mm:4}]) {
      const [other]=staged(input(id,change));
      assert.equal(values.weight(other),null);
      assert.deepEqual(other.catalog_conflicts.weight_g,parts[id].weight_g.prior);
    }
  }
  assert.equal(mass('PRP-1353',4),16);
  assert.equal(mass('PRP-1381',4),11.28);
  assert.deepEqual(['PRP-1417','PRP-1350','PRP-1460'].map(pid=>mass(pid,1)),[3.4,5.3,3.2]);
  assert.deepEqual(['PRP-1319','PRP-1320'].map(pid=>mass(pid,1)),[6.1,6.1]);
  assert.equal(values.weight(byId.get('PRP-1458')),null);
  for (const other of [{pitch_in:4},{blade_count:3},{mounting_hole_mm:4},{sku:'2599'}])
    assert.equal(values.weight(staged(input('PRP-1350',other))[0]),null);
});

test('Gemfan bullnose parts match the bore, blade count and material before correcting the mount', () => {
  const lookup = (pid,extra={}) => staged(input(pid,{tags:['4in','t-mount'],compatibility:{hub_type:'T-mount'},...extra}))[0];
  const ids=['PRP-1298','PRP-1301','PRP-1302','PRP-1395'];
  const blades=ids.map(pid=>lookup(pid));
  assert.deepEqual(blades.map(values.weight),[3.9,3.9,3.8,4.4]);
  for (const part of blades) {
    assert.equal(part.hub_type,'standard');
    assert.equal(part.compatibility.hub_type,'standard');
    assert.deepEqual(part.tags,['4in']);
    assert.match(part.catalog_review.weight_g.note,/5 mm/);
  }
  const changed=lookup('PRP-1301',{compatibility:{hub_type:'press-fit'}});
  assert.equal(changed.hub_type,'T-mount');
  assert.deepEqual(changed.tags,['4in','t-mount']);
  assert.equal(values.weight(changed),null);
  for (const pid of ['PRP-1395','PRP-1396']) {
    const [item]=staged(input(pid,{description:'New dimensions for an updated mold.'}));
    assert.equal(item.description,'New dimensions for an updated mold.');
  }
});

test('board weights stay tied to the selected controller, current and installation scope', () => {
  const cases = [
    ['STK-1002',19,'M3','MPU6000'],
    ['STK-1008',21.8,'M3','ICM42688P'],
    ['STK-1095',23.8,'M3','ICM42688P'],
    ['STK-1014',16.3,'M2','ICM42688'],
    ['STK-1015',24.9,'M3','ICM42688'],
    ['STK-1018',21.3,undefined,'ICM42688'],
    ['STK-1023',13.2,'M2','MPU6000'],
    ['STK-1030',59,'M3','BMI270'],
    ['STK-1091',21.6,'M2','ICM42688P']
  ];
  for (const [pid,grams,mount,imu] of cases) {
    const [board]=staged(input(pid,{category:'stacks'}));
    assert.equal(values.weight(board),grams,pid);
    assert.equal(board.mounting_hole_size,mount,pid);
    assert.equal(board.imu,imu,pid);
    assert.deepEqual(board.catalog_review.weight_g.prior,parts[pid].weight_g.prior);
    for (const changed of [{imu:'unreviewed'},{sku:'other-board'},{esc_current_a:99},{cell_count_max:12}]) {
      const [stale]=staged(input(pid,changed));
      assert.equal(values.weight(stale),null,pid);
      assert.deepEqual(stale.catalog_conflicts.weight_g,parts[pid].weight_g.prior);
    }
  }
  const [unknown]=staged(input('STK-1025'));
  assert.equal(values.weight(unknown),null);
  assert.match(unknown.catalog_review.weight_g.note,/14\.5 g/);
});

test('a stack follows the limiting ESC and rejects stale battery and IMU corrections atomically', () => {
  const original={cell_count_min:3,cell_count_max:8,voltage_min_v:9,voltage_max_v:34.8};
  for (const pid of ['STK-1008','STK-1095']) {
    const [kit]=staged(input(pid,{category:'stacks',compatibility:{...original}}));
    assert.deepEqual([kit.cell_count_min,kit.cell_count_max],[4,6]);
    assert.deepEqual(kit.compatibility,{cell_count_min:4,cell_count_max:6,voltage_min_v:12,voltage_max_v:26.1});
    const [changed]=staged(input(pid,{category:'stacks',compatibility:{...original,cell_count_max:5}}));
    assert.equal(changed.imu,'BMI270');
    assert.equal(changed.cell_count_min,3);
    assert.equal(changed.compatibility.cell_count_max,5);
    assert.equal(values.weight(changed),null);
  }
  const [mini]=staged(input('STK-1014',{category:'stacks',
    compatibility:{cell_count_min:2,voltage_min_v:7.4,cell_count_max:6}}));
  assert.equal(mini.cell_count_min,3);
  assert.equal(mini.compatibility.voltage_min_v,7.4);
  assert.equal(values.weight(staged(input('STK-1015',{esc_firmware:'BLHeli_32'}))[0]),null);
});

test('battery checks read stack limits even when schema_data contains only a mass', () => {
  const fs = require('node:fs'), vm = require('node:vm');
  const code=fs.readFileSync(require.resolve('../forge-source/build.js'),'utf8');
  const ui = {document:{getElementById:()=>null}};
  vm.runInNewContext(code,ui);
  const [stack]=staged(input('STK-1095',{category:'stacks',compatibility:{cell_count_min:3,cell_count_max:8}}));
  function warnings(cells,extra={}) {
    return ui.getBuildWarnings({stacks:stack,batteries:{schema_data:{cell_count:cells}},...extra});
  }
  assert.ok(warnings(3).some(w=>w.title==='Low Battery Voltage'));
  assert.ok(warnings(8).some(w=>w.title==='ESC Overvoltage Risk'));
  for (const cells of [4,5,6]) assert.equal(warnings(cells).length,0);
  const escs={schema_data:{compatibility:{cell_count_max:8}}};
  assert.equal(warnings(8,{escs}).length,0);
  const nested={schema_data:{compatibility:{cell_count_max:4}},compatibility:{cell_count_max:6}};
  assert.ok(warnings(6,{stacks:nested}).some(w=>w.title==='ESC Overvoltage Risk'));
});

test('original Rekon5 kit applies the documented dimensions together and rejects other revisions', () => {
  const id='FRM-1224';
  const legacy={fc_mounting_patterns_mm:[25.5,30.5],motor_mount_hole_spacing_mm:16,motor_mount_bolt_size:'M3'};
  const [frame]=staged(input(id,{compatibility:structuredClone(legacy)}));
  assert.equal(frame.weight_g,72.2);
  assert.equal(frame.wheelbase_mm,210);
  assert.equal(frame.arm_configuration,'deadcat');
  assert.deepEqual(frame.compatibility,{fc_mounting_patterns_mm:[20],motor_mount_hole_spacing_mm:12,motor_mount_bolt_size:'M2'});
  frame.compatibility.fc_mounting_patterns_mm.push(25.5);
  assert.deepEqual(frame.fc_mounting_patterns_mm,[20]);
  for (const revision of [{wheelbase_mm:222},{image_file:'rekon5-o3.jpg'},{sku:'O3'},
      {name:frame.name+' O3'},{compatibility:{fc_mounting_patterns_mm:[30.5]}},
      {schema_data:{weight_g:106,motor_mount_bolt_size:'M4'}}]) {
    const [other]=staged(input(id,revision));
    assert.equal(other.weight_g,null);
    assert.equal(other.wheelbase_mm,revision.wheelbase_mm ?? 220);
    assert.deepEqual(other.fc_mounting_patterns_mm,[25.5,30.5]);
  }
});

test('camera family totals stay unknown until the full assembly code is selected', () => {
  const families=['TCAM-0001','TCAM-0002','TCAM-0003','TCAM-0008'];
  const index=new Map(staged(...families.map(pid=>input(pid))).map(item=>[item.pid,item]));
  assert.equal(index.size,52);
  for (const [n,id] of families.entries()) {
    const family=index.get(id);
    assert.equal(values.weight(family),null);
    assert.deepEqual(family.catalog_conflicts.weight_g,parts[id].weight_g.prior);
    assert.equal(family.variant_ids.length,[20,15,10,3][n]);
    for (const pid of family.variant_ids) {
      const option=index.get(pid);
      assert.ok(values.weight(option)>0);
      assert.equal(values.price(option).amount,null);
      assert.equal(option.catalog_variant.parent,id);
    }
    const changed=staged(input(id,{resolution_h:1024}));
    assert.equal(changed.length,1);
    assert.equal(changed[0].variant_ids,undefined);
    assert.equal(changed[0].weight_g,null);
  }
  // The same family and nominal field of view can have different lens assemblies.
  assert.equal(values.weight(index.get('TCAM-0001-20640A032')),39);
  assert.equal(values.weight(index.get('TCAM-0001-20640AS32')),28);
  assert.equal(values.weight(index.get('TCAM-0001-21640AS32')),23);
  assert.equal(values.weight(index.get('TCAM-0002-22640A008')),193);
  assert.equal(values.weight(index.get('TCAM-0003-20320A024')),16);
  assert.match(index.get('TCAM-0003-20320A006').link,/15754/);
  assert.equal(values.weight(index.get('TCAM-0008-M25')),860);
  assert.equal(values.weight(index.get('TCAM-0008-M87')),1180);
});

test('Blue Hornet frame kits use the hardware-inclusive row for the stated size', () => {
  const [five,six]=staged(...['FRM-1259','FRM-1457'].map(pid=>input(pid)));
  for(const [p,mm,mass] of [[five,5,130],[six,6,142]]) {
    assert.equal(p.prop_size_max_in,mm);
    assert.equal(values.weight(p),mass);
    assert.equal(p.schema_data.weight_g,mass);
    assert.deepEqual(p.fc_mounting_patterns_mm,[20,30.5]);
    assert.equal(p.catalog_review.weight_g.source,parts['FRM-1258'].weight_g.source);
    assert.deepEqual(p.catalog_review.weight_g.prior,parts[p.pid].weight_g.prior);
    assert.equal(staged(input(p.pid,{prop_size_max_in:7}))[0].weight_g,null);
    assert.equal(staged(input(p.pid,{image_file:'new-photo.jpg'}))[0].weight_g,null);
  }
  const [,a,b,c]=staged(input('FRM-1258'));
  assert.deepEqual([a,b,c].map(values.weight),[130,142,160]);
  for(const child of [a,b,c])assert.deepEqual(child.compatibility.fc_mounting_patterns_mm,[20,30.5]);
});

test('duplicate directory listings share the reviewed size choices without borrowing an offer or weight', () => {
  const families=Object.entries(parts).filter(([,r])=>r.frame_alias);
  assert.equal(families.length,10);
  for(const [pid,{frame_alias:alias}] of families) {
    const base={category:'frames',manufacturer:'Test',description:'Frame from both size categories',
      image_file:'reviewed-kit.jpg',...parts[pid].identifiers.expected};
    const sibling={...base,pid:alias.pid,link:alias.link,name:parts[pid].name,
      prop_size_max_in:6,price_usd:32,approx_price:32,weight_g:alias.prior_g,
      schema_data:{weight_g:alias.prior_g},compatibility:{prop_size_max_in:6}};
    const [part,alternate,...options]=staged(input(pid,base),structuredClone(sibling));
    assert.ok(part.variant_ids?.length,pid);
    assert.deepEqual(alternate.variant_ids,options.map(child=>child.pid));
    assert.equal(alternate.catalog_same_product.pid,pid);
    if (pid==='FRM-1258') {
      assert.deepEqual(alternate.fc_mounting_patterns_mm,[20,30.5]);
      assert.deepEqual(alternate.compatibility.fc_mounting_patterns_mm,[20,30.5]);
    }
    assert.deepEqual(alternate.catalog_review.weight_g.prior,[alias.prior_g]);
    assert.equal(values.weight(alternate),null);
    assert.equal(alternate.schema_data.weight_g,null);
    assert.match(values.weightNote(alternate),/configuration/);
    assert.equal(alternate.compatibility.prop_size_max_in,undefined);
    assert.equal(values.price(alternate).amount,32);
    for(const change of [{manufacturer:'other'},{link:'https://example.org/unrelated'},
        {image_file:'revised.jpg'},{description:'New edition'},{sku:'DIFFERENT'},
        {schema_data:{weight_g:76}},{weight_g:72,schema_data:{weight_g:72}}]) {
      const candidate={...structuredClone(sibling),...change};
      const [,copy]=staged(input(pid,base),candidate);
      assert.equal(copy.variant_ids,undefined);
      assert.equal(copy.catalog_same_product,undefined);
      assert.equal(copy.compatibility.prop_size_max_in,6);
    }
    const [,unmatched]=staged(input(pid,{...base,name:'new revision'}),structuredClone(sibling));
    assert.equal(unmatched.variant_ids,undefined);
  }
});

test('Borg 60R stack uses the RX controller limits and checks the original two-board offer', () => {
  const pid='STK-1018';
  const compatibility={cell_count_min:3,cell_count_max:8,voltage_min_v:9,mounting_hole_size:'M2'};
  const [kit]=staged(input(pid,{compatibility:{...compatibility}}));
  assert.equal(kit.compatibility.cell_count_min,4);
  assert.equal(kit.compatibility.voltage_min_v,12);
  assert.equal(kit.compatibility.mounting_hole_size,undefined);
  assert.equal(kit.is_aio,false);
  assert.equal(kit.catalog_identifiers.sku,'23086');
  for (const delta of [{gtin:'723326372897'},{is_aio:false},{compatibility:{...compatibility,cell_count_min:2}}]) {
    const [changed]=staged(input(pid,delta));
    assert.equal(values.weight(changed),null);
    assert.equal(changed.imu,'BMI270');
    assert.equal(changed.cell_count_min,3);
  }
});

test('verified frame weights follow assembly hardware and exact stack spacing', () => {
  const [frame,large]=staged(input('FRM-1247',{compatibility:{fc_mounting_patterns_mm:[25.5,30.5]}}),input('FRM-1450'));
  assert.equal(values.weight(frame),59);
  assert.deepEqual(frame.fc_mounting_patterns_mm,[20]);
  assert.deepEqual(frame.compatibility.fc_mounting_patterns_mm,[20]);
  assert.equal(values.weight(large),141);
  const [other]=staged(input('FRM-1247',{fc_mounting_patterns_mm:[30.5]}));
  assert.equal(values.weight(other),null);
  const [parent,plate,canopy] = staged(input('FRM-1244'));
  assert.equal(values.weight(parent),null);
  assert.deepEqual([values.weight(plate),values.weight(canopy)],[45.9,41.8]);
  assert.deepEqual(parent.variant_ids,[plate.pid,canopy.pid]);
  assert.deepEqual(parent.catalog_conflicts.weight_g,parts[parent.pid].weight_g.prior);
});

test('HQProp 5030 glass mix and Gemfan 5045 carbon nylon retain exact listings and unit scope', () => {
  const ids = ['PRP-1355','PRP-1361','PRP-1362','PRP-1436'];
  const [four,orange,green,black] = staged(...ids.map(id=>input(id)));
  assert.equal(values.weight(four),3.5);
  assert.deepEqual([orange,green,black].map(values.weight),[2.6,2.6,2.6]);
  assert.equal(values.totals(values.rows([{pid:four.pid,qty:4}],[four])).weight,14);
  assert.equal(values.totals(values.rows([{pid:green.pid,qty:2}],[green])).weight,5.2);
  assert.equal(black.catalog_identifiers.gtin,undefined);
  const wrong = staged(input(ids[0],{blade_count:3}),input(ids[1],{sku:'1865'}),
    input(ids[2],{pitch_in:4}),input(ids[3],{description:'Carbon mix'}));
  for (const item of wrong) {
    assert.equal(values.weight(item),null);
    assert.deepEqual(item.catalog_conflicts.weight_g,parts[item.pid].weight_g.prior);
  }
});

test('JohnnyFPV V3 Pro winding selection keeps the family weight unresolved', () => {
  const [family,low,mid,high] = staged(input('MTR-1006'));
  assert.equal(values.weight(family),null);
  assert.deepEqual(family.catalog_conflicts.weight_g,[52,35]);
  assert.deepEqual(family.variant_ids,['MTR-1006-K1750','MTR-1006-K1950','MTR-1006-K2550']);
  assert.deepEqual([low,mid,high].map(m => [m.kv,values.weight(m)]),[[1750,34],[1950,35],[2550,35]]);
  assert.equal(values.totals(values.rows([{pid:low.pid,qty:4}],[low])).weight,136);
  assert.equal(staged(input(family.pid,{stator_size:'2807'})).length,1);
});

test('Eclipse 005SL and XING Camo use the matched system and original lead scope', () => {
  const [system,motor] = staged(input('CAM-1048'),input('MTR-1220'));
  assert.deepEqual([system,motor].map(values.weight),[44,34.4]);
  assert.deepEqual(system.catalog_review.weight_g.prior,[10,7]);
  assert.deepEqual(motor.catalog_review.weight_g.prior,[30,39]);
  assert.match(system.catalog_review.weight_g.note,/5\.1 mm/);
  assert.match(motor.catalog_review.weight_g.note,/160 mm/);
  for (const row of staged(input('CAM-1048',{sku:'OTHER'}), input('MTR-1220',{kv:2450}))) {
    assert.equal(values.weight(row),null);
    assert.deepEqual(row.catalog_conflicts.weight_g,parts[row.pid].weight_g.prior);
  }
});

test('OS2 specifications distinguish REV7 from the 240 m revision choices', () => {
  const sensor = 'SENS-0003';
  const legacy = 'LDR-MFR-Ouster-OS2--Long-Range-LiDAR';
  const [unit, family, ...revisions] = staged(input(sensor), input(legacy));
  assert.equal(unit.hardware_revision, 'REV7');
  assert.equal(values.weight(unit), 1100);
  assert.deepEqual(unit.catalog_review.weight_g.prior, [447,19]);
  assert.equal(values.weight(family), null);
  assert.deepEqual(family.catalog_conflicts.weight_g, [880,447]);
  assert.deepEqual(revisions.map(v => [v.catalog_variant.label, values.weight(v)]),
    [['Rev C',930], ['Rev D',1100], ['Rev 05',1100], ['Rev 06',1100]]);
  for (const row of revisions) {
    assert.equal(values.price(row).amount, null);
    assert.match(row.catalog_review.weight_g.source, /-os2[.]pdf$/);
  }
  const older = input(sensor);
  older.specs = {...older.specs, range_m:240, points_per_sec:2621440};
  const newer = input(legacy);
  newer.schema_data.range_m = 400;
  const changed = staged(older, newer);
  assert.equal(changed.length, 2);
  for (const item of changed) {
    assert.equal(values.weight(item), null);
    assert.equal(item.hardware_revision, undefined);
    assert.equal(item.variant_ids, undefined);
  }
});

test('Hailo-8 modules require the installed length and key before using a mass', () => {
  const specific = 'AIACCEL-0001';
  const general = 'COMP-0010';
  const [keyM, module, ...options] = staged(input(specific), input(general, {
    description:'M.2 module. Approximately 8g and $70. Integrated in Raspberry Pi AI HAT+. Revised text.'
  }));
  assert.equal(module.description, 'M.2 module. Revised text.');
  assert.equal(values.weight(keyM), null);
  assert.equal(values.weight(module), null);
  assert.equal(keyM.variant_ids.length, 3);
  assert.equal(module.variant_ids.length, 7);
  for (const board of options) {
    const full = board.pid.endsWith('-M2280');
    assert.equal(values.weight(board), full ? 5.9 : null);
    assert.equal(values.price(board).amount, null);
    assert.equal(board.catalog_review.weight_g.status, full ? 'supported' : 'no_value');
    if (full) {
      assert.match(board.name, /HM218B1C2FAE/);
      assert.match(board.catalog_review.weight_g.note, /Excludes heat sink/);
    }
  }
  const stale = staged(input(specific,{form_factor:'M.2 Key A+E'}),
    input(general,{ai_compute_tops:13, description:'Updated module.'}));
  assert.equal(stale.length, 2);
  assert.equal(stale[1].description,'Updated module.');
  for (const item of stale) assert.equal(values.weight(item),null);
});

test('stock examples use only their documented winding and keep the family selectable', () => {
  const examples = [
    ["MDL-1008", "CineMaster 7\" Cinema", "MTR-1102", "T-Motor VELOX V2808 cinematic motors at 1300KV", 61.1],
    ["MDL-1010", "Nomad Explorer 7\" Ultra LR", "MTR-1048", "EMAX ECO II 2807 1300KV", 47.6],
  ];
  for (const [pid, name, motor, description, grams] of examples) {
    const original = {pid:motor,quantity:4};
    const model = {pid,name,description,relations:{motors:[original]}};
    const alternative = {...model, pid:'MY-BUILD'};
    const ambiguous = {...model, description:description+' or 1500KV'};
    const stale = {...model, description:description.replace('1300KV','1500KV')};
    const fewer = {...model, relations:{motors:[{...original,quantity:2}]}};
    const units = [model, alternative, ambiguous, stale, fewer].map(m=>structuredClone(m));
    const stage = {components:{motors:[input(motor)]},drone_models:units};
    prepare(stage);
    const winding = motor+'-K1300';
    assert.deepEqual(units[0].relations.motors,[{pid:winding,quantity:4}]);
    assert.equal(values.weight(stage.components.motors[0]),null);
    const exact = stage.components.motors.find(row=>row.pid===winding);
    assert.equal(values.weight(exact),grams);
    assert.equal(values.price(exact).amount,null);
    for (const build of units.slice(1)) assert.equal(build.relations.motors[0].pid,motor);
    const sample = structuredClone(stage);
    prepare(stage);
    assert.deepEqual(stage,sample);

    const changed = {components:{motors:[input(motor,{sku:'OTHER'})]},drone_models:[model]};
    prepare(changed);
    assert.deepEqual(model.relations.motors,[original]);
  }
});

test('one panel and enclosed INS require the reviewed model and physical scope', () => {
  const [panel, multi, enclosed, alternative] = staged(...[
    'SENS-0009','SENS-0010','FC-2057','SENS-0025'
  ].map(pid => input(pid)));
  assert.equal(values.weight(panel),1250);
  assert.equal(panel.schema_data.weight_g,1250);
  assert.deepEqual(panel.catalog_review.weight_g.prior,[1250,18]);
  assert.equal(values.weight(multi),null);
  assert.deepEqual(multi.catalog_conflicts.weight_g,[5000,17]);
  assert.match(multi.catalog_review.weight_g.note,/360° assembly/);
  assert.equal(values.totals(values.rows([{pid:multi.pid,qty:1}],[multi])).unknownWeights,1);
  assert.equal(values.weight(enclosed),280);
  assert.deepEqual(enclosed.catalog_review.weight_g.prior,[8,14]);
  assert.equal(values.weight(alternative),values.weight(enclosed));
  assert.ok(enclosed.catalog_references.some(url => url.includes('INS-P-OEM')));
  assert.match(values.weightNote(enclosed),/housing/);
  const next = input(panel.pid);
  next.specs = {...next.specs,fov_deg:360};
  const changed = staged(next,input(enclosed.pid,{name:'Inertial Labs INS-P-OEM'}),
    input(enclosed.pid,{pid:'other',manufacturer:'Other'}));
  for (const part of changed) assert.equal(values.weight(part),null);
});

test('M-AJ-QUATRO panel and complete system retain their individual measurement scopes', () => {
  const [panel,system] = staged(input('PNT-0003'),input('SENS-0029'));
  for (const [item,g] of [[panel,503],[system,503+364]]) {
    assert.equal(values.weight(item),g);
    assert.equal(item.schema_data.weight_g,g);
    assert.equal(item.catalog_conflicts?.weight_g,undefined);
    assert.deepEqual(item.catalog_review.weight_g.prior,parts[item.pid].weight_g.prior);
    assert.equal(item.catalog_references.length,2);
    assert.match(item.catalog_review.weight_g.source,/Rev1.3_Feb18_2025.pdf$/);
    assert.equal(values.totals(values.rows([{pid:item.pid}],[item])).weight,g);
  }
  assert.match(values.weightNote(panel),/antenna module alone/);
  assert.match(values.weightNote(system),/503 g.*364 g/);
  const drift = [input(panel.pid,{form_factor:'complete system'}),
    input(system.pid,{gnss_bands:['L1']}),input(system.pid,{name:system.name+' Prime'}),
    input(panel.pid,{manufacturer:'Other'})];
  for (const original of drift) {
    const [changed] = staged(original);
    assert.deepEqual(changed.catalog_conflicts.weight_g,parts[changed.pid].weight_g.prior);
    assert.equal(values.weight(changed),null);
  }
});

test('standalone controller masses require the reviewed sensor, mounting and board identity', () => {
  for (const [id, grams] of [
    ['FC-1059',5],
    ['FC-1183',19.6]
  ]) {
    const [controller] = staged(input(id));
    assert.equal(controller.weight_g, grams);
    assert.equal(controller.schema_data.weight_g, grams);
    assert.equal(controller.imu, id === 'FC-1183' ? 'BMI270' : 'ICM42688P');
    assert.equal(controller.catalog_review.weight_g.source, parts[id].weight_g.source);
    assert.deepEqual(controller.catalog_review.weight_g.prior, parts[id].weight_g.prior);
    for (const change of [{imu:'different'}, {mounting_pattern_mm:25.5}, {is_aio:true}, {sku:'OTHER'}]) {
      const [other] = staged(input(id, change));
      assert.equal(other.weight_g, null);
      assert.deepEqual(other.catalog_conflicts.weight_g, parts[id].weight_g.prior);
      assert.equal(other.catalog_review?.weight_g, undefined);
    }
  }
  for (const id of ['FC-1100', 'FC-1294']) {
    const [uncertain] = staged(input(id));
    assert.equal(uncertain.weight_g, null);
    assert.deepEqual(uncertain.catalog_conflicts.weight_g, parts[id].weight_g.prior);
  }
});

test('listed kits use the documented assembly and keep alternative builds available', () => {
  const cases = [
    ['FRM-1271', 'STEEL', 125, 115],
    ['FRM-1342', 'STEEL', 125, 115],
    ['FRM-1264', 'MOUNT', 60, 55],
    ['FRM-1036', 'STD', 129, 119],
    ['FC-1160', 'A-LEGACY', 39.2, 42.4],
    ['FRM-1025', 'CANOPY', 107, 128],
    ['FRM-1107', 'TPU', 157, 130],
    ['RCV-1034', 'ANT', 50, 40.5],
    ['RCV-1035', 'ANT', 48, 39],
    ['VTX-1009', 'FAN', 30, 25]
  ];
  for (const [pid, option, grams, alternate] of cases) {
    const entry = parts[pid];
    const [offer, ...variants] = staged(input(pid));
    const match = variants.find(v => v.pid === pid + '-' + option);
    assert.equal(values.weight(offer), grams);
    assert.equal(values.weight(match), grams);
    assert.equal(values.weight(variants.find(v => v !== match)), alternate);
    assert.deepEqual(offer.variant_ids, variants.map(v => v.pid));
    assert.deepEqual(offer.catalog_review.weight_g.prior, entry.weight_g.prior);
    assert.equal(offer.catalog_review.weight_g.note.includes(entry.identifiers.sku), true);
    const links = [offer.catalog_review.weight_g.source, ...(offer.catalog_references ?? [])];
    assert.ok(links.includes(entry.identifiers.listing));
    assert.equal(values.totals(values.rows([{pid,qty:2}], [offer,...variants])).weight, 2 * grams);
    for (const change of [{sku:'OTHER'},{gtin:'000000000000'},{description:'New edition'}]) {
      const [unmatched] = staged(input(pid, change));
      assert.equal(values.weight(unmatched), null);
      assert.ok(unmatched.catalog_conflicts.weight_g);
      assert.equal(unmatched.variant_ids, undefined);
    }
  }
});

test('a changed product photo invalidates the reviewed accessory set', () => {
  for (const pid of ['FRM-1025','FRM-1107','RCV-1034','RCV-1035','VTX-1009']) {
    const [changed] = staged(input(pid,{image_file:'replacement.jpg'}));
    assert.equal(values.weight(changed), null);
    assert.deepEqual(changed.catalog_conflicts.weight_g, parts[pid].weight_g.prior);
    assert.equal(changed.variant_ids, undefined);
  }
});

test('Aeris Link 900 MHz profiles resolve only the matching module without its antenna', () => {
  const jr='TX-MAFIA-EMAX-plain', nano='TX-MAFIA-EMAX-nano';
  for (const [pid,other,grams,bay] of [[jr,nano,59,'JR'],[nano,jr,39,'Nano']]) {
    const [unit]=staged(input(pid));
    assert.equal(unit.catalog_hardware.kind,'product');
    assert.match(unit.catalog_hardware.model,new RegExp(bay));
    assert.equal(unit.catalog_hardware.target,parts[pid].hardware.target);
    assert.match(unit.catalog_hardware.official,/ExpressLRS/);
    assert.equal(values.weight(unit),grams);
    assert.equal(unit.schema_data.weight_g,grams);
    assert.deepEqual(unit.catalog_review.weight_g.prior,[800,350]);
    assert.match(values.weightNote(unit),/without the removable antenna/);
    assert.ok(unit.catalog_references.includes(unit.catalog_hardware.reference));
    assert.ok(unit.catalog_references.includes(unit.catalog_hardware.registry.split('#')[0]));
    const sibling=parts[other].hardware.expected;
    for (const edit of [{layout_file:sibling.layout_file},{lua_name:sibling.lua_name},
        {firmware:'Unified_ESP32_2400_TX'},{freq_band_raw:'2400'},{category:'receivers'},
        {frequency:'Dual Band (900/2400)'},{listing:'different',link:'https://example.org/new-tx'}]) {
      const [changed]=staged(input(pid,edit));
      assert.equal(values.weight(changed),null);
      assert.equal(changed.catalog_hardware,undefined);
      assert.deepEqual(changed.catalog_conflicts.weight_g,[800,350]);
    }
  }
  const [rx]=staged(input('RX-MAFIA-EMAX-plain'));
  assert.equal(values.weight(rx),null);
  assert.equal(rx.catalog_hardware.kind,'target');
  assert.deepEqual(rx.catalog_conflicts.weight_g,parts[rx.pid].weight_g.prior);
});

test('the PA01 target identifies the complete handset without its two cells', () => {
  const id = 'TX-MAFIA-FLYSKY-pa01';
  const [unit] = staged(input(id));
  assert.equal(values.weight(unit),343);
  assert.equal(unit.schema_data.weight_g,343);
  assert.equal(unit.catalog_hardware.kind,'product');
  assert.equal(unit.catalog_hardware.target,'flysky.tx_2400.pa01');
  assert.match(unit.catalog_hardware.model,/FS102/);
  assert.match(unit.catalog_hardware.official,/ExpressLRS/);
  assert.deepEqual(unit.catalog_review.weight_g.prior,[800,348]);
  assert.match(values.weightNote(unit),/18650/);
  for (const key of ['firmware','layout_file','lua_name','platform','freq_band_raw','category']) {
    const [changed] = staged(input(id,{[key]:'another revision'}));
    assert.equal(values.weight(changed), null);
    assert.deepEqual(changed.catalog_conflicts.weight_g, [800,348]);
    assert.equal(changed.catalog_hardware,undefined);
  }
});

test('Vantac Lite 2.4 GHz requires the matching external module and band', () => {
  const id = 'TX-MAFIA-VANTAC-lite';
  const [tx,rx] = staged(input(id),input('RX-MAFIA-VANTAC-plain'));
  assert.equal(tx.catalog_hardware.target,'vantac.tx_2400.lite');
  assert.equal(tx.catalog_hardware.kind,'product');
  assert.equal(values.weight(tx),20);
  assert.equal(tx.schema_data.weight_g,20);
  assert.equal(values.weight(rx),0.7);
  assert.deepEqual(tx.catalog_review.weight_g.prior,parts[id].weight_g.prior);
  assert.match(values.weightNote(tx),/Antenna inclusion is unspecified/);
  for (const drift of [{category:'receivers'}, {freq_band_raw:'900'}, {layout_file:'Vantac MPM.json'},
    {manufacturer:'other'}, {lua_name:'other'}, {platform:'esp8285'}, {firmware:'other'}]) {
    const [other] = staged(input(id,drift));
    assert.equal(values.weight(other),null);
    assert.deepEqual(other.catalog_conflicts.weight_g,parts[id].weight_g.prior);
  }
});

test('OEM packaging and kit totals preserve conflicts, source scope and unit prices', () => {
  const ids = ['C2DL-0002','C2DL-0003','C2DL-0004','C2DL-0005','CC-1019'];
  const rows = staged(...ids.map(id => input(id)));
  const index = new Map(rows.map(r => [r.pid,r]));
  const kit = index.get('C2DL-0005');
  assert.equal(values.weight(kit),536 + 98);
  assert.match(values.weightNote(kit),/controller.*air unit/i);
  assert.equal(values.weight(index.get('C2DL-0002')),100);
  assert.equal(values.weight(index.get('CC-1019')),271);
  for (const id of ids) {
    const r = index.get(id);
    assert.deepEqual(r.catalog_review.weight_g.prior,parts[id].weight_g.prior);
    assert.equal(r.price_usd,19);
    assert.equal(r.schema_data.weight_g,values.weight(r));
    const options = parts[id].configurations?.options;
    if (!options) continue;
    assert.equal(values.weight(r),null);
    assert.deepEqual(r.catalog_conflicts.weight_g,parts[id].weight_g.prior);
    assert.deepEqual(r.variant_ids.map(pid => values.weight(index.get(pid))),
      id === 'C2DL-0003' ? [122,137,425,260] : [26,52,52.9]);
    for (const pid of r.variant_ids) {
      assert.equal(index.get(pid).catalog_variant.parent,id);
      assert.equal(values.price(index.get(pid)).amount,null);
    }
  }
  const snapshot = structuredClone(rows);
  staged(...rows);
  assert.deepEqual(rows,snapshot);
});

test('board and camera masses follow the measured assembly and preserve both old readings', () => {
  for (const [id, grams, model, scope] of [
    ['MESH-1001',90.7,/Embedded Module/,/plug-in frequency modules/],
    ['TCAM-0015',300,/Micro-STAMP/i,/Aero India 2015/],
    ['TCAM-0016',1330,/M-STAMP/,/168 mm housing/]
  ]) {
    const [item] = staged(input(id));
    assert.match(item.name,model);
    assert.equal(values.weight(item),grams);
    assert.equal(item.schema_data.weight_g,grams);
    assert.equal(item.price_usd,19);
    assert.equal(item.catalog_conflicts,undefined);
    assert.deepEqual(item.catalog_review.weight_g.prior,parts[id].weight_g.prior);
    assert.match(values.weightNote(item),scope);
    const [changed] = staged(input(id,{name:item.name+' Pro'}));
    assert.equal(values.weight(changed),null);
    assert.deepEqual(changed.catalog_conflicts.weight_g,parts[id].weight_g.prior);
  }
});

test('Heltec LoRa32 board mass requires the V3 listing and earlier conflict', () => {
  const id = 'MESH-5001';
  const [board] = staged(input(id));
  assert.equal(values.weight(board),9);
  assert.match(values.weightNote(board),/integrated 0.96-inch OLED/);
  for (const mismatch of [{name:board.name.replace('V3','V4')},{link:'https://heltec.org/other/'},
    {schema_data:{weight_g:48}}]) {
    const [unverified] = staged(input(id,mismatch));
    assert.equal(values.weight(unverified),null);
    assert.equal(unverified.catalog_review,undefined);
  }
});

test('a mixed aircraft and ESC listing never supplies the board or aircraft mass', () => {
  for (const id of ['ESC-1113','ESC-1114']) {
    const wrong = "The new T-Motor's update of the F55A Pro II, the MCU F3 is a much faster ESC with high performance for demanding racing events.";
    const [p] = staged(input(id,{manufacturer:'BETAFPV',description:wrong}));
    assert.equal(values.weight(p),null);
    assert.equal(p.schema_data.weight_g,null);
    assert.deepEqual(p.catalog_conflicts.weight_g,parts[id].weight_g.prior);
    assert.equal(p.price_usd,19);
    assert.match(values.weightNote(p),/Listing mismatch/);
    assert.match(p.description,/title names a BETAFPV/);
    assert.ok(p.catalog_references.includes(parts[id].references[0]));
    const [fresh] = staged(input(id,{description:'Revised site description',manufacturer:'BETAFPV'}));
    assert.equal(fresh.description,'Revised site description');
    const [changed] = staged(input(id,{description:wrong,name:parts[id].name+' V2'}));
    assert.equal(changed.description,wrong);
    assert.equal(changed.catalog_review,undefined);
  }
});

test('Roma F5 V2 full HD kit mass is scoped to the matching frame and assembly', () => {
  const id = 'FRM-1170';
  const [kit] = staged(input(id,{manufacturer:'Diatone'}));
  assert.equal(values.weight(kit),157);
  assert.match(values.weightNote(kit),/all frame parts/);
  assert.deepEqual(kit.catalog_review.weight_g.prior,parts[id].weight_g.prior);
  assert.ok(kit.catalog_references.includes(parts[id].references[0]));
  for (const mismatch of [{name:parts[id].name.replace('HD','Analog')},
    {name:parts[id].name.replace('V2','V1')},{manufacturer:'Other'},{schema_data:{weight_g:140}}]) {
    const [unverified] = staged(input(id,{manufacturer:'Diatone',...mismatch}));
    assert.equal(unverified.catalog_review,undefined);
  }
});

test('Stardust SB5 net frame weights retain edition-specific hardware and provenance', () => {
  for (const [pid,other,hardware] of [
    ['FRM-1285','FRM-1286','titanium'],
    ['FRM-1286','FRM-1285','steel']
  ]) {
    const manufacturer = parts[pid].identifiers.expected.manufacturer;
    const [frame] = staged(input(pid,{manufacturer}));
    assert.equal(values.weight(frame),65);
    assert.equal(frame.schema_data.weight_g,65);
    assert.ok(values.weightNote(frame).includes(hardware));
    assert.match(values.weightNote(frame),/Nominal net frame/);
    assert.deepEqual(frame.catalog_review.weight_g.prior,[75,96]);
    assert.equal(frame.catalog_review.weight_g.source,parts[pid].weight_g.source);
    assert.notEqual(frame.catalog_review.weight_g.source,parts[other].weight_g.source);
    assert.ok(frame.catalog_references.includes(parts[pid].identifiers.listing));
    for (const mismatch of [{manufacturer:'Other'},{name:parts[other].name},
      {link:parts[other].listing},{schema_data:{weight_g:65}}]) {
      const [unverified] = staged(input(pid,{manufacturer,...mismatch}));
      assert.equal(unverified.catalog_review,undefined);
      assert.equal(values.weight(unverified),null);
    }
  }
});

test('original SkyStars KO boards share a mass while keeping their continuous ratings separate', () => {
  const pid = 'ESC-1068';
  const stage = extra => staged(input(pid, {manufacturer:'SkyStars', ...extra}));
  const items = stage({continuous_current_a:45});
  const [family,ko45,ko60] = items;
  assert.deepEqual(family.variant_ids,['ESC-1068-A45','ESC-1068-A60']);
  assert.equal(family.continuous_current_a,undefined);
  assert.deepEqual([ko45.continuous_current_a,ko60.continuous_current_a],[45,60]);
  assert.deepEqual([ko45.continuous_current_per_motor_a,ko60.continuous_current_per_motor_a],[45,60]);
  assert.deepEqual(family.catalog_review.weight_g.prior,[18,4]);
  assert.equal(family.catalog_identifiers.sku,'16042');
  for (const part of items) {
    assert.equal(values.weight(part),12);
    assert.equal(part.schema_data.weight_g,12);
    assert.match(values.weightNote(part),/Excludes loose cables/);
    assert.match(values.weightNote(part),/128K revision/);
    assert.equal(part.catalog_conflicts,undefined);
  }
  assert.match(ko45.catalog_review.weight_g.source,/ko45-45a-4in1/);
  assert.match(ko60.catalog_review.weight_g.source,/ko60-60a-blheli_32-4-in-1/);
  const totals = values.totals(values.rows([{pid:ko45.pid,qty:1},{pid:ko60.pid,qty:1}],items));
  assert.equal(totals.weight,24);
  assert.equal(totals.unknownWeights,0);
  for (const delta of [{sku:'90001'}, {manufacturer:'Other'}, {name:parts[pid].name+' 128K'},
    {schema_data:{weight_g:14.1}}, {link:parts[pid].listing+'?revision=128K'}]) {
    const result=stage(delta);
    assert.equal(result.length,1);
    assert.equal(result[0].variant_ids,undefined);
    assert.equal(values.weight(result[0]),null);
  }
});

test('ROMA F5 mount masses follow the exact spare and exclude the HD antenna mount', () => {
  const [air, standard, hd] = staged(input('FRM-1222'), input('FRM-1228'), input('FRM-1227'));
  for (const [part, code, grams] of [[air, 'JH60098', 5.3], [standard, 'JH60097', 5.2]]) {
    assert.equal(part.weight_g, grams);
    assert.equal(part.schema_data.weight_g, grams);
    assert.ok(part.hardware_revision.includes(code));
    assert.deepEqual(part.catalog_review.weight_g.prior, parts[part.pid].weight_g.prior);
    assert.equal(part.catalog_review.weight_g.source, 'https://www.diatone.us/products/diatone-roma-f5-freestyle-multirotors-accessories');
    assert.equal(part.catalog_conflicts, undefined);
  }
  assert.equal(hd.weight_g, null);
  assert.deepEqual(hd.catalog_conflicts.weight_g, parts['FRM-1227'].weight_g.prior);
});

test('BAYCKRC masses require the exact receiver model and board profile', () => {
  const checks = [
    ['RX-MAFIA-BAYCKRC-dual', 'BKR0108', 1.8],
    ['RX-MAFIA-BAYCKRC-dualc3', 'BKR0109', 1.6],
    ['RX-MAFIA-BAYCKRC-rrd2', 'BKR0115', 0.6],
    ['RX-MAFIA-BAYCKRC-pwmc3', 'PR6', 7.1],
    ['TX-MAFIA-BAYCKRC-dual_as_tx', 'BKR0108', 1.8],
  ];
  for (const [pid, model, grams] of checks) {
    const [board] = staged(input(pid));
    assert.equal(values.weight(board), grams);
    assert.equal(board.schema_data.weight_g, grams);
    assert.ok(board.catalog_hardware.model.includes(model));
    assert.equal(board.catalog_review.weight_g.source, parts[pid].weight_g.source);
    assert.ok(board.catalog_references.includes(parts[pid].hardware.reference));
    assert.deepEqual(board.catalog_review.weight_g.prior, parts[pid].weight_g.prior);
    assert.equal(board.catalog_conflicts, undefined);
    for (const key of Object.keys(parts[pid].hardware.expected)) {
      const [drift] = staged(input(pid, {[key]:'changed'}));
      assert.equal(values.weight(drift), null, pid + ' ' + key);
      assert.equal(drift.catalog_hardware, undefined);
      assert.deepEqual(drift.catalog_conflicts.weight_g, parts[pid].weight_g.prior);
    }
  }
  const [rx, tx, dualPwm] = staged(input(checks[0][0]), input(checks[4][0]), input('RX-MAFIA-BAYCKRC-pwm'));
  assert.equal(tx.catalog_hardware.kind, 'repurposed');
  assert.equal(tx.catalog_hardware.alias, rx.pid);
  assert.equal(rx.catalog_hardware.alias, tx.pid);
  assert.equal(tx.catalog_hardware.model, rx.catalog_hardware.model);
  assert.equal(tx.catalog_hardware.official, undefined);
  assert.match(values.weightNote(tx), /once per physical unit/);
  assert.equal(values.weight(dualPwm), null);
});

test('DAKEFPV Nano and Nano-Pro have distinct physical evidence despite matching receiver weights', () => {
  const nano='RX-MAFIA-DAKEFPV-nano', pro='RX-MAFIA-DAKEFPV-1w';
  const [standard, high, otherBand] = staged(input(nano), input(pro), input('RX-MAFIA-DAKEFPV-pro'));
  assert.notEqual(standard.catalog_hardware.target, high.catalog_hardware.target);
  assert.notEqual(standard.catalog_review.weight_g.source, high.catalog_review.weight_g.source);
  assert.match(standard.catalog_hardware.model, /Nano 100 mW/);
  assert.match(high.catalog_hardware.model, /Nano-Pro 1 W IPEX/);
  assert.equal(values.weight(otherBand), null);
  for (const board of [standard, high]) {
    assert.equal(board.catalog_hardware.kind, 'product');
    assert.equal(values.weight(board), 0.8);
    assert.equal(board.schema_data.weight_g, 0.8);
    assert.deepEqual(board.catalog_review.weight_g.prior, parts[board.pid].weight_g.prior);
    const [stale] = staged(input(board.pid, {lua_name:board === standard ? high.lua_name : standard.lua_name}));
    assert.equal(values.weight(stale), null);
    assert.deepEqual(stale.catalog_conflicts.weight_g, parts[board.pid].weight_g.prior);
  }
});

test('Namimno Flash diversity net mass is specific to the ESP8285 PA receiver', () => {
  const pid = 'RX-MAFIA-NAMIMNOR-flash-pa';
  const single = 'RX-MAFIA-NAMIMNOR-flash';
  const [diversity, basic, stm] = staged(
    input(pid), input(single), input('RX-MAFIA-NAMIMNOR-flash_stm')
  );
  const [mismatched] = staged(
    input(pid, {layout_file:parts[single].hardware.expected.layout_file})
  );
  assert.equal(diversity.catalog_hardware.target, 'namimnorc.rx_2400.flash-pa');
  assert.match(diversity.catalog_hardware.model, /N24R-ND/);
  assert.equal(values.weight(diversity), 0.55);
  assert.equal(diversity.schema_data.weight_g, 0.55);
  assert.deepEqual(diversity.catalog_review.weight_g.prior, parts[pid].weight_g.prior);
  for (const receiver of [basic, stm, mismatched]) {
    assert.equal(values.weight(receiver), null);
    assert.deepEqual(receiver.catalog_conflicts.weight_g, parts[receiver.pid].weight_g.prior);
  }
});

test('Foxeer PA RGB and Lite receivers keep separate board weights on the same firmware', () => {
  const full = 'RX-MAFIA-FOXEER-pa-rgb';
  const lite = 'RX-MAFIA-FOXEER-lite';
  const [pa, compact] = staged(input(full), input(lite, {firmware:parts[full].hardware.expected.firmware}));
  assert.equal(pa.firmware, compact.firmware);
  assert.equal(pa.catalog_hardware.target, 'foxeer.rx_2400.pa-rgb');
  assert.match(pa.catalog_hardware.model, /MR1686/);
  assert.equal(values.weight(pa), 0.7);
  assert.equal(pa.schema_data.weight_g, 0.7);
  assert.equal(values.weight(compact), 0.5);
  assert.notEqual(pa.catalog_review.weight_g.source, compact.catalog_review.weight_g.source);
  const [other] = staged(input(full, {layout_file:'Generic 2400.json'}));
  assert.equal(values.weight(other), null);
  assert.deepEqual(other.catalog_conflicts.weight_g, parts[full].weight_g.prior);
});

test('HappyModel ES900 Max Orange uses complete module weight only for its original layout', () => {
  const max = 'TX-MAFIA-HAPPYMOD-es900max';
  const standard = 'TX-MAFIA-HAPPYMOD-es900';
  const [orange, original] = staged(input(max), input(standard));
  assert.equal(orange.catalog_hardware.target, 'happymodel.tx_900.es900max');
  assert.equal(orange.catalog_hardware.kind, 'product');
  assert.match(orange.catalog_hardware.model, /Max Orange/);
  assert.match(orange.catalog_review.weight_g.note, /without the antenna/);
  assert.equal(values.weight(orange), 60);
  assert.equal(orange.schema_data.weight_g, 60);
  assert.equal(values.weight(original), 23);
  const [mismatch] = staged(input(max, {layout_file:parts[standard].hardware.expected.layout_file}));
  assert.equal(values.weight(mismatch), null);
  assert.deepEqual(mismatch.catalog_conflicts.weight_g, parts[max].weight_g.prior);
});

test('Menace RHCP pack counts one of each antenna and excludes the loose adapters', () => {
  const id = 'ANT-1125';
  const [pack] = staged(input(id));
  assert.equal(pack.catalog_identifiers.sku, '7689');
  assert.equal(pack.hardware_revision, '5.8 GHz RHCP pack 03044-A1');
  assert.equal(values.weight(pack), 29.8);
  assert.equal(pack.schema_data.weight_g, 29.8);
  assert.deepEqual(pack.catalog_review.weight_g.prior, [8, 5]);
  assert.match(pack.catalog_review.weight_g.note, /85 mm Raptor 9\.4 g and 62 mm Stubby Raptor 9\.4 g/);
  assert.match(pack.catalog_review.weight_g.note, /Excludes the loose SMA extension/);
  for (const change of [{sku:'OTHER'}, {manufacturer:'Other'}]) {
    const [mismatched] = staged(input(id,change));
    assert.equal(values.weight(mismatched), null);
    assert.deepEqual(mismatched.catalog_conflicts.weight_g, [8, 5]);
  }
});

test('TBS 5G8 RHCP mass and gain match the standard SMA patch in the Fusion pack', () => {
  const id = 'ANT-1234';
  const [patch] = staged(input(id));
  assert.equal(patch.catalog_identifiers.sku, '11770');
  assert.equal(patch.gain_dbi, 5);
  assert.equal(values.weight(patch), 12);
  assert.equal(patch.schema_data.weight_g, 12);
  assert.deepEqual(patch.catalog_review.weight_g.prior, [25, 1]);
  assert.match(patch.catalog_review.weight_g.source, /fusion-ant-pack$/);
  assert.match(patch.catalog_review.weight_g.note, /Excludes the adapter and omni/);
  for (const drift of [
    {sku:'OTHER'}, {polarization:'LHCP'}, {image_file:'rp-sma.jpg'}, {antenna_type:'omni'},
    {schema_data:{weight_g:1,gain_dbi:7}}, {link:'https://example.org/other-connector'}
  ]) {
    const [other] = staged(input(id,drift));
    assert.equal(values.weight(other), null);
    assert.equal(other.gain_dbi, 9);
    assert.deepEqual(other.catalog_conflicts.weight_g, [25, 1]);
  }
});

test('secondary category readings cannot restore a disputed mass to a build', () => {
  const primary = input('FRM-1027', {description:'Replacement kit', image_file:'kit.jpg'});
  const {name, manufacturer, description, image_file} = primary;
  const secondary = {
    pid:'FRM-1355', name, manufacturer, description, image_file,
    link:primary.link.replace('/5-quad-frames/','/6-quad-frames/'),
    price_usd:34, approx_price:34, weight_g:96, schema_data:{weight_g:96}, weight_kg:0.096
  };
  const check = (extra={}, main={}) => staged({...structuredClone(secondary), ...extra},
      {...structuredClone(primary), ...main})[0];
  const other = check();
  assert.equal(values.weight(other),null);
  assert.equal(other.schema_data.weight_g,null);
  assert.equal(other.weight_kg,null);
  assert.deepEqual(other.catalog_review.weight_g.prior,[96]);
  assert.equal(other.catalog_review.weight_g.related_pid,primary.pid);
  assert.equal(other.catalog_review.weight_g.source,parts[primary.pid].weight_g.source);
  assert.equal(other.catalog_identifiers.sku,'21678');
  assert.equal(other.price_usd,34);
  assert.equal(other.approx_price,34);
  assert.equal(other.link,secondary.link);
  assert.equal(values.weightNote(other),'Weight unavailable');
  for (const mismatch of [{sku:'21676'}, {gtin:'1234'}, {manufacturer:'Other'},
      {name:name+' V2'}, {description:'New carbon'}, {image_file:'other.jpg'},
      {link:primary.link}, {pid:'FRM-OTHER'}, {weight_kg:0.051}]) {
    const untouched = check(mismatch);
    assert.equal(values.weight(untouched),96);
    assert.equal(untouched.catalog_review,undefined);
    assert.equal(untouched.catalog_identifiers,undefined);
  }
  assert.equal(values.weight(check({weight_g:12,schema_data:{weight_g:12},weight_kg:0.012})),12);
  assert.equal(values.weight(check({},{sku:'21676'})),96);
  assert.equal(values.weight(check({},{pid:'FRM-DIFFERENT'})),96);
  assert.equal(values.weight(staged(structuredClone(secondary))[0]),96);
  const independent = {weight_g:{prior:[96],status:'supported',note:'Scale reading for this revision'}};
  assert.deepEqual(check({catalog_review:independent}).catalog_review,independent);
});
test('Original BETAFPV Micro ratings are specific to the 500 mW module and band', () => {
  const [low, sub, watt, second] = ['micro2g4','micro900','micro1w','micro900v2']
    .map(suffix => 'TX-MAFIA-BETAFPV-' + suffix);
  for (const [pid, band, seller, other] of [
    [low, '2.4 GHz', 'HM-6627', watt],
    [sub, '868/915 MHz', 'HM-6628', second],
  ]) {
    const [p] = staged(input(pid));
    const history = p.catalog_review.weight_g;
    assert.equal(values.weight(p), 52);
    assert.equal(p.schema_data.weight_g, 52);
    assert.equal(p.catalog_hardware.kind, 'product');
    assert.equal(p.catalog_hardware.model, 'BETAFPV ELRS Micro TX ' + band + ' 500 mW');
    assert.equal(p.frequency, band);
    assert.equal(p.catalog_conflicts, undefined);
    assert.deepEqual(history.prior, parts[pid].weight_g.prior);
    assert.ok(history.note.includes(seller));
    assert.match(history.note, /without (its|the) antenna/);
    assert.match(history.source, /hobbymania\.com\.ua/);
    assert.ok(p.catalog_references.includes(p.catalog_hardware.official.split('#')[0]));
    assert.ok(p.catalog_references.includes(p.catalog_hardware.registry.split('#')[0]));
    assert.ok(p.catalog_references.includes(p.catalog_hardware.reference));
    assert.ok(p.catalog_references.some(url=>url.includes('support.betafpv.com/')));
    assert.equal(p.hardware_revision, parts[pid].weight_g.revision);
    for (const k of Object.keys(parts[pid].hardware.expected)) {
      const [mismatch] = staged(input(pid,{[k]:'different'}));
      assert.equal(values.weight(mismatch), null, k);
      assert.equal(mismatch.catalog_hardware, undefined);
      assert.deepEqual(mismatch.catalog_conflicts.weight_g, history.prior);
    }
    for (const override of [{name:parts[other].name},{layout_file:parts[other].hardware?.expected.layout_file || 'BETAFPV 900 Micro V2.json'}]) {
      assert.equal(values.weight(staged(input(pid,override))[0]),null);
    }
  }
  assert.ok(parts[sub].references.some(s=>s.includes('915mhz')));
  assert.equal(staged(input(watt))[0].weight_g,null);
  assert.equal(staged(input(second))[0].weight_g,54.8);
});

test('Brave 55A ESC uses the board mass and keeps the conflicting readings', () => {
  const pid = 'ESC-1149';
  const [board] = staged(input(pid));
  assert.equal(values.weight(board), 18);
  assert.equal(board.schema_data.weight_g, 18);
  assert.deepEqual(board.catalog_review.weight_g.prior, [25, 21]);
  assert.match(board.catalog_review.weight_g.source, /Rotor_Riot_-_Brave_ESC_.*pdf/);
  assert.match(board.catalog_review.weight_g.note, /74 g package/);
  assert.equal(board.catalog_conflicts, undefined);
  assert.equal(values.weight(staged(input(pid, {name:'Brave F7 Flight Controller'}))[0]), null);
});

test('XING 2208 Camo 2150KV uses the factory leads and retains the trimmed reading', () => {
  const pid = 'MTR-1269';
  const [motor] = staged(input(pid));
  assert.equal(values.weight(motor), 37.8);
  assert.equal(motor.schema_data.weight_g, 37.8);
  assert.deepEqual(motor.catalog_review.weight_g.prior, [32, 38]);
  assert.match(motor.catalog_review.weight_g.source, /ifb006263-iflight-xing-2208-2150kv-camo/);
  assert.match(motor.catalog_review.weight_g.note, /35.4 g with 50 mm wires/);
  assert.equal(motor.catalog_conflicts, undefined);
  assert.equal(values.weight(staged(input(pid, {name:'iFlight XING2208 Camouflage 2450KV'}))[0]), null);
});

test('DroneCore revisions keep stack, board and kit masses separate', () => {
  const pid = 'CC-0001';
  const [family, legacy, px, cube, nano] = staged(input(pid));
  assert.equal(values.weight(family), null);
  assert.deepEqual(family.catalog_conflicts.weight_g, [20, 47]);
  assert.deepEqual(family.catalog_review.weight_g.prior, [20, 47]);
  assert.equal(family.catalog_review.weight_g.status, 'variant');
  assert.deepEqual(family.variant_ids, ['V12-XAVIER', 'PX-NX', 'CUBE-NX', 'ORIN-NANO'].map(k => pid + '-' + k));
  assert.deepEqual([legacy, px, cube, nano].map(v => values.weight(v)), [244, 163, 163, null]);
  assert.match(legacy.catalog_variant.label, /v1\.2 Xavier NX/);
  assert.match(legacy.catalog_review.weight_g.note, /heatsink and power module/);
  assert.match(legacy.link, /1_2\.pdf$/);
  assert.match(px.catalog_variant.label, /V6X FMU/);
  assert.match(cube.catalog_variant.label, /Cube Orange/);
  assert.match(cube.catalog_review.weight_g.note, /exclude expansion boards/);
  assert.equal(nano.catalog_review.weight_g.status, 'no_value');
  for (const selected of [legacy, px, cube, nano]) {
    assert.equal(values.price(selected).amount, null);
    assert.equal(selected.ndaa_compliant, null);
    assert.equal(selected.catalog_variant.parent, pid);
  }
  for (const kit of ['CC-0002', 'CC-0004']) {
    const [item] = staged(input(kit));
    assert.equal(values.weight(item), 206);
    assert.equal(item.variant_ids, undefined);
  }
  for (const change of [{name:parts['CC-0002'].name}, {link:parts['CC-0004'].listing}, {weight_g:214}]) {
    const items = staged(input(pid, change));
    assert.equal(items.length, 1);
    assert.equal(items[0].variant_ids, undefined);
  }
});

test('Chimera5 DC assembled mass and measurements apply only to the original kit', () => {
  const pid = 'FRM-1181';
  const prior = {fc_mounting_patterns_mm:[25.5,30.5], motor_mount_hole_spacing_mm:16};
  const [frame] = staged(input(pid, {compatibility:structuredClone(prior)}));
  assert.equal(values.weight(frame), 86.3);
  assert.equal(frame.schema_data.weight_g, 86.3);
  assert.deepEqual(frame.catalog_review.weight_g.prior, [75,91]);
  assert.equal(frame.catalog_identifiers.sku, parts[pid].identifiers.sku);
  assert.equal(frame.catalog_identifiers.gtin, parts[pid].identifiers.gtin);
  assert.match(frame.catalog_review.weight_g.note, /Assembled frame only/);
  assert.match(frame.catalog_review.weight_g.source, /aerial-shop/);
  assert.ok(frame.catalog_references.some(url => url.includes('6sfull.cz/')));
  assert.equal(frame.catalog_conflicts, undefined);
  assert.equal(frame.wheelbase_mm, 219);
  assert.deepEqual(frame.fc_mounting_patterns_mm, [20,25.5]);
  assert.deepEqual(frame.compatibility.fc_mounting_patterns_mm, [20,25.5]);
  assert.equal(frame.motor_mount_hole_spacing_mm, 12);
  assert.equal(frame.compatibility.motor_mount_hole_spacing_mm, 12);
  for (const changed of [{name:frame.name + ' V2'}, {sku:'ANOTHER'}, {gtin:'000000000000'},
    {manufacturer:'other'}, {wheelbase_mm:235}, {arm_configuration:'squashed_x'},
    {compatibility:{motor_mount_hole_spacing_mm:19}}, {schema_data:{weight_g:91,wheelbase_mm:235}}]) {
    const [other] = staged(input(pid, changed));
    assert.equal(values.weight(other), null);
    assert.deepEqual(other.catalog_conflicts.weight_g, [75,91]);
    assert.equal(other.wheelbase_mm, changed.wheelbase_mm ?? 220);
    assert.deepEqual(other.fc_mounting_patterns_mm, prior.fc_mounting_patterns_mm);
    assert.equal(other.motor_mount_hole_spacing_mm, 16);
  }
});

test('Blade kit totals distinguish the original digital and analog boards', () => {
  for (const [pid, grams] of [['STK-1048', 26], ['STK-1075', 36]]) {
    const [part] = staged(input(pid));
    assert.equal(values.weight(part), grams);
    assert.equal(part.schema_data.weight_g, grams);
    assert.equal(part.imu, 'MPU6000');
    assert.deepEqual(part.catalog_review.weight_g.prior, [22,21]);
    assert.equal(part.catalog_conflicts, undefined);
    assert.equal(part.catalog_identifiers.sku, parts[pid].identifiers.sku);
    assert.equal(part.catalog_identifiers.gtin, parts[pid].identifiers.gtin);
    assert.ok(part.catalog_references.includes(parts[pid].listing));
    assert.match(part.catalog_review.weight_g.note, /Kit|boards|combo/i);
    for (const drift of [{sku:'OTHER'}, {gtin:'111111111111'}, {name:part.name+' V2'},
      {description:'Later board'}, {imu:'BMI270'}, {compatibility:{imu:'BMI270'}},
      {continuous_current_per_motor_a:45}, {mounting_pattern_mm:20}]) {
      const [unknown] = staged(input(pid,drift));
      assert.equal(values.weight(unknown), null);
      assert.deepEqual(unknown.catalog_conflicts.weight_g, [22,21]);
      assert.equal(unknown.imu, drift.imu ?? 'ICM42688P');
    }
  }
});

test('the four-board combo keeps the same mass under both matching category listings', () => {
  const original = input('STK-1075',{image_file:'combo.jpg'});
  const {name, manufacturer, description, image_file} = original;
  const secondary = (pid,dir,grams) => ({
    pid, name, manufacturer, description, image_file, weight_g:grams, schema_data:{weight_g:grams},
    price_usd:47, approx_price:47, link:'https://www.getfpv.com/'+dir+'/'+original.link.split('/').pop()
  });
  const esc = secondary('ESC-1086','electronics/electronic-speed-controllers-esc/4-in-1-esc-s',11);
  const video = secondary('VTX-1093','fpv/video-transmitters',7);
  const [main, speed, transmitter] = staged(structuredClone(original),structuredClone(esc),structuredClone(video));
  for (const [item, old] of [[speed,11],[transmitter,7]]) {
    assert.equal(item.catalog_same_product.pid,main.pid);
    assert.equal(values.weight(item),36);
    assert.equal(item.schema_data.weight_g,36);
    assert.deepEqual(item.catalog_review.weight_g.prior,[old]);
    assert.equal(item.catalog_review.weight_g.source,main.catalog_review.weight_g.source);
    assert.deepEqual(item.catalog_references,main.catalog_references);
    assert.equal(item.price_usd,47);
  }
  for (const change of [{sku:'OTHER'}, {image_file:'unrelated'}, {name:name+' V2'}, {description:'other'}]) {
    const [,different] = staged(structuredClone(original),{...structuredClone(esc), ...change});
    assert.equal(values.weight(different),11);
    assert.equal(different.catalog_same_product,undefined);
  }
});

test('the archived DAKE 900RX identifies just the original detachable-antenna receiver', () => {
  const id='RX-MAFIA-DAKEFPV-rx900';
  const [board] = staged(input(id));
  assert.equal(values.weight(board),0.8);
  assert.equal(board.schema_data.weight_g,0.8);
  assert.deepEqual(board.catalog_review.weight_g.prior,[4,1]);
  assert.match(board.catalog_review.weight_g.note,/GR-90-010-026/);
  assert.match(board.catalog_review.weight_g.source,/prom[.]ua/);
  assert.equal(board.catalog_hardware.kind,'product');
  assert.equal(board.catalog_hardware.target,parts[id].hardware.target);
  assert.ok(board.catalog_hardware.official.endsWith('#L833'));
  assert.equal(board.frequency,'900 MHz');
  assert.equal(board.frequency_ghz,0.9);
  assert.equal(board.catalog_conflicts,undefined);
  for (const drift of [{lua_name:'DAKE Nano 2G4'}, {lua_name:'DAKE SuperD 900'},
    {manufacturer:'other'}, {category:'transmitters'}, {frequency:'2.4 GHz'},
    {freq_band_raw:'2400'}, {platform:'esp8285'}, {firmware:'alternate'}, {layout_file:'other.json'}]) {
    const [unknown] = staged(input(id,drift));
    assert.equal(values.weight(unknown),null);
    assert.deepEqual(unknown.catalog_conflicts.weight_g,[4,1]);
    assert.equal(unknown.catalog_hardware,undefined);
  }
});

test('accelerator and compute weights follow the installed board and cooling assembly', () => {
  const [ara, card, cooled, nxp, chip, rb, main, som, kit] = stagedFamilies();
  for (const family of [ara, rb]) {
    assert.equal(values.weight(family),null);
    assert.deepEqual(family.catalog_conflicts.weight_g,parts[family.pid].weight_g.prior);
    for (const drift of [{manufacturer:'other'}, {category:'other'}, {name:'other'}]) {
      const [changed] = staged(input(family.pid,drift));
      assert.equal(changed.variant_ids,undefined);
      assert.equal(values.weight(changed),null);
    }
  }
  assert.deepEqual([card,cooled,nxp,chip,main,som,kit].map(p=>values.weight(p)),
    [6.2,71,null,null,24.8,17.7,null]);
  assert.deepEqual([card,cooled,nxp,chip,main,som,kit].map(p=>p.manufacturer),
    ['Gateworks','Gateworks','NXP','Kinara','ModalAI','Thundercomm','ModalAI']);
  assert.match(card.link,/gateworks[.]com\/products/);
  assert.match(cooled.link,/trac[.]gateworks[.]com/);
  for (const part of [card,cooled,nxp,chip,main,som,kit]) {
    assert.equal(values.price(part).amount,null);
    assert.equal(part.live_price,undefined);
    assert.equal(part.ai_compute_tops,undefined);
    assert.equal(part.power_w,undefined);
    assert.ok(part.catalog_review.weight_g.references.includes(part.link));
  }
  function stagedFamilies() {
    const [a,...modules]=staged(input('AIACCEL-0011'));
    const [r,...boards]=staged(input('COMP-0015'));
    return [a,...modules,r,...boards];
  }
});

test('WisBlock selections count each PCB once and keep different T-Beam revisions independent', () => {
  const [wis,base,gnss,antenna,legacy]=staged(input('MESH-5002'));
  const [beam,q389,old868,old915]=staged(input('MESH-5000'));
  assert.deepEqual([wis,base,gnss,antenna,legacy].map(p=>values.weight(p)),[null,6+4,6+4+1,6+4+7,null]);
  assert.deepEqual([beam,q389,old868,old915].map(p=>values.weight(p)),[null,30,null,null]);
  assert.match(gnss.catalog_review.weight_g.note,/1 g.*7 g/);
  for (const child of [base,gnss,antenna,legacy,q389,old868,old915]) {
    assert.equal(values.price(child).amount,null);
    assert.equal(child.live_price,undefined);
    assert.equal(child.frequency_bands,undefined);
    assert.equal(child.interfaces,undefined);
    assert.ok(child.catalog_review.weight_g.references.includes(child.link));
  }
  for (const family of [wis,beam]) {
    for (const drift of [{chipset:'other'}, {gps_module:'changed'}, {form_factor:'sealed'}]) {
      const [unknown] = staged(input(family.pid,drift));
      assert.equal(unknown.variant_ids,undefined);
      assert.equal(values.weight(unknown),null);
      assert.deepEqual(unknown.catalog_conflicts.weight_g,parts[family.pid].weight_g.prior);
    }
  }
});

test('Pixhawk 6C aluminum M9N bundles count their three modules once for each 12S SKU', () => {
  for (const [id,sku,gtin,controller,power,receiver,prior] of [["GPS-1046", "19272", "764613348255", 59.3, 20, 32, [12, 3]], ["GPS-1054", "19274", "764613348279", 59.3, 47.5, 32, [12, 1]]]) {
    const [kit] = staged(input(id));
    const grams=controller + power + receiver;
    assert.equal(values.weight(kit),grams);
    assert.equal(kit.schema_data.weight_g,grams);
    assert.equal(kit.catalog_conflicts,undefined);
    assert.deepEqual(kit.catalog_review.weight_g.prior,prior);
    assert.equal(kit.catalog_identifiers.sku,sku);
    assert.equal(kit.catalog_identifiers.gtin,gtin);
    assert.match(kit.catalog_review.weight_g.note,/M9N.*12S/);
    assert.match(kit.catalog_review.weight_g.source,/getfpv[.]com/);
    if (kit.name.includes('PM07')) {
      const [base,old,revised]=staged(input(id));
      assert.deepEqual(base.variant_ids,[id+'-PM07-12S',id+'-PM07-14S']);
      assert.equal(values.weight(old),values.weight(base));
      assert.equal(values.weight(revised),135.1);
      assert.match(revised.link,/holybro[.]com/);
      assert.equal(values.price(revised).amount,null);
      assert.equal(revised.live_price,undefined);
      assert.equal(revised.catalog_identifiers,undefined);
    } else {
      assert.equal(kit.variant_ids,undefined);
    }
    for (const change of [{sku:'different'},{gtin:'000000000000'},{manufacturer:'other'},
      {gnss_chipset:'M8N'}, {name:kit.name.replace('Aluminum','Plastic')},
      {description:kit.description.replace('12S','14S')},{image_file:'other'}]) {
      const [unknown]=staged(input(id,change));
      assert.equal(values.weight(unknown),null);
      assert.deepEqual(unknown.catalog_conflicts.weight_g,prior);
      assert.equal(unknown.catalog_identifiers,undefined);
      assert.equal(unknown.variant_ids,undefined);
    }
  }
});

test('BETAFPV 915/868 MHz 46 mm pair counts one antenna and rejects other barcodes and leads', () => {
  const id = 'ANT-1152';
  const [antenna] = staged(input(id));
  assert.equal(values.weight(antenna),0.94);
  assert.equal(antenna.schema_data.weight_g,0.94);
  assert.equal(values.price(antenna).amount,19);
  assert.equal(antenna.catalog_conflicts,undefined);
  assert.deepEqual(antenna.catalog_review.weight_g.prior,[6,1]);
  assert.equal(antenna.catalog_identifiers.sku,'16838');
  assert.equal(antenna.catalog_identifiers.gtin,'0728314135729');
  assert.equal(antenna.catalog_identifiers.part_number,'01170001_2');
  assert.match(antenna.catalog_review.weight_g.note,/Per antenna.*46 mm.*0[.]95 g/);
  assert.match(antenna.catalog_review.weight_g.source,/betafpv[.]com/);
  for (const change of [{gtin:'0728314135743'}, {gtin:'0728314135712'}, {sku:'other'},
    {mpn:'01170001_4'}, {frequency_ghz:2.4}, {name:antenna.name.replace('46mm','80mm')},
    {image_file:'other'}, {description:'different revision'}]) {
    const [other] = staged(input(id,change));
    assert.equal(values.weight(other),null);
    assert.deepEqual(other.catalog_conflicts.weight_g,[6,1]);
    assert.equal(other.catalog_identifiers,undefined);
  }
});
