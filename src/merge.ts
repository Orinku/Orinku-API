/** Pure: several AniLink records can share one AniList id (split seasons), so they are merged into one. */
import type { Source } from './adapters/anilink.js';

type Json = Record<string, any>;
export type AnilinkRecord = {
  source: Source; key: string; anilistId: number;
  ids: Json | null; episodes: Json[] | null; artworks: Json[] | null; trailers: Json[] | null;
};

const ORDER: Source[] = ['anidb', 'catalog', 'mapping', 'entry'];
const SCOPE: Record<string, number> = { entry: 0, season: 1, series: 2 };
const list = (v: unknown): Json[] => (Array.isArray(v) ? v : []);
const real = (eps: Json[]) => eps.filter((e) => !e.synthetic).length;
const empty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0);

function unique(items: Json[], key: (item: Json) => string): Json[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(key(item)) ? false : (seen.add(key(item)), true)));
}

/** Gaps in `into` are filled from `from`; values already there win. */
function fill(into: Json, from: Json): void {
  for (const [name, value] of Object.entries(from)) {
    if (name === 'tmdb' && value) fill((into.tmdb ??= { tv: null, movie: [] }), value);
    else if (empty(into[name])) into[name] = value;
  }
}

export function mergeRecords(records: AnilinkRecord[]) {
  // The record with the most real episodes leads; ties go to the better source, then the key.
  const sorted = [...records].sort(
    (a, b) =>
      real(list(b.episodes)) - real(list(a.episodes)) ||
      list(b.episodes).length - list(a.episodes).length ||
      ORDER.indexOf(a.source) - ORDER.indexOf(b.source) ||
      a.key.localeCompare(b.key, 'en', { numeric: true })
  );
  const mappings: Json = {};
  for (const record of sorted) if (record.ids) fill(mappings, structuredClone(record.ids));
  return {
    mappings,
    episodes: list(sorted.find((r) => list(r.episodes).length > 0)?.episodes),
    artworks: unique(sorted.flatMap((r) => list(r.artworks)), (a) => `${a.source}|${a.url}`),
    trailers: unique(
      sorted.flatMap((r) => list(r.trailers)).sort((a, b) => (SCOPE[a.scope] ?? 3) - (SCOPE[b.scope] ?? 3)),
      (t) => (t.id ? `${t.site}:${t.id}` : String(t.url))
    )
  };
}
