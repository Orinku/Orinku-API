/**
 * Everything that touches the AniList indexer database lives in THIS file.
 * If the indexer's schema changes, this is the only place to fix.
 * Tables used: anilist_catalog (id, payload JSONB + generated/indexed columns).
 */
import { indexerSql as sql } from '../db/clients.js';
import type { IndexerCardRow } from '../card.js';

/** Cheap contract check: fails loudly if a column this service relies on went missing. */
export async function checkSchema(): Promise<void> {
  await sql`
    SELECT id, payload, status, season, season_year, format, popularity, trending, mean_score,
           average_score, favourites, start_key, genres, is_adult, next_airing_at
    FROM anilist_catalog LIMIT 0`;
}

export async function countTitles(): Promise<number> {
  const rows = await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM anilist_catalog`;
  return Number(rows[0]?.n ?? 0);
}

/**
 * One keyset page of the titles worth syncing. Pulls only the few JSON paths a card
 * needs (not the whole payload, which carries characters, staff, recommendations...).
 */
export async function fetchCardRows(
  afterId: number,
  limit: number,
  opts: { minPopularity: number; includeAdult: boolean }
): Promise<IndexerCardRow[]> {
  return sql<IndexerCardRow[]>`
    SELECT id,
           (payload->>'idMal')::int                       AS mal_id,
           payload->'title'                               AS title,
           left(payload->>'description', 4000)            AS description,
           payload->'coverImage'                          AS cover_image,
           payload->>'bannerImage'                        AS banner_image,
           format, status, season, season_year, start_key,
           (payload->>'episodes')::int                    AS episodes,
           (payload->>'duration')::int                    AS duration,
           average_score, mean_score, popularity, favourites, trending, genres, is_adult,
           (payload#>>'{nextAiringEpisode,episode}')::int AS next_episode,
           next_airing_at
    FROM anilist_catalog
    WHERE id > ${afterId}
      AND (${opts.includeAdult} OR NOT is_adult)
      AND (status IN ('RELEASING', 'NOT_YET_RELEASED') OR trending > 0 OR popularity >= ${opts.minPopularity})
    ORDER BY id
    LIMIT ${limit}`;
}

/** The full AniList record for one title (detail page). */
export async function fetchPayload(id: number): Promise<{ payload: any; is_adult: boolean } | null> {
  const rows = await sql<{ payload: any; is_adult: boolean }[]>`
    SELECT payload, is_adult FROM anilist_catalog WHERE id = ${id}`;
  return rows[0] ?? null;
}
