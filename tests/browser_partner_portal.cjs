const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

async function checkAccessDrafts(page, db, origin) {
  const {handleEcosystemRequest} = await import('../workers/ecosystem-api.mjs');
  const identity = {subject:'portal-fixture',email:'fixture@example.invalid'};
  const workspace = 'test-catalog';
  const api = '/api/ecosystem/v1';
  const env = {ECOSYSTEM_DB:db};
  const owned = origin+api+'/organizations/'+workspace;
  await db.prepare("INSERT INTO ecosystem_organizations VALUES (?, 'Fixture', 'HYBRID', 1)").bind(workspace).run();
  await db.prepare("INSERT INTO ecosystem_memberships VALUES (?, ?, ?, 'ADMIN', 'ACTIVE', 1)")
    .bind(workspace,identity.subject,identity.email).run();
  await page.route(origin+'/private/catalog/',route=>route.fulfill({
    path:path.resolve(__dirname,'../forge-source/private/catalog.html'),contentType:'text/html',
  }));
  await page.route(origin+'/private'+api+'/**',async route=>{
    const req=route.request();
    const response=await handleEcosystemRequest(new Request(req.url().replace('/private/','/'),{
      method:req.method(),body:req.postData()||undefined,headers:{'Content-Type':'application/json'},
    }),env,identity);
    await route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
  });
  const ready=()=>page.locator('#status:text-is("ACCESS VERIFIED")').waitFor();
  await page.goto(origin+'/private/catalog/');
  await ready();
  for(const resource of ['PRODUCTS','BOMS','OFFERS']){
    await page.selectOption('#resource',resource);
    const [record]=JSON.parse(await page.inputValue('#records'));
    if(resource==='PRODUCTS')Object.assign(record,{productKind:'COMPONENT',completionState:'COMPLETE',description:record.name});
    const response=await handleEcosystemRequest(new Request(owned+'/'+resource.toLowerCase(),{
      method:'POST',body:JSON.stringify(record),
    }),env,identity);
    assert.equal(response.status,201,await response.text());
  }
  await page.reload();
  await ready();
  for(const resource of ['PRODUCTS','BOMS','OFFERS']){
    const card=page.locator('#records-list .card').filter({has:page.getByText(resource,{exact:true})});
    await card.getByRole('button',{name:'Edit draft'}).click();
    const [record]=JSON.parse(await page.inputValue('#records'));
    assert.ok(!('isComplete' in record) && !('customerVisible' in record));
    await page.locator('#preflight').click();
    await page.locator('#status:text-is("PREFLIGHT PASSED")').waitFor();
  }
  const product=page.locator('#records-list .card').filter({has:page.getByText('PRODUCTS',{exact:true})});
  const action=name=>product.getByRole('button',{name,exact:true}).click();
  await action('Submit for review');
  await action('Publish');
  await action('Create revision');
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('New revision identifier').fill('r2');
  await dialog.getByRole('button',{name:'Prepare revision'}).click();
  await page.locator('#status:text-is("NEW REVISION READY")').waitFor();
  const [next]=JSON.parse(await page.inputValue('#records'));
  assert.equal(next.supersedesRevision,'r1');
  assert.equal(next.revision,'r2');
  let requests=0;
  page.on('request',req=>{if(req.url().endsWith('/withdraw'))requests++});
  await action('Withdraw');
  const reason=dialog.getByLabel('Reason for withdrawal');
  const confirm=dialog.getByRole('button',{name:'Confirm withdrawal'});
  assert.ok(await confirm.isDisabled());
  await reason.fill('   ');
  assert.ok(await confirm.isDisabled());
  await dialog.getByRole('button',{name:'Cancel'}).click();
  await action('Withdraw');
  assert.equal(await reason.inputValue(),'');
  assert.equal(requests,0);
  await reason.fill('  Retired  ');
  await confirm.click();
  await product.locator('.state:text-is("WITHDRAWN")').waitFor();
  assert.equal(requests,1);
  const row=await db.prepare('SELECT withdrawal_reason FROM ecosystem_product_revisions WHERE organization_id=? AND product_id=?').bind(workspace,next.productId).first();
  assert.equal(row.withdrawal_reason,'Retired');
  console.log('Access portal draft round trips, review, publication, revision and withdrawal passed.');
}

(async () => {
  const { partnerRuntime } = await import('./partner_runtime.mjs');
  const { runtime, db } = await partnerRuntime();
  const { deliverPartnerEmails } = await import('../workers/partner-email-worker.mjs');
  const messages=[];
  const deliver=()=>deliverPartnerEmails({ECOSYSTEM_DB:db,EMAIL:{async send(message){messages.push(message)}}});
  const browser = await chromium.launch({ headless:true, ...(process.env.AUDIT_CHROMIUM ? {executablePath:process.env.AUDIT_CHROMIUM} : {}) });
  const directory = path.resolve(process.argv[2] || 'build');
  const origin = 'https://forge.test.localhost';
  const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'};
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  try {
    await page.route('**/*',async route=>{
      const request=route.request(), url=new URL(request.url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname.startsWith('/api/ecosystem/v1/')) {
        const response=await runtime.dispatchFetch(request.url(),{method:request.method(),headers:await request.allHeaders(),...(request.postData()?{body:request.postData()}: {})});
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
      }
      const file=path.join(directory,url.pathname.endsWith('/')?url.pathname+'index.html':url.pathname);
      if(fs.existsSync(file)&&fs.statSync(file).isFile())return route.fulfill({status:200,contentType:types[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});
      return route.fulfill({status:404,body:'Missing local artifact'});
    });
    await page.goto(origin+'/partners/');
    const consent = page.locator('#uas-analytics-consent [data-reject]');
    if (await consent.isVisible()) await consent.click();
    assert.equal(await page.locator('#account-panel').isVisible(),true);
    assert.equal(await page.locator('#partner-workspace').isVisible(),false);
    for(const width of [320,390,1440]) {
      await page.setViewportSize({width,height:1000});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Account page must reflow at '+width);
    }
    await page.locator('#account-name').fill('Browser Partner');
    await page.locator('#company-name').fill('Browser OEM');
    await page.locator('#account-email').fill('browser@example.com');
    await page.locator('#account-password').fill('a synthetic browser test passphrase');
    await page.locator('#account-submit').click();
    await page.locator('#partner-workspace').waitFor({state:'visible'});
    assert.equal(await page.locator('#account-panel').isVisible(),false);
    assert.match(await page.locator('#identity').innerText(),/browser@example.com/);
    const product=[{productId:'browser-motor',revision:'r1',manufacturerName:'Browser OEM',partNumber:'MOTOR-42',name:'Browser motor',category:'MOTOR',compatibilityTags:['voltage:6s'],lifecycle:'ACTIVE',evidenceRefs:['datasheet:browser-motor']}];
    await page.locator('#file').setInputFiles({name:'products.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(product))});
    await page.locator('#save-drafts').click();
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='DRAFTS SAVED');
    await page.locator('#records-list .card').waitFor();
    await page.reload();
    await page.locator('#partner-workspace').waitFor({state:'visible'});
    await page.locator('#records-list button').filter({hasText:'Edit draft'}).click();
    await page.locator('#records').fill(JSON.stringify([{...product[0],name:'Updated browser motor'}]));
    await page.locator('#save-drafts').click();
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='DRAFTS SAVED');
    await page.locator('#resource').selectOption('BOMS');
    const org=await page.locator('#org-select').inputValue();
    const bom=[{bomId:'browser-bom',revision:'r1',productId:'browser-motor',productRevision:'r1',evidenceRefs:['drawing:browser-bom'],lines:[{lineId:'motor-line',slot:'motor',quantity:1,manufacturerId:org,productId:'browser-motor',productRevision:'r1',requiredCompatibilityTags:[],substitutionsAllowed:false}]}];
    const csv='bomId,revision,productId,productRevision,lines,evidenceRefs\n'+[bom[0].bomId,bom[0].revision,bom[0].productId,bom[0].productRevision,JSON.stringify(bom[0].lines),JSON.stringify(bom[0].evidenceRefs)].map(value=>'"'+value.replace(/"/g,'""')+'"').join(',');
    await page.locator('#file').setInputFiles({name:'bom.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
    await page.locator('#save-drafts').click();
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='DRAFTS SAVED');
    await page.locator('#records-list .card').filter({hasText:'browser-bom'}).waitFor();
    for(const width of [320,390,1440]) {
      await page.setViewportSize({width,height:1000});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Workspace must reflow at '+width);
    }
    fs.mkdirSync('.local/design-review',{recursive:true});
    await page.screenshot({path:'.local/design-review/partner-workspace.png',fullPage:true});
    await page.locator('#logout').click();
    await page.locator('#account-panel').waitFor({state:'visible'});
    assert.equal(await page.locator('#partner-workspace').isVisible(),false);
    assert.equal(await page.locator('#records').inputValue(),'[]');
    await page.locator('#account-password').fill('incorrect password');
    await page.locator('#account-submit').click();
    await page.waitForFunction(()=>document.querySelector('#account-message').textContent.includes('incorrect'));
    await page.locator('#account-password').fill('a synthetic browser test passphrase');
    await page.locator('#account-submit').click();
    await page.locator('#partner-workspace').waitFor({state:'visible'});
    await page.locator('#records-list .card').filter({hasText:'browser-bom'}).waitFor();
    await page.locator('#records-list .card').filter({hasText:'browser-motor'}).getByRole('button',{name:'Edit draft'}).click();
    assert.equal(JSON.parse(await page.locator('#records').inputValue())[0].name,'Updated browser motor');
    assert.equal(await page.locator('#verification-note').isVisible(),true);
    await deliver();
    const verification=messages.at(-1).text.match(/#verify=([0-9a-f]{64})/)[1];
    await page.goto(origin+'/partners/#verify='+verification);
    await page.getByRole('button',{name:'Verify email',exact:true}).click();
    await page.locator('#partner-workspace').waitFor({state:'visible'});
    assert.equal(await page.locator('#verification-note').isVisible(),false);
    assert.equal(await page.evaluate(()=>location.hash),'');
    assert.equal(await page.locator('script[src*="analytics-consent"]').count(),0);
    const motor=()=>page.locator('#records-list .card').filter({hasText:'browser-motor'});
    await motor().getByRole('button',{name:'Edit draft'}).click();
    await page.locator('#product-description').fill('A finished motor listing with supporting datasheet evidence.');
    await page.locator('#product-kind').selectOption('COMPONENT');
    await page.locator('#product-complete').check();
    await page.locator('#apply-product-details').click();
    await page.locator('#save-drafts').click();
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='DRAFTS SAVED');
    await motor().getByRole('button',{name:'Check completeness'}).click();
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='COMPLETENESS CHECK');
    assert.equal(JSON.parse(await page.locator('#result').innerText()).isComplete,true);
    await motor().getByRole('button',{name:'Submit for review'}).click();
    await motor().getByText('REVIEWED',{exact:true}).waitFor();
    // Explicit local role fixture, never a production authorization path.
    await db.prepare("INSERT INTO ecosystem_partner_reviewers (account_id,status,assigned_by,assigned_at_ms) SELECT account_id,'ACTIVE','browser-fixture',? FROM ecosystem_partner_accounts WHERE email = 'browser@example.com'").bind(Date.now()).run();
    await page.reload();
    await page.locator('#reviewer-panel').waitFor({state:'visible'});
    await page.getByRole('button',{name:'Inspect product and BOM'}).click();
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='PRODUCT REVIEW');
    assert.match(await page.locator('#result').innerText(),/datasheet:browser-motor/);
    await page.getByRole('button',{name:'Approve publication'}).click();
    await page.getByRole('button',{name:'Confirm publication'}).click();
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='PRODUCT PUBLISHED');
    await page.reload();
    await motor().getByText('Visible to customers',{exact:true}).waitFor();
    await page.selectOption('#resource','OFFERS');
    const [offer]=JSON.parse(await page.inputValue('#records'));
    assert.equal(offer.supplierId,org);
    assert.equal(offer.productManufacturerId,org);
    assert.equal(offer.productId,product[0].productId);
    assert.equal(offer.productRevision,product[0].revision);
    const downloadReady=page.waitForEvent('download');
    await page.locator('#template').click();
    const file=await downloadReady;
    const [downloaded]=JSON.parse(fs.readFileSync(await file.path(),'utf8'));
    assert.equal(downloaded.supplierId,org);
    assert.equal(downloaded.productId,offer.productId);
    await page.locator('#preflight').click();
    await page.locator('#status:text-is("PREFLIGHT PASSED")').waitFor();
    await page.locator('#save-drafts').click();
    const offerCard=page.locator('#records-list .card').filter({hasText:offer.offerId});
    await offerCard.getByRole('button',{name:'Submit for review'}).click();
    const pending=page.locator('#review-queue .card').filter({hasText:offer.offerId});
    await pending.getByText('Inspect offer and evidence').click();
    assert.match(await pending.locator('pre').innerText(),/erp:offer-1/);
    await page.setViewportSize({width:375,height:900});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await pending.getByRole('button',{name:'Approve offer'}).click();
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await pending.getByRole('button',{name:'Approve offer'}).click();
    await page.getByRole('button',{name:'Confirm publication'}).click();
    await page.locator('#status:text-is("OFFER PUBLISHED")').waitFor();
    await pending.waitFor({state:'detached'});
    await offerCard.getByText('Visible to customers',{exact:true}).waitFor();
    await page.locator('#review-refresh').click();
    await page.locator('#review-queue .empty').waitFor();
    await page.setViewportSize({width:1440,height:1000});
    console.log('Workspace offer editor and download, review, cancellation, publication and queue refresh passed.');
    await page.locator('#logout').click();
    await page.locator('#forgot-password').click();
    await page.locator('#account-email').fill('browser@example.com');
    await page.locator('#account-submit').click();
    await page.waitForFunction(()=>document.querySelector('#account-message').textContent.includes('password reset link'));
    await deliver();
    const reset=messages.at(-1).text.match(/#reset=([0-9a-f]{64})/)[1];
    await page.goto(origin+'/partners/#reset='+reset);
    const nextPassword='a changed synthetic browser passphrase';
    await page.locator('#account-password').fill(nextPassword);
    await page.locator('#confirm-password').fill('mismatched synthetic passphrase');
    await page.locator('#account-submit').click();
    await page.waitForFunction(()=>document.querySelector('#account-message').textContent.includes('do not match'));
    await page.locator('#confirm-password').fill(nextPassword);
    await page.locator('#account-submit').click();
    await page.waitForFunction(()=>document.querySelector('#account-message').textContent.includes('Password updated'));
    assert.equal(await page.evaluate(()=>location.hash),'');
    await page.locator('#account-email').fill('browser@example.com');
    await page.locator('#account-password').fill(nextPassword);
    await page.locator('#account-submit').click();
    await page.locator('#partner-workspace').waitFor({state:'visible'});
    await motor().getByText('Visible to customers',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    await page.locator('#logout').click();await page.locator('#show-signup').click();
    await page.screenshot({path:'.local/design-review/partner-signup.png',fullPage:true});
    await checkAccessDrafts(page,db,origin);
    assert.deepEqual(errors,[]);
    console.log('Partner browser acceptance passed: signup, JSON/CSV drafts, edit, email verification, completeness, reviewer publication, password recovery, session persistence, and phone/desktop reflow.');
  } finally { await browser.close(); await runtime.dispose(); }
})().catch(error=>{console.error(error);process.exitCode=1});
