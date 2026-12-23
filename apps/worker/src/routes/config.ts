import { Hono } from 'hono';
import type { AppUpdateManifest, AppUpdatePlatformAsset } from '@normandy/shared';
import { getCachedJson, setCachedJson, type WorkerEnv } from '../env.js';
import {
  PUBLIC_IPTV_PRESETS_KV_KEY,
  SPORTS_ADDONS_KV_KEY,
  loadPublicIptvPresets,
  loadRecommendedSportsAddons,
} from '../remoteConfig.js';

export const configRoutes = new Hono<{ Bindings: WorkerEnv }>();

const DEFAULT_UPDATE_REPO = 'WhiteBison1111/citadel-tv';
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

async function fetchReleaseMetadata(
  repo: string,
  metaFile: string,
): Promise<AppUpdatePlatformAsset | null> {
  const url = `https://github.com/${repo}/releases/download/latest/${metaFile}`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'CitadelTV-Updater/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') return null;

    const version = typeof raw.version === 'string' ? raw.version.trim() : '';
    const fileName = typeof raw.fileName === 'string' ? raw.fileName.trim() : '';
    const buildNumber = Number(raw.buildNumber);
    if (!version || !fileName || !Number.isFinite(buildNumber) || buildNumber < 0) {
      return null;
    }

    const rawUrl = typeof raw.url === 'string' ? raw.url.trim() : '';
    const assetUrl =
      rawUrl && /^https:\/\//i.test(rawUrl)
        ? rawUrl
        : `https://github.com/${repo}/releases/download/latest/${encodeURIComponent(fileName)}`;

    return {
      version,
      buildNumber: Math.round(buildNumber),
      fileName,
      url: assetUrl,
      size: typeof raw.size === 'number' && Number.isFinite(raw.size) ? raw.size : undefined,
      sha256: typeof raw.sha256 === 'string' && raw.sha256.trim() ? raw.sha256.trim().toLowerCase() : undefined,
      builtAt: typeof raw.builtAt === 'string' ? raw.builtAt.trim() : undefined,
      commit: typeof raw.commit === 'string' ? raw.commit.trim() : undefined,
      notes: typeof raw.notes === 'string' ? raw.notes.trim() : undefined,
    };
  } catch {
    return null;
  }
}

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

configRoutes.get('/app-update', async (c) => {
  const requestedRepo = (c.req.query('repo') || '').trim();
  const repo = requestedRepo || (c.env.GITHUB_UPDATE_REPO || '').trim() || DEFAULT_UPDATE_REPO;
  if (!REPO_PATTERN.test(repo) || repo.includes('..')) {
    return c.json({ error: 'Invalid repository format. Expected owner/repo.' }, 400);
  }

  const fresh = c.req.query('fresh') === '1';
  const cacheKey = `app_update:v1:${repo}`;
  if (!fresh) {
    const cached = await getCachedJson<AppUpdateManifest>(c.env, cacheKey);
    if (cached && (cached.android || cached.windows)) {
      return c.json(cached);
    }
  }

  const [android, windows] = await Promise.all([
    fetchReleaseMetadata(repo, 'android-release.json'),
    fetchReleaseMetadata(repo, 'windows-release.json'),
  ]);

  const manifest: AppUpdateManifest = {
    repo,
    releaseUrl: `https://github.com/${repo}/releases/tag/latest`,
    checkedAt: new Date().toISOString(),
    android,
    windows,
  };

  if (android || windows) {
    await setCachedJson(c.env, cacheKey, manifest, 300);
  }

  return c.json(manifest);
});
