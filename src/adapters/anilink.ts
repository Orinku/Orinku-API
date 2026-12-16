/**
 * Everything that touches the AniLink database lives in THIS file.
 * Table used: anime (anilist_id, data JSONB with `artworks` and `episodes`).
 *
 * Titles that exist only in AniLink's catalog_entry table (no AniDB id) have no
 * `anime` row; they simply get no HQ artwork and fall back to AniList's images.
 */
import { anilinkSql as sql } from '../db/clients.js';
import type { Artwork } from '../card.js';

export async function checkSchema(): Promise<void> {
  await sql`SELECT anilist_id, data->'artworks' AS artworks, data->'episodes' AS episodes FROM anime LIMIT 0`;
}

export async function countTitles(): Promise<number> {
  const rows = await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM anime`;
  return Number(rows[0]?.n ?? 0);
}

/**
 * Artworks for a batch of AniList ids. Several AniDB entries can share one AniList id
 * (split seasons), so the artworks of all matching rows are merged.
 * Only `data->'artworks'` is extracted, never the (large) episode list.
 */
export async function fetchArtworks(anilistIds: number[]): Promise<Map<number, Artwork[]>> {
  const out = new Map<number, Artwork[]>();
  if (anilistIds.length === 0) return out;
  const rows = await sql<{ anilist_id: number; artworks: unknown }[]>`
    SELECT anilist_id, data->'artworks' AS artworks
    FROM anime
    WHERE anilist_id = ANY(${sql.array(anilistIds, 1007)}::int[])`; // 1007 = int4[]: the type must be explicit because prepared statements are off
  for (const row of rows) {
    if (!Array.isArray(row.artworks)) continue;
    const list = out.get(row.anilist_id) ?? [];
    list.push(...(row.artworks as Artwork[]));
    out.set(row.anilist_id, list);
  }
  return out;
}

/** The episode list of the best matching AniDB entry (the one with the most episodes). */
export async function fetchEpisodes(anilistId: number): Promise<any[]> {
  const rows = await sql<{ episodes: unknown }[]>`
    SELECT data->'episodes' AS episodes
    FROM anime
    WHERE anilist_id = ${anilistId}
    ORDER BY CASE WHEN jsonb_typeof(data->'episodes') = 'array' THEN jsonb_array_length(data->'episodes') ELSE 0 END DESC
    LIMIT 1`;
  const episodes = rows[0]?.episodes;
  return Array.isArray(episodes) ? episodes : [];
}
