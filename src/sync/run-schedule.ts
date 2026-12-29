/** Runs the schedule jobs once, by hand: `npm run sync:schedule`. Same code as the scheduler, in the order that makes sense on an empty database. */
import { closeAll } from '../db/clients.js';
import { runMigrations } from '../db/migrate.js';
import { syncDubInfo } from './dubinfo.js';
import { syncEpisodeCounts } from './episodecounts.js';
import { syncSchedule } from './schedule.js';

try {
  await runMigrations();
  console.log('dub info:', await syncDubInfo());
  console.log('episode feeds:', await syncEpisodeCounts());
  console.log('schedule:', JSON.stringify(await syncSchedule()));
} catch (error) {
  console.error('Schedule sync failed:', error);
  process.exitCode = 1;
} finally {
  await closeAll();
}
