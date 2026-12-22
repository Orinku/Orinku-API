/** Reads AniLink records from OUR copy (anilink_doc). Filled by sync/mirror.ts. */
import { inArray, sql } from 'drizzle-orm';
import { pickEpisodes, type Artwork } from './card.js';
import { db } from './db/clients.js';
import { anilinkDoc } from './db/schema.js';

export async function hasDocs(): Promise<boolean> {
  return (await db.select({ id: anilinkDoc.anilistId }).from(anilinkDoc).limit(1)).length > 0;
}

/** Several records can share one AniList id (split seasons), so their artworks are merged. */
export async function fetchArtworks(anilistIds: number[]): Promise<Map<number, Artwork[]>> {
  const out = new Map<number, Artwork[]>();
  if (anilistIds.length === 0) return out;
  const rows = await db
    .select({ anilistId: anilinkDoc.anilistId, artworks: sql<unknown>`${anilinkDoc.data}->'artworks'` })
    .from(anilinkDoc)
    .where(inArray(anilinkDoc.anilistId, anilistIds))
    .orderBy(anilinkDoc.source, anilinkDoc.sourceKey);
  for (const row of rows) {
    if (!Array.isArray(row.artworks)) continue;
    out.set(row.anilistId, [...(out.get(row.anilistId) ?? []), ...(row.artworks as Artwork[])]);
  }
  return out;
}

export async function fetchEpisodes(anilistId: number): Promise<any[]> {
  const rows = await db
    .select({ episodes: sql<unknown>`${anilinkDoc.data}->'episodes'` })
    .from(anilinkDoc)
    .where(inArray(anilinkDoc.anilistId, [anilistId]))
    .orderBy(anilinkDoc.source, anilinkDoc.sourceKey); // 'anidb' sorts before 'catalog'
  return pickEpisodes(rows.map((r) => (Array.isArray(r.episodes) ? r.episodes : [])));
}
