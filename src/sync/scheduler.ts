import { Config } from '../config.js';
import { runCardSync } from './cards.js';

/** Runs the card sync shortly after boot and then on an interval. Safe with several instances (lease). */
export function startScheduler(): void {
  if (!Config.sync.enabled) {
    console.log('[sync] scheduler disabled (SYNC_ENABLED=false)');
    return;
  }
  const tick = async () => {
    try {
      const result = await runCardSync();
      console.log('[sync] done', result);
    } catch (error) {
      console.error('[sync] failed:', (error as Error).message);
    }
  };
  setTimeout(tick, 3000);
  setInterval(tick, Config.sync.intervalMinutes * 60_000);
}
