/**
 * Everything that touches the AniList indexer database lives in THIS file. Read only.
 * Tables used: anilist_catalog, anilist_detail_pages.
 *
 * Change detection uses each row's `xmin` (Postgres moves it on every write). The indexer's
 * `indexed_at` is not enough: its extras job (staff, links, stats) updates payload without it.
 */
import { indexerSql as sql } from '../db/clients.js';

export type Version = { id: number; version: string };
export type CatalogRow = {
  id: number; payload: any; search_text: string; status: string | null; season_year: number | null;
  season: string | null; format: string | null; popularity: number | null; trending: number | null;
  mean_score: number | null; average_score: number | null; favourites: number | null; start_key: number | null;
  media_updated_at: string | null; genres: string[]; tags: string[]; is_adult: boolean;
  next_airing_at: Date | null; hash: string; version: string;
};
export type PageVersion = { id: number; kind: string; page: number; version: string };
export type PageRow = PageVersion & { items: unknown; total: number | null };

export async function checkSchema(): Promise<void> {
  await sql`
    SELECT id, payload, search_text, status, season_year, season, format, popularity, trending, mean_score,
           average_score, favourites, start_key, media_updated_at, genres, tags, is_adult, next_airing_at
    FROM anilist_catalog LIMIT 0`;
  await sql`SELECT id, kind, page, items, total, fetched_at FROM anilist_detail_pages LIMIT 0`;
}

export async function listVersions(): Promise<Version[]> {
  return sql<Version[]>`SELECT id, xmin::text AS version FROM anilist_catalog ORDER BY id`;
}

export async function fetchRows(ids: number[]): Promise<CatalogRow[]> {
  return sql<CatalogRow[]>`
    SELECT id, payload, search_text, status, season_year, season, format, popularity, trending, mean_score,
           average_score, favourites, start_key, media_updated_at::text AS media_updated_at, genres, tags,
           is_adult, next_airing_at, md5(payload::text) AS hash, xmin::text AS version
    FROM anilist_catalog WHERE id = ANY(${sql.array(ids, 1007)}::int[]) ORDER BY id`;
}

export async function listPageVersions(): Promise<PageVersion[]> {
  return sql<PageVersion[]>`SELECT id, kind, page, xmin::text AS version FROM anilist_detail_pages`;
}

export async function fetchPages(wanted: PageVersion[]): Promise<PageRow[]> {
  return sql<PageRow[]>`
    SELECT d.id, d.kind, d.page, d.items, d.total, d.xmin::text AS version
    FROM anilist_detail_pages d
    JOIN unnest(${sql.array(wanted.map((w) => w.id), 1007)}::int[],
                ${sql.array(wanted.map((w) => w.kind), 1009)}::text[],
                ${sql.array(wanted.map((w) => w.page), 1007)}::int[]) AS w(id, kind, page)
      ON d.id = w.id AND d.kind = w.kind AND d.page = w.page`;
}
