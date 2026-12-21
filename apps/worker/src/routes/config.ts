import { Hono } from 'hono';
import type { WorkerEnv } from '../env.js';
import {
  PUBLIC_IPTV_PRESETS_KV_KEY,
  SPORTS_ADDONS_KV_KEY,
  loadPublicIptvPresets,
  loadRecommendedSportsAddons,
} from '../remoteConfig.js';

export const configRoutes = new Hono<{ Bindings: WorkerEnv }>();

configRoutes.get('/sports-addons', async (c) => {
  const { addons, source } = await loadRecommendedSportsAddons(c.env);
  return c.json({
    addons,
    source,
    kvKey: SPORTS_ADDONS_KV_KEY,
  });
});

configRoutes.get('/public-iptv-presets', async (c) => {
  const { presets, source } = await loadPublicIptvPresets(c.env);
  return c.json({
    presets,
    source,
    kvKey: PUBLIC_IPTV_PRESETS_KV_KEY,
  });
});
