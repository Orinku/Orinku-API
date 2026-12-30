/** Reads from our own `anime` table, shared by the list and detail routes. */
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { Config } from './config.js';
import { pickMedia, pickPoster } from './art.js';
import { metaSql as sql } from './db/clients.js';
import { ordered, groupImages } from './shape.js';

import type { Fragment } from 'postgres';

type Json = Record<string, any>;
export type Row = { payload: Json; orinkuId: number; slug: string };
export type Where = Fragment[];

export const bad = (detail: string, status: 400 | 404 | 422 = 400) =>
  new HTTPException(status, { res: Response.json({ detail }, { status }) });

export function int(c: Context, name: string, fallback: number, max = 2_147_483_647): number {
  const raw = c.req.query(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < 1 || n > max) throw bad(`${name} must be a whole number from 1 to ${max}`, 422); // 422 like the indexer
  return n;
}

/** ?isAdult=true includes adult titles (as in the indexer), but only if INCLUDE_ADULT allows it at all. */
export const adultAllowed = (c: Context) => Config.includeAdult && c.req.query('isAdult') === 'true';

const ORDERS: Record<string, string> = {
  POPULARITY: 'popularity', SCORE: 'average_score', TRENDING: 'trending', START_DATE: 'start_key',
  FAVOURITES: 'favourites', UPDATED_AT: 'media_updated_at'
};
export function orderBy(sort: string): string {
  const m = /^([A-Z_]+)_(ASC|DESC)$/.exec(sort.trim().toUpperCase());
  if (!m || (m[1] !== 'ID' && !Object.hasOwn(ORDERS, m[1]!))) {
    throw bad(`Unknown sort '${sort}'. Use one of: ${[...Object.keys(ORDERS), 'ID'].flatMap((k) => [`${k}_DESC`, `${k}_ASC`]).join(', ')}.`);
  }
  const [, name, direction] = m as unknown as [string, string, string];
  if (name === 'ID') return `anilist_id ${direction}`;
  const tie = name === 'POPULARITY' ? '' : 'popularity DESC NULLS LAST,';
  return `${ORDERS[name]} ${direction} NULLS LAST,${tie}anilist_id ASC`;
}

const clause = (where: Where, adult: boolean) =>
  [sql`removed_at IS NULL`, ...(adult ? [] : [sql`NOT is_adult`]), ...where].reduce((a: Fragment, b: Fragment): Fragment => sql`${a} AND ${b}`);

/** `order` is only ever built from the fixed strings above and in the routes, never from raw input. */
export async function page(where: Where, order: string, p: number, n: number, adult: boolean) {
  const filter = clause(where, adult);
  const [count, rows] = await Promise.all([
    sql<{ n: number }[]>`SELECT count(*)::int AS n FROM anime WHERE ${filter}`,
    sql<Row[]>`SELECT payload, orinku_id AS "orinkuId", slug FROM anime WHERE ${filter}
               ORDER BY ${sql.unsafe(order)} LIMIT ${n} OFFSET ${(p - 1) * n}`
  ]);
  const total = count[0]!.n;
  return { page: p, perPage: n, total, hasNextPage: p * n < total, results: rows.map(withIds) };
}

export const withIds = (r: Row): Json => ({ ...r.payload, orinkuId: r.orinkuId, slug: r.slug });

/** {id} in a URL is an AniList id ("21") or a slug ("one-piece-1e6b7"). */
function idMatch(c: Context): Fragment {
  const key = c.req.param('id') ?? '';
  const numeric = /^\d+$/.test(key);
  if (numeric ? Number(key) > 2_147_483_647 : !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(key) || key.length > 120) throw bad('Invalid id');
  return numeric ? sql`anilist_id = ${Number(key)}` : sql`slug = ${key}`;
}

export async function one(c: Context): Promise<Row & { anilistId: number }> {
  const [row] = await sql<(Row & { anilistId: number })[]>`
    SELECT payload, orinku_id AS "orinkuId", slug, anilist_id AS "anilistId"
    FROM anime WHERE ${clause([idMatch(c)], adultAllowed(c))}`;
  if (!row) throw bad('Anime not found', 404);
  return row;
}

/** Only backgrounds and logos leave the database: a title can have far more posters and stills. */
const headerArt = sql`jsonb_path_query_array(l.artworks, '$[*] ? (@.type == "background" || @.type == "logo")')`;

/** The TMDB and TheTVDB posters of a title, cut down to what ranking needs. NULL when there are none. */
const posterArt = sql`(
  SELECT jsonb_agg(jsonb_build_object('url', p->'url', 'language', p->'language', 'score', p->'score', 'width', p->'width', 'type', p->'type', 'source', p->'source'))
  FROM jsonb_path_query(l.artworks, '$[*] ? (@.type == "poster" && (@.source == "tmdb" || @.source == "tvdb"))') p)`;

/** `coverImage` with AniLink's poster added after AniList's own keys. */
const withPoster = (x: Json, poster: string | null): Json => groupImages({ ...x, coverImage: { ...(x.coverImage ?? {}), poster } });

/** Best TMDB or TheTVDB poster per Orinku id, one query for any number of titles. */
export async function postersFor(orinkuIds: number[]): Promise<Map<number, string | null>> {
  const ids = [...new Set(orinkuIds)];
  if (ids.length === 0) return new Map();
  const rows = await sql<{ id: number; posters: any }[]>`
    SELECT l.orinku_id AS id, ${posterArt} AS posters FROM anime_anilink l
    WHERE l.orinku_id = ANY(${sql.array(ids, 1007)}::int[])`;
  return new Map(rows.map((r) => [r.id, pickPoster(r.posters)]));
}

/** Adds `coverImage.poster` to each result of a list. */
export async function withPosters(results: Json[]): Promise<Json[]> {
  const posters = await postersFor(results.map((x) => x.orinkuId));
  return results.map((x) => withPoster(x, posters.get(x.orinkuId) ?? null));
}

/** Adds background, logos and trailers, and `coverImage.poster`, to each result of a schedule or collection, with one query. */
export async function withMedia(results: Json[]): Promise<Json[]> {
  if (results.length === 0) return results;
  const rows = await sql<{ id: number; artworks: any; trailers: any; trailer: any; posters: any }[]>`
    SELECT a.orinku_id AS id, ${headerArt} AS artworks, l.trailers, a.payload->'trailer' AS trailer, ${posterArt} AS posters
    FROM anime a LEFT JOIN anime_anilink l USING (orinku_id)
    WHERE a.orinku_id = ANY(${sql.array(results.map((x) => x.orinkuId), 1007)}::int[])`;
  const media = new Map(rows.map((r) => [r.id, { ...pickMedia(r.artworks, r.trailers, r.trailer), poster: pickPoster(r.posters) }]));
  return results.map((x) => {
    const { poster, ...extra } = media.get(x.orinkuId) ?? { ...pickMedia(null, null, null), poster: null };
    return groupImages({ ...withPoster(x, poster), ...extra });
  });
}

/** The hover card: one query that reads only the fields it returns. */
export async function tooltip(c: Context): Promise<Json> {
  const [r] = await sql<Json[]>`
    SELECT a.anilist_id AS id, a.orinku_id AS "orinkuId", a.slug,
      a.payload->'title' AS title, a.payload->'coverImage' AS "coverImage", a.payload->'bannerImage' AS "bannerImage",
      a.payload->'description' AS description, a.payload->'genres' AS genres, a.payload->'format' AS format,
      a.payload->'status' AS status, a.payload->'episodes' AS episodes, a.payload->'seasonYear' AS "seasonYear",
      a.payload->'averageScore' AS "averageScore", a.payload->'meanScore' AS "meanScore",
      a.payload->'nextAiringEpisode' AS "nextAiringEpisode", a.payload->'trailer' AS trailer,
      ${headerArt} AS artworks, l.trailers, ${posterArt} AS posters
    FROM (SELECT * FROM anime WHERE ${clause([idMatch(c)], adultAllowed(c))}) a
    LEFT JOIN anime_anilink l USING (orinku_id)`;
  if (!r) throw bad('Anime not found', 404);
  const { artworks, trailers, trailer, posters, ...fields } = r;
  const { background, trailers: best } = pickMedia(artworks, trailers, trailer);
  return groupImages({ ...ordered({ ...fields, coverImage: { ...(fields.coverImage ?? {}), poster: pickPoster(posters) } }), background, trailers: best });
}

/** Drops adult titles from stored relations / recommendations, fills missing cover colours, and adds each cover's AniLink poster. */
export async function tidyLinks(items: Json[], adult: boolean): Promise<void> {
  const refs = (x: Json): Json[] => [
    ...(x.relations?.edges ?? []).map((e: Json) => e.node),
    ...(x.recommendations?.nodes ?? []).map((r: Json) => r.mediaRecommendation)
  ].filter(Boolean);
  const ids = [...new Set(items.flatMap(refs).map((n) => n.id).filter(Boolean))] as number[];
  if (ids.length === 0) return;
  const rows = await sql<{ id: number; adult: boolean; color: string | null; posters: any }[]>`
    SELECT a.anilist_id AS id, a.is_adult AS adult, a.payload#>>'{coverImage,color}' AS color, ${posterArt} AS posters
    FROM anime a LEFT JOIN anime_anilink l USING (orinku_id)
    WHERE a.anilist_id = ANY(${sql.array(ids, 1007)}::int[])`;
  const known = new Map(rows.map((r) => [r.id, { ...r, poster: pickPoster(r.posters) }]));
  for (const n of items.flatMap(refs)) {
    if (!n.coverImage) continue;
    if (!('color' in n.coverImage) && known.has(n.id)) n.coverImage.color = known.get(n.id)!.color;
    n.coverImage.poster = known.get(n.id)?.poster ?? null;
  }
  if (adult) return;
  const hidden = (n: Json | undefined) => Boolean(n && (n.isAdult || known.get(n.id)?.adult));
  for (const x of items) {
    if (x.relations) x.relations.edges = (x.relations.edges ?? []).filter((e: Json) => !hidden(e.node));
    if (x.recommendations) x.recommendations.nodes = (x.recommendations.nodes ?? []).filter((r: Json) => !hidden(r.mediaRecommendation));
  }
}
