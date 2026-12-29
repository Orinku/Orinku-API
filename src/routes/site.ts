import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';

const root = fileURLToPath(new URL('../../public/', import.meta.url));
const read = (name: string) => readFileSync(join(root, name));
const text = (name: string) => read(name).toString('utf8');

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

const files = (dir = ''): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return e.name === 'pages' ? [] : files(rel);
    return extname(e.name) in TYPES ? [rel] : [];
  });

const assets = files();
const hash = createHash('sha1');
for (const f of [...assets].sort()) hash.update(read(f));
const build = hash.digest('hex').slice(0, 8);

const versioned = (html: string) => html.replace(/(^|[\s"'(,])(\/(?:css|js|img)\/[\w./-]+)/g, `$1$2?v=${build}`);
const versionedJs = (code: string) => code.replace(/(from\s+|import\()\s*(['"])(\.\/[\w.-]+\.js)\2/g, `$1$2$3?v=${build}$2`);

const art = {
  hero: [600, 1200],
  logo: [128, 720],
  title: [320, 640]
} as const;

const variant = (name: keyof typeof art, tone: 'w' | 'b') => {
  const [small, full] = art[name];
  return `/img/${name}.${tone}.s.webp ${small}w, /img/${name}.${tone}.webp ${full}w`;
};

const picture = (name: string, w: string, h: string, alt = '') => {
  const key = name as keyof typeof art;
  return `<picture><source media="(prefers-color-scheme: light)" srcset="${variant(key, 'b')}" sizes="${w}px"><img src="/img/${name}.w.webp" srcset="${variant(key, 'w')}" sizes="${w}px" width="${w}" height="${h}" alt="${alt}"></picture>`;
};

type Page = { path: string; file: string; label: string; title: string; description: string };

const pages: Page[] = [
  { path: '/', file: 'home', label: 'Home', title: 'Orinku API: anime lists, details and episodes as JSON', description: 'A free anime API with permanent ids, AniList details, AniLink episodes and artwork, an airing schedule and intro and outro times.' },
  { path: '/docs', file: 'docs', label: 'Docs', title: 'Documentation | Orinku API', description: 'Every endpoint, parameter and response object of the Orinku API.' },
  { path: '/playground', file: 'playground', label: 'Playground', title: 'Playground | Orinku API', description: 'Build a request, send it to the Orinku API and copy it as curl, JavaScript or Python.' },
  { path: '/explore', file: 'explore', label: 'Explore', title: 'Explore | Orinku API', description: 'Browse trending titles, the weekly airing schedule and an A to Z list, live from the Orinku API.' },
  { path: '/status', file: 'status', label: 'Status', title: 'Status | Orinku API', description: 'Database checks, last sync and response times for the Orinku API.' }
];

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const nav = (current: string) => pages.map((p) => `<a href="${p.path}"${p.path === current ? ' aria-current="page"' : ''}>${p.label}</a>`).join('');

const layout = text('pages/layout.html');

function render(page: Page): string {
  const body = text(`pages/${page.file}.html`);
  const html = layout
    .replace('{{body}}', () => body)
    .replace(/\{\{nav\}\}/g, () => nav(page.path))
    .replace(/\{\{nav-footer\}\}/g, () => nav(''))
    .replace(/\{\{script\}\}/g, page.file)
    .replace(/\{\{title\}\}/g, () => attr(page.title))
    .replace(/\{\{description\}\}/g, () => attr(page.description))
    .replace(/\{\{art (\w+) (\d+) (\d+)(?: ([^}]*))?\}\}/g, (_, name, w, h, alt) => picture(name, w, h, alt ? attr(alt) : ''));
  return versioned(html);
}

export const site = new Hono();

// Favicons stay at the root so browsers also show them on the JSON endpoints.
for (const rel of assets) {
  const type = TYPES[extname(rel)];
  const body = rel.endsWith('.js') ? new TextEncoder().encode(versionedJs(text(rel))) : new Uint8Array(read(rel));
  site.get(`/${rel}`, (c) => {
    const stamped = c.req.query('v') === build;
    return c.body(body, 200, { 'Content-Type': type, 'Cache-Control': stamped ? 'public, max-age=31536000, immutable' : 'public, max-age=86400' });
  });
}

const rendered = new Map(pages.map((p) => [p.path, render(p)]));
for (const p of pages.filter((p) => p.path !== '/')) site.get(p.path, (c) => c.html(rendered.get(p.path)!));

const index = { name: 'orinku-api', endpoints: ['/health', '/health/live', '/search', '/multi-search', '/az-list/:letter', '/trending', '/popular', '/recent', '/upcoming', '/spotlight', '/genres', '/tags', '/schedule', '/schedule/today', '/schedule/thisweek', '/schedule/:id', '/info/:id', '/info/:id/tooltip', '/op-ed/:id/:episode', '/count/:id', '/anime/:id/characters', '/anime/:id/relations', '/anime/:id/recommendations', '/anime/:id/episodes', '/episodes/:id'] };

site.get('/', (c) => {
  c.header('Vary', 'Accept');
  return c.req.header('Accept')?.includes('text/html') ? c.html(rendered.get('/')!) : c.json(index);
});
