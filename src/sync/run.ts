import { closeAll } from '../db/clients.js';
import { runMigrations } from '../db/migrate.js';
import { runSync } from './sync.js';

try {
  await runMigrations();
  const result = await runSync();
  console.log('Sync finished:', result);
} catch (error) {
  console.error('Sync failed:', error);
  process.exitCode = 1;
} finally {
  await closeAll();
}
