/**
 * Several sources talk about the same episode. Each source's statement is kept as a CLAIM (table schedule_claim) and this file works out
 * the one ENTRY (table schedule_entry) the routes serve. Pure functions, no database: see test/schedule.test.ts.
 *
 * Sources
 *   episode-feed  episodes that REALLY aired (AniSchedule sub / dub / adult episode feeds)
 *   feed          the AniSchedule sub / dub schedule: what is going to air, and whether it was `delayed`
 *   anilist       our catalog's nextAiringEpisode. It is the Japanese broadcast time, so it only ever speaks for SUB.
 *
 * Rules, in order
 *   1. A confirmed airing wins and is final.
 *   2. When the feed and AniList give different future times, the one that MOVED most recently wins (a stale source does not move). Moving means
 *      changing after we first saw it, so a first sighting is not a move. Times within AGREE_MS are the same time. Otherwise the feed wins:
 *      it knows sub from dub.
 *   3. The feed says `delayed` but gives no date: AniList may supply it, only if its claim is for this very episode, is later than the last time
 *      we knew and still lies ahead. Otherwise the date stays unknown ("date TBA") and the episode stays on the day it was expected.
 *   4. A row is gone only when no source claims it any more (a withdrawn claim: the source dropped an episode that had not aired yet).
 */

export type Source = 'feed' | 'anilist' | 'episode-feed';

export type Claim = {
  source: Source;
  airingAt: Date | null;
  knownAiringAt: Date | null; // the last non-null airingAt
  firstAiringAt: Date | null; // the first non-null airingAt
  delayed: boolean;
  timeKnown: boolean;
  changedAt: Date; // when we first saw the current value
  firstSeenAt: Date;
  withdrawn: boolean;
};

export type Entry = {
  airingAt: Date | null; // where it sits on the calendar; while dateKnown is false this is the last time we knew
  dateKnown: boolean;
  originalAt: Date | null; // the first time anybody gave
  delayed: boolean;
  confirmed: boolean;
  timeKnown: boolean;
  source: Source;
};

/** Times this close are the same time. */
export const AGREE_MS = 5 * 60_000;

const ms = (d: Date | null | undefined) => (d ? d.getTime() : null);

/** When this claim MOVED: changed after we first saw it. The first sighting of a value is not a move, so two sources first seen in the same run do not outvote each other. */
const movedAt = (c: Claim): number | null => (c.changedAt.getTime() > c.firstSeenAt.getTime() ? c.changedAt.getTime() : null);

export function resolve(claims: Claim[], now: Date): Entry | null {
  const live = claims.filter((c) => !c.withdrawn);
  if (live.length === 0) return null;

  // The original time: the first time the earliest-seen schedule claim ever gave.
  const original =
    claims
      .filter((c) => c.source !== 'episode-feed' && c.firstAiringAt)
      .sort((a, b) => a.firstSeenAt.getTime() - b.firstSeenAt.getTime())[0]?.firstAiringAt ?? null;

  // 1. It really aired.
  const aired = live.find((c) => c.source === 'episode-feed' && c.airingAt);
  if (aired) {
    return { airingAt: aired.airingAt, dateKnown: true, originalAt: original, delayed: false, confirmed: true, timeKnown: aired.timeKnown, source: 'episode-feed' };
  }

  const feed = live.find((c) => c.source === 'feed');
  const anilist = live.find((c) => c.source === 'anilist' && c.airingAt);
  if (!feed && !anilist) return null; // only an episode-feed claim without a time: nothing to say

  // Only AniList knows this episode.
  if (!feed) {
    return { airingAt: anilist!.airingAt, dateKnown: true, originalAt: original, delayed: false, confirmed: false, timeKnown: anilist!.timeKnown, source: 'anilist' };
  }

  // The feed gave a time.
  if (feed.airingAt) {
    let chosen = feed;
    if (anilist && Math.abs(anilist.airingAt!.getTime() - feed.airingAt.getTime()) > AGREE_MS) {
      const a = movedAt(anilist), f = movedAt(feed);
      if (a !== null && (f === null || a > f)) chosen = anilist;
    }
    return { airingAt: chosen.airingAt, dateKnown: true, originalAt: original, delayed: feed.delayed, confirmed: false, timeKnown: chosen.timeKnown, source: chosen.source };
  }

  // 3. The feed knows it is late but not when.
  const lastKnown = ms(feed.knownAiringAt) ?? ms(original);
  const later = anilist && lastKnown !== null && anilist.airingAt!.getTime() > lastKnown + AGREE_MS && anilist.airingAt!.getTime() > now.getTime();
  if (later) {
    return { airingAt: anilist!.airingAt, dateKnown: true, originalAt: original, delayed: true, confirmed: false, timeKnown: anilist!.timeKnown, source: 'anilist' };
  }
  const placed = feed.knownAiringAt ?? original ?? anilist?.knownAiringAt ?? null;
  return { airingAt: placed, dateKnown: false, originalAt: original, delayed: true, confirmed: false, timeKnown: true, source: 'feed' };
}

/** An episode counts as aired when an episode feed says so, or its date is known and has passed. A delayed episode without a date never does. */
export const hasAired = (e: { confirmed: boolean; dateKnown: boolean; airingAt: Date | null }, now: Date): boolean =>
  e.confirmed || (e.dateKnown && e.airingAt !== null && e.airingAt.getTime() <= now.getTime());

/** What the API shows for the two times: `airingAt` is null while the date is unknown, `movedFrom` is where it used to be. Epoch seconds, like AniList. */
export function shapeTimes(e: { airingAt: Date | null; dateKnown: boolean; originalAt: Date | null }): { airingAt: number | null; movedFrom: number | null } {
  const sec = (d: Date) => Math.floor(d.getTime() / 1000);
  if (!e.dateKnown) return { airingAt: null, movedFrom: e.airingAt ? sec(e.airingAt) : e.originalAt ? sec(e.originalAt) : null };
  if (!e.airingAt) return { airingAt: null, movedFrom: null };
  const moved = e.originalAt !== null && Math.abs(e.originalAt.getTime() - e.airingAt.getTime()) > AGREE_MS;
  return { airingAt: sec(e.airingAt), movedFrom: moved ? sec(e.originalAt!) : null };
}

/** True when two entries say the same thing, so an unchanged row is not rewritten. */
export function sameEntry(a: Entry, b: Entry): boolean {
  return ms(a.airingAt) === ms(b.airingAt) && ms(a.originalAt) === ms(b.originalAt) && a.dateKnown === b.dateKnown && a.delayed === b.delayed &&
    a.confirmed === b.confirmed && a.timeKnown === b.timeKnown && a.source === b.source;
}

export type Total = { total: number | null; source: 'anilist' | 'anilink' | null };

/**
 * How many episodes to expect. AniList's number is the planned total, so it wins. Where AniList has none (One Piece), the length of AniLink's episode
 * list stands in: for a show still airing that is how many episodes are known SO FAR, not a promise about the end, which `isFinalEpisode` takes into account.
 */
export function totalEpisodes(anilist: unknown, anilink: unknown): Total {
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0;
  if (ok(anilist)) return { total: anilist, source: 'anilist' };
  if (ok(anilink)) return { total: anilink, source: 'anilink' };
  return { total: null, source: null };
}

/** The last episode of the run: reached AniList's planned total, or reached AniLink's list of a title that has finished. */
export const isFinalEpisode = (last: number, t: Total, status: string | null | undefined): boolean =>
  t.total !== null && last >= t.total && (t.source === 'anilist' || status === 'FINISHED');
