import { every } from './timers.js';
import { Config } from '../config.js';
import { runSync } from './sync.js';
import { syncDubInfo } from './dubinfo.js';
import { syncEpisodeCounts } from './episodecounts.js';
import { resolveSchedule, syncSchedule } from './schedule.js';
import { syncSkipTimes } from './skiptimes.js';

/** Runs the sync shortly after boot and then on an interval. Safe with several instances (lease). */
export function startScheduler(): void {
  startCatalogSync();
  startEpisodeCounts();
  startSchedule();
  startDubInfo();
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
  every('catalog', tick, Config.sync.intervalMinutes * 60_000);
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
  every('skipTimes', tick(false), Config.skipTimes.intervalHours * 3_600_000);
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
      // New history was just recorded: fold it into the schedule now instead of at the next schedule run.
      if (Config.schedule.enabled && [result.sub, result.dub, result.adult].some((f) => f?.changed && f.recorded)) await resolveSchedule();
    } catch (error) {
      console.error('[episode-counts] failed:', (error as Error).message);
    }
  };
  setTimeout(tick, 8_000);
  every('episodeCounts', tick, Config.episodeCounts.intervalMinutes * 60_000);
}

/** The airing schedule: the sub and dub schedule feeds, AniList's next episodes, then one resolve. */
function startSchedule(): void {
  if (!Config.schedule.enabled) {
    console.log('[schedule] disabled (SCHEDULE_ENABLED=false)');
    return;
  }
  const tick = async () => {
    try {
      const result = await syncSchedule();
      if (result.skipped) return;
      const failed = [result.sub?.error && `sub: ${result.sub.error}`, result.dub?.error && `dub: ${result.dub.error}`].filter(Boolean);
      if (failed.length) console.error('[schedule] failed:', failed.join('; '));
    } catch (error) {
      console.error('[schedule] failed:', (error as Error).message);
    }
  };
  setTimeout(tick, 12_000); // after the first episode-counts run (8 s), so the history is already in
  every('schedule', tick, Config.schedule.intervalMinutes * 60_000);
}

/** MAL-Dubs dubInfo.json: shortly after boot, then on an interval. An unchanged file costs one tiny request. */
function startDubInfo(): void {
  if (!Config.dubInfo.enabled) {
    console.log('[dub-info] disabled (DUB_INFO_ENABLED=false)');
    return;
  }
  const tick = async () => {
    try {
      const result = await syncDubInfo();
      if (result.error) console.error('[dub-info] failed:', result.error);
    } catch (error) {
      console.error('[dub-info] failed:', (error as Error).message);
    }
  };
  setTimeout(tick, 6_000);
  every('dubInfo', tick, Config.dubInfo.intervalMinutes * 60_000);
}
