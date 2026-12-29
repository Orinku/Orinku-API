/**
 * Sub and dub episode counts: the AniSchedule feeds -> our `episode_count` table.
 * Each feed lists recently aired episodes, one entry per episode, and drops old ones. The adult feed is subbed episodes of adult titles, so it is stored as `sub`. We keep, per title,
 * the highest episode number ever seen, raise it when a feed shows a higher one, and never delete anything.
 * The same download also feeds the schedule history: every episode in it that is inside the retention period is recorded as an `episode-feed` claim (src/sync/schedule.ts).
 */
import { Config } from '../config.js';
import { metaSql } from '../db/clients.js';
import { parseAiredFeed } from '../schedule/feeds.js';
import { acquireLease, releaseLease } from './lease.js';
import { recordAired } from './schedule.js';

type Kind = 'sub' | 'dub';
export type FeedResult = { skipped?: string; changed?: boolean; titles?: number; raised?: number; badEntries?: number; etag?: string; error?: string; scheduled?: boolean; scheduleError?: string; recorded?: number };
export type CountResult = { skipped?: string; sub?: FeedResult; dub?: FeedResult; adult?: FeedResult; ms: number };
type Top = { id: number; aired: number; airedAt: string | null };

const KEY = 'episode-counts';
const BATCH = 2000;

/** The highest episode per AniList id. Entries that are not usable are counted and skipped. */
export function highestPerTitle(text: string): { tops: Top[]; bad: number } {
  const feed: unknown = JSON.parse(text);
  if (!Array.isArray(feed) || feed.length === 0) throw new Error('feed is not a non-empty list');
  const best = new Map<number, Top>();
  let bad = 0;
  for (const entry of feed as any[]) {
    const id = entry?.id, aired = entry?.episode?.aired, at = entry?.episode?.airedAt;
    if (!Number.isInteger(id) || id < 1 || !Number.isInteger(aired) || aired < 0 || aired > 100_000) { bad++; continue; }
    const airedAt = typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : null;
    const old = best.get(id);
    if (!old || aired > old.aired) best.set(id, { id, aired, airedAt });
  }
  if (bad > feed.length * 0.05) throw new Error(`${bad} of ${feed.length} entries could not be read: the feed format may have changed`);
  return { tops: [...best.values()], bad };
}

/** Inserts new titles and raises existing ones. A lower or equal number changes nothing, so nothing is rewritten needlessly. */
async function raise(kind: Kind, tops: Top[]): Promise<number> {
  let raised = 0;
  for (let i = 0; i < tops.length; i += BATCH) {
    const batch = tops.slice(i, i + BATCH).map((t) => ({ anilist_id: t.id, kind, aired: t.aired, aired_at: t.airedAt }));
    const rows = await metaSql`
      INSERT INTO episode_count ${metaSql(batch)}
      ON CONFLICT (anilist_id, kind) DO UPDATE
        SET aired = EXCLUDED.aired, aired_at = EXCLUDED.aired_at, updated_at = now()
        WHERE EXCLUDED.aired > episode_count.aired
      RETURNING 1`;
    raised += rows.length;
  }
  return raised;
}

async function syncFeed(kind: Kind, url: string, previous: FeedResult | undefined, log: (m: string) => void, adult = false): Promise<FeedResult> {
  try {
    const history = Config.schedule.enabled;
    // A feed already counted by an older version was never recorded as history, so its ETag is only trusted once it has been.
    const etag = previous?.etag && (!history || previous.scheduled) ? previous.etag : undefined;
    const res = await fetch(url, { headers: etag ? { 'If-None-Match': etag } : {}, signal: AbortSignal.timeout(60_000) });
    if (res.status === 304) return { ...previous, changed: false, raised: 0, skipped: 'unchanged' };
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
    const text = await res.text();
    const { tops, bad } = highestPerTitle(text);
    const raised = await raise(kind, tops);
    if (raised > 0) log(`[episode-counts] ${kind} (${url.split('/').pop()}): ${raised} of ${tops.length} titles added or raised`);
    const out: FeedResult = { changed: true, titles: tops.length, raised, badEntries: bad, etag: res.headers.get('etag') ?? undefined };
    if (history) {
      // A problem with the history must not undo the counts: it only means this feed is downloaded again next time.
      try {
        out.recorded = await recordAired(kind, parseAiredFeed(text, Config.schedule.retentionDays).claims, adult);
        out.scheduled = true;
      } catch (error) {
        out.scheduleError = (error as Error).message;
        log(`[episode-counts] ${kind} (${url.split('/').pop()}) history: ${out.scheduleError}`);
      }
    }
    return out;
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function syncEpisodeCounts(log: (m: string) => void = console.log): Promise<CountResult> {
  const started = Date.now();
  let leased = false;
  const result: CountResult = { ms: 0 };
  try {
    leased = await acquireLease(KEY, 20);
    if (!leased) return { skipped: 'another instance is running it', ms: 0 };
    const [state] = await metaSql<{ result: CountResult | null }[]>`SELECT last_result AS result FROM sync_state WHERE key = ${KEY}`;
    // One feed failing must not stop the other.
    result.sub = await syncFeed('sub', Config.episodeCounts.subUrl, state?.result?.sub, log);
    result.dub = await syncFeed('dub', Config.episodeCounts.dubUrl, state?.result?.dub, log);
    result.adult = await syncFeed('sub', Config.episodeCounts.adultUrl, state?.result?.adult, log, true);
    return result;
  } finally {
    result.ms = Date.now() - started;
    if (leased) await releaseLease(KEY, result).catch((e) => log(`[episode-counts] could not release lease: ${(e as Error).message}`));
  }
}
