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
  // Intro/outro times (Ani-Skip dump), checked once a day.
  skipTimes: {
    enabled: flag('SKIP_TIMES_ENABLED', true),
    url: text('SKIP_TIMES_URL', 'https://raw.githubusercontent.com/az4if/Ani-Skip-DB-Dump/refs/heads/main/skip_times_public.csv'),
    intervalHours: int('SKIP_TIMES_INTERVAL_HOURS', 24)
  }
} as const;
