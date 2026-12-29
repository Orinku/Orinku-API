/** Calendar-day maths for the schedule routes. Days are plain 'YYYY-MM-DD' strings in the caller's time zone; Postgres does the zone conversion itself. */

const DAY = 86_400_000;
const parse = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));

export function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = parse(s);
  return new Date(t).toISOString().slice(0, 10) === s;
}

export const addDays = (d: string, n: number): string => new Date(parse(d) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number => Math.round((parse(to) - parse(from)) / DAY);

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** True for an IANA time zone name this runtime knows (rejects things like 'UTC+6', which Postgres would read with the opposite sign). */
export function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return /^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(zone);
  } catch {
    return false;
  }
}

export type Range = { from: string; to: string };
export type Plan = { requested: Range; served: Range | null };

/**
 * What a request asks for versus what is served. `date` is one day; otherwise `from` (default today) to `to` (default from + 6, inclusive).
 * Throws a message (for a 422) when the dates are unusable. A request outside the served window is not an error: `served` is the part
 * inside the window, or null when none of it is.
 */
export function planRange(o: { today: string; from?: string; to?: string; date?: string; pastDays: number; futureDays: number; maxSpan: number }): Plan {
  for (const [name, value] of [['date', o.date], ['from', o.from], ['to', o.to]] as const) {
    if (value !== undefined && !isDate(value)) throw new Error(`${name} must be a date such as 2027-01-31`);
  }
  if (o.date !== undefined && (o.from !== undefined || o.to !== undefined)) throw new Error('use either date, or from and to');
  const from = o.date ?? o.from ?? (o.to !== undefined ? addDays(o.to, -6) : o.today);
  const to = o.date ?? o.to ?? addDays(from, 6);
  if (to < from) throw new Error('to must not be before from');
  if (daysBetween(from, to) + 1 > o.maxSpan) throw new Error(`a range can cover at most ${o.maxSpan} days`);
  const lo = addDays(o.today, -o.pastDays), hi = addDays(o.today, o.futureDays);
  const sFrom = from < lo ? lo : from, sTo = to > hi ? hi : to;
  return { requested: { from, to }, served: sFrom > sTo ? null : { from: sFrom, to: sTo } };
}

/** What the database really holds within what is served, so a frontend knows how far it may seek. */
export function coverage(o: { today: string; earliest: string | null; latest: string | null; pastDays: number; futureDays: number }) {
  if (!o.earliest || !o.latest) return { from: null, to: null, pastDays: 0, futureDays: 0 };
  const lo = addDays(o.today, -o.pastDays), hi = addDays(o.today, o.futureDays);
  const from = o.earliest < lo ? lo : o.earliest > o.today ? o.today : o.earliest;
  const to = o.latest > hi ? hi : o.latest < o.today ? o.today : o.latest;
  return { from, to, pastDays: daysBetween(from, o.today), futureDays: daysBetween(o.today, to) };
}

type Airing = { anilistId: number; type: string; episode: number; at: number | null; delayed: boolean; dateKnown: boolean };

/**
 * One title often releases a batch at one moment (a 12-episode drop). The table keeps one row per episode, but the response shows
 * consecutive episodes of the same title, type and time as one entry: `episode` is the first and `episodeEnd` the last (null for a single one).
 */
export function collapseRuns<T extends Airing>(rows: T[]): (T & { episodeEnd: number | null })[] {
  const out: (T & { episodeEnd: number | null })[] = [];
  const open = new Map<string, T & { episodeEnd: number | null }>();
  for (const row of rows) {
    const key = `${row.anilistId}|${row.type}|${row.at}|${row.delayed}|${row.dateKnown}`;
    const run = open.get(key);
    if (run && row.episode === (run.episodeEnd ?? run.episode) + 1) {
      run.episodeEnd = row.episode;
      continue;
    }
    const entry = { ...row, episodeEnd: null as number | null };
    open.set(key, entry);
    out.push(entry);
  }
  return out;
}
