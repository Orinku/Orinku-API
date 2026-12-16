import { Hono } from 'hono';
import * as anilink from '../adapters/anilink.js';
import * as indexer from '../adapters/indexer.js';
import { memo } from '../cache.js';
import { buildDetail, toEpisodes, type Artwork } from '../card.js';
import { Config } from '../config.js';

export const anime = new Hono();
const detailCache = memo<unknown>(500);
const episodeCache = memo<unknown>(500);

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Full detail: the AniList record from the indexer + the best artwork from AniLink. */
anime.get('/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ error: 'invalid_id' }, 400);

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
    return { value: buildDetail(row.payload, artworks, Config.includeAdult), cacheable: !degraded };
  });

  if (!data) return c.json({ error: 'not_found' }, 404);
  c.header('Cache-Control', 'public, max-age=60, s-maxage=300');
  return c.json(data);
});

/** Episode list (large, so separate from the detail record). */
anime.get('/:id/episodes', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ error: 'invalid_id' }, 400);

  const data = await episodeCache(`episodes:${id}`, Config.detailCacheSeconds * 1000, async () => {
    const episodes = toEpisodes(await anilink.fetchEpisodes(id));
    return { value: { id, total: episodes.length, episodes } };
  });
  c.header('Cache-Control', 'public, max-age=60, s-maxage=300');
  return c.json(data);
});
