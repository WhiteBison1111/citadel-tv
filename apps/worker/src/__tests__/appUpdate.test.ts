import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../index.js';
import type { WorkerEnv } from '../env.js';

describe('GET /api/config/app-update', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses valid android, androidTv, and windows release metadata', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/android-release.json')) {
        return new Response(
          JSON.stringify({
            version: '2.1.42',
            buildNumber: 142,
            fileName: 'CitadelTV-android-mobile.apk',
            size: 24500000,
            sha256: 'ABCDEF1234567890',
            commit: '21eb7dd',
            notes: 'Added in-app updater',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/android-tv-release.json')) {
        return new Response(
          JSON.stringify({
            version: '2.1.42',
            buildNumber: 142,
            fileName: 'CitadelTV-android-tv.apk',
            size: 24200000,
            sha256: '11223344AABBCCDD',
            commit: '21eb7dd',
            notes: 'Dedicated TV edition',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/windows-release.json')) {
        return new Response(
          JSON.stringify({
            version: '2.1.0',
            buildNumber: 7,
            fileName: 'Citadel-TV-win-x64.exe',
            url: 'https://github.com/WhiteBison1111/citadel-tv/releases/download/latest/Citadel-TV-win-x64.exe',
            size: 6200000,
            sha256: '9999aaaa',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const env: WorkerEnv = {};
    const res = await app.request('/api/config/app-update?fresh=1', {}, env);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      repo: string;
      releaseUrl: string;
      android: { version: string; buildNumber: number; url: string; sha256?: string } | null;
      androidTv: { version: string; buildNumber: number; url: string; sha256?: string } | null;
      windows: { version: string; buildNumber: number; url: string; sha256?: string } | null;
    };

    expect(data.repo).toBe('WhiteBison1111/citadel-tv');
    expect(data.releaseUrl).toBe('https://github.com/WhiteBison1111/citadel-tv/releases/tag/latest');
    expect(data.android?.version).toBe('2.1.42');
    expect(data.android?.buildNumber).toBe(142);
    expect(data.android?.sha256).toBe('abcdef1234567890');
    expect(data.android?.url).toBe(
      'https://github.com/WhiteBison1111/citadel-tv/releases/download/latest/CitadelTV-android-mobile.apk',
    );
    expect(data.androidTv?.version).toBe('2.1.42');
    expect(data.androidTv?.buildNumber).toBe(142);
    expect(data.androidTv?.sha256).toBe('11223344aabbccdd');
    expect(data.androidTv?.url).toBe(
      'https://github.com/WhiteBison1111/citadel-tv/releases/download/latest/CitadelTV-android-tv.apk',
    );
    expect(data.windows?.version).toBe('2.1.0');
    expect(data.windows?.buildNumber).toBe(7);
  });

  it('gracefully returns null for missing (404) platform metadata', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/windows-release.json')) {
        return new Response(
          JSON.stringify({
            version: '2.1.0',
            buildNumber: 1,
            fileName: 'Citadel-TV-win-x64.exe',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const env: WorkerEnv = {};
    const res = await app.request('/api/config/app-update?fresh=1', {}, env);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      android: unknown;
      androidTv: unknown;
      windows: { version: string } | null;
    };
    expect(data.android).toBeNull();
    expect(data.androidTv).toBeNull();
    expect(data.windows?.version).toBe('2.1.0');
  });

  it('rejects invalid repo query parameters with HTTP 400', async () => {
    const env: WorkerEnv = {};
    const r1 = await app.request('/api/config/app-update?repo=../../etc/passwd', {}, env);
    expect(r1.status).toBe(400);
    const r2 = await app.request('/api/config/app-update?repo=not-a-valid-repo', {}, env);
    expect(r2.status).toBe(400);
  });
});
