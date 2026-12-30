import { Hono, type Context } from 'hono';
import { Config } from '../config.js';
import { metaSql as sql } from '../db/clients.js';
import { adultAllowed, bad, int, one, tidyLinks, tooltip, withIds } from '../queries.js';
import { totalEpisodes } from '../schedule/resolve.js';
import { pickPoster, pickMedia } from '../art.js';
import { freshAiring, ordered, pick, RELATION_ROUTE, REC_ROUTE, strictEdges, strictInfo, strictRecs, groupImages } from '../shape.js';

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
  media.coverImage = { ...(media.coverImage ?? {}), poster: pickPoster(art?.artworks) };
  delete media.characters?.pageInfo;
  delete media.recommendations?.pageInfo;
  for (const e of media.characters?.edges ?? []) e.voiceActors = (e.voiceActors ?? []).filter((v: Json) => v.languageV2 === 'Japanese');
  // The indexer's record, plus AniLink's artwork and trailers. AniList's own `trailer` stays as it was.
  const { background, logos } = pickMedia(art?.artworks, null, null);
  return c.json(groupImages({ ...ordered(strictInfo(media, strict)), background, logos, artworks: art?.artworks ?? [], trailers: art?.trailers ?? [] }));
});

/** Intro and outro times for one episode, from the Ani-Skip dump (see src/sync/skiptimes.ts). {id} is an AniList id or slug. */
detail.get('/op-ed/:id/:episode', async (c) => {
  const text = c.req.param('episode') ?? '';
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(text)) throw bad('episode must be a number such as 5 or 24.5', 422);
  const media = await one(c); // 404 when the title is unknown or an adult title that is hidden
  const malId: number | null = Number.isInteger(media.payload.idMal) ? media.payload.idMal : null;
  const rows = malId === null ? [] : await sql<{ kind: 'op' | 'ed'; start: number; end: number }[]>`
    SELECT kind, start_time AS start, end_time AS "end" FROM skip_time WHERE mal_id = ${malId} AND episode = ${text}`;
  const op = rows.find((r) => r.kind === 'op');
  const ed = rows.find((r) => r.kind === 'ed');
  if (!op && !ed) throw bad('No skip times for this episode', 404);
  return c.json({
    id: media.anilistId, malId, episode: Number(text),
    op: op ? { start: op.start, end: op.end } : null,
    ed: ed ? { start: ed.start, end: ed.end } : null
  });
});

/**
 * The highest episode aired so far, subbed and dubbed. Three sources, and the highest count wins (on a tie the earlier one in this list):
 *   feed      the AniSchedule episode feeds (src/sync/episodecounts.ts): episodes that really aired
 *   schedule  the airing schedule (src/sync/schedule.ts): an episode whose known time has passed
 *   finished  a title AniList marks FINISHED has aired all of its episodes, so the total is the SUB count. Not used for dub: MAL-Dubs does
 *             not say which episodes are dubbed.
 * A count never exceeds AniList's total number of episodes when AniList has one. The tables keep the raw values and the cap is applied
 * here, so it follows the catalog if AniList later fills in or corrects the total.
 */
detail.get('/count/:id', async (c) => {
  const media = await one(c); // 404 when the title is unknown or an adult title that is hidden
  const [feed, schedule] = await Promise.all([
    sql<{ kind: 'sub' | 'dub'; count: number; airedAt: string | null }[]>`
      SELECT kind, aired AS count, to_char(aired_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "airedAt"
      FROM episode_count WHERE anilist_id = ${media.anilistId}`,
    sql<{ kind: 'sub' | 'dub'; count: number; airedAt: string | null }[]>`
      SELECT type AS kind, max(episode) AS count,
        to_char((array_agg(airing_at ORDER BY episode DESC))[1] AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "airedAt"
      FROM schedule_entry
      WHERE anilist_id = ${media.anilistId} AND airing_at IS NOT NULL AND (confirmed OR (date_known AND airing_at <= now()))
      GROUP BY type`
  ]);
  const total: number | null = Number.isInteger(media.payload.episodes) && media.payload.episodes > 0 ? media.payload.episodes : null;
  let finishedTotal = total;
  if (media.payload.status === 'FINISHED' && finishedTotal === null) {
    const [link] = await sql<{ n: number | null }[]>`
      SELECT CASE WHEN jsonb_typeof(episodes) = 'array' THEN jsonb_array_length(episodes) END AS n FROM anime_anilink WHERE orinku_id = ${media.orinkuId}`;
    finishedTotal = totalEpisodes(null, link?.n).total;
  }
  const of = (kind: 'sub' | 'dub') => {
    const candidates = [
      ...feed.filter((r) => r.kind === kind).map((r) => ({ ...r, source: 'feed' as const })),
      ...schedule.filter((r) => r.kind === kind).map((r) => ({ ...r, source: 'schedule' as const })),
      ...(kind === 'sub' && media.payload.status === 'FINISHED' && finishedTotal !== null ? [{ kind, count: finishedTotal, airedAt: null, source: 'finished' as const }] : [])
    ];
    const best = candidates.reduce<(typeof candidates)[number] | null>((top, r) => (top === null || r.count > top.count ? r : top), null);
    if (!best) return null;
    // airedAt belongs to the source's highest episode, so it no longer describes a capped count.
    return total !== null && best.count > total ? { count: total, airedAt: null, source: best.source } : { count: best.count, airedAt: best.airedAt, source: best.source };
  };
  const sub = of('sub'), dub = of('dub');
  if (!sub && !dub) throw bad('No episode count for this title', 404);
  return c.json({ id: media.anilistId, malId: Number.isInteger(media.payload.idMal) ? media.payload.idMal : null, sub, dub });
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
  const nodes = strictRecs(holder.recommendations.nodes, REC_ROUTE, ['large', 'extraLarge', 'poster'], strict);
  return c.json({ ...meta, recommendations: ordered(nodes, 'recommendations.nodes') });
});

detail.get('/anime/:id/relations', async (c) => {
  const { p, perPage } = paging(c);
  const media = withIds(await one(c));
  await tidyLinks([media], adultAllowed(c));
  const edges = ordered(strictEdges(media.relations?.edges, RELATION_ROUTE, ['large', 'poster'], strict), 'relations.edges');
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
