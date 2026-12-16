import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { Config } from '../config.js';
import * as schema from './schema.js';

// prepare:false keeps these working behind transaction-mode poolers (PgBouncer, Supavisor, ...).
const common = { prepare: false, idle_timeout: 30, connect_timeout: 15, onnotice: () => {} } as const;

/** Our own database: read + write. */
export const metaSql = postgres(Config.metaDatabaseUrl, { ...common, max: 10 });
export const db = drizzle(metaSql, { schema });

/**
 * The two source databases. Each is a separate server as far as this code is
 * concerned: separate pools, and no query ever joins across them (the adapters
 * fetch IDs from one side and look them up on the other). Connect with
 * read-only roles; nothing here ever writes to them.
 */
export const indexerSql = postgres(Config.indexerDatabaseUrl, { ...common, max: 5 });
export const anilinkSql = postgres(Config.anilinkDatabaseUrl, { ...common, max: 5 });

export async function closeAll(): Promise<void> {
  await Promise.allSettled([metaSql.end({ timeout: 5 }), indexerSql.end({ timeout: 5 }), anilinkSql.end({ timeout: 5 })]);
}
