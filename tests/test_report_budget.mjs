import test from 'node:test';
import assert from 'node:assert/strict';
import {reportInputs} from '../forge-source/report-evidence.mjs';
import report, {readWingmanReport} from '../workers/compliance-report.js';
import groq from '../workers/groq-proxy.js';

const request = (body = {}, secret = 'test') => new Request('https://local.invalid/api/compliance/report', {
  method: 'POST', headers: {'X-Proxy-Secret': secret}, body: JSON.stringify(body),
});
test('reports share model authorization, bounded input and quota before provider spending', async () => {
  const old = globalThis.fetch; let calls = 0, reservations = 0, units = 0;
  let allowed = true, status = 200, content = [{type:'text',text:'{"executive_summary":"Test report [F1]"}'}];
  globalThis.fetch = async (url, options) => {
    calls++; const body = JSON.parse(options.body);
    assert.equal(body.model, 'claude-sonnet-4-6'); assert.equal(body.max_tokens, 2048);
    assert.ok(units > body.messages[0].content.length + 2048);
    return Response.json(status === 200 ? {content} : {error:{message:'Provider account unavailable'}}, {status});
  };
  const env = {WINGMAN_PROXY_SECRET:'test', ANTHROPIC_API_KEY:'fake', PIE_OUTPUTS:{get:async key=>JSON.stringify(
    key === 'flags' ? [{title:'New item', change_kind:'new', changed_at:'2026-12-27'}] : {date:'2026-12-27'})},
    MODEL_BUDGET:{idFromName:name=>{assert.equal(name,'owner-model-budget-v1'); return name;},
      get:()=>({reserve:async value=>{reservations++;units=value.units;return {allowed};}})}};
  try {
    assert.equal((await report.fetch(request({},'wrong'),env)).status,401);
    assert.equal((await report.fetch(request(),{...env,MODEL_BUDGET:null})).status,503);
    for (const body of [{subject:{}},{subject:'x'.repeat(2001)},{report_type:'x'.repeat(101)},{extra:'x'.repeat(40000)}]) {
      assert.equal((await report.fetch(request(body),env)).status,400);
    }
    assert.equal(calls,0); assert.equal(reservations,0);
    allowed=false;
    assert.equal((await report.fetch(request(),env)).status,429); assert.equal(calls,0);
    allowed=true;
    const success=await report.fetch(request({subject:'Test'}),env);
    assert.equal(success.status,200); assert.equal(success.headers.get('cache-control'),'no-store');
    assert.equal((await success.json()).executive_summary,'Test report [F1 · Source date unavailable]');
    status=403;
    const denied=await report.fetch(request(),env);
    assert.equal(denied.status,503); assert.equal((await denied.json()).error,'No report provider is available.');
    status=200;
    for (const value of ['', '{}', '[]', 'null']) {
      content=[{type:'text',text:value}]; assert.equal((await report.fetch(request(),env)).status,502);
    }
    assert.equal(calls,6); assert.equal(reservations,7);
  } finally {globalThis.fetch=old;}
});

test('Groq selects the supported default while retaining explicit model permissions', async () => {
  const old=globalThis.fetch; const bodies=[];
  globalThis.fetch=async (_,opts)=>{bodies.push(JSON.parse(opts.body));return Response.json({choices:[{message:{content:'OK'}}]});};
  const env={WINGMAN_PROXY_SECRET:'test',GROQ_API_KEY:'fake',MODEL_BUDGET:{idFromName:x=>x,get:()=>({reserve:async()=>({allowed:true})})}};
  try {
    const body={messages:[{role:'user',content:'Test'}],max_tokens:9999};
    assert.equal((await groq.fetch(request(body),env)).status,200);
    assert.equal(bodies[0].model,'openai/gpt-oss-120b'); assert.equal(bodies[0].reasoning_effort,'low');
    assert.equal(bodies[0].include_reasoning,false); assert.equal(bodies[0].max_tokens,4096);
    assert.equal((await groq.fetch(request({...body,model:'unapproved'}),env)).status,400);
    assert.equal(bodies.length,1);
    assert.equal((await groq.fetch(request(body),{...env,GROQ_ALLOWED_MODELS:'custom-permitted-model'})).status,200);
    assert.equal(bodies[1].model,'custom-permitted-model'); assert.ok(!('reasoning_effort' in bodies[1]));
  } finally {globalThis.fetch=old;}
});

test('reports use canonical severity, separate background, deduplicate aliases and retain source identity', async () => {
  const old=globalThis.fetch;
  const records=[
    {severity:'critical', level:'info', title:'SkyRover Knowact',change_kind:'unchanged'},
    {level:'warning',title:'SkyRover'},
    {severity:'high',title:'High'},
    {severity:'info',title:'Trial',change_kind:'new',id:'trial',changed_at:'2026-12-27'},
    {severity:'critical',title:'Historical lawsuit',evidence_window:'background'}
  ];
  const evidence = {headlines:[{title:'Drone trial',flag_id:'trial',pub_date:'2026-12-23',url:'https://publisher.example/test',observation_id:'OBS-test'}]};
  const env={WINGMAN_PROXY_SECRET:'test',ANTHROPIC_API_KEY:'fake',
    PIE_OUTPUTS:{get:async key=>JSON.stringify(key==='flags'?records:key==='pie_brief'?{date:'2026-12-27',collector_evidence:evidence}:[])},
    MODEL_BUDGET:{idFromName:x=>x,get:()=>({reserve:async()=>({allowed:true})})}};
  let prompt;
  globalThis.fetch=async (_,opts)=>{
    prompt=JSON.parse(opts.body).messages[0].content;
    return Response.json({content:[{type:'text',text:'{"executive_summary":"Test [H1]"}'}]});
  };
  try {
    const response=await report.fetch(request(),env);
    assert.equal(response.status,200);
    const out=await response.json();
    assert.doesNotMatch(prompt,/SkyRover|Knowact|Total flags|Top critical flags/);
    assert.deepEqual(out.developments.map(f=>f.id),['trial']);
    assert.equal(out.standing_watch[0].title,'SkyRover Knowact');
    assert.equal(out.standing_watch.length,3);
    assert.match(prompt,/Drone trial/);
    assert.doesNotMatch(prompt,/Historical lawsuit/);
    assert.equal(out.raw_flag_counts.critical,2);
    assert.equal(out.current_count,4);
    assert.equal(out.entity_counts[0].critical,1);
    assert.equal(out.entity_counts[0].warning,1);
    assert.equal(out.collector_evidence.headlines[0].observation_id,'OBS-test');
    assert.ok(out.meta.report_id);
  } finally { globalThis.fetch=old; }
});

test('new and materially changed flags outrank standing risks, with dates labeled by provenance', () => {
  const date='2026-12-27';
  const kinds=['new','changed','escalated','deescalated','contradicted','resolved'];
  const flags=kinds.map((kind,i)=>({id:kind,title:kind,change_kind:kind,changed_at:date,
    severity:i===2?'critical':'info',source_published_at:'2026-12-'+(10+i)}));
  flags.unshift({id:'old',severity:'critical',change_kind:'unchanged',first_seen:'2026-12-09',evidence_date:date},
    {id:'unknown',change_kind:'baseline'}, {id:'prior',change_kind:'new',changed_at:'2026-12-26'},
    {id:'archive',change_kind:'new',evidence_window:'background'});
  const result=reportInputs(flags,{date});
  assert.deepEqual(result.developments.map(f=>f.id),['escalated','resolved','contradicted','deescalated','changed','new']);
  assert.deepEqual(result.standingWatch.map(f=>f.id),['old','prior','unknown']);
  assert.equal(result.standingWatch[0].date_basis,'First indexed');
  assert.equal(result.standingWatch[0].date,'2026-12-09');
  assert.equal(result.developments[0].date_basis,'Published');
});

test('repeat crawls, baseline rows and unchanged linked headlines cannot re-enter the lead', async () => {
  const date='2026-12-27';
  const flags=[{id:'standing',severity:'critical',title:'Old risk',change_kind:'unchanged'}];
  const item={title:'Old headline',url:'https://example.org/a',first_collected_at:date,pub_date:'2026-12-21'};
  const brief={date,collector_evidence:{
    headlines:[{...item,flag_id:'standing'},{...item,flag_id:'missing'},{...item,first_collected_at:null}],
    obligations:[{...item,program:'Repeat',first_collected_at:'2026-12-21',collected_at:date}]}};
  const env={WINGMAN_PROXY_SECRET:'test',PIE_OUTPUTS:{get:async k=>JSON.stringify(k==='flags'?flags:brief)},
    MODEL_BUDGET:{idFromName:()=>assert.fail('No model spend on a quiet edition')}};
  const response=await report.fetch(request(),env);
  assert.equal(response.status,200);
  const out=await response.json();
  assert.match(out.executive_summary,/No new or materially changed/);
  assert.deepEqual(out.recommendations,[]);
  assert.equal(out.standing_watch[0].id,'standing');
  assert.deepEqual(out.new_evidence,{headlines:[],obligations:[]});
  brief.collector_evidence.obligations.push({...item,program:'First receipt',date:'2026-12-21'});
  assert.deepEqual(reportInputs(flags,brief).newEvidence.obligations.map(r=>r.title),['First receipt']);
  assert.equal(reportInputs(flags,{...brief,date:'2026-12-28'}).newEvidence.obligations.length,0);
});

function providerFixture() {
  const date='2026-12-27';
  const flags=[
    {id:'correction',title:'Award estimate withdrawn',change_kind:'changed',changed_at:date,source_published_at:'2026-12-26'},
    {id:'undated',title:'Undated alert',change_kind:'new',changed_at:date,first_seen:'2026-12-20',source_published_at:'2026-02-30'},
  ];
  const item={url:'https://publisher.example/record',first_collected_at:date};
  const brief={date,collector_evidence:{
    headlines:[{...item,title:'Exploratory talks',pub_date:'2026-12-23'}],
    obligations:[{...item,program:'Sensor order',date:'2026-12-11'}],
  }};
  const budget={reservations:0,available:2};
  const env={WINGMAN_PROXY_SECRET:'test',ANTHROPIC_API_KEY:'claude-test',GROQ_API_KEY:'groq-test',
    PIE_OUTPUTS:{get:async k=>JSON.stringify(k==='flags'?flags:brief)},
    MODEL_BUDGET:{idFromName:x=>x,get:()=>({reserve:async()=>({allowed:++budget.reservations<=budget.available})})}};
  return {env,budget};
}

const completion=JSON.stringify({executive_summary:'Correction [F1]. Talks [H1]. Order [A1].',recommendations:['Check [F2, H1].']});
const claudeOK=(text=completion)=>Response.json({model:'claude-test',content:[{type:'text',text}]});
const groqOK=(content=completion)=>Response.json({model:'groq-test',choices:[{finish_reason:'stop',message:{content}}]});

test('Claude handles missing OpenAI configuration and dates come only from the cited record',async t=>{
  const {env,budget}=providerFixture();
  const calls=t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.match(url,/api.anthropic.com/);
    assert.doesNotMatch(init.body,/2026-12-27|2026-12-20|changed_at|first_collected|first_seen|Edition/);
    return claudeOK();
  });
  const response=await report.fetch(request(),env);
  const result=await response.json();
  assert.equal(result.meta.provider,'Claude');
  assert.equal(result.meta.fallback_reason,'not_configured');
  assert.equal(result.executive_summary,'Correction [F1 · Published 2026-12-26]. Talks [H1 · Published 2026-12-23]. Order [A1 · Obligation 2026-12-11].');
  assert.match(result.recommendations[0],/F2 · Source date unavailable/);
  assert.equal(budget.reservations,1);assert.equal(calls.mock.callCount(),1);
});

test('Groq recovers from Claude billing, outage, provider quota and invalid citations',async t=>{
  for(const failure of [
    ()=>Response.json({error:{message:'Your credit balance is too low'}},{status:400}),
    ...[401,403,404,408,429,500,529].map(status=>()=>new Response('Unavailable',{status})),
    ()=>{throw new Error('timeout')},()=>claudeOK('bad JSON'),()=>claudeOK('{"executive_summary":"Bad [F99]"}'),
    ()=>claudeOK('{"executive_summary":"Published 2026-12-27 [F1]"}'),
    ()=>claudeOK('{"executive_summary":"Published December 27 [F1]"}'),
  ]){
    const {env,budget}=providerFixture();
    let first;
    const calls=t.mock.method(globalThis,'fetch',async(url,init)=>{
      if(url.includes('anthropic')){first=JSON.parse(init.body).messages;return failure()}
      assert.match(url,/api.groq.com/);
      assert.deepEqual(JSON.parse(init.body).messages,first);
      assert.ok(!JSON.stringify(init).includes('claude-test'));
      return groqOK();
    });
    const response=await report.fetch(request(),env);
    const data=await response.json();
    assert.equal(data.meta.provider,'Groq');assert.ok(data.meta.fallback_reason);
    assert.match(data.executive_summary,/Published 2026-12-26/);
    assert.equal(calls.mock.callCount(),2);assert.equal(budget.reservations,2);
    calls.mock.restore();
  }
});

test('Groq only when configured and authorized, with a second reservation after Claude fails',async t=>{
  const {env,budget}=providerFixture();
  const calls=t.mock.method(globalThis,'fetch',async url=>url.includes('anthropic')?new Response('',{status:529}):groqOK());
  assert.equal((await report.fetch(request({},'wrong'),env)).status,401);
  assert.equal((await report.fetch(request({subject:42}),env)).status,400);
  budget.available=0;
  assert.equal((await report.fetch(request(),env)).status,429);
  assert.equal(calls.mock.callCount(),0);
  budget.available=2;
  assert.equal((await report.fetch(request(),env)).status,429);
  assert.equal(calls.mock.callCount(),1);
  budget.available=4;
  const data=await (await report.fetch(request(),{...env,ANTHROPIC_API_KEY:null})).json();
  assert.equal(data.meta.provider,'Groq');assert.equal(data.meta.fallback_reason,'not_configured');
  assert.equal(calls.mock.callCount(),2);
  assert.equal((await report.fetch(request(),{...env,ANTHROPIC_API_KEY:null,GROQ_API_KEY:null})).status,503);
});

test('never forward provider errors, uncited claims, or model-authored publication dates',async t=>{
  const {env}=providerFixture();
  const calls=t.mock.method(globalThis,'fetch',async url=>url.includes('anthropic')
    ? new Response('private diagnostic',{status:500})
    : groqOK('{"executive_summary":"Published 27 Dec 2026 [F1]"}'));
  const response=await report.fetch(request(),env);
  assert.equal(response.status,502);
  assert.doesNotMatch(await response.text(),/private diagnostic|27 Dec/);
  assert.equal(calls.mock.callCount(),2);
});

test('OpenAI Codex model runs first, with structured output, no tools and no storage',async t=>{
  const {env,budget}=providerFixture();
  env.OPENAI_API_KEY='openai-test';
  const calls=t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.equal(init.headers.Authorization,'Bearer openai-test');
    const body=JSON.parse(init.body);
    assert.equal(body.model,'gpt-6.2-sol');
    assert.equal(body.store,false);
    assert.equal(body.text.format.strict,true);
    assert.equal(body.max_output_tokens,2048);
    assert.ok(!body.tools);
    assert.doesNotMatch(body.input,/2026-12-27|first_collected_at|changed_at|Edition/);
    assert.equal(budget.reservations,1);
    return Response.json({status:'completed',model:body.model,output:[
      {type:'reasoning'},{type:'message',content:[{type:'output_text',text:completion}]}]});
  });
  assert.equal((await report.fetch(request({},'wrong'),env)).status,401);
  const out=await (await report.fetch(request({model:'override'}),env)).json();
  assert.equal(out.meta.provider,'OpenAI');
  assert.equal(out.meta.model,'gpt-6.2-sol');
  assert.equal(out.meta.fallback_reason,null);
  assert.match(out.executive_summary,/F1 · Published 2026-12-26/);
  assert.equal(calls.mock.callCount(),1);
});

test('every provider reserves budget, in order, and a local denial stops the chain',async t=>{
  for(const available of [0,1,2,3]){
    const {env,budget}=providerFixture();
    env.OPENAI_API_KEY='openai-test';
    budget.available=available;
    const seen=[];
    const calls=t.mock.method(globalThis,'fetch',async(url,init)=>{
      seen.push(new URL(url).hostname);
      if(!url.includes('openai.com')) assert.doesNotMatch(JSON.stringify(init),/openai-test/);
      if(url.includes('groq.com'))return groqOK();
      return Response.json({error:{message:'unavailable'}},{status:429});
    });
    const response=await report.fetch(request(),env);
    assert.deepEqual(seen,['api.openai.com','api.anthropic.com','api.groq.com'].slice(0,available));
    assert.equal(response.status,available===3?200:429);
    if(available===3)assert.equal((await response.json()).meta.provider,'Groq');
    calls.mock.restore();
  }
});

test('OpenAI refusal is final and is not sent to another provider',async t=>{
  const {env}=providerFixture();
  env.OPENAI_API_KEY='openai-test';
  const calls=t.mock.method(globalThis,'fetch',async()=>Response.json({status:'completed',output:[{content:[{type:'refusal'}]}]}));
  assert.equal((await report.fetch(request(),env)).status,422);
  assert.equal(calls.mock.callCount(),1);
});

test('production workerd sends the OpenAI POST and never follows a provider redirect',async()=>{
  const {Miniflare,convertV4MiniflareOptions}=await import('miniflare');
  const {build}=await import('esbuild');
  const {fileURLToPath}=await import('node:url');
  const worker=fileURLToPath(new URL('../workers/compliance-report.js',import.meta.url));
  const bundle=await build({stdin:{contents:`
    import report from ${JSON.stringify(worker)};
    export default {fetch(req,env){
      return report.fetch(req,{...env,
        PIE_OUTPUTS:{get:async key=>JSON.stringify(key==='flags'
          ? [{id:'item',title:'Correction',change_kind:'changed',source_published_at:'2026-12-26'}]
          : {date:'2026-12-27'})},
        MODEL_BUDGET:{idFromName:x=>x,get:()=>({reserve:async()=>({allowed:true})})}
      });
    }}`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm'});
  let redirect=false;
  const calls=[];
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,compatibilityDate:'2026-05-03',compatibilityFlags:['nodejs_compat'],
    bindings:{OPENAI_API_KEY:'openai-test',WINGMAN_PROXY_SECRET:'test',GROQ_API_KEY:'groq-test'},
    script:bundle.outputFiles[0].text,
    outboundService:async req=>{
      calls.push([req.method,req.url]);
      if(req.url.includes('groq.com'))return groqOK('{"executive_summary":"Correction [F1]"}');
      if(redirect)return Response.redirect('https://unexpected.invalid/elsewhere',307);
      return Response.json({status:'completed',model:'gpt-6.2-sol',output:[{content:[{
        type:'output_text',text:'{"executive_summary":"Correction [F1]"}'}]}]});
    },
  }));
  const run=async()=> (await mf.dispatchFetch('https://test.invalid/api/compliance/report',{
    method:'POST',headers:{'X-Proxy-Secret':'test'},body:'{}'})).json();
  try {
    const first=await run();
    assert.equal(first.meta.provider,'OpenAI');
    assert.equal(first.executive_summary,'Correction [F1 · Published 2026-12-26]');
    assert.deepEqual(first.meta.attempts,[{provider:'OpenAI',status:200}]);
    redirect=true;
    const second=await run();
    assert.equal(second.meta.provider,'Groq');
    assert.deepEqual(second.meta.attempts.map(a=>a.status),[502,200]);
    assert.deepEqual(calls,[['POST','https://api.openai.com/v1/responses'],
      ['POST','https://api.openai.com/v1/responses'],['POST','https://api.groq.com/openai/v1/chat/completions']]);
  }finally{await mf.dispose()}
});

test('only an authorized current standard report is readable by Wingman',async t=>{
  const values=new Map([['flags',JSON.stringify([{id:'f',title:'Change',change_kind:'new',changed_at:'2026-03-01'}])],
    ['pie_brief',JSON.stringify({date:'2026-03-01'})]]);
  const env={WINGMAN_PROXY_SECRET:'test',OPENAI_API_KEY:'fake',
    PIE_OUTPUTS:{get:async k=>values.get(k),put:async(k,v)=>values.set(k,v)},
    MODEL_BUDGET:{idFromName:x=>x,get:()=>({reserve:async()=>({allowed:true})})}};
  t.mock.method(globalThis,'fetch',async()=>Response.json({status:'completed',model:'fixture',
    output:[{content:[{type:'output_text',text:'{"executive_summary":"Changed [F1]"}'}]}]}));
  const latest=()=>readWingmanReport(request(),env);
  assert.equal((await latest()).status,404);
  const result=await (await report.fetch(request({report_type:'full'}),env)).json();
  assert.equal(result.meta.wingman_saved,true);
  assert.equal((await readWingmanReport(request({},'invalid'),env)).status,401);
  const saved=await (await latest()).json();
  assert.equal(saved.report_id,result.meta.report_id);
  assert.equal(saved.summary,result.executive_summary);
  await report.fetch(request({subject:'personal subject'}),env);
  await report.fetch(request({report_type:'procurement'}),env);
  assert.deepEqual(await (await latest()).json(),saved);
  values.set('flags','[]');
  assert.equal((await latest()).status,409);
});

import {scheduledWingmanReport} from '../workers/compliance-report.js';
import {scheduleReport} from '../workers/report-refresh.mjs';

function refreshFixture(t) {
  const flags=[{id:'first',title:'Real change',severity:'info',change_kind:'new'}];
  const brief={date:'2026-12-27',flag_ids:['first'],signal_summary:{total_flags:1}};
  const values=new Map();
  const publish=()=>{
    values.set('flags',JSON.stringify(flags));
    values.set('pie_brief',JSON.stringify(brief));
  };
  publish();
  const state={models:0,saves:0,allowed:true};
  const stub={
    issueReportTicket:()=>state.ticket=crypto.randomUUID(),
    redeemReportTicket:token=>{if (!token || token!==state.ticket) return false; state.ticket=null; return true;},
    beginReport:()=>state.busy ? {state:'pending'} : {lease:'lock'},
    finishReport:(lease,success)=>{assert.equal(lease,'lock');state.saved=success;},
    recordReportCheck:status=>state.status=status,lastReportCheck:()=>state.status,
    reserve:()=>({allowed:state.allowed}),
  };
  const env={WINGMAN_PROXY_SECRET:'test',OPENAI_API_KEY:'fake',
    PIE_OUTPUTS:{get:async k=>values.get(k),put:async(k,v,options)=>{
      assert.equal(options.expirationTtl,172800);
      if(state.writeFails) throw Error('KV unavailable');
      state.saves++;values.set(k,v);
    }},MODEL_BUDGET:{idFromName:x=>x,get:()=>stub}};
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url==='https://uas-forge.com/api/wingman/report/refresh'){
      assert.equal(options.redirect,'manual');
      assert.deepEqual(Object.keys(options.headers),['X-Report-Ticket']);
      const res=await scheduledWingmanReport(new Request(url,options),env);
      assert.doesNotMatch(await res.clone().text(),/executive_summary|summary|PIE-|Real change/);
      return res;
    }
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.ok(JSON.parse(options.body).input.includes(flags[0].title));
    state.models++;
    state.duringModel?.();
    return Response.json({status:'completed',model:'model-test',output:[{content:[{
      type:'output_text',text:'{"executive_summary":"Real change [F1]"}'}]}]});
  });
  return {flags,brief,values,state,publish,env,cron:()=>scheduleReport({},env),
    read:(body={},secret)=>readWingmanReport(request(body,secret),env)};
}

test('scheduled report refresh is private, skips unchanged inputs, and detects either same-day change',async t=>{
  const {env,cron,state,read,flags,brief,publish}=refreshFixture(t);
  assert.equal((await scheduledWingmanReport(request(),env)).status,401);
  assert.equal((await read({refresh:true},'bad')).status,401);
  assert.equal((await read({check_status:true},'bad')).status,401);
  assert.equal((await read()).status,404);
  await cron();
  assert.equal(state.status,'generated');
  const first=await (await read()).json();
  assert.equal(first.trigger,'scheduled');
  assert.equal(first.summary,'Real change [F1 · Source date unavailable]');
  await cron();
  assert.equal((await (await read({check_status:true})).json()).scheduled,'current');
  assert.equal((await (await read({refresh:true})).json()).report_id,first.report_id);
  assert.equal(state.models,1);
  flags[0].title='Corrected development';publish();
  assert.equal((await read()).status,409);
  await cron();
  assert.notEqual((await (await read()).json()).report_id,first.report_id);
  brief.headline='Updated daily evidence';publish();
  state.busy=true;
  assert.equal((await read({refresh:true})).status,202);
  state.busy=false;
  const newer=await (await read({refresh:true,subject:'ignored'})).json();
  assert.equal(newer.trigger,'wingman');
  assert.equal(state.models,3);
  assert.equal(state.saves,3);
});

test('mismatched, failing or superseded inputs never yield an obsolete report',async t=>{
  const {state,brief,publish,read,cron}=refreshFixture(t);
  brief.flag_ids=['different'];publish();
  await assert.rejects(cron(),/503/);
  assert.equal(state.models,0);
  brief.flag_ids=['first'];publish();
  state.allowed=false;
  await assert.rejects(cron(),/429/);
  assert.equal(state.saved,false);
  state.allowed=true;
  state.duringModel=()=>{brief.headline='Changed during generation';publish();};
  await assert.rejects(cron(),/409/);
  assert.equal(state.saves,0);
  state.duringModel=null;state.writeFails=true;
  await assert.rejects(cron(),/503/);
  assert.equal((await read()).status,404);
  state.writeFails=false;
  await cron();
  assert.equal(state.saves,1);
  assert.equal((await read()).status,200);
});

test('scheduled renewal precedes expiry and no-change editions do not require AI',async t=>{
  const {flags,state,publish,read,cron}=refreshFixture(t);
  flags[0].change_kind='baseline';publish();
  await cron();
  const first=await (await read()).json();
  t.mock.method(Date,'now',()=>Date.parse(first.generated)+43*3600000);
  assert.equal((await read()).status,200);
  await cron();
  assert.equal(state.models,0);
  assert.equal(state.saves,2);
  assert.notEqual((await (await read()).json()).report_id,first.report_id);
});
