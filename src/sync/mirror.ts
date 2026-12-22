import { and, eq, inArray } from 'drizzle-orm';
import * as anilink from '../adapters/anilink.js';
import { db } from '../db/clients.js';
import { anilinkDoc } from '../db/schema.js';

export type MirrorResult = { total: number; copied: number; removed: number; failed?: string };

const BATCH = 200;
const idOf = (d: { source: string; key: string }) => `${d.source}:${d.key}`;

/**
 * Makes `anilink_doc` match AniLink. Only new or changed records are downloaded.
 * It compares every record's version instead of keeping a "since" cursor, so a late
 * commit or a swapped AniLink database cannot leave old data behind.
 */
export async function mirrorAnilink(log: (message: string) => void = console.log): Promise<MirrorResult> {
  const remote = await anilink.listVersions();
  const local = await db
    .select({ source: anilinkDoc.source, key: anilinkDoc.sourceKey, anilistId: anilinkDoc.anilistId, version: anilinkDoc.version })
    .from(anilinkDoc);
  const have = new Map(local.map((d) => [idOf(d), d]));

  const wanted = remote.filter((r) => {
    const old = have.get(idOf(r));
    return !old || old.version !== r.version || old.anilistId !== r.anilistId;
  });

  let copied = 0;
  for (const source of ['anidb', 'catalog'] as const) {
    const list = wanted.filter((w) => w.source === source);
    for (let i = 0; i < list.length; i += BATCH) {
      const meta = new Map(list.slice(i, i + BATCH).map((w) => [w.key, w]));
      for (const doc of await anilink.fetchDocs(source, [...meta.keys()])) {
        const { anilistId, version } = meta.get(doc.key)!;
        const values = { anilistId, version, data: doc.data, syncedAt: new Date() };
        await db
          .insert(anilinkDoc)
          .values({ source, sourceKey: doc.key, ...values })
          .onConflictDoUpdate({ target: [anilinkDoc.source, anilinkDoc.sourceKey], set: values });
        copied++;
      }
      log(`[mirror] ${copied}/${wanted.length} records copied`);
    }
  }

  const alive = new Set(remote.map(idOf));
  const gone = local.filter((d) => !alive.has(idOf(d)));
  // Never empty the copy because AniLink looks wrong (empty, or a fresh database still filling up).
  if (remote.length === 0 || (gone.length > 100 && gone.length > local.length * 0.3)) {
    if (gone.length > 0) log(`[mirror] not removing ${gone.length} of ${local.length} records; check AniLink`);
    return { total: remote.length, copied, removed: 0 };
  }
  for (const source of ['anidb', 'catalog'] as const) {
    const keys = gone.filter((d) => d.source === source).map((d) => d.key);
    for (let i = 0; i < keys.length; i += BATCH) {
      await db.delete(anilinkDoc).where(and(eq(anilinkDoc.source, source), inArray(anilinkDoc.sourceKey, keys.slice(i, i + BATCH))));
    }
  }
  return { total: remote.length, copied, removed: gone.length };
}
