// Run against an offline build, a pinned production build, or the two live
// public hosts. All browser writes are restricted to the ephemeral profile.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
import {projectDaily} from '../forge-source/patterns-daily.mjs';
import research from '../forge-source/ask-pie-retrieval.js';

const live = process.argv[2] === '--live';
const root = path.resolve(process.argv[2] || 'build');
const forge = 'https://uas-forge.com', patterns = 'https://uas-patterns.com';
const browser = await chromium.launch({headless:true});
const context = await browser.newContext({viewport:{width:1366,height:900},serviceWorkers:'block'});
const page = await context.newPage();
const errors = [];
const index = {schema_version:1,meta:{input_revision:'fixture'},counts:{article:1},
  records:research.articleRecords([{aid:'example',title:'Drone delivery',
  url:'https://example.org/report',pub_date:'2025-01-01'}]).map(research.compactRecord)};
let catalogs = [], flagsAvailable = true;
page.on('pageerror',error=>errors.push(error.message));
page.setDefaultTimeout(15000);
await context.route('**/*',async route=>{
  const request = route.request(), url = new URL(request.url());
  if (request.method()!=='GET' || ![forge,patterns].includes(url.origin)) return route.abort();
  if (url.pathname.endsWith('forge_database.json')) catalogs.push(url.href);
  if (live) return route.continue();
  if (url.pathname.startsWith('/api/')) {
    const type = url.searchParams.get('type');
    if (type==='flags' && flagsAvailable) return route.fulfill({json:{data:[{
      last_verified_at:new Date().toISOString(),flag_type:'grayzone', entity_id:'unrelated',title:'Should never match'}]}});
    if (type==='daily_changes') {
      const rows = Array.from({length:14},(_,i)=>({id:String(i),title:'News '+i,
        last_verified_at:'2026-01-01',change_kind:i?'unchanged':'changed',
        change_schema_version:1,comparison_baseline_established:true}));
      return route.fulfill({json:{data:projectDaily(rows,url.searchParams,Date.parse('2026-01-01'))}});
    }
    if (type==='research_index') return route.fulfill({json:{data:research.projectResearch(index,url.searchParams)}});
    if (type==='data_quality_score') return route.fulfill({json:{data:{dimensions:{
      source_coverage:{components:{healthy_active_sources:4,active_sources:7}}}}}});
    return route.fulfill({status:503,json:{error:'unavailable'}});
  }
  const file = path.resolve(root,'.'+url.pathname+(url.pathname.endsWith('/')?'index.html':''));
  if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) return route.fulfill({status:404,body:'Missing file'});
  if (url.pathname==='/static/forge_database.json') {
    const db = JSON.parse(fs.readFileSync(file));
    assert.ok(!db.components.uas_nexus_syndicate);
    // Simulate a slow catalog rather than relying on a fast local connection.
    await new Promise(resolve=>setTimeout(resolve,200));
    return route.fulfill({json:db});
  }
  return route.fulfill({path:file,...(file.endsWith('.mjs')?{contentType:'application/javascript'}:{})});
});
async function go(url) {
  catalogs=[];
  const response = await page.goto(url,{waitUntil:'domcontentloaded'});
  assert.equal(response.status(),200,url);
}
function checkDownloads(expected) {
  assert.equal(catalogs.length,expected,page.url()+' '+JSON.stringify(catalogs));
  for(const url of catalogs) assert.match(url,/forge_database\.json\?v=[a-f0-9]+$/);
}
const text = selector => page.locator(selector).first().innerText();
try {
  await go(forge+'/browse/');
  await page.fill('#global-search-input','FC-1009');
  await page.waitForSelector('.browse-item-build');
  checkDownloads(1);
  await page.locator('.browse-item-name').first().click();
  assert.match(await text('#detail-content'),/Weight conflict/);
  await page.keyboard.press('Escape');
  await page.locator('.browse-item-build').first().click();
  await page.waitForSelector('[data-quantity]',{state:'attached'});
  await page.fill('#build-name','Test list');
  await page.click('#rename-build');
  await page.click('#review-build');
  await page.fill('[data-quantity]','4');
  await page.press('[data-quantity]','Tab');
  assert.match(await text('#bom-rows'),/Weight conflict/);
  assert.equal(await text('#bom-weight'),'—');
  const [exported] = await Promise.all([page.waitForEvent('download'),page.click('#btn-export')]);
  const csv = fs.readFileSync(await exported.path(),'utf8');
  assert.match(csv,/Weight conflict/);
  assert.match(csv,/part weights excluded/);
  await page.click('#drawer-close');
  assert.ok(await page.isVisible('#uas-analytics-consent') || await page.isVisible('#uas-analytics-choices') ||
    !await page.locator('#uas-analytics-consent').count());
  assert.ok(!new URL(page.url()).searchParams.has('b'));
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('[data-quantity]')?.value==='4');
  assert.equal(await page.inputValue('#build-name'),'Test list');
  assert.equal(await page.locator('#saved-builds option').count(),2);
  await page.click('#build-cost-link');
  await page.waitForSelector('#bom-output tbody');
  assert.match(await text('#bom-output'),/Weight conflict/);
  await page.locator('details summary').filter({hasText:'Choose a catalog'}).click();
  await page.click('[data-pid="MDL-1000"]');
  assert.doesNotMatch(await text('#bom-output'),/Unknown \(RCV-/);
  assert.match(await text('#bom-output'),/iFlight ELRS Nano/);
  await go(forge+'/builder/');
  await page.waitForSelector('#delete-build:enabled');
  checkDownloads(1);
  page.once('dialog',d=>d.accept());
  await page.click('#delete-build');
  await page.waitForFunction(()=>document.querySelector('#saved-builds').options.length===1);
  console.log('PASS Forge search, weight conflict, save/reload, Cost, receiver and list deletion');
  await go(forge+'/platforms/');
  await page.waitForSelector('.plat-chip');
  const blue=page.locator('.plat-chip').filter({hasText:/^Blue UAS$/i});
  assert.equal(await blue.count(),1);
  await blue.click();
  const count=await page.locator('#plat-grid > *').count();
  checkDownloads(1);
  await page.reload();await blue.waitFor();
  assert.equal(await page.locator('#plat-grid > *').count(),count);
  assert.match(await text('#plat-ndaa-count'),/unverified/i);
  await page.locator('.plat-chip').first().click();
  await page.waitForFunction(()=> !document.getElementById('platform-flag-status').textContent);
  if (!live) {
    assert.doesNotMatch(await text('#plat-grid'),/GRAY ZONE/);
    flagsAvailable=false;
    await page.reload();
    await page.waitForFunction(()=>document.getElementById('platform-flag-status').textContent.includes('unavailable'));
  }
  console.log('PASS Forge platform filter, evidence state and research feed');
  await go(patterns+'/patterns-home/?state=unchanged');
  await page.waitForSelector('.daily-title');
  assert.match(await text('[data-status]'),/No material change/);
  await page.click('[data-next]');
  await page.waitForFunction(()=>document.querySelector('[data-status]').textContent.includes('Showing 11'));
  await page.fill('#daily-workspace input','NoSuchTopicExample');
  await page.press('#daily-workspace input','Enter');
  await page.waitForFunction(()=>document.querySelector('[data-status]').textContent.startsWith('0 matching'));
  assert.match(await text('#daily-coverage'),/collectors healthy/);
  checkDownloads(0);
  await go(patterns+'/ask-pie/');
  await page.fill('#ask-query','drone');await page.press('#ask-query','Enter');
  await page.waitForSelector('#save-packet:enabled');
  await page.goBack();
  await page.waitForFunction(()=>document.querySelector('#save-packet').disabled);
  assert.equal(await page.isVisible('#answer-summary'),false);
  assert.equal(await page.isEnabled('#export-packet'),false);
  await page.goForward();await page.waitForSelector('#save-packet:enabled');
  checkDownloads(0);
  console.log('PASS Patterns coverage, filtered totals, pagination, empty results and research history');
  for(const [url,expected] of [[forge+'/',0],[forge+'/compare/',1],[patterns+'/priorities/',0],
      [patterns+'/miner-health/',0],[patterns+'/forecast-accountability/',0]]) {
    // A page can finish loading before Playwright receives its fetch event.
    // Wait for the expected catalog response, then check the exact request count.
    if (expected) {
      await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname==='/static/forge_database.json' && r.ok()),
        go(url)
      ]);
    } else {
      await go(url);
    }
    await page.waitForLoadState('load');
    checkDownloads(expected);
  }
  await go(forge+'/browse/');
  await page.fill('#global-search-input','CAM-1001');
  await page.locator('.browse-item-name').first().click();
  assert.match(await text('#detail-content'),/Camera without cable/);
  assert.match(await text('#detail-content'),/11\.8/);
  assert.match(await text('#detail-content'),/Source checked 2026-12-26/);
  await page.keyboard.press('Escape');
  await page.fill('#global-search-input','FRM-1001');
  await page.locator('.browse-item-name').filter({hasText:'Mario 5 XH Arm'}).first().click();
  assert.match(await text('#detail-content'),/13\.11/);
  assert.doesNotMatch(await text('#detail-content'),/Weight conflict/);
  assert.ok(await page.locator('#detail-content a[href*="speedybee-mario-5-xh-arm"]').count());
  console.log('PASS reviewed mass and source on Forge');
  await page.keyboard.press('Escape');
  await page.fill('#global-search-input','RX-MAFIA-RADIOMAS-br3');
  await page.locator('.browse-item-name').filter({hasText:'BR3'}).first().click();
  const hardware = page.locator('#detail-content [data-hardware]');
  assert.match(await hardware.innerText(),/Bandit BR3/);
  assert.match(await hardware.innerText(),/radiomaster.rx_900.br3/);
  assert.equal(await hardware.locator('a[href*="targets.json#L"]').count(),2);
  assert.match(await text('#detail-content'),/5\.5 g/);
  console.log('PASS radio hardware and pinned registry references');
  await page.keyboard.press('Escape');
  await page.fill('#global-search-input','032733835710');
  await page.locator('.browse-item-name').filter({hasText:'V4 Nano'}).first().click();
  const codes = page.locator('#detail-content [data-identifiers]');
  assert.match(await codes.innerText(),/GetFPV SKU 11176.*GTIN 032733835710/);
  assert.equal(await codes.locator('a[href*="dummy-camera-8503"]').count(),1);
  await page.keyboard.press('Escape');
  await page.fill('#global-search-input','HX4-06315');
  await page.locator('.browse-item-name').filter({hasText:'HerePro'}).first().click();
  assert.match(await codes.innerText(),/Part number HX4-06315/);
  await page.keyboard.press('Escape');
  console.log('PASS manufacturer code and barcode lookup on Forge');
  await page.fill('#global-search-input','MTR-1048');
  await page.locator('.browse-item-name').filter({hasText:'ECO II'}).first().click();
  const choice = page.locator('.variant-options a').filter({hasText:'1300KV'});
  assert.match(await choice.innerText(),/47\.6 g/);
  await choice.click();
  const qty = page.locator('[data-quantity="MTR-1048-K1300"]');
  await qty.waitFor({state:'attached'});
  await page.click('#review-build');
  await qty.fill('2');
  await qty.press('Tab');
  await page.selectOption('[data-variant="MTR-1048-K1300"]','MTR-1048-K1500');
  assert.equal(await page.inputValue('[data-quantity="MTR-1048-K1500"]'),'2');
  const [download] = await Promise.all([page.waitForEvent('download'),page.click('#btn-export')]);
  const variantCsv = fs.readFileSync(await download.path(),'utf8');
  assert.match(variantCsv,/1500KV/);
  assert.match(variantCsv,/93\.8/);
  console.log('PASS Forge configuration, changed winding, quantity and export');
  for(const url of [forge+'/platforms/',patterns+'/patterns-home/']) {
    await page.setViewportSize({width:390,height:844});
    await go(url);
    const panel=page.locator('#official-records');
    await panel.locator('summary').click();
    await panel.locator('li a').first().waitFor();
    assert.equal(await panel.locator('li').count(),8);
    await panel.getByRole('button',{name:'Next',exact:true}).click();
    assert.match(await panel.innerText(),/Showing 9/);
    await panel.locator('select').selectOption('NTSB');
    assert.match(await panel.locator('ol').innerText(),/event date/);
    await panel.locator('input').fill('NoSuchTopicExample');
    assert.match(await panel.innerText(),/No matching records/);
    await panel.locator('input').fill('');
    await panel.locator('select').selectOption('Federal Register');
    assert.match(await panel.locator('li a').first().getAttribute('href'),/^https:\/\/www\.federalregister\.gov\/d\//);
    assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1));
    assert.equal(await panel.locator('a[href*="uasdoc.faa.gov"]').count(),1);
  }
  console.log('PASS mobile official source selection, pagination, search and links on both sites');
  assert.deepEqual(errors,[]);
  console.log('PASS catalog request budgets and no browser exceptions');
} finally {await browser.close();}
