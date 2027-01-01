/* Public reference photos. Only a static, release-wide index is requested.
   No list, search term or part identifier is appended to a request. */
(() => {
  'use strict';
  const base = document.currentScript.dataset;
  const indexes = new Map();
  const bindings = new WeakMap();
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[c]);
  const https = value => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && !u.username && !u.password && !u.port && !u.hash;
    } catch { return false; }
  };
  function lookup(group) {
    const key = group === 'part' ? 'parts' : 'aircraft';
    if (!indexes.has(key)) {
      const url = base[key];
      indexes.set(key, fetch(url, {credentials:'omit', referrerPolicy:'no-referrer'})
        .then(r => { if (!r.ok) throw Error(); return r.json(); })
        .then(data => data.schema === 1 ? data.entries : {}).catch(() => ({})));
    }
    return indexes.get(key);
  }
  function slot(item, group='part', mode='tile') {
    const id = item.pid || item.id;
    const name = item.name || item.platform_name;
    const make = item.manufacturer || item.mfr || '';
    const option = group === 'part' && item.catalog_variant;
    const family = group === 'part' && Array.isArray(item.variant_ids)
      ? ` data-family="${esc(JSON.stringify(item.variant_ids))}"` : '';
    const binding = option ? ` data-parent="${esc(option.parent)}" data-option="${esc(option.label)}"` : '';
    return `<catalog-photo data-key="${esc(group+':'+id)}" data-name="${esc(name)}" data-make="${esc(make)}" data-mode="${mode}" data-listing="${esc(group==='part'?item.link:'')}"${binding}${family}></catalog-photo>`;
  }
  function image(photo, name, lazy=true) {
    const img = new Image();
    img.alt = name;
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    if (lazy) img.loading = 'lazy';
    img.width = photo.w;
    img.height = photo.h;
    img.src = photo.url;
    return img;
  }
  function button(text, label, handler) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label',label);
    b.title = label;
    b.onclick = handler;
    return b;
  }
  function show(owner, start) {
    const item = bindings.get(owner);
    if (!item || document.getElementById('catalog-lightbox')) return;
    const dlg = document.createElement('dialog');
    dlg.id = 'catalog-lightbox';
    dlg.setAttribute('aria-labelledby','photo-title');
    dlg.innerHTML = '<header><h2 id="photo-title"></h2></header><div class="photo-stage" tabindex="0" aria-label="Image area. Scroll to pan when zoomed."></div><div class="photo-tools"></div><footer><span aria-live="polite"></span><a target="_blank" rel="noopener noreferrer">View source ↗</a></footer>';
    dlg.querySelector('h2').textContent = item.name;
    dlg.querySelector('a').href = item.source;
    const stage = dlg.querySelector('.photo-stage');
    const tools = dlg.querySelector('.photo-tools');
    const caption = dlg.querySelector('footer span');
    const {photos} = item;
    let index=start, zoom=1;
    const close = button('Close','Close photo viewer',()=>dlg.close());
    dlg.querySelector('header').append(close);
    const back = button('←','Previous photo',()=>render(index-1));
    const next = button('→','Next photo',()=>render(index+1));
    const count = document.createElement('span');
    const minus = button('−','Zoom out',()=>scale(zoom-0.5));
    const plus = button('+','Zoom in',()=>scale(zoom+0.5));
    const reset = button('100%','Reset zoom',()=>scale(1));
    if (photos.length>1) tools.append(back,count,next);
    tools.append(minus,reset,plus);
    function scale(value) {
      zoom = Math.min(4, Math.max(1,value));
      reset.textContent = Math.round(zoom*100)+'%';
      minus.disabled = zoom===1;
      plus.disabled = zoom===4;
      const img = stage.querySelector('img');
      if (!img) return;
      img.style.width = img.style.height = zoom*100+'%';
      stage.scrollLeft = (stage.scrollWidth-stage.clientWidth)/2;
      stage.scrollTop = (stage.scrollHeight-stage.clientHeight)/2;
    }
    function render(i) {
      index = (i+photos.length)%photos.length;
      const photo = photos[index];
      const img = image(photo,item.name+' · view '+(index+1),false);
      img.onerror = () => {
        if (stage.contains(img)) {
          stage.textContent = 'Photo unavailable. Try another view or open the source.';
          plus.disabled = minus.disabled = true;
        }
      };
      img.onclick = () => scale(zoom===1?2:1);
      stage.replaceChildren(img);
      count.textContent = (index+1)+' / '+photos.length;
      const label = item.caption || item.label || {catalog:'Catalog image · identity unconfirmed',listing:'Matching product listing',reviewed:'Reviewed aircraft image'}[item.scope];
      caption.textContent = [label,photo.w+' × '+photo.h,'Checked '+photo.checked].join(' · ');
      if (item.credit) {
        const {author,license,url} = item.credit;
        caption.append(document.createElement('br'), author+' · Wikimedia Commons · ');
        if (https(url)) {
          const link = document.createElement('a');
          link.href = url;
          link.textContent = license;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          caption.append(link);
        } else caption.append(license);
      }
      scale(1);
    }
    dlg.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key==='Escape') { e.preventDefault(); dlg.close(); }
      if (e.key==='ArrowRight' && zoom===1) render(index+1);
      if (e.key==='ArrowLeft' && zoom===1) render(index-1);
      if (e.key==='+') scale(zoom+0.5);
      if (e.key==='-') scale(zoom-0.5);
    });
    dlg.addEventListener('click',e=>{if(e.target===dlg)dlg.close();});
    dlg.addEventListener('close',()=>{dlg.remove();owner.querySelector('button')?.focus({preventScroll:true});});
    document.body.append(dlg);
    dlg.showModal();
    render(index);
    close.focus();
  }
  class CatalogPhoto extends HTMLElement {
    async connectedCallback() {
      const {key,name,make,listing,mode} = this.dataset;
      const group = key.split(':')[0];
      const interactive = mode==='detail' || mode==='preview';
      const fallback = () => {
        this.classList.remove('has-photo');
        const span=document.createElement('span');
        span.className='photo-missing';
        span.textContent = mode==='detail' ? 'No confirmed photo' : '◇';
        span.setAttribute('aria-label','Photo unavailable');
        this.replaceChildren(span);
      };
      fallback();
      const entry = (await lookup(group))?.[key];
      if (entry?.method === 'family' || entry?.method === 'family_example') {
        if (!entry.variant_ids?.length || JSON.stringify(entry.variant_ids) !== this.dataset.family) return;
      }
      if (entry?.method === 'dedicated' || this.hasAttribute('data-parent')) {
        const variant = entry?.catalog_variant;
        if (entry?.method !== 'dedicated' || !variant?.parent || !variant.label ||
            variant.parent !== this.dataset.parent || variant.label !== this.dataset.option) return;
      }
      if (!this.isConnected || !entry || entry.name!==name || entry.make!==make ||
          (group==='part' && entry.listing!==listing) || !https(entry.source) ||
          !['catalog','listing','reviewed'].includes(entry.scope) || !Array.isArray(entry.photos)) return;
      const photos = entry.photos.filter(p => https(p?.url) && p.w>0 && p.h>0);
      if (!photos.length) return;
      bindings.set(this,{...entry,photos});
      const target = interactive ? button('','View photos of '+name,e=>{
        e.stopPropagation();
        show(this,Number(target.dataset.index));
      }) : document.createElement('span');
      target.className='photo-frame';
      const note = entry.caption || entry.label || (entry.scope==='catalog' ? 'Catalog image · identity unconfirmed' : '');
      if (note) {
        target.title = note;
        if (interactive) target.setAttribute('aria-description',note);
        else if (entry.caption) {
          target.setAttribute('role','img');
          target.setAttribute('aria-label',name+' · '+entry.caption);
        }
      }
      const badge = document.createElement('span');
      badge.className='photo-badge';
      badge.textContent = photos.length>1 ? 'View '+photos.length+' photos' : 'Enlarge';
      function display(i) {
        if (!photos[i]) return fallback();
        target.dataset.index = i;
        const img = image(photos[i],interactive?name:'',mode!=='detail');
        if (entry.credit) {
          img.title = [entry.credit.author,'Wikimedia Commons',entry.credit.license].join(' · ');
        }
        img.onerror = () => { if (target.contains(img)) display(i+1); };
        target.replaceChildren(img);
        if (interactive) target.append(badge);
        if (entry.caption && mode!=='tile') {
          const note=document.createElement('span');
          note.className='photo-note';
          note.textContent=entry.caption;
          target.append(note);
        }
      }
      this.classList.add('has-photo');
      this.replaceChildren(target);
      display(0);
    }
  }
  customElements.define('catalog-photo',CatalogPhoto);
  window.CatalogPhotos = {slot};
})();
