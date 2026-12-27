import assert from 'node:assert/strict';
import { pickLogos, pickTrailers } from '../src/art.js';
import { mergeRecords, type AnilinkRecord } from '../src/merge.js';
import { ordered, windowEnd } from '../src/shape.js';
import { assignSlugs, makeSlug } from '../src/slug.js';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
};
const record = (over: Partial<AnilinkRecord>): AnilinkRecord => ({ source: 'anidb', key: '1', anilistId: 7, ids: null, episodes: null, artworks: null, trailers: null, ...over });

test('merge: real episodes lead, ids fill gaps, art and trailers are deduplicated', () => {
  const out = mergeRecords([
    record({ key: '1', ids: { anidb: 1, kitsu: null }, episodes: [{ synthetic: true }, { synthetic: true }], artworks: [{ source: 'tvdb', url: 'a' }], trailers: [{ site: 'youtube', id: 'x', scope: 'series' }] }),
    record({ key: '2', ids: { anidb: 2 }, episodes: [{ number: 1 }], artworks: [{ source: 'tvdb', url: 'a' }], trailers: [{ site: 'youtube', id: 'x', scope: 'entry' }] }),
    record({ source: 'entry', key: 'anilist:7', ids: { kitsu: 9 } })
  ]);
  assert.deepEqual(out.mappings, { anidb: 2, kitsu: 9 });
  assert.equal(out.episodes.length, 1);
  assert.equal(out.artworks.length, 1);
  assert.deepEqual(out.trailers, [{ site: 'youtube', id: 'x', scope: 'entry' }]);
});

test("merge: AniLink's catalog fills missing ids and adds its poster once", () => {
  const catalog = { ids: { anidb: 1, kitsu: 5, anilist: null }, picture: 'p', thumbnail: null };
  const out = mergeRecords([record({ ids: { anidb: 1, kitsu: null, anilist: null }, catalog }), record({ source: 'entry', key: 'x', catalog })]);
  assert.deepEqual(out.mappings, { anidb: 1, kitsu: 5, anilist: 7 });
  assert.deepEqual(out.artworks.map((a) => [a.source, a.url]), [['aod', 'p']]);
});

test('ordered restores the indexer key order', () => {
  assert.deepEqual(Object.keys(ordered({ title: 1, orinkuId: 2, id: 3, zzz: 4 })), ['id', 'orinkuId', 'title', 'zzz']);
});

test('windowEnd ends the day and week in the requested zone', () => {
  const now = new Date('2026-12-25T12:00:00Z'); // a Friday
  assert.equal(windowEnd('today', 'Asia/Dhaka', now).toISOString(), '2026-12-25T18:00:00.000Z');
  assert.equal(windowEnd('thisweek', 'UTC', now).toISOString(), '2026-12-28T00:00:00.000Z');
  assert.throws(() => windowEnd('today', 'Nope/Zone', now));
});

test('slugs stay unique', () => {
  const first = makeSlug({ english: 'Same' }, 1);
  assert.notEqual(assignSlugs([{ id: 1, title: { english: 'Same' } }], new Set([first])).get(1), first);
});



test('logos: a lone untagged logo fills both, other languages are never used', () => {
  const logo = (url: string, language: string | null, score = 0) => ({ type: 'logo', url: `https://x/${url}`, language, score });
  assert.deepEqual(pickLogos([logo('none', null, 99), logo('en', 'en', 1), logo('ja', 'jpn'), logo('ko', 'kor', 100)]), { english: 'https://x/en', japanese: 'https://x/ja' });
  assert.deepEqual(pickLogos([logo('none', null), logo('ko', 'kor')]), { english: 'https://x/none', japanese: null });
  assert.deepEqual(pickLogos([logo('none', null)]), { english: 'https://x/none', japanese: 'https://x/none' });
  assert.deepEqual(pickLogos([logo('ko', 'kor')]), { english: null, japanese: null });
});

test('trailers: the best three, else AniList\'s own', () => {
  assert.equal(pickTrailers([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }], null).length, 3);
  assert.equal(pickTrailers([], { site: 'youtube', id: 'abc' })[0]!.url, 'https://www.youtube.com/watch?v=abc');
  assert.deepEqual(pickTrailers(null, null), []);
});

console.log(`\n${passed} tests passed`);
