import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { cacheKey, ttlFor, upstashCache } from '../src/upstash.js';

const redis = new Map<string, string>();
const ttls: number[] = [];
let down = false;
let calls = 0;
globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
  calls++;
  if (down) throw new Error('down');
  const [cmd, key, value, , ttl = 0] = JSON.parse(init.body as string);
  if (cmd === 'SET') { redis.set(key, value); ttls.push(ttl); }
  return Response.json({ result: cmd === 'GET' ? (redis.get(key) ?? null) : 'OK' });
}) as typeof fetch;

let runs = 0;
const app = new Hono();
app.get('/health', (c) => c.json({ ok: true }));
app.use('*', upstashCache({ url: 'https://example.invalid', token: 't', ttlSeconds: 9999, shortTtlSeconds: 0, prefix: 'test' }));
app.get('/info/:id', (c) => {
  runs++;
  c.header('X-Index-Status', 'complete');
  return c.json({ nextAiringEpisode: { airingAt: Math.floor(Date.now() / 1000) + 1000, timeUntilAiring: 5 } });
});
app.get('/missing', (c) => c.json({ detail: 'no' }, 404));
const settle = () => new Promise((r) => setTimeout(r, 50));

const first = await app.request('/info/1?b=2&a=1');
assert.equal(first.headers.get('X-Cache'), 'MISS');
await first.text();
await settle();
assert.deepEqual(ttls, [9999]);

const second = await app.request('/info/1?a=1&b=2');
assert.equal(second.headers.get('X-Cache'), 'HIT');
assert.equal(second.headers.get('X-Index-Status'), 'complete');
assert.match(second.headers.get('Content-Type')!, /application\/json/);
assert.ok(((await second.json()) as any).nextAiringEpisode.timeUntilAiring > 900);
assert.equal(runs, 1);

calls = 0;
await app.request('/health');
assert.equal(calls, 0);
await app.request('/missing');
await settle();
assert.equal(redis.size, 1);

assert.equal(ttlFor('/schedule/today', null, 3600, 30), 30);
assert.equal(ttlFor('/info/1', 'partial', 3600, 0), 0);
assert.equal(ttlFor('/info/1', 'complete', 3600, 30), 3600);
assert.notEqual(cacheKey('p', 'http://x/s?page=1&page=2'), cacheKey('p', 'http://x/s?page=2&page=1'));

down = true;
calls = 0;
assert.equal((await app.request('/info/2')).status, 200);
assert.equal((await app.request('/info/3')).status, 200);
await settle();
assert.equal(calls, 1);

console.log('upstash cache tests passed');
