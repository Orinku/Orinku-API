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
  <img alt="Source databases are read only" src="https://img.shields.io/badge/Source%20databases-read--only-2EA44F?style=flat-square">
</p>

# 🦊 Orinku API

Orinku keeps its own copy of the AniList indexer, gives every title a permanent **Orinku id**, adds AniLink's mappings, episodes, artworks and trailers, and serves JSON from its own database only.

```
AniList DB  ──stage 1──►  anime (orinku_id) + anime_detail_page  ──┐
                                                                   ├──► Orinku API
AniLink DB  ──stage 2──►  anime_anilink (matched by AniList id)  ──┘
```

## 🚀 Run it

```bash
npm install
cp .env.example .env   # fill in the three database URLs
npm run check          # tests each connection
npm run sync           # first full copy
npm run dev
```

Production: `npm run build`, then `npm start`. The sync then runs every `SYNC_INTERVAL_MINUTES`.

## 🔐 Read-only users on the source servers

```sql
-- indexer server
GRANT SELECT ON anilist_catalog, anilist_detail_pages TO orinku_ro;
-- AniLink server
GRANT SELECT ON anime, catalog_anime, mapping, catalog_entry TO orinku_ro;
```

The role also needs `CONNECT` on the database and `USAGE` on schema `public`. Add `?sslmode=require` to hosted URLs that need TLS.

## 🔁 How the sync works

* **Stage 1.** New titles get the next `orinku_id`. A changed title is updated in place, so its id and slug never change. A title that disappears from the indexer is hidden, not deleted, and returns with the same id.
* **Stage 2.** Only titles in our table are linked, by AniList id, matched the way AniLink's `/mappings?anilist_id=` finds them (including titles only its offline catalog ties to that id). A title is rewritten only when one of its AniLink records changed. When several records share an AniList id (split seasons), ids fill each other's gaps, the list with the most real episodes is used, and artworks and trailers are combined.
* **Episode counts.** Every 30 minutes (`EPISODE_COUNTS_INTERVAL_MINUTES`) the AniSchedule sub, dub and adult (subbed) feeds are read into the `episode_count` table, by AniList id. A feed is only downloaded when it changed (ETag). The feeds are rolling windows, so a count is kept when a title leaves them, and it is only replaced by a higher episode number.
* **Intro/outro times.** Once a day (`SKIP_TIMES_INTERVAL_HOURS`) the Ani-Skip CSV is downloaded into the `skip_time` table, keyed by MAL id. It only downloads when the file changed (ETag). Per title and episode the best voted submission is kept; downvoted rows, `recap` and `mixed-*` rows are ignored. A file that is empty, in a new format or less than half the size is refused and the old data stays.
* **Safety.** If a source suddenly looks empty, or more than 30% smaller, nothing is hidden or removed.

## 🔌 Endpoints

Same paths, parameters (`page`, `per_page`, `isAdult`, `timezone`) and JSON as AniList-Indexer, plus `orinkuId` and `slug`. `{id}` is an AniList id or a slug.

| Endpoint | Returns |
|---|---|
| `/search?query=`, `/multi-search` | Browsing and search |
| `/az-list/{letter}` | Titles starting with a letter, A to Z, sorted by title. `other` lists titles that start with anything else: digits, symbols, other scripts |
| `/trending`, `/popular`, `/recent`, `/upcoming`, `/spotlight` | Collections |
| `/schedule`, `/schedule/today`, `/schedule/thisweek` | Airing schedule |
| `/genres`, `/tags` | Fixed lists |
| `/info/{id}` | One title, with AniLink's `artworks` and `trailers` |
| `/info/{id}/tooltip` | Small record for a hover card: cover and colour, banner, background, description, genres, next episode, status, format, score, up to 3 trailers |
| `/op-ed/{id}/{episode}` | Intro (`op`) and outro (`ed`) start and end, in seconds. From the Ani-Skip dump, matched by MAL id. `404` when none is known |
| `/count/{id}` | Highest episode aired so far for the sub and the dub (`count`, `airedAt`), never more than AniList's total episodes when it has one. From the AniSchedule feeds. `404` when none is known |
| `/anime/{id}/characters`, `/relations`, `/recommendations` | Parts of one title |
| `/anime/{id}/episodes` (also `/episodes/{id}`) | Saved AniLink data: `mappings` and `episodes` |
| `/health`, `/health/live` | Status |

Schedule, trending, popular, recent, upcoming and spotlight results also carry `background`, `logos` (`english`, `japanese`) and up to 3 `trailers`.

## 🧩 Changing things

* Spotlight and trending: `src/routes/lists.ts`. Which background, logos and trailers they get: `src/art.ts`.
* A source database changed: `src/adapters/indexer.ts` or `src/adapters/anilink.ts`.
* New tables: `src/db/schema.ts`, then `npm run db:generate`.

## ⬆️ Upgrading from 1.x

`/v1/home` and `/v1/anime/...` are replaced by the routes above. Existing slugs are carried over on the first sync. The old `title_card` and `anilink_doc` tables are no longer used; after that first sync you can drop them.

Uploading the new files over an old checkout does not delete the old ones. Remove these from the repository: `src/cache.ts`, `src/card.ts`, `src/store.ts`, `src/routes/anime.ts`, `src/routes/home.ts`, `src/sync/cards.ts`, `src/sync/mirror.ts`, `test/card.test.ts`. The build only compiles what the app imports, so it passes even while they are still there.

**Back up your own database.** It is the only place the Orinku ids exist: an empty database would number the titles afresh.

## ☁️ Hosting

It needs a server that stays running. On a free host that sleeps when idle, see `keep-alive/README.md`. Your own database needs room for the whole indexer catalog plus the AniLink parts. If a sync is stuck after a crash: `UPDATE sync_state SET locked_until = NULL WHERE key = 'spine';`
