// Run against the built site with an isolated browser profile and no external requests.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const dir=path.resolve(process.argv[2]||'build'),out=process.argv[3];
const host='https://fixture.localhost';
const sample={id:'demo',name:'Survey kit',items:[
  {pid:'DEMO-X2',qty:2,cat:'frames',name:'Aster X2'},
  {pid:'DEMO-R1',qty:1,cat:'frames',name:'Aster Rail'}
]};
const db={components:{frames:[
  {pid:'DEMO-X2',name:'Aster X2',manufacturer:'Aster',category:'frames',price_usd:12,weight_g:40,link:'https://supplier.example/x2'},
  {pid:'DEMO-R1',name:'Aster Rail',manufacturer:'Aster',category:'frames',
    catalog_conflicts:{price_usd:[12,20],weight_g:[10,15]},ndaa_compliant:false,
    ndaa_evidence:{scope:'Rail only',configuration:'R1',source_url:'https://supplier.example/assessment',reviewed_at:'2025-05-01'}}
]},drone_models:[]};
function bundle(changed,stamp) {
  const offer={offer_id:'demo-offer',supplier_id:'demo-shop',part_id:'DEMO-X2',match_status:'reviewed',
    observed_at:stamp,expires_at:'2027-01-02T12:00:00Z',
    source_url:'https://supplier.example/x2',price:{currency:'USD',amount:changed?'14.50':'12.00',pack_quantity:1},
    availability:{status:changed?'backorder':'in_stock',quantity_kind:'unknown'}};
  const payloads={suppliers:{suppliers:[{id:'demo-shop',name:'Sample Supply'}]},
    offers:{offers:[offer],generated_at:stamp},changes:{changes:changed?[{...offer,fields:['price','availability']}]:[]},
    health:{},fx:{rates:{}}};
  const files={},hashes={};
  for(const [key,value] of Object.entries(payloads)){
    const name=key+'.v1.json';
    files[name]=JSON.stringify(value);
    hashes[name]=createHash('sha256').update(files[name]).digest('hex');
  }
  files['manifest.v1.json']=JSON.stringify({schema:'forge.supplier-manifest.v1',files:hashes});
  return files;
}
async function run(browser,width) {
  const context=await browser.newContext({viewport:{width,height:width<600?844:960},serviceWorkers:'block',reducedMotion:'reduce'});
  const page=await context.newPage(),errors=[],leaks=[];
  page.setDefaultTimeout(7000);
  page.on('pageerror',e=>errors.push(e.message));
  let changed=false,offline=false,suppliersOffline=false;
  const dates=['2026-12-29T08:00:00Z','2026-12-31T08:00:00Z'];
  await page.clock.setFixedTime(new Date('2026-12-29T12:00:00Z'));
  const files=dates.map((stamp,i)=>bundle(Boolean(i),stamp));
  await page.route('**/*',route=>{
    const request=route.request(),u=new URL(request.url());
    if(request.method()!=='GET'||/DEMO-X2|DEMO-R1|Survey%20kit/.test(request.url())) leaks.push(request.url());
    if(u.origin!==host) return route.abort();
    const stamp=dates[+changed];
    if(u.pathname==='/static/forge_database.json') return route.fulfill({json:db});
    if(u.pathname==='/api/data'&&u.searchParams.get('type')==='flags'){
      if(offline) return route.fulfill({status:503,json:{error:'Offline'}});
      const unrelated={id:'other',component_id:'tsmc-foundry',title:'Unrelated foundry'};
      const alert={id:'supply',component_namespace:'forge',component_id:'DEMO-X2',title:'X2 lead time extended',
        severity:'warning',observed_at:stamp,last_verified_at:stamp,sources:[{url:'https://research.example/report'}]};
      return route.fulfill({json:{data:{generated_at:stamp,flags:changed?[unrelated,alert,alert]:[unrelated]}}});
    }
    if(suppliersOffline && u.pathname.startsWith('/data/suppliers/')) return route.fulfill({status:503,body:''});
    if(u.pathname.startsWith('/data/suppliers/')) return route.fulfill({contentType:'application/json',body:files[+changed][path.basename(u.pathname)]});
    const f=path.join(dir,u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname);
    if(f.startsWith(dir+path.sep)&&fs.existsSync(f)&&fs.statSync(f).isFile()) return route.fulfill({path:f});
    return route.fulfill({status:404,body:''});
  });
  await page.goto(host+'/builder/');
  await page.locator('#uas-analytics-consent [data-reject]').click();
  await page.evaluate(b=>localStorage.setItem('forge.builds.v1',JSON.stringify({schema_version:1,active_id:b.id,builds:[b]})),sample);
  const modal=page.locator('#build-review');
  const screenshot=async name=>{if(out) await page.screenshot({path:path.join(out,name+'-'+width+'.png')});};
  async function open(){
    await page.reload();
    await page.waitForSelector('[data-quantity]',{state:'attached'});
    await page.locator('#build-intro [data-open-review]').click();
    await page.waitForSelector('#br-export');
    assert.ok(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  async function csv(id) {
    const [file]=await Promise.all([page.waitForEvent('download'),page.click(id)]);
    const text=fs.readFileSync(await file.path(),'utf8');
    if(out && width>600) await file.saveAs(path.join(out,file.suggestedFilename()));
    return text;
  }
  try {
    await open();
    assert.equal(await page.evaluate(()=>localStorage.getItem('forge.review.v1.demo')),null);
    await page.click('#br-save');
    assert.match(await modal.innerText(),/Review saved/);
    changed=true;
    await page.clock.setFixedTime(new Date('2026-12-31T12:00:00Z'));
    for(let i=0;i<2;i++){
      await open();
      assert.match(await modal.innerText(),/2 changes/);
      assert.doesNotMatch(await modal.innerText(),/Unrelated foundry/);
      assert.equal(await modal.locator('article').filter({hasText:'X2 lead time extended'}).count(),1);
      assert.match(await modal.innerText(),/USD 12.00 .*Reported in stock/);
      assert.match(await modal.innerText(),/USD 14.50 .*Backorder/);
    }
    await screenshot('changes');
    const report=await csv('#br-export'),request=await csv('#br-request');
    assert.match(report,/https:\/\/uas-patterns.com\/patterns\/#flag=supply/);
    assert.match(report,/price, availability changed/);
    assert.match(request,/assessment source URL.*exact configuration/);
    assert.match(request,/Price conflict.*Weight conflict/);
    await modal.locator('summary').first().click();
    assert.equal(await modal.locator('a[href="https://research.example/report"]').count(),1);
    await modal.locator('summary').first().scrollIntoViewIfNeeded();
    await screenshot('evidence');
    offline=true;
    await open();
    assert.match(await modal.innerText(),/Patterns unavailable/);
    assert.ok(await page.isDisabled('#br-save'));
    assert.doesNotMatch(await modal.innerText(),/No changes|No longer listed/);
    await screenshot('outage');
    offline=false;
    suppliersOffline=true;
    await open();
    assert.match(await modal.innerText(),/Supplier data unavailable/);
    assert.ok(await page.isDisabled('#br-save'));
    assert.doesNotMatch(await modal.innerText(),/No longer listed/);
    suppliersOffline=false;
    await open();
    await page.click('#br-save');
    await open();
    assert.doesNotMatch(await modal.innerText(),/2 changes/);
    await page.click('#br-undo');
    assert.match(await modal.innerText(),/2 changes/);
    await page.keyboard.press('Escape');
    await page.click('#review-build');
    assert.match(await page.innerText('#bom-rows'),/NDAA Unknown/);
    assert.match(await page.innerText('#bom-rows'),/NDAA Recorded no/);
    assert.equal(await page.innerText('#bom-cost'),'$24.00');
    assert.match(await csv('#btn-export'),/KNOWN TOTAL","24.00","80.0"/);
    await page.click('#drawer-close');
    await page.click('#build-cost-link');
    await page.waitForSelector('#bom-output .part-pid');
    assert.match(await page.innerText('#bom-output'),/NDAA Recorded no/);
    assert.match(await page.innerText('#cost-gauges'),/24/);
    await page.goto(host+'/browse/?category=frames');
    await page.locator('.browse-item-name').filter({hasText:'Aster Rail'}).first().click();
    assert.match(await page.innerText('.assessment'),/NDAA Recorded no.*Rail only/);
    assert.match(await page.innerText('#detail-content'),/Weight conflict/);
    assert.deepEqual(errors,[]);assert.deepEqual(leaks,[]);
    console.log('PASS',width,'baseline, two snapshots, reload, export, queue, evidence, outage, acknowledgement, undo, Browse, Builder, Cost, privacy');
  } catch(err) {console.error(errors,await modal.textContent({timeout:300}).catch(()=>''));await screenshot('error');throw err;}
  finally {await context.close();}
}
(async()=>{const browser=await chromium.launch();try{for(const w of [1366,390])await run(browser,w);}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
