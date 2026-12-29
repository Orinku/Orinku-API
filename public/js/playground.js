import { $, el, hl, copy, store, checkLive } from './lib.js';
import { GROUPS, ENDPOINTS, buildPath, defaults, matchPath, snippets } from './data.js';

checkLive();

const select = $('#ep'), fields = $('#fields'), urlOut = $('#url'), state = $('#state'), out = $('#out'), snippet = $('#snippet');
const PRESETS = [
  ['Trending 5', '/trending?per_page=5'], ['Search naruto', '/search?query=naruto&per_page=5'], ['Schedule today', '/schedule/today?timezone=Asia/Tokyo'],
  ['One title', '/info/21'], ['Episodes', '/anime/21/episodes'], ['Skip times', '/op-ed/21/1'], ['Episode count', '/count/21'], ['Genres', '/genres']
];

let current = ENDPOINTS[0], inputs = {}, codeKey = 'curl', fullText = '', seq = 0;

for (const [, title, list] of GROUPS) {
  select.append(el('optgroup', { label: title }, ...list.map((ep) => el('option', { value: ep.path, textContent: ep.path + ' \u00b7 ' + ep.what }))));
}

const values = () => Object.fromEntries(current.params.map((p) => [p.name, p.check ? inputs[p.name].checked : inputs[p.name].value]));
const path = () => buildPath(current, values());

function drawFields(preset = {}) {
  inputs = {};
  fields.replaceChildren();
  $('#ep-what').textContent = current.what;
  for (const p of current.params) {
    const start = preset[p.name] ?? p.value ?? '';
    let input;
    if (p.options) {
      input = el('select', {}, el('option', { value: '', textContent: p.name === 'sort' ? 'Default' : 'Any' }), ...p.options.map((o) => el('option', { value: o, textContent: o })));
      input.value = start;
    } else if (p.check) input = el('input', { type: 'checkbox', checked: preset[p.name] === true });
    else input = el('input', { value: start, placeholder: p.placeholder || '', title: p.note });
    inputs[p.name] = input;
    fields.append(p.check ? el('label', { className: 'check' }, input, p.name) : el('label', { title: p.note }, p.name + (p.required ? ' (required)' : ''), input));
  }
  draw();
}

function draw() {
  urlOut.textContent = path();
  drawCode();
}

function drawCode() {
  snippet.innerHTML = hl(snippets(path())[codeKey]);
  for (const b of $('#code-tabs').children) b.setAttribute('aria-selected', String(b.dataset.key === codeKey));
}

function load(raw) {
  const hit = matchPath(raw);
  if (!hit) return false;
  current = hit.ep;
  select.value = current.path;
  drawFields(hit.values);
  return true;
}

select.addEventListener('change', () => { current = ENDPOINTS.find((e) => e.path === select.value); drawFields(); });
$('#req').addEventListener('input', draw);

const pane = (name) => {
  for (const key of ['body', 'headers', 'code']) $('#pane-' + key).hidden = key !== name;
  for (const b of $('#out-tabs').children) b.setAttribute('aria-selected', String(b.dataset.key === name));
};
for (const [key, label] of [['body', 'Response'], ['headers', 'Headers'], ['code', 'Code']]) {
  const b = el('button', { type: 'button', role: 'tab', textContent: label });
  b.dataset.key = key;
  b.addEventListener('click', () => pane(key));
  $('#out-tabs').append(b);
}
for (const [key, label] of [['curl', 'curl'], ['javascript', 'JavaScript'], ['python', 'Python']]) {
  const b = el('button', { type: 'button', role: 'tab', textContent: label });
  b.dataset.key = key;
  b.addEventListener('click', () => { codeKey = key; drawCode(); });
  $('#code-tabs').append(b);
}
pane('body');

for (const [label, target] of PRESETS) {
  const b = el('button', { type: 'button', textContent: label });
  b.addEventListener('click', () => { load(target); send(); });
  $('#presets').append(b);
}

function remember(entry) {
  const list = [entry, ...store.get('orinku.history', []).filter((h) => h.path !== entry.path)].slice(0, 8);
  store.set('orinku.history', list);
  drawHistory();
}

function drawHistory() {
  const list = store.get('orinku.history', []);
  $('#no-history').hidden = list.length > 0;
  $('#history').replaceChildren(...list.map((h) => {
    const b = el('button', { type: 'button' }, el('span', { className: 'dot ' + (h.ok ? 'ok' : 'bad') }), el('span', { textContent: h.path }), el('span', { textContent: h.status + ' \u00b7 ' + h.ms + ' ms' }));
    b.addEventListener('click', () => { load(h.path); send(); scrollTo({ top: 0, behavior: 'smooth' }); });
    return el('li', {}, b);
  }));
}

async function send() {
  const mine = ++seq, started = performance.now(), target = path();
  history.replaceState(null, '', '#' + target);
  out.textContent = ''; $('#heads').replaceChildren(); $('#copy-res').disabled = true; $('#send').disabled = true;
  state.textContent = 'Waiting for ' + target;
  try {
    const r = await fetch(target, { signal: AbortSignal.timeout(30000), headers: { Accept: 'application/json' } });
    const text = await r.text();
    if (mine !== seq) return;
    fullText = text;
    let shown = text;
    try { shown = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON: show as it is */ }
    out.innerHTML = hl(shown.slice(0, 30000)) + (shown.length > 30000 ? '\n<span class="c">Preview cut at 30,000 characters. Copy response gets all of it.</span>' : '');
    const ms = Math.round(performance.now() - started);
    const cache = r.headers.get('X-Cache');
    const partial = r.headers.get('X-Index-Status') === 'partial' ? ', partial data' : '';
    state.replaceChildren(el('span', { className: 'dot ' + (r.ok ? 'ok' : 'bad') }), r.status + ', ' + ms + ' ms, ' + (text.length / 1024).toFixed(1) + ' KB' + (cache ? ', cache ' + cache : '') + partial);
    $('#heads').append(...[...r.headers].sort().flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
    $('#copy-res').disabled = false;
    remember({ path: target, status: r.status, ms, ok: r.ok });
  } catch (error) {
    if (mine !== seq) return;
    state.textContent = error.name === 'TimeoutError' ? 'No answer after 30 seconds. A sleeping host takes about a minute to wake; then send it again.' : 'The request did not reach the server. Check your connection and send it again.';
  } finally {
    if (mine === seq) $('#send').disabled = false;
  }
}

$('#req').addEventListener('submit', (event) => { event.preventDefault(); send(); });
$('#copy-res').addEventListener('click', (e) => copy(e.target, fullText));
$('#copy-code').addEventListener('click', (e) => copy(e.target, snippets(path())[codeKey]));
$('#share').addEventListener('click', (e) => copy(e.target, location.origin + '/playground#' + path()));

const start = decodeURIComponent(location.hash.slice(1));
if (!(start && load(start))) drawFields();
drawHistory();
if (start && matchPath(start)) send();
