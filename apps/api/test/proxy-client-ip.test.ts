import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { proxyClientIp } from '../src/common/proxy-client-ip';

function run(secret: string | undefined, headers: Record<string, string>) {
  const req = { headers: { 'x-forwarded-for': '104.16.0.1', ...headers } } as unknown as IncomingMessage;
  let called = false;
  proxyClientIp(secret)(req, undefined, () => (called = true));
  expect(called).toBe(true);
  return req.headers;
}

describe('proxyClientIp', () => {
  it('uses the browser address the Pages Function vouches for with the secret', () => {
    const h = run('s3cret-value', { 'x-proxy-secret': 's3cret-value', 'x-client-ip': '203.0.113.7' });
    expect(h['x-forwarded-for']).toBe('203.0.113.7');
    expect(h['x-proxy-secret']).toBeUndefined();
    expect(h['x-client-ip']).toBeUndefined();
  });

  it('ignores X-Client-IP with a wrong or missing secret, and strips it', () => {
    for (const given of ['wrong-value!', '', undefined]) {
      const h = run('s3cret-value', { ...(given !== undefined && { 'x-proxy-secret': given }), 'x-client-ip': '203.0.113.7' });
      expect(h['x-forwarded-for']).toBe('104.16.0.1');
      expect(h['x-client-ip']).toBeUndefined();
    }
  });

  it('does nothing when PROXY_SECRET is not configured', () => {
    const h = run(undefined, { 'x-proxy-secret': '', 'x-client-ip': '203.0.113.7' });
    expect(h['x-forwarded-for']).toBe('104.16.0.1');
  });
});
