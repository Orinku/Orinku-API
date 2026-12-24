/**
 * Everything that touches the AniLink database lives in THIS file. Read only.
 * Only mappings (ids), episodes, artworks and trailers are ever read out of a record.
 *
 *   anime          merged documents of titles with an AniDB id
 *   catalog_anime  merged documents of titles without one
 *   mapping        ids of titles AniLink has not merged yet
 *   catalog_entry  extra ids, used only to fill gaps (AniLink's own API does the same)
 */
import { anilinkSql as sql } from '../db/clients.js';
import type { AnilinkRecord } from '../merge.js';

export type Source = 'anidb' | 'catalog' | 'mapping' | 'entry';
export type RecordVersion = { source: Source; key: string; anilistId: number; version: string };

const mappingIds = sql`jsonb_build_object(
  'anidb', m.anidb_id, 'mal', m.mal_id, 'anilist', m.anilist_id, 'kitsu', m.kitsu_id, 'tvdb', m.tvdb_id,
  'tmdb', jsonb_build_object('tv', m.tmdb_tv_id, 'movie', coalesce(to_jsonb(m.tmdb_movie_ids), '[]'::jsonb)),
  'imdb', coalesce(to_jsonb(m.imdb_ids), '[]'::jsonb), 'livechart', m.livechart_id, 'anisearch', m.anisearch_id,
  'animePlanet', m.anime_planet_id, 'animeNewsNetwork', m.animenewsnetwork_id,
  'animeCountdown', m.animecountdown_id, 'simkl', m.simkl_id, 'notifyMoe', m.notifymoe_id)`;

const entryIds = sql`jsonb_build_object(
  'anidb', e.anidb_id, 'mal', e.mal_id, 'anilist', e.anilist_id, 'kitsu', e.kitsu_id, 'livechart', e.livechart_id,
  'anisearch', e.anisearch_id, 'animePlanet', e.anime_planet_id, 'animeNewsNetwork', e.animenewsnetwork_id,
  'animeCountdown', e.animecountdown_id, 'simkl', e.simkl_id)`;

export async function checkSchema(): Promise<void> {
  await sql`SELECT anidb_id, anilist_id, data, changed_at FROM anime LIMIT 0`;
  await sql`SELECT key, anilist_id, data, changed_at FROM catalog_anime LIMIT 0`;
  await sql`SELECT anidb_id, anilist_id, tvdb_id, tmdb_tv_id FROM mapping LIMIT 0`;
  await sql`SELECT key, anilist_id, kitsu_id FROM catalog_entry LIMIT 0`;
}

/** Id and version of every record that has an AniList id. No documents are downloaded here. */
export async function listVersions(): Promise<RecordVersion[]> {
  return sql<RecordVersion[]>`
    SELECT 'anidb' AS source, anidb_id::text AS key, anilist_id AS "anilistId", changed_at::text AS version
      FROM anime WHERE anilist_id IS NOT NULL AND data IS NOT NULL
    UNION ALL
    SELECT 'catalog', key, anilist_id, changed_at::text FROM catalog_anime WHERE anilist_id IS NOT NULL
    UNION ALL
    SELECT 'mapping', m.anidb_id::text, m.anilist_id, md5(${mappingIds}::text) FROM mapping m
      WHERE m.anilist_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM anime a WHERE a.anidb_id = m.anidb_id AND a.data IS NOT NULL)
    UNION ALL
    SELECT 'entry', e.key, e.anilist_id, md5(${entryIds}::text) FROM catalog_entry e WHERE e.anilist_id IS NOT NULL`;
}

export async function fetchRecords(anilistIds: number[]): Promise<AnilinkRecord[]> {
  const ids = sql.array(anilistIds, 1007);
  return sql<AnilinkRecord[]>`
    SELECT 'anidb' AS source, anidb_id::text AS key, anilist_id AS "anilistId",
           data->'ids' AS ids, data->'episodes' AS episodes, data->'artworks' AS artworks, data->'trailers' AS trailers
      FROM anime WHERE anilist_id = ANY(${ids}::int[]) AND data IS NOT NULL
    UNION ALL
    SELECT 'catalog', key, anilist_id, data->'ids', data->'episodes', data->'artworks', data->'trailers'
      FROM catalog_anime WHERE anilist_id = ANY(${ids}::int[])
    UNION ALL
    SELECT 'mapping', m.anidb_id::text, m.anilist_id, ${mappingIds}, NULL, NULL, NULL FROM mapping m
      WHERE m.anilist_id = ANY(${ids}::int[])
        AND NOT EXISTS (SELECT 1 FROM anime a WHERE a.anidb_id = m.anidb_id AND a.data IS NOT NULL)
    UNION ALL
    SELECT 'entry', e.key, e.anilist_id, ${entryIds}, NULL, NULL, NULL FROM catalog_entry e
      WHERE e.anilist_id = ANY(${ids}::int[])`;
}
