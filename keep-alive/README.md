# 🦊 Orinku keep-alive

A Cloudflare Worker that pings Orinku API every 10 minutes, so a sleeping host stays awake and syncs keep running. It has its own status page.

## 🚀 Setup (Cloudflare dashboard)

1. **Workers & Pages → Create → Hello World**, name it `orinku-keepalive`, deploy.
2. **Edit code**, paste `worker.js`, deploy.
3. **Settings → Variables and Secrets**, add `TARGET_URL` = `https://YOUR-APP` (commas for several).
4. **Settings → Trigger Events → Cron Triggers**, add `*/10 * * * *`.

## 📡 Pages

| Path | What you get |
|---|---|
| `/` | 💚 Status page with **Ping now** |
| `/health` | 🔧 The same result as JSON |

## ⚙️ Optional

`PING_PATH`: `/health/live` (default, no database queries) or `/health` (checks the databases, which can stop auto-pausing ones from pausing).

## ⚠️ Good to know

- 🆓 Render's free plan sleeps after 15 minutes, and its 750 monthly hours cover only one always-on service.
- ❌ `404`: wrong `TARGET_URL`, or the API needs redeploying. Timeout: check your host's logs.
