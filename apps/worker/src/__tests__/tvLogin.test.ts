import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../index.js';
import type { WorkerEnv } from '../env.js';

describe('Blind E2E TV/Mobile QR login relay (/api/config/tv-login/*)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const env: WorkerEnv = {
    APP_WEB_URL: 'https://citadel-demo.example.com/',
  };

  it('completes start -> status -> approve -> one-time poll lifecycle', async () => {
    const startRes = await app.request(
      '/api/config/tv-login/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceName: 'Living Room TV' }),
      },
      env,
    );
    expect(startRes.status).toBe(200);
    const start = (await startRes.json()) as {
      code: string;
      pollSecret: string;
      expiresInSec: number;
      approveUrlBase: string;
    };
    expect(start.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(start.pollSecret.length).toBeGreaterThanOrEqual(20);
    expect(start.approveUrlBase).toBe('https://citadel-demo.example.com');

    // Status exposes no secrets
    const statusRes = await app.request(`/api/config/tv-login/status/${start.code}`, {}, env);
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as Record<string, unknown>;
    expect(status.valid).toBe(true);
    expect(status.status).toBe('pending');
    expect(status.deviceName).toBe('Living Room TV');
    expect(status.pollSecret).toBeUndefined();
    expect(status.encryptedBlob).toBeUndefined();

    // Wrong poll secret rejected
    const badPoll = await app.request(
      '/api/config/tv-login/poll',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: start.code, pollSecret: 'wrong-secret' }),
      },
      env,
    );
    expect(badPoll.status).toBe(403);

    // Approve with encrypted blob
    const blob = { v: 1, ivB64: 'aXYxMjM0NTY3ODkw', ctB64: 'Y2lwaGVydGV4dA==' };
    const approveRes = await app.request(
      '/api/config/tv-login/approve',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: start.code, encryptedBlob: blob }),
      },
      env,
    );
    expect(approveRes.status).toBe(200);

    // First poll receives encrypted blob and deletes it
    const poll1 = await app.request(
      '/api/config/tv-login/poll',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: start.code, pollSecret: start.pollSecret }),
      },
      env,
    );
    expect(poll1.status).toBe(200);
    expect(await poll1.json()).toEqual({ status: 'approved', encryptedBlob: blob });

    // Second poll is expired (strict one-time claim)
    const poll2 = await app.request(
      '/api/config/tv-login/poll',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: start.code, pollSecret: start.pollSecret }),
      },
      env,
    );
    expect(poll2.status).toBe(200);
    expect(await poll2.json()).toEqual({ status: 'expired' });
  });

  it('supports one-time handoff -> poll flow and rejects oversized blobs', async () => {
    const oversized = await app.request(
      '/api/config/tv-login/handoff',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          encryptedBlob: { v: 1, ivB64: 'aaaa', ctB64: 'x'.repeat(20000) },
        }),
      },
      env,
    );
    expect(oversized.status).toBe(400);

    const blob = { v: 1, ivB64: 'aXYxMjM0', ctB64: 'ZGF0YTEyMzQ=' };
    const hRes = await app.request(
      '/api/config/tv-login/handoff',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ encryptedBlob: blob }),
      },
      env,
    );
    expect(hRes.status).toBe(200);
    const h = (await hRes.json()) as { code: string; claimSecret: string };

    const pRes = await app.request(
      '/api/config/tv-login/poll',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: h.code, pollSecret: h.claimSecret }),
      },
      env,
    );
    expect(pRes.status).toBe(200);
    expect(await pRes.json()).toEqual({ status: 'approved', encryptedBlob: blob });

    const pRes2 = await app.request(
      '/api/config/tv-login/poll',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: h.code, pollSecret: h.claimSecret }),
      },
      env,
    );
    expect(await pRes2.json()).toEqual({ status: 'expired' });
  });

  it('returns supported: false from mint-session when Supabase admin env vars are absent', async () => {
    const res = await app.request(
      '/api/config/tv-login/mint-session',
      { method: 'POST' },
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ supported: false });
  });

  it('mints an independent TV session when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are configured', async () => {
    const adminEnv: WorkerEnv = {
      SUPABASE_URL: 'https://example-project.supabase.co/',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://example-project.supabase.co/auth/v1/user') {
        return new Response(JSON.stringify({ id: 'u1', email: 'viewer@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === 'https://example-project.supabase.co/auth/v1/admin/generate_link') {
        return new Response(
          JSON.stringify({ properties: { hashed_token: 'hash-tok-123' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://example-project.supabase.co/auth/v1/verify') {
        return new Response(
          JSON.stringify({
            access_token: 'tv-access-jwt',
            refresh_token: 'tv-refresh-tok',
            user: { email: 'viewer@example.com' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const noAuth = await app.request('/api/config/tv-login/mint-session', { method: 'POST' }, adminEnv);
    expect(noAuth.status).toBe(401);

    const res = await app.request(
      '/api/config/tv-login/mint-session',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer phone-access-jwt' },
      },
      adminEnv,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      supported: true,
      accessToken: 'tv-access-jwt',
      refreshToken: 'tv-refresh-tok',
      email: 'viewer@example.com',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});
