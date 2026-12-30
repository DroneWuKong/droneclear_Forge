(() => {
  'use strict';
  const panel=document.getElementById('atlas');
  if (!panel) return;
  const find=selector=>panel.querySelector(selector);
  const map=find('canvas'), picker=find('select'), status=find('.atlas-status'), detail=find('.atlas-cell');
  const buttons=panel.querySelectorAll('[data-layer]');
  let active='air',data,land,loaded=0,busy=false;
  const label=i=>{
    const x=i%36*10-180, y=90-Math.floor(i/36)*10;
    const angle=(n,a,b)=>Math.abs(n)+'°'+(n<0?a:b);
    return angle(y-10,'S','N')+' to '+angle(y,'S','N')+' · '+angle(x,'W','E')+' to '+angle(x+10,'W','E');
  };
  function paint(){
    const ctx=map.getContext('2d');
    ctx.clearRect(0,0,1440,720);
    ctx.beginPath();
    for(const ring of land||[]){
      ring.forEach(([x,y],i)=>ctx[i?'lineTo':'moveTo']((x+180)*4,(90-y)*4));
      ctx.closePath();
    }
    ctx.fillStyle='#254451';ctx.fill('evenodd');ctx.lineWidth=1.2;ctx.strokeStyle='#527687';ctx.stroke();
    ctx.strokeStyle='#6d94a12b';
    for(let i=0;i<648;i++)ctx.strokeRect(i%36*40,Math.floor(i/36)*40,40,40);
    for(const [i,n] of data?.[active]?.cells||[]){
      const x=i%36*40+20,y=Math.floor(i/36)*40+20;
      ctx.fillStyle=active==='air'?'#75efd1':'#7cbdff';
      ctx.beginPath();ctx.arc(x,y,Math.min(18,3+Math.sqrt(n)*1.2),0,2*Math.PI);ctx.fill();
      if(picker.value===String(i)){
        ctx.strokeStyle='#fff';ctx.lineWidth=3;ctx.strokeRect(x-19,y-19,38,38);
      }
    }
    detail.textContent=picker.value?picker.selectedOptions[0].textContent:'Choose a cell to see its bounds and count.';
  }
  function show(){
    for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.layer===active));
    const sample=data?.[active],air=active==='air';
    const cells=[...(sample?.cells||[])].sort((a,b)=>b[1]-a[1]);
    picker.replaceChildren(new Option('Explore regions',''));
    for(const [i,n] of cells)picker.append(new Option(label(i)+' · '+n+' '+(air?'aircraft':'reports'),String(i)));
    picker.disabled=!cells.length;
    const count=cells.reduce((sum,p)=>sum+p[1],0);
    status.textContent=sample?count.toLocaleString()+' '+(air?'sampled aircraft':'anonymous ship reports')+' in visible cells · '+(air?'Sampled ':'Hour starting ')+new Date(sample.at).toISOString().slice(0,16).replace('T',' ')+' UTC'+(air&&Date.now()-sample.at>1200000?' · Delayed':''):'This feed is unavailable. Try the other layer or retry later.';
    find('.atlas-method').textContent=air?'Selected aircraft types with a position reported in the preceding two minutes. Receiver coverage varies.':'NOAA ship weather observations, one per reported location in the latest available completed hour. A report count cannot establish vessel traffic volume.';
    paint();
  }
  async function load(){
    if(!panel.open||busy||Date.now()-loaded<120000)return;
    busy=true;status.textContent='Checking public reports…';
    try{
      const [feed,coast]=await Promise.all([fetch('/api/atlas-traffic',{credentials:'omit'}),land||fetch('/static/atlas-coast.json',{credentials:'omit'}).then(r=>r.json())]);
      land=coast;data=feed.ok?await feed.json():null;loaded=Date.now();
    }catch{data=null}
    finally{busy=false;show()}
  }
  for(const b of buttons)b.onclick=()=>{active=b.dataset.layer;show()};
  picker.onchange=paint;
  map.onclick=e=>{
    const box=map.getBoundingClientRect();
    const i=Math.floor((e.clientY-box.top)*18/box.height)*36+Math.floor((e.clientX-box.left)*36/box.width);
    picker.value=String(i);if(picker.selectedIndex<0)picker.value='';
    paint();
    if(!picker.value)detail.textContent='No published count in this cell. Coverage may be limited or below the display threshold.';
  };
  panel.ontoggle=load;
  function jump(){if(location.hash==='#atlas'){panel.open=true;panel.scrollIntoView({block:'start'});load()}}
  window.addEventListener('hashchange',jump);jump();
  setInterval(()=>{if(!document.hidden)load()},300000);
})();
