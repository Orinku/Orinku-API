import { closeAll } from '../db/clients.js';
import { runMigrations } from '../db/migrate.js';
import { runCardSync } from './cards.js';

try {
  await runMigrations();
  const result = await runCardSync();
  console.log('Sync finished:', result);
} catch (error) {
  console.error('Sync failed:', error);
  process.exitCode = 1;
} finally {
  await closeAll();
}
