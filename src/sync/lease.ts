/** A lease row in OUR database stops two instances (or a manual run + the scheduler) running the same job at once. */
import { metaSql } from '../db/clients.js';

export async function acquireLease(key: string, minutes: number): Promise<boolean> {
  await metaSql`INSERT INTO sync_state (key) VALUES (${key}) ON CONFLICT (key) DO NOTHING`;
  const rows = await metaSql`
    UPDATE sync_state
    SET locked_until = now() + make_interval(mins => ${minutes}::int), last_started_at = now()
    WHERE key = ${key} AND (locked_until IS NULL OR locked_until < now())
    RETURNING key`;
  return rows.length > 0;
}

export async function releaseLease(key: string, result: unknown): Promise<void> {
  await metaSql`
    UPDATE sync_state
    SET locked_until = NULL, last_finished_at = now(), last_result = ${JSON.stringify(result)}::jsonb
    WHERE key = ${key}`;
}
