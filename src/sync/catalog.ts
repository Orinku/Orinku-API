/** Stage 1: indexer -> our `anime` table. New titles get an orinku_id; changed ones are updated in place. */
import { eq, inArray, sql as dsql } from 'drizzle-orm';
import * as indexer from '../adapters/indexer.js';
import { db, metaSql } from '../db/clients.js';
import { anime, animeDetailPage } from '../db/schema.js';
import { assignSlugs, makeSlug } from '../slug.js';

export type CatalogResult = { total: number; added: number; updated: number; removed: number; pages: number };

const BATCH = 100;
const chunks = <T>(list: T[], size = BATCH): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Never act on a source that suddenly looks empty or much smaller (wrong database, restore in progress). */
export const suspicious = (remote: number, gone: number, local: number) => remote === 0 || (gone > 100 && gone > local * 0.3);

function values(row: indexer.CatalogRow) {
  return {
    payload: row.payload, searchText: row.search_text, status: row.status, seasonYear: row.season_year,
    season: row.season, format: row.format, popularity: row.popularity, trending: row.trending,
    meanScore: row.mean_score, averageScore: row.average_score, favourites: row.favourites, startKey: row.start_key,
    mediaUpdatedAt: row.media_updated_at == null ? null : Number(row.media_updated_at),
    genres: row.genres, tags: row.tags, isAdult: row.is_adult, nextAiringAt: row.next_airing_at,
    sourceVersion: row.version, hash: row.hash
  };
}

/** Slugs already handed out by the previous version of Orinku are kept, so old links still work. */
async function oldSlugs(ids: number[]): Promise<Map<number, string>> {
  const [table] = await metaSql`SELECT to_regclass('title_card') AS name`;
  if (!table?.name) return new Map();
  const rows = await metaSql<{ id: number; slug: string }[]>`
    SELECT anilist_id AS id, slug FROM title_card WHERE slug IS NOT NULL AND anilist_id = ANY(${metaSql.array(ids, 1007)}::int[])`;
  return new Map(rows.map((r) => [r.id, r.slug]));
}

async function newSlugs(rows: indexer.CatalogRow[]): Promise<Map<number, string>> {
  const out = await oldSlugs(rows.map((r) => r.id));
  const items = rows.filter((r) => !out.has(r.id)).map((r) => ({ id: r.id, title: r.payload?.title ?? {} }));
  const taken = new Set<string>();
  for (let round = 0; round < 5 && items.length > 0; round++) {
    const assigned = round === 0 ? new Map(items.map((i) => [i.id, makeSlug(i.title, i.id)])) : assignSlugs(items, taken);
    const clash = await db.select({ slug: anime.slug }).from(anime).where(inArray(anime.slug, [...assigned.values()]));
    if (clash.length === 0) {
      for (const [id, slug] of assigned) out.set(id, slug);
      return out;
    }
    for (const c of clash) taken.add(c.slug);
  }
  if (items.length > 0) throw new Error('could not find free slugs for a batch');
  return out;
}

export async function syncCatalog(log: (m: string) => void = console.log): Promise<CatalogResult> {
  const remote = await indexer.listVersions();
  const local = await db
    .select({ id: anime.anilistId, version: anime.sourceVersion, hash: anime.hash, removedAt: anime.removedAt })
    .from(anime);
  const have = new Map(local.map((r) => [r.id, r]));
  const wanted = remote.filter((r) => {
    const old = have.get(r.id);
    return !old || old.version !== r.version || old.removedAt !== null;
  });
  const result: CatalogResult = { total: remote.length, added: 0, updated: 0, removed: 0, pages: 0 };

  for (const batch of chunks(wanted)) {
    const rows = await indexer.fetchRows(batch.map((w) => w.id)); // ordered by id, so orinku ids follow AniList order
    const fresh = rows.filter((r) => !have.has(r.id));
    if (fresh.length > 0) {
      const slugs = await newSlugs(fresh);
      await db.insert(anime).values(fresh.map((r) => ({ anilistId: r.id, slug: slugs.get(r.id)!, ...values(r) })));
      result.added += fresh.length;
    }
    for (const row of rows) {
      const old = have.get(row.id);
      if (!old) continue;
      if (old.hash === row.hash && old.removedAt === null) {
        await db.update(anime).set({ sourceVersion: row.version }).where(eq(anime.anilistId, row.id)); // rewritten, same content
      } else {
        // orinku_id and slug are deliberately not in the update
        await db.update(anime).set({ ...values(row), removedAt: null, updatedAt: new Date() }).where(eq(anime.anilistId, row.id));
        result.updated++;
      }
    }
    log(`[catalog] ${result.added} added, ${result.updated} updated`);
  }

  const alive = new Set(remote.map((r) => r.id));
  const gone = local.filter((r) => !alive.has(r.id) && r.removedAt === null);
  if (gone.length > 0 && suspicious(remote.length, gone.length, local.length)) {
    log(`[catalog] not hiding ${gone.length} of ${local.length} titles; check the indexer`);
  } else if (gone.length > 0) {
    await db.update(anime).set({ removedAt: new Date() }).where(inArray(anime.anilistId, gone.map((g) => g.id)));
    result.removed = gone.length;
  }

  result.pages = await syncDetailPages();
  return result;
}

async function syncDetailPages(): Promise<number> {
  const id = (p: { id: number; kind: string; page: number }) => `${p.id}:${p.kind}:${p.page}`;
  const remote = await indexer.listPageVersions();
  const local = await db
    .select({ id: animeDetailPage.anilistId, kind: animeDetailPage.kind, page: animeDetailPage.page, version: animeDetailPage.version })
    .from(animeDetailPage);
  const have = new Map(local.map((p) => [id(p), p.version]));
  let copied = 0;
  for (const batch of chunks(remote.filter((r) => have.get(id(r)) !== r.version), 200)) {
    const rows = await indexer.fetchPages(batch);
    if (rows.length === 0) continue;
    await db
      .insert(animeDetailPage)
      .values(rows.map((r) => ({ anilistId: r.id, kind: r.kind, page: r.page, items: r.items, total: r.total, version: r.version })))
      .onConflictDoUpdate({
        target: [animeDetailPage.anilistId, animeDetailPage.kind, animeDetailPage.page],
        set: { items: dsql`excluded.items`, total: dsql`excluded.total`, version: dsql`excluded.version` }
      });
    copied += rows.length;
  }
  const alive = new Set(remote.map(id));
  const gone = local.filter((p) => !alive.has(id(p)));
  if (gone.length > 0 && !suspicious(remote.length, gone.length, local.length)) {
    for (const p of gone) {
      await metaSql`DELETE FROM anime_detail_page WHERE anilist_id = ${p.id} AND kind = ${p.kind} AND page = ${p.page}`;
    }
  }
  return copied;
}
