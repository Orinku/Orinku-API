import { Hono, type Context } from 'hono';
import { Config } from '../config.js';
import { metaSql as sql } from '../db/clients.js';
import { adultAllowed, int, one, tidyLinks, withIds } from '../queries.js';
import { freshAiring, ordered, pick, RELATION_ROUTE, REC_ROUTE, strictEdges, strictInfo, strictRecs } from '../shape.js';

export const detail = new Hono();
const strict = Config.strictShape;
const BLOCK = 25; // AniList serves characters / recommendations 25 at a time
type Json = Record<string, any>;

const EXTRAS: Json = {
  staff: { edges: [] }, externalLinks: [], streamingEpisodes: [], stats: { scoreDistribution: [], statusDistribution: [] }
};

detail.get('/info/:id', async (c) => {
  const media = withIds(await one(c));
  if (media.recommendations) media.recommendations.nodes = (media.recommendations.nodes ?? []).slice(0, 10);
  await tidyLinks([media], adultAllowed(c));
  c.header('X-Index-Status', '_extrasAt' in media ? 'complete' : 'partial');
  for (const [key, empty] of Object.entries(EXTRAS)) media[key] ??= structuredClone(empty);
  delete media.mainStudios;
  delete media._extrasAt;
  freshAiring(media);
  delete media.characters?.pageInfo;
  delete media.recommendations?.pageInfo;
  for (const e of media.characters?.edges ?? []) e.voiceActors = (e.voiceActors ?? []).filter((v: Json) => v.languageV2 === 'Japanese');
  return c.json(ordered(strictInfo(media, strict)));
});

/** A window of characters / recommendations, stitched from the record's first page and the stored later pages. */
async function paged(c: Context, kind: 'characters' | 'recommendations', itemsKey: 'edges' | 'nodes') {
  const row = await one(c);
  const perPage = c.req.query('per_page') === undefined ? null : int(c, 'per_page', 20, 50);
  const p = perPage ? int(c, 'page', 1, 100000) : 1;
  const stored: Json[] = row.payload[kind]?.[itemsKey] ?? [];
  const total: number = row.payload[kind]?.pageInfo?.total ?? stored.length;
  let all = stored;
  let complete = true;
  if (total > stored.length) {
    const pages = await sql<{ page: number; items: Json[] }[]>`
      SELECT page, items FROM anime_detail_page WHERE anilist_id = ${row.anilistId} AND kind = ${kind}`;
    const blocks = new Map(pages.map((b) => [b.page, b.items]));
    const own = stored.length >= Math.min(BLOCK, total);
    all = [];
    complete = true;
    for (let n = 1; n <= Math.ceil(total / BLOCK); n++) {
      const items = n === 1 && own ? stored.slice(0, BLOCK) : (blocks.get(n) ?? (n === 1 ? stored.slice(0, BLOCK) : []));
      all.push(...items);
      if (items.length < Math.min(BLOCK, total - (n - 1) * BLOCK)) {
        complete = false; // a missing or short block: nothing after it can be served in order
        break;
      }
    }
  }
  c.header('X-Index-Status', complete ? 'complete' : 'partial');
  const lo = perPage ? (p - 1) * perPage : 0;
  const hi = perPage ? p * perPage : total;
  const items = all.slice(lo, Math.min(hi, total));
  const paging = perPage ? { page: p, perPage, total, hasNextPage: p * perPage < Math.min(all.length, total) } : null;
  return { items, paging };
}

detail.get('/anime/:id/characters', async (c) => {
  const { items, paging } = await paged(c, 'characters', 'edges');
  return c.json({ ...paging, characters: ordered(items, 'characters.edges') });
});

detail.get('/anime/:id/recommendations', async (c) => {
  const { items, paging } = await paged(c, 'recommendations', 'nodes');
  const holder: Json = { recommendations: { nodes: items } };
  await tidyLinks([holder], adultAllowed(c));
  const nodes = strictRecs(holder.recommendations.nodes, REC_ROUTE, ['large', 'extraLarge'], strict);
  return c.json({ ...paging, recommendations: ordered(nodes, 'recommendations.nodes') });
});

detail.get('/anime/:id/relations', async (c) => {
  const media = withIds(await one(c));
  await tidyLinks([media], adultAllowed(c));
  const edges = ordered(strictEdges(media.relations?.edges, RELATION_ROUTE, ['large'], strict), 'relations.edges');
  const title = ordered(strict ? pick(media.title ?? {}, ['romaji', 'english']) : media.title, 'title');
  const out = { id: media.id, title, relations: edges };
  if (c.req.query('per_page') === undefined) return c.json(out);
  const perPage = int(c, 'per_page', 20, 50);
  const p = int(c, 'page', 1, 100000);
  return c.json({ ...out, page: p, perPage, total: edges.length, hasNextPage: p * perPage < edges.length, relations: edges.slice((p - 1) * perPage, p * perPage) });
});

/** Everything saved from AniLink for one title. */
async function episodes(c: Context) {
  const row = await one(c);
  const [link] = await sql`
    SELECT mappings, episodes, artworks, trailers, updated_at FROM anime_anilink WHERE orinku_id = ${row.orinkuId}`;
  return c.json({
    id: row.anilistId,
    orinkuId: row.orinkuId,
    slug: row.slug,
    totalEpisodes: link?.episodes.length ?? 0,
    mappings: link?.mappings ?? null,
    episodes: link?.episodes ?? [],
    artworks: link?.artworks ?? [],
    trailers: link?.trailers ?? [],
    updatedAt: link?.updated_at ?? null
  });
}
detail.get('/anime/:id/episodes', episodes);
detail.get('/episodes/:id', episodes);
