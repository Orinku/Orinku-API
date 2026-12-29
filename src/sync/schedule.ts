/**
 * The airing schedule: every source is stored as CLAIMS (schedule_claim) and one resolver turns them into one ENTRY per title, sub or dub,
 * and episode (schedule_entry), which the routes read. How the sources are weighed is in src/schedule/resolve.ts.
 *
 *   feed          the AniSchedule sub and dub SCHEDULES, downloaded here (only when their ETag changed)
 *   episode-feed  the AniSchedule EPISODE feeds, recorded from src/sync/episodecounts.ts while it already has them in hand
 *   anilist       our own catalog's nextAiringEpisode, read straight from the anime table (sub only: it is the Japanese broadcast time)
 */
import type { TransactionSql } from 'postgres';
import { Config } from '../config.js';
import { metaSql } from '../db/clients.js';
import { iso, toDate } from '../db/time.js';
import { parseScheduleFeed, type AiredClaim, type ScheduleClaim } from '../schedule/feeds.js';
import { resolve, sameEntry, type Claim, type Entry, type Source } from '../schedule/resolve.js';
import { acquireLease, releaseLease } from './lease.js';

type Type = 'sub' | 'dub';
export type ScheduleFeedResult = { skipped?: string; changed?: boolean; titles?: number; episodes?: number; bad?: number; withdrawn?: number; withdrawSkipped?: number; etag?: string; error?: string };
export type ResolveResult = { skipped?: string; claims?: number; entries?: number; written?: number; deleted?: number; pruned?: number };
export type ScheduleResult = { skipped?: string; sub?: ScheduleFeedResult; dub?: ScheduleFeedResult; anilist?: { written: number; withdrawn: number; withdrawSkipped?: number }; resolved?: ResolveResult; ms: number };

const KEY = 'schedule';
const RESOLVE_KEY = 'schedule-resolve';
const BATCH = 2000;
const COLUMNS = ['anilist_id', 'type', 'episode', 'source', 'airing_at', 'known_airing_at', 'first_airing_at', 'delayed', 'time_known'] as const;

type Tx = TransactionSql<{}>;
type ClaimRow = { anilist_id: number; type: Type; episode: number; source: Source; airing_at: Date | null; known_airing_at: Date | null; first_airing_at: Date | null; delayed: boolean; time_known: boolean };

/** Never act on a source that suddenly disagrees with most of what we hold (a truncated file, a wrong branch). */
export const tooMuchGone = (gone: number, live: number) => gone > 30 && gone > live * 0.3;

/**
 * Inserts claims or updates them. `changed_at` moves only when the time or the delayed flag really differs from what we held, and a claim that
 * was withdrawn comes back. `first_airing_at` is set once and never again: it is the episode's original time.
 */
async function upsertClaims(tx: Tx, rows: ClaimRow[]): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    await tx`
      INSERT INTO schedule_claim ${tx(
        rows.slice(i, i + BATCH).map((r) => ({ ...r, airing_at: iso(r.airing_at), known_airing_at: iso(r.known_airing_at), first_airing_at: iso(r.first_airing_at) })),
        ...COLUMNS
      )}
      ON CONFLICT (anilist_id, type, episode, source) DO UPDATE SET
        airing_at = EXCLUDED.airing_at,
        known_airing_at = COALESCE(EXCLUDED.airing_at, schedule_claim.known_airing_at),
        first_airing_at = COALESCE(schedule_claim.first_airing_at, EXCLUDED.airing_at),
        delayed = EXCLUDED.delayed,
        time_known = EXCLUDED.time_known,
        changed_at = CASE WHEN schedule_claim.airing_at IS DISTINCT FROM EXCLUDED.airing_at OR schedule_claim.delayed IS DISTINCT FROM EXCLUDED.delayed
                          THEN now() ELSE schedule_claim.changed_at END,
        last_seen_at = now(),
        withdrawn_at = NULL`;
  }
}

/** A schedule feed: every claim it lists is stored, and a not-yet-aired claim it no longer lists is withdrawn. One transaction, so a feed is applied whole or not at all. */
async function ingestFeed(type: Type, claims: ScheduleClaim[]): Promise<{ withdrawn: number; skipped: number }> {
  const rows: ClaimRow[] = claims.map((c) => ({
    anilist_id: c.anilistId, type, episode: c.episode, source: 'feed', airing_at: c.airingAt, known_airing_at: c.airingAt, first_airing_at: c.airingAt, delayed: c.delayed, time_known: true
  }));
  return metaSql.begin(async (tx) => {
    await upsertClaims(tx, rows);
    // Inside the transaction now() is one value, so "last_seen_at < now()" is exactly the claims this feed did not list. Past episodes are history, not withdrawn.
    const [{ gone }] = await tx<{ gone: number }[]>`
      SELECT count(*)::int AS gone FROM schedule_claim
      WHERE source = 'feed' AND type = ${type} AND withdrawn_at IS NULL AND last_seen_at < now() AND (known_airing_at IS NULL OR known_airing_at > now())`;
    const [{ live }] = await tx<{ live: number }[]>`
      SELECT count(*)::int AS live FROM schedule_claim
      WHERE source = 'feed' AND type = ${type} AND withdrawn_at IS NULL AND (known_airing_at IS NULL OR known_airing_at > now())`;
    if (gone === 0) return { withdrawn: 0, skipped: 0 };
    if (tooMuchGone(gone, live)) return { withdrawn: 0, skipped: gone };
    await tx`
      UPDATE schedule_claim SET withdrawn_at = now()
      WHERE source = 'feed' AND type = ${type} AND withdrawn_at IS NULL AND last_seen_at < now() AND (known_airing_at IS NULL OR known_airing_at > now())`;
    return { withdrawn: gone, skipped: 0 };
  });
}

/** Called by the episode-feed sync: what really aired. Never withdrawn: it is history. Adult release dates carry no real time (see below). */
export async function recordAired(type: Type, claims: AiredClaim[], adult: boolean): Promise<number> {
  if (claims.length === 0) return 0;
  const rows: ClaimRow[] = claims.map((c) => ({
    anilist_id: c.anilistId, type, episode: c.episode, source: 'episode-feed', airing_at: c.airedAt, known_airing_at: c.airedAt, first_airing_at: c.airedAt, delayed: false,
    // The adult feed dates its releases at exactly 15:00 UTC, which is midnight in Japan: a release DAY, not a time of day.
    time_known: !(adult && c.airedAt.toISOString().slice(11, 19) === '15:00:00')
  }));
  await metaSql.begin((tx) => upsertClaims(tx, rows));
  return rows.length;
}

/** The catalog's next episode, as sub claims. Only rows that changed are written, and an episode AniList moved away from before it aired is withdrawn. */
async function syncAnilistClaims(): Promise<{ written: number; withdrawn: number; withdrawSkipped?: number }> {
  return metaSql.begin(async (tx) => {
    const written = await tx`
      INSERT INTO schedule_claim (anilist_id, type, episode, source, airing_at, known_airing_at, first_airing_at, delayed, time_known)
      SELECT s.anilist_id, 'sub', s.episode, 'anilist', s.t, s.t, s.t, false, true
      FROM (
        SELECT anilist_id, (payload#>>'{nextAiringEpisode,episode}')::int AS episode, to_timestamp((payload#>>'{nextAiringEpisode,airingAt}')::bigint) AS t
        FROM anime
        WHERE removed_at IS NULL
          AND payload#>>'{nextAiringEpisode,episode}' ~ '^[0-9]{1,6}$' AND payload#>>'{nextAiringEpisode,airingAt}' ~ '^[0-9]{1,11}$'
      ) s
      WHERE s.t > now() - interval '1 day' AND s.t < now() + interval '2 years'
      ON CONFLICT (anilist_id, type, episode, source) DO UPDATE SET
        airing_at = EXCLUDED.airing_at,
        known_airing_at = EXCLUDED.airing_at,
        first_airing_at = COALESCE(schedule_claim.first_airing_at, EXCLUDED.airing_at),
        changed_at = CASE WHEN schedule_claim.airing_at IS DISTINCT FROM EXCLUDED.airing_at THEN now() ELSE schedule_claim.changed_at END,
        last_seen_at = now(),
        withdrawn_at = NULL
      WHERE schedule_claim.airing_at IS DISTINCT FROM EXCLUDED.airing_at OR schedule_claim.withdrawn_at IS NOT NULL
      RETURNING 1`;
    // Withdrawn: AniList now names a different next episode (or none), and this one had not aired yet. One that did air is history and stays.
    const stale = tx`
      FROM schedule_claim c
      WHERE c.source = 'anilist' AND c.withdrawn_at IS NULL AND c.airing_at > now()
        AND NOT EXISTS (SELECT 1 FROM anime a WHERE a.anilist_id = c.anilist_id AND a.removed_at IS NULL AND a.payload#>>'{nextAiringEpisode,episode}' = c.episode::text)`;
    const [{ gone }] = await tx<{ gone: number }[]>`SELECT count(*)::int AS gone ${stale}`;
    const [{ live }] = await tx<{ live: number }[]>`SELECT count(*)::int AS live FROM schedule_claim WHERE source = 'anilist' AND withdrawn_at IS NULL AND airing_at > now()`;
    const [{ known }] = await tx<{ known: number }[]>`SELECT count(*)::int AS known FROM anime WHERE removed_at IS NULL`;
    if (gone === 0) return { written: written.length, withdrawn: 0 };
    if (known === 0 || tooMuchGone(gone, live)) return { written: written.length, withdrawn: 0, withdrawSkipped: gone };
    await tx`
      UPDATE schedule_claim SET withdrawn_at = now()
      WHERE (anilist_id, type, episode, source) IN (SELECT c.anilist_id, c.type, c.episode, c.source ${stale})`;
    return { written: written.length, withdrawn: gone };
  });
}

/** Works out every entry from its claims and writes only what changed. Cheap (a few thousand rows), so it re-reads everything instead of tracking what moved. */
export async function resolveSchedule(log: (m: string) => void = console.log): Promise<ResolveResult> {
  let leased = false;
  try {
    leased = await acquireLease(RESOLVE_KEY, 5);
    if (!leased) return { skipped: 'another instance is resolving' };
    const days = Config.schedule.retentionDays;
    // Past the retention period everything goes: claims first, so no entry is rebuilt from them.
    const pruned = await metaSql`DELETE FROM schedule_claim WHERE COALESCE(known_airing_at, first_seen_at) < now() - make_interval(days => ${days}::int) RETURNING 1`;
    const claimRows = await metaSql<(ClaimRow & { first_seen_at: Date; changed_at: Date; withdrawn: boolean })[]>`
      SELECT anilist_id, type, episode, source, airing_at, known_airing_at, first_airing_at, delayed, time_known, first_seen_at, changed_at, withdrawn_at IS NOT NULL AS withdrawn
      FROM schedule_claim`;
    const groups = new Map<string, { id: number; type: Type; episode: number; claims: Claim[] }>();
    for (const r of claimRows) {
      const key = `${r.anilist_id}:${r.type}:${r.episode}`;
      const group = groups.get(key) ?? { id: r.anilist_id, type: r.type, episode: r.episode, claims: [] };
      group.claims.push({
        source: r.source, airingAt: toDate(r.airing_at), knownAiringAt: toDate(r.known_airing_at), firstAiringAt: toDate(r.first_airing_at), delayed: r.delayed, timeKnown: r.time_known,
        changedAt: toDate(r.changed_at)!, firstSeenAt: toDate(r.first_seen_at)!, withdrawn: r.withdrawn
      });
      groups.set(key, group);
    }
    const existing = new Map(
      (await metaSql<{ anilist_id: number; type: Type; episode: number; airing_at: Date | null; date_known: boolean; original_at: Date | null; delayed: boolean; confirmed: boolean; time_known: boolean; source: Source }[]>`
        SELECT anilist_id, type, episode, airing_at, date_known, original_at, delayed, confirmed, time_known, source FROM schedule_entry`
      ).map((r) => [`${r.anilist_id}:${r.type}:${r.episode}`, { airingAt: toDate(r.airing_at), dateKnown: r.date_known, originalAt: toDate(r.original_at), delayed: r.delayed, confirmed: r.confirmed, timeKnown: r.time_known, source: r.source } as Entry])
    );
    const now = new Date();
    const write: Record<string, unknown>[] = [];
    let entries = 0;
    for (const [key, g] of groups) {
      const entry = resolve(g.claims, now);
      if (!entry) continue;
      entries++;
      const old = existing.get(key);
      existing.delete(key);
      if (old && sameEntry(old, entry)) continue;
      write.push({ anilist_id: g.id, type: g.type, episode: g.episode, airing_at: iso(entry.airingAt), date_known: entry.dateKnown, original_at: iso(entry.originalAt), delayed: entry.delayed, confirmed: entry.confirmed, time_known: entry.timeKnown, source: entry.source });
    }
    // What is left in `existing` has no live claim any more.
    const drop = [...existing.keys()].map((k) => k.split(':').map((n, i) => (i === 1 ? n : Number(n))) as [number, string, number]);
    await metaSql.begin(async (tx) => {
      for (let i = 0; i < write.length; i += BATCH) {
        await tx`
          INSERT INTO schedule_entry ${tx(write.slice(i, i + BATCH), 'anilist_id', 'type', 'episode', 'airing_at', 'date_known', 'original_at', 'delayed', 'confirmed', 'time_known', 'source')}
          ON CONFLICT (anilist_id, type, episode) DO UPDATE SET
            airing_at = EXCLUDED.airing_at, date_known = EXCLUDED.date_known, original_at = EXCLUDED.original_at, delayed = EXCLUDED.delayed,
            confirmed = EXCLUDED.confirmed, time_known = EXCLUDED.time_known, source = EXCLUDED.source, updated_at = now()`;
      }
      for (let i = 0; i < drop.length; i += BATCH) {
        const part = drop.slice(i, i + BATCH);
        await tx`
          DELETE FROM schedule_entry e USING unnest(${tx.array(part.map((d) => d[0]), 1007)}::int[], ${tx.array(part.map((d) => d[1]), 1009)}::text[], ${tx.array(part.map((d) => d[2]), 1007)}::int[]) AS d(a, t, n)
          WHERE e.anilist_id = d.a AND e.type = d.t AND e.episode = d.n`;
      }
      await tx`DELETE FROM schedule_entry WHERE airing_at < now() - make_interval(days => ${days}::int)`;
    });
    const result = { claims: claimRows.length, entries, written: write.length, deleted: drop.length, pruned: pruned.length };
    if (write.length || drop.length) log(`[schedule] ${entries} entries: ${write.length} written, ${drop.length} removed`);
    return result;
  } finally {
    if (leased) await releaseLease(RESOLVE_KEY, {}).catch(() => {});
  }
}

async function syncOne(type: Type, url: string, previous: ScheduleFeedResult | undefined, log: (m: string) => void): Promise<ScheduleFeedResult> {
  try {
    const res = await fetch(url, { headers: previous?.etag ? { 'If-None-Match': previous.etag } : {}, signal: AbortSignal.timeout(60_000) });
    if (res.status === 304) return { ...previous, changed: false, skipped: 'unchanged' };
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
    const { claims, titles, bad } = parseScheduleFeed(await res.text());
    const { withdrawn, skipped } = await ingestFeed(type, claims);
    if (skipped) log(`[schedule] ${type}: ${skipped} upcoming episodes vanished from the feed at once; keeping them, check the feed`);
    return { changed: true, titles, episodes: claims.length, bad, withdrawn, ...(skipped ? { withdrawSkipped: skipped } : {}), etag: res.headers.get('etag') ?? undefined };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function syncSchedule(log: (m: string) => void = console.log): Promise<ScheduleResult> {
  const started = Date.now();
  let leased = false;
  const result: ScheduleResult = { ms: 0 };
  try {
    leased = await acquireLease(KEY, 20);
    if (!leased) return { skipped: 'another instance is running it', ms: 0 };
    const [state] = await metaSql<{ result: ScheduleResult | null }[]>`SELECT last_result AS result FROM sync_state WHERE key = ${KEY}`;
    // One feed failing must not stop the other, or AniList's own claims.
    result.sub = await syncOne('sub', Config.schedule.subUrl, state?.result?.sub, log);
    result.dub = await syncOne('dub', Config.schedule.dubUrl, state?.result?.dub, log);
    for (const [name, r] of [['sub', result.sub], ['dub', result.dub]] as const) if (r.error) log(`[schedule] ${name} feed: ${r.error}`);
    try {
      result.anilist = await syncAnilistClaims();
    } catch (error) {
      log(`[schedule] anilist claims: ${(error as Error).message}`);
    }
    result.resolved = await resolveSchedule(log);
    return result;
  } finally {
    result.ms = Date.now() - started;
    if (leased) await releaseLease(KEY, result).catch((e) => log(`[schedule] could not release lease: ${(e as Error).message}`));
  }
}
