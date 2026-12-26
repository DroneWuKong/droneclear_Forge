import {readArticleStaticJSON} from '../workers/research-static-transport.mjs';

const headers = {
  'Content-Type':'application/json; charset=utf-8',
  'Cache-Control':'no-store',
  'Strict-Transport-Security':'max-age=31536000',
  'X-Frame-Options':'SAMEORIGIN',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'strict-origin-when-cross-origin',
  'X-Permitted-Cross-Domain-Policies':'none',
  'Permissions-Policy':'camera=(self), microphone=(), geolocation=(), payment=()',
};

async function serve(context, head = false) {
  try {
    const raw = await readArticleStaticJSON(context.env.ASSETS, context.request.url);
    if (raw === null) return context.next();
    return new Response(head ? null : raw, {
      headers,
    });
  } catch {
    return new Response(head ? null : '{"error":"Static JSON transport unavailable"}', {
      status:503, headers,
    });
  }
}
export function onRequestGet(context) { return serve(context); }
export function onRequestHead(context) { return serve(context, true); }
