import { Hono } from 'hono';
import type {
  AppUpdateManifest,
  AppUpdatePlatformAsset,
  EncryptedQrAuthBlob,
} from '@normandy/shared';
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
    const isTrustedAssetUrl = (candidate: string): boolean => {
      try {
        const u = new URL(candidate);
        if (u.protocol !== 'https:') return false;
        const h = u.hostname.toLowerCase();
        if (h === 'github.com') {
          return u.pathname.toLowerCase().startsWith(`/${repo.toLowerCase()}/releases/`);
        }
        return (
          h === 'objects.githubusercontent.com' ||
          h === 'release-assets.githubusercontent.com'
        );
      } catch {
        return false;
      }
    };
    const assetUrl =
      rawUrl && isTrustedAssetUrl(rawUrl)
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
  const configuredRepo = (c.env.GITHUB_UPDATE_REPO || '').trim() || DEFAULT_UPDATE_REPO;
  const requestedRepo = (c.req.query('repo') || '').trim();
  const repo = requestedRepo || configuredRepo;
  if (!REPO_PATTERN.test(repo) || repo.includes('..') || repo.toLowerCase() !== configuredRepo.toLowerCase()) {
    return c.json({ error: 'Invalid repository format. Expected configured owner/repo.' }, 400);
  }

  const fresh = c.req.query('fresh') === '1';
  const cacheKey = `app_update:v2:${repo}`;
  if (!fresh) {
    const cached = await getCachedJson<AppUpdateManifest>(c.env, cacheKey);
    if (cached && (cached.android || cached.androidTv || cached.windows)) {
      return c.json(cached);
    }
  }

  const [android, androidTv, windows] = await Promise.all([
    fetchReleaseMetadata(repo, 'android-release.json'),
    fetchReleaseMetadata(repo, 'android-tv-release.json'),
    fetchReleaseMetadata(repo, 'windows-release.json'),
  ]);

  const manifest: AppUpdateManifest = {
    repo,
    releaseUrl: `https://github.com/${repo}/releases/tag/latest`,
    checkedAt: new Date().toISOString(),
    android,
    androidTv,
    windows,
  };

  if (android || androidTv || windows) {
    await setCachedJson(c.env, cacheKey, manifest, 300);
  }

  return c.json(manifest);
});

// ---------------------------------------------------------------------------
// Blind End-to-End Encrypted TV / Mobile QR Sign-In Relay
// Only ciphertext blobs ever touch KV; ephemeral decryption keys stay in URL
// fragments (#k=...) on client devices and are deleted immediately on claim.
// ---------------------------------------------------------------------------

interface TvLoginEntry {
  status: 'pending' | 'approved';
  pollSecret: string;
  keyHash?: string;
  deviceName?: string;
  encryptedBlob?: EncryptedQrAuthBlob;
  createdAt: number;
  approvedAt?: number;
}

const TV_LOGIN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TV_LOGIN_PREFIX = 'tv_login:v1:';
const TV_LOGIN_MAX_BLOB_BYTES = 16384;
const TV_LOGIN_MAX_MEM_ENTRIES = 256;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

const memoryTvLoginStore = new Map<string, { expiresAt: number; entry: TvLoginEntry }>();

function randomFromAlphabet(length: number, alphabet = TV_LOGIN_ALPHABET): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function randomSecret(bytesLen = 24): string {
  const bytes = new Uint8Array(bytesLen);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function normalizeTvCode(raw: string): string {
  return String(raw || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 12);
}

function isValidEncryptedBlob(raw: unknown): raw is EncryptedQrAuthBlob {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  if (obj.v !== 1) return false;
  if (typeof obj.ivB64 !== 'string' || typeof obj.ctB64 !== 'string') return false;
  if (!obj.ivB64.trim() || !obj.ctB64.trim()) return false;
  try {
    return JSON.stringify(obj).length <= TV_LOGIN_MAX_BLOB_BYTES;
  } catch {
    return false;
  }
}

async function tvStoreGet(env: WorkerEnv, code: string): Promise<TvLoginEntry | null> {
  const key = `${TV_LOGIN_PREFIX}${code}`;
  if (env.CACHE) {
    return getCachedJson<TvLoginEntry>(env, key);
  }
  const hit = memoryTvLoginStore.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    memoryTvLoginStore.delete(key);
    return null;
  }
  return hit.entry;
}

async function tvStoreSet(
  env: WorkerEnv,
  code: string,
  entry: TvLoginEntry,
  ttlSeconds: number,
): Promise<void> {
  const key = `${TV_LOGIN_PREFIX}${code}`;
  if (env.CACHE) {
    await setCachedJson(env, key, entry, ttlSeconds);
    return;
  }
  const now = Date.now();
  if (memoryTvLoginStore.size >= TV_LOGIN_MAX_MEM_ENTRIES) {
    for (const [k, v] of memoryTvLoginStore.entries()) {
      if (v.expiresAt <= now) memoryTvLoginStore.delete(k);
    }
    while (memoryTvLoginStore.size >= TV_LOGIN_MAX_MEM_ENTRIES) {
      const oldest = memoryTvLoginStore.keys().next().value;
      if (!oldest) break;
      memoryTvLoginStore.delete(oldest);
    }
  }
  memoryTvLoginStore.set(key, {
    expiresAt: now + ttlSeconds * 1000,
    entry,
  });
}

async function tvStoreDelete(env: WorkerEnv, code: string): Promise<void> {
  const key = `${TV_LOGIN_PREFIX}${code}`;
  if (env.CACHE) {
    try {
      await env.CACHE.delete(key);
    } catch {
      // Non-fatal delete error
    }
    return;
  }
  memoryTvLoginStore.delete(key);
}

configRoutes.post('/tv-login/start', async (c) => {
  let deviceName: string | undefined;
  let keyHash: string | undefined;
  try {
    const body = (await c.req.json()) as { deviceName?: string; keyHash?: string };
    if (typeof body?.deviceName === 'string' && body.deviceName.trim()) {
      deviceName = body.deviceName.trim().slice(0, 60);
    }
    if (typeof body?.keyHash === 'string' && SHA256_HEX_RE.test(body.keyHash.trim())) {
      keyHash = body.keyHash.trim().toLowerCase();
    }
  } catch {
    // Optional body
  }

  let code = randomFromAlphabet(6);
  // Extremely low collision odds, still retry once if taken
  if (await tvStoreGet(c.env, code)) {
    code = randomFromAlphabet(6);
  }
  const pollSecret = randomSecret(24);
  const entry: TvLoginEntry = {
    status: 'pending',
    pollSecret,
    keyHash,
    deviceName,
    createdAt: Date.now(),
  };
  await tvStoreSet(c.env, code, entry, 300);

  return c.json({
    code,
    pollSecret,
    expiresInSec: 300,
    approveUrlBase: (c.env.APP_WEB_URL || '').trim().replace(/\/+$/, ''),
  });
});

configRoutes.get('/tv-login/status/:code', async (c) => {
  const code = normalizeTvCode(c.req.param('code'));
  if (code.length < 6) {
    return c.json({ valid: false, status: 'expired' as const });
  }
  const entry = await tvStoreGet(c.env, code);
  if (!entry) {
    return c.json({ valid: false, status: 'expired' as const });
  }
  return c.json({
    valid: true,
    status: entry.status,
    deviceName: entry.deviceName,
  });
});

configRoutes.post('/tv-login/approve', async (c) => {
  let body: { code?: string; encryptedBlob?: unknown; keyHash?: string } = {};
  try {
    body = (await c.req.json()) as { code?: string; encryptedBlob?: unknown; keyHash?: string };
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const code = normalizeTvCode(body.code || '');
  if (code.length < 6) {
    return c.json({ error: 'Invalid pairing code' }, 400);
  }
  if (!isValidEncryptedBlob(body.encryptedBlob)) {
    return c.json({ error: 'Invalid or oversized encrypted payload' }, 400);
  }

  const existing = await tvStoreGet(c.env, code);
  if (!existing) {
    return c.json({ error: 'Code expired or not found. Generate a new QR code on your TV.' }, 404);
  }
  if (existing.status !== 'pending') {
    return c.json({ error: 'This code has already been used.' }, 409);
  }
  if (existing.keyHash) {
    const providedHash = typeof body.keyHash === 'string' ? body.keyHash.trim().toLowerCase() : '';
    if (!SHA256_HEX_RE.test(providedHash) || !constantTimeEquals(existing.keyHash, providedHash)) {
      return c.json({ error: 'Pairing key mismatch — please re-scan the QR code directly on your TV.' }, 403);
    }
  }

  await tvStoreSet(
    c.env,
    code,
    {
      ...existing,
      status: 'approved',
      encryptedBlob: body.encryptedBlob,
      approvedAt: Date.now(),
    },
    180,
  );
  return c.json({ ok: true });
});

configRoutes.post('/tv-login/handoff', async (c) => {
  let body: { encryptedBlob?: unknown } = {};
  try {
    body = (await c.req.json()) as { encryptedBlob?: unknown };
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  if (!isValidEncryptedBlob(body.encryptedBlob)) {
    return c.json({ error: 'Invalid or oversized encrypted payload' }, 400);
  }

  const code = randomFromAlphabet(6);
  const claimSecret = randomSecret(24);
  await tvStoreSet(
    c.env,
    code,
    {
      status: 'approved',
      pollSecret: claimSecret,
      encryptedBlob: body.encryptedBlob,
      createdAt: Date.now(),
      approvedAt: Date.now(),
    },
    120,
  );

  return c.json({
    code,
    claimSecret,
    expiresInSec: 120,
  });
});

configRoutes.post('/tv-login/poll', async (c) => {
  let body: { code?: string; pollSecret?: string } = {};
  try {
    body = (await c.req.json()) as { code?: string; pollSecret?: string };
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const code = normalizeTvCode(body.code || '');
  const pollSecret = typeof body.pollSecret === 'string' ? body.pollSecret.trim() : '';
  if (code.length < 6 || !pollSecret) {
    return c.json({ error: 'code and pollSecret are required' }, 400);
  }

  const entry = await tvStoreGet(c.env, code);
  if (!entry) {
    return c.json({ status: 'expired' as const });
  }
  if (!constantTimeEquals(entry.pollSecret, pollSecret)) {
    return c.json({ error: 'Invalid poll secret' }, 403);
  }
  if (entry.status === 'pending') {
    return c.json({ status: 'pending' as const });
  }

  // Strict one-time claim: wipe the ciphertext immediately after delivery
  await tvStoreDelete(c.env, code);
  return c.json({
    status: 'approved' as const,
    encryptedBlob: entry.encryptedBlob,
  });
});

// Optional passwordless 1-tap TV session minting (requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY).
// Verifies the caller's existing Supabase access token, generates an admin magic-link token for
// that verified user's email, and exchanges it immediately so the TV receives an independent
// session without asking the user to re-type their password.
configRoutes.post('/tv-login/mint-session', async (c) => {
  const supabaseUrl = (c.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceRoleKey = (c.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceRoleKey) {
    return c.json({ supported: false });
  }

  const authHeader = c.req.header('Authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (!bearerToken) {
    return c.json({ error: 'Authorization Bearer token required' }, 401);
  }

  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${bearerToken}`,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!userRes.ok) {
      return c.json({ error: 'Invalid or expired phone session' }, 401);
    }
    const userData = (await userRes.json()) as { email?: string };
    const email = typeof userData?.email === 'string' ? userData.email.trim() : '';
    if (!email) {
      return c.json({ error: 'Verified account email not found' }, 400);
    }

    const linkRes = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'magiclink',
        email,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!linkRes.ok) {
      return c.json({ error: 'Failed to generate dedicated TV login link' }, 502);
    }
    const linkData = (await linkRes.json()) as {
      hashed_token?: string;
      properties?: { hashed_token?: string };
    };
    const hashedToken = (linkData.properties?.hashed_token || linkData.hashed_token || '').trim();
    if (!hashedToken) {
      return c.json({ error: 'Supabase did not return a magic-link token' }, 502);
    }

    const verifyRes = await fetch(`${supabaseUrl}/auth/v1/verify`, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'magiclink',
        token_hash: hashedToken,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!verifyRes.ok) {
      return c.json({ error: 'Failed to exchange dedicated TV session' }, 502);
    }
    const sessionData = (await verifyRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      user?: { email?: string };
    };
    if (!sessionData.access_token || !sessionData.refresh_token) {
      return c.json({ error: 'Incomplete session returned from Supabase' }, 502);
    }

    return c.json({
      supported: true,
      accessToken: sessionData.access_token,
      refreshToken: sessionData.refresh_token,
      email: sessionData.user?.email || email,
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : 'Failed to mint dedicated TV session' },
      502,
    );
  }
});
