/** One sync run: stage 1 (indexer), then stage 2 (AniLink). */
import { metaSql } from '../db/clients.js';
import { syncAnilink, type LinkResult } from './anilink.js';
import { syncCatalog, type CatalogResult } from './catalog.js';

export type SyncResult = { skipped?: string; catalog?: CatalogResult; anilink?: LinkResult; error?: string; ms: number };

const LEASE_KEY = 'spine';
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

export async function runSync(log: (message: string) => void = console.log): Promise<SyncResult> {
  if (runningHere) return { skipped: 'already running in this process', ms: 0 };
  runningHere = true;
  const started = Date.now();
  const result: SyncResult = { ms: 0 };
  let leased = false;
  try {
    leased = await acquireLease();
    if (!leased) return { skipped: 'another sync holds the lease', ms: 0 };
    // Either source being down must not stop the other stage: what we already hold keeps being served.
    try {
      result.catalog = await syncCatalog(log);
    } catch (error) {
      result.error = `indexer: ${(error as Error).message}`;
      log(`[sync] ${result.error}`);
    }
    try {
      result.anilink = await syncAnilink(log);
    } catch (error) {
      result.anilink = { linked: 0, written: 0, removed: 0, failed: (error as Error).message };
      log(`[sync] anilink: ${(error as Error).message}`);
    }
    return result;
  } finally {
    result.ms = Date.now() - started;
    if (leased) await releaseLease(result).catch((e) => log(`[sync] could not release lease: ${(e as Error).message}`));
    runningHere = false;
  }
}
