<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/hero.w.png">
    <img src="public/hero.b.png" alt="Orinku API" width="720">
  </picture>
</p>

# orinku-meta

The backend the Orinku React app talks to. It sits in front of two databases you already
have, **each of which can live on a different server**, and serves ready-to-render JSON.

```
React app ──► orinku-meta (Hono + TypeScript)
                ├─ META database      read/write   users later; today: title_card, sync_state
                ├─ INDEXER database   read-only    AniList catalog  (anilist_catalog)
                └─ ANILINK database   read-only    artworks/episodes (anime)
```

The two source databases are never joined. A background sync pages through the indexer
by AniList id, then asks the AniLink database about exactly those ids, and stores one slim
`title_card` row per title in the meta database. The home page reads only that table.

## Setup (Windows / PowerShell)

```powershell
npm install
Copy-Item .env.example .env      # then fill in the three connection strings
npm run check                    # connects to each database separately and tells you what is wrong
npm run dev                      # creates the meta tables, starts the API, first sync starts after ~3 s
```

`npm run sync` runs one sync by hand. `npm test` runs the unit tests. `npm run build` + `npm start` for production.

### 1. Read-only roles (run on each source server, as the owner)

Indexer server:

```sql
CREATE ROLE orinku_ro LOGIN PASSWORD 'change-me';
GRANT CONNECT ON DATABASE indexer TO orinku_ro;      -- use your real database name
GRANT USAGE ON SCHEMA public TO orinku_ro;
GRANT SELECT ON anilist_catalog TO orinku_ro;
```

AniLink server:

```sql
CREATE ROLE orinku_ro LOGIN PASSWORD 'change-me';
GRANT CONNECT ON DATABASE anilink TO orinku_ro;      -- use your real database name
GRANT USAGE ON SCHEMA public TO orinku_ro;
GRANT SELECT ON anime TO orinku_ro;
```

If your host does not allow extra roles, use the normal URL; the code only ever runs `SELECT` against them.

### 2. Add one index to AniLink (recommended)

`anime.anilist_id` has no index, so every lookup scans the table. Add it in AniLink's
`src/db/schema.ts` (`index('anime_anilist_idx').on(table.anilistId)` on the `anime` table), generate and
run its migration. Or just run it once by hand as the owner:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS anime_anilist_idx ON anime (anilist_id);
```

### 3. Hosted databases

Add `?sslmode=require` to a connection string when the provider needs TLS. All three connections run
with prepared statements off, so they work through transaction-mode poolers (PgBouncer, Supavisor...).

## Landing page and icons

Opening `/` in a browser shows a landing page; other clients still get the JSON index. The page, logos,
favicons and web manifest are in `public/`, so deploy that folder together with `dist/`.

## API

All JSON, all `GET`. The AniList id is the id everywhere.

| Endpoint | What it returns |
|---|---|
| `/v1/home` | `{ generatedAt, params, sections: [{ name, items }] }` with sections in this order: `spotlight` (8 trending titles that have a banner, includes `description`), `seasonal` (releasing this season), `trending`, `popular`, `mostRated`, `upcoming` |
| `/v1/anime/:id` | Detail: titles, description, scores, genres, tags (no spoilers), studios, trailer, next airing, `images` (poster, banner, logo, cover, color, gallery), relations, recommendations, first 12 characters |
| `/v1/anime/:id/episodes` | `{ id, total, episodes: [{ number, title, overview, aired, image, runtime }] }` |
| `/health/live` | `{ status: 'ok', uptime }` without touching any database; for keep-alive pings (see `keep-alive/`) |
| `/health` | Per-server status: `ok` / `degraded` (a source is down, site still works) / `down` (meta DB is down, HTTP 503) |

`/v1/home` query parameters: `perPage` (1-50, default 15), `season` (WINTER/SPRING/SUMMER/FALL, default current),
`year` (default current), `isAdult` (see `INCLUDE_ADULT`).

Every card looks like this; `images` already has its fallbacks applied (HQ AniLink artwork first, AniList's own second):

```json
{
  "id": 3, "malId": 5003,
  "title": { "romaji": "...", "english": "...", "native": "..." },
  "format": "TV", "status": "RELEASING", "season": "FALL", "seasonYear": 2026,
  "episodes": null, "duration": 24, "averageScore": 82, "popularity": 26279,
  "genres": ["Drama"],
  "images": { "poster": "...", "banner": "...", "logo": null, "cover": "...", "color": "#e4a15d" },
  "nextAiring": { "episode": 12, "airingAt": 1797897600 }
}
```

## How the sync behaves

* Selects titles that are airing/upcoming, trending, or have `popularity >= SYNC_MIN_POPULARITY`; adult titles only if `INCLUDE_ADULT=true`.
* Unchanged cards are not rewritten (content hash). A lease row in the meta database stops two syncs running at once.
* **AniLink down:** the sync still updates AniList data and keeps the artwork already stored.
* **Indexer down:** the sync fails without touching existing cards. Nothing is pruned.
* **Prune guard:** cards that stopped qualifying are removed, but never when that would delete over 30% of the table.
* **Pages always work** while the meta database is up, whatever state the other two servers are in.
  `/v1/anime/:id` answers without HQ artwork while AniLink is down (and does not cache that thinner answer).
* A sync that crashes hard leaves its lease for up to 60 minutes; clear it with
  `UPDATE sync_state SET locked_until = NULL WHERE key = 'cards';` in the meta database.

## Where things live

| If this changes... | edit |
|---|---|
| the indexer's table or JSON layout | `src/adapters/indexer.ts` (only file with indexer SQL) |
| AniLink's table or JSON layout | `src/adapters/anilink.ts` (only file with AniLink SQL) |
| which image becomes poster / backdrop / logo | `pickArtworks` in `src/card.ts` |
| the JSON the React app receives | `toPublic` / `buildDetail` in `src/card.ts`, sections in `src/routes/home.ts` |
| tables this service owns (users, fruit, comments...) | `src/db/schema.ts`, then `npm run db:generate` |

`npm run check` and `/health` run a zero-row query against each source on startup, so a schema change shows up as a clear
error instead of silent empty pages.

## Not built yet

Accounts and login, watch history, achievements/fruit/shop, comments and forums, bundles, search and browse/filter endpoints.
They go in the meta database next to `title_card`.
