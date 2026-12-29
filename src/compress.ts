/**
 * Response compression: Brotli when the client accepts it, gzip otherwise, nothing for clients that accept neither.
 * Hono's own compress() has no Brotli, so this uses node:zlib directly. Our responses are small buffered JSON, which is why the whole body is read at once.
 *
 * Skipped: HEAD, bodies under `minBytes`, anything already encoded, partial content, `Cache-Control: no-transform`, and types that do not shrink (images, archives).
 * `Vary: Accept-Encoding` is always added to a compressible response, compressed or not, so a cache never hands a Brotli body to a client that cannot read it.
 */
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import type { MiddlewareHandler } from 'hono';

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

export type Encoding = 'br' | 'gzip';

/** Picks from an Accept-Encoding header: highest q wins, Brotli over gzip on a tie, q=0 means "never", `*` covers what is not named. */
export function chooseEncoding(header: string | null | undefined): Encoding | null {
  if (!header) return null;
  const q = new Map<string, number>();
  for (const part of header.split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    if (!name) continue;
    let weight = 1;
    for (const p of params) {
      const m = /^\s*q\s*=\s*([0-9.]+)\s*$/.exec(p);
      if (m) weight = Number(m[1]);
    }
    if (Number.isFinite(weight)) q.set(name.trim(), weight);
  }
  const weightOf = (e: string) => q.get(e) ?? q.get('*') ?? 0;
  const br = weightOf('br'), gzipQ = Math.max(weightOf('gzip'), weightOf('x-gzip'));
  if (br <= 0 && gzipQ <= 0) return null;
  return br >= gzipQ ? 'br' : 'gzip';
}

const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|manifest\+json|[\w.+-]+\+(json|xml))|image\/svg\+xml)/i;
export const isCompressible = (contentType: string | null) => contentType !== null && COMPRESSIBLE.test(contentType);

export function compression(options: { minBytes?: number; brotliQuality?: number; gzipLevel?: number } = {}): MiddlewareHandler {
  const minBytes = options.minBytes ?? 1024;
  // Quality 11 is far too slow for responses built on request; 4 to 5 is close to gzip speed and clearly smaller.
  const quality = options.brotliQuality ?? 4;
  const level = options.gzipLevel ?? 6;
  return async (c, next) => {
    await next();
    const res = c.res;
    if (!isCompressible(res.headers.get('Content-Type'))) return;
    const vary = res.headers.get('Vary');
    if (!vary || !/(^|,)\s*(accept-encoding|\*)\s*(,|$)/i.test(vary)) res.headers.append('Vary', 'Accept-Encoding');

    if (c.req.method === 'HEAD' || !res.body || res.status === 204 || res.status === 206 || res.status === 304 || res.status < 200) return;
    if (res.headers.has('Content-Encoding') || res.headers.has('Content-Range') || /no-transform/i.test(res.headers.get('Cache-Control') ?? '')) return;
    const encoding = chooseEncoding(c.req.header('Accept-Encoding'));
    if (!encoding) return;
    const declared = Number(res.headers.get('Content-Length'));
    if (Number.isFinite(declared) && declared > 0 && declared < minBytes) return;

    const raw = Buffer.from(await res.arrayBuffer());
    let body: Buffer = raw;
    let encoded = false;
    if (raw.length >= minBytes) {
      try {
        body = encoding === 'br'
          ? await brotli(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
          : await gz(raw, { level });
        encoded = body.length < raw.length;
      } catch (error) {
        console.error('compression failed, sending the response as it is', error);
      }
    }
    if (!encoded) body = raw;
    // The body was consumed above, so a response is always rebuilt, encoded or not. Hono copies the old headers onto it, hence the headers are fixed afterwards.
    c.res = new Response(new Uint8Array(body), { status: res.status, statusText: res.statusText, headers: res.headers });
    c.res.headers.set('Content-Length', String(body.length));
    if (encoded) {
      c.res.headers.set('Content-Encoding', encoding);
      const etag = c.res.headers.get('ETag');
      if (etag && !etag.startsWith('W/')) c.res.headers.set('ETag', `W/${etag}`);
    }
  };
}
