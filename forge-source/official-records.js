(() => {
  const panel = document.getElementById('official-records');
  if (!panel) return;
  const el = (tag, text) => {
    const result = document.createElement(tag);
    if (text) result.textContent = text;
    return result;
  };
  const allowed = new Set(['www.federalregister.gov','www.govinfo.gov','www.find-tender.service.gov.uk',
    'www.contractsfinder.service.gov.uk','ted.europa.eu','data.ntsb.gov','open.canada.ca']);
  function link(title, href) {
    const url = new URL(href);
    if (url.protocol !== 'https:' || !allowed.has(url.host)) return el('span',title);
    const a = el('a',title);
    a.href = url.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  const area = el('div');
  panel.append(area);
  function show(data) {
    const names = Object.keys(data);
    const records = names.flatMap(name => data[name].rows.map(row=>({...row,name})))
      .sort((a,b)=>b.date.localeCompare(a.date));
    const controls = el('div'), source = el('select'), search = el('input');
    controls.className = 'official-controls';
    source.setAttribute('aria-label','Official source');
    source.add(new Option('All sources',''));
    names.forEach(name=>source.add(new Option(name,name)));
    search.type='search';
    search.placeholder='Title, agency or reference';
    search.setAttribute('aria-label','Search official records');
    controls.append(source,search);
    const coverage = el('div'), status = el('p'), list = el('ol'), buttons = el('div');
    const back = el('button','Previous'), next = el('button','Next');
    status.setAttribute('role','status');
    coverage.className='official-meta';
    buttons.className='official-controls';
    back.type=next.type='button';
    buttons.append(back,next);
    let page=0;
    const size=8;
    function render() {
      const term=search.value.toLowerCase().trim();
      const rows=records.filter(r=>(!source.value || r.name===source.value) &&
        [r.title,r.id,r.name,r.kind,r.authority,r.docket,r.event].join(' ').toLowerCase().includes(term));
      const start=page*size;
      coverage.replaceChildren();
      for(const name of names) {
        if(source.value && source.value!==name) continue;
        const s=data[name];
        const state=s.status==='refresh failed' ? 'Refresh failed' :
          s.matched ? s.matched+' matches in sample' : 'No matches in sample';
        coverage.append(el('div',name+' · '+state+' · last successful check '+(s.success?.slice(0,10)||'unavailable')));
      }
      status.textContent=rows.length ? 'Showing '+(start+1)+'–'+Math.min(start+size,rows.length)+' of '+rows.length+' records' : 'No matching records';
      list.replaceChildren();
      for (const row of rows.slice(start,start+size)) {
        const item=el('li');
        const meta=el('div',[row.name,row.kind,row.kind.includes('event date') ? row.date : 'Published '+row.date,
          row.authority,row.docket,row.effective && 'Effective '+row.effective,row.updated && 'Updated '+row.updated,
          !row.title.startsWith(row.id) && row.id].filter(Boolean).join(' · '));
        meta.className='official-meta';
        item.append(link(row.title,row.url),meta);
        if (row.pdf) item.append(link('Official PDF',row.pdf));
        list.append(item);
      }
      back.disabled=!page;
      next.disabled=start+size>=rows.length;
    }
    back.onclick=()=>{page--;render();status.focus();};
    next.onclick=()=>{page++;render();status.focus();};
    status.tabIndex=-1;
    search.oninput=source.onchange=()=>{page=0;render();};
    render();
    area.replaceChildren(controls,coverage,status,list,buttons);
  }
  let loaded=false;
  async function load() {
    if (!panel.open || loaded) return;
    loaded=true;
    area.textContent='Loading official records…';
    try {
      const response=await fetch('/static/official_records.json',{cache:'no-cache'});
      if (!response.ok) throw Error();
      show(await response.json());
    } catch {
      area.textContent='Official records unavailable. Close and reopen to retry.';
      loaded=false;
    }
  }
  panel.addEventListener('toggle',load);
  if(location.hash==='#official-records') panel.open=true;
  load();
})();
