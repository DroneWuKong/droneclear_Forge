// Exercise built private pages in memory through the real Pages gate. No listening port.
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../build');
const site = 'https://forge.test';
const reviewPath = '/private/data/ddg-review.json';
const d = JSON.parse(fs.readFileSync(root + reviewPath, 'utf8'));
const secret = randomUUID();
const mime = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.md':'text/plain'};
const expected = (stage, key) => d[stage][key].length;
async function run() {
  const { onRequest } = await import('../functions/private/[[path]].js');
  const browser = await chromium.launch();
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({viewport:{width,height:900},serviceWorkers:'block'});
      page.setDefaultTimeout(6000);
      const errors = [];
      let offline = false, corrupt = '';
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== site) return route.abort();
        const asset = url.pathname + (url.pathname.endsWith('/') ? 'index.html' : '');
        const next = async () => {
          if (offline && asset === reviewPath) return new Response('',{status:503});
          if (asset === corrupt) return new Response('invalid file');
          if (!fs.existsSync(root + asset)) return new Response('',{status:404});
          return new Response(fs.readFileSync(root + asset),{headers:{'Content-Type':(mime[path.extname(asset)]||'application/octet-stream')+'; charset=utf-8'}});
        };
        const response = asset.startsWith('/private/') ? await onRequest({
          request:new Request(req.url(),{method:req.method(),headers:await req.allHeaders(),body:req.postData()||undefined}),
          env:{PRIVATE_GATE_SECRET:secret}, next
        }) : await next();
        // Playwright only intercepts the first request in a redirect chain.
        // Let Chromium store the real cookie and navigate explicitly below.
        if (response.status === 303) {
          assert.equal(response.headers.get('location'),'/private/');
          return route.fulfill({status:200,headers:{'set-cookie':response.headers.get('set-cookie')},body:'Signed in'});
        }
        await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
      });
      for (const route of [reviewPath, '/private/dossiers/ddg-program-update.md', '/private/']) {
        const guest = await page.goto(site + route);
        assert.equal(guest.status(),401);
        assert.equal(guest.headers()['cache-control'],'no-store');
      }
      await page.locator('#access-password').fill(secret);
      await page.getByRole('button',{name:'Enter',exact:true}).click();
      await page.getByText('Signed in',{exact:true}).waitFor();
      await page.goto(site+'/private/');
      await page.locator('.ddg-metrics').waitFor();
      const capture = async name => {
        const size = await page.evaluate(() => document.documentElement.scrollWidth);
        assert.ok(size<=width+1, name + ' overflows at '+width+' by '+(size-width));
        if (process.env.PREVIEW_DIR) await page.screenshot({path:path.join(process.env.PREVIEW_DIR,name+'-'+width+'.png')});
      };
      await capture('home');
      await page.locator('.ddg-metrics a[href$="#g3"]').click();
      await page.locator('#review-g3 tbody').waitFor();
      assert.equal(await page.locator('#review-g3 tbody tr').count(),expected('phase_3','invitees'));
      await capture('tracker');
      for(const [tab, count] of [['g25',expected('phase_2_5','winners')],['g2',expected('phase_2','rows')],['g1',expected('phase_1','rows')]]){
        await page.locator('button[data-phase="'+tab+'"]').click();
        assert.equal(await page.locator('#review-'+tab+' tbody tr').count(),count);
        if (tab==='g25') await capture('results');
      }
      await page.locator('button[data-phase="g3"]').click();
      const chosen = d.disclosures.find(item=>d.phase_3.invitees.some(r=>r.dossier===item.dossier));
      await page.locator('#review-g3 a[href$="#'+chosen.dossier+'"]').click();
      await page.locator('.reader .ddg-review').waitFor();
      assert.ok((await page.locator('.reader').innerText()).includes(chosen.note));
      await capture('profile');
      await page.locator('#ddg-program-update a[href$="#ddg-program-update"]').click();
      await page.locator('#reader h1').waitFor();
      await page.waitForFunction(()=>location.hash==='#ddg-program-update' && !!document.querySelector('#reader table'));
      await capture('note');
      await page.locator('#ddg-program-update a[href*="/private/data/"]').click();
      await page.locator('#bRaw').click();
      assert.ok((await page.locator('#out').innerText()).includes(d.revision));
      assert.ok((await page.locator('.ds-link.active .sz').textContent()).includes(d.reviewed_on));
      await page.locator('#filter').fill(d.revision);
      assert.ok((await page.locator('#out').innerText()).includes(d.revision));
      assert.equal((await page.locator('#out').innerText()).trim().split('\n').length,1);
      await page.locator('#filter').fill('');
      assert.equal(JSON.parse(await page.locator('#out').innerText()).revision,d.revision);
      await page.getByText('File verified',{exact:true}).waitFor();
      const [download] = await Promise.all([page.waitForEvent('download'),page.locator('#reader a[download]').click()]);
      // Chromium sends file transfers outside the in-memory route handler.
      assert.equal(download.suggestedFilename(),path.basename(reviewPath));
      await capture('data');
      for(const sub of ['supply-web','components-bom','drone-config']) {
        const response=await page.goto(site+'/private/'+sub+'/');
        assert.equal(response.headers()['cache-control'],'no-store');
        assert.match(response.headers()['x-robots-tag'],/noindex/);
        await page.locator('#ddg-program-update a').first().waitFor();
        if(sub==='components-bom'){
          await page.locator('#cards .card table').first().waitFor();
          await capture('components');
          await page.locator('#showgaps').check();
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        }
        if(sub==='drone-config'){
          await page.locator('#seg-prop button').first().waitFor();
          await page.locator('#budget').fill('0');
          await page.locator('#go').click();
          const selectedFrame=await page.locator('#results tbody tr:first-child .pname b').innerText();
          assert.match(selectedFrame,/\bframe(?:s|set)?\b/i);
          assert.doesNotMatch(selectedFrame,/\b(guards?|plates?|walls?|adapters?)\b/i);
          await page.locator('#budget-status').waitFor();
          assert.match(await page.locator('#budget-status').innerText(),/Over budget|Budget unverified/);
          assert.equal(await page.locator('#send').isEnabled(),false);
          assert.equal(await page.locator('#results .alert.ok:visible').count(),0);
          await page.locator('#budget').fill('');
          assert.equal(await page.locator('#send').isEnabled(),true);
          await page.locator('#ndaa').check();
          assert.equal(await page.locator('#results .pname:not(:has(.tag.ndaa))').count(),0);
          await page.locator('#ndaa').uncheck();
          await capture('configurator');
        }
      }
      await page.goto(site+'/private/models/');
      await page.locator('#verify-files').click();
      const packages=await page.locator('#bundles a[download]').count();
      await page.getByText(new RegExp(packages+' of '+packages+' downloads verified')).waitFor({timeout:20000});
      await capture('downloads');
      const link=page.locator('#bundles a[download]').first();
      corrupt=await link.getAttribute('href');
      await page.locator('#verify-files').click();
      await page.getByText(/File mismatch for/).waitFor();
      corrupt=reviewPath;
      await page.goto(site+'/private/data/#ddg-review.json');
      await page.getByText(/file differs from this release/).waitFor();
      corrupt='';
      offline=true;
      await page.goto(site+'/private/ddg/#g25');
      await page.getByText('Review unavailable. Reload to retry.',{exact:true}).filter({visible:true}).waitFor();
      assert.equal(await page.locator('#review-g25 tr').count(),0);
      assert.deepEqual(errors,[]);
      console.log('Private launch, gate, tabs, disclosure, research note, raw data, linked pages and outage passed at '+width+'px.');
      await page.close();
    }
  } finally { await browser.close(); }
}
run().catch(e=>{console.error(e); process.exitCode=1;});
