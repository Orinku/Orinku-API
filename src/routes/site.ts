import { readFileSync } from 'node:fs';
import { Hono } from 'hono';

// public/ sits next to src/ and dist/, so this path works in dev and after a build.
const read = (name: string) => new Uint8Array(readFileSync(new URL(`../../public/${name}`, import.meta.url)));

const assets: Record<string, string> = {
  'favicon.ico': 'image/x-icon',
  'favicon-32.png': 'image/png',
  'apple-touch-icon.png': 'image/png',
  'icon-192.png': 'image/png',
  'icon-512.png': 'image/png',
  'logo.w.png': 'image/png',
  'logo.b.png': 'image/png',
  'hero.w.png': 'image/png',
  'hero.b.png': 'image/png',
  'site.webmanifest': 'application/manifest+json'
};

export const site = new Hono();

// Favicons live at the root, so browsers also show them on the JSON endpoints.
for (const [name, type] of Object.entries(assets)) {
  const body = read(name);
  site.get(`/${name}`, (c) => c.body(body, 200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' }));
}

const page = new TextDecoder().decode(read('index.html'));
const index = { name: 'orinku-api', endpoints: ['/health', '/health/live', '/search', '/multi-search', '/az-list/:letter', '/trending', '/popular', '/recent', '/upcoming', '/spotlight', '/genres', '/tags', '/schedule', '/schedule/today', '/schedule/thisweek', '/schedule/:id', '/info/:id', '/info/:id/tooltip', '/op-ed/:id/:episode', '/count/:id', '/anime/:id/characters', '/anime/:id/relations', '/anime/:id/recommendations', '/anime/:id/episodes', '/episodes/:id'] };

/** Browsers get the landing page; other clients keep getting the JSON index. */
site.get('/', (c) => {
  c.header('Vary', 'Accept');
  return c.req.header('Accept')?.includes('text/html') ? c.html(page) : c.json(index);
});
