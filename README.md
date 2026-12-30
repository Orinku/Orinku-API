<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/img/hero.w.webp">
    <img src="public/img/hero.b.webp" alt="Orinku API" width="720">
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
* **Schedule and dub list.** See [Airing schedule](#airing-schedule). Every 30 minutes the AniSchedule schedules and MAL-Dubs' `dubInfo.json` are read (ETag), and the resolver runs again whenever an episode feed changed.
* **Intro/outro times.** Once a day (`SKIP_TIMES_INTERVAL_HOURS`) the Ani-Skip CSV is downloaded into the `skip_time` table, keyed by MAL id. It only downloads when the file changed (ETag). Per title and episode the best voted submission is kept; downvoted rows, `recap` and `mixed-*` rows are ignored. A file that is empty, in a new format or less than half the size is refused and the old data stays.
* **Safety.** If a source suddenly looks empty, or more than 30% smaller, nothing is hidden or removed.

## 🔌 Endpoints

Same paths, parameters (`page`, `per_page`, `isAdult`, `timezone`) and JSON as AniList-Indexer, plus `orinkuId` and `slug`. `{id}` in a path is a **slug** or an **AniList id**, and nothing else: a MAL id is returned as `malId` but is not accepted, and `orinkuId` is Orinku's own permanent key for managing its data, not for URLs. Use the slug in links you show people.

| Endpoint | Returns |
|---|---|
| `/search?query=`, `/multi-search` | Browsing and search |
| `/az-list/{letter}` | Titles starting with a letter, A to Z, sorted by title. `other` lists titles that start with anything else: digits, symbols, other scripts |
| `/trending`, `/popular`, `/recent`, `/upcoming`, `/spotlight` | Collections |
| `/schedule` | Airing schedule for any day or range (up to 31 days) inside the served window, sub, dub or both. See below |
| `/schedule/thisweek` | Yesterday, today and the next 5 days: 7 days in one response, no paging (`/schedule/today` is a shortcut for today alone). All schedule routes take `type` and `isAdult` |
| `/schedule/{id}` | One title's next sub and dub episodes (`404` for an adult title unless `isAdult=true`), the last one that aired, and how many episodes to expect |
| `/genres`, `/tags` | Fixed lists |
| `/info/{id}` | One title, with AniLink's `artworks` and `trailers` |
| `/info/{id}/tooltip` | Small record for a hover card: cover and colour, banner, background, description, genres, next episode, status, format, score, up to 3 trailers |
| `/op-ed/{id}/{episode}` | Intro (`op`) and outro (`ed`) start and end, in seconds. From the Ani-Skip dump, matched by MAL id. `404` when none is known |
| `/count/{id}` | Highest episode aired so far for the sub and the dub (`count`, `airedAt`), never more than AniList's total episodes when it has one. From the AniSchedule feeds. `404` when none is known |
| `/anime/{id}/characters`, `/relations`, `/recommendations` | Parts of one title |
| `/anime/{id}/episodes` (also `/episodes/{id}`) | Saved AniLink data: `mappings` and `episodes` |
| `/health`, `/health/live` | Status |

### Airing schedule

The schedule routes do **not** page. Parameters: `timezone` (IANA name, default `UTC`; `UTC+6` is refused), `type` (`sub`, `dub` or `all`, default `all`), `isAdult`, and for `/schedule` either `date=YYYY-MM-DD` or `from` and `to` (default: today and the 6 days after). Days are cut in the caller's time zone by Postgres, so DST is right. Mistakes are `422`.

`/schedule` answers with `coverage` (`from`, `to`, `pastDays`, `futureDays`): the days the database really holds inside what is served (`SCHEDULE_PAST_DAYS` and `SCHEDULE_FUTURE_DAYS`, 30 each), so a frontend can draw exactly that many days. `range.requested` and `range.served` show when a request was clipped. Each day lists `entries`:

* `type`, `episode`, `episodeEnd` (a batch drop of several episodes at one moment is one entry), `airingAt` (Unix seconds, `null` while a delayed episode has no new date), `aired`, `isFinal`.
* `delayed`, `dateKnown` (`false`: delayed, no new date yet; the entry stays on the day it was expected), `movedFrom` (the earlier time), `timeKnown` (`false`: adult releases carry a day, not a time).
* `anime`: `id`, `orinkuId`, `slug`, `title`, `coverImage`, `format`, `status`, `isAdult`, `hasDub`, `dubPartial`, and **`totalEpisodes`** with `totalEpisodesSource` (`anilist`, or `anilink` when AniList has none: One Piece is 1180 there). An AniLink total of a title still airing means "known so far", so its last episode is never marked `isFinal`.

`/schedule/{id}` answers with `sub` and `dub`, each `{ next, upcoming, lastAired }` (`?limit=`, default 5, at most 25), plus `totalEpisodes`, `status`, `hasDub`.

**Where the schedule comes from.** Three sources are stored as claims (`schedule_claim`) and one resolver turns them into one entry per title, type and episode (`schedule_entry`), which the routes read:

1. The AniSchedule sub and dub schedules (`SCHEDULE_*_URL`), each read only when its ETag changed.
2. The AniSchedule episode feeds that the episode-count sync already downloads: what really aired. This is the history, and the adult feed's release days (midnight in Japan, so day only). An aired episode is final.
3. Our own catalog's `nextAiringEpisode` from AniList. **AniList times are the Japanese broadcast, so they only ever make sub entries.**

When a feed and AniList disagree about a coming episode, the source that moved most recently wins. When a feed marks an episode `delayed` with no date, AniList's date is taken only if it is for the same episode, later than the old time and still ahead; otherwise the date stays unknown. An entry is removed only when no source claims it. Everything is stored for 180 days (`SCHEDULE_RETENTION_DAYS`) and only the 30 days either side of today are served. `npm run sync:schedule` runs the whole thing once by hand.

**Dub list.** `dub_info` (MAL-Dubs' [`dubInfo.json`](https://github.com/mal-dubs/mal-dubs), every 30 minutes, matched by MAL id) says which titles have a dub (`hasDub`) and which are only partly dubbed (`dubPartial`). That data is AGPL-3.0: keep the attribution to MAL-Dubs if you serve it.

**`/count/{id}`** now takes the highest of the episode feed, the schedule (aired episodes) and, for a finished title, its total episodes (sub only). It adds `source` (`feed`, `schedule` or `finished`).

**Posters.** Every `coverImage` the API returns (lists, collections, `/schedule*` entries, `/info`, `/info/{id}/tooltip`, and the titles inside relations and recommendations) also has `coverImage.poster`: AniLink's best poster whose source is `tmdb` or `tvdb`, ranked English first, then untagged, then by provider score and width. It is `null` when AniLink has none. The low-resolution catalog poster (`aod`) and `ani-zip` posters are never used. Code: `pickPoster` in `src/art.ts`, `postersFor` in `src/queries.ts`.

Trending, popular, recent, upcoming and spotlight results also carry `background`, `logos` (`english`, `japanese`) and up to 3 `trailers`.

## 🗜️ Compression

Responses over 1 KB are sent with **Brotli** when the client accepts it (`Accept-Encoding: br`), **gzip** otherwise, and as they are for clients that accept neither. Every compressible response carries `Vary: Accept-Encoding`, so caches and CDNs keep the variants apart. A month of schedule (about 340 KB of JSON) is about 15 KB with Brotli and 35 KB with gzip.

* `COMPRESSION=false` turns it off, for example when a proxy in front already compresses (then it would only cost CPU twice).
* `COMPRESSION_MIN_BYTES` (default 1024) and `COMPRESSION_BROTLI_QUALITY` (default 4; 11 is smaller but far too slow for answers built per request).
* Not touched: `HEAD`, already encoded bodies, `Cache-Control: no-transform`, images. Code: `src/compress.ts`.

## ⚡ Cache (Upstash)

Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to cache every data endpoint in Upstash Redis. The landing page, static files, `/health` and `/health/live` are never cached.

* Entries live `CACHE_TTL_SECONDS` (default 600). `/schedule*` and partial records use `CACHE_SHORT_TTL_SECONDS` (default 60). Any value works; `0` means no expiry.
* A new value applies to entries stored after the restart. To drop the old ones at once, change `CACHE_PREFIX`.
* Only `200` answers are stored, gzipped. `timeUntilAiring` is recalculated on every hit.
* The `X-Cache` header says `HIT` or `MISS`. A request costs one Upstash command, a miss two.
* If Upstash is slow or down, requests are served from the database and the cache is skipped for 30 seconds. Code: `src/upstash.ts`.

## 🖥️ Landing site

A browser opening the server gets five pages: **Home** (`/`), **Docs** (`/docs`), **Playground** (`/playground`), **Explore** (`/explore`: browse, weekly schedule, A to Z) and **Status** (`/status`). Other clients keep getting the JSON index at `/`.

* Pages: `public/pages/*.html`, wrapped by `layout.html`. Styles: `public/css/site.css`. Scripts: `public/js/*.js`. The endpoint reference is one list, `public/js/data.js`, shared by Docs and Playground.
* Artwork lives in `public/img` as WebP, a white and a black version of each (the black one shows in a light colour scheme). Favicons stay PNG because browsers need that.
* URLs in the pages carry a `?v=` hash of the files, so they are cached for a year and refresh on their own after a change. Restart the server after editing `public/`.
* Notes for these files are in [`docs/site-comments.md`](docs/site-comments.md).

## 🧩 Changing things

* Spotlight and trending: `src/routes/lists.ts`. Which background, logos and trailers they get: `src/art.ts`.
* A source database changed: `src/adapters/indexer.ts` or `src/adapters/anilink.ts`.
* New tables: `src/db/schema.ts`, then `npm run db:generate`.

## ⬆️ Upgrading from 1.x

`/v1/home` and `/v1/anime/...` are replaced by the routes above. Existing slugs are carried over on the first sync. The old `title_card` and `anilink_doc` tables are no longer used; after that first sync you can drop them.

**Breaking change: `/schedule`.** It no longer pages (`page`, `per_page`, `next_episode` are gone) and answers by day, as described above; `/schedule/today` is now only a shortcut for one day. Run the migrations (`npm run db:migrate`, or let the app do it) to create `schedule_claim`, `schedule_entry` and `dub_info`.

Uploading the new files over an old checkout does not delete the old ones. Remove these from the repository: `src/cache.ts`, `src/card.ts`, `src/store.ts`, `src/routes/anime.ts`, `src/routes/home.ts`, `src/sync/cards.ts`, `src/sync/mirror.ts`, `test/card.test.ts`. The build only compiles what the app imports, so it passes even while they are still there.

**Back up your own database.** It is the only place the Orinku ids exist: an empty database would number the titles afresh.

## ☁️ Hosting

It needs a server that stays running. On a free host that sleeps when idle, see `keep-alive/README.md`. Your own database needs room for the whole indexer catalog plus the AniLink parts. If a sync is stuck after a crash: `UPDATE sync_state SET locked_until = NULL WHERE key = 'spine';`
