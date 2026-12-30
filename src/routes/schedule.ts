/**
 * The airing schedule. Three routes (plus /schedule/today, a one-day alias):
 *   /schedule            any range of days (at most 31), seekable
 *   /schedule/thisweek   yesterday, today and the next five days, grouped by day
 *   /schedule/{id}       what is coming next for one title
 * Everything follows the `timezone` parameter and the SERVER's clock: the site never sends a date of its own. Where the data comes from and how
 * the sources are weighed is in src/sync/schedule.ts and src/schedule/resolve.ts.
 */
import { Hono, type Context } from 'hono';
import { Config } from '../config.js';
import { metaSql as sql } from '../db/clients.js';
import { toDate } from '../db/time.js';
import { adultAllowed, bad, int, one, postersFor } from '../queries.js';
import { hasAired, isFinalEpisode, shapeTimes, totalEpisodes, type Total } from '../schedule/resolve.js';
import { addDays, collapseRuns, coverage, eachDay, planRange, validZone, type Range } from '../schedule/window.js';
import { pick } from '../shape.js';

export const scheduleRoutes = new Hono();

const MAX_SPAN = 31; // days in one /schedule request
const CAP = 5000; // a safety ceiling on entries in one response, far above a real month
const unprocessable = (detail: string) => bad(detail, 422);

function zoneOf(c: Context): string {
  const zone = c.req.query('timezone') ?? 'UTC';
  if (!validZone(zone)) throw unprocessable('Unknown timezone. Use an IANA name such as Asia/Tokyo.');
  return zone;
}

function typeOf(c: Context): 'sub' | 'dub' | 'all' {
  const type = (c.req.query('type') ?? 'all').toLowerCase();
  if (type !== 'sub' && type !== 'dub' && type !== 'all') throw unprocessable('type must be sub, dub or all');
  return type;
}

/** The server's today in the caller's zone, and the first and last day the table holds there. Postgres does the zone maths. */
async function clock(zone: string) {
  try {
    const [r] = await sql<{ now: Date; today: string; earliest: string | null; latest: string | null }[]>`
      SELECT now() AS now, to_char(now() AT TIME ZONE ${zone}, 'YYYY-MM-DD') AS today,
        (SELECT to_char(min(airing_at) AT TIME ZONE ${zone}, 'YYYY-MM-DD') FROM schedule_entry) AS earliest,
        (SELECT to_char(max(airing_at) AT TIME ZONE ${zone}, 'YYYY-MM-DD') FROM schedule_entry) AS latest`;
    return { ...r!, now: toDate(r!.now)! };
  } catch (error) {
    if ((error as { code?: string }).code === '22023') throw unprocessable('Unknown timezone. Use an IANA name such as Asia/Tokyo.');
    throw error;
  }
}

/** Both totals, so the route can say how many episodes to expect: AniList's, or the length of AniLink's list when AniList has none. */
const TOTALS = sql`
  CASE WHEN jsonb_typeof(a.payload->'episodes') = 'number' THEN (a.payload->>'episodes')::numeric::int END AS "anilistTotal",
  CASE WHEN jsonb_typeof(l.episodes) = 'array' THEN jsonb_array_length(l.episodes) END AS "anilinkTotal"`;

type Row = {
  anilistId: number; type: 'sub' | 'dub'; episode: number; airingAt: Date | null; dateKnown: boolean; originalAt: Date | null; delayed: boolean; confirmed: boolean; timeKnown: boolean;
  day: string; orinkuId: number; slug: string; title: any; coverImage: any; format: string | null; status: string | null; isAdult: boolean;
  anilistTotal: number | null; anilinkTotal: number | null; dub: 'dubbed' | 'incomplete' | null;
  poster?: string | null;
};

async function entriesBetween(c: Context, zone: string, type: 'sub' | 'dub' | 'all', range: Range) {
  const rows = await sql<Row[]>`
    SELECT e.anilist_id AS "anilistId", e.type, e.episode, e.airing_at AS "airingAt", e.date_known AS "dateKnown", e.original_at AS "originalAt",
      e.delayed, e.confirmed, e.time_known AS "timeKnown", to_char(e.airing_at AT TIME ZONE ${zone}, 'YYYY-MM-DD') AS day,
      a.orinku_id AS "orinkuId", a.slug, a.payload->'title' AS title, a.payload->'coverImage' AS "coverImage", a.payload->>'format' AS format,
      a.payload->>'status' AS status, a.is_adult AS "isAdult", ${TOTALS}, d.kind AS dub
    FROM schedule_entry e
    JOIN anime a ON a.anilist_id = e.anilist_id
    LEFT JOIN anime_anilink l ON l.orinku_id = a.orinku_id
    LEFT JOIN dub_info d ON d.mal_id = CASE WHEN jsonb_typeof(a.payload->'idMal') = 'number' THEN (a.payload->>'idMal')::int END
    WHERE a.removed_at IS NULL AND ${adultAllowed(c) ? sql`TRUE` : sql`NOT a.is_adult`}
      AND ${type === 'all' ? sql`TRUE` : sql`e.type = ${type}`}
      AND e.airing_at >= (${range.from}::date::timestamp AT TIME ZONE ${zone})
      AND e.airing_at < ((${range.to}::date + 1)::timestamp AT TIME ZONE ${zone})
    ORDER BY e.airing_at, a.popularity DESC NULLS LAST, e.anilist_id, e.type, e.episode
    LIMIT ${CAP + 1}`;
  const kept = rows.slice(0, CAP);
  const posters = await postersFor(kept.map((r) => r.orinkuId));
  return { rows: kept.map((r) => ({ ...r, airingAt: toDate(r.airingAt), originalAt: toDate(r.originalAt), poster: posters.get(r.orinkuId) ?? null })), truncated: rows.length > CAP };
}

const animeOf = (r: Row, total: Total) => ({
  id: r.anilistId, orinkuId: r.orinkuId, slug: r.slug,
  title: pick(r.title ?? {}, ['romaji', 'english', 'native']),
  coverImage: { ...pick(r.coverImage ?? {}, ['large', 'extraLarge', 'color']), poster: r.poster ?? null },
  format: r.format, status: r.status, isAdult: r.isAdult,
  totalEpisodes: total.total, totalEpisodesSource: total.source,
  hasDub: r.dub !== null, dubPartial: r.dub === 'incomplete'
});

/** One entry as the API shows it: `airingAt` in Unix seconds like AniList, null while a delayed episode has no date yet. */
function entryOf(r: Row & { episodeEnd: number | null }, now: Date) {
  const total = totalEpisodes(r.anilistTotal, r.anilinkTotal);
  const { airingAt, movedFrom } = shapeTimes(r);
  return {
    type: r.type,
    episode: r.episode,
    episodeEnd: r.episodeEnd,
    airingAt,
    timeKnown: r.timeKnown, // false: only the day is real (adult release dates)
    dateKnown: r.dateKnown, // false: delayed, new date not announced; the entry stays on the day it was expected
    delayed: r.delayed,
    movedFrom,
    aired: hasAired(r, now),
    isFinal: isFinalEpisode(r.episodeEnd ?? r.episode, total, r.status),
    anime: animeOf(r, total)
  };
}

async function respond(c: Context, kind: 'range' | 'thisweek' | 'today') {
  const zone = zoneOf(c);
  const type = typeOf(c);
  const clk = await clock(zone);
  const { pastDays, futureDays } = Config.schedule;
  const ask =
    kind === 'today' ? { date: clk.today }
    : kind === 'thisweek' ? { from: addDays(clk.today, -1), to: addDays(clk.today, 5) }
    : { from: c.req.query('from'), to: c.req.query('to'), date: c.req.query('date') };
  let plan;
  try {
    plan = planRange({ today: clk.today, pastDays, futureDays, maxSpan: MAX_SPAN, ...ask });
  } catch (error) {
    throw unprocessable((error as Error).message);
  }
  const found = plan.served ? await entriesBetween(c, zone, type, plan.served) : { rows: [] as Row[], truncated: false };
  const byDay = new Map<string, ReturnType<typeof entryOf>[]>();
  const collapsed = collapseRuns(found.rows.map((r) => ({ ...r, at: r.airingAt?.getTime() ?? null })));
  for (const r of collapsed) {
    const list = byDay.get(r.day) ?? [];
    list.push(entryOf(r, clk.now));
    byDay.set(r.day, list);
  }
  // Past days no longer change, so they may be cached much longer than a day that is still moving.
  if (plan.served && plan.served.to < clk.today) c.header('Cache-Control', 'public, max-age=3600');
  return c.json({
    timezone: zone,
    today: clk.today,
    generatedAt: clk.now.toISOString(),
    type,
    range: plan,
    coverage: coverage({ today: clk.today, earliest: clk.earliest, latest: clk.latest, pastDays, futureDays }),
    ...(found.truncated ? { truncated: true } : {}),
    days: plan.served ? eachDay(plan.served.from, plan.served.to).map((date) => ({ date, isToday: date === clk.today, entries: byDay.get(date) ?? [] })) : []
  });
}

// Static paths first: /schedule/:id would otherwise read "thisweek" as a slug.
scheduleRoutes.get('/schedule', (c) => respond(c, 'range'));
scheduleRoutes.get('/schedule/thisweek', (c) => respond(c, 'thisweek'));
scheduleRoutes.get('/schedule/today', (c) => respond(c, 'today'));

/** What is coming next for one title, sub and dub apart. */
scheduleRoutes.get('/schedule/:id', async (c) => {
  const limit = int(c, 'limit', 5, 25);
  const media = await one(c); // 404 when the title is unknown or an adult title that is hidden
  const idMal = typeof media.payload.idMal === 'number' ? media.payload.idMal : null;
  const [rawEntries, [link], [dub], [clk]] = await Promise.all([
    sql<{ type: 'sub' | 'dub'; episode: number; airingAt: Date | null; dateKnown: boolean; originalAt: Date | null; delayed: boolean; confirmed: boolean; timeKnown: boolean }[]>`
      SELECT type, episode, airing_at AS "airingAt", date_known AS "dateKnown", original_at AS "originalAt", delayed, confirmed, time_known AS "timeKnown"
      FROM schedule_entry WHERE anilist_id = ${media.anilistId} ORDER BY type, episode`,
    sql<{ n: number | null }[]>`
      SELECT CASE WHEN jsonb_typeof(episodes) = 'array' THEN jsonb_array_length(episodes) END AS n FROM anime_anilink WHERE orinku_id = ${media.orinkuId}`,
    idMal === null ? Promise.resolve([] as { kind: string }[]) : sql<{ kind: string }[]>`SELECT kind FROM dub_info WHERE mal_id = ${idMal}`,
    sql<{ now: Date }[]>`SELECT now() AS now`
  ]);
  const now = toDate(clk!.now)!;
  const entries = rawEntries.map((e) => ({ ...e, airingAt: toDate(e.airingAt), originalAt: toDate(e.originalAt) }));
  const total = totalEpisodes(media.payload.episodes, link?.n);
  const status: string | null = media.payload.status ?? null;
  const shape = (e: (typeof entries)[number]) => {
    const { airingAt, movedFrom } = shapeTimes(e);
    return {
      episode: e.episode, airingAt, timeUntilAiring: airingAt === null ? null : Math.max(0, airingAt - Math.floor(now.getTime() / 1000)),
      timeKnown: e.timeKnown, dateKnown: e.dateKnown, delayed: e.delayed, movedFrom, aired: hasAired(e, now), isFinal: isFinalEpisode(e.episode, total, status)
    };
  };
  const side = (type: 'sub' | 'dub') => {
    const mine = entries.filter((e) => e.type === type);
    const upcoming = mine.filter((e) => !hasAired(e, now)).map(shape);
    const aired = mine.filter((e) => hasAired(e, now));
    return { next: upcoming[0] ?? null, upcoming: upcoming.slice(0, limit), lastAired: aired.length ? shape(aired[aired.length - 1]!) : null };
  };
  return c.json({
    id: media.anilistId, orinkuId: media.orinkuId, slug: media.slug, title: pick(media.payload.title ?? {}, ['romaji', 'english', 'native']),
    status, totalEpisodes: total.total, totalEpisodesSource: total.source,
    hasDub: dub !== undefined, dubPartial: dub?.kind === 'incomplete',
    sub: side('sub'), dub: side('dub')
  });
});
