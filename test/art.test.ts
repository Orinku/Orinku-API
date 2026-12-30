import assert from 'node:assert/strict';
import { pickPoster, type Artwork } from '../src/art.js';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
};

const poster = (source: string, url: string, extra: Partial<Artwork> = {}): Artwork => ({ type: 'poster', source, url, ...extra });

test('only TMDB and TheTVDB posters count', () => {
  assert.equal(pickPoster([poster('aod', 'https://a/low.jpg', { score: 99 }), poster('ani-zip', 'https://a/zip.jpg', { score: 99 })]), null);
  assert.equal(pickPoster([{ type: 'background', source: 'tvdb', url: 'https://a/bg.jpg' }, { type: 'logo', source: 'tmdb', url: 'https://a/logo.png' }]), null);
});

test('English beats a higher score, then an untagged poster beats other languages', () => {
  assert.equal(pickPoster([poster('tvdb', 'https://a/jpn.jpg', { language: 'jpn', score: 9 }), poster('tmdb', 'https://a/en.jpg', { language: 'en', score: 1 })]), 'https://a/en.jpg');
  assert.equal(pickPoster([poster('tvdb', 'https://a/fra.jpg', { language: 'fra', score: 9 }), poster('tmdb', 'https://a/none.jpg', { language: null, score: 1 })]), 'https://a/none.jpg');
});

test('ties fall to provider score, then width', () => {
  assert.equal(pickPoster([poster('tmdb', 'https://a/5.jpg', { language: 'en', score: 5 }), poster('tvdb', 'https://a/7.jpg', { language: 'eng', score: 7 })]), 'https://a/7.jpg');
  assert.equal(pickPoster([poster('tmdb', 'https://a/small.jpg', { score: 5, width: 300 }), poster('tvdb', 'https://a/wide.jpg', { score: 5, width: 680 })]), 'https://a/wide.jpg');
});

test('missing or broken input gives null', () => {
  assert.equal(pickPoster(null), null);
  assert.equal(pickPoster(undefined), null);
  assert.equal(pickPoster([]), null);
  assert.equal(pickPoster([poster('tvdb', 'not a url')]), null);
});

console.log(`${passed} passed`);
