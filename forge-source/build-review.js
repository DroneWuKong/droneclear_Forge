// Keep snapshots separate from the v1 build collection and portable share links.
(function(root, factory) {
  if (typeof module==='object' && module.exports)
    module.exports=factory(require('./builder-values.js'), require('./suppliers.js'));
  else root.BuildReview=factory(root.ForgeBuilderValues, root.ForgeSuppliers);
})(globalThis, function(values, suppliers) {
  'use strict';
  const key=id=>'forge.review.v1.'+id;
  const unknown='Unavailable';
  const csv=rows=>rows.map(row=>row.map(values.csvCell).join(',')).join('\r\n');
  const byKey=(a,b)=>a.key.localeCompare(b.key,'en');

  function supplierRecords(data, now) {
    const names=new Map(data.suppliers.suppliers.map(s=>[s.id,s.name]));
    const records=new Map();
    const history=new Map();
    for(const change of data.changes.changes) {
      const old=history.get(change.offer_id);
      if(!old || Date.parse(change.observed_at)>Date.parse(old.observed_at)) history.set(change.offer_id,change);
    }
    for(const o of data.offers.offers) {
      if(!o.part_id || !o.offer_id || !o.supplier_id ||
         !['reviewed','catalog_exact','catalog_new'].includes(o.match_status)) continue;
      const fresh=!o.stale && suppliers.fresh(o,now);
      const change=history.get(o.offer_id);
      const recent=change && change.part_id===o.part_id && change.supplier_id===o.supplier_id &&
        Date.parse(change.observed_at)<=Date.parse(o.observed_at) && Array.isArray(change.fields);
      const r={kind:'Supplier',key:JSON.stringify(['offer',o.supplier_id,o.offer_id]),
        supplier:names.get(o.supplier_id)||o.supplier_id,source:suppliers.listingUrl(o),at:o.observed_at,
        history:recent?change.fields.join(', ')+' changed on '+change.observed_at:'',
        action:'Confirm the exact option, pack size, stock and delivered price with the supplier.'};
      const price=values.finiteAmount(o.price?.amount)==null ? null : suppliers.convert(o.price,'original',null,now);
      const money=n=>n.toLocaleString('en-US',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:6});
      const amount=price && Number.isFinite(price.amount) && price.amount>=0 ?
        [price.currency,money(price.amount),price.amount_max!=null?'to '+money(price.amount_max):'',
          o.price.pack_quantity?'pack of '+o.price.pack_quantity:''].filter(x=>x!=='').join(' '):unknown;
      const stock=fresh && o.availability ? suppliers.stock(o,now):unknown;
      r.value=fresh ? amount+' · '+stock : 'Stale observation · current price and stock unavailable';
      r.incomplete=!fresh || amount===unknown || !o.availability?.status || o.availability.status==='unknown';
      if(!records.has(o.part_id)) records.set(o.part_id,new Map());
      const map=records.get(o.part_id);
      if(!map.has(r.key) || Date.parse(r.at)>Date.parse(map.get(r.key).at)) map.set(r.key,r);
    }
    return records;
  }

  function snapshot(build,parts,feed,data,meta={},now=Date.now()) {
    const byId=new Map(parts.map(p=>[p.pid,p]));
    const offers=data ? supplierRecords(data,now):new Map();
    const stamp=Date.parse(data?.offers.generated_at);
    const coverage={Patterns:feed.status,Supplier:!data?'unavailable':
      !Number.isFinite(stamp)||stamp>now+86400000?'unversioned':now-stamp>72*3600000?'stale':'loaded'};
    const items=values.rows(build.items,parts).map(row=>{
      const p=byId.get(row.pid);
      const assessment=row.assessment;
      const records=[];
      const needed=[...assessment.missing];
      if(!p) needed.unshift('current catalog identity');
      if(assessment.result===false) needed.push('confirm the recorded negative finding and provide any superseding assessment');
      if(row.price==null) needed.push(row.priceNote+' — dated unit quote');
      if(row.weight==null && !row.includedIn) needed.push(row.weightNote+' — confirmed unit mass');
      const catalog=(key,value,field,action)=>{
        const proof=p?.catalog_review?.[field];
        records.push({key,kind:'Catalog',value,action,source:proof?.source||p?.link||'',
          at:proof?.reviewed_on||p?.last_verified_at||''});
      };
      catalog('Price',row.price==null?row.priceNote:'USD '+row.price,'price_usd','Verify the unit quote and pack size.');
      catalog('Weight',row.weight==null?row.weightNote:row.weight+' g','weight_g','Check the unit and assembly scope.');
      records.push({key:'Evidence',kind:'Screening',value:assessment.summary,at:assessment.date,
        source:assessment.source,action:'Check the dated assessment for this exact configuration.'});
      const research=p?feed.resolve(p,p._cat||p.category).all:[];
      for(const f of research) {
        const sources=[...new Set((Array.isArray(f.sources)?f.sources:[]).map(s=>suppliers.safeUrl(s?.url)).filter(Boolean))].sort();
        records.push({key:'flag:'+f.id,kind:'Patterns',scope:f.scope,source:f.record,sources,
          at:f.observed_at||f.source_published_at||'', fingerprint:[f.evidence_fingerprint,f.claim_sha256,f.detail].filter(Boolean),
          value:[f.scope==='Part'?'Part alert':f.scope+' context',f.severity,f.title||f.id,f.reason,f.lifecycle_state].filter(Boolean).join(' · '),
          action:f.scope==='Part'?'Review the linked claim and evidence before ordering.':'Check applicability before acting on this context.'});
      }
      const listings=p?[...(offers.get(row.pid)?.values()||[])]:[];
      records.push(...listings);
      const priority=!p || assessment.conflict || assessment.result===false || p?.catalog_conflicts ||
        research.some(f=>f.scope==='Part') ? 1 : 2;
      return {pid:row.pid,name:row.name,qty:row.qty,found:!!p,needed,priority,records:records.sort(byKey),
        configuration:p?.catalog_variant?.label||p?.hardware_revision||assessment.configuration||'Unspecified'};
    });
    return {version:1,id:build.id,at:new Date(now).toISOString(),coverage,flagDate:feed.date,
      supplierDate:data?.offers.generated_at,revision:meta.parts_input_revision,items};
  }
  function compare(previous,current) {
    if(!previous) return [];
    if(previous.id!==current.id) throw Error('Review belongs to a different build.');
    const before=new Map(previous.items.map(p=>[p.pid,p]));
    const after=new Map(current.items.map(p=>[p.pid,p]));
    const changes=[];
    for(const pid of new Set([...before.keys(),...after.keys()])) {
      const a=before.get(pid),b=after.get(pid);
      const add=(kind,field,old,value,action,record={},prior={})=>changes.push({
        pid,name:(b||a).name,qty:(b||a).qty,kind,field,old,value,action,
        supplier:record.supplier||prior.supplier,source:record.source||prior.source,
        at:record.at||prior.at,oldSource:prior.source,oldAt:prior.at,history:record.history});
      if(a?.qty!==b?.qty) add('BOM','Quantity',a?.qty??'Absent',b?.qty??'Removed','Confirm the edited parts list.');
      if(!a||!b) continue;
      if(!a.found || !b.found) {
        if(a.found!==b.found) add('Catalog','Identity',a.found?a.name:unknown,b.found?b.name:unknown,'Verify the PID before ordering.');
        continue;
      }
      if(a.name!==b.name||a.configuration!==b.configuration)
        add('Catalog','Configuration',a.name+' · '+a.configuration,b.name+' · '+b.configuration,'Verify the exact revision.');
      const left=new Map(a.records.map(r=>[r.key,r])),right=new Map(b.records.map(r=>[r.key,r]));
      for(const k of new Set([...left.keys(),...right.keys()])) {
        const x=left.get(k),y=right.get(k),r=y||x;
        if([previous,current].some(s=>['unavailable','stale'].includes(s.coverage[r.kind]))) continue;
        // Refresh timestamps alone are not material changes.
        const material=v=>v && [v.value,v.source,v.sources,v.fingerprint,v.supplier];
        if(JSON.stringify(material(x))===JSON.stringify(material(y))) continue;
        const label=r.kind==='Patterns'?'Research':r.kind==='Supplier'?'Price & stock':k;
        const changedEvidence=x && y && x.value===y.value && x.supplier===y.supplier;
        const message=changedEvidence?'Source or evidence updated · '+y.value:y?.value;
        add(r.kind,label,x?.value??'No prior match',message??'No longer listed · status unverified',r.action,y,x);
      }
    }
    return changes;
  }
  function queue(current) {
    return current.items.filter(i=>i.needed.length).sort((a,b)=>a.priority-b.priority||b.qty-a.qty||a.pid.localeCompare(b.pid));
  }
  function request(current) {
    return csv([['Priority','PID','Part','Quantity','Configuration','Supplier','Please provide documentation for'],
      ...queue(current).map(i=>[i.priority,i.pid,i.name,i.qty,i.configuration,
        [...new Set(i.records.map(r=>r.supplier).filter(Boolean))].join(', '),i.needed.join(' | ')])]);
  }
  function report(previous,current) {
    const prefix=[previous?.at,current.at,current.coverage.Patterns,current.coverage.Supplier];
    const rows=[['Reviewed','Compared','Patterns coverage','Supplier coverage','PID','Part','Quantity','Type','Field','Before','Now','Supplier','Source','Observed','Next action','Prior source','Prior observation','Supplier history','Evidence links']];
    for(const c of compare(previous,current)) rows.push([...prefix,c.pid,c.name,c.qty,c.kind,c.field,c.old,c.value,c.supplier,c.source,c.at,c.action,c.oldSource,c.oldAt,c.history,'']);
    for(const i of current.items) for(const r of i.records)
      rows.push([...prefix,i.pid,i.name,i.qty,'Snapshot',r.kind==='Catalog'?r.key:r.kind,'',r.value,r.supplier,r.source,r.at,r.action,'','',r.history,r.sources?.join(' ')]);
    if(rows.length===1) rows.push([...prefix,'','','','Snapshot','Empty build','','','','','','','','','','','']);
    return csv(rows);
  }
  function open(storage,id) {
    const token=storage.getItem(key(id));
    const saved=token===null?{}:JSON.parse(token);
    if(token!==null && (saved?.current?.id!==id || saved.current.version!==1 || !Array.isArray(saved.current.items)))
      throw Error('Unrecognized review. Stored data was left untouched.');
    function write(current,previous) {
      if(storage.getItem(key(id))!==token) throw Error('Review changed in another tab. Reopen before saving.');
      if(current?.id!==id) throw Error('Review does not match the selected build.');
      storage.setItem(key(id),JSON.stringify({current,previous}));
    }
    return {baseline:saved.current,canUndo:!!saved.previous,
      save(next){write(next,saved.current);}, undo(){write(saved.previous,null);}};
  }
  return {snapshot,compare,queue,request,report,open,key};
});
