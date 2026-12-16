import { defineConfig } from 'drizzle-kit';

// Only used by `npm run db:generate` (it never connects to a database).
export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.META_DATABASE_URL ?? '' }
});
