// Offline by default. --network allows the sample product images only.
// --live uses the published sites in a disposable read-only browser context.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(process.argv[2] || 'build');
const live = process.argv.includes('--live'), network = live || process.argv.includes('--network');
const forge='https://uas-forge.com',patterns='https://uas-patterns.com';
const target='ANT-EU-DB9FF9A122FC16FC';
const approved = new Set();
const samples = new Map([
  ['model:DM-87', /Shared model photo by Firestorm/],
  ['model:MDL-2255', /FireFLY6 PRO.*DroneTrader/],
  ['part:MTR-1058', /Shared supplier image.*unconfirmed/],
  ['part:OF-1015', /Hardware reference.*unconfirmed/],
  ['part:SPARE-AI-107A05C38EA2F27C', /shared across options/],
  ['model:MDL-2041', /Overkill FPV series.*陳涵書/],
  ['model:MDL-2175', /IF1000 Hexacopter/],
  ['model:MDL-2261', /Sentaero VLOS.*illustration/],
  ['model:MDL-2256', /PRISM Sky in flight/],
  ['model:DM-0055', /Solar Industries photos via Aaj Tak/],
  ['model:DM-0069', /CH-901 exhibition display/],
  ['part:MTR-1023-K1500', /Supplier listing for this option/],
  ['part:FRM-1035', /Product family.*unconfirmed/],
  ['part:MTR-1015', /Product family example.*1750KV/],
  ['part:MTR-AI-86278915F28ECFEC', /Separate listing for this option/],
  ['part:FC-UA-603700-Галичина-v4', /VTX\.in\.ua.*illustrative/],
  ['part:DET-UA-Кояш-Кояш', /VTX\.in\.ua.*illustrative/],
  ['part:MTR-EU-B7EFDD019FF3BE3A', /Manufacturer or supplier listing/],
  ['part:RX-MAFIA-BAYCKRC-dual-core', /VTX\.in\.ua.*illustrative/],
  ['model:DM-0056', /Photo by SYPAQ/],
  ['model:MDL-2068', /SAMS-T-MINI.*family example/],
  ['part:MTR-1023-K1155', /Supplier listing for this option/],
  ['part:CAM-1239', /Shared product photo/],
  ['model:MDL-2014', /XAG P100 Pro shown/],
  ['part:CTX-AI-8EEEBD2CDFCD4247', /Merchant photo shared across options/],
  ['part:SENS-0032', /separate supplier source/],
  ['model:MDL-2007', /Reviewed aircraft image/],
  ['part:ANT-AI-E02E66446802628F', /Merchant image for this variant/],
  ['part:ANT-AI-3B7FB2BF454C88AF', /Merchant image for this variant/],
  ['part:BAT-1027', /another supplier/],
  ['model:DM-0011', /Gervaisjc.*Wikimedia Commons.*CC BY-SA 4.0/],
  ['model:MDL-2202', /Reviewed aircraft image/]
]);
const records = new Map();
for (const key of ['parts','aircraft']) {
  const data=JSON.parse(fs.readFileSync(path.join(__dirname,'../forge-source/photos-'+key+'.json')));
  for (const id of ['part:'+target,'model:MDL-2003',...samples.keys(),...Object.keys(data.entries).filter(k=>k.startsWith('patterns:'))]) {
    if (data.entries[id]) records.set(id,data.entries[id]);
    for (const photo of data.entries[id]?.photos || []) approved.add(new URL(photo.url).href);
  }
}
async function run(browser,width) {
  const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},serviceWorkers:'block'});
  const page=await ctx.newPage(), errors=[], leaks=[];
  let offline=false, attempted=0, blocked=0;
  page.setDefaultTimeout(live?40000:12000);
  page.on('pageerror',e=>errors.push(e.message));
  await ctx.route('**/*',r=>{
    const req=r.request(),url=new URL(req.url());
    if (req.method()!=='GET') return r.abort();
    if (![forge,patterns].includes(url.origin)) {
      if (!approved.has(url.href)) return r.abort();
      attempted++;
      if(req.headers().referer) leaks.push(req.headers().referer);
      if (offline) { blocked++; return r.abort(); }
      if (network) return r.continue();
      return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="navy"/></svg>'});
    }
    if (live) return r.continue();
    if (url.pathname.startsWith('/api/')) return r.fulfill({json:{data:[]}});
    const file=path.resolve(root,'.'+url.pathname+(url.pathname.endsWith('/')?'index.html':''));
    return file.startsWith(root+path.sep)&&fs.existsSync(file)?r.fulfill({path:file}):r.fulfill({status:404,body:''});
  });
  const goto=async url=>{
    assert.equal((await page.goto(url,{waitUntil:'domcontentloaded'})).status(),200);
    const decline=page.locator('#uas-analytics-consent [data-reject]');
    if (await decline.isVisible()) await decline.click();
  };
  const shot=async name=>{if(process.env.PHOTO_OUTPUT)await page.screenshot({path:path.join(process.env.PHOTO_OUTPUT,name+'-'+width+'.png')});};
  const viewer=page.locator('#catalog-lightbox');
  async function inspect(selector,expected) {
    const trigger=page.locator(selector+' catalog-photo button').first();
    await trigger.click();
    await viewer.waitFor();
    const ready=()=>page.waitForFunction(()=>document.querySelector('#catalog-lightbox img')?.naturalWidth>0);
    await ready();
    assert.match(await viewer.innerText(),expected);
    assert.ok(await viewer.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    const src=await viewer.locator('img').getAttribute('src');
    assert(approved.has(src));
    await page.keyboard.press('ArrowRight');await ready();
    assert.notEqual(await viewer.locator('img').getAttribute('src'),src);
    await viewer.getByLabel('Zoom in').click();
    assert.equal(await viewer.getByLabel('Reset zoom').textContent(),'150%');
    await viewer.getByLabel('Reset zoom').click();
    await page.keyboard.press('ArrowLeft');await ready();
    assert.equal(await viewer.locator('img').getAttribute('src'),src);
    await shot(selector.slice(1).split(' ')[0]);
    assert.match(await viewer.locator('a').getAttribute('href'),/^https:\/\//);
    await page.keyboard.press('Escape');
    await viewer.waitFor({state:'detached'});
    assert(await trigger.evaluate(t=>t===document.activeElement));
  }
  try {
    await goto(forge+'/browse/');
    await page.fill('#global-search-input',target);
    await page.locator('.browse-item-name').first().click();
    await inspect('#detail-content',/Matching product listing/);
    assert(await page.isVisible('#detail-title'));
    await page.keyboard.press('Escape');
    console.log(width,'PASS Browse full-size view, zoom, next, previous, source and focus return');
    for (const [key,label] of samples) {
      const [kind,id]=key.split(':');
      const row=records.get(key);
      await goto(forge+'/dossier/?'+(kind==='part'?'component':'platform')+'='+id);
      if (['shared_variant','supplier_example','reference','dedicated','cross_listing','family','family_example','option_listing'].includes(row.method)) {
        const frame=page.locator('main catalog-photo button');
        await frame.waitFor();
        assert.equal(await frame.getAttribute('aria-description'),row.caption);
        assert.equal(await frame.locator('.photo-note').textContent(),row.caption);
      }
      await page.locator('main catalog-photo button').click();
      await viewer.waitFor();
      const image=viewer.locator('img');
      await image.evaluate(img=>img.decode());
      assert.equal(await image.getAttribute('src'),row.photos[0].url);
      assert.match(await viewer.innerText(),label);
      assert.equal(await viewer.getByText('View source',{exact:false}).getAttribute('href'),row.source);
      if (row.credit) {
        assert.equal(await viewer.getByText(row.credit.license).getAttribute('href'),row.credit.url);
      }
      assert.ok(await viewer.evaluate(n=>n.scrollWidth<=n.clientWidth+1 && n.scrollHeight<=n.clientHeight+1));
      await shot(id);
      await viewer.getByLabel('Close photo viewer').click();
      await viewer.waitFor({state:'detached'});
      if (row.method==='dedicated') {
        const wrong = await page.locator('main catalog-photo').evaluate(async el => {
          const copy=el.cloneNode(false);
          copy.dataset.option='different option';
          el.after(copy);
          await new Promise(resolve=>requestAnimationFrame(resolve));
          const rejected=!!copy.querySelector('.photo-missing') && !copy.querySelector('img');
          copy.remove();
          return rejected;
        });
        assert.ok(wrong,'A changed option must lose the reviewed photo');
      }
    }
    console.log(width,'PASS variant IDs, alternate supplier, license and aircraft dossiers');
    await goto(forge+'/builder/');
    await page.waitForSelector('.part-details');
    await page.fill('#search',target);
    await page.locator('[data-pid="'+target+'"] .part-details').first().click();
    await inspect('#modal-img-ph',/Matching product listing/);
    await page.keyboard.press('Escape');
    await page.fill('#search','MTR-1006-K1750');
    await page.waitForSelector('.part-details catalog-photo .photo-missing');
    assert.equal(await page.locator('.part-details catalog-photo img').count(),0);
    console.log(width,'PASS Builder and variant isolation');
    await goto(forge+'/platforms/');
    await page.fill('#plat-search','Skydio X10D');
    await page.locator('.plat-card[data-id="MDL-2003"]').click();
    await inspect('#plat-modal-content',/Reviewed aircraft image/);
    await goto(patterns+'/patterns/');
    await page.locator('.tab[data-tab="platforms"]').click();
    const cards=page.locator('#platform-list catalog-photo');
    await cards.nth(7).waitFor();
    assert.equal(await cards.count(),8);
    for (const card of await cards.all()) {
      await card.scrollIntoViewIfNeeded();
      const thumb=card.locator('img');
      await thumb.waitFor();
      await thumb.evaluate(i=>i.decode());
      assert(await thumb.evaluate(i=>i.naturalWidth>=120));
    }
    assert.match(await page.locator('#platform-list').innerText(),/illustration/);
    assert.match(await page.locator('#platform-list').innerText(),/unconfirmed/);
    await inspect('#platform-list [data-plat-idx="0"]',/Skydio X10D/);
    console.log(width,'PASS Forge aircraft and Patterns linked photos');
    offline=true;
    await goto(forge+'/browse/');
    await page.fill('#global-search-input',target);
    await page.locator('.browse-item-name').first().click();
    for(let i=0; i<100 && blocked<3; i++) await page.waitForTimeout(50);
    assert.ok(blocked>=3,'All three remote images should fail before checking fallback');
    await page.waitForFunction(()=>document.querySelector('#detail-content catalog-photo .photo-missing') && document.querySelector('#detail-title'));
    assert(await page.isVisible('#detail-title'));
    assert.deepEqual(errors,[]);assert.deepEqual(leaks,[]);assert(attempted>=8);
    console.log(width,'PASS fallback, no referrer leaks, no exceptions');
  } catch(e) {
    console.error(width,page.url(),errors,await page.locator('catalog-photo').count(),attempted);
    await shot('error');
    throw e;
  } finally {await ctx.close();}
}
(async()=>{const browser=await chromium.launch();try{for(const width of [1366,390])await run(browser,width);}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
