import { readFileSync } from 'node:fs';
import { Hono, type Context } from 'hono';
import { Config } from '../config.js';
import { metaSql as sql } from '../db/clients.js';
import { adultAllowed, bad, int, orderBy, page, withMedia, withPosters, type Where } from '../queries.js';
import { slim } from '../shape.js';

export const lists = new Hono();
const strict = Config.strictShape;

type Query = { search?: string; sort?: string; order?: string; status?: string; where?: Where; perPage: number; tags?: boolean; description?: boolean; color?: boolean };

async function slimPage(c: Context, q: Query) {
  const where: Where = [...(q.where ?? [])];
  const like = (w: string) => `%${w.replace(/[\\%_]/g, '\\$&')}%`;
  if (q.search?.trim()) {
    // every word must appear somewhere in titles/synonyms, in any order
    for (const word of q.search.match(/[\p{L}\p{N}_]+/gu) ?? [q.search.trim()]) where.push(sql`search_text ILIKE ${like(word)}`);
  }
  if (q.status) where.push(sql`status = ${q.status.toUpperCase()}`);
  const data = await page(where, q.order ?? orderBy(q.sort ?? 'POPULARITY_DESC'), int(c, 'page', 1, 100000), int(c, 'per_page', q.perPage, 50), adultAllowed(c));
  return { ...data, results: data.results.map((x) => slim(x, { tags: q.tags, description: q.description, color: q.color, strict })) };
}

/** A page of results with AniLink's poster added. Collections get theirs from withMedia instead. */
async function postered(c: Context, q: Query) {
  const data = await slimPage(c, q);
  return { ...data, results: await withPosters(data.results) };
}

function filters(c: Context): Where {
  const where: Where = [];
  const year = c.req.query('year');
  if (year !== undefined) where.push(sql`season_year = ${int(c, 'year', 0, 3000)}`);
  const season = c.req.query('season');
  if (season) where.push(sql`season = ${season.toUpperCase()}`);
  const format = c.req.query('format');
  if (format) where.push(sql`format = ${format.toUpperCase()}`);
  const genre = c.req.queries('genre');
  if (genre?.length) where.push(sql`genres @> ${sql.array(genre, 1009)}::text[]`);
  const tag = c.req.queries('tag');
  if (tag?.length) where.push(sql`tags @> ${sql.array(tag, 1009)}::text[]`);
  return where;
}

/** As in the indexer, /search requires the query parameter but accepts it empty. */
function required(c: Context): string {
  const value = c.req.query('query');
  if (value === undefined) throw bad('query is required', 422);
  return value;
}

// Results leave out tags; use /multi-search or /info/{id} for those.
lists.get('/search', async (c) => c.json(await postered(c, { search: required(c), perPage: 20, tags: false, color: true })));

// Search and filter in one: every parameter is optional and they all combine.
lists.get('/multi-search', async (c) => {
  if (c.req.query('q') === '') throw bad('q must not be empty', 422);
  return c.json(await postered(c, { search: c.req.query('q'), where: filters(c), status: c.req.query('status'), sort: c.req.query('sort'), perPage: 30, color: true }));
});

// A-Z list: reads the stored az_bucket and title_key columns (see schema.ts) through the anime_az_idx index,
// so Postgres reads one page of that index instead of sorting the whole bucket.
// `other` holds every title that does not start with a letter A-Z: digits, symbols, other scripts.
const OTHER = 'other';
lists.get('/az-list/:letter', async (c) => {
  const letter = (c.req.param('letter') ?? '').toLowerCase();
  if (letter !== OTHER && !/^[a-z]$/.test(letter)) throw bad(`letter must be a single letter A-Z, or ${OTHER}`, 422);
  const data = await postered(c, { where: [sql`az_bucket = ${letter}`], order: 'title_key, anilist_id', perPage: 20, tags: false, color: true });
  return c.json({ letter: letter === OTHER ? OTHER : letter.toUpperCase(), ...data });
});

const collection = (q: Omit<Query, 'perPage'>) => async (c: Context) => {
  const data = await slimPage(c, { ...q, perPage: 20, tags: false, color: true });
  return c.json({ ...data, results: await withMedia(data.results) });
};
lists.get('/trending', collection({ sort: 'TRENDING_DESC' }));
lists.get('/popular', collection({}));
lists.get('/recent', collection({ status: 'RELEASING', sort: 'START_DATE_DESC' }));
lists.get('/upcoming', collection({ status: 'NOT_YET_RELEASED' }));

// Spotlight is a banner carousel, so only titles with a banner. Customise it here later.
lists.get('/spotlight', async (c) => {
  const data = await page([sql`coalesce(payload->>'bannerImage', '') <> ''`], orderBy('TRENDING_DESC'), 1, 10, adultAllowed(c));
  return c.json({ results: await withMedia(data.results.map((x) => slim(x, { tags: false, description: true, color: true, strict }))) });
});

// The fixed genre and tag lists, from the indexer's genres-tags.js.
const source = readFileSync(new URL('../../data/genres-tags.js', import.meta.url), 'utf8');
function constant(name: string): string[] {
  const marker = `const ${name} = `;
  const start = source.indexOf(marker) + marker.length;
  return JSON.parse(source.slice(start, source.indexOf(';', start)));
}
const GENRES = constant('GENRES');
const TAGS = constant('TAGS');
lists.get('/genres', (c) =>
  c.json({ results: GENRES.filter((g) => adultAllowed(c) || g !== 'Hentai').map((g) => ({ name: g, isAdult: g === 'Hentai' })) })
);
lists.get('/tags', (c) => c.json({ results: TAGS.map((name) => ({ name, isAdult: false })) }));
