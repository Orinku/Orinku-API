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
  // Same switch and default as the indexer's API_STRICT_MIRURO_SHAPE.
  strictShape: flag('API_STRICT_MIRURO_SHAPE', true),
  sync: {
    enabled: flag('SYNC_ENABLED', true),
    intervalMinutes: int('SYNC_INTERVAL_MINUTES', 30)
  }
} as const;
