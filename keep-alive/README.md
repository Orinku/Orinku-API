# Orinku keep-alive (Cloudflare Worker)

Pings `orinku-meta` every 10 minutes so a host that sleeps idle services keeps it running.
That also keeps the card sync running, because the sync scheduler lives inside the server process.
Everything below is done in the Cloudflare web dashboard. No CLI is needed.

## 1. Redeploy orinku-meta

This version adds `GET /health/live`, which answers without touching a database.
Redeploy, then open `https://YOUR-APP/health/live`. You should see `{"status":"ok","uptime":...}`.

If you can't redeploy yet, set `PING_PATH` to `/health` in step 3.

## 2. Create the Worker

1. Go to https://dash.cloudflare.com and open **Workers & Pages**.
2. Click **Create** and choose the **Hello World** starter.
3. Name it `orinku-keepalive` and click **Deploy**.
4. Click **Edit code**, delete everything, paste the contents of `worker.js`, and click **Deploy**.

## 3. Add the variables

Open the Worker, then **Settings > Variables and Secrets > Add**.

| Name | Value | Required |
|---|---|---|
| `TARGET_URL` | `https://YOUR-APP` (base URL only, no path) | yes |
| `PING_PATH` | `/health/live` (default) or `/health` | no |

Click **Deploy** to apply. To keep several services awake, separate the URLs with commas.

## 4. Add the Cron Trigger (every 10 minutes)

1. Open **Settings > Trigger Events** (shown as **Triggers** in some accounts).
2. Click **Add** and choose **Cron Triggers**.
3. Enter this expression and save:

```
*/10 * * * *
```

A new or changed trigger can take up to 15 minutes to take effect.

## 5. Test it

* **Now:** open `https://orinku-keepalive.YOUR-SUBDOMAIN.workers.dev/health`.
  A good result has `"ok": true` and `"http": 200` for each target.
* **Scheduled runs:** **Settings > Trigger Events > View events**. A new Worker can take up to
  30 minutes to show its first events.
* **Logs:** enable **Workers Logs** under **Settings > Observability** to see each ping's result.

## Which path to ping

| Path | What it does | Use it when |
|---|---|---|
| `/health/live` | No database queries | You only want the server to stay awake |
| `/health` | Checks all three databases | You also want database status in the logs. This can stop databases that auto-pause from pausing, which may use up free compute hours |

With `/health`, a source database being down shows as `"status": "degraded"` with HTTP 200.
It is logged as an error, but the run is not marked as failed.

## If orinku-meta is on Render's free plan

Free web services sleep after 15 minutes without traffic, so a 10-minute ping is frequent enough.
Each workspace gets 750 free instance hours a month, shared by all its free services. One service
running all month uses up to 744. Keeping two awake will run out, and Render then suspends them
until the next month.

## Troubleshooting

| Result | Fix |
|---|---|
| `TARGET_URL is not set` | Add the variable in step 3 and deploy |
| `"http": 404` | orinku-meta isn't redeployed yet, or `TARGET_URL` is wrong |
| `"http": 503` with `/health` | The meta database is down |
| Timeout error | The app is crashed or suspended. Check your host's logs |
