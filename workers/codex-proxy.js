import { authorize, json, readBoundedJson, reserve, settleUsage } from './proxy-policy.mjs';

const model = 'gpt-6.2-sol';

// Only server code selects the model, output format, token cap and retention.
export async function codexResponse(env, input, maxTokens, text, pool='chat') {
  const payload = JSON.stringify({
    model, store:false, reasoning:{effort:'low'}, max_output_tokens:maxTokens, input, text,
  });
  const size = new TextEncoder().encode(payload).byteLength;
  if (size > 32768) return json({error:'Model input exceeds 32 KiB'},400);
  const reservation = await reserve(env, size, maxTokens, pool);
  if (reservation instanceof Response) return reservation;
  const headers = {'X-Model-Upstream':'openai'};
  try {
    const response = await fetch('https://api.openai.com/v1/responses', {
      // workerd only accepts manual or follow. Never forward bearer credentials.
      method:'POST', redirect:'manual', signal:AbortSignal.timeout(30000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer ' + env.OPENAI_API_KEY},
      body:payload,
    });
    if (response.status >= 300 && response.status < 400) return new Response(null, {status:502, headers});
    await settleUsage(reservation,response,'codex');
    return new Response(response.body, {status:response.status, headers});
  } catch {
    return new Response(null, {status:502, headers});
  }
}

// Distinguish upstream failure from a refusal or a shared policy denial.
const unavailable = () => json({error:'Codex unavailable', code:'provider_unavailable'}, 502);

export default {
  async fetch(req, env) {
    const denied = await authorize(req, env);
    if (denied) return denied;
    let input;
    try {
      const {body} = await readBoundedJson(req);
      if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 100) {
        throw new Error();
      }
      input = body.messages.map(({role, content}) => {
        if (!['system','user','assistant'].includes(role) || typeof content !== 'string' || !content.trim()) {
          throw new Error();
        }
        return {role, content};
      });
    } catch {
      return json({error:'Expected 1–100 text messages within 32 KiB.'},400);
    }
    if (!env.OPENAI_API_KEY) return unavailable();
    const response = await codexResponse(env, input, 2048);
    if (!response.headers.has('X-Model-Upstream')) return response;
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const billing = response.status === 400 && /billing|insufficient credits/i.test(data?.error?.message || '');
      if (billing || [401,402,403,404,408,429].includes(response.status) || response.status >= 500) {
        return unavailable();
      }
      return json({error:'Codex could not accept this request.'},422);
    }
    const parts = Array.isArray(data?.output) ? data.output.flatMap(item => item?.content || []) : [];
    if (parts.some(p => p?.type === 'refusal') || data?.incomplete_details?.reason === 'content_filter' ||
        data?.error?.code === 'content_policy_violation') {
      return json({error:'The model declined this request.'},422);
    }
    const text = parts.filter(p => p?.type === 'output_text' && typeof p.text === 'string')
      .map(p => p.text).join('').trim();
    if (data?.status !== 'completed' || !text) return unavailable();
    return json({model:data.model || model, text});
  },
};
