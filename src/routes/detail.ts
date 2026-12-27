import { Hono, type Context } from 'hono';
import { Config } from '../config.js';
import { metaSql as sql } from '../db/clients.js';
import { adultAllowed, int, one, tidyLinks, tooltip, withIds } from '../queries.js';
import { freshAiring, ordered, pick, RELATION_ROUTE, REC_ROUTE, strictEdges, strictInfo, strictRecs } from '../shape.js';

export const detail = new Hono();
const strict = Config.strictShape;
const BLOCK = 25; // AniList serves characters / recommendations 25 at a time
type Json = Record<string, any>;

const EXTRAS: Json = {
  staff: { edges: [] }, externalLinks: [], streamingEpisodes: [], stats: { scoreDistribution: [], statusDistribution: [] }
};

detail.get('/info/:id', async (c) => {
  const row = await one(c);
  const media = withIds(row);
  if (media.recommendations) media.recommendations.nodes = (media.recommendations.nodes ?? []).slice(0, 10);
  await tidyLinks([media], adultAllowed(c));
  c.header('X-Index-Status', '_extrasAt' in media ? 'complete' : 'partial');
  for (const [key, empty] of Object.entries(EXTRAS)) media[key] ??= structuredClone(empty);
  delete media.mainStudios;
  delete media._extrasAt;
  freshAiring(media);
  const [art] = await sql`SELECT artworks, trailers FROM anime_anilink WHERE orinku_id = ${row.orinkuId}`;
  delete media.characters?.pageInfo;
  delete media.recommendations?.pageInfo;
  for (const e of media.characters?.edges ?? []) e.voiceActors = (e.voiceActors ?? []).filter((v: Json) => v.languageV2 === 'Japanese');
  // The indexer's record, plus AniLink's artwork and trailers. AniList's own `trailer` stays as it was.
  return c.json({ ...ordered(strictInfo(media, strict)), artworks: art?.artworks ?? [], trailers: art?.trailers ?? [] });
});

/** A small, fast record for a hover card. */
detail.get('/info/:id/tooltip', async (c) => c.json(freshAiring(await tooltip(c))));

/** page / per_page are checked before the title is looked up, as in the indexer. No per_page means "everything". */
function paging(c: Context): { p: number; perPage: number | null } {
  const perPage = c.req.query('per_page') === undefined ? null : int(c, 'per_page', 20, 50);
  return { p: int(c, 'page', 1, 100000), perPage };
}

/** A window of characters / recommendations, stitched from the record's first page and the stored later pages. */
async function paged(c: Context, kind: 'characters' | 'recommendations', itemsKey: 'edges' | 'nodes') {
  const { p, perPage } = paging(c);
  const row = await one(c);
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
  const meta = perPage ? { page: p, perPage, total, hasNextPage: p * perPage < Math.min(all.length, total) } : null;
  return { items, meta };
}

detail.get('/anime/:id/characters', async (c) => {
  const { items, meta } = await paged(c, 'characters', 'edges');
  return c.json({ ...meta, characters: ordered(items, 'characters.edges') });
});

detail.get('/anime/:id/recommendations', async (c) => {
  const { items, meta } = await paged(c, 'recommendations', 'nodes');
  const holder: Json = { recommendations: { nodes: items } };
  await tidyLinks([holder], adultAllowed(c));
  const nodes = strictRecs(holder.recommendations.nodes, REC_ROUTE, ['large', 'extraLarge'], strict);
  return c.json({ ...meta, recommendations: ordered(nodes, 'recommendations.nodes') });
});

detail.get('/anime/:id/relations', async (c) => {
  const { p, perPage } = paging(c);
  const media = withIds(await one(c));
  await tidyLinks([media], adultAllowed(c));
  const edges = ordered(strictEdges(media.relations?.edges, RELATION_ROUTE, ['large'], strict), 'relations.edges');
  const title = ordered(strict ? pick(media.title ?? {}, ['romaji', 'english']) : media.title, 'title');
  const out = { id: media.id, title, relations: edges };
  if (perPage === null) return c.json(out);
  return c.json({ ...out, page: p, perPage, total: edges.length, hasNextPage: p * perPage < edges.length, relations: edges.slice((p - 1) * perPage, p * perPage) });
});

/** The ids and episode list saved from AniLink. Artwork and trailers are part of /info. */
async function episodes(c: Context) {
  const row = await one(c);
  const [link] = await sql`
    SELECT mappings, episodes, updated_at FROM anime_anilink WHERE orinku_id = ${row.orinkuId}`;
  return c.json({
    id: row.anilistId,
    orinkuId: row.orinkuId,
    slug: row.slug,
    totalEpisodes: link?.episodes.length ?? 0,
    mappings: link?.mappings ?? null,
    episodes: link?.episodes ?? [],
    updatedAt: link?.updated_at ?? null
  });
}
detail.get('/anime/:id/episodes', episodes);
detail.get('/episodes/:id', episodes);
