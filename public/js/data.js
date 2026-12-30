export const O = 'orinku', I = 'indexer', A = 'anilink';
export const NAMES = { orinku: 'Orinku', indexer: 'AniList indexer', anilink: 'AniLink' };
export const inOrder = (sources) => Object.keys(NAMES).filter((s) => sources.includes(s));

const P = (name, note, extra = {}) => ({ name, note, ...extra });
const page = P('page', 'Page number, from 1.', { placeholder: '1' });
const perPage = (n, max = 50) => P('per_page', 'Results per page. Default ' + n + ', at most ' + max + '.', { placeholder: String(n), value: '5' });
const adult = P('isAdult', 'Include adult titles.', { check: true });
const typeP = P('type', 'sub, dub or all. Default all.', { options: ['all', 'sub', 'dub'] });
const id = P('id', 'The title\'s slug, or its AniList id.', { path: true, value: '1' });
const letter = P('letter', 'A to Z, or other for titles that start with anything else (digits, symbols, other scripts).', { path: true, value: 'a' });
const episode = P('episode', 'Episode number, such as 5 (or 24.5).', { path: true, value: '1' });
const tz = P('timezone', 'IANA time zone that decides where the day ends. Default UTC.', { placeholder: 'Asia/Tokyo' });
const SORTS = ['POPULARITY', 'SCORE', 'TRENDING', 'START_DATE', 'FAVOURITES', 'UPDATED_AT', 'ID'].flatMap((k) => [k + '_DESC', k + '_ASC']);
const filters = (n, q) => [
  P('q', 'Words to find in titles and synonyms.', q ? { value: q } : {}),
  P('genre', 'Genre name. Repeat it to require several. In the form, separate with commas.', { list: true, placeholder: 'Action, Drama' }),
  P('tag', 'Tag name. Repeat it to require several.', { list: true, placeholder: 'Isekai' }),
  P('year', 'Season year.', { placeholder: '2024' }),
  P('season', 'WINTER, SPRING, SUMMER or FALL.', { options: ['WINTER', 'SPRING', 'SUMMER', 'FALL'] }),
  P('format', 'TV, TV_SHORT, MOVIE, SPECIAL, OVA, ONA or MUSIC.', { options: ['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'] }),
  P('status', 'FINISHED, RELEASING, NOT_YET_RELEASED, CANCELLED or HIATUS.', { options: ['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'] }),
  P('sort', 'Default POPULARITY_DESC. Also SCORE, TRENDING, START_DATE, FAVOURITES, UPDATED_AT and ID, each with _DESC or _ASC.', { options: SORTS }),
  page, perPage(n), adult
];
const E = (path, what, sources, params = [], more = '') => ({ path, what, sources, params, more });
const PAGED = 'Answers with <code>page</code>, <code>perPage</code>, <code>total</code>, <code>hasNextPage</code> and <code>results</code>.';
const SCHED = ' Each entry has <code>type</code>, <code>episode</code>, <code>episodeEnd</code> (a batch drop is one entry), <code>airingAt</code> (Unix seconds, <code>null</code> while a delayed episode has no date), <code>timeKnown</code>, <code>dateKnown</code>, <code>delayed</code>, <code>movedFrom</code>, <code>aired</code>, <code>isFinal</code> and <code>anime</code> with <code>totalEpisodes</code>.';
const MEDIA = ' Each result adds <code>background</code>, <code>logos</code> and <code>trailers</code>: see <a href="/docs#obj-media">those fields</a>.';

export const GROUPS = [
  ['browse', 'Search and browse', [
    E('/search', 'Search by title', [I, O], [P('query', 'Required, may be empty. Every word must match a title or synonym.', { value: 'naruto', required: true, keep: true }), page, perPage(20), adult], 'Most popular first. Results leave out <code>tags</code>. ' + PAGED),
    E('/az-list/{letter}', 'Titles by first letter, A to Z', [I, O], [letter, page, perPage(20), adult], 'Sorted by title (English, else romaji). <code>other</code> collects every title that does not start with a letter. Answers with <code>letter</code> and then ' + PAGED.replace('Answers with ', '')),
    E('/multi-search', 'Search and filter together, 30 per page', [I, O], filters(30, 'sword'), 'Filters combine: a title must match all of them. ' + PAGED)
  ]],
  ['collections', 'Collections', [
    E('/trending', 'Trending now', [I, A, O], [page, perPage(20), adult], PAGED + MEDIA),
    E('/popular', 'Most popular of all time', [I, A, O], [page, perPage(20), adult], PAGED + MEDIA),
    E('/recent', 'Airing now, newest start first', [I, A, O], [page, perPage(20), adult], PAGED + MEDIA),
    E('/upcoming', 'Not released yet, most popular first', [I, A, O], [page, perPage(20), adult], PAGED + MEDIA),
    E('/spotlight', '10 trending titles with a banner', [I, A, O], [adult], 'Answers with <code>results</code> only, each with its <code>description</code>.' + MEDIA)
  ]],
  ['schedule', 'Airing schedule', [
    E('/schedule', 'Any day or range, sub, dub or both', [O], [
      P('date', 'One day, YYYY-MM-DD.', { placeholder: '2027-01-05' }),
      P('from', 'First day of a range. Default today.', { placeholder: '2027-01-01' }),
      P('to', 'Last day of a range, at most 31 days after from. Default 6 days after from.', { placeholder: '2027-01-07' }),
      tz, typeP, adult
    ], 'No paging. Answers with <code>timezone</code>, <code>today</code>, <code>range</code> (<code>requested</code>, <code>served</code>), <code>coverage</code> (<code>from</code>, <code>to</code>, <code>pastDays</code>, <code>futureDays</code>: how far the database reaches, so a client can draw that many days) and <code>days</code>. Each day has <code>date</code>, <code>isToday</code> and <code>entries</code>.' + SCHED),
    E('/schedule/thisweek', 'Yesterday, today and the next 5 days', [O], [tz, typeP, adult], 'Seven days in one response, no paging. The same shape as <code>/schedule</code>.' + SCHED),
    E('/schedule/today', 'Today only', [O], [tz, typeP, adult], 'One day, the same shape as <code>/schedule</code>.' + SCHED),
    E('/schedule/{id}', 'Next episodes of one title', [O], [id, P('limit', 'Upcoming episodes per side. Default 5, at most 25.', { placeholder: '5' }), adult], '<code>404</code> for an adult title unless <code>isAdult=true</code>. Answers with <code>totalEpisodes</code> (<code>totalEpisodesSource</code>: <code>anilist</code> or <code>anilink</code>), <code>status</code>, <code>hasDub</code>, <code>dubPartial</code> and, for <code>sub</code> and <code>dub</code>, <code>next</code>, <code>upcoming</code> and <code>lastAired</code>. Times are Unix seconds; <code>airingAt</code> is <code>null</code> for a delayed episode with no new date.')
  ]],
  ['title', 'One title', [
    E('/info/{id}', 'Full details, artwork and trailers', [I, A, O], [id, adult], 'Everything a title page needs, apart from the episode list: AniList details, plus <code>artworks</code> and <code>trailers</code> from AniLink. Up to 10 recommendations and Japanese voice actors. See <a href="/docs#obj-info">full details</a>.'),
    E('/info/{id}/tooltip', 'A small record for a hover card', [I, A, O], [id, adult], 'Read with a single database query. See <a href="/docs#obj-tooltip">the response</a>.'),
    E('/op-ed/{id}/{episode}', 'Intro and outro times for one episode', [O], [id, episode, adult], 'Answers with <code>id</code>, <code>malId</code>, <code>episode</code>, <code>op</code> and <code>ed</code>, each <code>{ start, end }</code> in seconds or <code>null</code>. <code>404</code> when nothing is known for that episode. The times come from the Ani-Skip dump, matched by MAL id and refreshed daily. When several people submitted times, the best voted one is used.'),
    E('/count/{id}', 'Episodes aired so far, subbed and dubbed', [O], [id, adult], 'Answers with <code>id</code>, <code>malId</code>, <code>sub</code> and <code>dub</code>, each <code>{ count, airedAt, source }</code> or <code>null</code>. <code>count</code> is the highest episode number aired, never more than AniList\'s total episodes when it has one. <code>source</code> is <code>feed</code>, <code>schedule</code> or <code>finished</code> (a finished title\'s total, sub only). <code>airedAt</code> is when that episode aired, or <code>null</code> when the count was capped. <code>404</code> when neither is known. From the AniSchedule feeds (adult titles included, as subbed), checked every 30 minutes: a count only ever goes up and is kept after a title leaves the feeds.'),
    E('/anime/{id}/episodes', 'Episodes and mapping ids', [A, O], [id, adult], 'Also answers at <code>/episodes/{id}</code>. See <a href="/docs#obj-episodes">the response</a>.'),
    E('/anime/{id}/characters', 'Characters and voice actors', [I], [id, page, P('per_page', 'At most 50. Leave it out to get everything.', { value: '5' }), adult], 'Answers with <code>characters</code>, plus paging fields when <code>per_page</code> is set.'),
    E('/anime/{id}/relations', 'Sequels, prequels and side stories', [I], [id, page, P('per_page', 'At most 50. Leave it out to get everything.'), adult], 'Answers with <code>id</code>, <code>title</code> and <code>relations</code>.'),
    E('/anime/{id}/recommendations', 'What to watch next', [I], [id, page, P('per_page', 'At most 50. Leave it out to get everything.', { value: '5' }), adult], 'Answers with <code>recommendations</code>, plus paging fields when <code>per_page</code> is set.')
  ]],
  ['reference', 'Reference lists', [
    E('/genres', 'Every genre name', [I], [adult], 'Use these names with <code>genre</code>. <code>isAdult=true</code> adds Hentai.'),
    E('/tags', 'Every tag name', [I], [], 'Use these names with <code>tag</code>.')
  ]],
  ['system', 'System', [
    E('/health', 'Database checks and last sync', [O], [], 'Answers <code>ok</code>, <code>degraded</code> (a source database has a problem) or <code>down</code> with status 503.'),
    E('/health/live', 'Is the server up?', [O], [], 'Touches no database, so it is cheap to ping.')
  ]]
];

export const ENDPOINTS = GROUPS.flatMap(([, , list]) => list);
export const slugify = (path) => 'ep-' + (path.replace(/[{}]/g, '').replace(/^\//, '').replace(/\//g, '-') || 'index');

export function buildPath(ep, values) {
  let path = ep.path;
  const query = new URLSearchParams();
  for (const p of ep.params) {
    const raw = values[p.name];
    const value = p.check ? (raw ? 'true' : '') : String(raw ?? '').trim();
    if (p.path) path = path.replace('{' + p.name + '}', encodeURIComponent(value || p.value || '1'));
    else if (p.list) value.split(',').map((v) => v.trim()).filter(Boolean).forEach((v) => query.append(p.name, v));
    else if (value || p.keep) query.append(p.name, value);
  }
  const text = query.toString();
  return path + (text ? '?' + text : '');
}

export const defaults = (ep) => Object.fromEntries(ep.params.filter((p) => p.value && !p.check).map((p) => [p.name, p.value]));

export function matchPath(raw) {
  const [path, qs = ''] = raw.split('?');
  for (const ep of ENDPOINTS) {
    const pattern = new RegExp('^' + ep.path.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)') + '$');
    const m = pattern.exec(path);
    if (!m) continue;
    const values = { ...(m.groups ? Object.fromEntries(Object.entries(m.groups).map(([k, v]) => [k, decodeURIComponent(v)])) : {}) };
    const query = new URLSearchParams(qs);
    for (const p of ep.params) {
      if (p.path) continue;
      const all = query.getAll(p.name);
      if (!all.length) continue;
      values[p.name] = p.check ? all[0] === 'true' : p.list ? all.join(', ') : all[0];
    }
    return { ep, values };
  }
  return null;
}

export const SAMPLES = {
  list: `{
  "id": 1,                        // AniList id, accepted in paths
  "orinkuId": 1,                  // internal, not accepted in paths
  "slug": "cowboy-bebop-1a2b3",   // accepted in paths, best for links
  "title": { "romaji": "Cowboy Bebop", "english": "Cowboy Bebop", "native": "カウボーイビバップ" },
  "bannerImage": "https://…",
  "coverImage": { "large": "https://…", "extraLarge": "https://…", "color": "#f1785d", "poster": "https://…" },
  "format": "TV", "season": "SPRING", "seasonYear": 1998,
  "episodes": 26, "duration": 24, "status": "FINISHED",
  "averageScore": 86, "meanScore": 86, "popularity": 400000, "favourites": 28000,
  "genres": ["Action", "Sci-Fi"],
  "source": "ORIGINAL", "countryOfOrigin": "JP", "isAdult": false,
  "studios": { "nodes": [{ "name": "Sunrise", "isAnimationStudio": true }] },
  "nextAiringEpisode": null,
  "startDate": { "year": 1998, "month": 4, "day": 3 },
  "endDate": { "year": 1999, "month": 4, "day": 24 }
}`,
  media: `{
  "background": "https://…",
  "logos": { "english": "https://…", "japanese": null },
  "trailers": [{
    "id": "…", "url": "https://www.youtube.com/watch?v=…", "site": "youtube",
    "name": null, "type": null, "scope": "entry", "source": "anilist",
    "language": null, "thumbnail": "https://…"
  }]
}`,
  tooltip: `{
  "id": 1, "orinkuId": 1, "slug": "cowboy-bebop-1a2b3",
  "title": { "romaji": "Cowboy Bebop", "english": "Cowboy Bebop", "native": "カウボーイビバップ" },
  "coverImage": { "large": "https://…", "extraLarge": "https://…", "color": "#f1785d", "poster": "https://…" },
  "bannerImage": "https://…",
  "description": "…",
  "genres": ["Action", "Sci-Fi"],
  "format": "TV", "status": "FINISHED", "episodes": 26, "seasonYear": 1998,
  "averageScore": 86, "meanScore": 86,
  "nextAiringEpisode": null,     // { "episode", "airingAt", "timeUntilAiring" } while airing
  "background": "https://…",
  "trailers": [{ "id": "…", "url": "https://…", "site": "youtube", "thumbnail": "https://…" }]
}`,
  info: `{
  // everything in a list title, and:
  "idMal": 1,
  "description": "…",
  "trending": 12,
  "tags": [{ "name": "Space", "rank": 90, "isMediaSpoiler": false }],
  "synonyms": ["…"], "hashtag": "…", "siteUrl": "https://anilist.co/anime/1",
  "trailer": { "id": "…", "site": "youtube", "thumbnail": "https://…" },
  "characters": { "edges": [{ "role": "MAIN", "node": {}, "voiceActors": [] }] },
  "staff": { "edges": [] },
  "relations": { "edges": [{ "relationType": "SIDE_STORY", "node": {} }] },
  "recommendations": { "nodes": [{ "rating": 100, "mediaRecommendation": {} }] },
  "externalLinks": [], "streamingEpisodes": [],
  "stats": { "scoreDistribution": [], "statusDistribution": [] },

  // from AniLink; empty lists when it has none
  "artworks": [{
    "url": "https://…", "thumbnail": "https://…", "type": "logo",
    "width": 800, "height": 310, "language": "eng",
    "source": "tvdb", "providerType": null, "score": 100, "includesText": true
  }],
  "trailers": [{
    "id": "…", "url": "https://www.youtube.com/watch?v=…", "site": "youtube",
    "name": null, "type": null, "scope": "entry", "source": "anilist",
    "language": null, "thumbnail": "https://…"
  }]
}`,
  episodes: `{
  "id": 1, "orinkuId": 1, "slug": "cowboy-bebop-1a2b3",
  "totalEpisodes": 26,
  "mappings": {
    "anidb": 23, "mal": 1, "anilist": 1, "kitsu": 1, "tvdb": 76885,
    "tmdb": { "tv": 30991, "movie": [] }, "imdb": ["tt0213338"],
    "livechart": null, "anisearch": null, "animePlanet": null, "animeNewsNetwork": null,
    "animeCountdown": null, "simkl": null, "notifyMoe": null
  },
  "episodes": [{
    "number": 1, "season": 1, "episode": 1, "absoluteNumber": 1,
    "title": "Asteroid Blues", "titleEn": "Asteroid Blues",
    "overview": "…", "overviewEn": "…",
    "aired": "1998-10-24", "image": "https://…", "imageSource": "tvdb"
  }],
  "updatedAt": "2026-12-25 12:00:00+00"
}`
};

export function snippets(path) {
  const url = location.origin.startsWith('http') ? location.origin : 'https://your-server';
  const [p, qs] = path.split('?');
  const params = qs ? [...new URLSearchParams(qs)] : [];
  const py = params.length ? 'params={' + params.map(([k, v]) => JSON.stringify(k) + ': ' + JSON.stringify(v)).join(', ') + '}' : '';
  return {
    curl: 'curl "' + url + path + '"',
    javascript: 'const res = await fetch("' + url + path + '");\nconst data = await res.json();\nconsole.log(data);',
    python: 'import requests\n\nres = requests.get("' + url + p + '"' + (py ? ', ' + py : '') + ')\nprint(res.json())'
  };
}
