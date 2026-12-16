import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { Config } from './config.js';
import { anime } from './routes/anime.js';
import { health } from './routes/health.js';
import { home } from './routes/home.js';

export const app = new Hono();

app.use(
  '*',
  cors({
    origin: Config.corsOrigins.includes('*') ? '*' : Config.corsOrigins,
    allowMethods: ['GET', 'HEAD', 'OPTIONS']
  })
);

app.get('/', (c) =>
  c.json({ name: 'orinku-meta', endpoints: ['/health', '/health/live', '/v1/home', '/v1/anime/:anilistId', '/v1/anime/:anilistId/episodes'] })
);
app.route('/health', health);
app.route('/v1/home', home);
app.route('/v1/anime', anime);

app.notFound((c) => c.json({ error: 'not_found' }, 404));
app.onError((error, c) => {
  console.error(error);
  return c.json({ error: 'internal_error' }, 500);
});
