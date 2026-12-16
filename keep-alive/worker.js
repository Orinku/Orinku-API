/**
 * Orinku keep-alive: a Cloudflare Worker that pings orinku-meta on a Cron Trigger.
 *
 * Variables (Worker > Settings > Variables and Secrets):
 *   TARGET_URL  required. Base URL, e.g. https://orinku-meta.onrender.com
 *               Several services can be listed, separated by commas.
 *   PING_PATH   optional. Default /health/live (no database queries).
 *               Use /health to check all three databases on every ping.
 */

const TIMEOUT_MS = 90_000; // long enough for a sleeping server to wake up
const RETRY_DELAY_MS = 5_000;

function targets(env) {
  const path = (env.PING_PATH || '/health/live').trim();
  return (env.TARGET_URL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((base) => new URL(path, base).toString());
}

async function pingOnce(url) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { 'User-Agent': 'orinku-keepalive' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    const body = await res.json().catch(() => null);
    // orinku-meta reports "degraded" (HTTP 200) when a source database is unreachable.
    return { url, ok: res.ok, http: res.status, status: body?.status ?? null, ms: Date.now() - started };
  } catch (error) {
    return { url, ok: false, http: null, status: null, ms: Date.now() - started, error: error.message };
  }
}

async function ping(url) {
  const first = await pingOnce(url);
  if (first.ok) return first;
  await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  return { ...(await pingOnce(url)), retried: true };
}

async function pingAll(env) {
  const urls = targets(env);
  if (urls.length === 0) throw new Error('TARGET_URL is not set');
  const results = await Promise.all(urls.map(ping));
  for (const r of results) {
    const log = r.ok && r.status !== 'degraded' ? console.log : console.error;
    log(JSON.stringify(r));
  }
  return results;
}

export default {
  // Runs on the Cron Trigger.
  async scheduled(controller, env, ctx) {
    const failed = (await pingAll(env)).filter((r) => !r.ok);
    // Throwing marks this run as failed in the dashboard.
    if (failed.length) throw new Error(`ping failed: ${failed.map((r) => `${r.url} (${r.http ?? r.error})`).join(', ')}`);
  },

  // Open https://<worker>.workers.dev/health to ping right now and see the result.
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname !== '/health') return new Response('orinku-keepalive is running. Try /health\n');
    try {
      const results = await pingAll(env);
      const ok = results.every((r) => r.ok);
      return Response.json({ ok, results }, { status: ok ? 200 : 502, headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return Response.json({ ok: false, error: error.message }, { status: 500 });
    }
  }
};
