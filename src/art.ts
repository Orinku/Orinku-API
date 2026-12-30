/** Best poster / backdrop / logo out of a title's artworks, and the extras that lists and tooltips carry. Pure. */
export type Artwork = {
  url: string;
  thumbnail?: string | null;
  width?: number | null;
  height?: number | null;
  language?: string | null;
  type: string; // poster | background | logo | icon | screencap | photo | clearart | unknown
  source?: string | null; // tvdb | tmdb | ani-zip | aod
  score?: number | null;
  includesText?: boolean | null;
};

export type PickedArt = { poster: string | null; backdrop: string | null; logo: string | null };

const isUrl = (value: unknown): value is string => typeof value === 'string' && /^https?:\/\//i.test(value);

const compare = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
};

function pickBest(list: Artwork[], rank: (artwork: Artwork) => number[]): string | null {
  let best: Artwork | null = null;
  let bestRank: number[] = [];
  for (const artwork of list) {
    const r = rank(artwork);
    if (!best || compare(r, bestRank) > 0) {
      best = artwork;
      bestRank = r;
    }
  }
  return best?.url ?? null;
}

const langRank = (language?: string | null) =>
  language === 'en' || language === 'eng' ? 2 : !language || language === 'xx' ? 1 : 0;

/** Artworks usable as HQ images: real URLs, and not AniLink's low-res catalog poster (source "aod"). */
function usable(list: Artwork[]): Artwork[] {
  return list.filter((a) => a && isUrl(a.url) && a.source !== 'aod');
}

const widthOk = (a: Artwork) => (a.width == null || a.width >= 1280 ? 1 : 0);

/**
 * Best poster / backdrop / logo out of everything AniLink knows about a title.
 *  - poster:   English, then null language, then others; then provider score, then size
 *  - backdrop: text-free first, wide enough (>=1280), no language, then score, then size
 *  - logo:     English first, then score, then size
 */
export function pickArtworks(artworks: Artwork[] | null | undefined): PickedArt {
  const list = usable(artworks ?? []);
  const byType = (type: string) => list.filter((a) => a.type === type);
  return {
    poster: pickBest(byType('poster'), (a) => [langRank(a.language), a.score ?? 0, a.width ?? 0]),
    backdrop: pickBest(byType('background'), (a) => [
      a.includesText === true ? 0 : 1,
      widthOk(a),
      a.language ? 0 : 1,
      a.score ?? 0,
      a.width ?? 0
    ]),
    logo: pickBest(byType('logo'), (a) => [langRank(a.language), a.score ?? 0, a.width ?? 0])
  };
}

/** The poster shown next to AniList's cover: AniLink's best one from TMDB or TheTVDB. English first, then untagged, then provider score, then size. Null when there is none. */
export function pickPoster(artworks: Artwork[] | null | undefined): string | null {
  const posters = usable(artworks ?? []).filter((a) => a.type === 'poster' && (a.source === 'tmdb' || a.source === 'tvdb'));
  return pickBest(posters, (a) => [langRank(a.language), a.score ?? 0, a.width ?? 0]);
}

/** Up to `max` distinct backgrounds for a detail-page gallery (text-free and wide first). */
export function backgroundGallery(artworks: Artwork[] | null | undefined, max = 8): string[] {
  const seen = new Set<string>();
  return usable(artworks ?? [])
    .filter((a) => a.type === 'background')
    .sort((a, b) => compare([b.includesText === true ? 0 : 1, widthOk(b), b.score ?? 0, b.width ?? 0], [a.includesText === true ? 0 : 1, widthOk(a), a.score ?? 0, a.width ?? 0]))
    .map((a) => a.url)
    .filter((url) => (seen.has(url) ? false : (seen.add(url), true)))
    .slice(0, max);
}

/** The best logo in one language, or null. */
function logoIn(logos: Artwork[], languages: (string | null)[]): string | null {
  return pickBest(logos.filter((a) => languages.includes(a.language || null)), (a) => [a.score ?? 0, a.width ?? 0]);
}

/**
 * English and Japanese logos. TheTVDB tags "eng" / "jpn", TMDB "en" / "ja". A title's only logo, if untagged,
 * fills both. Otherwise an untagged one may stand in for English only. Other languages are never used.
 */
export function pickLogos(artworks: Artwork[] | null | undefined): { english: string | null; japanese: string | null } {
  const logos = usable(artworks ?? []).filter((a) => a.type === 'logo');
  const only = logos.length === 1 && [null, 'xx'].includes(logos[0]!.language || null) ? logos[0]!.url : null;
  if (only) return { english: only, japanese: only };
  return {
    english: logoIn(logos, ['en', 'eng']) ?? logoIn(logos, [null, 'xx']),
    japanese: logoIn(logos, ['ja', 'jpn'])
  };
}

type Json = Record<string, any>;
const MAX_TRAILERS = 3; // /info has them all
const WATCH: Record<string, string> = { youtube: 'https://www.youtube.com/watch?v=', dailymotion: 'https://www.dailymotion.com/video/' };

/** AniList's own trailer in the shape of AniLink's, for titles AniLink has no trailer for. */
function fromAniList(trailer: Json | null | undefined): Json[] {
  const site = String(trailer?.site ?? '').toLowerCase();
  if (!trailer?.id || !Object.hasOwn(WATCH, site)) return [];
  return [{
    source: 'anilist', scope: 'entry', site, id: trailer.id, url: WATCH[site] + encodeURIComponent(trailer.id),
    thumbnail: trailer.thumbnail ?? null, name: null, type: null, language: null
  }];
}

/** Stored trailers are already sorted best first: this title's own, then its season's, then the series'. */
export function pickTrailers(stored: Json[] | null | undefined, anilist: Json | null | undefined): Json[] {
  return stored?.length ? stored.slice(0, MAX_TRAILERS) : fromAniList(anilist);
}

/** What schedule, collection and tooltip results add to a title. */
export function pickMedia(artworks: Artwork[] | null | undefined, trailers: Json[] | null | undefined, anilistTrailer: Json | null | undefined) {
  return { background: pickArtworks(artworks).backdrop, logos: pickLogos(artworks), trailers: pickTrailers(trailers, anilistTrailer) };
}
