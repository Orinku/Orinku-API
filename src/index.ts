import { serve } from '@hono/node-server';
import * as anilink from './adapters/anilink.js';
import * as indexer from './adapters/indexer.js';
import { app } from './app.js';
import { Config } from './config.js';
import { closeAll } from './db/clients.js';
import { runMigrations } from './db/migrate.js';
import { startScheduler } from './sync/scheduler.js';

if (Config.migrateOnStart) await runMigrations();

// A source being down or having changed shape must not stop the site from serving cached cards.
for (const [name, adapter] of [['indexer', indexer], ['anilink', anilink]] as const) {
  adapter.checkSchema().then(
    () => console.log(`[boot] ${name} database reachable and schema looks right`),
    (error: Error) => console.error(`[boot] ${name} database problem: ${error.message}`)
  );
}

const server = serve({ fetch: app.fetch, port: Config.port }, (info) => {
  console.log(`orinku-meta listening on :${info.port}`);
});
startScheduler();

const shutdown = () => {
  server.close();
  closeAll().finally(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
