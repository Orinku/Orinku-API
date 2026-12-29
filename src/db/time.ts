/**
 * drizzle(metaSql) switches postgres.js's own date handling off on the shared client: a timestamptz comes back from a raw query as a STRING,
 * and a Date parameter is not serialized. Code that runs raw queries therefore converts at the edge with these two.
 */
export const toDate = (v: Date | string | null | undefined): Date | null => (v == null ? null : v instanceof Date ? v : new Date(v));
export const iso = (d: Date | string | null | undefined): string | null => {
  const date = toDate(d);
  return date === null ? null : date.toISOString();
};
