import { $, $$, el, getJson, human, nameOf, plain, poster, checkLive } from './lib.js';

checkLive();

const PER = 24;

function tabs() {
  const pick = (name) => {
    for (const b of $$('#main-tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
    for (const id of ['browse', 'schedule', 'az']) $('#tab-' + id).hidden = id !== name;
    if (name === 'schedule' && !schedule.loaded) loadSchedule();
    if (name === 'az' && !az.loaded) loadLetter(az.letter);
  };
  for (const b of $$('#main-tabs button')) b.addEventListener('click', () => pick(b.dataset.tab));
}

function pager({ grid, empty, more, url }) {
  const state = { page: 1, seq: 0, loaded: false, url };
  state.load = async (reset = true) => {
    const mine = ++state.seq;
    if (reset) { state.page = 1; grid.replaceChildren(); empty.hidden = true; more.hidden = true; }
    more.disabled = true;
    grid.ariaBusy = 'true';
    try {
      const body = await getJson(state.url(state.page));
      if (mine !== state.seq) return;
      state.loaded = true;
      grid.append(...body.results.map((a) => poster(a, openTitle)));
      more.hidden = !body.hasNextPage;
      if (!grid.children.length) { empty.textContent = 'Nothing found.'; empty.hidden = false; }
    } catch {
      if (mine !== state.seq) return;
      empty.textContent = 'The API did not answer. Check the status page and try again.';
      empty.hidden = false;
    } finally {
      if (mine === state.seq) { more.disabled = false; grid.ariaBusy = 'false'; }
    }
  };
  more.addEventListener('click', () => { state.page += 1; state.load(false); });
  return state;
}

const browse = pager({ grid: $('#browse-grid'), empty: $('#browse-empty'), more: $('#browse-more'), url: (p) => (browse.query
  ? '/search?query=' + encodeURIComponent(browse.query) + '&per_page=' + PER + '&page=' + p
  : '/' + browse.list + '?per_page=' + PER + '&page=' + p) });
browse.list = 'trending';
browse.query = '';

for (const b of $$('#lists button')) {
  b.addEventListener('click', () => {
    browse.list = b.dataset.list; browse.query = ''; $('#find-q').value = '';
    for (const o of $$('#lists button')) o.setAttribute('aria-pressed', String(o === b));
    browse.load();
  });
}
$('#find').addEventListener('submit', (event) => {
  event.preventDefault();
  browse.query = $('#find-q').value.trim();
  for (const o of $$('#lists button')) o.setAttribute('aria-pressed', String(!browse.query && o.dataset.list === browse.list));
  browse.load();
});

const az = pager({ grid: $('#az-grid'), empty: $('#az-empty'), more: $('#az-more'), url: (p) => '/az-list/' + az.letter + '?per_page=' + PER + '&page=' + p });
az.letter = 'a';
const letters = [...'abcdefghijklmnopqrstuvwxyz', 'other'];
for (const l of letters) {
  const b = el('button', { type: 'button', textContent: l === 'other' ? '#' : l.toUpperCase(), title: l === 'other' ? 'Digits, symbols and other scripts' : '' });
  b.dataset.letter = l;
  b.setAttribute('aria-pressed', String(l === az.letter));
  b.addEventListener('click', () => loadLetter(l));
  $('#letters').append(b);
}
function loadLetter(l) {
  az.letter = l;
  for (const b of $('#letters').children) b.setAttribute('aria-pressed', String(b.dataset.letter === l));
  az.load();
}

const schedule = { loaded: false, type: 'all', days: [], day: 0, seq: 0 };
const zones = (() => {
  const mine = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return [...new Set([mine, 'UTC', 'Asia/Tokyo', 'Asia/Dhaka', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'America/Los_Angeles'])];
})();
for (const z of zones) $('#tz').append(el('option', { value: z, textContent: z }));
$('#tz').addEventListener('change', loadSchedule);
for (const b of $$('#types button')) {
  b.addEventListener('click', () => {
    schedule.type = b.dataset.type;
    for (const o of $$('#types button')) o.setAttribute('aria-pressed', String(o === b));
    loadSchedule();
  });
}

async function loadSchedule() {
  const mine = ++schedule.seq, tz = $('#tz').value;
  $('#airing').replaceChildren(); $('#days').replaceChildren(); $('#sched-empty').hidden = true;
  try {
    const body = await getJson('/schedule/thisweek?timezone=' + encodeURIComponent(tz) + '&type=' + schedule.type);
    if (mine !== schedule.seq) return;
    schedule.loaded = true;
    schedule.days = body.days;
    const today = body.days.findIndex((d) => d.isToday);
    schedule.day = today >= 0 ? today : 0;
    drawDays();
  } catch {
    if (mine !== schedule.seq) return;
    $('#sched-empty').textContent = 'The schedule did not load. Check the status page and try again.';
    $('#sched-empty').hidden = false;
  }
}

function drawDays() {
  const tz = $('#tz').value;
  $('#days').replaceChildren(...schedule.days.map((d, i) => {
    const date = new Date(d.date + 'T12:00:00Z');
    const b = el('button', { type: 'button', role: 'tab' },
      el('span', { textContent: d.isToday ? 'Today' : date.toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' }) }),
      el('small', { textContent: date.toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }) }));
    b.setAttribute('aria-selected', String(i === schedule.day));
    b.addEventListener('click', () => { schedule.day = i; drawDays(); });
    return b;
  }));
  const entries = [...(schedule.days[schedule.day]?.entries || [])].sort((a, b) => (a.airingAt ?? Infinity) - (b.airingAt ?? Infinity));
  const fmt = new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz });
  $('#airing').replaceChildren(...entries.map((e) => {
    const a = e.anime;
    const ep = e.episodeEnd && e.episodeEnd !== e.episode ? e.episode + '\u2013' + e.episodeEnd : e.episode;
    const total = a.totalEpisodes ? ' of ' + a.totalEpisodes : '';
    const name = el('button', { type: 'button', className: 'link', textContent: nameOf(a) });
    name.addEventListener('click', () => openTitle(a.slug || a.id));
    const cover = el('img', { src: a.coverImage?.large || '', alt: '', loading: 'lazy', width: 48, height: 72 });
    cover.addEventListener('error', () => cover.remove());
    const when = e.airingAt && e.timeKnown !== false ? fmt.format(new Date(e.airingAt * 1000)) : e.dateKnown === false ? 'TBA' : 'All day';
    const li = el('li', { className: e.aired ? 'past' : '' },
      el('time', { textContent: when }),
      el('span', { className: 'mini' }, cover),
      el('div', {}, name, el('small', { textContent: 'Episode ' + ep + total + (e.isFinal ? ', final' : '') + (a.format ? ' \u00b7 ' + human(a.format) : '') })),
      el('span', {}, el('span', { className: 'badge ' + e.type, textContent: e.type.toUpperCase() }), ...(e.delayed ? [el('span', { className: 'badge warn', textContent: 'DELAYED' })] : [])));
    return li;
  }));
  $('#sched-empty').textContent = 'Nothing is scheduled for this day.';
  $('#sched-empty').hidden = entries.length > 0;
}

const dlg = $('#detail');
let dseq = 0;
$('#dlg-close').addEventListener('click', () => dlg.close());
dlg.addEventListener('click', (event) => { if (event.target === dlg) dlg.close(); });
dlg.addEventListener('close', () => { if (location.hash.startsWith('#title=')) history.replaceState(null, '', location.pathname); });

async function openTitle(key) {
  const mine = ++dseq;
  history.replaceState(null, '', '#title=' + encodeURIComponent(key));
  $('#dlg-title').textContent = 'Loading'; $('#dlg-sub').textContent = ''; $('#dlg-desc').textContent = ''; $('#dlg-next').textContent = '';
  $('#dlg-chips').replaceChildren(); $('#dlg-actions').replaceChildren();
  $('#dlg-banner').style.backgroundImage = ''; $('#dlg-banner').hidden = true;
  $('#dlg-poster').hidden = true;
  if (!dlg.open) dlg.showModal();
  try {
    const t = await getJson('/info/' + encodeURIComponent(key) + '/tooltip');
    if (mine !== dseq) return;
    const name = nameOf(t);
    $('#dlg-title').textContent = name;
    $('#dlg-sub').textContent = t.title?.romaji && t.title.romaji !== name ? t.title.romaji : '';
    const banner = t.bannerImage || t.background;
    if (banner) { $('#dlg-banner').style.backgroundImage = 'url("' + banner.replace(/"/g, '%22') + '")'; $('#dlg-banner').hidden = false; }
    const pic = $('#dlg-poster');
    if (t.coverImage?.large) { pic.onload = () => { pic.hidden = false; }; pic.src = t.coverImage.large; }
    const chips = [human(t.format), t.seasonYear, human(t.status), t.episodes ? t.episodes + ' episodes' : null, t.averageScore != null ? '\u2605 ' + (t.averageScore / 10).toFixed(1) : null, ...(t.genres || []).slice(0, 4)].filter(Boolean);
    $('#dlg-chips').replaceChildren(...chips.map((c) => el('li', { textContent: String(c) })));
    const text = plain(t.description);
    $('#dlg-desc').textContent = text.length > 420 ? text.slice(0, 420).replace(/\s+\S*$/, '') + '\u2026' : text;
    const next = t.nextAiringEpisode;
    if (next) $('#dlg-next').textContent = 'Episode ' + next.episode + ' airs ' + new Date(next.airingAt * 1000).toLocaleString('en', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + '.';
    const ref = encodeURIComponent(t.slug || key);
    if (t.slug && t.slug !== key) history.replaceState(null, '', '#title=' + ref);
    const trailer = t.trailers?.[0]?.url;
    $('#dlg-actions').append(
      ...(trailer ? [el('a', { className: 'btn go', href: trailer, target: '_blank', rel: 'noopener', textContent: 'Watch trailer' })] : []),
      el('a', { className: 'btn', href: '/playground#/info/' + ref, textContent: 'Full JSON' }),
      el('a', { className: 'btn', href: '/playground#/anime/' + ref + '/episodes', textContent: 'Episodes' }));
  } catch (error) {
    if (mine !== dseq) return;
    $('#dlg-title').textContent = error.status === 404 ? 'Not found' : 'No answer';
    $('#dlg-desc').textContent = error.status === 404 ? 'Orinku has no title with that id.' : 'The request failed. Check the status page and try again.';
  }
}

tabs();
browse.load();
const fromHash = () => { const m = /^#title=([a-z0-9-]+)$/i.exec(location.hash); if (m) openTitle(m[1]); };
addEventListener('hashchange', fromHash);
fromHash();
