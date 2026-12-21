import { Hono } from 'hono';
import { normalizeManifestUrl, type TransferImportCandidate } from '@normandy/shared';
import type { WorkerEnv } from '../env.js';
import { isSafeExternalUrl } from './proxy.js';

export const transferRoutes = new Hono<{ Bindings: WorkerEnv }>();

interface StremioTransferBody {
  email?: string;
  password?: string;
  authKey?: string;
}

transferRoutes.post('/stremio', async (c) => {
  const body = await c.req.json<StremioTransferBody>().catch(() => ({} as StremioTransferBody));
  let authKey = body.authKey?.trim() || '';

  if (!authKey) {
    if (!body.email?.trim() || !body.password) {
      return c.json(
        { error: 'Provide either a Stremio AuthKey or your Stremio email and password.' },
        400,
      );
    }

    try {
      const loginRes = await fetch('https://api.strem.io/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'Login',
          email: body.email.trim(),
          password: body.password,
          facebook: false,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      const loginData = (await loginRes.json()) as {
        result?: { authKey?: string };
        error?: { message?: string };
      };

      if (!loginRes.ok || !loginData.result?.authKey) {
        return c.json(
          { error: loginData.error?.message || 'Stremio login failed. Check your credentials.' },
          401,
        );
      }
      authKey = loginData.result.authKey;
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Unable to reach Stremio API' },
        502,
      );
    }
  }

  try {
    const colRes = await fetch('https://api.strem.io/api/addonCollectionGet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'AddonCollectionGet',
        authKey,
        update: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const colData = (await colRes.json()) as {
      result?: {
        addons?: Array<{
          transportUrl?: string;
          manifest?: { id?: string; name?: string; description?: string };
        }>;
      };
      error?: { message?: string };
    };

    if (!colRes.ok || !colData.result?.addons) {
      return c.json(
        { error: colData.error?.message || 'Could not fetch Stremio addon collection.' },
        401,
      );
    }

    const addons: TransferImportCandidate[] = [];
    const seen = new Set<string>();

    for (const item of colData.result.addons) {
      const rawUrl = item.transportUrl ? normalizeManifestUrl(item.transportUrl) : '';
      if (!rawUrl || !isSafeExternalUrl(rawUrl)) continue;
      if (seen.has(rawUrl.toLowerCase())) continue;
      seen.add(rawUrl.toLowerCase());

      const name = item.manifest?.name || new URL(rawUrl).hostname;
      const lower = `${name} ${rawUrl}`.toLowerCase();
      const kind: TransferImportCandidate['kind'] = /sport|iptv|live|tv/.test(lower)
        ? 'sports'
        : /nuvio|plavio/.test(lower)
          ? 'nuvio'
          : 'stremio';

      addons.push({
        id: item.manifest?.id || `stremio-${addons.length + 1}`,
        name,
        manifestUrl: rawUrl,
        kind,
        description: item.manifest?.description,
        sourceFormat: 'stremio',
      });
    }

    return c.json({ addons, count: addons.length });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : 'Failed to fetch Stremio addons' },
      502,
    );
  }
});
