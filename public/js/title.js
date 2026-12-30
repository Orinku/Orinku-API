// The title popup, shared by Home and Explore.
import { el, getJson, human, nameOf, plain } from './lib.js';

const dlg = el('dialog', { id: 'detail' });
dlg.setAttribute('aria-labelledby', 'dlg-title');
dlg.innerHTML = `<button type="button" class="dlg-close" aria-label="Close">&times;</button>
<div class="dlg-scroll">
  <div class="dlg-hero"><img class="dlg-logo" alt="" hidden></div>
  <div class="dlg-head">
    <div class="dlg-cover"><img alt="" hidden></div>
    <div><h2 id="dlg-title"></h2><p class="soft dlg-sub"></p><ul class="chips"></ul></div>
  </div>
  <div class="dlg-main">
    <dl class="dlg-facts"></dl>
    <p class="dlg-next" hidden></p>
    <p class="dlg-desc clamp"></p>
    <button type="button" class="dlg-toggle" hidden></button>
  </div>
  <div class="dlg-actions"></div>
</div>`;
document.body.append(dlg);

const q = (s) => dlg.querySelector(s);
const desc = q('.dlg-desc'), toggle = q('.dlg-toggle');
let seq = 0;

q('.dlg-close').addEventListener('click', () => dlg.close());
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
dlg.addEventListener('close', () => { if (location.hash.startsWith('#title=')) history.replaceState(null, '', location.pathname); });
toggle.addEventListener('click', () => { toggle.textContent = desc.classList.toggle('clamp') ? 'Read more' : 'Show less'; });

const image = (img, src) => {
  img.hidden = true;
  img.onload = () => { img.hidden = false; };
  if (src) img.src = src; else img.removeAttribute('src');
};

export async function openTitle(key) {
  const mine = ++seq;
  history.replaceState(null, '', '#title=' + encodeURIComponent(key));
  q('#dlg-title').textContent = 'Loading';
  for (const s of ['.dlg-sub', '.chips', '.dlg-facts', '.dlg-next', '.dlg-desc', '.dlg-actions']) q(s).replaceChildren();
  q('.dlg-next').hidden = toggle.hidden = true;
  q('.dlg-hero').style.backgroundImage = '';
  image(q('.dlg-logo'), null);
  image(q('.dlg-cover img'), null);
  desc.classList.add('clamp');
  if (!dlg.open) dlg.showModal();
  q('.dlg-scroll').scrollTop = 0;
  try {
    const t = await getJson('/info/' + encodeURIComponent(key) + '/tooltip');
    if (mine !== seq) return;
    const name = nameOf(t);
    q('#dlg-title').textContent = name;
    q('.dlg-sub').textContent = t.title?.romaji && t.title.romaji !== name ? t.title.romaji : '';
    const banner = t.bannerImage || t.background;
    if (banner) q('.dlg-hero').style.backgroundImage = 'url("' + banner.replace(/"/g, '%22') + '")';
    image(q('.dlg-logo'), t.logos?.english || t.logos?.japanese);
    image(q('.dlg-cover img'), t.coverImage?.large);
    q('.chips').replaceChildren(...(t.genres || []).slice(0, 5).map((g) => el('li', { textContent: g })));
    const facts = [['Score', t.averageScore != null ? '\u2605 ' + (t.averageScore / 10).toFixed(1) : null], ['Format', human(t.format)], ['Episodes', t.episodes], ['Year', t.seasonYear], ['Status', human(t.status)]];
    q('.dlg-facts').replaceChildren(...facts.filter(([, v]) => v).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: String(v) }))));
    const next = t.nextAiringEpisode;
    if (next) {
      q('.dlg-next').textContent = 'Episode ' + next.episode + ' airs ' + new Date(next.airingAt * 1000).toLocaleString('en', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      q('.dlg-next').hidden = false;
    }
    desc.textContent = plain(t.description) || 'No description yet.';
    toggle.textContent = 'Read more';
    toggle.hidden = desc.scrollHeight <= desc.clientHeight + 1;
    const ref = encodeURIComponent(t.slug || key);
    if (t.slug && t.slug !== key) history.replaceState(null, '', '#title=' + ref);
    const trailer = t.trailers?.[0]?.url;
    q('.dlg-actions').append(
      ...(trailer ? [el('a', { className: 'btn go', href: trailer, target: '_blank', rel: 'noopener', textContent: '\u25b6 Watch trailer' })] : []),
      el('a', { className: 'btn', href: '/playground#/info/' + ref, textContent: 'Full JSON' }),
      el('a', { className: 'btn', href: '/playground#/anime/' + ref + '/episodes', textContent: 'Episodes' }));
  } catch (error) {
    if (mine !== seq) return;
    q('#dlg-title').textContent = error.status === 404 ? 'Not found' : 'No answer';
    desc.textContent = error.status === 404 ? 'Orinku has no title with that id.' : 'The request failed. Check the status page and try again.';
  }
}

export const fromHash = () => { const m = /^#title=([a-z0-9-]+)$/i.exec(location.hash); if (m) openTitle(m[1]); };
addEventListener('hashchange', fromHash);
