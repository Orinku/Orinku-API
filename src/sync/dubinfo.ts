/**
 * MAL-Dubs dubInfo.json -> the `dub_info` table, keyed by MAL id (matched to titles through payload.idMal, like skip_time).
 * `dubbed` titles have an English dub, `incomplete` ones only part of one. The file lists nothing else, so no episode counts come from it.
 * The data is AGPL-3.0 (see the file's own _license); the source stays named in the README.
 */
import { Config } from '../config.js';
import { metaSql } from '../db/clients.js';
import { parseDubInfo } from '../schedule/feeds.js';
import { acquireLease, releaseLease } from './lease.js';

export type DubInfoResult = { skipped?: string; changed?: boolean; dubbed?: number; incomplete?: number; removed?: number; etag?: string; error?: string; ms: number };

const KEY = 'dub-info';
const BATCH = 2000;

export async function syncDubInfo(log: (m: string) => void = console.log): Promise<DubInfoResult> {
  const started = Date.now();
  let leased = false;
  const result: DubInfoResult = { ms: 0 };
  try {
    leased = await acquireLease(KEY, 10);
    if (!leased) return { skipped: 'another instance is running it', ms: 0 };
    const [state] = await metaSql<{ result: DubInfoResult | null }[]>`SELECT last_result AS result FROM sync_state WHERE key = ${KEY}`;
    const etag = state?.result?.etag;
    const res = await fetch(Config.dubInfo.url, { headers: etag ? { 'If-None-Match': etag } : {}, signal: AbortSignal.timeout(60_000) });
    if (res.status === 304) return Object.assign(result, { ...state!.result, changed: false, skipped: 'unchanged' });
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
    const { dubbed, incomplete } = parseDubInfo(await res.text());
    const [{ n: had }] = await metaSql<{ n: number }[]>`SELECT count(*)::int AS n FROM dub_info WHERE kind = 'dubbed'`;
    if (had > 0 && dubbed.length < had * 0.7) throw new Error(`dubInfo shrank from ${had} to ${dubbed.length} dubbed titles; keeping what we have`);
    const rows = [...dubbed.map((mal_id) => ({ mal_id, kind: 'dubbed' })), ...incomplete.map((mal_id) => ({ mal_id, kind: 'incomplete' }))];
    const removed = await metaSql.begin(async (tx) => {
      for (let i = 0; i < rows.length; i += BATCH) {
        await tx`INSERT INTO dub_info ${tx(rows.slice(i, i + BATCH), 'mal_id', 'kind')} ON CONFLICT (mal_id) DO UPDATE SET kind = EXCLUDED.kind WHERE dub_info.kind <> EXCLUDED.kind`;
      }
      const gone = await tx`DELETE FROM dub_info WHERE mal_id <> ALL(${tx.array([...dubbed, ...incomplete], 1007)}::int[]) RETURNING 1`;
      return gone.length;
    });
    if (removed > 0) log(`[dub-info] ${removed} titles no longer listed`);
    return Object.assign(result, { changed: true, dubbed: dubbed.length, incomplete: incomplete.length, removed, etag: res.headers.get('etag') ?? undefined });
  } catch (error) {
    result.error = (error as Error).message;
    return result;
  } finally {
    result.ms = Date.now() - started;
    if (leased) await releaseLease(KEY, result).catch((e) => log(`[dub-info] could not release lease: ${(e as Error).message}`));
  }
}
