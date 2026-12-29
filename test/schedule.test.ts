import assert from 'node:assert/strict';
import { parseAiredFeed, parseDubInfo, parseScheduleFeed } from '../src/schedule/feeds.js';
import { hasAired, isFinalEpisode, resolve, sameEntry, shapeTimes, totalEpisodes, type Claim } from '../src/schedule/resolve.js';
import { addDays, collapseRuns, coverage, daysBetween, eachDay, isDate, planRange, validZone } from '../src/schedule/window.js';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
};

const NOW = new Date('2026-12-29T00:00:00Z');
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);
const claim = (source: Claim['source'], airingAt: Date | null, over: Partial<Claim> = {}): Claim => ({
  source, airingAt, knownAiringAt: airingAt, firstAiringAt: airingAt, delayed: false, timeKnown: true,
  changedAt: at(-10), firstSeenAt: at(-10), withdrawn: false, ...over
});

// ---- resolve ----

test('a feed time is used as given', () => {
  const e = resolve([claim('feed', at(5))], NOW)!;
  assert.equal(e.airingAt!.getTime(), at(5).getTime());
  assert.deepEqual([e.dateKnown, e.delayed, e.confirmed, e.source], [true, false, false, 'feed']);
});

test('an episode feed confirms an airing and nothing overrides it', () => {
  const e = resolve([claim('feed', at(-3)), claim('anilist', at(-2), { changedAt: at(-1) }), claim('episode-feed', at(-2.5))], NOW)!;
  assert.equal(e.airingAt!.getTime(), at(-2.5).getTime());
  assert.deepEqual([e.confirmed, e.source, e.delayed], [true, 'episode-feed', false]);
  assert.equal(e.originalAt!.getTime(), at(-3).getTime()); // the first scheduled time is still remembered
});

test('two sources first seen in the same run do not outvote each other: the feed wins', () => {
  const e = resolve([claim('feed', at(5)), claim('anilist', at(6))], NOW)!;
  assert.equal(e.source, 'feed');
});

test('when AniList moved after we first saw it and the feed did not, AniList wins', () => {
  const e = resolve([claim('feed', at(5)), claim('anilist', at(30), { changedAt: at(-1) })], NOW)!;
  assert.equal(e.source, 'anilist');
  assert.equal(e.airingAt!.getTime(), at(30).getTime());
  assert.equal(e.originalAt!.getTime(), at(5).getTime());
});

test('when both moved, the later move wins; times within five minutes are the same time', () => {
  const feedLater = resolve([claim('feed', at(40), { changedAt: at(-1) }), claim('anilist', at(30), { changedAt: at(-2) })], NOW)!;
  assert.equal(feedLater.source, 'feed');
  const anilistLater = resolve([claim('feed', at(40), { changedAt: at(-2) }), claim('anilist', at(30), { changedAt: at(-1) })], NOW)!;
  assert.equal(anilistLater.source, 'anilist');
  const close = resolve([claim('feed', at(5)), claim('anilist', new Date(at(5).getTime() + 120_000), { changedAt: at(-1) })], NOW)!;
  assert.equal(close.source, 'feed');
});

test('delayed without a date: AniList supplies it only when later than the last known time and still ahead', () => {
  const dateless = (over: Partial<Claim> = {}) => claim('feed', null, { delayed: true, knownAiringAt: at(2), firstAiringAt: at(2), ...over });
  const ok = resolve([dateless(), claim('anilist', at(170))], NOW)!;
  assert.deepEqual([ok.dateKnown, ok.delayed, ok.source, ok.airingAt!.getTime()], [true, true, 'anilist', at(170).getTime()]);
  const same = resolve([dateless(), claim('anilist', at(2))], NOW)!; // AniList has not caught up
  assert.deepEqual([same.dateKnown, same.delayed, same.airingAt!.getTime()], [false, true, at(2).getTime()]);
  const earlier = resolve([dateless(), claim('anilist', at(1))], NOW)!;
  assert.equal(earlier.dateKnown, false);
  const past = resolve([dateless({ knownAiringAt: at(-30), firstAiringAt: at(-30) }), claim('anilist', at(-20))], NOW)!; // later than before, but already over
  assert.equal(past.dateKnown, false);
  const alone = resolve([dateless()], NOW)!;
  assert.deepEqual([alone.dateKnown, alone.delayed, alone.airingAt!.getTime()], [false, true, at(2).getTime()]);
});

test('delayed without any time ever known sits nowhere on the calendar', () => {
  const e = resolve([claim('feed', null, { delayed: true, knownAiringAt: null, firstAiringAt: null })], NOW)!;
  assert.deepEqual([e.airingAt, e.dateKnown, e.delayed], [null, false, true]);
  assert.deepEqual(shapeTimes(e), { airingAt: null, movedFrom: null });
});

test('an episode disappears only when every source dropped it', () => {
  assert.equal(resolve([claim('feed', at(5), { withdrawn: true })], NOW), null);
  const e = resolve([claim('feed', at(5), { withdrawn: true }), claim('anilist', at(5))], NOW)!;
  assert.equal(e.source, 'anilist');
});

test('the original time is the first one the earliest claim gave, even after the claim moved', () => {
  const moved = claim('feed', at(50), { firstAiringAt: at(5), knownAiringAt: at(50), changedAt: at(-1) });
  const e = resolve([moved], NOW)!;
  assert.equal(e.originalAt!.getTime(), at(5).getTime());
  assert.deepEqual(shapeTimes(e), { airingAt: Math.floor(at(50).getTime() / 1000), movedFrom: Math.floor(at(5).getTime() / 1000) });
});

test('shapeTimes: unmoved shows no movedFrom, an unknown date shows the old time as movedFrom', () => {
  const e = resolve([claim('feed', at(5))], NOW)!;
  assert.equal(shapeTimes(e).movedFrom, null);
  const tba = resolve([claim('feed', null, { delayed: true, knownAiringAt: at(2), firstAiringAt: at(2) })], NOW)!;
  assert.deepEqual(shapeTimes(tba), { airingAt: null, movedFrom: Math.floor(at(2).getTime() / 1000) });
});

test('aired: confirmed, or a known time that has passed; a dateless delay never', () => {
  const base = { confirmed: false, dateKnown: true, airingAt: at(-1) };
  assert.equal(hasAired(base, NOW), true);
  assert.equal(hasAired({ ...base, airingAt: at(1) }, NOW), false);
  assert.equal(hasAired({ ...base, dateKnown: false }, NOW), false);
  assert.equal(hasAired({ ...base, dateKnown: false, confirmed: true }, NOW), true);
});

test('sameEntry spots an unchanged row', () => {
  const a = resolve([claim('feed', at(5))], NOW)!;
  assert.equal(sameEntry(a, resolve([claim('feed', at(5))], NOW)!), true);
  assert.equal(sameEntry(a, resolve([claim('feed', at(6))], NOW)!), false);
});

test('total episodes: AniList first, AniLink where AniList has none, and what counts as the final episode', () => {
  assert.deepEqual(totalEpisodes(12, 13), { total: 12, source: 'anilist' });
  assert.deepEqual(totalEpisodes(null, 1180), { total: 1180, source: 'anilink' }); // One Piece
  assert.deepEqual(totalEpisodes(0, 0), { total: null, source: null });
  assert.deepEqual(totalEpisodes(undefined, 'x'), { total: null, source: null });
  assert.equal(isFinalEpisode(12, totalEpisodes(12, null), 'RELEASING'), true);
  assert.equal(isFinalEpisode(11, totalEpisodes(12, null), 'RELEASING'), false);
  assert.equal(isFinalEpisode(1180, totalEpisodes(null, 1180), 'RELEASING'), false); // only the episodes known so far, the show is not over
  assert.equal(isFinalEpisode(26, totalEpisodes(null, 26), 'FINISHED'), true);
  assert.equal(isFinalEpisode(5, totalEpisodes(null, null), 'FINISHED'), false);
});

// ---- feeds ----

const node = (episode: number, airingAt?: number, delayed?: boolean) => ({ episode, ...(airingAt === undefined ? {} : { airingAt }), ...(delayed ? { delayed } : {}) });
const title = (id: number, nodes: unknown[]) => ({ id, airingSchedule: { nodes } });
const sec = Math.floor(NOW.getTime() / 1000);

test('schedule feed: dated nodes, and a delayed node without a date is kept', () => {
  const r = parseScheduleFeed(JSON.stringify([title(1, [node(1, sec + 60), node(2, sec + 120, true)]), title(2, [node(5, undefined, true), node(6, sec + 5)])]), NOW);
  assert.equal(r.claims.length, 4);
  assert.equal(r.bad, 0);
  const dateless = r.claims.find((c) => c.anilistId === 2 && c.episode === 5)!;
  assert.deepEqual([dateless.airingAt, dateless.delayed], [null, true]);
  assert.equal(r.claims.find((c) => c.episode === 2)!.delayed, true);
});

test('schedule feed: a node without a time that is not delayed is bad, and too many bad ones refuse the file', () => {
  const good = Array.from({ length: 40 }, (_, i) => node(i + 1, sec + i * 60));
  assert.equal(parseScheduleFeed(JSON.stringify([title(1, [...good, node(99)])]), NOW).bad, 1);
  assert.throws(() => parseScheduleFeed(JSON.stringify([title(1, [...good.slice(0, 10), node(98), node(99), node(100)])]), NOW), /format may have changed/);
  assert.throws(() => parseScheduleFeed('[]', NOW));
  assert.throws(() => parseScheduleFeed(JSON.stringify([title(1, [])]), NOW), /no usable/);
  // milliseconds instead of seconds is far beyond two years ahead
  assert.throws(() => parseScheduleFeed(JSON.stringify([title(1, [node(1, sec * 1000), node(2, sec * 1000)])]), NOW));
});

test('episode feed: only the retention window is kept, duplicates keep the later time, bad rows are counted', () => {
  const e = (id: number, aired: number, airedAt: string) => ({ id, episode: { aired, airedAt } });
  const text = JSON.stringify([
    e(1, 1, '2026-12-24T15:00:00Z'), e(1, 1, '2026-12-24T16:00:00Z'), e(2, 3, '2016-10-06T15:00:00Z'), e(3, 1, '2026-12-30T15:00:00Z'),
    ...Array.from({ length: 30 }, (_, i) => e(10 + i, 1, '2026-12-01T15:00:00Z'))
  ]);
  const r = parseAiredFeed(text, 180, NOW);
  assert.equal(r.claims.length, 31); // 1 for title 1, 30 fillers. 2016 is outside the window, and the one in 2026-12-30 is in the future
  assert.equal(r.bad, 1);
  assert.equal(r.claims.find((c) => c.anilistId === 1)!.airedAt.toISOString(), '2026-12-24T16:00:00.000Z');
});

test('dubInfo: dubbed wins over incomplete, tiny lists are refused', () => {
  const dubbed = Array.from({ length: 1200 }, (_, i) => i + 1);
  const r = parseDubInfo(JSON.stringify({ dubbed, incomplete: [5, 5000, 5001, 'x'] }));
  assert.deepEqual(r.incomplete, [5000, 5001]);
  assert.throws(() => parseDubInfo(JSON.stringify({ dubbed: [1, 2], incomplete: [] })));
});

// ---- windows ----

test('date helpers', () => {
  assert.equal(isDate('2027-02-28'), true);
  assert.equal(isDate('2027-02-30'), false);
  assert.equal(isDate('2027-2-3'), false);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(daysBetween('2026-12-29', '2027-01-28'), 30);
  assert.deepEqual(eachDay('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(validZone('Asia/Dhaka'), true);
  assert.equal(validZone('UTC'), true);
  assert.equal(validZone('UTC+6'), false);
  assert.equal(validZone('Nope/Zone'), false);
  assert.equal(validZone("Asia/Dhaka'; drop table"), false);
});

const base = { today: '2026-12-29', pastDays: 30, futureDays: 30, maxSpan: 31 };

test('planRange: defaults, single date, clamping to the served window, outside it, and bad input', () => {
  assert.deepEqual(planRange({ ...base }), { requested: { from: '2026-12-29', to: '2027-01-04' }, served: { from: '2026-12-29', to: '2027-01-04' } });
  assert.deepEqual(planRange({ ...base, date: '2026-12-01' }).served, { from: '2026-12-01', to: '2026-12-01' });
  assert.deepEqual(planRange({ ...base, from: '2026-11-20', to: '2026-12-05' }).served, { from: '2026-11-29', to: '2026-12-05' }); // 30 days back is 2026-11-29
  assert.deepEqual(planRange({ ...base, from: '2027-01-20', to: '2027-02-10' }).served, { from: '2027-01-20', to: '2027-01-28' });
  assert.equal(planRange({ ...base, date: '2027-06-01' }).served, null);
  assert.equal(planRange({ ...base, date: '2025-01-01' }).served, null);
  assert.throws(() => planRange({ ...base, from: '2026-12-01', to: '2027-01-15' }), /at most 31 days/);
  assert.throws(() => planRange({ ...base, from: '2026-12-10', to: '2026-12-01' }), /before/);
  assert.throws(() => planRange({ ...base, date: 'tomorrow' }), /date must be/);
  assert.throws(() => planRange({ ...base, date: '2026-12-01', from: '2026-12-01' }), /either/);
  assert.equal(planRange({ ...base, to: '2026-12-29' }).requested.from, '2026-12-23');
});

test('coverage: what the database holds, inside what is served', () => {
  const c = (earliest: string | null, latest: string | null) => coverage({ today: '2026-12-29', earliest, latest, pastDays: 30, futureDays: 30 });
  assert.deepEqual(c('2026-12-01', '2027-06-27'), { from: '2026-12-01', to: '2027-01-28', pastDays: 28, futureDays: 30 });
  assert.deepEqual(c('2026-06-01', '2027-01-05'), { from: '2026-11-29', to: '2027-01-05', pastDays: 30, futureDays: 7 });
  assert.deepEqual(c(null, null), { from: null, to: null, pastDays: 0, futureDays: 0 });
});

test('collapseRuns joins a batch drop into one entry and keeps everything else apart', () => {
  const row = (anilistId: number, type: string, episode: number, atTime: number | null, delayed = false, dateKnown = true) => ({ anilistId, type, episode, at: atTime, delayed, dateKnown });
  const rows = [
    row(1, 'dub', 1, 100), row(1, 'dub', 2, 100), row(1, 'dub', 3, 100), row(1, 'dub', 5, 100), // 4 is missing: 5 starts a new run
    row(1, 'sub', 1, 100), row(2, 'sub', 7, 100), row(2, 'sub', 8, 200), row(3, 'sub', 1, 100, true), row(3, 'sub', 2, 100, false)
  ];
  const out = collapseRuns(rows).map((r) => [r.anilistId, r.type, r.episode, r.episodeEnd]);
  assert.deepEqual(out, [[1, 'dub', 1, 3], [1, 'dub', 5, null], [1, 'sub', 1, null], [2, 'sub', 7, null], [2, 'sub', 8, null], [3, 'sub', 1, null], [3, 'sub', 2, null]]);
});

console.log(`\n${passed} schedule tests passed`);
