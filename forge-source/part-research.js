// Research identity only. Builder compatibility scores are intentionally independent.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./data-freshness.js'));
  else root.PartResearch = factory(root.DataFreshness);
})(globalThis, function (freshness) {
  'use strict';
  // Checked against the 2026-12-31 catalog and Patterns component slugs.
  // Pin both PID and identity. Unspecified memory, lens or revision stays family context.
  const crosswalk = new Map([
    ['COMP-0007',['NVIDIA','NVIDIA Jetson Orin NX 16GB',['nvidia-jetson-orin-nx-16gb'],['nvidia-jetson-orin-nx','jetson-orin-nx','nvidia-jetson-orin']]],
    ['COMP-0008',['NVIDIA','NVIDIA Jetson Orin Nano 8GB',[],['nvidia-jetson-orin']]],
    ['CMP-MFR-NVIDIA-Jetson-Orin-Nano',['NVIDIA','NVIDIA Jetson Orin Nano',[],['nvidia-jetson-orin']]],
    ['COMP-0006',['NVIDIA','NVIDIA Jetson AGX Orin 64GB',[],['nvidia-jetson-agx-orin','jetson-agx-orin']]],
    ['CMP-MFR-NVIDIA-Jetson-Orin-NX',['NVIDIA','NVIDIA Jetson Orin NX',[],['nvidia-jetson-orin-nx','jetson-orin-nx','nvidia-jetson-orin']]],
    ['CMP-MFR-NVIDIA-Jetson-AGX-Orin',['NVIDIA','NVIDIA Jetson AGX Orin',[],['nvidia-jetson-agx-orin','jetson-agx-orin']]],
    ['TCAM-0001',['Teledyne FLIR','Teledyne FLIR Boson 640',[],['flir-boson-640']]],
    ['MESH-1000',['Persistent Systems','Persistent Systems MPU5 — Wave Relay Smart Radio',[],['mpu5-wave-relay']]],
    ['MESH-2001',['Doodle Labs','Doodle Labs Helix Smart Radio — Defense Mesh (L/S/C Band)',[],['doodle-labs-helix','helix-smart-radio']]],
    ['MSH-MFR-Doodle-Labs-Helix-Smart-Radio',['Doodle Labs','Doodle Labs Helix Smart Radio',[],['doodle-labs-helix','helix-smart-radio']]],
    ['MESH-3000',['Silvus Technologies','Silvus Technologies StreamCaster SC4200 — MANET Radio',[],['streamcaster-sc4200']]],
  ]);
  const norm = x => typeof x === 'string' ? x.normalize('NFC').trim().toLowerCase() : '';
  const specific = x => /[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(x)
    && !/^(?:n\/?a|none|null|unknown|other|generic|various|all|motor|antenna|module|camera|battery|sensor|radio|board|unspecified|mixed|multiple)$/i.test(x);
  const types = ['diversion_risk','grayzone','supply_constraint','supply_chain_risk','compliance'];
  const priority = (list,x) => list.includes(x) ? list.indexOf(x) : list.length;
  const levels = ['critical','high','warning','info'];
  const modelKey=p=>JSON.stringify([norm(p.manufacturer),norm(p.model),p.hardware_revision??p.revision]);
  function match(p, category, f, ambiguous) {
    const id = f.component_id;
    const revision = p.hardware_revision ?? p.revision;
    const target = f.hardware_revision ?? f.revision;
    if (target != null && target !== revision) return;
    if (f.forge_pid || f.component_namespace === 'forge') {
      if (f.scope && f.scope !== 'part') return;
      if ((f.forge_pid || id) === p.pid && p.pid && (!f.forge_pid || f.component_namespace !== 'forge' || id===p.pid))
        return ['Part','Exact Forge PID'];
      return;
    }
    if (f.component_namespace && f.component_namespace !== 'patterns') return;
    const maker = norm(p.manufacturer);
    if (specific(maker) && maker === norm(f.manufacturer)) {
      if (f.scope === 'manufacturer') return ['Manufacturer','Same manufacturer only'];
      if (specific(norm(p.model)) && !ambiguous.has(modelKey(p)) && norm(p.model) === norm(f.model) && revision === target &&
          !p.catalog_variant && !p.variant_ids?.length && (!f.scope || f.scope==='part'))
        return ['Part','Exact manufacturer, model and revision scope'];
    }
    if (!id) return;
    const parent = p.catalog_variant?.parent;
    const entry = crosswalk.get(parent || p.pid);
    if ((!f.scope || f.scope==='part' || f.scope==='family') && entry && p.manufacturer === entry[0] &&
        (parent ? p.name?.startsWith(entry[1]+' — ') : p.name === entry[1])) {
      if (f.scope!=='family' && entry[2].includes(id) && !parent && revision == null) return ['Part','Reviewed Patterns mapping · '+id];
      if (entry[3].includes(id)) return ['Family','Model family only · '+id];
    }
    if (id === category && (!f.scope || f.scope==='category') && f.severity !== 'info' && types.includes(f.flag_type))
      return ['Category','Same category only · '+id];
  }
  function index(flags, parts=[]) {
    const known=new Map(), ambiguous=new Set();
    for(const part of parts) {
      if (!part.model) continue;
      const key=modelKey(part);
      if(known.has(key) && known.get(key)!==part.pid) ambiguous.add(key);
      known.set(key,part.pid);
    }
    const candidates=flags.filter(f=>f.component_id || f.forge_pid || f.manufacturer);
    return (part,category=part.category) => {
      const unique = new Map();
      for (const f of candidates) {
        if (!f.id || unique.has(f.id)) continue;
        const hit=match(part,category,f,ambiguous);
        if (!hit) continue;
        unique.set(f.id,{...f,scope:hit[0],reason:hit[1],
          record:'https://uas-patterns.com/patterns/#flag='+encodeURIComponent(f.id)});
      }
      const all=[...unique.values()].sort((a,b)=>
        priority(levels,a.severity)-priority(levels,b.severity) ||
        priority(types,a.flag_type)-priority(types,b.flag_type) ||
        Number(b.scope==='Part')-Number(a.scope==='Part') || a.id.localeCompare(b.id,'en'));
      let categories=0;
      return {all,shown:all.filter(f=>f.scope!=='Category'||++categories<=2).slice(0,4)};
    };
  }
  async function load(fetcher=fetch, parts=[]) {
    try {
      const response=await fetcher('/api/data?type=flags',{cache:'no-store',signal:AbortSignal.timeout(10000)});
      if (!response.ok) throw Error();
      const raw=await response.json(), data=raw?.data??raw;
      const flags=Array.isArray(data)?data:data?.flags;
      if (!Array.isArray(flags)||flags.some(f=>!f || typeof f.id!=='string' || !f.id.trim() ||
        ['component_id','title','detail','last_verified_at','forge_pid'].some(k=>f[k]!=null&&typeof f[k]!=='string'))) throw Error();
      const stamp=data.meta?.generated_at||data.generated_at||raw.meta?.generated_at||raw.generated_at||raw.freshness?.generated_at;
      const info=freshness.inspect({generated_at:stamp});
      if (info.status==='invalid-future') throw Error();
      return {date:info.generated_at,status:({fresh:'current',stale:'stale'})[info.status]||'unversioned',
        count:flags.length,resolve:index(flags,parts)};
    } catch { return {status:'unavailable',count:0,resolve:index([])}; }
  }
  return {index,load};
});
