import { Hono } from 'hono';
import * as anilink from '../adapters/anilink.js';
import * as indexer from '../adapters/indexer.js';
import { metaSql } from '../db/clients.js';

export const health = new Hono();

async function probe(name: string, fn: () => Promise<unknown>): Promise<'ok' | 'error'> {
  try {
    await Promise.race([fn(), new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000))]);
    return 'ok';
  } catch (error) {
    console.error(`[health] ${name}: ${(error as Error).message}`);
    return 'error';
  }
}

/** Liveness only: no database is touched, so it is cheap to ping (keep-alive). */
health.get('/live', (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ status: 'ok', uptime: Math.round(process.uptime()) });
});

/** Checks each of the three servers separately. Details go to the log, never to the response. */
health.get('/', async (c) => {
  const [meta, indexerStatus, anilinkStatus] = await Promise.all([
    probe('meta', () => metaSql`SELECT 1`),
    probe('indexer', indexer.checkSchema),
    probe('anilink', anilink.checkSchema)
  ]);

  let cards: number | null = null;
  let lastSync: unknown = null;
  if (meta === 'ok') {
    try {
      cards = Number((await metaSql<{ n: string }[]>`SELECT count(*)::text AS n FROM title_card`)[0]?.n ?? 0);
      const state = await metaSql`SELECT last_finished_at, last_result FROM sync_state WHERE key = 'cards'`;
      lastSync = state[0] ? { finishedAt: state[0].last_finished_at, result: state[0].last_result } : null;
    } catch {
      /* tables not created yet */
    }
  }

  const status = meta !== 'ok' ? 'down' : indexerStatus === 'ok' && anilinkStatus === 'ok' ? 'ok' : 'degraded';
  return c.json({ status, meta, indexer: indexerStatus, anilink: anilinkStatus, cards, lastSync }, status === 'down' ? 503 : 200);
});
