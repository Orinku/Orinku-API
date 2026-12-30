/**
 * Response cache in Upstash Redis, over its REST API (plain fetch, no SDK).
 *
 * Mounted after the site and /health routes, so those never touch it. Only 200 answers to GET / HEAD are stored.
 * How long entries live comes from the env (0 = no expiry). Upstash being slow or down never fails a request:
 * the route just runs as if there were no cache, and Upstash is left alone for a short while.
 */
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import type { MiddlewareHandler } from 'hono';

const zip = promisify(gzip);
const unzip = promisify(gunzip);

const BACKOFF_MS = 30_000;
const MAX_VALUE_CHARS = 900_000; // stays under Upstash's smallest request size limit (1 MB)
const KEPT_HEADERS = ['Content-Type', 'Cache-Control', 'X-Index-Status'];

export type UpstashOptions = {
  url: string;
  token: string;
  /** 0 = entries never expire. */
  ttlSeconds: number;
  /** For /schedule* and partial records. 0 = never expire. */
  shortTtlSeconds: number;
  /** Put anything that changes the answers (settings, format version) in here. */
  prefix: string;
  timeoutMs?: number;
};

type Entry = { h: Record<string, string>; b: string };

/** The same parameters in another order share a key. Repeated names keep their order, because the first one wins. */
export function cacheKey(prefix: string, url: string): string {
  const { pathname, searchParams } = new URL(url);
  searchParams.sort();
  return `${prefix}:${createHash('sha256').update(`${pathname}?${searchParams}`).digest('base64url')}`;
}

/** Schedules carry "today" and "aired", which move with the clock; a partial record is about to be completed. */
export function ttlFor(path: string, indexStatus: string | null, ttlSeconds: number, shortTtlSeconds: number): number {
  return path === '/schedule' || path.startsWith('/schedule/') || indexStatus === 'partial' ? shortTtlSeconds : ttlSeconds;
}

/** A countdown must not stand still while the response sits in the cache. */
function freshCountdowns(body: string): string {
  if (!body.includes('"timeUntilAiring"')) return body;
  const now = Math.floor(Date.now() / 1000);
  return JSON.stringify(JSON.parse(body, (_key, v) =>
    v && typeof v.airingAt === 'number' && typeof v.timeUntilAiring === 'number' ? { ...v, timeUntilAiring: Math.max(0, v.airingAt - now) } : v
  ));
}

export const cacheStats = {
  enabled: false, hits: 0, misses: 0, stored: 0, tooLarge: 0, errors: 0,
  lastError: null as null | { command: string; reason: string; at: string }
};
/** Writes and reads back one test key. Null until the cache is set up. */
export let pingCache: null | (() => Promise<{ status: 'ok' | 'error'; ms: number }>) = null;

/** A safe label: the raw message can name hosts, so it only goes to the log. */
const why = (m: string) =>
  /abort|timeout/i.test(m) ? 'timeout' : /NOPERM|read.?only/i.test(m) ? 'read_only_token' : /WRONGPASS|unauthorized|401/i.test(m) ? 'bad_token' : /limit|quota/i.test(m) ? 'limit_reached' : /OOM|max.*size/i.test(m) ? 'storage_full' : 'error';

export function upstashCache(options: UpstashOptions): MiddlewareHandler {
  const endpoint = options.url.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 3000;
  let downUntil = 0;

  async function command(args: (string | number)[]): Promise<unknown> {
    if (Date.now() < downUntil) return null;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${options.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(timeoutMs)
      });
      const data = (await res.json()) as { result?: unknown; error?: string };
      if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`);
      return data.result;
    } catch (error) {
      if (Date.now() >= downUntil) console.error(`[upstash] ${args[0]} failed, skipping the cache for ${BACKOFF_MS / 1000}s: ${(error as Error).message}`);
      downUntil = Date.now() + BACKOFF_MS;
      cacheStats.errors++;
      cacheStats.lastError = { command: String(args[0]), reason: why((error as Error).message), at: new Date().toISOString() };
      return null;
    }
  }

  cacheStats.enabled = true;
  pingCache = async () => {
    const started = Date.now();
    const key = `${options.prefix}:ping`;
    const ok = (await command(['SET', key, '1', 'EX', 60])) === 'OK' && (await command(['GET', key])) === '1';
    return { status: ok ? 'ok' : 'error', ms: Date.now() - started };
  };

  return async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
    const key = cacheKey(options.prefix, c.req.url);

    const stored = await command(['GET', key]);
    if (typeof stored === 'string') {
      try {
        const entry = JSON.parse(stored) as Entry;
        const body = freshCountdowns((await unzip(Buffer.from(entry.b, 'base64'))).toString('utf8'));
        cacheStats.hits++;
        return c.body(body, 200, { ...entry.h, 'X-Cache': 'HIT' });
      } catch (error) {
        console.error(`[upstash] unreadable entry, loading again: ${(error as Error).message}`);
      }
    }

    await next();
    if (c.res.status !== 200) return;

    const headers: Record<string, string> = {};
    for (const name of KEPT_HEADERS) {
      const value = c.res.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    const ttl = ttlFor(c.req.path, c.res.headers.get('X-Index-Status'), options.ttlSeconds, options.shortTtlSeconds);
    const copy = c.res.clone();
    cacheStats.misses++;
    c.res.headers.set('X-Cache', Date.now() < downUntil ? 'BYPASS' : 'MISS');

    // Stored in the background, so a miss is not slowed down by the write.
    void (async () => {
      const b = (await zip(Buffer.from(await copy.arrayBuffer()))).toString('base64');
      const value = JSON.stringify({ h: headers, b } satisfies Entry);
      if (value.length > MAX_VALUE_CHARS) cacheStats.tooLarge++;
      else if ((await command(ttl > 0 ? ['SET', key, value, 'EX', ttl] : ['SET', key, value])) === 'OK') cacheStats.stored++;
    })().catch((error: Error) => console.error(`[upstash] could not store: ${error.message}`));
  };
}
