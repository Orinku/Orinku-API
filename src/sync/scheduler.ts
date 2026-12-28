import { Config } from '../config.js';
import { runSync } from './sync.js';
import { syncEpisodeCounts } from './episodecounts.js';
import { syncSkipTimes } from './skiptimes.js';

/** Runs the sync shortly after boot and then on an interval. Safe with several instances (lease). */
export function startScheduler(): void {
  startCatalogSync();
  startEpisodeCounts();
  startSkipTimes();
}

function startCatalogSync(): void {
  if (!Config.sync.enabled) {
    console.log('[sync] scheduler disabled (SYNC_ENABLED=false)');
    return;
  }
  const tick = async () => {
    try {
      const result = await runSync();
      console.log('[sync] done', result);
    } catch (error) {
      console.error('[sync] failed:', (error as Error).message);
    }
  };
  setTimeout(tick, 3000);
  setInterval(tick, Config.sync.intervalMinutes * 60_000);
}

/** Intro/outro times: once at boot (skipped if checked recently), then every SKIP_TIMES_INTERVAL_HOURS. */
function startSkipTimes(): void {
  if (!Config.skipTimes.enabled) {
    console.log('[skip-times] disabled (SKIP_TIMES_ENABLED=false)');
    return;
  }
  const tick = (onlyIfDue: boolean) => async () => {
    try {
      const result = await syncSkipTimes(console.log, onlyIfDue);
      if (result.error) console.error('[skip-times] failed:', result.error);
      else console.log('[skip-times] done', result);
    } catch (error) {
      console.error('[skip-times] failed:', (error as Error).message);
    }
  };
  setTimeout(tick(true), 10_000);
  setInterval(tick(false), Config.skipTimes.intervalHours * 3_600_000);
}

/** Sub and dub episode counts: shortly after boot, then every EPISODE_COUNTS_INTERVAL_MINUTES. */
function startEpisodeCounts(): void {
  if (!Config.episodeCounts.enabled) {
    console.log('[episode-counts] disabled (EPISODE_COUNTS_ENABLED=false)');
    return;
  }
  const tick = async () => {
    try {
      const result = await syncEpisodeCounts();
      const failed = [result.sub?.error && `sub: ${result.sub.error}`, result.dub?.error && `dub: ${result.dub.error}`, result.adult?.error && `adult: ${result.adult.error}`].filter(Boolean);
      if (failed.length) console.error('[episode-counts] failed:', failed.join('; '));
    } catch (error) {
      console.error('[episode-counts] failed:', (error as Error).message);
    }
  };
  setTimeout(tick, 8_000);
  setInterval(tick, Config.episodeCounts.intervalMinutes * 60_000);
}
