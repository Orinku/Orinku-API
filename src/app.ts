import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { compression } from './compress.js';
import { Config } from './config.js';
import { detail } from './routes/detail.js';
import { health } from './routes/health.js';
import { lists } from './routes/lists.js';
import { scheduleRoutes } from './routes/schedule.js';
import { site } from './routes/site.js';
import { upstashCache } from './upstash.js';

export const app = new Hono();

// First, so it sees the final headers of every response (and comes last on the way out).
if (Config.compression.enabled) app.use('*', compression({ minBytes: Config.compression.minBytes, brotliQuality: Config.compression.brotliQuality }));

app.use(
  '*',
  cors({
    origin: Config.corsOrigins.includes('*') ? '*' : Config.corsOrigins,
    allowMethods: ['GET', 'HEAD', 'OPTIONS'],
    exposeHeaders: ['X-Index-Status', 'X-Cache']
  })
);

app.route('/', site);
app.route('/health', health);
app.use('*', async (c, next) => {
  await next();
  if (c.res.ok && !c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'public, max-age=60');
});
// Everything below is cached; the landing page, static files and /health above are not.
const { url, token, ttlSeconds, shortTtlSeconds, prefix, timeoutMs } = Config.upstash;
if (url && token) {
  // The settings are part of the key, so changing one never serves answers built with the old value.
  app.use('*', upstashCache({ url, token, ttlSeconds, shortTtlSeconds, timeoutMs, prefix: `${prefix}:v3:${Number(Config.includeAdult)}${Number(Config.strictShape)}` }));
}
app.route('/', lists);
app.route('/', scheduleRoutes);
app.route('/', detail);

app.notFound((c) => c.json({ detail: 'Not Found' }, 404));
app.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();
  console.error(error);
  return c.json({ detail: 'Internal Server Error' }, 500);
});
