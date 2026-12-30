import 'dotenv/config';

function text(name: string, fallback?: string): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable ${name} (see .env.example)`);
}

function int(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) throw new Error(`${name} must be an integer, got "${raw}"`);
  return n;
}

function seconds(name: string, fallback: number): number {
  const n = int(name, fallback);
  if (n < 0) throw new Error(`${name} must be 0 or more, got ${n}`);
  return n;
}

function flag(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

export const Config = {
  port: int('PORT', 3000),
  // Three independent connection strings: the databases never need to share a server.
  metaDatabaseUrl: text('META_DATABASE_URL'),
  indexerDatabaseUrl: text('INDEXER_DATABASE_URL'),
  anilinkDatabaseUrl: text('ANILINK_DATABASE_URL'),
  corsOrigins: text('CORS_ORIGINS', '*').split(',').map((s) => s.trim()).filter(Boolean),
  migrateOnStart: flag('MIGRATE_ON_START', true),
  includeAdult: flag('INCLUDE_ADULT', false),
  compression: { enabled: flag('COMPRESSION', true), minBytes: int('COMPRESSION_MIN_BYTES', 1024), brotliQuality: int('COMPRESSION_BROTLI_QUALITY', 4) },
  // Response cache in Upstash Redis. Off unless both the URL and the token are set.
  upstash: {
    url: text('UPSTASH_REDIS_REST_URL', ''),
    token: text('UPSTASH_REDIS_REST_TOKEN', ''),
    ttlSeconds: seconds('CACHE_TTL_SECONDS', 600),
    shortTtlSeconds: seconds('CACHE_SHORT_TTL_SECONDS', 60), // /schedule* and partial records
    prefix: text('CACHE_PREFIX', 'orinku'),
    timeoutMs: int('UPSTASH_TIMEOUT_MS', 3000)
  },
  // Same switch and default as the indexer's API_COMPACT_RESPONSES.
  strictShape: flag('API_COMPACT_RESPONSES', true),
  sync: {
    enabled: flag('SYNC_ENABLED', true),
    intervalMinutes: int('SYNC_INTERVAL_MINUTES', 30)
  },
  // Sub and dub episode counts (AniSchedule feeds), checked every 30 minutes.
  episodeCounts: {
    enabled: flag('EPISODE_COUNTS_ENABLED', true),
    intervalMinutes: int('EPISODE_COUNTS_INTERVAL_MINUTES', 30),
    subUrl: text('EPISODE_COUNTS_SUB_URL', 'https://raw.githubusercontent.com/RockinChaos/AniSchedule/refs/heads/master/readable/sub-episode-feed-readable.json'),
    // Subbed episodes of adult titles. Stored with the sub counts.
    adultUrl: text('EPISODE_COUNTS_ADULT_URL', 'https://raw.githubusercontent.com/RockinChaos/AniSchedule/refs/heads/master/readable/hentai-episode-feed-readable.json'),
    dubUrl: text('EPISODE_COUNTS_DUB_URL', 'https://raw.githubusercontent.com/RockinChaos/AniSchedule/refs/heads/master/readable/dub-episode-feed-readable.json')
  },
  // The airing schedule: one row per title, sub or dub, and episode, worked out from several sources (see src/schedule/resolve.ts).
  schedule: {
    enabled: flag('SCHEDULE_ENABLED', true),
    intervalMinutes: int('SCHEDULE_INTERVAL_MINUTES', 30),
    // How long past rows are kept in the table. The routes show less than this (pastDays), so the window can be widened later without losing data.
    retentionDays: int('SCHEDULE_RETENTION_DAYS', 180),
    // What the routes serve: this many days back and ahead of today (in the caller's time zone).
    pastDays: int('SCHEDULE_PAST_DAYS', 30),
    futureDays: int('SCHEDULE_FUTURE_DAYS', 30),
    subUrl: text('SCHEDULE_SUB_URL', 'https://raw.githubusercontent.com/RockinChaos/AniSchedule/refs/heads/master/readable/sub-schedule-readable.json'),
    dubUrl: text('SCHEDULE_DUB_URL', 'https://raw.githubusercontent.com/RockinChaos/AniSchedule/refs/heads/master/readable/v2/dub-schedule-readable.json')
  },
  // MAL-Dubs: which titles have an English dub (AGPL-3.0 data, see the file's own _license). Matched by MAL id.
  dubInfo: {
    enabled: flag('DUB_INFO_ENABLED', true),
    intervalMinutes: int('DUB_INFO_INTERVAL_MINUTES', 30),
    url: text('DUB_INFO_URL', 'https://raw.githubusercontent.com/mal-dubs/mal-dubs/main/data/dubInfo.json')
  },
  // Intro/outro times (Ani-Skip dump), checked once a day.
  skipTimes: {
    enabled: flag('SKIP_TIMES_ENABLED', true),
    url: text('SKIP_TIMES_URL', 'https://raw.githubusercontent.com/az4if/Ani-Skip-DB-Dump/refs/heads/main/skip_times_public.csv'),
    intervalHours: int('SKIP_TIMES_INTERVAL_HOURS', 24)
  }
} as const;
