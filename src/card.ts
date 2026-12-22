/**
 * Pure functions (no database, no config): turning source records into cards and API shapes.
 * Kept side-effect free so they are easy to unit test (npm test).
 */
import { createHash } from 'node:crypto';

// ---------------------------------------------------------------- types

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

/** What the indexer adapter returns for one title (only the fields a card needs). */
export type IndexerCardRow = {
  id: number;
  mal_id: number | null;
  title: { romaji?: string | null; english?: string | null; native?: string | null } | null;
  description: string | null;
  cover_image: { large?: string | null; extraLarge?: string | null; color?: string | null } | null;
  banner_image: string | null;
  format: string | null;
  status: string | null;
  season: string | null;
  season_year: number | null;
  start_key: number | null;
  episodes: number | null;
  duration: number | null;
  average_score: number | null;
  mean_score: number | null;
  popularity: number | null;
  favourites: number | null;
  trending: number | null;
  genres: string[] | null;
  is_adult: boolean;
  next_episode: number | null;
  next_airing_at: Date | null;
};

/** One row of title_card (without bookkeeping columns). */
export type CardValues = {
  anilistId: number;
  malId: number | null;
  titleRomaji: string | null;
  titleEnglish: string | null;
  titleNative: string | null;
  format: string | null;
  status: string | null;
  season: string | null;
  seasonYear: number | null;
  startKey: number | null;
  episodes: number | null;
  duration: number | null;
  averageScore: number | null;
  meanScore: number | null;
  popularity: number;
  favourites: number;
  trending: number;
  genres: string[];
  isAdult: boolean;
  description: string | null;
  coverUrl: string | null;
  coverColor: string | null;
  bannerUrl: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  logoUrl: string | null;
  nextEpisode: number | null;
  nextAiringAt: Date | null;
};

// ---------------------------------------------------------------- small helpers

export const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'] as const;

/** AniList seasons: Jan-Mar winter, Apr-Jun spring, Jul-Sep summer, Oct-Dec fall (UTC). */
export function currentSeason(date: Date): { season: (typeof SEASONS)[number]; year: number } {
  const month = date.getUTCMonth(); // 0-11
  return { season: SEASONS[Math.floor(month / 3)]!, year: date.getUTCFullYear() };
}

const isUrl = (value: unknown): value is string => typeof value === 'string' && /^https?:\/\//i.test(value);

/** AniList descriptions are HTML-ish (<br>, <i>, entities). Returns plain text, cut at a word boundary. */
export function plainText(html: unknown, max = 600): string | null {
  if (typeof html !== 'string' || !html.trim()) return null;
  let text = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&') // last, so "&amp;quot;" is not decoded twice
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length > max) text = text.slice(0, max).replace(/\s+\S*$/, '') + '\u2026';
  return text || null;
}

// ---------------------------------------------------------------- artwork picking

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

// ---------------------------------------------------------------- slugs

/** "Soar High! Isami" -> "soar-high-isami". ASCII only; empty when nothing usable is left (e.g. a Japanese-only title). */
export function slugify(text: string | null | undefined, maxLength = 60): string {
  const base = (text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // accents
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u2019`]/g, '') // "don't" -> "dont"
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (base.length <= maxLength) return base;
  const cut = base.slice(0, maxLength);
  const lastDash = cut.lastIndexOf('-');
  return (lastDash > 20 ? cut.slice(0, lastDash) : cut).replace(/-+$/, '');
}

export const SLUG_SUFFIX_MIN = 5;

/** Short, stable and not guessable from the AniList id: the first `length` hex digits of sha1("orinku:<id>"). */
export function slugSuffix(anilistId: number, length: number): string {
  return createHash('sha1').update(`orinku:${anilistId}`).digest('hex').slice(0, length);
}

type SlugTitle = { english?: string | null; romaji?: string | null; native?: string | null };

/** `<english or romaji title>-<suffix>`, e.g. "soar-high-isami-1e6b7". */
export function makeSlug(title: SlugTitle, anilistId: number, suffixLength = SLUG_SUFFIX_MIN, suffixOf = slugSuffix): string {
  const base = slugify(title.english) || slugify(title.romaji) || slugify(title.native) || 'anime';
  return `${base}-${suffixOf(anilistId, suffixLength)}`;
}

/** Slugs for titles that have none yet. Deterministic; a slug that is already taken gets a longer suffix. */
export function assignSlugs(
  items: Array<{ id: number; title: SlugTitle }>,
  taken: ReadonlySet<string> = new Set(),
  suffixOf = slugSuffix
): Map<number, string> {
  const used = new Set(taken);
  const out = new Map<number, string>();
  for (const item of items) {
    let length = SLUG_SUFFIX_MIN;
    let slug = makeSlug(item.title, item.id, length, suffixOf);
    while (used.has(slug) && length < 40) slug = makeSlug(item.title, item.id, ++length, suffixOf);
    used.add(slug);
    out.set(item.id, slug);
  }
  return out;
}

// ---------------------------------------------------------------- cards

export function hashCard(values: CardValues): string {
  return createHash('sha1').update(JSON.stringify(values)).digest('hex');
}

export function buildCard(row: IndexerCardRow, art: PickedArt): CardValues & { hash: string } {
  const cover = row.cover_image ?? {};
  const values: CardValues = {
    anilistId: row.id,
    malId: row.mal_id ?? null,
    titleRomaji: row.title?.romaji ?? null,
    titleEnglish: row.title?.english ?? null,
    titleNative: row.title?.native ?? null,
    format: row.format ?? null,
    status: row.status ?? null,
    season: row.season ?? null,
    seasonYear: row.season_year ?? null,
    startKey: row.start_key ?? null,
    episodes: row.episodes ?? null,
    duration: row.duration ?? null,
    averageScore: row.average_score ?? null,
    meanScore: row.mean_score ?? null,
    popularity: row.popularity ?? 0,
    favourites: row.favourites ?? 0,
    trending: row.trending ?? 0,
    genres: row.genres ?? [],
    isAdult: row.is_adult,
    description: plainText(row.description, 600),
    coverUrl: (isUrl(cover.extraLarge) ? cover.extraLarge : null) ?? (isUrl(cover.large) ? cover.large : null),
    coverColor: cover.color ?? null,
    bannerUrl: isUrl(row.banner_image) ? row.banner_image : null,
    posterUrl: art.poster,
    backdropUrl: art.backdrop,
    logoUrl: art.logo,
    nextEpisode: row.next_episode ?? null,
    nextAiringAt: row.next_airing_at ?? null
  };
  return { ...values, hash: hashCard(values) };
}

/** The JSON the React app receives for a card. Image fallbacks are resolved here, once. */
export function toPublic(card: CardValues & { slug?: string | null }, opts: { description?: boolean } = {}) {
  return {
    id: card.anilistId,
    slug: card.slug ?? null,
    malId: card.malId,
    title: { romaji: card.titleRomaji, english: card.titleEnglish, native: card.titleNative },
    format: card.format,
    status: card.status,
    season: card.season,
    seasonYear: card.seasonYear,
    episodes: card.episodes,
    duration: card.duration,
    averageScore: card.averageScore,
    popularity: card.popularity,
    genres: card.genres,
    images: {
      poster: card.posterUrl ?? card.coverUrl,
      banner: card.backdropUrl ?? card.bannerUrl,
      logo: card.logoUrl,
      cover: card.coverUrl,
      color: card.coverColor
    },
    nextAiring:
      card.nextEpisode != null && card.nextAiringAt
        ? { episode: card.nextEpisode, airingAt: Math.floor(card.nextAiringAt.getTime() / 1000) }
        : null,
    ...(opts.description ? { description: card.description } : {})
  };
}

// ---------------------------------------------------------------- detail page

type AnyMedia = Record<string, any>;

function mediaRef(node: AnyMedia | null | undefined, includeAdult: boolean) {
  if (!node || typeof node.id !== 'number') return null;
  if (node.isAdult && !includeAdult) return null;
  return {
    id: node.id,
    type: node.type ?? null,
    title: { romaji: node.title?.romaji ?? null, english: node.title?.english ?? null, native: node.title?.native ?? null },
    format: node.format ?? null,
    status: node.status ?? null,
    episodes: node.episodes ?? null,
    averageScore: node.averageScore ?? null,
    year: node.startDate?.year ?? null,
    images: {
      poster: node.coverImage?.extraLarge ?? node.coverImage?.large ?? null,
      banner: node.bannerImage ?? null,
      color: node.coverImage?.color ?? null
    }
  };
}

/** Slim, front-end shaped detail record from the full AniList payload + AniLink artworks. */
export function buildDetail(payload: AnyMedia, artworks: Artwork[], includeAdult: boolean, slug: string | null = null) {
  const picked = pickArtworks(artworks);
  const cover = payload.coverImage ?? {};
  const next = payload.nextAiringEpisode;
  return {
    id: payload.id,
    slug,
    malId: payload.idMal ?? null,
    title: { romaji: payload.title?.romaji ?? null, english: payload.title?.english ?? null, native: payload.title?.native ?? null },
    description: plainText(payload.description, 4000),
    format: payload.format ?? null,
    status: payload.status ?? null,
    season: payload.season ?? null,
    seasonYear: payload.seasonYear ?? null,
    episodes: payload.episodes ?? null,
    duration: payload.duration ?? null,
    source: payload.source ?? null,
    countryOfOrigin: payload.countryOfOrigin ?? null,
    averageScore: payload.averageScore ?? null,
    meanScore: payload.meanScore ?? null,
    popularity: payload.popularity ?? null,
    favourites: payload.favourites ?? null,
    genres: payload.genres ?? [],
    tags: (payload.tags ?? [])
      .filter((t: AnyMedia) => !t.isMediaSpoiler)
      .sort((a: AnyMedia, b: AnyMedia) => (b.rank ?? 0) - (a.rank ?? 0))
      .slice(0, 15)
      .map((t: AnyMedia) => ({ name: t.name, rank: t.rank ?? null })),
    studios: (payload.mainStudios?.nodes ?? payload.studios?.nodes ?? []).map((s: AnyMedia) => s.name),
    trailer: payload.trailer ? { id: payload.trailer.id, site: payload.trailer.site, thumbnail: payload.trailer.thumbnail } : null,
    nextAiring: next?.airingAt != null ? { episode: next.episode ?? null, airingAt: next.airingAt } : null,
    startDate: payload.startDate ?? null,
    endDate: payload.endDate ?? null,
    images: {
      poster: picked.poster ?? cover.extraLarge ?? cover.large ?? null,
      banner: picked.backdrop ?? payload.bannerImage ?? null,
      logo: picked.logo,
      cover: cover.extraLarge ?? cover.large ?? null,
      color: cover.color ?? null,
      gallery: backgroundGallery(artworks)
    },
    relations: (payload.relations?.edges ?? [])
      .map((edge: AnyMedia) => {
        const ref = mediaRef(edge.node, includeAdult);
        return ref ? { relation: edge.relationType ?? null, ...ref } : null;
      })
      .filter(Boolean),
    recommendations: (payload.recommendations?.nodes ?? [])
      .map((node: AnyMedia) => {
        const ref = mediaRef(node.mediaRecommendation, includeAdult);
        return ref ? { rating: node.rating ?? null, ...ref } : null;
      })
      .filter(Boolean),
    characters: (payload.characters?.edges ?? []).slice(0, 12).map((edge: AnyMedia) => ({
      role: edge.role ?? null,
      id: edge.node?.id ?? null,
      name: edge.node?.name?.full ?? null,
      image: edge.node?.image?.large ?? null,
      voiceActor: (() => {
        const va = (edge.voiceActors ?? []).find((v: AnyMedia) => v.languageV2 === 'Japanese') ?? edge.voiceActors?.[0];
        return va ? { id: va.id ?? null, name: va.name?.full ?? null, image: va.image?.large ?? null, language: va.languageV2 ?? null } : null;
      })()
    }))
  };
}

/**
 * Picks one list when several records share an AniList id: the most real (not generated)
 * episodes wins, then the longest. On a tie the earlier list stays.
 */
export function pickEpisodes(lists: AnyMedia[][]): AnyMedia[] {
  const real = (list: AnyMedia[]) => list.filter((ep) => !ep.synthetic).length;
  return [...lists].sort((a, b) => real(b) - real(a) || b.length - a.length)[0] ?? [];
}

/** Compact episode list for the watch page. */
export function toEpisodes(list: AnyMedia[]) {
  return list.map((ep) => ({
    number: ep.number,
    title: ep.titleEn ?? ep.title ?? null,
    overview: ep.overviewEn ?? ep.overview ?? ep.summary ?? null,
    aired: ep.aired ?? null,
    image: ep.image ?? null,
    imageSource: ep.imageSource ?? null,
    runtime: ep.runtime ?? null,
    season: ep.season ?? null,
    filler: ep.filler ?? null,
    recap: ep.recap ?? null,
    synthetic: ep.synthetic === true,
    airedEstimated: ep.airedEstimated === true
  }));
}
