import assert from 'node:assert/strict';
import { assignSlugs, buildCard, buildDetail, currentSeason, hashCard, makeSlug, pickArtworks, plainText, slugify, slugSuffix, toPublic, type Artwork, type IndexerCardRow } from '../src/card.js';

const art = (over: Partial<Artwork>): Artwork => ({ url: 'https://x/a.jpg', type: 'poster', source: 'tvdb', ...over });
let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
};

test('currentSeason follows AniList quarters', () => {
  assert.deepEqual(currentSeason(new Date('2026-12-16T00:00:00Z')), { season: 'FALL', year: 2026 });
  assert.deepEqual(currentSeason(new Date('2027-01-01T00:00:00Z')), { season: 'WINTER', year: 2027 });
  assert.deepEqual(currentSeason(new Date('2026-06-30T23:59:59Z')), { season: 'SPRING', year: 2026 });
});

test('plainText strips tags, decodes entities once, cuts on a word', () => {
  assert.equal(plainText('A<br>B &amp;quot; &quot;x&quot;'), 'A\nB &quot; "x"');
  assert.equal(plainText('<i>hi</i>'), 'hi');
  assert.equal(plainText('   '), null);
  const long = plainText('word '.repeat(300), 50)!;
  assert.ok(long.length <= 51 && long.endsWith('\u2026') && !long.includes('wor\u2026'));
});

test('pickArtworks: English poster, clean wide backdrop, English logo, never the low-res aod poster', () => {
  const picked = pickArtworks([
    art({ url: 'https://x/aod.jpg', source: 'aod', score: 99 }),
    art({ url: 'https://x/poster-ja.jpg', language: 'ja', score: 9 }),
    art({ url: 'https://x/poster-en.jpg', language: 'en', score: 1 }),
    art({ url: 'https://x/bg-text.jpg', type: 'background', width: 3840, includesText: true, score: 9 }),
    art({ url: 'https://x/bg-clean.jpg', type: 'background', width: 1920, includesText: false, score: 5 }),
    art({ url: 'https://x/bg-small.jpg', type: 'background', width: 640, includesText: false, score: 8 }),
    art({ url: 'https://x/logo-ja.png', type: 'logo', language: 'ja', score: 9 }),
    art({ url: 'https://x/logo-en.png', type: 'logo', language: 'en', score: 1 })
  ]);
  assert.deepEqual(picked, { poster: 'https://x/poster-en.jpg', backdrop: 'https://x/bg-clean.jpg', logo: 'https://x/logo-en.png' });
});

test('pickArtworks copes with nothing / junk', () => {
  assert.deepEqual(pickArtworks(null), { poster: null, backdrop: null, logo: null });
  assert.deepEqual(pickArtworks([art({ url: 'javascript:alert(1)' }), art({ url: '' })]), { poster: null, backdrop: null, logo: null });
});

const row: IndexerCardRow = {
  id: 7, mal_id: 70, title: { romaji: 'R', english: null, native: 'N' }, description: '<b>d</b>',
  cover_image: { large: 'https://c/l.jpg', extraLarge: 'https://c/xl.jpg', color: '#fff' }, banner_image: 'https://c/b.jpg',
  format: 'TV', status: 'RELEASING', season: 'FALL', season_year: 2026, start_key: 20261005, episodes: null, duration: 24,
  average_score: 80, mean_score: 79, popularity: 1000, favourites: 10, trending: 5, genres: ['Action'], is_adult: false,
  next_episode: 3, next_airing_at: new Date('2026-12-20T10:00:00Z')
};

test('buildCard is deterministic and the hash changes with the art', () => {
  const a = buildCard(row, { poster: null, backdrop: null, logo: null });
  const b = buildCard({ ...row }, { poster: null, backdrop: null, logo: null });
  const c = buildCard(row, { poster: null, backdrop: null, logo: 'https://l/logo.png' });
  assert.equal(a.hash, b.hash);
  assert.notEqual(a.hash, c.hash);
  const { hash, ...values } = a;
  assert.equal(hashCard(values), hash);
  assert.equal(a.coverUrl, 'https://c/xl.jpg');
  assert.equal(a.description, 'd');
});

test('toPublic falls back to AniList images and formats airing time', () => {
  const plain = toPublic(buildCard(row, { poster: null, backdrop: null, logo: null }));
  assert.equal(plain.images.poster, 'https://c/xl.jpg');
  assert.equal(plain.images.banner, 'https://c/b.jpg');
  assert.equal(plain.images.logo, null);
  assert.deepEqual(plain.nextAiring, { episode: 3, airingAt: Math.floor(Date.parse('2026-12-20T10:00:00Z') / 1000) });
  assert.equal('description' in plain, false);
  const hq = toPublic(buildCard(row, { poster: 'https://p/hq.jpg', backdrop: 'https://p/bd.jpg', logo: 'https://p/lg.png' }), { description: true });
  assert.equal(hq.images.poster, 'https://p/hq.jpg');
  assert.equal(hq.images.banner, 'https://p/bd.jpg');
  assert.equal(hq.description, 'd');
});

test('buildDetail drops adult relations unless allowed, and spoiler tags always', () => {
  const payload = {
    id: 1, title: { romaji: 'R' }, tags: [{ name: 'A', rank: 10, isMediaSpoiler: false }, { name: 'S', rank: 99, isMediaSpoiler: true }],
    relations: { edges: [
      { relationType: 'SEQUEL', node: { id: 2, isAdult: false, title: { romaji: 'Two' }, coverImage: { large: 'https://c/2.jpg' } } },
      { relationType: 'OTHER', node: { id: 3, isAdult: true, title: { romaji: 'Three' } } }
    ] }
  };
  const safe = buildDetail(payload, [], false);
  assert.deepEqual(safe.tags, [{ name: 'A', rank: 10 }]);
  assert.deepEqual(safe.relations.map((r: any) => r.id), [2]);
  assert.deepEqual(buildDetail(payload, [], true).relations.map((r: any) => r.id), [2, 3]);
});

test('slugify: plain ASCII, accents, symbols, apostrophes', () => {
  assert.equal(slugify('Soar High! Isami'), 'soar-high-isami');
  assert.equal(slugify('Pok\u00e9mon: Mezase Pok\u00e9mon Master'), 'pokemon-mezase-pokemon-master');
  assert.equal(slugify("JoJo's Bizarre Adventure"), 'jojos-bizarre-adventure');
  assert.equal(slugify('Tom & Jerry'), 'tom-and-jerry');
  assert.equal(slugify('  --Re:ZERO--  '), 're-zero');
});

test('slugify: Japanese-only or empty text gives nothing, long text is cut on a word', () => {
  assert.equal(slugify('\u65e5\u672c\u8a9e\u306e\u30bf\u30a4\u30c8\u30eb'), '');
  assert.equal(slugify(null), '');
  const long = slugify('word '.repeat(40), 30);
  assert.ok(long.length <= 30 && !long.endsWith('-') && long.split('-').every((w) => w === 'word'));
});

test('makeSlug: English first, then romaji, then native, then "anime"; suffix is stable and hex', () => {
  assert.match(makeSlug({ english: 'Soar High! Isami', romaji: 'x' }, 7), /^soar-high-isami-[0-9a-f]{5}$/);
  assert.match(makeSlug({ english: null, romaji: 'Ookami to Koushinryou' }, 8), /^ookami-to-koushinryou-[0-9a-f]{5}$/);
  assert.match(makeSlug({ native: '\u72fc\u3068\u9999\u8f9b\u6599' }, 9), /^anime-[0-9a-f]{5}$/);
  assert.equal(makeSlug({ english: 'A' }, 7), makeSlug({ english: 'A' }, 7));
  assert.notEqual(slugSuffix(7, 5), slugSuffix(8, 5));
  assert.equal(slugSuffix(7, 8).startsWith(slugSuffix(7, 5)), true);
});

test('assignSlugs: a taken slug (or two titles clashing in one batch) gets a longer suffix, never a duplicate', () => {
  const same = (id: number, length: number) => 'a'.repeat(length); // every id would get the same suffix
  const out = assignSlugs([{ id: 1, title: { english: 'Same' } }, { id: 2, title: { english: 'Same' } }, { id: 3, title: { english: 'Other' } }], new Set(), same);
  assert.equal(out.get(1), 'same-aaaaa');
  assert.equal(out.get(2), 'same-aaaaaa');
  assert.equal(out.get(3), 'other-aaaaa');
  const withTaken = assignSlugs([{ id: 4, title: { english: 'Same' } }], new Set(['same-aaaaa', 'same-aaaaaa']), same);
  assert.equal(withTaken.get(4), 'same-aaaaaaa');
  assert.equal(new Set(out.values()).size, 3);
});

test('slug is in the public card and the detail record', () => {
  assert.equal(toPublic({ ...buildCard(row, { poster: null, backdrop: null, logo: null }), slug: 'r-1e6b7' }).slug, 'r-1e6b7');
  assert.equal(toPublic(buildCard(row, { poster: null, backdrop: null, logo: null })).slug, null);
  assert.equal(buildDetail({ id: 1, title: { romaji: 'R' } }, [], false, 'r-1e6b7').slug, 'r-1e6b7');
  assert.equal(buildDetail({ id: 1, title: { romaji: 'R' } }, [], false).slug, null);
});

console.log(`\n${passed} tests passed`);
