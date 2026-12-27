import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { WorkerEnv } from './env.js';
import { proxyRoutes } from './routes/proxy.js';
import { addonRoutes } from './routes/addons.js';
import { tmdbRoutes } from './routes/tmdb.js';
import { xrayRoutes } from './routes/xray.js';
import { sportsRoutes } from './routes/sports.js';
import { transferRoutes } from './routes/transfer.js';
import { segmentRoutes } from './routes/segments.js';
import { liveTvRoutes, refreshPublicGuideCache } from './routes/livetv.js';
import { wetubeRoutes } from './routes/wetube.js';
import { configRoutes } from './routes/config.js';
import { recommendationsRoutes } from './routes/recommendations.js';
import { runM3UHealthCheck } from './jobs/m3uHealthCheck.js';

export const app = new Hono<{ Bindings: WorkerEnv }>();

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS', 'HEAD'],
    allowHeaders: [
      'Content-Type',
      'Authorization',
      'Range',
      'If-Range',
      'Cache-Control',
      'Pragma',
      'X-RD-Token',
      'X-TorBox-Token',
      'X-TMDB-Key',
      'X-Vision-Provider',
      'X-Gemini-Key',
      'X-Groq-Key',
      'X-Custom-AI-Key',
      'X-Custom-AI-Url',
      'X-Custom-AI-Model',
    ],
    exposeHeaders: ['Content-Length', 'Content-Range', 'Accept-Ranges'],
  }),
);

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    service: 'normandy-tv-worker',
    visionProvider: c.env.VISION_PROVIDER || 'workers_ai',
    hasTmdbKey: Boolean(c.env.TMDB_API_KEY),
    supportsByok: true,
  });
});

app.route('/api/proxy', proxyRoutes);
app.route('/api', addonRoutes);
app.route('/api', tmdbRoutes);
app.route('/api/xray', xrayRoutes);
app.route('/api/sports', sportsRoutes);
app.route('/api/transfer', transferRoutes);
app.route('/api/segments', segmentRoutes);
app.route('/api/livetv', liveTvRoutes);
app.route('/api/wetube', wetubeRoutes);
app.route('/api/config', configRoutes);
app.route('/api/recommendations', recommendationsRoutes);

app.post('/api/sports/health-check', async (c) => {
  const result = await runM3UHealthCheck(c.env);
  return c.json(result);
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: WorkerEnv, ctx: ExecutionContext) {
    ctx.waitUntil(runM3UHealthCheck(env));
    ctx.waitUntil(refreshPublicGuideCache(env));
  },
};
