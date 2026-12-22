import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

/**
 * Tables owned by THIS service, in its own database. Add users, fruit ledger,
 * achievements, comments, bundles ... here later.
 */

/** One slim row per title: everything a card, row or hero needs, already merged. */
export const titleCard = pgTable(
  'title_card',
  {
    anilistId: integer('anilist_id').primaryKey(),
    malId: integer('mal_id'),
    // Given once, when the title first gets a card, and never changed (even if AniList renames the title).
    slug: text('slug'),
    titleRomaji: text('title_romaji'),
    titleEnglish: text('title_english'),
    titleNative: text('title_native'),
    format: text('format'),
    status: text('status'),
    season: text('season'),
    seasonYear: integer('season_year'),
    startKey: integer('start_key'),
    episodes: integer('episodes'),
    duration: integer('duration'),
    averageScore: integer('average_score'),
    meanScore: integer('mean_score'),
    popularity: integer('popularity').notNull().default(0),
    favourites: integer('favourites').notNull().default(0),
    trending: integer('trending').notNull().default(0),
    genres: text('genres').array().notNull().default(sql`'{}'::text[]`),
    isAdult: boolean('is_adult').notNull().default(false),
    description: text('description'),
    // images: AniList's own, plus the best picks out of AniLink's artworks
    coverUrl: text('cover_url'),
    coverColor: text('cover_color'),
    bannerUrl: text('banner_url'),
    posterUrl: text('poster_url'),
    backdropUrl: text('backdrop_url'),
    logoUrl: text('logo_url'),
    nextEpisode: integer('next_episode'),
    nextAiringAt: timestamp('next_airing_at', { withTimezone: true }),
    hash: text('hash').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    uniqueIndex('title_card_slug_idx').on(table.slug),
    index('title_card_popularity_idx').on(table.popularity),
    index('title_card_trending_idx').on(table.trending),
    index('title_card_score_idx').on(table.averageScore),
    index('title_card_status_idx').on(table.status, table.seasonYear),
    index('title_card_airing_idx').on(table.nextAiringAt)
  ]
);

/** Our copy of every AniLink record that has an AniList id, stored whole. */
export const anilinkDoc = pgTable(
  'anilink_doc',
  {
    source: text('source').notNull(), // 'anidb' (AniLink `anime`) | 'catalog' (AniLink `catalog_anime`)
    sourceKey: text('source_key').notNull(), // anidb_id, or the catalog key
    anilistId: integer('anilist_id').notNull(),
    data: jsonb('data').notNull(),
    version: text('version').notNull(), // AniLink's changed_at
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [primaryKey({ columns: [table.source, table.sourceKey] }), index('anilink_doc_anilist_idx').on(table.anilistId)]
);

/** Lease + last result for background jobs (works through connection poolers, unlike advisory locks). */
export const syncState = pgTable('sync_state', {
  key: text('key').primaryKey(),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
  lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
  lastResult: jsonb('last_result')
});
