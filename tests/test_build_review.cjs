const test=require('node:test');
const assert=require('node:assert/strict');
const review=require('../forge-source/build-review.js');
const research=require('../forge-source/part-research.js');
const screen=require('../forge-source/catalog-screening.js');
const catalog=require('../tools/prepare_catalog.cjs');
const values=require('../forge-source/builder-values.js');
const now=Date.parse('2026-12-31T12:00:00Z');
const base={id:'one',items:[{pid:'P',qty:3}]};
const part={pid:'P',name:'Sample',weight_g:10,price_usd:1};
const stamp='2026-12-30T00:00:00Z';
const offer={offer_id:'1',part_id:'P',match_status:'reviewed',supplier_id:'S',price:{amount:1,currency:'EUR'},
  availability:{status:'in_stock',quantity:20,quantity_kind:'exact'},observed_at:stamp,expires_at:'2027-01-01'};
const data=(offers=[offer])=>({suppliers:{suppliers:[{id:'S',name:'Supplier'}]},offers:{offers,generated_at:stamp},changes:{changes:[]}});
const snap=({list=base,parts=[part],flags=[],status='current',suppliers=data()}={})=>
  review.snapshot(list,parts,{status,resolve:research.index(flags)},suppliers,{},now);
const alert={id:'s',forge_pid:'P',title:'Supply',sources:[{url:'https://example.org/report'}]};
test('material changes separate BOM edits, stock, price and evidence from timestamps',()=>{
  const a=snap({flags:[alert]});
  const b=snap({flags:[{...alert,observed_at:stamp},alert],suppliers:data([{...offer,observed_at:'2026-12-30T01:00:00Z'}])});
  assert.deepEqual(review.compare(a,b),[]);
  const c=snap({list:{...base,items:[{pid:'P',qty:4},{pid:'other',qty:1}]},
    parts:[{...part,price_usd:2}],flags:[{...alert,detail:'new material evidence'}],
    suppliers:data([{...offer,availability:{status:'backorder'}}])});
  assert.deepEqual(review.compare(a,c).map(x=>x.kind).sort(),['BOM','BOM','Catalog','Patterns','Supplier']);
  assert.equal(review.compare(c,snap({list:{...base,items:[]}})).length,2);
  assert.match(review.report(a,c),/new material evidence|Supply/);
  assert.match(review.report(a,c),/https:\/\/example.org\/report/);
  assert.equal(review.queue(c)[0].pid,'P');
});
test('outages and missing catalog entries never imply zero stock or withdrawn research',()=>{
  const a=snap({flags:[alert]});
  for(const status of ['stale','unavailable']){
    const b=snap({status,suppliers:null});
    assert.deepEqual(review.compare(a,b),[]);
    assert.match(review.report(a,b),/unavailable/);
  }
  assert.deepEqual(review.compare(a,snap({parts:[]})).map(c=>c.field),['Identity']);
  const b=snap({suppliers:data([{...offer,expires_at:stamp},{...offer,offer_id:'2',match_status:'ambiguous'}])});
  assert.match(review.compare(a,b).find(c=>c.kind==='Supplier').value,/Stale observation/);
  assert.equal(b.items[0].records.filter(r=>r.kind==='Supplier').length,1);
});
test('review storage isolates builds, survives unsuccessful writes, and detects concurrent edits',()=>{
  const map=new Map(), storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  const tab=review.open(storage,'one'),other=review.open(storage,'one');
  assert.equal(map.size,0);
  tab.save(snap());
  assert.throws(()=>other.save(snap()),/another tab/);
  assert.equal(review.open(storage,'two').baseline,undefined);
  const before=review.open(storage,'one').baseline;
  assert.throws(()=>review.open({...storage,setItem(){throw Error('quota');}},'one').save(snap()),/quota/);
  review.open(storage,'one').save(snap({flags:[alert]}));
  review.open(storage,'one').undo();
  assert.deepEqual(review.open(storage,'one').baseline,before);
});
test('documentation and both CSV exports escape formulas and preserve conflicts',()=>{
  for(const attack of ['=HYPERLINK("x")','  +cmd','-42','@formula','\t=1','\r=x','＝1']) {
    const p={...part,name:attack,approx_price:2,schema_data:{weight_g:12}};
    const current=snap({parts:[p]});
    for(const csv of [review.request(current),review.report(null,current),values.csv(values.rows(base.items,[p]))]){
      assert.ok(csv.includes(values.csvCell(attack)));assert.ok(values.csvCell(attack).startsWith('"\''));
      assert.match(csv,/Price conflict/);assert.match(csv,/Weight conflict/);
    }
  }
});
test('invalid, conflicting and differently scoped assessments remain unknown after staging',()=>{
  const proof={source_url:'https://example.org/assessment',scope:'module',configuration:'A',reviewed_at:'2025-04-05'};
  for(const extra of [{source_url:'https://'}, {scope:''}, {configuration:''}, {reviewed_at:'2025-02-30'},
    {reviewed_at:'2099-01-01'}, {pid:'other'}, {revision:'B'}, {variant:'different'}]){
    const row={...part,ndaa_compliant:true,ndaa_evidence:{...proof,...extra}};
    catalog.screen(row); assert.equal(row.ndaa_compliant,null);
    assert.ok(screen.assess(row).missing.length);
  }
  const row={...part,ndaa_compliant:true,compliance:{ndaa_compliant:false},ndaa_evidence:proof};
  catalog.screen(row);assert.equal(screen.assess(row).conflict,true);
  assert.match(review.request(snap({parts:[row]})),/conflicting determinations/);
});
test('flag loader distinguishes missing, malformed, undated and stale feeds',async()=>{
  const load=x=>research.load(async()=>({ok:true,json:async()=>x}));
  assert.equal((await load({data:[alert]})).status,'unversioned');
  assert.equal((await load({flags:[alert],generated_at:'2000-01-01'})).status,'stale');
  assert.equal((await load({flags:[alert],generated_at:'2099-01-01'})).status,'unavailable');
  assert.equal((await load({flags:[{id:''}]})).status,'unavailable');
  assert.equal((await research.load(async()=>{throw Error('offline');})).status,'unavailable');
});
