/**
 * Cloudflare Pages Function: relays /api/* to the API server, so the app and the API share one
 * origin and the SameSite=Strict auth cookies work. Settings (Pages > Settings > Variables):
 *   API_ORIGIN    the API: https://api.<your-ip>.sslip.io (VM behind Caddy) or https://<project>.vercel.app
 *   PROXY_SECRET  the same random value as PROXY_SECRET on the API side (VM .env or Vercel)
 */
export async function onRequest({ request, env }) {
  if (!env.API_ORIGIN || !env.PROXY_SECRET) return new Response('API is not configured', { status: 503 });
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, env.API_ORIGIN);
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('cf-connecting-ip');
  headers.set('x-proxy-secret', env.PROXY_SECRET);
  headers.set('x-client-ip', request.headers.get('cf-connecting-ip') ?? '');
  const res = await fetch(target, {
    method: request.method,
    headers,
    body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
    redirect: 'manual',
  });
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'no-store');
  return out;
}
