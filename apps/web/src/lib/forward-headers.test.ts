import { describe, expect, it } from 'vitest';
import { forwardHeaders } from './forward-headers';

const spoofed = new Headers({
  cookie: 'session=abc',
  'x-forwarded-for': '198.51.100.1',
  'x-client-ip': '198.51.100.2',
  'x-proxy-secret': 'guess',
  'x-real-ip': '198.51.100.3',
  forwarded: 'for=198.51.100.4',
  'x-platform-ip': '203.0.113.9, 10.0.0.1',
});
const secret = 'a-shared-secret-of-at-least-32-characters';

describe('forwardHeaders', () => {
  it('removes every address a browser claims, keeping other headers', () => {
    const headers = forwardHeaders(spoofed, {});
    for (const name of [
      'x-forwarded-for',
      'x-client-ip',
      'x-proxy-secret',
      'x-real-ip',
      'forwarded',
    ]) {
      expect(headers.has(name), name).toBe(false);
    }
    expect(headers.get('cookie')).toBe('session=abc');
  });

  it('passes on the address from the host’s header, with the secret', () => {
    const headers = forwardHeaders(spoofed, { secret, clientIpHeader: 'x-platform-ip' });
    expect(headers.get('x-client-ip')).toBe('203.0.113.9');
    expect(headers.get('x-proxy-secret')).toBe(secret);
  });

  it('reads the host header before removing it', () => {
    const headers = forwardHeaders(spoofed, { secret, clientIpHeader: 'x-real-ip' });
    expect(headers.get('x-client-ip')).toBe('198.51.100.3');
    expect(headers.has('x-real-ip')).toBe(false);
  });

  it.each([
    { secret },
    { clientIpHeader: 'x-platform-ip' },
    { secret, clientIpHeader: 'x-absent' },
  ])('sends no address when %o is incomplete', (settings) => {
    const headers = forwardHeaders(spoofed, settings);
    expect(headers.has('x-client-ip')).toBe(false);
    expect(headers.has('x-proxy-secret')).toBe(false);
  });
});
