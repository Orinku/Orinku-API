import { readFileSync } from 'node:fs';
import { Hono, type Context } from 'hono';
import { Config } from '../config.js';
import { metaSql as sql } from '../db/clients.js';
import { adultAllowed, bad, int, orderBy, page, tidyLinks, withIds, withMedia, type Row, type Where } from '../queries.js';
import { freshAiring, ordered, slim, windowEnd } from '../shape.js';

export const lists = new Hono();
const strict = Config.strictShape;

type Query = { search?: string; sort?: string; status?: string; where?: Where; perPage: number; tags?: boolean; description?: boolean; color?: boolean };

async function slimPage(c: Context, q: Query) {
  const where: Where = [...(q.where ?? [])];
  const like = (w: string) => `%${w.replace(/[\\%_]/g, '\\$&')}%`;
  if (q.search?.trim()) {
    // every word must appear somewhere in titles/synonyms, in any order
    for (const word of q.search.match(/[\p{L}\p{N}_]+/gu) ?? [q.search.trim()]) where.push(sql`search_text ILIKE ${like(word)}`);
  }
  if (q.status) where.push(sql`status = ${q.status.toUpperCase()}`);
  const data = await page(where, orderBy(q.sort ?? 'POPULARITY_DESC'), int(c, 'page', 1, 100000), int(c, 'per_page', q.perPage, 50), adultAllowed(c));
  return { ...data, results: data.results.map((x) => slim(x, { tags: q.tags, description: q.description, color: q.color, strict })) };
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

/** As in the indexer, /search accepts an empty query and /suggestions does not. */
function required(c: Context, allowEmpty = false): string {
  const value = c.req.query('query');
  if (value === undefined || (!allowEmpty && value === '')) throw bad('query is required', 422);
  return value;
}

lists.get('/search', async (c) => c.json(await slimPage(c, { search: required(c, true), perPage: 20, color: true })));

const filtered = (perPage: number) => async (c: Context) => {
  if (c.req.query('q') === '') throw bad('q must not be empty', 422);
  return c.json(await slimPage(c, { search: c.req.query('q'), where: filters(c), status: c.req.query('status'), sort: c.req.query('sort'), perPage, color: true }));
};
lists.get('/filter', filtered(20));
lists.get('/multi-search', filtered(30));

lists.get('/suggestions', async (c) => {
  const data = await slimPage(c, { search: required(c), perPage: 8 });
  return c.json({
    suggestions: data.results.slice(0, 8).map((x) => ({
      id: x.id, title: x.title?.english ?? x.title?.romaji ?? null, title_romaji: x.title?.romaji ?? null,
      poster: x.coverImage?.large ?? null, ...(strict ? {} : { coverImage: x.coverImage ?? {} }),
      format: x.format ?? null, status: x.status ?? null, year: x.startDate?.year ?? null, episodes: x.episodes ?? null
    }))
  });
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

lists.get('/list', async (c) => {
  const p = int(c, 'page', 1, 100000);
  const n = int(c, 'per_page', 100, 500);
  const adult = adultAllowed(c);
  const data = await page([], 'anilist_id ASC', p, n, adult);
  if (c.req.query('ids_only') === 'true') return c.json({ ...data, results: data.results.map((x) => x.id) });
  await tidyLinks(data.results, adult);
  return c.json({
    ...data,
    results: data.results.map((x) => {
      delete x.mainStudios;
      delete x._extrasAt;
      return ordered(freshAiring(x));
    })
  });
});

async function schedule(c: Context, period?: 'today' | 'thisweek') {
  const where: Where = [sql`next_airing_at > now()`];
  if (period) {
    let end: Date;
    try {
      end = windowEnd(period, c.req.query('timezone') ?? 'UTC');
    } catch {
      throw bad('Unknown timezone. Use an IANA name such as Asia/Dhaka.');
    }
    where.push(sql`next_airing_at < ${end.toISOString()}::timestamptz`);
  }
  const data = await page(where, 'next_airing_at ASC, anilist_id', int(c, 'page', 1, 100000), int(c, 'per_page', 20, 50), adultAllowed(c));
  const now = Math.floor(Date.now() / 1000);
  return c.json({
    ...data,
    results: await withMedia(data.results.map((x) => {
      const airingAt = x.nextAiringEpisode?.airingAt ?? null;
      return {
        ...slim(x, { tags: false, description: true, color: true, strict }),
        ...(strict ? {} : { color: x.coverImage?.color ?? null, banner: x.bannerImage ?? null, synopsis: x.description ?? null }),
        next_episode: x.nextAiringEpisode?.episode ?? null, airingAt, timeUntilAiring: Math.max(0, (airingAt ?? now) - now)
      };
    }))
  });
}
lists.get('/schedule', (c) => schedule(c));
lists.get('/schedule/today', (c) => schedule(c, 'today'));
lists.get('/schedule/thisweek', (c) => schedule(c, 'thisweek'));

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
