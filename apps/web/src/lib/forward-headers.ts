/**
 * The headers sent on to the API when the web server proxies a request.
 *
 * Next.js forwards a browser's headers as they are, so without this a visitor
 * could claim any address and escape the API's rate limits. Every header that
 * names a client address is removed. If the web host sets a trustworthy header
 * (CLIENT_IP_HEADER, e.g. `x-real-ip` on Vercel), that address is passed on with
 * PROXY_SECRET, which proves to the API that it came from this server.
 */
const CLAIMED_ADDRESS_HEADERS = [
  'forwarded',
  'x-forwarded-for',
  'x-real-ip',
  'x-client-ip',
  'x-proxy-secret',
];

export interface ForwardSettings {
  secret?: string | undefined;
  /** Only a header that the host itself overwrites; never one a browser controls. */
  clientIpHeader?: string | undefined;
}

export function forwardHeaders(incoming: Headers, settings: ForwardSettings): Headers {
  const headers = new Headers(incoming);
  const address = settings.clientIpHeader
    ? incoming.get(settings.clientIpHeader)?.split(',')[0]?.trim()
    : undefined;
  for (const name of CLAIMED_ADDRESS_HEADERS) headers.delete(name);
  if (settings.secret && address) {
    headers.set('x-client-ip', address);
    headers.set('x-proxy-secret', settings.secret);
  }
  return headers;
}
