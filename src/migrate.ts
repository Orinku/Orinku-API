import { closeAll } from './db/clients.js';
import { runMigrations } from './db/migrate.js';

try {
  await runMigrations();
  console.log('Meta database is up to date.');
} catch (error) {
  console.error('Migration failed:', error);
  process.exitCode = 1;
} finally {
  await closeAll();
}
