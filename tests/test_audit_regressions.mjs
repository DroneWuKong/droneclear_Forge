import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { verifyAccessToken, createSession, verifySession } from '../workers/access-auth.mjs';
import { onRequest } from '../functions/private/[[path]].js';
import data from '../workers/forge-data.js';
import freshness from '../forge-source/data-freshness.js';
import codex from '../workers/codex-proxy.js';
import WingmanEvidence from '../forge-source/wingman-evidence.js';
import groq from '../workers/groq-proxy.js';
import gemini from '../workers/gemini-proxy.js';
import claude from '../workers/claude-proxy.js';
import forecasts from '../forge-source/forecast-accountability-model.js';
import { budgetDecision } from '../workers/proxy-policy.mjs';

test('forecast accuracy excludes legacy and revoked verdicts', () => {
  const source = fs.readFileSync(new URL('../forge-source/forecast-accountability.html', import.meta.url), 'utf8');
  const predicate = source.match(/function isGraded\(o\)\{[^\n]+\}/)[0];
  const context = vm.createContext({ForecastAccountability: forecasts});
  vm.runInContext(predicate, context);
  assert.equal(context.isGraded({was_correct:true}), false);
  const row = {was_correct:true, resolution_method:'reviewed-evidence-v2', calibration_eligible:true,
    record_type:'forecast', cohort:'prospective-v1', prediction_id:'forecast-one', issuance_id:'forecast-one', issuance_sha256:'a'.repeat(64),
    predicted_probability:0.8, resolution_outcome:'confirmed', event:'Future event', issued_at:'2026-08-01T00:00:00Z',
    resolution_criteria:{event:'Future event',entities:['Acme'],direction:'occurs',threshold:'One event',ambiguity_policy:'Unresolved if unclear',
      resolution_sources:['https://example.com/'],window_start:'2026-08-02T00:00:00Z',window_end:'2026-09-01T00:00:00Z'},
    evidence_review:{prediction_id:'forecast-one',issuance_sha256:'a'.repeat(64),criteria_sha256:'b'.repeat(64),prediction_sha256:'c'.repeat(64),evidence_sha256:'d'.repeat(64),verdict:'confirmed',reviewed_by:'analyst',reviewed_at:'2026-09-10T00:00:00Z',evidence:[{url:'https://example.com/evidence',published_at:'2026-09-02T00:00:00Z',event_date:'2026-08-20T00:00:00Z',excerpt:'Review evidence'}]}};
  assert.equal(context.isGraded(row), true);
  assert.equal(context.isGraded({...row,resolution_method:'reviewed-evidence-v1'}), false);
  assert.equal(context.isGraded({...row, review_status:'needs_review'}), false);
  assert.equal(context.isGraded({...row, calibration_eligible:false}), false);
});

test('private assets reject spoofed identity and malformed cookies', async () => {
  for (const headers of [{ 'Cf-Access-Jwt-Assertion': 'fake' }, { 'Cf-Access-Authenticated-User-Email': 'fake@example.com' }, { Cookie: 'pg=%E0%A4%A' }]) {
    let next = false;
    const response = await onRequest({ request: new Request('https://local.invalid/private/x', { headers }), env: { PRIVATE_GATE_SECRET: 'test-password' }, next() { next = true; return new Response('private'); } });
    assert.equal(next, false); assert.equal(response.status, 401);
  }
});
test('password session is signed, expiring, tamper resistant and contains no password', async () => {
  const session = await createSession('secret-test-value', 60, 100000);
  assert.ok(!session.includes('secret-test-value'));
  assert.equal(await verifySession(session, 'secret-test-value', 110000), true);
  assert.equal(await verifySession(session, 'wrong', 110000), false);
  assert.equal(await verifySession(session, 'secret-test-value', 161000), false);
  const response = await onRequest({ request: new Request('https://local.invalid/private/x', { headers: { Cookie: `pg=${await createSession('test', 60)}` } }), env: { PRIVATE_GATE_SECRET: 'test' }, next: async () => new Response('private-content') });
  assert.equal(await response.text(), 'private-content'); assert.equal(response.headers.get('cache-control'), 'no-store');
});
test('Access verifies actual RSA signature, audience, issuer, time and key identity', async () => {
  const now = Date.now(); const sec = Math.floor(now / 1000);
  const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]), hash: 'SHA-256' }, true, ['sign','verify']);
  const jwk = { ...await crypto.subtle.exportKey('jwk', keys.publicKey), kid: 'test-key' };
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  async function token(claims = {}, header = {}) {
    const input = encode({ alg:'RS256',kid:'test-key',...header }) + '.' + encode({ iss:'https://audit.cloudflareaccess.com',aud:['audience'],sub:'test-subject',iat:sec,exp:sec+300,...claims });
    return input + '.' + Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,new TextEncoder().encode(input))).toString('base64url');
  }
  const env = { PRIVATE_ACCESS_TEAM_DOMAIN:'audit.cloudflareaccess.com', PRIVATE_ACCESS_AUD:'audience' };
  const fetcher = async () => Response.json({ keys:[jwk] });
  assert.equal(await verifyAccessToken(await token(),env,fetcher,now), true);
  for (const claims of [{ aud:['other'] }, { iss:'https://evil.invalid' }, { exp:sec-1 }, { iat:sec+3600 }, { nbf:sec+3600 }]) assert.equal(await verifyAccessToken(await token(claims),env,fetcher,now), false);
  for (const header of [{ alg:'none' }, { kid:'unknown' }]) assert.equal(await verifyAccessToken(await token({},header),env,fetcher,now), false);
  const altered = (await token()).split('.'); altered[1] = encode({ iss:'https://audit.cloudflareaccess.com',aud:['audience'],iat:sec,exp:sec+9999 });
  assert.equal(await verifyAccessToken(altered.join('.'),env,fetcher,now), false);

  // Node's fetch accepts options that older Pages compatibility dates reject.
  // Exercise the default fetcher in workerd with a local certificate endpoint.
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  const auth = fs.readFileSync(new URL('../workers/access-auth.mjs', import.meta.url), 'utf8');
  const certs = 'https://audit.cloudflareaccess.com/cdn-cgi/access/certs';
  const calls = [];
  let redirect = false;
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, compatibilityDate: '2026-05-03', bindings: env,
    script: auth + `
      export default { async fetch(request, env) {
        return Response.json(await verifyAccessToken(request.headers.get('Cf-Access-Jwt-Assertion'), env));
      } };`,
    outboundService: async request => {
      calls.push(request.url);
      return redirect ? Response.redirect('https://unexpected.invalid/keys', 302) : fetcher();
    },
  }));
  try {
    const headers = { 'Cf-Access-Jwt-Assertion': await token() };
    const check = async () => (await runtime.dispatchFetch('https://fixture.invalid/', { headers })).json();
    assert.equal(await check(), true, 'valid signed identity must reach Pages');
    redirect = true;
    assert.equal(await check(), false, 'redirected certificates must be rejected');
    assert.deepEqual(calls, [certs, certs], 'never follow redirects for signing keys');
  } finally { await runtime.dispose(); }
});
const request = () => new Request('https://local.invalid/api/data?type=data_quality_score');
const fresh = () => JSON.stringify({ generated_at: new Date().toISOString(), overall_score: 50 });
test('future timestamps are withheld on reads and writes', async () => {
  const raw = JSON.stringify({ generated_at:'2099-01-01T00:00:00Z' }); let writes = 0;
  const env = { FORGE_BLOBS_ADMIN_KEY:'test', PIE_OUTPUTS:{ get:async()=>raw,put:async()=>writes++ } };
  assert.equal((await data.fetch(request(),env)).status,503);
  const write = new Request(request(), { method:'POST',headers:{Authorization:'Bearer test'},body:raw });
  assert.equal((await data.fetch(write,env)).status,400); assert.equal(writes,0);
});
test('fresh asset recovers from stale or malformed KV; all-stale still withholds', async () => {
  // Independent feeds retain KV fallback. The coordinated release group is tested separately.
  const request = () => new Request('https://local.invalid/api/data?type=ttp_counter_gap');
  for (const raw of ['not-json','{"generated_at":"2000-01-01"}']) {
    const response = await data.fetch(request(),{ PIE_OUTPUTS:{get:async()=>raw}, ASSETS:{fetch:async()=>new Response(fresh())} });
    assert.equal(response.status,200); assert.match(response.headers.get('X-Data-Fallback'),/^kv:/);
  }
  assert.equal((await data.fetch(request(),{ PIE_OUTPUTS:{get:async()=>'{}'}, ASSETS:{fetch:async()=>new Response('{}')} })).status,503);
});
test('browser fallback validates static timestamps and recomputes catalog row state', async () => {
  const fetcher = async url => url === 'api' ? new Response('{}',{status:503}) : Response.json({ generated_at:'2000-01-01',overall_score:99 });
  await assert.rejects(freshness.load(['api','static'],{fetcher}),/stale/);
  const current = { meta:{generated_at:new Date().toISOString()},datasets:[{id:'flags',generated_at:'2000-01-01',status:'fresh',role:'current',freshness_sla_hours:24}] };
  assert.equal(freshness.refreshCatalog(current).datasets[0].status,'stale');
  assert.equal(current.datasets[0].status,'fresh'); // immutable source
});
test('static adapter intercepts only legacy catalog requests', async () => {
  const calls=[];
  const network=async (...args)=>{calls.push(args);return Response.json({components:{}});};
  const context=vm.createContext({window:{fetch:network},fetch:network,Response,URLSearchParams,AbortController,setTimeout,clearTimeout,console:{log(){},warn(){},error(){}}});
  vm.runInContext(fs.readFileSync(new URL('../forge-source/forge-static-adapter.js',import.meta.url),'utf8'),context);
  await context.window.__forgeAdapterReady; calls.length=0;
  const options={method:'POST',body:'{}'};
  for (const route of ['/api/faa-lookup?cert=1','/api/analytics/ingest','/api/wingman',new Request('https://local.invalid/api/data')]) {
    await context.window.fetch(route,options); assert.equal(calls.at(-1)[0],route); assert.equal(calls.at(-1)[1],options);
  }
  const before=calls.length; await context.window.fetch('/api/categories/'); assert.equal(calls.length,before);
});
test('shared-password sessions cannot become OEM organization identities', async () => {
  let next = false;
  const request = new Request('https://local.invalid/private/api/ecosystem/v1/organizations', {
    method: 'POST',
    headers: { Cookie: `pg=${await createSession('test', 60)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ organizationId:'example-oem', name:'Example OEM', kind:'OEM' }),
  });
  const response = await onRequest({ request, env:{ PRIVATE_GATE_SECRET:'test' }, next(){ next=true; return new Response('unsafe'); } });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, 'Cloudflare Access identity required');
  assert.equal(next, false);
});
test('OEM ecosystem catalog has a public build route and live API boundary', () => {
  const build = fs.readFileSync(new URL('../build_static.py', import.meta.url), 'utf8');
  const source = fs.readFileSync(new URL('../forge-source/ecosystem.html', import.meta.url), 'utf8');
  const portal = fs.readFileSync(new URL('../forge-source/partners.html', import.meta.url), 'utf8');
  assert.match(build, /'ecosystem\.html': 'ecosystem\/index\.html'/);
  assert.match(build, /data-page="ecosystem">OEM catalog/);
  assert.match(source, /href="\/static\/workspace\.css"/);
  assert.match(source, /class="workspace uas-home uas-container ecosystem-page"/);
  assert.doesNotMatch(source, /<nav class="shell nav"/);
  assert.match(portal, /href="\/static\/workspace\.css"/);
  assert.match(portal, /class="workspace portal-page"/);
  assert.match(source, /fetch\('\/api\/ecosystem\/v1\/products'/);
  assert.match(source, /href="\/partners\/"/);
  assert.match(source, /No OEM products are published yet/);
  assert.doesNotMatch(source, /\.innerHTML\s*=/);
});
test('model routes require authorization and an available shared quota', async () => {
  for (const worker of [groq,gemini,claude]) {
    const req=()=>new Request('https://local.invalid/api/wingman',{method:'POST',body:'{}'});
    assert.equal((await worker.fetch(req(),{WINGMAN_PROXY_SECRET:'test'})).status,401);
    const authenticated=new Request(req(),{headers:{'X-Proxy-Secret':'test'}});
    assert.equal((await worker.fetch(authenticated,{WINGMAN_PROXY_SECRET:'test'})).status,503);
  }
});
test('native Gemini caps output/candidates and unsupported models never reach a provider', async () => {
  const old=globalThis.fetch; const calls=[];
  globalThis.fetch=async (url,opts)=>{calls.push({url,body:JSON.parse(opts.body)});return Response.json({ok:true});};
  const env={WINGMAN_PROXY_SECRET:'test',GEMINI_API_KEY:'fake',MODEL_BUDGET:{idFromName:x=>x,get:()=>({reserve:async()=>({allowed:true})})}};
  const req=body=>new Request('https://local.invalid/api/wingman/gemini',{method:'POST',headers:{'X-Proxy-Secret':'test'},body:JSON.stringify(body)});
  try {
    assert.equal((await gemini.fetch(req({contents:[{parts:[{text:'test'}]}],generationConfig:{maxOutputTokens:999999,candidateCount:8}}),env)).status,200);
    assert.equal(calls[0].body.generationConfig.maxOutputTokens,4096); assert.equal(calls[0].body.generationConfig.candidateCount,1);
    assert.equal((await gemini.fetch(req({model:'unapproved'}),env)).status,400);
    assert.equal((await gemini.fetch(req({contents:[{parts:[{text:'x'.repeat(40000)}]}]}),env)).status,400); assert.equal(calls.length,1);
    env.MODEL_BUDGET.get=()=>({reserve:async()=>({allowed:false})});
    assert.equal((await gemini.fetch(req({contents:[{parts:[{text:'test'}]}]}),env)).status,429); assert.equal(calls.length,1);
  } finally {globalThis.fetch=old;}
});
test('budget reservations persist across minutes and reset daily with bounded counters',()=>{
  let state;
  for(let i=0;i<20;i++){const result=budgetDecision(state,100,1000);assert.equal(result.allowed,true);state=result.state;}
  assert.equal(budgetDecision(state,100,1000).allowed,false);
  const next=budgetDecision(state,100,61000);assert.equal(next.allowed,true);assert.equal(next.state.dayCount,21);
  assert.equal(budgetDecision({...next.state,units:500000},100,61000).allowed,false);
  assert.equal(budgetDecision(next.state,100,86400000).state.dayCount,1);
});

// Exercise the real inline send() against the actual proxy handlers. Provider I/O is mocked.
const wingmanSource = fs.readFileSync(new URL('../forge-source/wingman.html', import.meta.url), 'utf8');
const sendSource = wingmanSource.slice(wingmanSource.indexOf('async function send() {'), wingmanSource.indexOf('// ─── RENDER'));
function wingmanContext(provider, options = {}) {
  const element = { value: 'Follow up', style: {} };
  const context = vm.createContext({
    WingmanEvidence, TextEncoder, patterns:WingmanEvidence.create(async()=>Response.json({data:[]})),
    provider, loading: false, stagedImgs: [], proxySecret: 'owner-test', apiKey: '', geminiKey: '', groqKey: '', subToken: '',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Original question' }] }, { role: 'assistant', content: [], text: 'Previous answer' }],
    document: { getElementById: () => element },
    updateSendBtn() {}, hideEmpty() {}, renderStagedImages() {}, renderMessages() {}, showThinking() {}, hideThinking() {}, scrollBottom() {}, trackQuery() {},
    buildPrompt: () => 'Use the supplied Forge reference material.',
    ...options,
  });
  vm.runInContext(sendSource, context);
  return context;
}
for (const [provider, worker] of [['gemini', gemini], ['groq', groq], ['anthropic', claude]]) {
  test(`Wingman ${provider} text chat reaches authorized proxy with history`, async () => {
    const upstream = []; let reservations = 0;
    const old = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
      upstream.push({ url, body: JSON.parse(options.body), headers: options.headers });
      return Response.json({ candidates: [{content:{parts:[{text:'Answer'}]}}], choices:[{message:{content:'Answer'}}], content:[{type:'text',text:'Answer'}] });
    };
    const env = { WINGMAN_PROXY_SECRET: 'owner-test', GEMINI_API_KEY:'provider-test', GROQ_API_KEY:'provider-test', ANTHROPIC_API_KEY:'provider-test',
      MODEL_BUDGET: {idFromName:x=>x, get:()=>({reserve:async()=>{ reservations++; return {allowed:true}; }})} };
    let requests = 0;
    const context = wingmanContext(provider, {fetch:async (url, options) => {
      requests++;
      assert.ok(url.startsWith('/api/wingman/'));
      const response = await worker.fetch(new Request('https://local.invalid'+url, options), env);
      assert.equal(response.status, 200, await response.clone().text());
      return response;
    }});
    try {
      await context.send();
      assert.equal(requests, 1); assert.equal(reservations, 1); assert.equal(upstream.length, 1);
      assert.equal(context.messages.at(-1).text, 'Answer');
      assert.ok(JSON.stringify(upstream[0].body).includes('Previous answer'));
      assert.ok(JSON.stringify(upstream[0].body).includes('Use the supplied Forge reference material.'));
      assert.equal(upstream[0].body.tools, undefined);
      assert.equal(new Headers(upstream[0].headers).get('x-proxy-secret'), null);
      assert.equal(context.loading, false);
    } finally { globalThis.fetch = old; }
  });
  test(`Wingman ${provider} requires credentials and never sends anonymous paid requests`, async () => {
    let calls = 0;
    const context = wingmanContext(provider, {proxySecret:'', subToken:'legacy-token', fetch:async()=>{calls++;}});
    await context.send();
    assert.equal(calls, 0); assert.match(context.messages.at(-1).text, /API key/);
    assert.equal(context.loading, false);
  });
  test(`Wingman ${provider} BYOK never leaks owner proxy credential`, async () => {
    const requests = [];
    const key = provider === 'gemini' ? 'geminiKey' : provider === 'groq' ? 'groqKey' : 'apiKey';
    const context = wingmanContext(provider, {[key]:'user-test', fetch:async(url, options)=>{ requests.push({url,options});return Response.json({}); }});
    await context.send();
    assert.equal(requests.length, 1); assert.ok(requests[0].url.startsWith('https://'));
    assert.equal(new Headers(requests[0].options.headers).get('x-proxy-secret'), null);
    assert.ok(!JSON.stringify(requests).includes('owner-test'));
  });
}
test('Wingman shared chat does not silently drop image history', async () => {
  let calls = 0;
  const context = wingmanContext('gemini', {stagedImgs:[{mediaType:'image/png', b64:'test', preview:'test'}], fetch:async()=>{calls++;}});
  await context.send();
  assert.equal(calls, 0); assert.match(context.messages.at(-1).text, /supports text only/);
});
test('Wingman surfaces Claude provider errors', async () => {
  const context = wingmanContext('anthropic', {fetch:async()=>Response.json({error:{message:'Provider account unavailable'}},{status:400})});
  await context.send();
  assert.match(context.messages.at(-1).text, /Provider account unavailable/);
});

test('Wingman shared Codex chat keeps history, retries only upstream outages, and recovers next turn', async t => {
  let allowed = true, reservations = 0, primaryStatus = 200;
  const calls = [];
  const env = {WINGMAN_PROXY_SECRET:'owner-test', OPENAI_API_KEY:'fixture', GROQ_API_KEY:'fixture',
    MODEL_BUDGET:{idFromName:x=>x,get:()=>({reserve:async()=>{reservations++;return {allowed};}})}};
  t.mock.method(globalThis,'fetch',async (url,options) => {
    calls.push({url, body:JSON.parse(options.body), headers:new Headers(options.headers)});
    if (url.includes('groq.com')) return Response.json({model:'openai/gpt-oss-120b',choices:[{message:{content:'Backup'}}]});
    return Response.json(primaryStatus === 200 ? {status:'completed',model:'gpt-6.2-sol',
      output:[{content:[{type:'output_text',text:'Primary'}]}]} : {error:{message:'upstream'}}, {status:primaryStatus});
  });
  const input = {value:'',style:{}};
  const chat = wingmanContext('codex', {groqKey:'do-not-use-personal-key',document:{getElementById:()=>input},
    fetch:(path, options) => {
      const worker = {'/api/wingman/codex':codex, '/api/wingman/groq':groq}[path];
      return worker.fetch(new Request('https://local.invalid'+path,options),env);
    }});
  const ask = async (value='Follow up') => {input.value=value;await chat.send();return chat.messages.at(-1);};
  assert.equal((await ask('x'.repeat(900)+' end')).answerModel,'Codex · gpt-6.2-sol');
  assert.equal(calls[0].url,'https://api.openai.com/v1/responses');
  assert.equal(calls[0].body.store,false);
  assert.equal(calls[0].body.model,'gpt-6.2-sol');
  assert.equal(calls[0].body.input.at(-2).content,'Previous answer');
  assert.ok(calls[0].body.input.at(-1).content.endsWith(' end'));
  primaryStatus=429;
  const backup=await ask();
  assert.equal(backup.text,'Backup');
  assert.match(backup.answerModel,/Groq fallback/);
  assert.deepEqual(calls[1].body.input,calls[2].body.messages);
  assert.equal(calls[2].headers.get('authorization'),'Bearer fixture');
  assert.equal(chat.provider,'codex');
  primaryStatus=200;
  assert.equal((await ask()).text,'Primary');
  assert.equal(calls.length,4);
  assert.equal(reservations,4);
  for (const call of calls) assert.equal(call.headers.has('x-proxy-secret'),false);
  allowed=false;
  assert.match((await ask()).text,/budget exhausted/);
  assert.equal(reservations,5);
  chat.proxySecret='incorrect';
  assert.match((await ask()).text,/Unauthorized/);
  assert.equal(reservations,5);
  assert.equal(calls.length,4);
});

test('Wingman Codex blocks bad input, refusals and policy failures without Groq retries', async t => {
  const env={WINGMAN_PROXY_SECRET:'owner-test', OPENAI_API_KEY:'fixture',
    MODEL_BUDGET:{idFromName:x=>x,get:()=>({reserve:async()=>({allowed:true})})}};
  let upstream=0;
  const req=body=>new Request('https://local.invalid/api/wingman/codex',{method:'POST',headers:{'X-Proxy-Secret':'owner-test'},body:JSON.stringify(body)});
  let reply;
  t.mock.method(globalThis,'fetch',async()=>{upstream++;return Response.json(reply);});
  for (const messages of [[],[null],[{role:'tool',content:'x'}],[{role:'user',content:'x'.repeat(33000)}]]) {
    assert.equal((await codex.fetch(req({messages}),env)).status,400);
  }
  assert.equal(upstream,0);
  for (reply of [{output:[{content:[{type:'refusal'}]}]}, {status:'incomplete',incomplete_details:{reason:'content_filter'}}]) {
    const chat=wingmanContext('codex',{fetch:(path,opts)=>codex.fetch(new Request('https://local.invalid'+path,opts),env)});
    await chat.send();
    assert.match(chat.messages.at(-1).text,/declined/);
  }
  assert.equal(upstream,2);
});

test('Wingman indexes wrapped feeds, keeps publisher flags and dates, and puts evidence before boilerplate', async () => {
  const feeds = {
    pie_brief:{date:'2026-03-04',headline:'Six new records',lead_story:{title:'Orchid air test'}},
    flags:[{id:'test-flag',flag_type:'publisher_report',title:'Orchid test',severity:'info',
      source_published_at:'2026-03-02',first_seen:'2026-03-03',changed_at:'2026-03-04',change_kind:'new'},
      {id:'stale',title:'Old news',severity:'critical',evidence_window:'background'}],
    intel_articles:[{title:'Orchid first flight',url:'https://example.org/flight',pub_date:'2026-03-02'}],
    intel_companies:[{name:'Orchid',programs:['Alpine']}],
    intel_programs:[{name:'Alpine',participants:['Orchid']}],
  };
  let requests=0;
  const patterns=WingmanEvidence.create(async url=>{
    requests++;
    return Response.json({data:feeds[url.split('=')[1]]});
  });
  const loaded=await patterns.refresh();
  for (const type of ['intel_companies','intel_programs','intel_articles','flags']) {
    assert.equal(loaded[type].length,feeds[type].length);
  }
  const prompts=[];
  const context=wingmanContext('codex',{patterns,buildPrompt:()=>'z'.repeat(18000),
    fetch:async(url,options)=>{
      prompts.push(JSON.parse(options.body).messages);
      return url.endsWith('codex') ? Response.json({code:'provider_unavailable'},{status:502})
        : Response.json({choices:[{message:{content:'Six new records [S1]. Orchid [S2]. [S99]'}}]});
    }});
  context.document.getElementById().value='What is new in UAS Patterns today?';
  await context.send();
  assert.equal(requests,5);
  assert.deepEqual(prompts[0],prompts[1]);
  const sent=prompts[0][0].content;
  for (const marker of ['Six new records','Orchid first flight','test-flag','2026-03-02']) assert.ok(sent.includes(marker));
  assert.ok(!sent.includes('Old news'));
  assert.deepEqual(context.messages.at(-1).citations.map(s=>s.date),['2026-03-04','2026-03-02']);
  const incomplete=WingmanEvidence.index('flags',[{id:'x',title:'Test',first_seen:'2026-03-03',source_published_at:'2026-02-30'}]);
  assert.equal(incomplete[0].row.basis,'First indexed');
  assert.equal(incomplete[0].row.date,'2026-03-03');
  assert.equal(WingmanEvidence.index('intel_articles',[{title:'Test',url:'javascript:alert(1)'}])[0].row.url,'');
  assert.equal(WingmanEvidence.select(loaded,'How can I calibrate my controller?').rows.length,0);
});

test('Wingman rechecks live editions, isolates private summaries and reports missing feeds',async t=>{
  let now=0, edition='2026-03-01', reads=0;
  t.mock.method(Date,'now',()=>now);
  const patterns=WingmanEvidence.create(async(url,options)=>{
    if (url==='/api/wingman/report') {
      reads++;
      assert.equal(options.headers['X-Proxy-Secret'],'test-only');
      assert.deepEqual(JSON.parse(options.body),{refresh:true});
      return Response.json({summary:'Example report',edition:'2026-03-01',generated:'2026-03-01T12:00:00Z'});
    }
    if (url.endsWith('pie_brief')) return Response.json({data:{date:edition,headline:'Current brief'}});
    throw Error('offline');
  });
  const ask=secret=>patterns.evidence('Summarize the daily brief, flags and report',secret);
  assert.ok((await ask('')).missing.includes('current owner report'));
  assert.equal(reads,0);
  const first=await ask('test-only');
  assert.ok(first.rows.some(s=>s.kind==='Owner report'));
  assert.ok(first.missing.includes('flags'));
  now+=61000; edition='2026-03-02';
  const next=await ask('test-only');
  assert.equal(next.edition,edition);
  assert.ok(!next.rows.some(s=>s.kind==='Owner report'));
});

test('Wingman resolves observed Groq citation formats, preserving literal source IDs and dates',()=>{
  const flag={ref:'S1',kind:'Flag',id:'publisher-OBS-a111',date:'2026-03-02'};
  const article={ref:'S2',kind:'Article',url:'https://example.org/a'};
  const records=[flag,article];
  for (const ref of ['[Cited: S1]','[Source: S1]','[\u200bS1】','【S1\u200b】','【S1】','［S1］','(source S1)','[s1]']) {
    const answer=WingmanEvidence.formatAnswer('publisher‑OBS‑a111 2026‑03‑02 '+ref,records);
    assert.equal(answer.text,'publisher-OBS-a111 2026-03-02 [S1]');
    assert.deepEqual(answer.citations,[flag]);
    assert.deepEqual(WingmanEvidence.formatAnswer(ref,records).citations,[flag]);
  }
  assert.deepEqual(WingmanEvidence.formatAnswer('[S1, S2]',records).citations,records);
  assert.deepEqual(WingmanEvidence.formatAnswer('【S100】',records).citations,[]);
  assert.equal(WingmanEvidence.formatAnswer('unrelated‑term 2026‑03‑05',records).text,'unrelated‑term 2026‑03‑05');
});

test('current owner summary remains readable directly, at quota, and on an uncited false absence',async()=>{
  const summary='Corrected count. [F1] '+'More evidence. '.repeat(200);
  const patterns=WingmanEvidence.create(async url=>{
    if (url==='/api/wingman/report') return Response.json({summary,report_id:'PIE-abc',edition:'2026-03-01',generated:'2026-03-01T12:00:00Z'});
    if (url.endsWith('pie_brief')) return Response.json({data:{date:'2026-03-01',headline:'Current edition'}});
    return Response.json({data:[]});
  });
  const calls=[];
  const context=wingmanContext('codex',{patterns,fetch:async(url,opts)=>{
    calls.push(JSON.parse(opts.body).messages);
    if(calls.length===1) return Response.json({error:'Shared model budget exhausted'},{status:429});
    if(calls.length===2) return Response.json({model:'test',text:'The requested sentence is unavailable.'});
    return Response.json({model:'test',text:'Corrected count [S1]'});
  }});
  async function ask(question){
    context.document.getElementById().value=question;
    await context.send();return context.messages.at(-1);
  }
  for (const question of ['Show me the latest intelligence report','What leads the report?','Quote the opening sentence of the report.']) {
    const answer=await ask(question);
    assert.ok(answer.directReport && answer.ownerOnly,question+" "+answer.text.slice(0,90));
    assert.ok(answer.text.endsWith(summary));
    assert.equal(answer.citations[0].id,'PIE-abc');
    assert.equal(answer.answerModel,'Saved report · 2026-03-01');
  }
  assert.equal(calls.length,2);
  assert.ok(calls.every(items=>!items.some(m=>m.role==='assistant'&&m.content.includes('Corrected count'))));
  assert.equal((await ask('What leads the report?')).text,'Corrected count [S1]');
});

import {settleModelUsage,measuredTokens,readModelBudget} from '../workers/proxy-policy.mjs';

test('usage accounting keeps legacy charges, honors reserves and never credits twice or across days',()=>{
  const now=1000;
  const legacy={minute:0,day:0,minuteCount:1,dayCount:43,units:249900};
  const first=budgetDecision(legacy,5000,now);
  assert.equal(first.state.units,254900);
  first.state.holds.ticket={units:5000,pool:'chat'};
  const settle=(state,units,time=now)=>settleModelUsage(state,{id:'ticket',units},time);
  assert.equal(settle(first.state,0),null);
  assert.equal(settle(first.state,200,86400001),null);
  const settled=settle(first.state,1150);
  assert.equal(settled.units,251050);
  assert.equal(settled.dayCount,44);
  assert.deepEqual(settled.usage.chat,{calls:1,units:1150});
  assert.equal(settle(settled,50),null);
  assert.equal(settle(first.state,5010).units,254910);
  let state={day:0,units:400000,usage:{chat:{calls:100,units:400000}}};
  const limited=budgetDecision(state,1000,now);
  assert.equal(limited.allowed,false);
  assert.equal(limited.groqAvailable,true);
  state=budgetDecision(state,50000,now,undefined,'groq').state;
  assert.equal(budgetDecision(state,1,now,undefined,'groq').allowed,false);
  assert.equal(budgetDecision(state,1,now).groqAvailable,false);
  state=budgetDecision(state,50000,now,undefined,'refresh').state;
  assert.equal(state.units,500000);
  for(const group of ['chat','groq','refresh']){
    assert.equal(budgetDecision(state,1,now,undefined,group).allowed,false);
    assert.equal(budgetDecision(state,100,86400001,undefined,group).state.units,100);
  }
  assert.equal(budgetDecision({...legacy,minuteCount:20},10,now).groqAvailable,undefined);
  assert.equal(budgetDecision({...legacy,dayCount:200},10,now).groqAvailable,undefined);
});

test('metering requires provider counts and keeps bad or missing usage conservative',async()=>{
  assert.equal(measuredTokens({usage:{input_tokens:80,output_tokens:50,total_tokens:130}},'codex'),130);
  assert.equal(measuredTokens({usage:{prompt_tokens:300,completion_tokens:85,total_tokens:385}},'groq'),385);
  assert.equal(measuredTokens({usage:{input_tokens:80,output_tokens:50,cache_read_input_tokens:30}},'claude'),160);
  assert.equal(measuredTokens({usageMetadata:{totalTokenCount:420}},'gemini'),420);
  for(const u of [{},{total_tokens:1},{total_tokens:1,prompt_tokens:2,completion_tokens:4},
    {total_tokens:5,prompt_tokens:-1,completion_tokens:6}]){
    assert.equal(measuredTokens({usage:u},'groq'),null);
  }
  const denied=await readModelBudget(new Request('https://local.invalid/',{method:'POST'}),
    {WINGMAN_PROXY_SECRET:'test',MODEL_BUDGET:{}});
  assert.equal(denied.status,401);
});

test('Groq draws from available capacity only, retries an uncited report once and honors a global stop',async()=>{
  const summary='The latest scope changed. Only the listed obligations are verified.';
  const patterns=WingmanEvidence.create(async url=>{
    if (url==='/api/wingman/report') return Response.json({summary,report_id:'PIE-proof',edition:'2026-03-01',generated:'2026-03-01T12:00:00Z'});
    if (url.endsWith('pie_brief')) return Response.json({data:{date:'2026-03-01',headline:'Current edition'}});
    return Response.json({data:[]});
  });
  let code='groq_capacity_available',backupCalls=0;
  const context=wingmanContext('codex',{patterns,groqKey:'never-use',fetch:async(url,opts)=>{
    if (url==='/api/wingman/codex') return Response.json({code,error:'Shared model budget exhausted'},{status:429});
    assert.equal(url,'/api/wingman/groq');
    backupCalls++;
    const {messages}=JSON.parse(opts.body);
    assert.ok(messages[0].content.includes('"executive_summary":"'+summary+'"'));
    assert.equal(messages.at(-1).content,'What changed in the latest report?');
    return Response.json({model:'test',choices:[{message:{content:backupCalls===1?'The summary is unavailable.':'Only listed obligations are verified. [S1]'}}]});
  }});
  async function ask(){
    context.document.getElementById().value='What changed in the latest report?';
    await context.send();return context.messages.at(-1);
  }
  const result=await ask();
  assert.equal(result.text,'Only listed obligations are verified. [S1]');
  assert.equal(result.citations[0].id,'PIE-proof');
  assert.equal(result.answerModel,'Groq fallback · test');
  assert.equal(backupCalls,2);
  code='shared_limit';
  assert.equal((await ask()).directReport,true);
  assert.equal(backupCalls,2);
});

function flagEdition(count=6) {
  const date='2026-03-04';
  const flag=(id,title,change_kind,overrides={})=>({id,title,change_kind,changed_at:date,
    evidence_window:'recent',source_published_at:'2026-03-02',...overrides});
  const entries=[
    flag('correction','Procurement correction','deescalated'),
    flag('cca','CCA program velocity','unchanged',{last_verified:date}),
    flag('older','Older program','changed',{changed_at:'2026-03-03'}),
    flag('stable','Stable count','unchanged'),
    flag('old-1','Anzu Robotics - your solution','unchanged',{evidence_window:'background'}),
    flag('followup-001','TX AG v. Anzu lawsuit','unchanged',{evidence_window:'background',source_published_at:'2026-02-19'}),
    flag('back','Historical adjustment','changed',{evidence_window:'background'}),
    ...Array.from({length:count},(_,i)=>flag('item-'+i,'New item '+i,'new',{detail:'🛩'.repeat(150)}))];
  return {pie_brief:{date,headline:'Brief',delta_summary:{new_flags:count},flag_ids:entries.map(r=>r.id)},
    flags:WingmanEvidence.index('flags',entries)};
}

test('Wingman accounts for the full new cohort and discloses missing, mismatched or oversized evidence',()=>{
  const ask=feeds=>WingmanEvidence.pack(WingmanEvidence.select(feeds,
    'Cross-check the daily brief against flags. List each new one with its ID.'),'');
  for (const n of [0,5,6]) {
    const {coverage,sources,prompt}=ask(flagEdition(n));
    assert.ok(coverage.complete && coverage.supplied===n);
    assert.equal(sources.length,n+1);
    assert.ok(sources.slice(1).every(s=>s.section==='New this edition'));
    assert.ok(prompt.includes('Brief count '+n));
  }
  const feeds=flagEdition();
  feeds.pie_brief.flag_ids.pop();
  assert.equal(ask(feeds).coverage.complete,false);
  feeds.flags.pop();
  const {coverage,sources}=ask(feeds);
  assert.equal(coverage.complete,false);
  const shown=WingmanEvidence.formatAnswer('Only item-0 [S2]',sources,coverage);
  assert.match(shown.text,/Coverage unverified/);
  assert.match(shown.text,/item-4/);
  assert.equal(shown.citations.length,5);
  assert.equal(ask({...feeds,flags:null}).coverage.available,null);
  assert.equal(ask({...feeds,pie_brief:null}).coverage.complete,false);
  const large=ask(flagEdition(120));
  assert.ok(!large.coverage.complete && large.coverage.supplied<120);
  assert.ok(Buffer.byteLength(JSON.stringify(large.prompt))<16000);
  for (const line of large.prompt.split('\n').filter(s=>s.startsWith('{'))) assert.ok(JSON.parse(line).ref);
});

test('Wingman isolates current changes, standing watch, and explicitly named historical records',()=>{
  const feeds=flagEdition();
  const flags=q=>WingmanEvidence.select(feeds,q).rows.filter(r=>r.kind==='Flag');
  const only=flags('Give three examples of unchanged standing watch flags. Exclude new and materially changed items.');
  assert.equal(only.length,3);
  assert.ok(only.every(r=>r.section==='Standing watch' && r.window==='recent'));
  const mix=flags('Separate new or materially changed developments from standing watch flags. Include the CCA program.');
  assert.ok(mix.find(r=>r.id==='correction')?.section==='Material change');
  assert.ok(mix.find(r=>r.id==='item-0')?.section==='New this edition');
  assert.equal(mix.find(r=>r.section==='Standing watch').id,'cca');
  assert.ok(mix.findIndex(r=>r.id==='cca')>mix.findIndex(r=>r.id==='correction'));
  for(const query of ['Texas AG v. Anzu follow-up','TX Attorney General v. Anzu','followup-001']) {
    const result=flags('Check the '+query+' flag. New developments or standing watch?');
    assert.deepEqual(result.map(r=>r.id),['followup-001']);
    assert.equal(result[0].date,'2026-02-19');
  }
  const both=flags("What's new today? Also check Texas AG and Anzu Robotics. Cite your sources.");
  assert.ok(both[0].section==='Material change' || both[0].section==='New this edition');
  assert.equal(both.at(-1).id,'followup-001');
  assert.equal(both.at(-1).section,'Historical background');
  assert.ok(flags('What flags deserve attention today?').every(r=>r.window!=='background' && r.section!=='Standing watch'));
});

test('Wingman names the counted signals and binds classification instructions only to supplied refs',()=>{
  const feeds=flagEdition();
  feeds.pie_brief.headline='6 new and 0 reviewed resolutions among 13 tracked signals.';
  const query="What's new today? Also check Texas AG and Anzu Robotics.";
  const {prompt,sources}=WingmanEvidence.pack(WingmanEvidence.select(feeds,query),'');
  assert.equal(sources[0].title,'6 new signals and 0 reviewed resolutions among 13 tracked signals.');
  assert.equal(feeds.pie_brief.headline,'6 new and 0 reviewed resolutions among 13 tracked signals.');
  const historical=sources.find(r=>r.id==='followup-001');
  assert.ok(prompt.includes('Historical background = ['+historical.ref+']'));
  const sectionLine=prompt.split('\n').find(s=>s.startsWith('Use these exact classifications'));
  assert.ok(!sectionLine.includes('Anzu'));
  assert.ok(!sectionLine.includes('Standing watch'));
  assert.ok(sectionLine.includes('Material change = [S2]'));
});
