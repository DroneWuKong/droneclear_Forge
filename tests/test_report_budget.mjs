import test from 'node:test';
import assert from 'node:assert/strict';
import {reportInputs} from '../forge-source/report-evidence.mjs';
import report from '../workers/compliance-report.js';
import groq from '../workers/groq-proxy.js';

const request = (body = {}, secret = 'test') => new Request('https://local.invalid/api/compliance/report', {
  method: 'POST', headers: {'X-Proxy-Secret': secret}, body: JSON.stringify(body),
});
test('reports share model authorization, bounded input and quota before provider spending', async () => {
  const old = globalThis.fetch; let calls = 0, reservations = 0, units = 0;
  let allowed = true, status = 200, content = [{type:'text',text:'{"executive_summary":"Test report"}'}];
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
    assert.equal((await success.json()).executive_summary,'Test report');
    status=403;
    const denied=await report.fetch(request(),env);
    assert.equal(denied.status,403); assert.equal((await denied.json()).error.message,'Provider account unavailable');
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
    return Response.json({content:[{type:'text',text:'{"executive_summary":"Test"}'}]});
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
  brief.collector_evidence.obligations.push({...item,program:'First receipt'});
  assert.deepEqual(reportInputs(flags,brief).newEvidence.obligations.map(r=>r.title),['First receipt']);
  assert.equal(reportInputs(flags,{...brief,date:'2026-12-28'}).newEvidence.obligations.length,0);
});
