export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
export const origin = location.origin.startsWith('http') ? location.origin : 'https://your-server';
export const esc = (t) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export const hl = (t) => esc(t).replace(/("(?:\\.|[^"\\])*")(\s*:)?|(\/\/[^\n]*)|\b(true|false|null)\b|-?\b\d+(?:\.\d+)?\b/g,
  (m, str, colon, note, word) => str ? (colon ? '<span class="k">' + str + '</span>' + colon : '<span class="s">' + str + '</span>')
    : note ? '<span class="c">' + note + '</span>' : '<span class="' + (word ? 'b' : 'n') + '">' + m + '</span>');

export async function getJson(url, ms = 30000, init = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { Accept: 'application/json' }, ...init });
  const body = await r.json();
  if (!r.ok && !body.status) throw Object.assign(new Error(body.detail || r.statusText), { status: r.status });
  return body;
}

export async function copy(button, text) {
  const label = button.dataset.label || (button.dataset.label = button.textContent);
  try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; }
  catch { button.textContent = 'Copy failed'; }
  setTimeout(() => { button.textContent = label; }, 1600);
}

export const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ } }
};

export const human = (v) => v ? String(v).toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()).replace(/^(Tv|Ova|Ona)\b/, (w) => w.toUpperCase()) : null;
export const nameOf = (a) => a?.title?.english || a?.title?.romaji || a?.title?.native || 'Untitled';
export const plain = (html) => new DOMParser().parseFromString(String(html || '').replace(/<br\s*\/?>/gi, '\n'), 'text/html').body.textContent.trim();

export function ago(stamp) {
  const d = new Date(String(stamp).replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1').replace(/([+-]\d\d)$/, '$1:00'));
  if (isNaN(d)) return '';
  const m = Math.max(0, Math.round((Date.now() - d) / 60000)), f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  return m < 60 ? f.format(-m, 'minute') : m < 2880 ? f.format(-Math.round(m / 60), 'hour') : f.format(-Math.round(m / 1440), 'day');
}

export function poster(a, onOpen) {
  const color = a.coverImage?.color || '';
  const img = el('img', { src: a.coverImage?.large || a.coverImage?.extraLarge || '', alt: '', loading: 'lazy', decoding: 'async', width: 230, height: 345 });
  img.addEventListener('error', () => img.remove());
  const art = el('span', { className: 'art' }, img);
  if (color) art.style.background = color;
  const meta = [human(a.format), a.seasonYear, a.averageScore != null ? '\u2605 ' + (a.averageScore / 10).toFixed(1) : null].filter(Boolean).join(' \u00b7 ');
  const card = el('button', { type: 'button', className: 'card' }, art, el('strong', { textContent: nameOf(a) }), el('small', { textContent: meta }));
  card.addEventListener('click', () => onOpen(a.slug || a.id));
  return card;
}

export function setPill(text, cls) {
  const pill = $('#pill');
  pill.children[0].className = 'dot ' + cls;
  pill.children[1].textContent = text;
}

export async function checkLive(attempt = 1) {
  setPill('Checking API', '');
  try {
    await getJson('/health/live', 15000, { cache: 'no-store' });
    setPill('API online', 'ok');
    return true;
  } catch {
    if (attempt < 3) { setPill('Waking the API', 'warn'); await new Promise((r) => setTimeout(r, 4000)); return checkLive(attempt + 1); }
    setPill('API unreachable', 'bad');
    return false;
  }
}
