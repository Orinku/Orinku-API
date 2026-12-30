/**
 * Orinku keep-alive: a Cloudflare Worker that pings Orinku API on a Cron Trigger.
 *
 * Variables (Worker > Settings > Variables and Secrets):
 *   TARGET_URL  required. Base URL, e.g. https://orinku-api.onrender.com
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
    // Orinku API reports "degraded" (HTTP 200) when a source database is unreachable.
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

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Orinku keep-alive</title><link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🦊</text></svg>">
<style>
:root{--bg:#0c0a12;--fg:#f3f1fa;--mut:#a9a4bd;--card:#14111d;--rule:#262235;--fox:#ff9540;--ok:#3ecf8e;--warn:#f5b73b;--bad:#ff7070;color-scheme:dark light}
@media(prefers-color-scheme:light){:root{--bg:#f7f6fb;--fg:#17132a;--mut:#5d5873;--card:#fff;--rule:#e5e2f0;--fox:#b84a05;--ok:#12865a;--warn:#a56a00;--bad:#c92a2a}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;font:16px/1.6 system-ui,sans-serif;color:var(--fg);background:radial-gradient(50rem 26rem at 80% -8rem,#ff954026,transparent 70%),var(--bg)}
main{max-width:38rem;margin:auto;padding:3rem 1rem}h1{margin:0;font-size:2rem;letter-spacing:-.03em}p{margin:.25rem 0;color:var(--mut)}
.card{margin-top:1rem;padding:1.1rem 1.25rem;border:1px solid var(--rule);border-radius:18px;background:var(--card)}
.big{font-size:1.4rem;font-weight:800}.row{display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap;align-items:center}.url{overflow-wrap:anywhere}
.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}.bars{display:flex;gap:3px;height:28px;margin-top:.8rem}.bars i{flex:1;max-width:14px;border-radius:4px;background:currentColor}
button{font:600 .95rem system-ui,sans-serif;border:0;border-radius:99px;padding:.6rem 1.3rem;background:var(--fox);color:var(--bg);cursor:pointer}button:disabled{opacity:.5}
</style><main><h1>🦊 Orinku keep-alive</h1><p>Wakes your server every 10 minutes.</p>
<div class="card row"><div><div class="big" id="state" role="status">Checking…</div><p id="when"></p></div><button id="go">⚡ Ping now</button></div>
<div id="list"></div><div class="card row"><span>⏰ Next scheduled ping</span><b id="next"></b></div></main>
<script>
var seen={},$=function(i){return document.getElementById(i)};
function add(p,tag,cls,text){var n=document.createElement(tag);n.className=cls;n.textContent=text||'';p.appendChild(n);return n}
function tone(r){return !r.ok?'bad':r.status==='degraded'?'warn':'ok'}
function run(){$('go').disabled=true;fetch('/health',{cache:'no-store'}).then(function(r){return r.json()}).then(function(d){
if(!d.results)throw new Error(d.error);$('list').textContent='';var worst='ok';
d.results.forEach(function(r){var t=tone(r);if(t==='bad'||(t==='warn'&&worst==='ok'))worst=t;
var h=seen[r.url]=(seen[r.url]||[]).concat(t).slice(-20),c=add($('list'),'div','card'),row=add(c,'div','row');
add(row,'b','url',new URL(r.url).host);add(row,'b',t,t==='ok'?'● Online':t==='warn'?'● Degraded':'● Down');
add(c,'p','',(r.http?'HTTP '+r.http:r.error)+' · '+r.ms+' ms'+(r.retried?' · retried':''));
var bars=add(c,'div','bars');h.forEach(function(x){add(bars,'i',x)})});
$('state').className='big '+worst;$('state').textContent=worst==='ok'?'All good ✅':worst==='warn'?'Needs a look ⚠️':'Something is down ❌';
}).catch(function(e){$('state').className='big bad';$('state').textContent=e.message||'Ping failed'}).then(function(){$('go').disabled=false;$('when').textContent='Checked '+new Date().toLocaleTimeString()})}
function tick(){var s=600-Math.floor(Date.now()/1000)%600;$('next').textContent=Math.floor(s/60)+'m '+('0'+s%60).slice(-2)+'s'}
$('go').onclick=run;tick();setInterval(tick,1000);run();setInterval(function(){if(!document.hidden)run()},60000);
</script></html>`;

export default {
  // Runs on the Cron Trigger.
  async scheduled(controller, env, ctx) {
    const failed = (await pingAll(env)).filter((r) => !r.ok);
    // Throwing marks this run as failed in the dashboard.
    if (failed.length) throw new Error(`ping failed: ${failed.map((r) => `${r.url} (${r.http ?? r.error})`).join(', ')}`);
  },

  // "/" is the status page, "/health" pings right now and returns JSON.
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/') return new Response(PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (pathname !== '/health') return new Response('Not found\n', { status: 404 });
    try {
      const results = await pingAll(env);
      const ok = results.every((r) => r.ok);
      return Response.json({ ok, results }, { status: ok ? 200 : 502, headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return Response.json({ ok: false, error: error.message }, { status: 500 });
    }
  }
};
