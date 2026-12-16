<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/hero.w.png">
    <img src="public/hero.b.png" alt="Orinku API" width="720">
  </picture>
</p>

<p align="center">
  <img alt="Node.js 20 or newer" src="https://img.shields.io/badge/Node.js-%E2%89%A5%2020-339933?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Hono" src="https://img.shields.io/badge/Hono-4-E36002?style=flat-square&logo=hono&logoColor=white">
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-3%20databases-4169E1?style=flat-square&logo=postgresql&logoColor=white">
  <img alt="Drizzle ORM" src="https://img.shields.io/badge/Drizzle-ORM-C5F74F?style=flat-square&logo=drizzle&logoColor=black">
  <img alt="Source databases are read only" src="https://img.shields.io/badge/Source%20databases-read--only-2EA44F?style=flat-square">
  <img alt="Works on separate servers" src="https://img.shields.io/badge/Works%20across-separate%20servers-8A63D2?style=flat-square">
</p>

# 🦊 Orinku API

🎌 The backend for the Orinku app. It reads two existing databases and serves anime data as JSON.

```
Orinku app ──► Orinku API ──► your own database       (read and write)
                          ├─► AniList indexer database (read only)
                          └─► AniLink database         (read only)
```

🗄️ The three databases can be on different servers. A background sync copies what the home page needs from the other two into a small `title_card` table in your own database. Pages stay fast, and keep working if a source database goes down.

## 🚀 Run it

```powershell
npm install
Copy-Item .env.example .env   # use `cp` on macOS/Linux, then fill in the three database URLs
npm run check                 # tests each connection and tells you what is wrong
npm run dev                   # creates its tables, starts the API, first sync starts after a few seconds
```

For production: `npm run build`, then `npm start`.

## 🔐 Before the first run

**1️⃣ Make a read-only user on the indexer and AniLink servers** (run as the database owner):

```sql
-- indexer server
CREATE ROLE orinku_ro LOGIN PASSWORD 'change-me';
GRANT CONNECT ON DATABASE indexer TO orinku_ro;
GRANT USAGE ON SCHEMA public TO orinku_ro;
GRANT SELECT ON anilist_catalog TO orinku_ro;

-- AniLink server
CREATE ROLE orinku_ro LOGIN PASSWORD 'change-me';
GRANT CONNECT ON DATABASE anilink TO orinku_ro;
GRANT USAGE ON SCHEMA public TO orinku_ro;
GRANT SELECT ON anime TO orinku_ro;
```

Use your real database names, and put these users in `INDEXER_DATABASE_URL` and `ANILINK_DATABASE_URL`.

**2️⃣ Add one index to AniLink.** Lookups by AniList id are slow without it:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS anime_anilist_idx ON anime (anilist_id);
```

🔒 Hosted databases that need TLS: add `?sslmode=require` to the URL.

## 🔌 Endpoints

All are `GET` and return JSON. Anime are identified by their AniList id.

| Endpoint | Returns |
|---|---|
| 🏠 `/v1/home` | Spotlight, seasonal, trending, popular, most rated and upcoming. Accepts `perPage`, `season`, `year`. |
| 🎬 `/v1/anime/:id` | Titles, scores, genres, studios, artwork, relations, recommendations, characters. |
| 📺 `/v1/anime/:id/episodes` | Episode numbers, titles, air dates, images, runtimes. |
| 💚 `/health` | Status of each database. `degraded` means a source is down but the site still works. |
| ⏱️ `/health/live` | Server uptime, with no database queries. |

## ⚙️ Settings

Set these in `.env`. The rest are in `.env.example`.

| Variable | What it does |
|---|---|
| `META_DATABASE_URL` | Your own database (read and write). |
| `INDEXER_DATABASE_URL` | The AniList indexer database (read only). |
| `ANILINK_DATABASE_URL` | The AniLink database (read only). |
| `CORS_ORIGINS` | Websites allowed to call the API, comma separated. |
| `SYNC_ENABLED` | Set to `false` to stop the built-in sync. Run `npm run sync` yourself instead. |
| `SYNC_INTERVAL_MINUTES` | How often the sync runs. Default 30. |
| `INCLUDE_ADULT` | Adult titles are hidden unless this is `true`. |

## 🛟 If something goes down

* 🔗 **AniLink down:** the sync still updates AniList data and keeps the artwork it already has.
* 📚 **Indexer down:** the sync stops and nothing is deleted.
* 🗃️ **Your own database down:** `/health` returns 503.
* 🔓 **Sync stuck after a crash:** run `UPDATE sync_state SET locked_until = NULL WHERE key = 'cards';` in your own database.

## ☁️ Hosting

It needs a server that stays running, like Render, Fly or a VPS. It does not suit Vercel, because the sync runs inside the server. On a free host that sleeps when idle, see `keep-alive/README.md`.

## 🧩 Changing things

* 🛠️ A source database changed: edit `src/adapters/indexer.ts` or `src/adapters/anilink.ts`. All SQL for each source is in that one file.
* 📦 The JSON the app receives: edit `src/card.ts` and `src/routes/home.ts`.
* ➕ New tables (users, comments and so on): add them in `src/db/schema.ts`, then run `npm run db:generate`.

🚧 Not built yet: accounts, watch history, fruit and achievements, comments, and search.
