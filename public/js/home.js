import { $, el, origin, hl, getJson, copy, human, nameOf, poster, ago, checkLive } from './lib.js';
import { snippets } from './data.js';

checkLive();

$('#base').textContent = origin;
$('#copy-base').addEventListener('click', (e) => copy(e.target, origin));

const quick = snippets('/trending?per_page=5');
const tabs = $('#quick-tabs');
function showQuick(key) {
  $('#quick').innerHTML = hl(quick[key]);
  for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.key === key));
}
for (const [key, label] of [['curl', 'curl'], ['javascript', 'JavaScript'], ['python', 'Python']]) {
  const b = el('button', { type: 'button', role: 'tab', textContent: label });
  b.dataset.key = key;
  b.addEventListener('click', () => showQuick(key));
  tabs.append(b);
}
showQuick('curl');

const pic = $('#poster'), matches = $('#matches');
let seq = 0;
pic.addEventListener('load', () => { pic.hidden = false; });
const calls = (...paths) => $('#r-calls').replaceChildren(...paths.flatMap((p, i) => [i ? ' and ' : '', el('code', { textContent: p })]));
const fill = (dl, pairs) => dl.replaceChildren(...pairs.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v ?? 'none' })]));

function blank(title, note) {
  $('#r-title').textContent = title; $('#r-sub').textContent = note;
  pic.hidden = true; pic.removeAttribute('src');
  for (const id of ['#r-orinku', '#r-indexer', '#r-anilink']) $(id).replaceChildren();
}

async function show(key, mine = ++seq, first = false) {
  blank('Loading', '');
  calls('/info/' + key, '/anime/' + key + '/episodes');
  try {
    const [a, e] = await Promise.all([getJson('/info/' + encodeURIComponent(key)), getJson('/anime/' + encodeURIComponent(key) + '/episodes')]);
    if (mine !== seq) return;
    const name = nameOf(a);
    $('#r-title').textContent = name;
    $('#r-sub').textContent = a.title?.romaji && a.title.romaji !== name ? a.title.romaji : '';
    if (a.coverImage?.large) pic.src = a.coverImage.large;
    fill($('#r-orinku'), [['slug', a.slug], ['orinkuId (internal)', a.orinkuId]]);
    fill($('#r-indexer'), [['AniList id', a.id], ['Format', [human(a.format), a.seasonYear].filter(Boolean).join(', ') || null],
      ['Status', human(a.status)], ['Score', a.averageScore != null ? a.averageScore + ' of 100' : null]]);
    const ids = Object.entries(e.mappings || {}).filter(([k, v]) => k !== 'anilist' && (typeof v === 'number' || typeof v === 'string'));
    fill($('#r-anilink'), [['Episodes', e.totalEpisodes], ['Artwork', a.artworks?.length ?? 0], ['Trailers', a.trailers?.length ?? 0],
      ['Also on', ids.slice(0, 5).map(([k, v]) => k + ' ' + v).join(', ') || null]]);
  } catch (error) {
    if (mine !== seq) return;
    if (error.status === 404 && first) {
      const top = await getJson('/trending?per_page=1').then((t) => t.results[0], () => null);
      if (mine !== seq) return;
      if (top) { const key = top.slug || String(top.id); $('#q').value = key; return show(key, mine); }
      return blank('No titles yet', 'The first sync has not finished. Check the status page.');
    }
    if (error.status === 404) blank('Not found', 'Orinku has no title with that id or slug. Try a title name.');
    else blank('No answer', 'The request failed. Check the status page, then look it up again.');
  }
}

$('#lookup').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('#q').value.trim();
  if (!text) return;
  const mine = ++seq;
  matches.replaceChildren();
  if (/^\d+$/.test(text) || /^[a-z0-9]+(-[a-z0-9]+)+-[0-9a-f]{5}$/.test(text)) return show(text, mine);
  blank('Searching', '');
  calls('/search?per_page=8&query=' + text);
  try {
    const { results } = await getJson('/search?per_page=8&query=' + encodeURIComponent(text));
    if (mine !== seq) return;
    if (!results.length) return blank('No matches', 'Nothing is called "' + text + '". Try fewer words.');
    if (results.length > 1) {
      matches.append(...results.slice(0, 5).map((s) => {
        const b = el('button', { type: 'button', textContent: nameOf(s) });
        b.addEventListener('click', () => show(s.slug || String(s.id)));
        return b;
      }));
    }
    show(results[0].slug || String(results[0].id), mine);
  } catch {
    if (mine === seq) blank('No answer', 'The search failed. Check the status page, then try again.');
  }
});
show('1', ++seq, true);

const open = (key) => { location.href = '/explore#title=' + encodeURIComponent(key); };
getJson('/trending?per_page=10').then(({ results }) => {
  $('#rail').replaceChildren(...results.map((a) => poster(a, open)));
  $('#rail').ariaBusy = 'false';
}, () => {
  $('#rail').replaceChildren(el('p', { className: 'soft', textContent: 'The API did not answer. Check the status page.' }));
  $('#rail').ariaBusy = 'false';
});

getJson('/health', 25000, { cache: 'no-store' }).then((h) => {
  if (!h.counts) return;
  $('#n-anime').textContent = h.counts.anime.toLocaleString('en');
  $('#n-linked').textContent = h.counts.linked.toLocaleString('en');
  $('#n-sync').textContent = h.lastSync?.finishedAt ? ago(h.lastSync.finishedAt) || 'unknown' : 'not yet';
  $('#stats').hidden = false;
}, () => {});

// Trending slider arrows: scroll most of a screenful, disable at either end.
const rail = document.querySelector('#rail');
const prev = document.querySelector('#rail-prev');
const next = document.querySelector('#rail-next');
const sync = () => {
  prev.disabled = rail.scrollLeft <= 1;
  next.disabled = rail.scrollLeft >= rail.scrollWidth - rail.clientWidth - 1;
};
prev.addEventListener('click', () => rail.scrollBy({ left: -rail.clientWidth * 0.85 }));
next.addEventListener('click', () => rail.scrollBy({ left: rail.clientWidth * 0.85 }));
rail.addEventListener('scroll', sync, { passive: true });
new ResizeObserver(sync).observe(rail);
new MutationObserver(sync).observe(rail, { childList: true });
