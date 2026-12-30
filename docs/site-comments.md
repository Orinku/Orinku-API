# Landing site: comments kept out of the source

Notes for the files under `public/` and `src/routes/site.ts`. Each entry names the file and the line it belongs to (line numbers as of this version).

| File | Line | Note |
|---|---|---|
| `src/routes/site.ts` | 30 | `build` is a short hash of every file under `public/` except `pages/`. Any change to a stylesheet, script or image gives every URL a new `?v=` value. |
| `src/routes/site.ts` | 32 | Adds `?v=build` to `/css`, `/js` and `/img` URLs in the rendered HTML, including each `srcset` entry. |
| `src/routes/site.ts` | 33 | Does the same for `import ... from './x.js'` inside the scripts, so a changed module is never served from an old cache entry. |
| `src/routes/site.ts` | 81 | Favicons and the manifest stay at the root, so browsers also show them on the JSON endpoints. |
| `src/routes/site.ts` | 84 | Assets are read once at start. Restart the server after changing anything in `public/`. |
| `src/routes/site.ts` | 87 | A request with the current `?v=` is cached for a year and marked immutable; without it, for one day. The Cloudflare static-extension rule matches both. |
| `public/js/lib.js` | 11 | `getJson` asks for JSON explicitly, because at `/` a browser would otherwise be handed the landing page. |
| `public/js/lib.js` | 27 | A blocked or full `localStorage` must never break a page, so reads and writes are wrapped. |
| `public/js/playground.js` | 103 | The address bar keeps the request (`/playground#/search?query=naruto`), so a copied link repeats it. |
| `public/js/playground.js` | 112 | A body that is not JSON (an error page, say) is shown as it is. |
| `public/js/explore.js` | 191 | `#title=SLUG` opens a title card, on load and when the hash changes. A numeric AniList id also works and is rewritten to the slug once the card loads. The home page rail links here. |
| `public/pages/layout.html` | head | `{{art name width height alt}}` becomes a `<picture>`: the white artwork by default, the black one in a light colour scheme. Built in `src/routes/site.ts`. |
