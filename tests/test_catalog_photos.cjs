const test = require('node:test');
const assert = require('node:assert/strict');
const parts = require('../forge-source/photos-parts.json');
const aircraft = require('../forge-source/photos-aircraft.json');

test('photo references have provenance, dimensions and one owner per component image',()=>{
  const owners=new Set();
  for (const index of [parts,aircraft]) {
    assert.equal(index.schema,1);
    for (const [key,row] of Object.entries(index.entries)) {
      assert.match(key,/^(part|patterns|model):.+/);
      assert.ok(row.name && typeof row.make==='string');
      assert.ok(['catalog','listing','reviewed'].includes(row.scope));
      assert.ok(row.photos.length>=1 && row.photos.length<=6);
      if(index===parts)assert.equal(row.listing,row.source);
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
          assert.ok(!owners.has(photo.sha256),key);
          owners.add(photo.sha256);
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
  assert.equal(parts.entries['part:MTR-1023-K1155'],undefined);
  assert.equal(parts.entries['part:ANT-EU-DB9FF9A122FC16FC'].photos.length,3);
});
