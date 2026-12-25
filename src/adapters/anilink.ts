/**
 * Everything that touches the AniLink database lives in THIS file. Read only.
 * Only mappings (ids), episodes, artworks and trailers are ever read out of a record.
 *
 *   anime          merged documents of titles with an AniDB id
 *   catalog_anime  merged documents of titles without one
 *   mapping        ids of titles AniLink has not merged yet
 *   catalog_entry  AniLink's offline catalog: extra ids, a fallback poster, and AniList ids `mapping` lacks
 *
 * Titles are matched by AniList id the way AniLink's own /mappings?anilist_id= finds them.
 */
import { anilinkSql as sql } from '../db/clients.js';
import type { AnilinkRecord } from '../merge.js';

export type Source = 'anidb' | 'linked' | 'catalog' | 'mapping' | 'entry';
export type RecordVersion = { source: Source; key: string; anilistId: number; version: string };

const mappingIds = sql`jsonb_build_object(
  'anidb', m.anidb_id, 'mal', m.mal_id, 'anilist', m.anilist_id, 'kitsu', m.kitsu_id, 'tvdb', m.tvdb_id,
  'tmdb', jsonb_build_object('tv', m.tmdb_tv_id, 'movie', coalesce(to_jsonb(m.tmdb_movie_ids), '[]'::jsonb)),
  'imdb', coalesce(to_jsonb(m.imdb_ids), '[]'::jsonb), 'livechart', m.livechart_id, 'anisearch', m.anisearch_id,
  'animePlanet', m.anime_planet_id, 'animeNewsNetwork', m.animenewsnetwork_id,
  'animeCountdown', m.animecountdown_id, 'simkl', m.simkl_id, 'notifyMoe', m.notifymoe_id)`;

/** What AniLink lays over a document from its catalog: ids it lacks and the catalog poster. */
const overlay = sql`jsonb_build_object(
  'ids', jsonb_build_object(
    'anidb', c.anidb_id, 'mal', c.mal_id, 'anilist', c.anilist_id, 'kitsu', c.kitsu_id, 'livechart', c.livechart_id,
    'anisearch', c.anisearch_id, 'animePlanet', c.anime_planet_id, 'animeNewsNetwork', c.animenewsnetwork_id,
    'animeCountdown', c.animecountdown_id, 'simkl', c.simkl_id),
  'picture', c.picture, 'thumbnail', c.thumbnail)`;

/** The catalog entry AniLink would pick for a `mapping` row: by AniDB id, then AniList, then MAL. */
const catalogFor = (row: ReturnType<typeof sql>) => sql`
  LEFT JOIN LATERAL (
    SELECT * FROM catalog_entry c
    WHERE c.anidb_id = ${row}.anidb_id OR c.anilist_id = ${row}.anilist_id OR c.mal_id = ${row}.mal_id
    ORDER BY (c.anidb_id = ${row}.anidb_id) DESC NULLS LAST, (c.anilist_id = ${row}.anilist_id) DESC NULLS LAST, c.key
    LIMIT 1
  ) c ON true`;

/** Every record that belongs to an AniList id, one branch per kind. `stamp` moves when its content does. */
const records = sql`
  SELECT 'anidb' AS source, a.anidb_id::text AS key, a.anilist_id, a.changed_at::text AS stamp,
         a.data->'ids' AS ids, a.data->'episodes' AS episodes, a.data->'artworks' AS artworks, a.data->'trailers' AS trailers,
         CASE WHEN c.key IS NOT NULL THEN ${overlay} END AS catalog
    FROM anime a ${catalogFor(sql`a`)}
    WHERE a.anilist_id IS NOT NULL AND a.data IS NOT NULL
  UNION ALL
  SELECT 'catalog', d.key, d.anilist_id, d.changed_at::text,
         d.data->'ids', d.data->'episodes', d.data->'artworks', d.data->'trailers',
         CASE WHEN c.key IS NOT NULL THEN ${overlay} END
    FROM catalog_anime d LEFT JOIN catalog_entry c ON c.key = d.key
    WHERE d.anilist_id IS NOT NULL
  UNION ALL
  SELECT 'mapping', m.anidb_id::text, m.anilist_id, md5(${mappingIds}::text), ${mappingIds}, NULL, NULL, NULL,
         CASE WHEN c.key IS NOT NULL THEN ${overlay} END
    FROM mapping m ${catalogFor(sql`m`)}
    WHERE m.anilist_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM anime a WHERE a.anidb_id = m.anidb_id AND a.data IS NOT NULL)
  UNION ALL
  -- The catalog knows the AniList id but \`mapping\` does not: AniLink follows the entry's AniDB (else MAL) id.
  SELECT 'linked', m.anidb_id::text, l.anilist_id, coalesce(a.changed_at::text, md5(${mappingIds}::text)),
         coalesce(a.data->'ids', ${mappingIds}), a.data->'episodes', a.data->'artworks', a.data->'trailers',
         CASE WHEN c.key IS NOT NULL THEN ${overlay} END
    FROM (
      SELECT DISTINCT ON (anilist_id) anilist_id, anidb_id, entry_key
      FROM (
        SELECT e.anilist_id, x.anidb_id, e.key AS entry_key, 0 AS rank
          FROM catalog_entry e JOIN mapping x ON x.anidb_id = e.anidb_id
        UNION ALL
        SELECT e.anilist_id, x.anidb_id, e.key, 1 FROM catalog_entry e JOIN mapping x ON x.mal_id = e.mal_id
      ) candidates
      WHERE anilist_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM mapping x WHERE x.anilist_id = candidates.anilist_id)
      ORDER BY anilist_id, rank, entry_key, anidb_id
    ) l
    JOIN mapping m ON m.anidb_id = l.anidb_id
    JOIN catalog_entry c ON c.key = l.entry_key
    LEFT JOIN anime a ON a.anidb_id = m.anidb_id AND a.data IS NOT NULL
  UNION ALL
  SELECT 'entry', c.key, c.anilist_id, '', NULL, NULL, NULL, NULL, ${overlay}
    FROM catalog_entry c WHERE c.anilist_id IS NOT NULL`;

export async function checkSchema(): Promise<void> {
  await sql`SELECT anidb_id, anilist_id, mal_id, data, changed_at FROM anime LIMIT 0`;
  await sql`SELECT key, anilist_id, data, changed_at FROM catalog_anime LIMIT 0`;
  await sql`SELECT anidb_id, anilist_id, mal_id, tvdb_id, tmdb_tv_id FROM mapping LIMIT 0`;
  await sql`SELECT key, anidb_id, anilist_id, mal_id, kitsu_id, picture, thumbnail FROM catalog_entry LIMIT 0`;
}

/** Id and version of every record that has an AniList id. No documents are downloaded here. */
export async function listVersions(): Promise<RecordVersion[]> {
  return sql<RecordVersion[]>`
    SELECT source, key, anilist_id AS "anilistId", md5(stamp || coalesce(catalog::text, '')) AS version
    FROM (${records}) r`;
}

export async function fetchRecords(anilistIds: number[]): Promise<AnilinkRecord[]> {
  return sql<AnilinkRecord[]>`
    SELECT source, key, anilist_id AS "anilistId", ids, episodes, artworks, trailers, catalog
    FROM (${records}) r WHERE anilist_id = ANY(${sql.array(anilistIds, 1007)}::int[])`;
}
