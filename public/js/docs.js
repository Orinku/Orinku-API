import { $, $$, el, origin, hl, checkLive, copy } from './lib.js';
import { GROUPS, NAMES, SAMPLES, inOrder, slugify, buildPath, defaults, snippets } from './data.js';

checkLive();

$('#quick').innerHTML = hl('curl "' + origin + '/trending?per_page=5"\n\n// JavaScript\nconst res = await fetch("' + origin + '/anime/21/episodes");\nconst { orinkuId, episodes, mappings } = await res.json();').replace(/^curl/, '<span class="k">curl</span>');
for (const code of $$('[data-sample]')) code.innerHTML = hl(SAMPLES[code.dataset.sample]);

const marks = (sources) => {
  const label = 'Data from ' + inOrder(sources).map((s) => NAMES[s]).join(', ');
  const box = el('span', { className: 'marks', title: label, role: 'img', ariaLabel: label });
  box.append(...Object.keys(NAMES).map((s) => el('span', { className: 'src ' + (sources.includes(s) ? s : 'off') })));
  return box;
};

function endpoint(ep) {
  const node = el('details', { className: 'ep', id: slugify(ep.path) });
  node.dataset.find = (ep.path + ' ' + ep.what + ' ' + ep.params.map((p) => p.name).join(' ')).toLowerCase();
  node.append(el('summary', {}, el('span', { className: 'verb', textContent: 'GET' }), el('span', { className: 'path', textContent: ep.path }), el('span', { className: 'what', textContent: ep.what }), marks(ep.sources)));
  node.addEventListener('toggle', () => {
    if (!node.open || node.querySelector('.body')) return;
    const body = el('div', { className: 'body' });
    body.append(el('div', { className: 'from' }, ...inOrder(ep.sources).map((s) => el('span', {}, el('span', { className: 'src ' + s }), NAMES[s]))));
    if (ep.more) body.append(el('p', { innerHTML: ep.more }));
    if (ep.params.length) {
      const rows = ep.params.map((p) => el('tr', {}, el('td', {}, el('code', { textContent: p.name })), el('td', { textContent: (p.path ? 'In the path. ' : '') + p.note })));
      body.append(el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { textContent: 'Parameter' }), el('th', { textContent: 'Description' }))), el('tbody', {}, ...rows))));
    }
    const path = buildPath(ep, defaults(ep));
    const curl = el('button', { type: 'button', textContent: 'Copy curl' });
    curl.addEventListener('click', () => copy(curl, snippets(path).curl));
    body.append(el('div', { className: 'try-line' }, el('code', { textContent: path }), curl, el('a', { className: 'btn go', href: '/playground#' + path, textContent: 'Try it' })));
    node.append(body);
  });
  return node;
}

const link = (href, textContent) => el('li', {}, el('a', { href, textContent }));
const nav = $('#nav');
const heading = (title, items) => el('div', {}, el('strong', { textContent: title }), el('ul', {}, ...items));
nav.append(heading('Guide', [link('#start', 'Getting started'), link('#ids', 'Ids'), link('#paging', 'Paging'), link('#adult', 'Adult titles'), link('#compact', 'Compact responses'), link('#posters', 'Posters')]));
for (const [key, title, list] of GROUPS) {
  $('#groups').append(el('div', { className: 'group' }, el('h3', { id: key, textContent: title }), ...list.map(endpoint)));
  nav.append(heading(title, list.map((ep) => { const li = link('#' + slugify(ep.path), ep.path); li.dataset.ep = slugify(ep.path); return li; })));
}
nav.append(heading('Reference', [link('#responses', 'Response objects'), link('#errors', 'Errors'), link('#data', 'How the data gets here')]));

$('#find').addEventListener('input', (event) => {
  const needle = event.target.value.trim().toLowerCase();
  let found = 0;
  for (const node of $$('details.ep')) {
    node.hidden = !node.dataset.find.includes(needle);
    if (!node.hidden) found += 1;
    const item = nav.querySelector('[data-ep="' + node.id + '"]');
    if (item) item.hidden = node.hidden;
  }
  for (const group of $$('.group')) group.hidden = !group.querySelector('details.ep:not([hidden])');
  for (const block of nav.children) block.hidden = !block.querySelector('li:not([hidden])');
  $('#none').hidden = found > 0;
});

const openTarget = () => {
  const node = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (node && node.matches('details.ep')) { node.open = true; node.scrollIntoView(); }
};
addEventListener('hashchange', openTarget);
nav.addEventListener('click', (event) => {
  if (!event.target.closest('a')) return;
  if (matchMedia('(max-width:62rem)').matches) $('#contents').open = false;
  setTimeout(openTarget);
});
if (matchMedia('(max-width:62rem)').matches) $('#contents').open = false;
openTarget();
