/**
 * Everything that touches the AniLink database lives in THIS file. Read only.
 * Tables used:
 *   anime         (anidb_id, anilist_id, data, changed_at)  titles with an AniDB id
 *   catalog_anime (key, anilist_id, data, changed_at)       titles without one
 *
 * Nothing is served from here directly: sync/mirror.ts copies the records into our own database.
 */
import { anilinkSql as sql } from '../db/clients.js';

export type DocSource = 'anidb' | 'catalog';
export type DocVersion = { source: DocSource; key: string; anilistId: number; version: string };
export type Doc = { key: string; data: unknown };

export async function checkSchema(): Promise<void> {
  await sql`SELECT anidb_id, anilist_id, data, changed_at FROM anime LIMIT 0`;
  await sql`SELECT key, anilist_id, data, changed_at FROM catalog_anime LIMIT 0`;
}

export async function countTitles(): Promise<number> {
  const rows = await sql<{ n: string }[]>`
    SELECT ((SELECT count(*) FROM anime WHERE anilist_id IS NOT NULL) +
            (SELECT count(*) FROM catalog_anime WHERE anilist_id IS NOT NULL))::text AS n`;
  return Number(rows[0]?.n ?? 0);
}

/** Id and version of every record that has an AniList id. No `data`, so this stays cheap. */
export async function listVersions(): Promise<DocVersion[]> {
  return sql<DocVersion[]>`
    SELECT 'anidb' AS source, anidb_id::text AS key, anilist_id AS "anilistId", changed_at::text AS version
    FROM anime WHERE anilist_id IS NOT NULL AND data IS NOT NULL
    UNION ALL
    SELECT 'catalog', key, anilist_id, changed_at::text
    FROM catalog_anime WHERE anilist_id IS NOT NULL`;
}

export async function fetchDocs(source: DocSource, keys: string[]): Promise<Doc[]> {
  if (keys.length === 0) return [];
  // 1007 = int4[], 1009 = text[]: explicit because prepared statements are off
  if (source === 'anidb') {
    return sql<Doc[]>`SELECT anidb_id::text AS key, data FROM anime WHERE anidb_id = ANY(${sql.array(keys.map(Number), 1007)}::int[])`;
  }
  return sql<Doc[]>`SELECT key, data FROM catalog_anime WHERE key = ANY(${sql.array(keys, 1009)}::text[])`;
}
