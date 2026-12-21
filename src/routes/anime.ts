import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import * as anilink from '../adapters/anilink.js';
import * as indexer from '../adapters/indexer.js';
import { memo } from '../cache.js';
import { buildDetail, toEpisodes, type Artwork } from '../card.js';
import { Config } from '../config.js';
import { db } from '../db/clients.js';
import { titleCard } from '../db/schema.js';

export const anime = new Hono();
const detailCache = memo<unknown>(500);
const episodeCache = memo<unknown>(500);

const slugCache = memo<number | null>(2000);
const SLUG_FORMAT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The {id} in the URL is an AniList id ("21") or a slug ("one-piece-1e6b7"). */
function validKey(raw: string): boolean {
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    return id >= 1 && id <= 2_147_483_647; // AniList ids are 32-bit; anything bigger would only make the database error
  }
  return raw.length <= 120 && SLUG_FORMAT.test(raw);
}

async function resolveId(raw: string): Promise<number | null> {
  if (/^\d+$/.test(raw)) return Number(raw);
  return slugCache(`slug:${raw}`, Config.detailCacheSeconds * 1000, async () => {
    const [row] = await db.select({ id: titleCard.anilistId }).from(titleCard).where(eq(titleCard.slug, raw)).limit(1);
    return { value: row?.id ?? null, cacheable: Boolean(row) };
  });
}

/** Full detail: the AniList record from the indexer + the best artwork from AniLink. */
anime.get('/:id', async (c) => {
  const key = c.req.param('id');
  if (!validKey(key)) return c.json({ error: 'invalid_id' }, 400);
  const id = await resolveId(key);
  if (!id) return c.json({ error: 'not_found' }, 404);

  const data = await detailCache(`detail:${id}`, Config.detailCacheSeconds * 1000, async () => {
    const row = await indexer.fetchPayload(id);
    if (!row || (row.is_adult && !Config.includeAdult)) return { value: null };
    let degraded = false;
    let artworks: Artwork[] = [];
    try {
      artworks = (await anilink.fetchArtworks([id])).get(id) ?? [];
    } catch (error) {
      degraded = true; // answer without HQ art, but do not cache this thinner answer
      console.error('[detail] AniLink unavailable:', (error as Error).message);
    }
    const [card] = await db.select({ slug: titleCard.slug }).from(titleCard).where(eq(titleCard.anilistId, id)).limit(1);
    return { value: buildDetail(row.payload, artworks, Config.includeAdult, card?.slug ?? null), cacheable: !degraded };
  });

  if (!data) return c.json({ error: 'not_found' }, 404);
  c.header('Cache-Control', 'public, max-age=60, s-maxage=300');
  return c.json(data);
});

/** Episode list (large, so separate from the detail record). */
anime.get('/:id/episodes', async (c) => {
  const key = c.req.param('id');
  if (!validKey(key)) return c.json({ error: 'invalid_id' }, 400);
  const id = await resolveId(key);
  if (!id) return c.json({ error: 'not_found' }, 404);

  const data = await episodeCache(`episodes:${id}`, Config.detailCacheSeconds * 1000, async () => {
    const episodes = toEpisodes(await anilink.fetchEpisodes(id));
    return { value: { id, total: episodes.length, episodes } };
  });
  c.header('Cache-Control', 'public, max-age=60, s-maxage=300');
  return c.json(data);
});
