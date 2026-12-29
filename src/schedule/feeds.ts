/** Reading the AniSchedule files into claims. Pure: no network, no database. */

export type ScheduleClaim = { anilistId: number; episode: number; airingAt: Date | null; delayed: boolean };
export type AiredClaim = { anilistId: number; episode: number; airedAt: Date };

const MAX_EPISODE = 100_000;
const MAX_AHEAD_MS = 2 * 365 * 86_400_000; // nothing is scheduled more than two years ahead; a bigger number means the format changed (milliseconds?)

/**
 * The sub / dub SCHEDULE feed: [{ id, airingSchedule: { nodes: [{ episode, airingAt (epoch seconds), delayed? }] } }].
 * A node with `delayed: true` and no usable airingAt is valid: the episode is late and its new date is not known yet. Any other node
 * without a time is bad. Too many bad nodes means the format changed, and nothing should be done with the file.
 */
export function parseScheduleFeed(text: string, now = new Date()): { claims: ScheduleClaim[]; titles: number; bad: number } {
  const feed: unknown = JSON.parse(text);
  if (!Array.isArray(feed) || feed.length === 0) throw new Error('schedule feed is not a non-empty list');
  const byKey = new Map<string, ScheduleClaim>();
  let nodes = 0, bad = 0, titles = 0;
  for (const title of feed as any[]) {
    const id = title?.id;
    const list = title?.airingSchedule?.nodes;
    if (!Number.isInteger(id) || id < 1) {
      bad++;
      nodes++;
      continue;
    }
    if (!Array.isArray(list) || list.length === 0) continue;
    titles++;
    for (const node of list) {
      nodes++;
      const episode = node?.episode, at = node?.airingAt;
      const delayed = node?.delayed === true;
      const dated = typeof at === 'number' && Number.isFinite(at) && at > 0;
      if (!Number.isInteger(episode) || episode < 0 || episode > MAX_EPISODE || (!dated && !delayed) || (dated && at * 1000 > now.getTime() + MAX_AHEAD_MS)) {
        bad++;
        continue;
      }
      byKey.set(`${id}:${episode}`, { anilistId: id, episode, airingAt: dated ? new Date(at * 1000) : null, delayed });
    }
  }
  if (nodes === 0 || byKey.size === 0) throw new Error('schedule feed has no usable episodes');
  if (bad > nodes * 0.05) throw new Error(`${bad} of ${nodes} schedule entries could not be read: the feed format may have changed`);
  return { claims: [...byKey.values()], titles, bad };
}

/**
 * The EPISODE feeds (what really aired): [{ id, episode: { aired, airedAt (ISO) } }]. Only the last `retentionDays` are kept as history,
 * because the adult feed reaches back to 2016. If one title lists the same episode twice, the later time wins.
 */
export function parseAiredFeed(text: string, retentionDays: number, now = new Date()): { claims: AiredClaim[]; bad: number; total: number } {
  const feed: unknown = JSON.parse(text);
  if (!Array.isArray(feed) || feed.length === 0) throw new Error('episode feed is not a non-empty list');
  const oldest = now.getTime() - retentionDays * 86_400_000;
  const byKey = new Map<string, AiredClaim>();
  let bad = 0;
  for (const entry of feed as any[]) {
    const id = entry?.id, episode = entry?.episode?.aired, raw = entry?.episode?.airedAt;
    const at = typeof raw === 'string' ? Date.parse(raw) : NaN;
    if (!Number.isInteger(id) || id < 1 || !Number.isInteger(episode) || episode < 0 || episode > MAX_EPISODE || Number.isNaN(at) || at > now.getTime() + 86_400_000) {
      bad++;
      continue;
    }
    if (at < oldest) continue;
    const key = `${id}:${episode}`;
    const old = byKey.get(key);
    if (!old || at > old.airedAt.getTime()) byKey.set(key, { anilistId: id, episode, airedAt: new Date(at) });
  }
  if (bad > feed.length * 0.05) throw new Error(`${bad} of ${feed.length} entries could not be read: the feed format may have changed`);
  return { claims: [...byKey.values()], bad, total: feed.length };
}

/** dubInfo.json: { dubbed: [malId...], incomplete: [malId...] }. A title in both lists counts as dubbed. */
export function parseDubInfo(text: string): { dubbed: number[]; incomplete: number[] } {
  const data: any = JSON.parse(text);
  const ids = (v: unknown): number[] => (Array.isArray(v) ? [...new Set(v.filter((n): n is number => Number.isInteger(n) && n > 0))] : []);
  const dubbed = ids(data?.dubbed);
  if (dubbed.length < 1000) throw new Error(`dubInfo lists only ${dubbed.length} dubbed titles: the format may have changed`);
  const have = new Set(dubbed);
  return { dubbed, incomplete: ids(data?.incomplete).filter((n) => !have.has(n)) };
}
