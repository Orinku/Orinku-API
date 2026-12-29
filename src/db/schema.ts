import { sql } from 'drizzle-orm';
import { bigint, boolean, date, doublePrecision, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

/** Tables owned by THIS service, in its own database. */

/** Sort key for the A-Z list: the English title, else romaji, else native, lower-cased. */
const TITLE_KEY = sql`lower(coalesce(nullif(payload->'title'->>'english', ''), nullif(payload->'title'->>'romaji', ''), nullif(payload->'title'->>'native', ''), ''))`;

/** Our copy of the indexer's anilist_catalog, plus our own permanent id. Rows are never deleted. */
export const anime = pgTable(
  'anime',
  {
    orinkuId: integer('orinku_id').primaryKey().generatedAlwaysAsIdentity(),
    anilistId: integer('anilist_id').notNull().unique(),
    slug: text('slug').notNull(),
    payload: jsonb('payload').notNull(),
    searchText: text('search_text').notNull(),
    status: text('status'),
    seasonYear: integer('season_year'),
    season: text('season'),
    format: text('format'),
    popularity: integer('popularity'),
    trending: integer('trending'),
    meanScore: integer('mean_score'),
    averageScore: integer('average_score'),
    favourites: integer('favourites'),
    startKey: integer('start_key'),
    mediaUpdatedAt: bigint('media_updated_at', { mode: 'number' }),
    genres: text('genres').array().notNull().default(sql`'{}'::text[]`),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    isAdult: boolean('is_adult').notNull().default(false),
    // Both are computed by Postgres whenever payload changes. title_key is declared COLLATE "C" in the migration, so it sorts by plain character code.
    titleKey: text('title_key').generatedAlwaysAs(TITLE_KEY),
    azBucket: text('az_bucket').generatedAlwaysAs(sql`CASE WHEN ${TITLE_KEY} ~ '^[a-z]' THEN left(${TITLE_KEY}, 1) ELSE 'other' END`),
    nextAiringAt: timestamp('next_airing_at', { withTimezone: true }),
    sourceVersion: text('source_version').notNull(), // the indexer row's xmin
    hash: text('hash').notNull(), // md5 of the payload
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp('removed_at', { withTimezone: true }) // gone from the indexer: hidden, id kept
  },
  (t) => [
    uniqueIndex('anime_slug_idx').on(t.slug),
    index('anime_popularity_idx').on(t.popularity),
    index('anime_trending_idx').on(t.trending),
    index('anime_status_idx').on(t.status),
    index('anime_year_idx').on(t.seasonYear),
    index('anime_airing_idx').on(t.nextAiringAt),
    index('anime_genres_idx').using('gin', t.genres),
    index('anime_tags_idx').using('gin', t.tags),
    index('anime_az_idx').on(t.azBucket, t.titleKey, t.anilistId).where(sql`removed_at IS NULL`)
  ]
);

/** Copy of the indexer's anilist_detail_pages: characters / recommendations pages 2 and up. */
export const animeDetailPage = pgTable(
  'anime_detail_page',
  {
    anilistId: integer('anilist_id').notNull(),
    kind: text('kind').notNull(),
    page: integer('page').notNull(),
    items: jsonb('items').notNull(),
    total: integer('total'),
    version: text('version').notNull()
  },
  (t) => [primaryKey({ columns: [t.anilistId, t.kind, t.page] })]
);

/** The parts of AniLink we keep, one row per title. */
export const animeAnilink = pgTable('anime_anilink', {
  orinkuId: integer('orinku_id').primaryKey().references(() => anime.orinkuId),
  anilistId: integer('anilist_id').notNull().unique(),
  mappings: jsonb('mappings').notNull(),
  episodes: jsonb('episodes').notNull(),
  artworks: jsonb('artworks').notNull(),
  trailers: jsonb('trailers').notNull(),
  sourceVersion: text('source_version').notNull(), // fingerprint of the AniLink records it was built from
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

/** Intro (op) and outro (ed) times from the Ani-Skip dump, keyed by MAL id so they follow `anime.payload.idMal`. One row per episode and kind: the best submission. */
export const skipTime = pgTable(
  'skip_time',
  {
    malId: integer('mal_id').notNull(),
    episode: numeric('episode', { precision: 7, scale: 2 }).notNull(), // 24.5 exists
    kind: text('kind').notNull(), // 'op' | 'ed'
    startTime: doublePrecision('start_time').notNull(), // seconds
    endTime: doublePrecision('end_time').notNull(),
    episodeLength: doublePrecision('episode_length'),
    provider: text('provider').notNull(),
    votes: integer('votes').notNull(),
    submittedAt: date('submitted_at', { mode: 'string' })
  },
  (t) => [primaryKey({ columns: [t.malId, t.episode, t.kind] })]
);

/** The highest episode number aired so far, per title and for subbed or dubbed. Only ever goes up, and rows are never deleted: the source feeds are rolling windows. */
export const episodeCount = pgTable(
  'episode_count',
  {
    anilistId: integer('anilist_id').notNull(),
    kind: text('kind').notNull(), // 'sub' | 'dub'
    aired: integer('aired').notNull(),
    airedAt: timestamp('aired_at', { withTimezone: true }), // when that episode aired
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [primaryKey({ columns: [t.anilistId, t.kind] })]
);

/**
 * What ONE source says about ONE episode (see src/schedule/resolve.ts). Sources: 'feed' (AniSchedule sub / dub schedule), 'anilist' (our catalog's next episode, sub only)
 * and 'episode-feed' (the AniSchedule feeds of episodes that really aired). A claim is only ever updated, never overwritten by another source;
 * `changed_at` is when WE first saw the current value, which is what lets the resolver tell which source moved last.
 */
export const scheduleClaim = pgTable(
  'schedule_claim',
  {
    anilistId: integer('anilist_id').notNull(),
    type: text('type').notNull(), // 'sub' | 'dub'
    episode: integer('episode').notNull(),
    source: text('source').notNull(), // 'feed' | 'anilist' | 'episode-feed'
    airingAt: timestamp('airing_at', { withTimezone: true }), // null: a delayed episode whose new date is not known yet
    knownAiringAt: timestamp('known_airing_at', { withTimezone: true }), // the last non-null airing_at
    firstAiringAt: timestamp('first_airing_at', { withTimezone: true }), // the first non-null airing_at: the episode's original time
    delayed: boolean('delayed').notNull().default(false),
    timeKnown: boolean('time_known').notNull().default(true), // false: only the day is real (adult release dates)
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }) // the source stopped listing an episode that had not aired yet
  },
  (t) => [
    primaryKey({ columns: [t.anilistId, t.type, t.episode, t.source] }),
    index('schedule_claim_live_idx').on(t.source, t.type).where(sql`withdrawn_at IS NULL`),
    index('schedule_claim_known_idx').on(t.knownAiringAt)
  ]
);

/** The answer: one row per title, sub or dub, and episode, worked out from its claims. This is what the schedule routes read. */
export const scheduleEntry = pgTable(
  'schedule_entry',
  {
    anilistId: integer('anilist_id').notNull(),
    type: text('type').notNull(), // 'sub' | 'dub'
    episode: integer('episode').notNull(),
    airingAt: timestamp('airing_at', { withTimezone: true }), // where it sits on the calendar; the last known time while date_known is false; null if never known
    dateKnown: boolean('date_known').notNull(),
    originalAt: timestamp('original_at', { withTimezone: true }), // the first time anybody gave for it
    delayed: boolean('delayed').notNull().default(false),
    confirmed: boolean('confirmed').notNull().default(false), // an episode feed says it really aired
    timeKnown: boolean('time_known').notNull().default(true),
    source: text('source').notNull(), // which claim decided airing_at
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    primaryKey({ columns: [t.anilistId, t.type, t.episode] }),
    index('schedule_entry_airing_idx').on(t.airingAt)
  ]
);

/** MAL-Dubs: `dubbed` titles have an English dub, `incomplete` ones only a partial dub. Keyed by MAL id like skip_time. */
export const dubInfo = pgTable('dub_info', {
  malId: integer('mal_id').primaryKey(),
  kind: text('kind').notNull() // 'dubbed' | 'incomplete'
});

/** Lease + last result for background jobs (works through connection poolers, unlike advisory locks). */
export const syncState = pgTable('sync_state', {
  key: text('key').primaryKey(),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
  lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
  lastResult: jsonb('last_result')
});
