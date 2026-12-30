<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/img/hero.w.webp">
    <img src="public/img/hero.b.webp" alt="Orinku API" width="480">
  </picture>
</p>

<p align="center">🦊 Anime lists, details, episodes and airing schedules as JSON.</p>

## 🚀 Start

Needs **Node.js 20+** and **3 PostgreSQL databases**.

```bash
npm install
cp .env.example .env   # add your database URLs
npm run check          # test connections
npm run sync           # first copy
npm run dev
```

📦 Production: `npm run build && npm start`

## 🔑 Main settings

| Variable | What it is |
|---|---|
| `META_DATABASE_URL` | ✍️ Orinku's own database (read + write) |
| `INDEXER_DATABASE_URL` | 👀 AniList indexer (read-only) |
| `ANILINK_DATABASE_URL` | 👀 AniLink (read-only) |
| `CORS_ORIGINS` | 🌐 Sites allowed to call the API |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | ⚡ Cache, optional (read/write token) |

## 📡 Endpoints

`{id}` is a slug or AniList id. Full reference: **`/docs`**

| Endpoint | Returns |
|---|---|
| `/search?query=` · `/az-list/{letter}` | 🔍 Search and browse |
| `/trending` · `/popular` · `/recent` · `/upcoming` | 🔥 Lists |
| `/spotlight` | ✨ Featured titles |
| `/info/{id}` | 📄 Title details |
| `/anime/{id}/episodes` | 🎬 Episodes and mappings |
| `/schedule` | 📅 Airing times |
| `/count/{id}` | 🔢 Sub and dub counts |
| `/op-ed/{id}/{episode}` | ⏭️ Intro and outro times |
| `/health` | 💚 Status, next syncs, database, cache |

## ⚠️ Important

- 💾 **Back up Orinku's database.** The permanent ids exist only there.
- 😴 Free hosting that sleeps? See [`keep-alive`](keep-alive/README.md).
