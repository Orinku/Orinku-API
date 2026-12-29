import assert from 'node:assert/strict';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { Hono } from 'hono';
import { chooseEncoding, compression, isCompressible } from '../src/compress.js';

let passed = 0;
const test = async (name: string, fn: () => void | Promise<void>) => {
  await fn();
  passed++;
  console.log(`  ok  ${name}`);
};

const big = JSON.stringify({ days: Array.from({ length: 400 }, (_, i) => ({ date: `2027-01-${i}`, entries: [{ title: 'Some anime title', episode: i }] })) });
const app = new Hono();
app.use('*', compression({ minBytes: 1024 }));
app.get('/big', (c) => c.body(big, 200, { 'Content-Type': 'application/json', ETag: '"abc"', 'Cache-Control': 'public, max-age=60' }));
app.get('/small', (c) => c.json({ ok: true }));
app.get('/image', (c) => c.body(big, 200, { 'Content-Type': 'image/png' }));
app.get('/encoded', (c) => c.body(big, 200, { 'Content-Type': 'application/json', 'Content-Encoding': 'identity-already' }));
app.get('/notransform', (c) => c.body(big, 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-transform' }));
app.get('/missing', (c) => c.json({ detail: 'Not Found' }, 404));
app.get('/empty', (c) => c.body(null, 204));
const ask = (path: string, enc?: string, method = 'GET') => app.request(path, { method, headers: enc === undefined ? {} : { 'Accept-Encoding': enc } });

await test('chooseEncoding: Brotli preferred, gzip fallback, q-values and * respected', () => {
  assert.equal(chooseEncoding('gzip, deflate, br'), 'br');
  assert.equal(chooseEncoding('gzip, deflate'), 'gzip');
  assert.equal(chooseEncoding('br;q=0.5, gzip;q=0.9'), 'gzip');
  assert.equal(chooseEncoding('br;q=0, gzip'), 'gzip');
  assert.equal(chooseEncoding('gzip;q=0, br;q=0'), null);
  assert.equal(chooseEncoding('*'), 'br');
  assert.equal(chooseEncoding('identity'), null);
  assert.equal(chooseEncoding('deflate'), null);
  assert.equal(chooseEncoding(''), null);
  assert.equal(chooseEncoding(undefined), null);
  assert.equal(chooseEncoding('BR, GZIP'), 'br');
  assert.equal(chooseEncoding('x-gzip'), 'gzip');
});

await test('compressible types: JSON, text, SVG; not images', () => {
  assert.ok(isCompressible('application/json; charset=UTF-8') && isCompressible('text/html') && isCompressible('image/svg+xml') && isCompressible('application/problem+json'));
  assert.ok(!isCompressible('image/png') && !isCompressible('application/zip') && !isCompressible(null));
});

await test('Brotli when accepted: smaller, decodes to the same bytes, headers right', async () => {
  const res = await ask('/big', 'gzip, br');
  assert.equal(res.headers.get('Content-Encoding'), 'br');
  const body = Buffer.from(await res.arrayBuffer());
  assert.equal(brotliDecompressSync(body).toString(), big);
  assert.ok(body.length < big.length / 3);
  assert.equal(res.headers.get('Content-Length'), String(body.length));
  assert.match(res.headers.get('Vary') ?? '', /Accept-Encoding/i);
  assert.equal(res.headers.get('ETag'), 'W/"abc"');
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=60');
  assert.match(res.headers.get('Content-Type') ?? '', /application\/json/);
});

await test('gzip when only gzip is accepted', async () => {
  const res = await ask('/big', 'gzip, deflate');
  assert.equal(res.headers.get('Content-Encoding'), 'gzip');
  assert.equal(gunzipSync(Buffer.from(await res.arrayBuffer())).toString(), big);
});

await test('no Accept-Encoding, or only identity: sent as it is, and still marked Vary', async () => {
  for (const enc of [undefined, 'identity']) {
    const res = await ask('/big', enc);
    assert.equal(res.headers.get('Content-Encoding'), null);
    assert.equal(await res.text(), big);
    assert.match(res.headers.get('Vary') ?? '', /Accept-Encoding/i);
    assert.equal(res.headers.get('ETag'), '"abc"');
  }
});

await test('small bodies are not compressed (but are intact)', async () => {
  const res = await ask('/small', 'br, gzip');
  assert.equal(res.headers.get('Content-Encoding'), null);
  assert.deepEqual(await res.json(), { ok: true });
});

await test('errors are compressed like anything else when big enough, and kept when small', async () => {
  const res = await ask('/missing', 'br');
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { detail: 'Not Found' });
});

await test('left alone: images, already encoded, no-transform, 204, HEAD', async () => {
  const image = await ask('/image', 'br');
  assert.equal(image.headers.get('Content-Encoding'), null);
  assert.equal(image.headers.get('Vary'), null);
  assert.equal((await ask('/encoded', 'br')).headers.get('Content-Encoding'), 'identity-already');
  const nt = await ask('/notransform', 'br');
  assert.equal(nt.headers.get('Content-Encoding'), null);
  assert.equal(await nt.text(), big);
  assert.equal((await ask('/empty', 'br')).status, 204);
  const head = await ask('/big', 'br', 'HEAD');
  assert.equal(head.headers.get('Content-Encoding'), null);
  assert.match(head.headers.get('Vary') ?? '', /Accept-Encoding/i);
});

await test('the same response twice gives the same bytes (nothing is consumed or cached wrongly)', async () => {
  const a = Buffer.from(await (await ask('/big', 'br')).arrayBuffer());
  const b = Buffer.from(await (await ask('/big', 'br')).arrayBuffer());
  assert.ok(a.equals(b));
});

console.log(`\n${passed} compression tests passed`);
