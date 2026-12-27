/** Intro/outro times: the Ani-Skip CSV -> our `skip_time` table. Checked daily; an unchanged file is skipped via its ETag. */
import { Config } from '../config.js';
import { metaSql } from '../db/clients.js';
import { acquireLease, releaseLease } from './lease.js';

export type SkipResult = { skipped?: string; changed?: boolean; titles?: number; rows?: number; badLines?: number; etag?: string; error?: string; ms: number };
type Row = { malId: number; episode: number; kind: 'op' | 'ed'; start: number; end: number; length: number | null; provider: string; votes: number; submitted: string | null };

const KEY = 'skip-times';
const HEADER = 'anime_id,episode_number,provider_name,skip_type,votes,start_time,end_time,episode_length,submit_date';
const BATCH = 2000;

/** The better of two submissions: more votes, then the newer one. */
const better = (a: Row, b: Row) => a.votes !== b.votes ? a.votes > b.votes : (a.submitted ?? '') > (b.submitted ?? '');

/**
 * Keeps one op and one ed per MAL id and episode. recap and mixed-* rows are ignored, and so are
 * submissions with negative votes (downvoted) or impossible times.
 */
export function parseSkipTimes(text: string): { rows: Row[]; titles: number; badLines: number } {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, '')).filter(Boolean);
  if (lines[0]?.replace(/^\uFEFF/, '') !== HEADER) throw new Error(`unexpected CSV header: ${lines[0]?.slice(0, 120)}`);
  const best = new Map<string, Row>();
  let bad = 0;
  for (const line of lines.slice(1)) {
    const f = line.split(',');
    if (f.length !== 9) { bad++; continue; }
    const [mal, ep, provider, type, votes, start, end, length, date] = f as [string, string, string, string, string, string, string, string, string];
    if (type !== 'op' && type !== 'ed') continue;
    const row: Row = { malId: Number(mal), episode: Number(ep), kind: type, start: Number(start), end: Number(end), length: Number(length) > 0 ? Number(length) : null, provider, votes: Number(votes), submitted: date || null };
    if (!Number.isInteger(row.malId) || row.malId < 1 || !Number.isFinite(row.episode) || row.episode < 0 || row.episode > 99999 ||
        !Number.isFinite(row.start) || !Number.isFinite(row.end) || row.start < 0 || row.end <= row.start || !Number.isInteger(row.votes)) { bad++; continue; }
    if (row.votes < 0) continue;
    const key = `${row.malId}|${row.episode}|${row.kind}`;
    const old = best.get(key);
    if (!old || better(row, old)) best.set(key, row);
  }
  if (bad > lines.length * 0.05) throw new Error(`${bad} of ${lines.length} lines could not be read: the file format may have changed`);
  const rows = [...best.values()];
  return { rows, titles: new Set(rows.map((r) => r.malId)).size, badLines: bad };
}

async function replaceAll(rows: Row[]): Promise<void> {
  await metaSql.begin(async (tx) => {
    await tx`DELETE FROM skip_time`;
    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH).map((r) => ({
        mal_id: r.malId, episode: r.episode, kind: r.kind, start_time: r.start, end_time: r.end,
        episode_length: r.length, provider: r.provider, votes: r.votes, submitted_at: r.submitted
      }));
      await tx`INSERT INTO skip_time ${tx(batch)}`;
    }
  });
}

/** `onlyIfDue` is for boot: a restart does not re-check a file that was checked a few hours ago. */
export async function syncSkipTimes(log: (m: string) => void = console.log, onlyIfDue = false): Promise<SkipResult> {
  const started = Date.now();
  const result: SkipResult = { ms: 0 };
  let leased = false;
  try {
    leased = await acquireLease(KEY, 30);
    if (!leased) return { skipped: 'another instance is running it', ms: 0 };
    const [state] = await metaSql<{ at: Date | string | null; result: SkipResult | null }[]>`
      SELECT last_finished_at AS at, last_result AS result FROM sync_state WHERE key = ${KEY}`;
    const previous = state?.result && !state.result.error ? state.result : null;
    if (onlyIfDue && previous && state?.at && Date.now() - new Date(state.at).getTime() < Config.skipTimes.intervalHours * 3_600_000 * 0.9) {
      return { ...previous, changed: false, skipped: 'checked recently', ms: 0 };
    }
    const res = await fetch(Config.skipTimes.url, {
      headers: previous?.etag ? { 'If-None-Match': previous.etag } : {}, signal: AbortSignal.timeout(120_000)
    });
    if (res.status === 304) {
      Object.assign(result, previous, { skipped: 'unchanged', changed: false });
      return result;
    }
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
    const { rows, titles, badLines } = parseSkipTimes(await res.text());
    const [now] = await metaSql<{ n: number }[]>`SELECT count(*)::int AS n FROM skip_time`;
    // Same safety as the catalog sync: never replace good data with a file that suddenly looks empty or much smaller.
    if (rows.length === 0 || (now!.n > 1000 && rows.length < now!.n * 0.5)) throw new Error(`file looks wrong (${rows.length} usable rows, we hold ${now!.n}); kept what we have`);
    await replaceAll(rows);
    Object.assign(result, { changed: true, titles, rows: rows.length, badLines, etag: res.headers.get('etag') ?? undefined });
    log(`[skip-times] ${rows.length} rows for ${titles} titles`);
    return result;
  } catch (error) {
    result.error = (error as Error).message;
    return result;
  } finally {
    result.ms = Date.now() - started;
    if (leased) await releaseLease(KEY, result).catch((e) => log(`[skip-times] could not release lease: ${(e as Error).message}`));
  }
}
