(function () {
  'use strict';
  const {escape:esc}=ForgeSuppliers;
  const review=BuildReview;
  const when=stamp=>stamp && Number.isFinite(Date.parse(stamp)) ?
    new Date(stamp).toISOString().slice(0,19).replace('T',' ')+' UTC':'Date unavailable';
  function link(url,label) {
    try {
      const u=new URL(url);
      if(['https:','http:'].includes(u.protocol) && !u.username && !u.password)
        return '<a target="_blank" rel="noopener noreferrer" href="'+esc(u.href)+'">'+esc(label)+' ↗</a>';
    } catch {}
    return '';
  }
  function download(name,text) {
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
    a.download=name+'.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  function entry(r) {
    return '<li><strong>'+esc(r.supplier||r.kind)+'</strong> · '+esc(r.value)+
      '<small>'+when(r.at)+' '+link(r.source,r.kind==='Patterns'?'Patterns record':'Source')+
      (r.sources||[]).map((s,i)=>' '+link(s,'Evidence '+(i+1))).join('')+' '+esc(r.history)+'</small></li>';
  }
  function change(c) {
    return '<article><small>'+esc(c.kind==='BOM'?'BOM edit':'External · '+c.kind)+' · '+esc(c.supplier||c.field)+'</small>'+
      '<h3>'+esc(c.name)+' × '+esc(c.qty)+'</h3><small>'+esc(c.pid)+'</small>'+
      '<div class="br-diff"><div><small>Before</small>'+esc(c.old)+(c.oldAt?'<small>'+when(c.oldAt)+'</small>':'')+' '+link(c.oldSource,'Prior source')+'</div>'+
      '<div><small>Now</small>'+esc(c.value)+'</div></div><p>'+esc(c.action)+'</p>'+
      '<small>'+(c.kind==='BOM'?'Local edit':when(c.at))+' '+link(c.source,c.kind==='Patterns'?'Patterns record':'Source')+' '+esc(c.history)+'</small></article>';
  }
  window.openBuildReview=async function(build,parts,meta,isSaved) {
    const dialog=document.getElementById('build-review');
    const body=dialog.querySelector('.br-body');
    const run=crypto.randomUUID();
    dialog.dataset.run=run;
    dialog.querySelector('.br-name').textContent=build.name;
    dialog.showModal();
    body.textContent='Loading public research and supplier history…';
    try {
      if(!isSaved() || !build.items.length && !localStorage.getItem(review.key(build.id))) {
        body.textContent='Add a part and save this build in this browser to start a review.';
        return;
      }
      const [feed,data]=await Promise.all([PartResearch.load(fetch,parts),ForgeSuppliers.load({refresh:true}).catch(()=>null)]);
      if(dialog.dataset.run!==run || !dialog.open) return;
      const current=review.snapshot(build,parts,feed,data,meta);
      const queue=review.queue(current);
      const blocked=['stale','unavailable'].includes(feed.status)||current.coverage.Supplier!=='loaded'||current.items.some(i=>!i.found);
      const partial=blocked || feed.status!=='current' ||
        current.items.some(i=>!i.records.some(r=>r.kind==='Supplier')||i.records.some(r=>r.incomplete));
      function render(message='') {
        const store=review.open(localStorage,build.id), baseline=store.baseline;
        const changes=review.compare(baseline,current);
        const heading=!baseline?'Choose a starting point':changes.length?changes.length+' change'+(changes.length===1?'':'s'):
          partial?'Comparison incomplete':'No changes in comparable records';
        const comparison=baseline?'Reviewed '+when(baseline.at)+' · ': 'No baseline saved · ';
        body.innerHTML='<h3 class="br-count">'+heading+'</h3><p>'+comparison+'Checked '+when(current.at)+'</p>'+
          '<p>Patterns '+esc(feed.status)+' · '+when(feed.date)+'<br>Supplier data '+esc(current.coverage.Supplier)+' · '+when(current.supplierDate)+'</p>'+
          (partial?'<p class="br-note">Coverage is incomplete. Missing or stale observations cannot confirm price, stock or absence of risk. '+(blocked?'Reopen with current records to save a review.':'')+'</p>':'')+
          '<div class="br-actions"><button class="btn" id="br-save" '+(blocked?'disabled':'')+'>'+(baseline?'Acknowledge review':'Set review baseline')+'</button>'+
          (store.canUndo?'<button class="btn btn-outline" id="br-undo">Undo acknowledgement</button>':'')+
          '<button class="btn btn-outline" id="br-export">Export review CSV</button></div>'+
          '<p role="status">'+esc(message)+'</p>'+changes.map(change).join('')+
          '<h3>Documentation queue · '+queue.length+'</h3><p>Conflicts, negative findings and direct alerts come first, then higher quantities.</p>'+
          (queue.length?'<button class="btn btn-outline" id="br-request">Download supplier request</button><p>Local CSV only. Nothing is sent.</p>':'')+
          queue.map(i=>'<article><small>Priority '+i.priority+' · '+esc(i.pid)+' · '+esc(i.configuration)+'</small><h3>'+esc(i.name)+' × '+i.qty+'</h3><p>'+esc(i.needed.join(' · '))+'</p></article>').join('')+
          '<h3>Supporting records</h3><p>'+(Number.isInteger(meta?.upstream_category_rows)?meta.upstream_category_rows.toLocaleString()+' upstream rows · ':'')+parts.length.toLocaleString()+' assembled catalog parts · '+esc(current.revision||'Local reference')+'</p>'+
          current.items.map(i=>'<details><summary>'+esc(i.pid)+' · '+esc(i.name)+' × '+i.qty+'</summary><ul>'+i.records.map(entry).join('')+
            (i.records.some(r=>r.kind==='Supplier')?'':'<li>Exact supplier observation unavailable. Check stock directly.</li>')+
            '</ul></details>').join('');
        function on(id,fn) {
          const button=body.querySelector('#br-'+id);
          if(button) button.onclick=()=>{
            try {fn();} catch(e){body.querySelector('[role=status]').textContent=e.message;}
          };
        }
        function persist(undo) {
          if(!isSaved()) throw Error('Build changed. Reload before saving a review.');
          if(undo) store.undo(); else store.save(current);
          render(undo?'Previous review restored.':'Review saved in this browser.');
          dialog.scrollTop=0;
          body.querySelector('#br-save').focus();
        }
        on('save',()=>persist(false));
        on('undo',()=>persist(true));
        on('export',()=>download('forge-review',review.report(baseline,current)));
        on('request',()=>download('supplier-documentation-request',review.request(current)));
      }
      render();
    } catch(e) {body.textContent='Cannot open review. '+e.message;}
  };
})();
