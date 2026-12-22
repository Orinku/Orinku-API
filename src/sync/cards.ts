import { getTableColumns, inArray, lt, sql as dsql } from 'drizzle-orm';
import { Config } from '../config.js';
import { db, metaSql } from '../db/clients.js';
import { titleCard } from '../db/schema.js';
import * as indexer from '../adapters/indexer.js';
import { assignSlugs, buildCard, makeSlug, pickArtworks, type IndexerCardRow, type PickedArt } from '../card.js';
import * as store from '../store.js';
import { mirrorAnilink, type MirrorResult } from './mirror.js';

export type SyncResult = {
  skipped?: string;
  seen: number;
  written: number;
  unchanged: number;
  slugged: number;
  pruned: number;
  mirror?: MirrorResult;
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
 * indexer DB  --(ids, AniList fields)-->  this service  <--(whole records, mirrored)--  AniLink DB
 *                                              |
 *                                              v
 *                                       title_card (our DB)
 *
 * The two source databases are only ever queried separately: AniLink is copied into
 * our database first, then the indexer is paged through by id. That is what lets the
 * two live on different servers. Unchanged cards are not rewritten (hash compare).
 */
async function takenSlugs(candidates: string[]): Promise<Set<string>> {
  if (candidates.length === 0) return new Set();
  const rows = await metaSql<{ slug: string }[]>`SELECT slug FROM title_card WHERE slug = ANY(${metaSql.array(candidates, 1009)}::text[])`; // 1009 = text[]
  return new Set(rows.map((r) => r.slug));
}

/** Slugs for titles that do not have one yet, checked against what is already in the table. */
async function newSlugs(rows: IndexerCardRow[]): Promise<Map<number, string>> {
  const items = rows.map((r) => ({ id: r.id, title: { english: r.title?.english, romaji: r.title?.romaji, native: r.title?.native } }));
  const taken = await takenSlugs(items.map((i) => makeSlug(i.title, i.id)));
  for (let round = 0; round < 4; round++) {
    const assigned = assignSlugs(items, taken);
    const clash = await takenSlugs([...assigned.values()]);
    if (clash.size === 0) return assigned;
    for (const slug of clash) taken.add(slug);
  }
  throw new Error('could not find free slugs for a batch');
}

export async function runCardSync(log: (message: string) => void = console.log): Promise<SyncResult> {
  const empty: SyncResult = { seen: 0, written: 0, unchanged: 0, slugged: 0, pruned: 0, ms: 0 };
  if (runningHere) return { ...empty, skipped: 'already running in this process' };
  runningHere = true;
  const startedAt = new Date();
  let leased = false;
  const result: SyncResult = { ...empty };

  try {
    leased = await acquireLease();
    if (!leased) return { ...empty, skipped: 'another sync holds the lease' };

    // AniLink first, so the cards below see the newest artwork. If it is down, the old copy stays.
    try {
      result.mirror = await mirrorAnilink(log);
    } catch (error) {
      result.mirror = { total: 0, copied: 0, removed: 0, failed: (error as Error).message };
      log(`[sync] AniLink unavailable, using the existing copy: ${(error as Error).message}`);
    }
    // An empty copy says nothing about artwork, so keep what the cards already have.
    const mirrored = await store.hasDocs();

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
            .select({ id: titleCard.anilistId, slug: titleCard.slug, hash: titleCard.hash, poster: titleCard.posterUrl, backdrop: titleCard.backdropUrl, logo: titleCard.logoUrl })
            .from(titleCard)
            .where(inArray(titleCard.anilistId, ids))
        ).map((r) => [r.id, r])
      );

      const artworks = mirrored ? await store.fetchArtworks(ids) : null;

      // A slug is given once and kept, even when the title is later renamed on AniList.
      const slugs = await newSlugs(rows.filter((r) => !existing.get(r.id)?.slug));
      const now = new Date();
      const changed: Array<ReturnType<typeof buildCard> & { slug: string | null; syncedAt: Date; lastSeenAt: Date }> = [];
      const unchangedIds: number[] = [];
      for (const row of rows) {
        const old = existing.get(row.id);
        const art: PickedArt = artworks
          ? pickArtworks(artworks.get(row.id))
          : { poster: old?.poster ?? null, backdrop: old?.backdrop ?? null, logo: old?.logo ?? null };
        const card = buildCard(row, art);
        if (old && old.hash === card.hash) unchangedIds.push(row.id);
        else changed.push({ ...card, slug: old?.slug ?? slugs.get(row.id) ?? null, syncedAt: now, lastSeenAt: now });
      }

      if (changed.length > 0) {
        await db.insert(titleCard).values(changed).onConflictDoUpdate({ target: titleCard.anilistId, set: overwriteAll });
      }
      if (unchangedIds.length > 0) {
        await db.update(titleCard).set({ lastSeenAt: now }).where(inArray(titleCard.anilistId, unchangedIds));
      }
      // Cards that were already up to date but predate slugs get theirs in one statement.
      const backfill = unchangedIds.filter((id) => slugs.has(id));
      if (backfill.length > 0) {
        await metaSql`
          UPDATE title_card AS t SET slug = v.slug
          FROM unnest(${metaSql.array(backfill, 1007)}::int[], ${metaSql.array(backfill.map((id) => slugs.get(id)!), 1009)}::text[]) AS v(id, slug)
          WHERE t.anilist_id = v.id AND t.slug IS NULL`;
      }
      result.slugged += slugs.size;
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
