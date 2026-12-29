import { $, el, getJson, ago, setPill } from './lib.js';

const DBS = [['#db-meta', 'meta'], ['#db-indexer', 'indexer'], ['#db-anilink', 'anilink']];
const REASONS = { timeout: 'Timed out', unreachable: 'Unreachable', login_failed: 'Login failed', no_permission: 'No permission', schema_mismatch: 'Schema mismatch', error: 'Error' };
const PROBES = [['/health/live', 'Server only, no database'], ['/genres', 'A fixed list'], ['/trending?per_page=20', 'A collection'], ['/schedule/today', 'Today\'s schedule']];

const setDb = (sel, cls, text) => { $(sel + ' .dot').className = 'dot ' + cls; $(sel + ' small').textContent = text; };

async function probe(path) {
  const started = performance.now();
  try {
    const r = await fetch(path, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
    await r.arrayBuffer();
    return { ok: r.ok, ms: Math.round(performance.now() - started), cache: r.headers.get('X-Cache') };
  } catch { return { ok: false, ms: null, cache: null }; }
}

async function probes() {
  const list = $('#probes');
  list.replaceChildren(...PROBES.map(([path, note]) => el('li', {}, el('code', { textContent: path }), el('span', { textContent: note }), el('span', { textContent: 'waiting' }))));
  for (const [i, [path]] of PROBES.entries()) {
    const r = await probe(path);
    list.children[i].lastChild.textContent = r.ms == null ? 'failed' : r.ms + ' ms' + (r.cache ? ' \u00b7 ' + r.cache : '') + (r.ok ? '' : ' \u00b7 error');
  }
}

async function check(attempt = 1) {
  setPill('Checking status', '');
  for (const [sel] of DBS) setDb(sel, '', 'Checking');
  try { await getJson('/health/live', 15000, { cache: 'no-store' }); }
  catch {
    if (attempt < 3) { setPill('Waking the API', 'warn'); setTimeout(() => check(attempt + 1), 4000); return; }
    setPill('API unreachable', 'bad');
    for (const [sel] of DBS) setDb(sel, '', 'Unknown');
    return;
  }
  try {
    const h = await getJson('/health', 25000, { cache: 'no-store' });
    if (h.status === 'ok') setPill('All systems working', 'ok');
    else if (h.status === 'degraded') setPill('A data source has a problem', 'warn');
    else setPill('Service down', 'bad');
    for (const [sel, key] of DBS) {
      const ok = h[key] === 'ok', c = h.checks?.[key];
      setDb(sel, ok ? 'ok' : 'bad', ok ? 'Working, ' + c.ms + ' ms' : REASONS[c?.reason] || 'Unreachable');
    }
    if (h.counts) {
      const when = h.lastSync?.finishedAt ? ago(h.lastSync.finishedAt) : '';
      $('#sync').textContent = h.counts.anime.toLocaleString('en') + ' titles, ' + h.counts.linked.toLocaleString('en') + ' with AniLink data' + (when ? '. Last sync ' + when + '.' : '. Not synced yet.');
    }
  } catch {
    setPill('Database check failed', 'warn');
    for (const [sel] of DBS) setDb(sel, '', 'Unknown');
  }
}

$('#recheck').addEventListener('click', () => { check(); probes(); });
check();
probes();
