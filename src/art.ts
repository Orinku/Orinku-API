/** Best poster / backdrop / logo out of a title's artworks. Not used by any route yet: for the spotlight customisation. Pure. */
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
