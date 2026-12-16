import { getTableColumns, inArray, lt, sql as dsql } from 'drizzle-orm';
import { Config } from '../config.js';
import { db, metaSql } from '../db/clients.js';
import { titleCard } from '../db/schema.js';
import * as anilink from '../adapters/anilink.js';
import * as indexer from '../adapters/indexer.js';
import { buildCard, pickArtworks, type PickedArt } from '../card.js';

export type SyncResult = {
  skipped?: string;
  seen: number;
  written: number;
  unchanged: number;
  pruned: number;
  anilinkBatchesFailed: number;
  ms: number;
};

const LEASE_KEY = 'cards';
const LEASE_MINUTES = 60;
let runningHere = false;

/** A lease row in OUR database stops two instances (or a manual run + the scheduler) syncing at once. */
async function acquireLease(): Promise<boolean> {
  await metaSql`INSERT INTO sync_state (key) VALUES (${LEASE_KEY}) ON CONFLICT (key) DO NOTHING`;
  const rows = await metaSql`
    UPDATE sync_state
    SET locked_until = now() + make_interval(mins => ${LEASE_MINUTES}::int), last_started_at = now()
    WHERE key = ${LEASE_KEY} AND (locked_until IS NULL OR locked_until < now())
    RETURNING key`;
  return rows.length > 0;
}

async function releaseLease(result: SyncResult): Promise<void> {
  await metaSql`
    UPDATE sync_state
    SET locked_until = NULL, last_finished_at = now(), last_result = ${JSON.stringify(result)}::jsonb
    WHERE key = ${LEASE_KEY}`;
}

const columns = getTableColumns(titleCard);
// "On conflict, overwrite every column except the key with the incoming value".
const overwriteAll = Object.fromEntries(
  Object.entries(columns)
    .filter(([key]) => key !== 'anilistId')
    .map(([key, column]) => [key, dsql.raw(`excluded."${column.name}"`)])
);

/**
 * indexer DB  --(ids, AniList fields)-->  this service  <--(artworks for those ids)--  AniLink DB
 *                                              |
 *                                              v
 *                                       title_card (our DB)
 *
 * The two source databases are only ever queried separately: page through the
 * indexer by id, then ask AniLink about exactly those ids. That is what lets the
 * two live on different servers. Unchanged cards are not rewritten (hash compare).
 */
export async function runCardSync(log: (message: string) => void = console.log): Promise<SyncResult> {
  const empty: SyncResult = { seen: 0, written: 0, unchanged: 0, pruned: 0, anilinkBatchesFailed: 0, ms: 0 };
  if (runningHere) return { ...empty, skipped: 'already running in this process' };
  runningHere = true;
  const startedAt = new Date();
  let leased = false;
  const result: SyncResult = { ...empty };

  try {
    leased = await acquireLease();
    if (!leased) return { ...empty, skipped: 'another sync holds the lease' };

    let afterId = 0;
    for (;;) {
      const rows = await indexer.fetchCardRows(afterId, Config.sync.batchSize, {
        minPopularity: Config.sync.minPopularity,
        includeAdult: Config.includeAdult
      });
      if (rows.length === 0) break;
      afterId = rows[rows.length - 1]!.id;
      const ids = rows.map((r) => r.id);
      result.seen += rows.length;

      const existing = new Map(
        (
          await db
            .select({ id: titleCard.anilistId, hash: titleCard.hash, poster: titleCard.posterUrl, backdrop: titleCard.backdropUrl, logo: titleCard.logoUrl })
            .from(titleCard)
            .where(inArray(titleCard.anilistId, ids))
        ).map((r) => [r.id, r])
      );

      // If AniLink is down, keep the artwork we already have instead of wiping it.
      let artworks: Awaited<ReturnType<typeof anilink.fetchArtworks>> | null = null;
      try {
        artworks = await anilink.fetchArtworks(ids);
      } catch (error) {
        result.anilinkBatchesFailed++;
        log(`[sync] AniLink unavailable for a batch, keeping existing artwork: ${(error as Error).message}`);
      }

      const now = new Date();
      const changed: Array<ReturnType<typeof buildCard> & { syncedAt: Date; lastSeenAt: Date }> = [];
      const unchangedIds: number[] = [];
      for (const row of rows) {
        const old = existing.get(row.id);
        const art: PickedArt = artworks
          ? pickArtworks(artworks.get(row.id))
          : { poster: old?.poster ?? null, backdrop: old?.backdrop ?? null, logo: old?.logo ?? null };
        const card = buildCard(row, art);
        if (old && old.hash === card.hash) unchangedIds.push(row.id);
        else changed.push({ ...card, syncedAt: now, lastSeenAt: now });
      }

      if (changed.length > 0) {
        await db.insert(titleCard).values(changed).onConflictDoUpdate({ target: titleCard.anilistId, set: overwriteAll });
      }
      if (unchangedIds.length > 0) {
        await db.update(titleCard).set({ lastSeenAt: now }).where(inArray(titleCard.anilistId, unchangedIds));
      }
      result.written += changed.length;
      result.unchanged += unchangedIds.length;
      log(`[sync] ${result.seen} titles seen (${result.written} written)`);
    }

    // Prune cards that no longer qualify, but never on a suspicious run.
    const total = (await metaSql<{ n: string }[]>`SELECT count(*)::text AS n FROM title_card`)[0]?.n;
    const stale = (await metaSql<{ n: string }[]>`SELECT count(*)::text AS n FROM title_card WHERE last_seen_at < ${startedAt.toISOString()}::timestamptz`)[0]?.n;
    const totalN = Number(total ?? 0);
    const staleN = Number(stale ?? 0);
    if (result.seen === 0) {
      if (totalN > 0) log('[sync] indexer returned no titles; skipping prune');
    } else if (staleN > 100 && staleN > totalN * 0.3) {
      log(`[sync] refusing to prune ${staleN} of ${totalN} cards (more than 30%); check the indexer`);
    } else if (staleN > 0) {
      await db.delete(titleCard).where(lt(titleCard.lastSeenAt, startedAt));
      result.pruned = staleN;
    }
    return result;
  } finally {
    result.ms = Date.now() - startedAt.getTime();
    if (leased) await releaseLease(result).catch((e) => log(`[sync] could not release lease: ${(e as Error).message}`));
    runningHere = false;
  }
}
