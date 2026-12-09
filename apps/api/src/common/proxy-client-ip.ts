import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/**
 * Behind the Cloudflare Pages Function (apps/web/functions/api/[[path]].js) every request reaches the API from
 * Cloudflare's address. The Function sends the browser's address in X-Client-IP together with the shared
 * PROXY_SECRET; only when the secret matches is that address used for rate limiting (it replaces
 * X-Forwarded-For, which Express reads for req.ip). Both headers are always removed, so a caller without the
 * secret cannot choose the address it is counted under.
 */
export function proxyClientIp(secret: string | undefined) {
  const expected = secret ? Buffer.from(secret) : undefined;
  return (req: IncomingMessage, _res: unknown, next: () => void) => {
    const given = req.headers['x-proxy-secret'];
    const clientIp = req.headers['x-client-ip'];
    delete req.headers['x-proxy-secret'];
    delete req.headers['x-client-ip'];
    if (expected && typeof given === 'string' && typeof clientIp === 'string' && clientIp) {
      const g = Buffer.from(given);
      if (g.length === expected.length && timingSafeEqual(g, expected)) {
        req.headers['x-forwarded-for'] = clientIp.trim();
      }
    }
    next();
  };
}
