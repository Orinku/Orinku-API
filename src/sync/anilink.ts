/** Stage 2: for every title in OUR table, copy its AniLink mappings, episodes, artworks and trailers. */
import { createHash } from 'node:crypto';
import { inArray, isNull, sql as dsql } from 'drizzle-orm';
import * as anilink from '../adapters/anilink.js';
import { db } from '../db/clients.js';
import { anime, animeAnilink } from '../db/schema.js';
import { mergeRecords, type AnilinkRecord } from '../merge.js';
import { suspicious } from './catalog.js';

export type LinkResult = { linked: number; written: number; removed: number; failed?: string };

const BATCH = 200;

export async function syncAnilink(log: (m: string) => void = console.log): Promise<LinkResult> {
  const ours = new Map(
    (await db.select({ a: anime.anilistId, o: anime.orinkuId }).from(anime).where(isNull(anime.removedAt))).map((r) => [r.a, r.o])
  );
  const all = await anilink.listVersions();
  const byId = new Map<number, string[]>();
  for (const r of all) {
    if (!ours.has(r.anilistId)) continue; // AniLink knows more titles than we care about
    let parts = byId.get(r.anilistId);
    if (!parts) byId.set(r.anilistId, (parts = []));
    parts.push(`${r.source}:${r.key}:${r.version}`);
  }
  const versions = new Map([...byId].map(([id, parts]) => [id, createHash('sha1').update(parts.sort().join('|')).digest('hex')]));

  const local = await db.select({ id: animeAnilink.anilistId, version: animeAnilink.sourceVersion }).from(animeAnilink);
  const have = new Map(local.map((r) => [r.id, r.version]));
  const wanted = [...versions.keys()].filter((id) => have.get(id) !== versions.get(id));
  const result: LinkResult = { linked: versions.size, written: 0, removed: 0 };

  for (let i = 0; i < wanted.length; i += BATCH) {
    const grouped = new Map<number, AnilinkRecord[]>();
    for (const record of await anilink.fetchRecords(wanted.slice(i, i + BATCH))) {
      const group = grouped.get(record.anilistId);
      if (group) group.push(record);
      else grouped.set(record.anilistId, [record]);
    }
    const rows = [...grouped].map(([id, records]) => ({
      orinkuId: ours.get(id)!, anilistId: id, ...mergeRecords(records), sourceVersion: versions.get(id)!, updatedAt: new Date()
    }));
    if (rows.length === 0) continue;
    const set = Object.fromEntries(
      ['mappings', 'episodes', 'artworks', 'trailers', 'source_version', 'updated_at'].map((c) => [
        c.replace(/_(\w)/g, (_, x: string) => x.toUpperCase()),
        dsql.raw(`excluded.${c}`)
      ])
    );
    await db.insert(animeAnilink).values(rows).onConflictDoUpdate({ target: animeAnilink.orinkuId, set });
    result.written += rows.length;
    log(`[anilink] ${result.written}/${wanted.length} titles written`);
  }

  const alive = new Set(all.map((r) => r.anilistId));
  const gone = local.filter((r) => !alive.has(r.id));
  if (gone.length > 0 && suspicious(all.length, gone.length, local.length)) {
    log(`[anilink] not removing ${gone.length} of ${local.length} records; check AniLink`);
  } else if (gone.length > 0) {
    await db.delete(animeAnilink).where(inArray(animeAnilink.anilistId, gone.map((g) => g.id)));
    result.removed = gone.length;
  }
  return result;
}
