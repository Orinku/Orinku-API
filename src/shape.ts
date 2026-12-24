/** Pure port of the indexer's JSON shaping (AniList-Indexer app.py), so responses match it. */
type Json = Record<string, any>;

const TOP = 'id orinkuId slug idMal title description coverImage bannerImage format season seasonYear episodes duration status averageScore meanScore popularity favourites trending genres tags source countryOfOrigin isAdult hashtag synonyms siteUrl trailer studios mainStudios updatedAt nextAiringEpisode startDate endDate characters staff relations recommendations externalLinks streamingEpisodes stats _extrasAt';
const MEDIA_REF = 'id title coverImage bannerImage isAdult format episodes status meanScore averageScore popularity genres startDate';
const words = (spec: Record<string, string>) => Object.fromEntries(Object.entries(spec).map(([k, v]) => [k, v.split(' ')]));
const BY_PATH = words({
  '': TOP, studios: 'nodes', mainStudios: 'nodes', 'studios.nodes': 'id name isAnimationStudio siteUrl',
  'mainStudios.nodes': 'name isAnimationStudio', tags: 'name rank isMediaSpoiler', relations: 'edges',
  'relations.edges': 'relationType node',
  'relations.edges.node': 'id title coverImage bannerImage isAdult format type status episodes chapters meanScore averageScore popularity startDate',
  recommendations: 'pageInfo nodes', 'recommendations.nodes': 'rating mediaRecommendation',
  'recommendations.nodes.mediaRecommendation': MEDIA_REF, characters: 'pageInfo edges',
  'characters.edges': 'role node voiceActors', 'characters.edges.node': 'id name image',
  'characters.edges.voiceActors': 'id name image languageV2', staff: 'edges', 'staff.edges': 'role node',
  'staff.edges.node': 'id name image', externalLinks: 'url site type', streamingEpisodes: 'title thumbnail url site',
  stats: 'scoreDistribution statusDistribution', 'stats.scoreDistribution': 'score amount', 'stats.statusDistribution': 'status amount'
});
const BY_KEY = words({
  title: 'romaji english native', coverImage: 'large extraLarge medium color', trailer: 'id site thumbnail',
  nextAiringEpisode: 'episode airingAt timeUntilAiring', startDate: 'year month day', endDate: 'year month day',
  pageInfo: 'total currentPage hasNextPage perPage', name: 'full native userPreferred', image: 'large medium'
});

/** jsonb returns keys in its own order; this puts them back into the indexer's order. */
export function ordered(value: any, path = ''): any {
  if (Array.isArray(value)) return value.map((v) => ordered(v, path));
  if (!value || typeof value !== 'object') return value;
  const spec = BY_PATH[path] ?? BY_KEY[path.slice(path.lastIndexOf('.') + 1)] ?? [];
  const rank = (k: string) => (spec.indexOf(k) + 1 || spec.length + 1);
  return Object.fromEntries(
    Object.keys(value)
      .sort((a, b) => rank(a) - rank(b))
      .map((k) => [k, ordered(value[k], path ? `${path}.${k}` : k)])
  );
}

export const pick = (d: Json, keys: string[]): Json => Object.fromEntries(keys.filter((k) => k in d).map((k) => [k, d[k]]));

export function freshAiring(x: Json, now = Math.floor(Date.now() / 1000)): Json {
  const a = x.nextAiringEpisode;
  if (a?.airingAt != null) x.nextAiringEpisode = { ...a, timeUntilAiring: Math.max(0, a.airingAt - now) };
  return x;
}

const LIST_KEYS = 'id orinkuId slug title bannerImage format season seasonYear episodes duration status averageScore meanScore popularity favourites genres tags source countryOfOrigin isAdult nextAiringEpisode startDate endDate'.split(' ');

export function slim(x: Json, opts: { tags?: boolean; description?: boolean; color?: boolean; strict: boolean }): Json {
  const cover = x.coverImage ?? {};
  const main = x.mainStudios ?? {
    nodes: (x.studios?.nodes ?? []).filter((s: Json) => s.isAnimationStudio).map((s: Json) => ({ name: s.name, isAnimationStudio: s.isAnimationStudio }))
  };
  const out = pick(x, opts.tags === false ? LIST_KEYS.filter((k) => k !== 'tags') : LIST_KEYS);
  if (opts.description) out.description = x.description ?? null;
  out.coverImage = pick(cover, opts.color || !opts.strict ? ['large', 'extraLarge', 'color'] : ['large', 'extraLarge']);
  out.studios = main;
  return ordered(freshAiring(out));
}

function node(n: any, keys: string[], cover: string[]): any {
  if (!n || typeof n !== 'object') return n;
  const out = pick(n, keys);
  if (out.coverImage && typeof out.coverImage === 'object') out.coverImage = pick(out.coverImage, cover);
  return out;
}

const RELATION_INFO = 'id title coverImage format type status episodes meanScore'.split(' ');
export const RELATION_ROUTE = 'id title coverImage bannerImage format type status episodes chapters meanScore averageScore popularity startDate'.split(' ');
const REC_INFO = 'id title coverImage format episodes status meanScore averageScore'.split(' ');
export const REC_ROUTE = 'id title coverImage bannerImage format episodes status meanScore averageScore popularity genres startDate'.split(' ');

export const strictEdges = (edges: Json[] | undefined, keys: string[], cover: string[], strict: boolean): Json[] =>
  strict ? (edges ?? []).map((e) => ({ ...e, node: node(e.node, keys, cover) })) : (edges ?? []);
export const strictRecs = (nodes: Json[] | undefined, keys: string[], cover: string[], strict: boolean): Json[] =>
  strict ? (nodes ?? []).map((r) => ({ ...r, mediaRecommendation: node(r.mediaRecommendation, keys, cover) })) : (nodes ?? []);

export function strictInfo(m: Json, strict: boolean): Json {
  if (!strict) return m;
  delete m.updatedAt;
  for (const e of m.characters?.edges ?? []) {
    if (e.node?.name) e.node.name = pick(e.node.name, ['full', 'native']);
    if (e.node?.image) e.node.image = pick(e.node.image, ['large']);
  }
  if (m.relations) m.relations.edges = strictEdges(m.relations.edges, RELATION_INFO, ['large'], true);
  if (m.recommendations) m.recommendations.nodes = strictRecs(m.recommendations.nodes, REC_INFO, ['large'], true);
  return m;
}

/** End of today / of the Monday-to-Sunday week in an IANA time zone. Throws on an unknown zone. */
export function windowEnd(period: 'today' | 'thisweek', timeZone: string, now = new Date()): Date {
  const format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const wall = (date: Date) => {
    const p = Object.fromEntries(format.formatToParts(date).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  };
  const local = new Date(wall(now));
  const days = period === 'today' ? 1 : 7 - ((local.getUTCDay() + 6) % 7);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days);
  let guess = midnight;
  for (let i = 0; i < 2; i++) guess = midnight - (wall(new Date(guess)) - guess);
  return new Date(guess);
}
