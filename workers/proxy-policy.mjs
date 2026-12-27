import { timingSafeEqual } from './_auth.js';
export const PROXY_HEADERS = {
  'Content-Type': 'application/json', 'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Proxy-Secret',
};
export const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: PROXY_HEADERS });
export async function readBoundedJson(request, limit = 32768) {
  if (!request.body) throw new Error('Body required');
  const reader = request.body.getReader();
  const chunks = []; let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) { await reader.cancel(); throw new Error('Request exceeds 32 KiB'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const merged = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
  const body = JSON.parse(new TextDecoder().decode(merged));
  if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('JSON object required');
  return { body, inputUnits: length };
}
export async function authorize(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: PROXY_HEADERS });
  if (request.method !== 'POST') return json({ error: 'POST required' }, 405);
  if (!env.WINGMAN_PROXY_SECRET) return json({ error: 'Model access is not configured' }, 503);
  if (!await timingSafeEqual(request.headers.get('x-proxy-secret'), env.WINGMAN_PROXY_SECRET)) return json({ error: 'Unauthorized' }, 401);
  if (!env.MODEL_BUDGET) return json({ error: 'Shared model budget is unavailable' }, 503);
  return null;
}
export function outputLimit(value, max = 4096) {
  if (value == null) return 1000;
  if (!Number.isInteger(value) || value < 1) throw new Error('Output limit must be a positive integer');
  return Math.min(value, max);
}
export function allowedModel(body, env, provider, fallback) {
  const allowed = (env[`${provider}_ALLOWED_MODELS`] || fallback).split(',').map(x => x.trim()).filter(Boolean);
  const model = body.model || allowed[0];
  if (!allowed.includes(model)) throw new Error('Model is not permitted');
  return model;
}
const budget = env => env.MODEL_BUDGET.get(env.MODEL_BUDGET.idFromName('owner-model-budget-v1'));
export const limits = {minute:20, day:200, units:500000};
const pools = ['chat','groq','refresh'];
export async function readModelBudget(req,env) {
  const denied = await authorize(req,env);
  if (denied) return denied;
  try { return json(await budget(env).modelStatus()); }
  catch { return json({error:'Shared model budget is unavailable'},503); }
}

export async function reserve(env, inputUnits, outputTokens, pool='chat') {
  try {
    const stub = budget(env);
    const result = await stub.reserve({units:inputUnits+outputTokens, pool});
    if (!result?.allowed) return json({error:'Shared model budget exhausted',
      code:result?.groqAvailable ? 'groq_capacity_available' : 'shared_limit',
      retry_after:result?.retryAfter || 60},429);
    return {stub,id:result.id};
  } catch { return json({ error: 'Shared model budget is unavailable' }, 503); }
}

// Only count measurements from a successful, server-selected upstream. Missing
// or malformed metering, network failures and rejected requests keep the hold.
export function measuredTokens(data,provider) {
  const u = data?.usage;
  const valid = n => Number.isSafeInteger(n) && n>=0;
  let total;
  if (provider==='gemini') total=data?.usageMetadata?.totalTokenCount;
  else if (provider==='claude') {
    const parts=[u?.input_tokens,u?.output_tokens,u?.cache_read_input_tokens ?? 0,u?.cache_creation_input_tokens ?? 0];
    if (parts.every(valid)) total=parts.reduce((n,v)=>n+v,0);
  } else {
    const input=provider==='groq' ? u?.prompt_tokens : u?.input_tokens;
    const output=provider==='groq' ? u?.completion_tokens : u?.output_tokens;
    if (valid(input) && valid(output) && u.total_tokens>=input+output) total=u.total_tokens;
  }
  return valid(total) && total>0 ? total : null;
}

export async function settleUsage(reservation,response,provider) {
  if (!reservation.id || !response.ok) return;
  try {
    const units=measuredTokens(await response.clone().json(),provider);
    if (units) await reservation.stub.settleModel({id:reservation.id,units});
  } catch { /* Retain the full reservation if accounting is unavailable. */ }
}

export function modelState(previous,now) {
  const minute=Math.floor(now/60000), day=Math.floor(now/86400000);
  const prior=previous?.day===day ? previous : {};
  // Preserve pre-upgrade daily counters. Their historical usage was never measured.
  return {minute,day,minuteCount:prior.minute===minute ? prior.minuteCount : 0,
    dayCount:prior.dayCount ?? 0,units:prior.units ?? 0,usage:{...prior.usage},
    holds:{...prior.holds},settled:prior.settled ?? 0,measured:prior.measured ?? 0};
}

export function budgetDecision(previous,units,now,cap=limits,pool='chat') {
  const state=modelState(previous,now);
  const daily={allowed:false,retryAfter:86400-Math.floor(now/1000)%86400,state};
  if (!pools.includes(pool) || !Number.isSafeInteger(units) || units<1 || units>65536) return daily;
  if (state.minuteCount>=cap.minute) return {allowed:false,retryAfter:60-Math.floor(now/1000)%60,state};
  if (state.dayCount>=cap.day || state.units+units>cap.units) return daily;
  // Each group may spend shared capacity, but cannot consume another group's
  // last 10% of tokens or 5% of requests. All reservations use one global cap.
  const fits = group => {
    let protectedUnits=0, protectedCalls=0;
    for (const other of pools) if (other!==group) {
      protectedUnits+=Math.max(0,Math.floor(cap.units/10)-(state.usage[other]?.units || 0));
      protectedCalls+=Math.max(0,Math.floor(cap.day/20)-(state.usage[other]?.calls || 0));
    }
    return state.units+units<=cap.units-protectedUnits && state.dayCount<cap.day-protectedCalls;
  };
  if (!fits(pool)) return {...daily,groqAvailable:pool==='chat' && fits('groq')};
  const prior=state.usage[pool] || {calls:0,units:0};
  state.usage[pool]={calls:prior.calls+1,units:prior.units+units};
  state.minuteCount++;state.dayCount++;state.units+=units;
  return {allowed:true,state};
}

export function settleModelUsage(prior,{id,units},now) {
  const state=modelState(prior,now);
  if (!Object.hasOwn(state.holds,id) || !Number.isSafeInteger(units) || units<1) return null;
  const hold=state.holds[id];
  delete state.holds[id];
  const delta=units-hold.units;
  state.units+=delta;
  state.usage[hold.pool].units+=delta;
  state.settled++;
  state.measured+=units;
  return state;
}
