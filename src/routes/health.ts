import { Hono } from 'hono';
import * as anilink from '../adapters/anilink.js';
import * as indexer from '../adapters/indexer.js';
import { metaSql } from '../db/clients.js';

export const health = new Hono();

// A database that has been idle has to reconnect (TLS, sometimes across regions), which can take a few seconds.
const PROBE_TIMEOUT_MS = 8000;

type Check = { status: 'ok' | 'error'; ms: number; reason?: string };

/** A short, safe label for what went wrong. Host names and passwords never reach the response. */
function reasonOf(error: unknown): string {
  const e = error as { code?: string; message?: string };
  if (e?.message === 'timeout') return 'timeout';
  switch (e?.code) {
    case 'ECONNREFUSED':
    case 'ENOTFOUND':
    case 'ETIMEDOUT':
    case 'EHOSTUNREACH':
    case 'ECONNRESET':
    case 'CONNECT_TIMEOUT':
      return 'unreachable';
    case '28P01':
    case '28000':
      return 'login_failed';
    case '42501':
      return 'no_permission';
    case '42P01':
    case '42703':
      return 'schema_mismatch';
    default:
      return 'error';
  }
}

async function probe(name: string, fn: () => Promise<unknown>): Promise<Check> {
  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), PROBE_TIMEOUT_MS);
      })
    ]);
    return { status: 'ok', ms: Date.now() - started };
  } catch (error) {
    const reason = reasonOf(error);
    console.error(`[health] ${name}: ${reason}: ${(error as Error).message}`);
    return { status: 'error', ms: Date.now() - started, reason };
  } finally {
    clearTimeout(timer);
  }
}

/** Liveness only: no database is touched, so it is cheap to ping (keep-alive). */
health.get('/live', (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ status: 'ok', uptime: Math.round(process.uptime()) });
});

/** Checks each of the three servers separately. Details go to the log, never to the response. */
health.get('/', async (c) => {
  const [metaCheck, indexerCheck, anilinkCheck] = await Promise.all([
    probe('meta', () => metaSql`SELECT 1`),
    probe('indexer', indexer.checkSchema),
    probe('anilink', anilink.checkSchema)
  ]);

  let counts: unknown = null;
  let lastSync: unknown = null;
  if (metaCheck.status === 'ok') {
    try {
      [counts] = await metaSql`SELECT (SELECT count(*)::int FROM anime WHERE removed_at IS NULL) AS anime,
                                      (SELECT count(*)::int FROM anime_anilink) AS linked`;
      const state = await metaSql`SELECT last_finished_at, last_result FROM sync_state WHERE key = 'spine'`;
      lastSync = state[0] ? { finishedAt: state[0].last_finished_at, result: state[0].last_result } : null;
    } catch {
      /* tables not created yet */
    }
  }

  const status =
    metaCheck.status !== 'ok' ? 'down' : indexerCheck.status === 'ok' && anilinkCheck.status === 'ok' ? 'ok' : 'degraded';
  c.header('Cache-Control', 'no-store');
  return c.json(
    {
      status,
      meta: metaCheck.status,
      indexer: indexerCheck.status,
      anilink: anilinkCheck.status,
      checks: { meta: metaCheck, indexer: indexerCheck, anilink: anilinkCheck },
      counts,
      lastSync
    },
    status === 'down' ? 503 : 200
  );
});
