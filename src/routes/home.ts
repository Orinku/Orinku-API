import { Hono } from 'hono';
import { and, desc, eq, gt, gte, isNotNull, or, type SQL } from 'drizzle-orm';
import { memo } from '../cache.js';
import { SEASONS, currentSeason, toPublic } from '../card.js';
import { Config } from '../config.js';
import { db } from '../db/clients.js';
import { titleCard } from '../db/schema.js';

export const home = new Hono();
const cache = memo<unknown>(50);

function intParam(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

async function buildHome(p: { perPage: number; adultOnly: boolean; season: string; year: number }) {
  const audience = eq(titleCard.isAdult, p.adultOnly);
  const query = (extra: SQL | undefined, order: SQL[], limit: number) =>
    db.select().from(titleCard).where(and(audience, extra)).orderBy(...order).limit(limit);

  const [spotlight, seasonal, trending, popular, mostRated, upcoming] = await Promise.all([
    query(
      and(gt(titleCard.trending, 0), or(isNotNull(titleCard.backdropUrl), isNotNull(titleCard.bannerUrl))),
      [desc(titleCard.trending), desc(titleCard.popularity)],
      8
    ),
    query(
      and(eq(titleCard.status, 'RELEASING'), eq(titleCard.season, p.season), eq(titleCard.seasonYear, p.year)),
      [desc(titleCard.popularity)],
      p.perPage
    ),
    query(gt(titleCard.trending, 0), [desc(titleCard.trending), desc(titleCard.popularity)], p.perPage),
    query(undefined, [desc(titleCard.popularity)], p.perPage),
    query(
      and(isNotNull(titleCard.averageScore), gte(titleCard.popularity, Config.home.mostRatedMinPopularity)),
      [desc(titleCard.averageScore), desc(titleCard.popularity)],
      p.perPage
    ),
    query(eq(titleCard.status, 'NOT_YET_RELEASED'), [desc(titleCard.popularity)], p.perPage)
  ]);

  return {
    generatedAt: new Date().toISOString(),
    params: { perPage: p.perPage, isAdult: p.adultOnly, season: p.season, year: p.year },
    // Same order as the /feed spec: spotlight, seasonal, trending, popular, most-rated, upcoming.
    sections: [
      { name: 'spotlight', items: spotlight.map((c) => toPublic(c, { description: true })) },
      { name: 'seasonal', items: seasonal.map((c) => toPublic(c)) },
      { name: 'trending', items: trending.map((c) => toPublic(c)) },
      { name: 'popular', items: popular.map((c) => toPublic(c)) },
      { name: 'mostRated', items: mostRated.map((c) => toPublic(c)) },
      { name: 'upcoming', items: upcoming.map((c) => toPublic(c)) }
    ]
  };
}

home.get('/', async (c) => {
  const perPage = intParam(c.req.query('perPage'), 15, 1, 50);
  // isAdult=true means "adult titles only" and is ignored unless INCLUDE_ADULT=true.
  const adultOnly = Config.includeAdult && c.req.query('isAdult') === 'true';
  const now = currentSeason(new Date());
  const requested = c.req.query('season')?.toUpperCase();
  const season = requested && (SEASONS as readonly string[]).includes(requested) ? requested : now.season;
  const year = intParam(c.req.query('year'), now.year, 1950, 2100);

  const data = await cache(`home:${perPage}:${adultOnly}:${season}:${year}`, Config.home.cacheSeconds * 1000, async () => ({
    value: await buildHome({ perPage, adultOnly, season, year })
  }));
  c.header('Cache-Control', `public, max-age=60, s-maxage=${Config.home.cacheSeconds}`);
  return c.json(data);
});
