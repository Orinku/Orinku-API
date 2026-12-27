/** One sync run: stage 1 (indexer), then stage 2 (AniLink). */
import { syncAnilink, type LinkResult } from './anilink.js';
import { syncCatalog, type CatalogResult } from './catalog.js';
import { acquireLease, releaseLease } from './lease.js';

export type SyncResult = { skipped?: string; catalog?: CatalogResult; anilink?: LinkResult; error?: string; ms: number };

const LEASE_KEY = 'spine';
const LEASE_MINUTES = 60;
let runningHere = false;

export async function runSync(log: (message: string) => void = console.log): Promise<SyncResult> {
  if (runningHere) return { skipped: 'already running in this process', ms: 0 };
  runningHere = true;
  const started = Date.now();
  const result: SyncResult = { ms: 0 };
  let leased = false;
  try {
    leased = await acquireLease(LEASE_KEY, LEASE_MINUTES);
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
    if (leased) await releaseLease(LEASE_KEY, result).catch((e) => log(`[sync] could not release lease: ${(e as Error).message}`));
    runningHere = false;
  }
}
