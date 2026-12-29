import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../index.js';
import type { WorkerEnv } from '../env.js';
import { isSafeExternalUrl, rewriteHlsPlaylist } from '../routes/proxy.js';

describe('Security hardening regressions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('blocks trailing-dot hosts and IPv6 SSRF bypass ranges in isSafeExternalUrl', () => {
    expect(isSafeExternalUrl('http://localhost./')).toBe(false);
    expect(isSafeExternalUrl('http://metadata.google.internal./')).toBe(false);
    expect(isSafeExternalUrl('http://foo.local./')).toBe(false);
    expect(isSafeExternalUrl('http://[::ffff:0:127.0.0.1]/')).toBe(false);
    expect(isSafeExternalUrl('http://[2002:7f00:0001::1]/')).toBe(false);
    expect(isSafeExternalUrl('http://[2001:0000:4136:e378::1]/')).toBe(false);
    expect(isSafeExternalUrl('http://[64:ff9b:1::10.0.0.1]/')).toBe(false);
    expect(isSafeExternalUrl('https://example.com/video.mp4')).toBe(true);
  });

  it('strips unsafe internal URIs instead of passing them through in rewriteHlsPlaylist', () => {
    const playlist = [
      '#EXTM3U',
      '#EXT-X-KEY:METHOD=AES-128,URI="http://169.254.169.254/latest/meta-data/"',
      '#EXTINF:4.0,',
      'http://localhost./secret.ts',
      '#EXTINF:4.0,',
      'https://cdn.example.com/seg1.ts',
    ].join('\n');
    const out = rewriteHlsPlaylist(playlist, 'https://cdn.example.com/live.m3u8', 'https://worker.example.com/api/proxy');
    expect(out).not.toContain('169.254.169.254');
    expect(out).not.toContain('localhost.');
    expect(out).toContain('https://worker.example.com/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Fseg1.ts');
  });

  it('binds ephemeral keyHash at /tv-login/start and rejects mismatched keys at /tv-login/approve', async () => {
    const env: WorkerEnv = { APP_WEB_URL: 'https://citadel-demo.example.com' };
    const goodHash = 'a'.repeat(64);
    const badHash = 'b'.repeat(64);

    const startRes = await app.request(
      '/api/config/tv-login/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceName: 'Android TV', keyHash: goodHash }),
      },
      env,
    );
    expect(startRes.status).toBe(200);
    const { code } = (await startRes.json()) as { code: string };

    const blob = { v: 1, ivB64: 'aXYxMjM0NTY3ODkw', ctB64: 'Y2lwaGVydGV4dA==' };

    const badRes = await app.request(
      '/api/config/tv-login/approve',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, encryptedBlob: blob, keyHash: badHash }),
      },
      env,
    );
    expect(badRes.status).toBe(403);

    const missingHashRes = await app.request(
      '/api/config/tv-login/approve',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, encryptedBlob: blob }),
      },
      env,
    );
    expect(missingHashRes.status).toBe(403);

    const goodRes = await app.request(
      '/api/config/tv-login/approve',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, encryptedBlob: blob, keyHash: goodHash }),
      },
      env,
    );
    expect(goodRes.status).toBe(200);
  });

  it('does not leak Xtream catalog across different passwords for the same server/username', async () => {
    const kv = new Map<string, string>();
    const env = {
      CACHE: {
        get: async (k: string) => kv.get(k) ?? null,
        put: async (k: string, v: string) => {
          kv.set(k, v);
        },
        delete: async (k: string) => {
          kv.delete(k);
        },
      },
    } as unknown as WorkerEnv;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('password=real-secret')) {
        if (url.includes('get_vod_categories')) {
          return new Response(JSON.stringify([{ category_id: '1', category_name: 'Movies' }]), { status: 200 });
        }
        return new Response(
          JSON.stringify([{ stream_id: 42, name: 'Test Movie', container_extension: 'mp4', category_id: '1' }]),
          { status: 200 },
        );
      }
      return new Response('Unauthorized', { status: 401 });
    });

    const okRes = await app.request(
      '/api/livetv/xtream/catalog',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          server: 'https://iptv.example.com',
          username: 'alice',
          password: 'real-secret',
          kind: 'movie',
        }),
      },
      env,
    );
    expect(okRes.status).toBe(200);

    // Attacker with wrong password must NOT hit the cached catalog containing real-secret!
    const badRes = await app.request(
      '/api/livetv/xtream/catalog',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          server: 'https://iptv.example.com',
          username: 'alice',
          password: 'wrong-password',
          kind: 'movie',
        }),
      },
      env,
    );
    expect(badRes.status).toBe(502);
  });

  it('rejects arbitrary repo override on /api/config/app-update', async () => {
    const env: WorkerEnv = {};
    const res = await app.request('/api/config/app-update?repo=attacker/evil-repo', {}, env);
    expect(res.status).toBe(400);
  });
});
