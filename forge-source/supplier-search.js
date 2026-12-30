/* A seller observation can link to a published part, but cannot create one. */
(() => {
  'use strict';
  const box=document.getElementById('offer-search');
  const input=document.getElementById('global-search-input');
  if (!box || !input) return;
  const api=window.ForgeSuppliers;
  const make=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  const link=(text,url)=>{
    const a=make('a',text);a.href=url;return a;
  };
  const button=(label,fn)=>{
    const b=make('button',label);b.type='button';b.onclick=fn;return b;
  };
  const normalize=s=>s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'');
  let pending,sequence=0;
  async function load(){
    const hash=box.dataset.digest;
    if(!/^[a-f0-9]{64}$/.test(hash))throw Error('Missing supplier index');
    const r=await fetch('/data/suppliers/search-'+hash+'.json');
    if(!r.ok)throw Error('Supplier search unavailable');
    const bytes=await r.arrayBuffer();
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    if(Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')!==hash)
      throw Error('Supplier index mismatch');
    const index=JSON.parse(new TextDecoder().decode(bytes));
    if(index.schema!==1)throw Error('Unknown supplier index');
    return index.listings.map(row=>{
      const [supplier_id,pid,name,brand,sku,mpn,gtin,variant,amount,amount_max,currency,tax,status,
        observed_at,expires_at,source_url,requested_url,match_status]=row;
      const [seller,country]=index.profiles[supplier_id];
      const text=normalize([name,brand,sku,mpn,gtin,variant,seller,country,pid].join(' '));
      return {supplier_id,pid,match_status,name,sku,seller,country,text,price:{amount,amount_max,currency,tax},
        availability:{status},observed_at,expires_at,source_url,requested_url};
    });
  }
  function card(o,category){
    const item=make('article',null,'catalog-offer');
    const name=make('div'),terms=make('div');
    const url=api.listingUrl(o);
    if(url){
      const a=link(o.name,url);a.target='_blank';a.rel='noopener noreferrer';name.append(a);
    }else name.append(make('strong',o.name));
    const source=make('p');
    source.append(link(o.seller,'/suppliers/?supplier='+encodeURIComponent(o.supplier_id)),
      ' · '+o.country+(o.sku?' · SKU '+o.sku:''));
    name.append(source);
    if(o.pid && category){
      name.append(button('View part '+o.pid,()=>window.showDetail(o.pid,category)));
      if(o.match_status==='catalog_new')name.append(make('small','Supplier-listed part · Specifications unverified'));
      if(o.match_status==='catalog_exact')name.append(make('small','Automatic catalog match'));
    }
    else name.append(make('small',o.pid?'Catalog part unavailable · '+o.pid:'No catalog match'));
    terms.append(make('strong',api.format(api.convert(o.price,'original'))),
      make('p',api.stock(o)),make('small','VAT '+o.price.tax+' · Observed '+new Date(o.observed_at).toISOString().slice(0,10)));
    item.append(name,terms);
    return item;
  }
  function reset(){
    sequence++;box.hidden=true;box.replaceChildren();
  }
  async function search(query,parts,components,mode){
    const needle=normalize(query.trim());
    reset();
    if(!needle)return;
    const request=sequence;
    box.hidden=false;
    const status=make('strong','Checking supplier listings…');
    status.setAttribute('role','status');
    const toolbar=make('div',null,'offer-toolbar');
    toolbar.append(status,link('Supplier directory','/suppliers/'));
    if(parts.length)toolbar.append(button('Jump to parts',()=>{
      const first=document.querySelector('.search-results .browse-item-name');
      first?.focus({preventScroll:true});first?.scrollIntoView({block:'center'});
    }));
    box.append(toolbar);
    try{
      if(!pending)pending=load().catch(error=>{pending=null;throw error});
      const offers=await pending;
      if(request!==sequence)return;
      const categories=new Map();
      for(const [category,rows] of Object.entries(components))
        for(const row of rows)categories.set(row.pid,category);
      const ids=new Set(parts.map(p=>p.pid));
      const words=[...new Set(needle.split(/\s+/))];
      const matches=offers.filter(o=>(o.pid&&ids.has(o.pid))||
        (mode==='all' && words.every(w=>o.text.includes(w))));
      const now=Date.now();
      function score(o){
        return (o.pid&&categories.has(o.pid)?4:0)+(api.fresh(o,now)?2:0)+(o.availability.status==='in_stock'?1:0);
      }
      matches.sort((a,b)=>score(b)-score(a));
      const location=make('select');
      location.setAttribute('aria-label','Supplier country');
      location.append(new Option('All supplier countries',''));
      for(const country of [...new Set(matches.map(o=>o.country).filter(Boolean))].sort())
        location.append(new Option(country,country));
      const stock=make('input');stock.type='checkbox';
      const label=make('label');label.append(stock,' In stock');
      if(matches.length)toolbar.append(location,label);
      const results=make('div');
      box.append(results);
      let offset=0;
      function render(){
        const visible=matches.filter(o=>(!location.value||location.value===o.country)&&
          (!stock.checked||(api.fresh(o)&&o.availability.status==='in_stock')));
        const size=parts.length?3:10;
        const end=Math.min(offset+size,visible.length);
        status.textContent=visible.length.toLocaleString()+' supplier listing'+(visible.length===1?'':'s')+
          (mode!=='all'?' · catalog matches only':'');
        results.replaceChildren(...visible.slice(offset,end).map(o=>card(o,categories.get(o.pid))));
        if(matches.length&&!visible.length)
          results.append(make('p','No listings match these filters. Try another supplier country or clear In stock.'));
        if(visible.length>size){
          const nav=make('div',null,'offer-pages');
          const move=delta=>{offset+=delta;render();results.querySelector('a')?.focus()};
          const prev=button('Previous',()=>move(-size)),next=button('Next',()=>move(size));
          prev.disabled=!offset;next.disabled=end>=visible.length;
          nav.append(prev,(offset+1)+'–'+end+' of '+visible.length,next);
          results.append(nav);
        }
      }
      location.onchange=stock.onchange=()=>{offset=0;render()};
      render();
    }catch{
      if(request!==sequence)return;
      status.textContent='Supplier listings unavailable';
      toolbar.append(button('Retry',()=>search(query,parts,components,mode)));
    }
  }
  window.SupplierSearch={search,reset};
})();
