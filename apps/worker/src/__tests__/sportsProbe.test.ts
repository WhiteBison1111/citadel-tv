import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../index.js';

describe('POST /api/sports/probe-streams', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('catches fake-200 HLS master playlists whose child playlist returns HTTP 400', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === 'https://kaizu.test/master.m3u8') {
          return new Response(
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nchild.m3u8\n',
            { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } },
          );
        }
        if (url === 'https://kaizu.test/child.m3u8') {
          return new Response('Bad Request', { status: 400 });
        }
        return new Response('Not Found', { status: 404 });
      }),
    );

    const res = await app.request(
      'http://localhost/api/sports/probe-streams',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: ['https://kaizu.test/master.m3u8'] }),
      },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      results: Array<{ url: string; status: string; httpCode?: number; reason?: string }>;
    };
    expect(data.results[0]).toMatchObject({
      url: 'https://kaizu.test/master.m3u8',
      status: 'dead',
      httpCode: 400,
      reason: 'Child HTTP 400',
    });
  });

  it('marks working multi-hop HLS streams ok and rejects HTML pages and unsafe IPs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === 'https://leaf.test/master.m3u8') {
          return new Response(
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000\nindex.m3u8\n',
            { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } },
          );
        }
        if (url === 'https://leaf.test/index.m3u8') {
          return new Response(
            '#EXTM3U\n#EXTINF:4.0,\nseg0.ts\n',
            { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } },
          );
        }
        if (url === 'https://leaf.test/seg0.ts') {
          return new Response(new Uint8Array([0x47]), { status: 206 });
        }
        if (url === 'https://fake.test/page.m3u8') {
          return new Response('<!DOCTYPE html><html><body>Ads</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        }
        if (url === 'https://waf.test/live.m3u8') {
          return new Response('Forbidden', { status: 403 });
        }
        return new Response('Not Found', { status: 404 });
      }),
    );

    const res = await app.request(
      'http://localhost/api/sports/probe-streams',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls: [
            'https://leaf.test/master.m3u8',
            'https://fake.test/page.m3u8',
            'https://waf.test/live.m3u8',
            'http://127.0.0.1/internal.m3u8',
          ],
        }),
      },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      results: Array<{ url: string; status: string; reason?: string }>;
    };
    const byUrl = Object.fromEntries(data.results.map((r) => [r.url, r]));
    expect(byUrl['https://leaf.test/master.m3u8'].status).toBe('ok');
    expect(byUrl['https://fake.test/page.m3u8']).toMatchObject({ status: 'dead', reason: 'HTML page' });
    expect(byUrl['https://waf.test/live.m3u8']).toMatchObject({ status: 'blocked', reason: 'HTTP 403' });
    expect(byUrl['http://127.0.0.1/internal.m3u8']).toMatchObject({ status: 'blocked', reason: 'Unsafe URL' });
  });

  it('extracts max HLS master-playlist resolution (height & detectedResolution)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === 'https://hd.test/master.m3u8') {
          return new Response(
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480\n480.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=5500000,RESOLUTION=1920x1080\n1080.m3u8\n',
            { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } },
          );
        }
        if (url === 'https://low.test/master.m3u8') {
          return new Response(
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=854x480\n480.m3u8\n',
            { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } },
          );
        }
        if (url.endsWith('480.m3u8') || url.endsWith('1080.m3u8')) {
          return new Response('#EXTM3U\n#EXTINF:4.0,\nseg0.ts\n', {
            status: 200,
            headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
          });
        }
        if (url.endsWith('seg0.ts')) {
          return new Response(new Uint8Array([0x47]), { status: 206 });
        }
        return new Response('Not Found', { status: 404 });
      }),
    );

    const res = await app.request(
      'http://localhost/api/sports/probe-streams',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls: ['https://hd.test/master.m3u8', 'https://low.test/master.m3u8'],
        }),
      },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      results: Array<{ url: string; status: string; height?: number; detectedResolution?: string }>;
    };
    const byUrl = Object.fromEntries(data.results.map((r) => [r.url, r]));
    expect(byUrl['https://hd.test/master.m3u8']).toMatchObject({
      status: 'ok',
      height: 1080,
      detectedResolution: '1080p',
    });
    expect(byUrl['https://low.test/master.m3u8']).toMatchObject({
      status: 'dead',
      height: 480,
      detectedResolution: '480p',
      reason: 'Below 720p (480p)',
    });
  });

  it('rejects 270p slates, _slate segment URLs, VOD ENDLIST loops, and static low-bitrate segments', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === 'https://slate270.test/master.m3u8') {
          return new Response(
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=480x270\n270.m3u8\n',
            { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } },
          );
        }
        if (url === 'https://slateurl.test/live.m3u8') {
          return new Response(
            '#EXTM3U\n#EXTINF:6.000,\nhttps://b2.example.com/_slate/A1/s_038.ts\n',
            { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } },
          );
        }
        if (url === 'https://vodslate.test/live.m3u8') {
          return new Response(
            '#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:4.0,\nseg0.ts\n#EXT-X-ENDLIST\n',
            { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } },
          );
        }
        if (url === 'https://staticbw.test/live.m3u8') {
          return new Response(
            '#EXTM3U\n#EXTINF:6.000,\nseg0.ts\n',
            { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } },
          );
        }
        if (url === 'https://staticbw.test/seg0.ts') {
          return new Response(new Uint8Array([0x47]), {
            status: 206,
            headers: { 'Content-Range': 'bytes 0-0/123516' },
          });
        }
        if (url === 'https://reallive.test/live.m3u8') {
          return new Response(
            '#EXTM3U\n#EXTINF:6.000,\nseg0.ts\n',
            { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } },
          );
        }
        if (url === 'https://reallive.test/seg0.ts') {
          return new Response(new Uint8Array([0x47]), {
            status: 206,
            headers: { 'Content-Range': 'bytes 0-0/3500000' },
          });
        }
        return new Response('Not Found', { status: 404 });
      }),
    );

    const res = await app.request(
      'http://localhost/api/sports/probe-streams',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls: [
            'https://slate270.test/master.m3u8',
            'https://slateurl.test/live.m3u8',
            'https://vodslate.test/live.m3u8',
            'https://staticbw.test/live.m3u8',
            'https://reallive.test/live.m3u8',
          ],
        }),
      },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      results: Array<{ url: string; status: string; height?: number; reason?: string }>;
    };
    const byUrl = Object.fromEntries(data.results.map((r) => [r.url, r]));
    expect(byUrl['https://slate270.test/master.m3u8']).toMatchObject({
      status: 'dead',
      height: 270,
      reason: 'Below 720p (270p)',
    });
    expect(byUrl['https://slateurl.test/live.m3u8']).toMatchObject({
      status: 'dead',
      reason: 'Stream starting soon (slate)',
    });
    expect(byUrl['https://vodslate.test/live.m3u8']).toMatchObject({
      status: 'dead',
      reason: 'Placeholder slate (VOD)',
    });
    expect(byUrl['https://staticbw.test/live.m3u8']).toMatchObject({
      status: 'dead',
      reason: 'Static slate (~165 kbps)',
    });
    expect(byUrl['https://reallive.test/live.m3u8'].status).toBe('ok');
  });
});
