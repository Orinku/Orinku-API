/** Slugs: given once per title and never changed. Pure. */
import { createHash } from 'node:crypto';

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
