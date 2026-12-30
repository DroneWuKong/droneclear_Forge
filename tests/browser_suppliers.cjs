const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const {chromium} = require('playwright');

(async()=>{
  const root=path.resolve(process.argv[2] || 'build');
  const server=http.createServer((req,res)=>{
    let relative=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(relative.endsWith('/'))relative+='index.html';
    const file=path.resolve(root,'.'+relative);
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
    const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'};
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser=await chromium.launch({headless:true, ...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{})});
    const context=await browser.newContext({viewport:{width:390,height:844}});
    const page=await context.newPage();
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(base+'/suppliers/');
    await page.waitForSelector('#supplier-id');
    assert.equal(await page.locator('.supplier-profile').count(),5);
    assert.equal(await page.locator('.supplier-offer').count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const db=JSON.parse(fs.readFileSync(path.join(root,'static/forge_database.json'),'utf8'));
    const [category,parts]=Object.entries(db.components).find(([,rows])=>rows.some(p=>p.pid));
    const part=parts.find(p=>p.pid);
    const now=new Date(), date=now.toISOString().slice(0,10);
    const datasets={};
    for(const name of ['suppliers','offers','changes','fx','health'])datasets[name]=JSON.parse(fs.readFileSync(path.join(root,`data/suppliers/${name}.v1.json`),'utf8'));
    datasets.offers.offers=[{offer_id:'test-offer',match_status:'reviewed',supplier_id:'SUP-DE-FPV24',part_id:part.pid,
      identity:{name:'Test component <script>alert(1)</script>'},price:{amount:'10.00',amount_max:'20.00',currency:'EUR',tax:'unknown',pack_quantity:null},
      availability:{status:'in_stock',quantity:10,quantity_kind:'lower_bound_exclusive',lead_time_days:null},ships_from:[],
      observed_at:now.toISOString(),expires_at:new Date(+now+72*3600000).toISOString(),source_url:'https://www.fpv24.com/en/test/component'}];
    datasets.fx={date,rates:{EUR:'1',USD:'1.15'}};
    function publication(){
      const bodies=Object.fromEntries(Object.entries(datasets).map(([name,value])=>[name+'.v1.json',JSON.stringify(value)]));
      const manifest={schema:'forge.supplier-manifest.v1',files:Object.fromEntries(Object.entries(bodies).map(([name,value])=>[name,crypto.createHash('sha256').update(value).digest('hex')]))};
      bodies['manifest.v1.json']=JSON.stringify(manifest);
      return bodies;
    }
    let bodies=publication();
    await page.route('**/data/suppliers/*.json',route=>route.fulfill({contentType:'application/json',body:bodies[new URL(route.request().url()).pathname.split('/').pop()]}));
    await page.reload();await page.waitForSelector('.supplier-offer');
    await page.locator('[data-supplier-currency]').selectOption('USD');
    assert.match(await page.locator('.supplier-price').textContent(),/11\.50.*–.*23\.00/);
    assert.match(await page.locator('.supplier-offer').textContent(),/Original .*10\.00.*–.*20\.00/);
    assert.match(await page.locator('.supplier-offer').textContent(),/more than 10/);
    assert.equal(await page.locator('.supplier-offer script').count(),0);
    await page.locator('#supplier-availability').selectOption('out_of_stock');
    assert.equal(await page.locator('.supplier-offer').count(),0);

    const fixture=datasets.offers.offers[0];
    datasets.offers.offers=Array.from({length:15003},(_,i)=>({...fixture,
      offer_id:'test-'+i,part_id:null,identity:{name:'Component '+i,manufacturer:i===15002?'Unique shop brand':'Brand'},
      supplier_id:i<15000?fixture.supplier_id:'SUP-CZ-ROTORAMA',
      availability:{...fixture.availability,status:i===15002?'out_of_stock':'in_stock'},
      ships_from:i<15000?['DE']:['CZ'],source_url:'https://shop.example/products/'+i}));
    bodies=publication();
    await page.reload();
    await page.waitForSelector('.supplier-offer');
    const cards=page.locator('.supplier-offer');
    const count=page.locator('#supplier-directory [role=status]');
    const nav=page.getByRole('navigation',{name:'Listing pages above results'});
    const move=name=>nav.getByRole('button',{name,exact:true}).click();
    assert.equal(await cards.count(),100);
    assert.equal(await nav.getByRole('button',{name:'Previous'}).isDisabled(),true);
    assert.match(await count.innerText(),/15003 listings · Showing 1–100/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await move('Next');
    assert.equal(await cards.first().locator('h3').innerText(),'Component 100');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'supplier-listings');
    await move('Previous');
    assert.equal(await cards.last().locator('h3').innerText(),'Component 99');
    await page.getByRole('navigation',{name:'Listing pages below results'}).getByRole('button',{name:'Last'}).click();
    assert.match(await nav.innerText(),/Page 151 of 151/);
    assert.equal(await nav.getByRole('button',{name:'Next'}).isDisabled(),true);
    assert.equal(await cards.count(),3);
    assert.equal(await cards.last().locator('a[target="_blank"]').getAttribute('href'),'https://shop.example/products/15002');
    await page.locator('[data-supplier-currency]').selectOption('original');
    assert.equal(await cards.count(),3);
    await move('First');
    assert.equal(await cards.first().locator('h3').innerText(),'Component 0');
    await move('Last');
    await page.locator('#supplier-id').selectOption('SUP-DE-FPV24');
    assert.match(await count.innerText(),/15000 listings · Showing 1–100/);
    await move('Last');
    assert.equal(await cards.count(),100);
    assert.equal(await cards.last().locator('h3').innerText(),'Component 14999');
    const query=page.locator('#supplier-query');
    await query.fill('component 12345');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'supplier-query');
    assert.equal(await cards.count(),1);
    assert.equal(await page.locator('.supplier-pagination').count(),0);
    await query.fill('unique shop brand');
    assert.equal(await cards.count(),0);
    await page.locator('#supplier-id').selectOption('');
    assert.equal(await cards.count(),1);
    await query.fill('');
    await page.locator('#supplier-dispatch').selectOption('CZ');
    assert.equal(await cards.count(),3);
    await page.locator('#supplier-availability').selectOption('out_of_stock');
    assert.equal(await cards.first().locator('h3').innerText(),'Component 15002');
    await page.locator('[data-supplier-currency]').selectOption('USD');
    datasets.offers.offers=[{...fixture,match_status:'catalog_new'}];
    bodies=publication();
    await page.goto(base+'/builder/?category='+encodeURIComponent(category),{waitUntil:'domcontentloaded'});
    await page.locator(`.part-card[data-pid=${JSON.stringify(part.pid)}] .part-details`).click();
    await page.waitForSelector('#builder-supplier-offers .supplier-offer');
    assert.match(await page.locator('#builder-supplier-offers .supplier-price').textContent(),/11\.50.*–.*23\.00/);
    assert.match(await page.locator('#builder-supplier-offers').innerText(),/Specifications unverified/);
    const grid=JSON.stringify({schema:1,profiles:{shop:['Test supplier','CZ']},listings:[
      ['shop',part.pid,'Matched listing',null,'sku-123',null,null,null,'10',null,'EUR','unknown','in_stock',fixture.observed_at,fixture.expires_at,'https://shop.example/item',null,'catalog_exact'],
      ['shop',null,'Independent listing <img>',null,'unique-456',null,null,null,'15',null,'EUR','unknown','in_stock','2020-01-01','2020-01-02','https://shop.example/other',null]
    ]});
    const hash=crypto.createHash('sha256').update(grid).digest('hex');
    await page.route('**/data/suppliers/search-*.json',route=>route.fulfill({contentType:'application/json',body:grid}));
    await page.goto(base+'/browse/');
    await page.locator('#offer-search').evaluate((el,digest)=>el.dataset.digest=digest,hash);
    const search=page.locator('#global-search-input');
    await search.fill(part.pid);
    await page.waitForSelector('.catalog-offer');
    assert.equal(await page.locator('.catalog-offer button').innerText(),'View part '+part.pid);
    assert.match(await page.locator('.catalog-offer').innerText(),/Automatic catalog match/);
    await page.locator('.catalog-offer button').click();
    await page.waitForSelector('#detail-modal.open');
    await page.keyboard.press('Escape');
    await search.fill('unique-456');
    await page.waitForSelector('.catalog-offer:has-text("Independent listing")');
    assert.equal(await page.locator('.catalog-offer button,.catalog-offer img').count(),0);
    assert.match(await page.locator('.catalog-offer').innerText(),/Stale observation/);
    await page.locator('#offer-search input').check();
    assert.equal(await page.locator('.catalog-offer').count(),0);
    await search.press('Escape');
    assert.equal(await page.locator('#offer-search').isVisible(),false);
    assert.equal(errors.length,0,errors.join('\n'));
    console.log('PASS supplier directory, mobile layout, currency choice, stock filter, escaped source text, and Builder offer panel');
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
