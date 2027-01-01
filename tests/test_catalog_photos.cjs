const test = require('node:test');
const assert = require('node:assert/strict');
const parts = require('../forge-source/photos-parts.json');
const aircraft = require('../forge-source/photos-aircraft.json');

test('photo references have provenance, dimensions and one owner per component image',()=>{
  const owners=new Map();
  for (const index of [parts,aircraft]) {
    assert.equal(index.schema,1);
    for (const [key,row] of Object.entries(index.entries)) {
      assert.match(key,/^(part|patterns|model):.+/);
      assert.ok(row.name && typeof row.make==='string');
      assert.ok(['catalog','listing','reviewed'].includes(row.scope));
      assert.ok(row.photos.length>=1 && row.photos.length<=6);
      if (index===parts) {
        if (row.method==='dedicated') {
          assert.ok(row.catalog_variant.parent && row.catalog_variant.label);
          assert.notEqual(key,'part:'+row.catalog_variant.parent);
          assert.match(row.caption,/illustrative/);
        }
        if (['family','family_example'].includes(row.method)) {
          assert.ok(row.make && Array.isArray(row.variant_ids) && row.variant_ids.length);
          assert.equal(row.catalog_variant,undefined);
          assert.match(row.caption,/Product family/);
          if (row.listing) assert.equal(new URL(row.listing).protocol,'https:');
          if (row.method==='family') assert.match(row.caption,/unconfirmed/);
        } else if (row.method==='option_listing') {
          assert.match(new URL(row.listing).search,/^\?variant=\d+$/);
          assert.notEqual(new URL(row.source).hostname,new URL(row.listing).hostname);
          assert.match(row.caption,/illustrative/);
        } else if (row.method==='reference') {
          assert.ok(row.make && !row.catalog_variant && !row.variant_ids);
          if (row.listing) assert.equal(new URL(row.listing).protocol,'https:');
          assert.match(row.caption,/Hardware reference.*unconfirmed/);
        } else if (row.method==='directory') {
          assert.equal(row.listing,'');
          assert.ok(row.make);
          const source=new URL(row.source);
          assert.equal(source.host,'vtx.in.ua');
          assert.match(source.pathname,/^\/(ua|r|v)cat\/$/);
          assert.ok(source.searchParams.get('s'));
          assert.match(row.caption,/VTX\.in\.ua.*illustrative/);
          assert.ok(row.photos.every(p=>p.url.startsWith(source.origin+source.pathname+'pic/')));
        } else if (row.method==='independent') {
          assert.equal(row.listing,'');
          assert.ok(row.make);
          assert.match(row.label,/separate supplier/);
        } else assert.equal(new URL(row.listing).protocol,'https:');
        if (!row.method) assert.equal(row.listing,row.source);
        if (row.method==='variant'||row.method==='shared_variant') {
          assert.equal(row.listing,row.source);
          assert.match(new URL(row.source).searchParams.get('variant'),/^\d+$/);
        }
        if (row.method==='options'||row.method==='shared_variant') assert.match(row.caption,/unconfirmed/);
      }
      if (row.credit) {
        assert.equal(new URL(row.source).hostname,'commons.wikimedia.org');
        assert.ok(row.credit.author && row.credit.license);
        if(row.credit.url) assert.equal(new URL(row.credit.url).protocol,'https:');
      }
      for(const url of [row.source,...row.photos.map(p=>p.url)]){
        const u=new URL(url);
        assert.equal(u.protocol,'https:');
        assert.ok(!u.username&&!u.password&&!u.port&&!u.hash);
        assert.doesNotMatch(url,/token=|signature=|[<>"\\]/i);
      }
      for(const photo of row.photos){
        assert.ok(photo.w>=120&&photo.h>=120);
        assert.match(photo.checked,/^\d{4}-\d{2}-\d{2}$/);
        assert.match(photo.sha256,/^[a-f0-9]{64}$/);
        if(index===parts){
          let owner=key;
          if (row.method==='family_example') {
            const ref=parts.entries['part:'+row.ref];
            assert.equal(ref.method,'dedicated');
            assert.equal('part:'+ref.catalog_variant.parent,key);
            assert.ok(row.variant_ids.includes(row.ref));
            assert.equal(row.make,ref.make);
            assert.equal(row.source,ref.source);
            assert.ok(row.caption.includes(ref.catalog_variant.label));
            assert.ok(ref.photos.some(p=>p.url===photo.url && p.sha256===photo.sha256));
            continue;
          }
          if (row.method==='cross_listing') {
            const ref=parts.entries['part:'+row.ref];
            assert.ok(ref && !ref.catalog_variant && ref.method!=='cross_listing');
            assert.equal(row.source,ref.source);
            const normalize = value => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
            assert.equal(normalize(row.name),normalize(ref.name));
            assert.ok(row.make===ref.make || row.make==='Various');
            assert.match(row.caption,/Shared product photo/);
            const a=new URL(row.listing), b=new URL(ref.listing);
            assert.equal(a.hostname,'www.getfpv.com');
            assert.equal(a.hostname,b.hostname);
            assert.equal(a.search+b.search,'');
            assert.equal(a.pathname.split('/').pop(),b.pathname.split('/').pop());
            assert.ok(ref.photos.some(p=>p.url===photo.url && p.sha256===photo.sha256));
            continue;
          }
          if (row.method==='supplier_example') {
            const u=new URL(row.listing);
            assert.equal(row.listing,row.source);
            assert.equal(u.host,'www.getfpv.com');
            assert.equal(u.search,'');
            assert.equal(row.photos.length,1);
            assert.ok(photo.url.startsWith('https://cdn-v2.getfpv.com/media/catalog/product/'));
            assert.match(row.caption,/Shared supplier image.*unconfirmed/);
            let name=row.name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
            assert.equal(u.pathname.split('/').pop().replace(/-/g,''),name.replace(/[^a-z0-9]/g,'')+'.html');
            if (key.startsWith('part:MTR-') && name.match(/\d+kv\b/g)?.length===1)
              name=name.replace(/\d+kv\b/,'{kv}');
            if (row.make==='Gemfan')
              name=name.replace(/^(gemfan [56]x3) (?:nylon glass fiber propeller|propeller - 2 blade) (\(set of 4 - (?:green|orange)\))$/,'$1 $2');
            owner=JSON.stringify([row.method,row.make,name]);
          }
          if (row.method==='shared_variant') {
            const u=new URL(row.listing);
            assert.deepEqual([...u.searchParams.keys()],['variant']);
            assert.match(u.pathname,/^\/products\/[\w-]+$/);
            assert.match(row.caption,/shared across options/);
            owner=JSON.stringify(['merchant',u.host,u.pathname,row.make]);
          }
          if (row.method==='alias' || (row.method==='family' && row.listing.startsWith('https://www.getfpv.com/'))) {
            const u=new URL(row.listing);
            assert.equal(u.hostname,'www.getfpv.com');
            assert.equal(u.search,'');
            const slug=u.pathname.split('/').pop();
            assert.match(slug,/^.{8,}\.html$/);
            owner=JSON.stringify([row.name,row.make,slug,row.variant_ids]);
          }
          if (owners.has(photo.sha256)) assert.equal(owners.get(photo.sha256),owner,key);
          owners.set(photo.sha256,owner);
        }
      }
    }
  }
});
test('reviewed alias IDs point to specific images and identify illustrative material',()=>{
  assert.deepEqual(aircraft.entries['patterns:skydio-x10d'].photos,aircraft.entries['model:MDL-2003'].photos);
  assert.notDeepEqual(aircraft.entries['model:MDL-2163'].photos,aircraft.entries['model:MDL-2003'].photos);
  assert.match(aircraft.entries['patterns:neros-archer'].caption,/illustration.*Archer 5/);
  assert.match(aircraft.entries['patterns:modalai-seeker'].caption,/unconfirmed/);
  assert.equal(parts.entries['part:MTR-1006-K1750'],undefined);
  assert.equal(parts.entries['part:MTR-1023-K1500'].catalog_variant.label,'1500KV');
  assert.equal(new Set(['1155','1350','1500'].map(k=>parts.entries['part:MTR-1023-K'+k].photos[0].sha256)).size,3);
  assert.equal(parts.entries['part:MTR-1023-K1155'].catalog_variant.label,'1155KV');
  assert.notEqual(parts.entries['part:MTR-1023-K1155'].photos[0].sha256,parts.entries['part:MTR-1023-K1350'].photos[0].sha256);
  assert.equal(parts.entries['part:ANT-EU-DB9FF9A122FC16FC'].photos.length,3);
});

test('supplier variant IDs, alternate listings, and source credits survive publication',()=>{
  const short=parts.entries['part:ANT-AI-E02E66446802628F'];
  const long=parts.entries['part:ANT-AI-3B7FB2BF454C88AF'];
  assert.equal(short.method,'variant');
  assert.equal(long.method,'variant');
  assert.notEqual(short.photos[0].sha256,long.photos[0].sha256);
  assert.notEqual(short.listing,long.listing);
  assert.equal(parts.entries['part:BAT-1027'].method,'alternate');
  assert.equal(aircraft.entries['model:DM-0011'].credit.license,'CC BY-SA 4.0');
});
