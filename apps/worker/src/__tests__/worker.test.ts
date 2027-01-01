import { describe, expect, it } from 'vitest';
import { app } from '../index.js';
import {
  M3U_HEALTH_MAX_SUBREQUESTS,
  runM3UHealthCheck,
} from '../jobs/m3uHealthCheck.js';
import { isSafeExternalUrl, rewriteHlsPlaylist, srtToWebVtt } from '../routes/proxy.js';
import { TEST_JPEG_BASE64 } from '../routes/xray.js';

describe('Worker Health & SSRF Proxy Security', () => {
  it('returns ok and supportsByok on /api/health', async () => {
    const res = await app.request('/api/health', {}, {});
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; service: string; supportsByok: boolean };
    expect(json.ok).toBe(true);
    expect(json.service).toBe('normandy-tv-worker');
    expect(json.supportsByok).toBe(true);
  });

  it('blocks private, loopback, metadata, and IPv6-obfuscated URLs', () => {
    expect(isSafeExternalUrl('http://127.0.0.1:8080/stream.m3u8')).toBe(false);
    expect(isSafeExternalUrl('http://localhost:3000/test')).toBe(false);
    expect(isSafeExternalUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafeExternalUrl('http://192.168.1.10/live.ts')).toBe(false);
    expect(isSafeExternalUrl('http://100.64.1.2/live.ts')).toBe(false);
    expect(isSafeExternalUrl('http://metadata.google.internal/computeMetadata/v1/')).toBe(false);
    expect(isSafeExternalUrl('http://[::1]/stream.m3u8')).toBe(false);
    expect(isSafeExternalUrl('http://[fd12:3456::1]/stream.m3u8')).toBe(false);
    expect(isSafeExternalUrl('http://[fe80::1]/stream.m3u8')).toBe(false);
    expect(isSafeExternalUrl('http://[::ffff:127.0.0.1]/stream.m3u8')).toBe(false);
    expect(isSafeExternalUrl('http://[::ffff:7f00:1]/stream.m3u8')).toBe(false);
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeExternalUrl('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8')).toBe(true);
    expect(isSafeExternalUrl('https://[2606:4700:4700::1111]/stream.m3u8')).toBe(true);
  });

  it('returns 403 from /api/proxy for blocked targets', async () => {
    const res = await app.request('/api/proxy?url=http://127.0.0.1:8787/secret', {}, {});
    expect(res.status).toBe(403);
  });

  it('rejects redirects to blocked targets before requesting the redirect target', async () => {
    const origFetch = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === 'https://public.example/redirect') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'http://127.0.0.1:8787/secret' },
        });
      }
      return new Response('should not be fetched', { status: 200 });
    }) as typeof fetch;

    try {
      const res = await app.request(
        `/api/proxy/resolve?url=${encodeURIComponent('https://public.example/redirect')}`,
        {},
        {},
      );
      expect(res.status).toBe(403);
      expect(calls).toEqual(['https://public.example/redirect']);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('follows validated public redirects and reports the final URL', async () => {
    const origFetch = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === 'https://public.example/start') {
        return new Response(null, { status: 302, headers: { Location: '/final.m3u8' } });
      }
      return new Response(null, {
        status: 200,
        headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
      });
    }) as typeof fetch;

    try {
      const res = await app.request(
        `/api/proxy/resolve?url=${encodeURIComponent('https://public.example/start')}`,
        {},
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { resolvedUrl: string };
      expect(json.resolvedUrl).toBe('https://public.example/final.m3u8');
      expect(calls).toEqual(['https://public.example/start', 'https://public.example/final.m3u8']);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('caps M3U health-check outbound requests within the Workers Free subrequest budget', async () => {
    const origFetch = globalThis.fetch;
    let calls = 0;
    const playlist = [
      '#EXTM3U',
      ...Array.from(
        { length: 60 },
        (_, i) =>
          `#EXTINF:-1 group-title="Sports",Sports Channel ${i}\nhttps://stream.example/ch${i}.m3u8`,
      ),
    ].join('\n');
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls++;
      const url = String(input);
      if (url.startsWith('https://lists.example/')) {
        return new Response(playlist, { status: 200 });
      }
      if (init?.method === 'HEAD') {
        return new Response(null, { status: 405 });
      }
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    try {
      const result = await runM3UHealthCheck({
        PUBLIC_FALLBACK_M3U_URLS:
          'https://lists.example/a.m3u,https://lists.example/b.m3u,https://lists.example/c.m3u',
      });
      expect(result.checked).toBeGreaterThan(0);
      expect(calls).toBeLessThanOrEqual(M3U_HEALTH_MAX_SUBREQUESTS);
      expect(calls).toBeLessThan(50);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('rewrites relative and absolute HLS segments through /api/proxy', () => {
    const m3u8 = `#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="keys/enc.key"
seg_001.ts
https://cdn.example.com/seg_002.ts`;

    const rewritten = rewriteHlsPlaylist(
      m3u8,
      'https://cdn.example.com/live/master.m3u8',
      'https://worker.example.com/api/proxy',
    );

    expect(rewritten).toContain(
      'URI="https://worker.example.com/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Flive%2Fkeys%2Fenc.key"',
    );
    expect(rewritten).toContain(
      'https://worker.example.com/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Flive%2Fseg_001.ts',
    );
    expect(rewritten).toContain(
      'https://worker.example.com/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Fseg_002.ts',
    );
  });

  it('returns 403 from /api/proxy/vtt for blocked targets and converts SRT to WebVTT', async () => {
    const blocked = await app.request('/api/proxy/vtt?url=http://127.0.0.1:8787/sub.srt', {}, {});
    expect(blocked.status).toBe(403);

    const srt = `1\n00:00:01,500 --> 00:00:04,200\nHello Normandy\n`;
    const vtt = srtToWebVtt(srt);
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('00:00:01.500 --> 00:00:04.200');

    const shifted = srtToWebVtt(srt, 1.5);
    expect(shifted).toContain('00:00:03.000 --> 00:00:05.700');
  });
});

describe('Vision LLM X-Ray & Sports Dual-Adapter Endpoints', () => {
  it('blocks private X-Custom-AI-Url headers to prevent SSRF', async () => {
    const res = await app.request(
      '/api/xray/analyze',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Vision-Provider': 'openai_compat',
          'X-Custom-AI-Url': 'http://127.0.0.1:11434/v1/chat/completions',
          'X-Custom-AI-Key': 'sk-test',
        },
        body: JSON.stringify({
          mediaId: 'tt-ssrf',
          title: 'SSRF Guard Test',
          mediaType: 'movie',
          timestampSec: 12,
        }),
      },
      {},
    );
    expect(res.status).toBe(400);
  });

  it('returns cast-fallback X-Ray actors when no cloud Vision keys are bound locally', async () => {
    const res = await app.request(
      '/api/xray/analyze',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaId: 'tt-test',
          title: 'Starlight Express',
          releaseYear: 2024,
          mediaType: 'movie',
          timestampSec: 42,
          cast: [
            {
              id: 1001,
              name: 'Peter Lowell',
              character: 'Conductor (Voice)',
              roleKind: 'voice',
              order: 0,
            },
          ],
        }),
      },
      {},
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      provider: string;
      actors: Array<{ name: string; roleKind: string }>;
    };
    expect(json.provider).toBe('cast-fallback');
    expect((json as { frameCaptured?: boolean }).frameCaptured).toBe(false);
    expect(json.actors).toHaveLength(1);
    expect(json.actors[0].roleKind).toBe('voice');
  });

  it('merges BYO M3U channels in /api/sports/streams', async () => {
    const res = await app.request(
      '/api/sports/streams',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          match: {
            id: 'g1',
            sport: 'basketball',
            leagueId: 'nba',
            leagueName: 'NBA',
            status: 'live',
            statusText: 'Q3',
            startTime: new Date().toISOString(),
            home: { id: 'lal', name: 'Los Angeles Lakers', shortName: 'Lakers', abbreviation: 'LAL' },
            away: { id: 'bos', name: 'Boston Celtics', shortName: 'Celtics', abbreviation: 'BOS' },
          },
          byoChannels: [
            {
              id: 'ch1',
              sourceId: 'byo1',
              priority: 'byo',
              name: 'NBA Lakers vs Celtics 4K',
              cleanName: 'NBA Lakers vs Celtics',
              url: 'https://cdn.example.com/nba.m3u8',
              badges: { resolution: '4K' },
            },
          ],
          includeFallback: false,
        }),
      },
      {},
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { streams: Array<{ cleanTitle: string }>; scannedAddons?: unknown[] };
    expect(json.streams.length).toBe(1);
    expect(json.streams[0].cleanTitle).toBe('NBA Lakers vs Celtics');
  });

  it('does not falsely return workers_ai on /api/xray/test when user provides BYOK Groq key in auto mode', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('api.groq.com/openai/v1/models')) {
        return new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), { status: 401 });
      }
      if (u.includes('subs.example/')) {
        return new Response('1\n00:00:01,000 --> 00:00:03,000\nSeverance dialogue.\n'.repeat(80), {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      return origFetch(input);
    }) as typeof fetch;
    try {
      const res = await app.request(
        '/api/xray/test',
        {
          method: 'POST',
          headers: {
            'X-Vision-Provider': 'auto',
            'X-Groq-Key': 'gsk_invalid_unit_test_key',
          },
        },
        { VISION_PROVIDER: 'workers_ai' },
      );
      const json = (await res.json()) as { ok: boolean; provider: string; error?: string };
      expect(json.provider).toBe('groq');
      expect(json.ok).toBe(false);
      expect(json.error).toContain('401');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('dynamically discovers active Groq vision models on /api/xray/test', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('api.groq.com/openai/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'llama-3.3-70b-versatile', active: true },
              { id: 'qwen/qwen3.8-27b', active: true },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes('api.groq.com/openai/v1/chat/completions')) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"actors":[]}' } }] }),
          { status: 200 },
        );
      }
      if (u.includes('subs.example/')) {
        return new Response('1\n00:00:01,000 --> 00:00:03,000\nSeverance dialogue.\n'.repeat(80), {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      return origFetch(input);
    }) as typeof fetch;
    try {
      const res = await app.request(
        '/api/xray/test',
        {
          method: 'POST',
          headers: {
            'X-Vision-Provider': 'auto',
            'X-Groq-Key': 'gsk_valid_test_key',
          },
        },
        {},
      );
      const json = (await res.json()) as {
        ok: boolean;
        provider: string;
        model?: string;
        visionVerified?: boolean;
      };
      expect(json.ok).toBe(true);
      expect(json.provider).toBe('groq');
      expect(json.model).toBe('qwen/qwen3.8-27b');
      expect(json.visionVerified).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('dynamically discovers active Gemini flash vision models via x-goog-api-key on /api/xray/test', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      const headers = new Headers(init?.headers);
      if (u.endsWith('generativelanguage.googleapis.com/v1beta/models')) {
        expect(headers.get('x-goog-api-key')).toBe('AIza_valid_test_key');
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes('generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent')) {
        expect(headers.get('x-goog-api-key')).toBe('AIza_valid_test_key');
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"actors":[]}' }] } }],
          }),
          { status: 200 },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;
    try {
      const res = await app.request(
        '/api/xray/test',
        {
          method: 'POST',
          headers: {
            'X-Vision-Provider': 'auto',
            'X-Gemini-Key': 'AIza_valid_test_key',
          },
        },
        { VISION_PROVIDER: 'workers_ai' },
      );
      const json = (await res.json()) as {
        ok: boolean;
        provider: string;
        model?: string;
        visionVerified?: boolean;
      };
      expect(json.ok).toBe(true);
      expect(json.provider).toBe('gemini');
      expect(json.model).toBe('gemini-3.8-flash');
      expect(json.visionVerified).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('fails fast with upstream Gemini error when X-Gemini-Key is rejected in auto mode', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.endsWith('generativelanguage.googleapis.com/v1beta/models')) {
        return new Response(
          JSON.stringify({
            error: { code: 400, message: 'API key not valid. Please pass a valid API key.' },
          }),
          { status: 400 },
        );
      }
      if (u.includes('subs.example/')) {
        return new Response('1\n00:00:01,000 --> 00:00:03,000\nSeverance dialogue.\n'.repeat(80), {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      return origFetch(input);
    }) as typeof fetch;
    try {
      const res = await app.request(
        '/api/xray/test',
        {
          method: 'POST',
          headers: {
            'X-Vision-Provider': 'auto',
            'X-Gemini-Key': 'AIza_invalid_test_key',
          },
        },
        { VISION_PROVIDER: 'workers_ai' },
      );
      const json = (await res.json()) as { ok: boolean; provider: string; error?: string };
      expect(json.provider).toBe('gemini');
      expect(json.ok).toBe(false);
      expect(json.error).toContain('API key not valid');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('ranks free-tier Flash/Flash-Lite before Carbon/Neon and falls through HTTP 429 limit:0', async () => {
    const calledModels: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.endsWith('generativelanguage.googleapis.com/v1beta/models')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-4-neon', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200 },
        );
      }
      const match = u.match(/models\/([^:]+):generateContent/);
      if (match) {
        const model = decodeURIComponent(match[1]);
        calledModels.push(model);
        if (
          model === 'gemini-4-hydrogen' ||
          model === 'gemini-3.8-flash' ||
          model === 'gemini-2.5-flash'
        ) {
          return new Response(
            JSON.stringify({ error: { code: 429, message: 'Quota exceeded, limit: 0' } }),
            { status: 429 },
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"actors":[]}' }] } }],
          }),
          { status: 200 },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/xray/test',
        {
          method: 'POST',
          headers: {
            'X-Vision-Provider': 'gemini',
            'X-Gemini-Key': 'AIza_free_tier_key',
          },
        },
        {},
      );
      const json = (await res.json()) as {
        ok: boolean;
        provider: string;
        model?: string;
        visionVerified?: boolean;
      };
      expect(json.ok).toBe(true);
      expect(json.provider).toBe('gemini');
      expect(json.model).toBe('gemini-3.5-flash-lite');
      expect(json.visionVerified).toBe(true);
      expect(calledModels).toContain('gemini-3.5-flash-lite');
      expect(calledModels).not.toContain('gemini-4-carbon');
      expect(calledModels).not.toContain('gemini-4-neon');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('catches AbortError timeout on slow Gemini model and picks fast sibling Free-Tier model', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.endsWith('generativelanguage.googleapis.com/v1beta/models')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200 },
        );
      }
      const match = u.match(/models\/([^:]+):generateContent/);
      if (match) {
        const model = decodeURIComponent(match[1]);
        if (
          model === 'gemini-4-hydrogen' ||
          model === 'gemini-3.8-flash' ||
          model === 'gemini-2.5-flash'
        ) {
          const err = new Error('The operation was aborted due to timeout');
          err.name = 'AbortError';
          throw err;
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"actors":[]}' }] } }],
          }),
          { status: 200 },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/xray/test',
        {
          method: 'POST',
          headers: {
            'X-Vision-Provider': 'gemini',
            'X-Gemini-Key': 'AIza_timeout_resilient_key',
          },
        },
        {},
      );
      const json = (await res.json()) as {
        ok: boolean;
        provider: string;
        model?: string;
        visionVerified?: boolean;
      };
      expect(json.ok).toBe(true);
      expect(json.provider).toBe('gemini');
      expect(json.model).toBe('gemini-3.5-flash-lite');
      expect(json.visionVerified).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('uses thinkingLevel minimal for 3.5-flash-lite and low (never thinkingBudget) for 4-hydrogen', async () => {
    const seenConfigs = new Map<string, Record<string, unknown>>();
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.endsWith('generativelanguage.googleapis.com/v1beta/models')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200 },
        );
      }
      const match = u.match(/models\/([^:]+):generateContent/);
      if (match) {
        const model = decodeURIComponent(match[1]);
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          generationConfig?: Record<string, unknown>;
        };
        seenConfigs.set(model, body.generationConfig ?? {});
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"actors":[]}' }] } }],
          }),
          { status: 200 },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/xray/test',
        {
          method: 'POST',
          headers: {
            'X-Vision-Provider': 'gemini',
            'X-Gemini-Key': 'AIza_thinking_level_key',
          },
        },
        {},
      );
      const json = (await res.json()) as {
        ok: boolean;
        provider: string;
        model?: string;
      };
      expect(json.ok).toBe(true);
      expect(json.provider).toBe('gemini');
      expect(json.model).toBe('gemini-3.5-flash-lite');
      expect(seenConfigs.get('gemini-3.5-flash-lite')?.thinkingConfig).toEqual({
        thinkingLevel: 'minimal',
      });
      expect(seenConfigs.get('gemini-4-hydrogen')?.thinkingConfig).toEqual({
        thinkingLevel: 'low',
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('fetches w92 TMDB reference portraits, uses thinkingLevel low on /analyze, and filters low confidence matches', async () => {
    const portraitUrls: string[] = [];
    let inlineImageCount = 0;
    let analyzeThinkingConfig: unknown;
    const origFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.startsWith('https://image.tmdb.org/t/p/w92/')) {
        portraitUrls.push(u);
        const jpegBytes = Buffer.from(TEST_JPEG_BASE64, 'base64');
        return new Response(jpegBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      if (u.endsWith('generativelanguage.googleapis.com/v1beta/models')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes('models/gemini-3.5-flash-lite:generateContent')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          contents?: Array<{ parts?: Array<{ inline_data?: unknown }> }>;
          generationConfig?: { thinkingConfig?: unknown };
        };
        analyzeThinkingConfig = body.generationConfig?.thinkingConfig;
        inlineImageCount = (body.contents?.[0]?.parts ?? []).filter((p) => Boolean(p.inline_data)).length;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        visualCheck: 'Older man in dark knit beanie driving a van.',
                        actors: [
                          {
                            id: 4517,
                            name: 'Joe Pesci',
                            character: 'Harry',
                            roleKind: 'live_action',
                            confidence: 0.94,
                            bio: 'Joe Pesci plays Harry Lime.',
                          },
                          {
                            id: 11510,
                            name: 'Daniel Stern',
                            character: 'Marv',
                            roleKind: 'live_action',
                            confidence: 0.35,
                            bio: 'Not visible.',
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/xray/analyze',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Vision-Provider': 'gemini',
            'X-Gemini-Key': 'AIza_analyze_portraits_key',
          },
          body: JSON.stringify({
            mediaId: 'tt0099785',
            title: 'Home Alone',
            releaseYear: 1990,
            mediaType: 'movie',
            timestampSec: 2505,
            frameBase64: `data:image/jpeg;base64,${TEST_JPEG_BASE64}`,
            cast: [
              {
                id: 4517,
                name: 'Joe Pesci',
                character: 'Harry',
                profilePath: 'https://image.tmdb.org/t/p/w500/4517.jpg',
                order: 1,
              },
              {
                id: 11510,
                name: 'Daniel Stern',
                character: 'Marv',
                profilePath: 'https://image.tmdb.org/t/p/original/11510.jpg',
                order: 2,
              },
            ],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        provider: string;
        actors: Array<{ name: string }>;
      };
      expect(json.provider).toBe('gemini');
      expect(portraitUrls).toEqual([
        'https://image.tmdb.org/t/p/w92/4517.jpg',
        'https://image.tmdb.org/t/p/w92/11510.jpg',
      ]);
      expect(inlineImageCount).toBe(3); // 1 paused frame + 2 reference portraits
      expect(analyzeThinkingConfig).toEqual({ thinkingLevel: 'low' });
      expect(json.actors.map((a) => a.name)).toEqual(['Joe Pesci']);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('normalizes IntroDB timestamps on GET /api/segments', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.startsWith('https://api.introdb.app/segments')) {
        return new Response(
          JSON.stringify({
            imdb_id: 'tt4574334',
            media_type: 'tv',
            is_movie: false,
            season: 1,
            episode: 1,
            intro: { start_sec: 505, end_sec: 555, confidence: 1 },
            recap: null,
            outro: { start_sec: 2774, end_sec: 2852, confidence: 1 },
            post_credits: null,
            no_intro: false,
            no_outro: false,
          }),
          { status: 200 },
        );
      }
      if (u.includes('subs.example/')) {
        return new Response('1\n00:00:01,000 --> 00:00:03,000\nSeverance dialogue.\n'.repeat(80), {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      return origFetch(input);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/segments?id=tt4574334&type=series&season=1&episode=1',
        {},
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        imdbId?: string;
        intro: { startSec: number; endSec: number } | null;
        outro: { startSec: number; endSec: number } | null;
        source: string;
      };
      expect(json.source).toBe('introdb');
      expect(json.imdbId).toBe('tt4574334');
      expect(json.intro).toEqual({ startSec: 505, endSec: 555, confidence: 1 });
      expect(json.outro).toEqual({ startSec: 2774, endSec: 2852, confidence: 1 });

      // Android TV query alias (?imdbId=...&season=...&episode=...) resolves as series
      const aliasRes = await app.request(
        '/api/segments?imdbId=tt4574334&season=1&episode=1',
        {},
        {},
      );
      expect(aliasRes.status).toBe(200);
      const aliasJson = (await aliasRes.json()) as {
        source: string;
        outro: { startSec: number; endSec: number } | null;
      };
      expect(aliasJson.source).toBe('introdb');
      expect(aliasJson.outro).toEqual({ startSec: 2774, endSec: 2852, confidence: 1 });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('rejects low-confidence and oversized segments on GET /api/segments', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          intro: { start_sec: 10, end_sec: 400, confidence: 1 }, // > 210s rejected
          recap: { start_sec: 0, end_sec: 30, confidence: 0.4 }, // < 0.7 confidence rejected
          outro: { start_sec: 2000, end_sec: 2600, confidence: 0.95 }, // > 360s TV outro rejected
          post_credits: { start_sec: 2610, end_sec: 2640, confidence: 0.9 }, // valid
        }),
        { status: 200 },
      )) as typeof fetch;

    try {
      const res = await app.request(
        '/api/segments?id=tt1234567&type=series&season=1&episode=2',
        {},
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        intro: unknown;
        recap: unknown;
        outro: unknown;
        postCredits: { startSec: number; endSec: number } | null;
      };
      expect(json.intro).toBeNull();
      expect(json.recap).toBeNull();
      expect(json.outro).toBeNull();
      expect(json.postCredits).toEqual({ startSec: 2610, endSec: 2640, confidence: 0.9 });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('filters wrong show/movie/episode subtitles and ranks release-matched subs first', async () => {
    const requestedUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      requestedUrls.push(u);
      if (u.endsWith('/manifest.json')) {
        return new Response(
          JSON.stringify({ id: 'test.subs', name: 'SubSense Test', resources: ['subtitles'] }),
          { status: 200 },
        );
      }
      if (u.includes('/subtitles/series/')) {
        return new Response(
          JSON.stringify({
            subtitles: [
              // Wrong episode -> must reject
              { id: 'w1', url: 'https://subs.example/ep5.srt', lang: 'eng', title: 'Severance.S01E05.1080p.ATVP.WEB-DL-NTb.srt' },
              // Wrong season -> must reject
              { id: 'w2', url: 'https://subs.example/s2e3.srt', lang: 'eng', title: 'Severance.S02E03.1080p.ATVP.WEB-DL-NTb.srt' },
              // Wrong IMDb ID -> must reject
              { id: 'w3', url: 'https://subs.example/tt9999999_sub.srt', lang: 'eng', title: 'Severance.S01E03.WEB-DL.srt' },
              // Wrong title -> must reject
              { id: 'w4', url: 'https://subs.example/wrong.srt', lang: 'eng', title: 'Completely.Different.Show.S01E03.WEB-DL.srt' },
              // Forced track (valid episode, lower rank than full dialogue)
              { id: 'f1', url: 'https://subs.example/forced.srt', lang: 'eng', title: 'Severance.S01E03.1080p.ATVP.WEB-DL.Forced-NTb.srt' },
              // Mismatched rip source (BluRay vs WEB-DL stream)
              { id: 'm1', url: 'https://subs.example/bluray.srt', lang: 'eng', title: 'Severance.S01E03.1080p.BluRay-SPARKS.srt' },
              // Exact release match -> must rank #1!
              { id: 'ok1', url: 'https://subs.example/match.srt', lang: 'eng', title: 'Severance.S01E03.1080p.ATVP.WEB-DL-NTb.srt' },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes('subs.example/')) {
        return new Response('1\n00:00:01,000 --> 00:00:03,000\nSeverance dialogue.\n'.repeat(80), {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      return origFetch(input);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/addons/subtitles',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            addons: [{ id: 'sub', name: 'SubSense Test', manifestUrl: 'https://subtest.example/manifest.json', enabled: true }],
            type: 'series',
            id: 'tt11280740:1:3',
            title: 'Severance',
            releaseYear: '2022',
            season: 1,
            episode: 3,
            filename: 'Severance.S01E03.1080p.ATVP.WEB-DL-NTb.mkv',
            preferredLanguages: ['English'],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        subtitles: Array<{ id: string; url: string; matchedRelease?: boolean; isForced?: boolean; syncScore?: number }>;
      };

      // filename= URL must be queried first!
      const subReqs = requestedUrls.filter((u) => u.includes('/subtitles/series/'));
      expect(subReqs[0]).toContain('/filename=');

      const urls = data.subtitles.map((s) => s.url);
      expect(urls).not.toContain('https://subs.example/ep5.srt');
      expect(urls).not.toContain('https://subs.example/s2e3.srt');
      expect(urls).not.toContain('https://subs.example/tt9999999_sub.srt');
      expect(urls).not.toContain('https://subs.example/wrong.srt');

      expect(data.subtitles[0].url).toBe('https://subs.example/match.srt');
      expect(data.subtitles[0].matchedRelease).toBe(true);
      expect(data.subtitles[0].isForced).toBe(false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('uses a valid JPEG with >= 32x32 pixel dimensions for TEST_JPEG_BASE64', () => {
    const bytes = Buffer.from(TEST_JPEG_BASE64, 'base64');
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
    expect(bytes[bytes.length - 2]).toBe(0xff);
    expect(bytes[bytes.length - 1]).toBe(0xd9);

    let i = 2;
    let width = 0;
    let height = 0;
    while (i + 8 < bytes.length) {
      if (bytes[i] !== 0xff) break;
      const marker = bytes[i + 1];
      if (marker === 0xc0 || marker === 0xc2) {
        height = (bytes[i + 5] << 8) + bytes[i + 6];
        width = (bytes[i + 7] << 8) + bytes[i + 8];
        break;
      }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const segLen = (bytes[i + 2] << 8) + bytes[i + 3];
      i += 2 + segLen;
    }

    expect(width).toBeGreaterThanOrEqual(32);
    expect(height).toBeGreaterThanOrEqual(32);
  });

  it('returns empty groups on /api/sports/addon-catalogs when no addons are supplied', async () => {
    const res = await app.request(
      '/api/sports/addon-catalogs',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ addons: [] }),
      },
      {},
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { groups: unknown[]; scannedAddons: unknown[] };
    expect(json.groups).toEqual([]);
    expect(json.scannedAddons).toEqual([]);
  });

  it('scans sports replay catalogs with required extras and preserves addon config query', async () => {
    const origFetch = globalThis.fetch;
    const calls: string[] = [];
    const manifest = {
      id: 'community.nuvio.live-sports',
      version: '4.0.0',
      name: 'Nuvio Live Sports',
      resources: ['catalog', 'meta', 'stream'],
      types: ['tv', 'series', 'channel'],
      catalogs: [
        { type: 'tv', id: 'nuvio_sports_live', name: '🔴 Live Now', extra: [{ name: 'search', isRequired: false }] },
        {
          type: 'tv',
          id: 'nuvio_sports_replays',
          name: '⏪ Sports Replays',
          extra: [{ name: 'skip', isRequired: true }, { name: 'search', isRequired: false }],
        },
        {
          type: 'tv',
          id: 'nuvio_sports_replays_football',
          name: 'Football',
          extra: [
            { name: 'skip', isRequired: true, options: ['0'] },
            { name: 'genre', isRequired: false, options: ['2026-12-19'] },
          ],
        },
        {
          type: 'tv',
          id: 'requires_search',
          name: 'Search Only',
          extra: [{ name: 'search', isRequired: true }],
        },
      ],
    };
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === 'https://sports-addon.example/manifest.json?config=test') {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.startsWith('https://sports-addon.example/catalog/tv/nuvio_sports_live.json?config=test')) {
        return new Response(
          JSON.stringify({
            metas: [
              {
                id: 'live-1',
                type: 'tv',
                name: '🔴 LIVE: Barcelona vs Real Sociedad',
                behaviorHints: { defaultVideoId: 'live-1' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.startsWith('https://sports-addon.example/catalog/tv/nuvio_sports_replays/skip=0.json?config=test')) {
        return new Response(
          JSON.stringify({
            metas: [
              {
                id: 'nuvio_sport_replay_football',
                type: 'series',
                name: '⚽ Football Replays',
                description: 'Browse Football Replays date-wise.',
                behaviorHints: { defaultVideoId: 'nuvio_sport_replay_football:1:1' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (
        url.startsWith(
          'https://sports-addon.example/catalog/tv/nuvio_sports_replays_football/skip=0.json?config=test',
        )
      ) {
        return new Response(
          JSON.stringify({
            metas: [
              {
                id: 'nuvio_sport_sf_7606',
                type: 'tv',
                name: '⏪ Mainz 05 vs 1. FC Köln',
                description: '⏰ Status: ⏪ Replay (Dec 19, 2026)',
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ metas: [] }), { status: 200 });
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/sports/addon-catalogs',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            addons: [
              {
                id: 'nuvio-sports',
                name: 'Nuvio Live Sports',
                manifestUrl: 'https://sports-addon.example/manifest.json?config=test',
                enabled: true,
                kind: 'sports',
              },
            ],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        groups: Array<{
          catalogId: string;
          isReplay?: boolean;
          items: Array<{ id: string; type: string; isReplay?: boolean; isCollection?: boolean }>;
        }>;
      };
      expect(calls.some((u) => u.includes('/catalog/tv/requires_search'))).toBe(false);
      expect(calls).toContain(
        'https://sports-addon.example/catalog/tv/nuvio_sports_replays/skip=0.json?config=test',
      );
      const containerGroup = json.groups.find((g) => g.catalogId === 'nuvio_sports_replays');
      expect(containerGroup?.isReplay).toBe(true);
      expect(containerGroup?.items[0].type).toBe('series');
      expect(containerGroup?.items[0].isCollection).toBe(true);
      const footballGroup = json.groups.find((g) => g.catalogId === 'nuvio_sports_replays_football');
      expect(footballGroup?.isReplay).toBe(true);
      expect(footballGroup?.items[0].isReplay).toBe(true);
      expect(footballGroup?.items[0].isCollection).toBeUndefined();
      const liveGroup = json.groups.find((g) => g.catalogId === 'nuvio_sports_live');
      expect(liveGroup?.isReplay).toBeUndefined();
      expect(liveGroup?.items[0].isCollection).toBeUndefined();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('resolves /api/sports/addon-stream direct streams, skips donation links and preserves config query', async () => {
    const origFetch = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (
        url ===
        'https://sports-addon.example/stream/tv/nuvio_sport_sf_7583%3Ahub_1%3A1.json?config=test'
      ) {
        return new Response(
          JSON.stringify({
            streams: [
              {
                name: '🧿 Support Us',
                title: 'Help keep servers alive',
                externalUrl: 'https://sports-addon.example/donate',
              },
              {
                name: '⚡ Direct Stream',
                title: 'Full Match · 720p',
                url: 'https://cdn.example/master.m3u8?token=abc',
              },
              {
                name: '1080p ClearKey DASH',
                title: 'Plays only in Nebula Player',
                url: 'https://cdn.example/clearkey.m3u8',
              },
              {
                name: 'DASH Stream',
                title: '1080p',
                url: 'https://cdn.example/manifest.mpd',
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ streams: [] }), { status: 200 });
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/sports/addon-stream',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            manifestUrl: 'https://sports-addon.example/manifest.json?config=test',
            type: 'tv',
            id: 'nuvio_sport_sf_7583:hub_1:1',
            addonName: 'Nuvio Live Sports',
            itemName: 'Valencia vs Espanyol Replay',
            isReplay: true,
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        streams: Array<{ url: string; isReplay?: boolean; sourceName: string }>;
        diagnostics: { attempted: string[]; reason?: string };
      };
      expect(json.streams).toHaveLength(1);
      expect(json.streams[0].url).toBe('https://cdn.example/master.m3u8?token=abc');
      expect(json.streams[0].isReplay).toBe(true);
      expect(json.diagnostics.reason).toBeUndefined();
      expect(calls[0]).toContain('?config=test');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('falls back across stream types and resolves YouTube replay links in /api/sports/addon-stream', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false') {
        return new Response(
          JSON.stringify({
            streamingData: {
              formats: [
                {
                  url: 'https://googlevideo.example/videoplayback?itag=22',
                  height: 720,
                  qualityLabel: '720p',
                  mimeType: 'video/mp4; codecs="avc1"',
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (url === 'https://sports-addon.example/stream/tv/yt-replay.json') {
        return new Response(JSON.stringify({ streams: [] }), { status: 200 });
      }
      if (url === 'https://sports-addon.example/stream/series/yt-replay.json') {
        return new Response(
          JSON.stringify({
            streams: [
              {
                name: '▶️ YouTube',
                title: 'Highlights · Full Match',
                ytId: 'abcdefghijk',
                externalUrl: 'https://sports-addon.example/watch?v=abcdefghijk',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (init?.method === 'POST' && url.includes('youtubei')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response(JSON.stringify({ streams: [] }), { status: 200 });
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/sports/addon-stream',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            manifestUrl: 'https://sports-addon.example/manifest.json',
            type: 'tv',
            id: 'yt-replay',
            addonName: 'Nuvio Live Sports',
            itemName: 'Betis vs Sevilla Replay',
            isReplay: true,
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        streams: Array<{ url: string; ytId?: string; isReplay?: boolean }>;
      };
      expect(json.streams.length).toBeGreaterThan(0);
      expect(json.streams[0].ytId).toBe('abcdefghijk');
      expect(json.streams[0].url).toContain('googlevideo.example');
      expect(json.streams[0].isReplay).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('reports a diagnostic reason when /api/sports/addon-stream finds no playable links', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({
          streams: [
            {
              name: '🧿 Support Us',
              externalUrl: 'https://sports-addon.example/donate',
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/sports/addon-stream',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            manifestUrl: 'https://sports-addon.example/manifest.json',
            type: 'series',
            id: 'nuvio_sport_replay_football',
            addonName: 'Nuvio Live Sports',
            itemName: 'Football Replays',
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        streams: unknown[];
        diagnostics: { attempted: string[]; reason?: string };
      };
      expect(json.streams).toEqual([]);
      expect(json.diagnostics.attempted.length).toBeGreaterThanOrEqual(1);
      expect(json.diagnostics.reason).toContain('external');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('tries additional types and preserves query config on /api/addons/meta for replay containers', async () => {
    const origFetch = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://meta-addon.example/meta/movie/')) {
        return new Response(JSON.stringify({ meta: null }), { status: 404 });
      }
      if (url.startsWith('https://meta-addon.example/meta/series/')) {
        return new Response(
          JSON.stringify({
            meta: {
              id: 'nuvio_sport_replay_football',
              type: 'series',
              name: 'Football Replays',
              videos: [{ id: 'nuvio_sport_sf_7583:hub_1:1', title: 'Valencia vs Espanyol' }],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ meta: null }), { status: 404 });
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/addons/meta',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            manifestUrl: 'https://meta-addon.example/manifest.json?config=abc',
            type: 'movie',
            id: 'nuvio_sport_replay_football',
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        meta: { videos?: Array<{ id: string }> } | null;
      };
      expect(json.meta?.videos?.length).toBe(1);
      expect(calls[0]).toBe('https://meta-addon.example/meta/movie/nuvio_sport_replay_football.json?config=abc');
      expect(calls).toContain(
        'https://meta-addon.example/meta/series/nuvio_sport_replay_football.json?config=abc',
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('skips gated/failing Workers AI vision model and parses OpenAI-style choices content on fallback', async () => {
    const calledModels: string[] = [];
    const mockAi = {
      run: async (model: string) => {
        calledModels.push(model);
        if (model === '@cf/meta/llama-4-scout-17b-16e-instruct') {
          throw new Error('5016: Prior to using this model, you must submit the prompt agree');
        }
        return {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  visualCheck: 'John Krasinski visible at desk.',
                  actors: [
                    {
                      id: 17697,
                      name: 'John Krasinski',
                      character: 'Jim Halpert',
                      roleKind: 'live_action',
                      confidence: 0.93,
                    },
                  ],
                }),
              },
            },
          ],
        };
      },
    };

    const res = await app.request(
      '/api/xray/analyze',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Vision-Provider': 'workers_ai',
        },
        body: JSON.stringify({
          mediaId: 'tt0386676',
          title: 'The Office',
          mediaType: 'series',
          season: 1,
          episode: 1,
          timestampSec: 90,
          frameBase64: `data:image/jpeg;base64,${TEST_JPEG_BASE64}`,
          cast: [{ id: 17697, name: 'John Krasinski', character: 'Jim Halpert', order: 0 }],
        }),
      },
      { AI: mockAi },
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      provider: string;
      actors: Array<{ name: string; character: string }>;
    };
    expect(json.provider).toBe('workers_ai');
    expect(calledModels).toContain('@cf/google/gemma-4-26b-a4b-it');
    expect(calledModels).toContain('@cf/meta/llama-4-scout-17b-16e-instruct');
    expect(json.actors[0].name).toBe('John Krasinski');
  });

  it('invokes env.AI.run during /api/xray/test for workers_ai and returns verified model or error', async () => {
    const called: string[] = [];
    const okAi = {
      run: async (model: string) => {
        called.push(model);
        return { choices: [{ message: { content: '{"actors":[]}' } }] };
      },
    };

    const okRes = await app.request(
      '/api/xray/test',
      {
        method: 'POST',
        headers: { 'X-Vision-Provider': 'workers_ai' },
      },
      { AI: okAi },
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      ok: boolean;
      provider: string;
      model?: string;
      visionVerified?: boolean;
    };
    expect(okJson.ok).toBe(true);
    expect(okJson.provider).toBe('workers_ai');
    expect(okJson.model).toBe('@cf/meta/llama-4-scout-17b-16e-instruct');
    expect(okJson.visionVerified).toBe(true);
    expect(called).toEqual(['@cf/meta/llama-4-scout-17b-16e-instruct']);

    const failAi = {
      run: async () => {
        throw new Error('5016: license agree required');
      },
    };
    const failRes = await app.request(
      '/api/xray/test',
      {
        method: 'POST',
        headers: { 'X-Vision-Provider': 'workers_ai' },
      },
      { AI: failAi },
    );
    expect(failRes.status).toBe(200);
    const failJson = (await failRes.json()) as { ok: boolean; provider: string; error?: string };
    expect(failJson.ok).toBe(false);
    expect(failJson.provider).toBe('workers_ai');
    expect(failJson.error).toContain('5016');
  });

  it('prioritizes Llama-4 Maverick over Scout and Qwen on Groq and skips json_object retry for Qwen', async () => {
    const requestedBodies: Array<{ model: string; hasResponseFormat: boolean }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.groq.com/openai/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'qwen/qwen3.8-27b', active: true },
              { id: 'meta-llama/llama-4-scout-17b-16e-instruct', active: true },
              { id: 'meta-llama/llama-4-maverick-17b-128e-instruct', active: true },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('api.groq.com/openai/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          model: string;
          response_format?: unknown;
        };
        requestedBodies.push({
          model: body.model,
          hasResponseFormat: Boolean(body.response_format),
        });
        if (
          body.model === 'meta-llama/llama-4-maverick-17b-128e-instruct' ||
          body.model === 'meta-llama/llama-4-scout-17b-16e-instruct'
        ) {
          return new Response('rate limit', { status: 429 });
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    actors: [
                      { name: 'John Krasinski', character: 'Jim Halpert', confidence: 0.92 },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/xray/analyze',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Vision-Provider': 'groq',
            'X-Groq-Key': 'gsk_test_speed_123',
          },
          body: JSON.stringify({
            mediaId: 'tt0386676',
            title: 'The Office',
            mediaType: 'series',
            timestampSec: 120,
            forceRescan: true,
            frameBase64: `data:image/jpeg;base64,${TEST_JPEG_BASE64}`,
            cast: [{ id: 17697, name: 'John Krasinski', character: 'Jim Halpert', order: 0 }],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      expect(requestedBodies[0]).toEqual({
        model: 'meta-llama/llama-4-maverick-17b-128e-instruct',
        hasResponseFormat: true,
      });
      const qwenCall = requestedBodies.find((r) => r.model === 'qwen/qwen3.8-27b');
      expect(qwenCall).toEqual({
        model: 'qwen/qwen3.8-27b',
        hasResponseFormat: false,
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('uses castSheetBase64 without fetching individual TMDB portraits and drops appearanceMatch=false', async () => {
    let tmdbPortraitFetches = 0;
    let groqImageParts = 0;
    let promptText = '';
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('image.tmdb.org')) {
        tmdbPortraitFetches++;
        return new Response('should not fetch', { status: 500 });
      }
      if (url.includes('api.groq.com/openai/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'meta-llama/llama-4-maverick-17b-128e-instruct', active: true }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('api.groq.com/openai/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
        };
        const content = body.messages?.[0]?.content ?? [];
        groqImageParts = content.filter((p) => p.type === 'image_url').length;
        promptText = content.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('\n');
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    visualCheck: 'Older bearded Black man in dark military cap speaking.',
                    actors: [
                      {
                        name: 'Stellan Skarsgård',
                        character: 'Baron Vladimir Harkonnen',
                        confidence: 0.9,
                        ageMatch: true,
                        genderMatch: true,
                        appearanceMatch: false,
                      },
                      {
                        name: 'Stephen McKinley Henderson',
                        character: 'Thufir Hawat',
                        confidence: 0.94,
                        ageMatch: true,
                        genderMatch: true,
                        appearanceMatch: true,
                        bio: 'Thufir Hawat serves as the Mentat Master of Assassins for House Atreides.',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/xray/analyze',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Vision-Provider': 'groq',
            'X-Groq-Key': 'gsk_test_sheet_123',
          },
          body: JSON.stringify({
            mediaId: 'tt1160419',
            title: 'Dune',
            releaseYear: 2021,
            mediaType: 'movie',
            timestampSec: 2167,
            forceRescan: true,
            frameBase64: `data:image/jpeg;base64,${TEST_JPEG_BASE64}`,
            castSheetBase64: `data:image/jpeg;base64,${TEST_JPEG_BASE64}`,
            castSheetCount: 16,
            cast: [
              {
                id: 1640,
                name: 'Stellan Skarsgård',
                character: 'Baron Vladimir Harkonnen',
                profilePath: 'https://image.tmdb.org/t/p/w185/stellan.jpg',
                order: 5,
              },
              {
                id: 1468,
                name: 'Stephen McKinley Henderson',
                character: 'Thufir Hawat',
                profilePath: 'https://image.tmdb.org/t/p/w185/stephen.jpg',
                order: 9,
              },
            ],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        signalsUsed?: string[];
        actors: Array<{ name: string; id: number }>;
      };
      expect(tmdbPortraitFetches).toBe(0);
      expect(groqImageParts).toBe(2); // 1 paused frame + 1 labeled cast contact sheet
      expect(promptText).toContain('LABELED CAST REFERENCE SHEET');
      expect(json.signalsUsed).toContain('cast-sheet');
      expect(json.actors.map((a) => a.name)).toEqual(['Stephen McKinley Henderson']);
      expect(json.actors[0].id).toBe(1468);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('Stremio Account Transfer Endpoint', () => {
  it('returns 400 when neither authKey nor email+password are provided', async () => {
    const res = await app.request(
      '/api/transfer/stremio',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
      {},
    );
    expect(res.status).toBe(400);
  });

  it('rejects private/loopback URLs on /api/livetv/epg and validates /api/livetv/xtream/catalog', async () => {
    const epgRes = await app.request(
      '/api/livetv/epg',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ epgUrls: [{ url: 'http://127.0.0.1:8080/epg.xml' }] }),
      },
      {},
    );
    expect(epgRes.status).toBe(400);

    const vodRes = await app.request(
      '/api/livetv/xtream/catalog',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ server: 'http://localhost:8080', username: 'u', password: 'p' }),
      },
      {},
    );
    expect(vodRes.status).toBe(400);
  });

  it('hydrates unhydrated SubSense addon, resolves tmdb: ID to IMDb, and preserves tracks alongside OpenSubtitles', async () => {
    const requestedUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      if (url.includes('api.themoviedb.org/3/movie/438631/external_ids')) {
        return new Response(JSON.stringify({ imdb_id: 'tt1160419' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === 'https://subsense.example.com/manifest.json') {
        return new Response(
          JSON.stringify({
            id: 'com.nepiraw.subsense',
            version: '2.4.3',
            name: 'SubSense',
            resources: ['subtitles'],
            types: ['movie', 'series'],
            catalogs: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('opensubtitles.example.com/subtitles/movie/tt1160419.json')) {
        const subs = Array.from({ length: 35 }, (_, i) => ({
          id: `os-${i}`,
          url: `https://subs.test/os-${i}.srt`,
          lang: i < 32 ? 'spa' : 'eng',
        }));
        return new Response(JSON.stringify({ subtitles: subs }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('subsense.example.com/subtitles/movie/tt1160419.json')) {
        return new Response(
          JSON.stringify({
            subtitles: [
              { id: 'ss-fr', url: 'https://subs.test/ss-fr.srt', lang: 'fra', title: 'French SDH' },
              { id: 'ss-en', url: 'https://subs.test/ss-en.srt', lang: 'en-US', title: 'SubDL Retail' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/addons/subtitles',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-TMDB-Key': 'tmdb_test_key',
          },
          body: JSON.stringify({
            type: 'movie',
            id: 'tmdb:438631',
            preferredLanguages: ['English'],
            verify: false,
            addons: [
              {
                id: 'os',
                name: 'OpenSubtitles',
                manifestUrl: 'https://opensubtitles.example.com/manifest.json',
                enabled: true,
                kind: 'stremio',
                manifest: {
                  id: 'os',
                  version: '1.0.0',
                  name: 'OpenSubtitles',
                  resources: ['subtitles'],
                  types: ['movie', 'series'],
                  catalogs: [],
                },
              },
              {
                id: 'subsense',
                name: 'SubSense',
                manifestUrl: 'https://subsense.example.com/manifest.json',
                enabled: true,
                kind: 'stremio',
              },
            ],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        subtitles: Array<{ id: string; lang: string; label: string; addonName: string }>;
      };
      expect(requestedUrls).toContain('https://subsense.example.com/manifest.json');
      const subSenseTracks = json.subtitles.filter((s) => s.addonName === 'SubSense');
      expect(subSenseTracks).toHaveLength(2);
      expect(subSenseTracks[0]).toMatchObject({
        lang: 'English',
        addonName: 'SubSense',
      });
      expect(subSenseTracks[0].label).toContain('SubDL Retail');
      // OpenSubtitles English tracks were also sorted to the top before the 30-track per-addon slice
      const osTracks = json.subtitles.filter((s) => s.addonName === 'OpenSubtitles');
      expect(osTracks[0].lang).toBe('English');
      expect(osTracks.length).toBe(30);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('decompresses gzipped SRT responses in GET /api/proxy/vtt', async () => {
    const srt = '1\n00:00:01,000 --> 00:00:03,000\nHello from SubSense!\n';
    const compressedStream = new Response(srt).body!.pipeThrough(new CompressionStream('gzip'));
    const gzBytes = new Uint8Array(await new Response(compressedStream).arrayBuffer());
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(gzBytes, {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      })) as typeof fetch;

    try {
      const res = await app.request(
        '/api/proxy/vtt?url=' + encodeURIComponent('https://subs.example.com/dune.srt.gz'),
        {},
        {},
      );
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain('WEBVTT');
      expect(text).toContain('00:00:01.000 --> 00:00:03.000');
      expect(text).toContain('Hello from SubSense!');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('skips catalog-only addons like Cinemeta when resolving streams', async () => {
    const requestedUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      requestedUrls.push(u);
      return new Response(
        JSON.stringify({
          streams: [
            {
              name: 'StreamAddon',
              title: 'Sample Movie 1080p',
              url: 'https://cdn.example.com/movie.mp4',
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/addons/streams',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'movie',
            id: 'tt0133093',
            addons: [
              {
                id: 'cinemeta',
                name: 'Cinemeta',
                manifestUrl: 'https://v3-cinemeta.strem.io/manifest.json',
                enabled: true,
                kind: 'stremio',
                manifest: {
                  id: 'com.linvo.cinemeta',
                  name: 'Cinemeta',
                  version: '3.0.0',
                  resources: ['catalog', 'meta'],
                  types: ['movie', 'series'],
                  catalogs: [],
                },
              },
              {
                id: 'streamer',
                name: 'Streamer',
                manifestUrl: 'https://streams.example.com/manifest.json',
                enabled: true,
                kind: 'stremio',
                manifest: {
                  id: 'com.example.streamer',
                  name: 'Streamer',
                  version: '1.0.0',
                  resources: [{ name: 'stream', types: ['movie'], idPrefixes: ['tt'] }],
                  types: ['movie'],
                  catalogs: [],
                },
              },
            ],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { streams: Array<{ addonId: string }> };
      expect(json.streams).toHaveLength(1);
      expect(json.streams[0].addonId).toBe('streamer');
      expect(requestedUrls.some((u) => u.includes('cinemeta') && u.includes('/stream/'))).toBe(false);
      expect(requestedUrls.some((u) => u.includes('streams.example.com/stream/movie/tt0133093.json'))).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('Vision X-Ray v2 (Dialogue + Multi-Frame + Click-to-Zoom)', () => {
  it('attaches zoom crop, previous frame, dialogue cues, and in_scene roleKind for Gemini analyze', async () => {
    let sentParts: Array<{ text?: string; inline_data?: { data?: string } }> = [];
    const fakeJpeg = `data:image/jpeg;base64,${TEST_JPEG_BASE64}`;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.startsWith('https://image.tmdb.org/t/p/')) {
        return new Response(Buffer.from(TEST_JPEG_BASE64, 'base64'), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      if (u.endsWith('generativelanguage.googleapis.com/v1beta/models')) {
        return new Response(
          JSON.stringify({
            models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }],
          }),
          { status: 200 },
        );
      }
      if (u.includes(':generateContent')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          contents?: Array<{ parts?: Array<{ text?: string; inline_data?: { data?: string } }> }>;
        };
        sentParts = parsed.contents?.[0]?.parts ?? [];
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        visualCheck: 'Distant coat matches Harry from previous cut and zoomed crop.',
                        actors: [
                          {
                            id: 4517,
                            name: 'Joe Pesci',
                            character: 'Harry',
                            roleKind: 'in_scene',
                            confidence: 0.89,
                            bio: 'Joe Pesci portrays Harry.',
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/xray/analyze',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Vision-Provider': 'gemini',
            'X-Gemini-Key': 'AIza_xray_v2_test',
          },
          body: JSON.stringify({
            mediaId: 'tt0099785',
            title: 'Home Alone',
            releaseYear: 1990,
            mediaType: 'movie',
            timestampSec: 1200,
            frameBase64: fakeJpeg,
            previousFrameBase64: fakeJpeg,
            previousFrameDeltaSec: 3.5,
            zoomCropBase64: fakeJpeg,
            dialogueContext: '[19:50] Harry, wait up by the van!',
            forceRescan: true,
            cast: [
              {
                id: 4517,
                name: 'Joe Pesci',
                character: 'Harry',
                order: 1,
                profilePath: 'https://image.tmdb.org/t/p/w300/4517.jpg',
              },
            ],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        provider: string;
        signalsUsed?: string[];
        actors: Array<{ name: string; roleKind: string }>;
      };
      expect(json.provider).toBe('gemini');
      expect(json.signalsUsed).toEqual(
        expect.arrayContaining(['hd-frame', 'zoom-crop', 'multi-frame', 'dialogue', 'portraits']),
      );
      expect(json.actors[0]).toMatchObject({ name: 'Joe Pesci', roleKind: 'in_scene' });
      const inlineCount = sentParts.filter((p) => Boolean(p.inline_data)).length;
      expect(inlineCount).toBe(4); // main frame + zoom crop + previous frame + 1 portrait
      const fullText = sentParts.map((p) => p.text ?? '').join('\n');
      expect(fullText).toContain('ZOOMED PERSON CROP');
      expect(fullText).toContain('PREVIOUS SCENE FRAME');
      expect(fullText).toContain('Harry, wait up by the van!');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('caps Groq Vision request at <= 5 total images when scene frames + zoom crop + portraits are combined', async () => {
    let groqImageCount = -1;
    const fakeJpeg = `data:image/jpeg;base64,${TEST_JPEG_BASE64}`;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.startsWith('https://image.tmdb.org/t/p/')) {
        return new Response(Buffer.from(TEST_JPEG_BASE64, 'base64'), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      if (u === 'https://api.groq.com/openai/v1/models') {
        return new Response(
          JSON.stringify({ data: [{ id: 'qwen/qwen3.8-27b', active: true }] }),
          { status: 200 },
        );
      }
      if (u === 'https://api.groq.com/openai/v1/chat/completions') {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ content?: Array<{ type?: string }> }>;
        };
        const blocks = parsed.messages?.[0]?.content ?? [];
        groqImageCount = blocks.filter((b) => b.type === 'image_url').length;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    visualCheck: 'Matched zoomed person.',
                    actors: [
                      {
                        id: 1,
                        name: 'Actor One',
                        character: 'Hero',
                        roleKind: 'live_action',
                        confidence: 0.91,
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const cast = Array.from({ length: 6 }, (_, i) => ({
        id: i + 1,
        name: `Actor ${i + 1}`,
        character: `Role ${i + 1}`,
        order: i,
        profilePath: `https://image.tmdb.org/t/p/w300/${i + 1}.jpg`,
      }));
      const res = await app.request(
        '/api/xray/analyze',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Vision-Provider': 'groq',
            'X-Groq-Key': 'gsk_xray_cap_test',
          },
          body: JSON.stringify({
            mediaId: 'tt1234567',
            title: 'Test Movie',
            mediaType: 'movie',
            timestampSec: 500,
            frameBase64: fakeJpeg,
            previousFrameBase64: fakeJpeg,
            zoomCropBase64: fakeJpeg,
            forceRescan: true,
            cast,
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      expect(groqImageCount).toBe(4); // 3 scene frames + 1 portrait = 4 max for fast Groq latency
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('matches cast by normalized name before trusted IDs and never fabricates IDs for unmatched guests', async () => {
    const fakeJpeg = `data:image/jpeg;base64,${TEST_JPEG_BASE64}`;
    const origFetch = globalThis.fetch;
    let tmdbSearches = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.endsWith('generativelanguage.googleapis.com/v1beta/models')) {
        return new Response(
          JSON.stringify({
            models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }],
          }),
          { status: 200 },
        );
      }
      if (u.includes(':generateContent')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        actors: [
                          {
                            id: 999999,
                            name: 'Joe Pesci',
                            character: 'Harry',
                            roleKind: 'live_action',
                            confidence: 0.95,
                          },
                          {
                            id: 424242,
                            name: 'Guest Actor',
                            character: 'Cousin',
                            roleKind: 'live_action',
                            confidence: 0.91,
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes('api.themoviedb.org/3/search/person')) {
        tmdbSearches++;
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/xray/analyze',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Vision-Provider': 'gemini',
            'X-Gemini-Key': 'AIza_actor_match_test',
          },
          body: JSON.stringify({
            mediaId: 'tt0099785',
            title: 'Home Alone',
            releaseYear: 1990,
            mediaType: 'movie',
            timestampSec: 61,
            frameBase64: fakeJpeg,
            forceRescan: true,
            cast: [
              { id: 4517, name: 'Joe Pesci', character: 'Harry', order: 1 },
              { id: 11510, name: 'Daniel Stern', character: 'Marv', order: 2 },
            ],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        actors: Array<{ id: number; name: string }>;
      };
      const joe = json.actors.find((a) => a.name === 'Joe Pesci');
      const guest = json.actors.find((a) => a.name === 'Guest Actor');
      expect(joe?.id).toBe(4517);
      expect(guest?.id).toBe(0);
      expect(tmdbSearches).toBe(0);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('dedupes X-Ray matches and limits low-visibility guesses when no clear face is present', async () => {
    const fakeJpeg = `data:image/jpeg;base64,${TEST_JPEG_BASE64}`;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.endsWith('generativelanguage.googleapis.com/v1beta/models')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes(':generateContent')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        actors: [
                          {
                            name: 'Joe Pesci',
                            character: 'Harry',
                            roleKind: 'live_action',
                            visibility: 'face',
                            confidence: 0.95,
                          },
                          {
                            name: 'Angela Goethals',
                            character: 'Linnie',
                            roleKind: 'live_action',
                            visibility: 'back',
                            confidence: 0.9,
                          },
                          {
                            name: 'Daniel Stern',
                            character: 'Marv',
                            roleKind: 'live_action',
                            visibility: 'back',
                            confidence: 0.92,
                          },
                          {
                            name: 'Joe Pesci',
                            character: 'Harry',
                            roleKind: 'live_action',
                            visibility: 'face',
                            confidence: 0.8,
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/xray/analyze',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Vision-Provider': 'gemini',
            'X-Gemini-Key': 'AIza_visibility_test',
          },
          body: JSON.stringify({
            mediaId: 'tt0099785',
            title: 'Home Alone',
            releaseYear: 1990,
            mediaType: 'movie',
            timestampSec: 3015,
            frameBase64: fakeJpeg,
            forceRescan: true,
            cast: [
              { id: 4517, name: 'Joe Pesci', character: 'Harry', order: 1 },
              { id: 11510, name: 'Daniel Stern', character: 'Marv', order: 2 },
              { id: 12345, name: 'Angela Goethals', character: 'Linnie', order: 8 },
            ],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        actors: Array<{ id: number; name: string; visibility?: string; confidence: number }>;
      };
      expect(json.actors.filter((a) => a.id === 4517)).toHaveLength(1);
      const backMatches = json.actors.filter((a) => a.visibility && a.visibility !== 'face');
      expect(backMatches).toHaveLength(1);
      expect(backMatches[0].confidence).toBeLessThanOrEqual(0.85);
      expect(json.actors.length).toBeLessThanOrEqual(3);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('resolves unmatched X-Ray guest actors through TMDB person search using title/year scoring', async () => {
    const fakeJpeg = `data:image/jpeg;base64,${TEST_JPEG_BASE64}`;
    const origFetch = globalThis.fetch;
    const searchUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.endsWith('generativelanguage.googleapis.com/v1beta/models')) {
        return new Response(
          JSON.stringify({
            models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }],
          }),
          { status: 200 },
        );
      }
      if (u.includes(':generateContent')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        actors: [
                          {
                            id: 111,
                            name: 'Macaulay Culkin',
                            character: 'Kevin McCallister',
                            roleKind: 'live_action',
                            confidence: 0.96,
                          },
                          {
                            id: 222,
                            name: 'Unknown Extra',
                            character: 'Airport Passenger',
                            roleKind: 'live_action',
                            confidence: 0.7,
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes('api.themoviedb.org/3/search/person')) {
        searchUrls.push(u);
        const query = new URL(u).searchParams.get('query');
        if (query === 'Macaulay Culkin') {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 999111,
                  name: 'Macaulay Culkin Jr.',
                  known_for_department: 'Acting',
                  popularity: 2,
                  known_for: [],
                },
                {
                  id: 11511,
                  name: 'Macaulay Culkin',
                  profile_path: '/mac.jpg',
                  known_for_department: 'Acting',
                  popularity: 24,
                  known_for: [
                    {
                      media_type: 'movie',
                      title: 'Home Alone',
                      release_date: '1990-11-16',
                    },
                  ],
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/xray/analyze',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Vision-Provider': 'gemini',
            'X-Gemini-Key': 'AIza_tmdb_resolution_test',
            'X-TMDB-Key': 'tmdb_test_key',
          },
          body: JSON.stringify({
            mediaId: 'tt0099785',
            title: 'Home Alone',
            releaseYear: 1990,
            mediaType: 'movie',
            timestampSec: 75,
            frameBase64: fakeJpeg,
            forceRescan: true,
            cast: [{ id: 4517, name: 'Joe Pesci', character: 'Harry', order: 1 }],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        actors: Array<{ id: number; name: string; profilePath?: string }>;
      };
      const mac = json.actors.find((a) => a.name === 'Macaulay Culkin');
      const unknown = json.actors.find((a) => a.name === 'Unknown Extra');
      expect(mac?.id).toBe(11511);
      expect(mac?.profilePath).toBe('https://image.tmdb.org/t/p/w185/mac.jpg');
      expect(unknown?.id).toBe(0);
      expect(searchUrls.some((u) => u.includes('query=Macaulay%20Culkin'))).toBe(true);
      expect(searchUrls.every((u) => u.includes('api_key=tmdb_test_key'))).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('blocks private IP targets on GET /api/proxy/resolve', async () => {
    const res = await app.request(
      '/api/proxy/resolve?url=' + encodeURIComponent('http://127.0.0.1/secret.mkv'),
      { method: 'GET' },
      {},
    );
    expect(res.status).toBe(403);
  });

  it('returns CFL and college football matches from ESPN scoreboard for American Football', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('/sports/football/cfl/scoreboard')) {
        return new Response(
          JSON.stringify({
            events: [
              {
                id: 'cfl-1',
                date: '2026-06-12T23:00Z',
                name: 'Toronto Argonauts at Winnipeg Blue Bombers',
                competitions: [
                  {
                    status: {
                      type: { state: 'pre', shortDetail: 'Fri 7:00 PM', description: 'Scheduled' },
                    },
                    competitors: [
                      {
                        id: '86',
                        homeAway: 'home',
                        team: {
                          id: '86',
                          displayName: 'Winnipeg Blue Bombers',
                          shortDisplayName: 'Blue Bombers',
                          abbreviation: 'WPG',
                        },
                      },
                      {
                        id: '85',
                        homeAway: 'away',
                        team: {
                          id: '85',
                          displayName: 'Toronto Argonauts',
                          shortDisplayName: 'Argonauts',
                          abbreviation: 'TOR',
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes('/sports/football/college-football/scoreboard')) {
        return new Response(JSON.stringify({ events: [] }), { status: 200 });
      }
      if (u.includes('/sports/football/nfl/scoreboard')) {
        return new Response(JSON.stringify({ events: [] }), { status: 200 });
      }
      if (u.includes('subs.example/')) {
        return new Response('1\n00:00:01,000 --> 00:00:03,000\nSeverance dialogue.\n'.repeat(80), {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      return origFetch(input);
    }) as typeof fetch;

    try {
      const res = await app.request('/api/sports/scoreboard?sport=football&league=all', {}, {});
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        leagues: Array<{ slug: string; name: string; totalCount: number }>;
        matches: Array<{ leagueId: string; home: { name: string }; away: { name: string } }>;
      };
      expect(json.leagues.map((l) => l.slug)).toEqual(
        expect.arrayContaining(['nfl', 'nfl-redzone', 'cfl', 'college-football']),
      );
      expect(json.matches.some((m) => m.leagueId === 'nfl-redzone')).toBe(true);
      const cflMatch = json.matches.find((m) => m.leagueId === 'cfl');
      expect(cflMatch).toBeDefined();
      expect(cflMatch!.home.name).toBe('Winnipeg Blue Bombers');
      expect(cflMatch!.away.name).toBe('Toronto Argonauts');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('VOD stream title validation & proxy range hardening', () => {
  it('filters out reversed mockbuster titles from /api/addons/streams', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('addon.example/stream/movie/tt21357150.json')) {
        return new Response(
          JSON.stringify({
            streams: [
              {
                name: '[1080p] PlavioHD',
                title: '🎬 Doomsday Avengers (2026) 🎥 WEB-DL 🎞️ AVC 🌐 English',
                url: 'https://cdn.example/doomsday-avengers.mp4',
              },
              {
                name: '[1080p] PlavioHD',
                title: '🎬 Avengers-Doomsday (2026) 🎥 TC 🎞️ AVC 🌐 English',
                url: 'https://cdn.example/avengers-doomsday.mp4',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes('subs.example/')) {
        return new Response('1\n00:00:01,000 --> 00:00:03,000\nSeverance dialogue.\n'.repeat(80), {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      return origFetch(input);
    }) as typeof fetch;

    try {
      const res = await app.request(
        '/api/addons/streams',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'movie',
            id: 'tt21357150',
            title: 'Avengers: Doomsday',
            releaseYear: '2026',
            addons: [
              {
                id: 'a1',
                name: 'Example',
                kind: 'stremio',
                enabled: true,
                manifestUrl: 'https://addon.example/manifest.json',
              },
            ],
          }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { streams: Array<{ url?: string; rawTitle: string }> };
      expect(json.streams).toHaveLength(1);
      expect(json.streams[0].url).toBe('https://cdn.example/avengers-doomsday.mp4');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('sets Accept-Ranges on 206 proxy responses and allows If-Range in OPTIONS', async () => {
    const optRes = await app.request('/api/proxy', { method: 'OPTIONS' }, {});
    expect(optRes.status).toBe(204);
    const allowHeaders = optRes.headers.get('access-control-allow-headers') ?? '';
    expect(allowHeaders).toContain('Range');
    expect(allowHeaders).toContain('If-Range');

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('abcd', {
        status: 206,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Range': 'bytes 0-3/100',
          'Content-Length': '4',
        },
      })) as typeof fetch;

    try {
      const res = await app.request(
        `/api/proxy?url=${encodeURIComponent('https://cdn.example/movie.mp4')}`,
        { headers: { Range: 'bytes=0-3' } },
        {},
      );
      expect(res.status).toBe(206);
      expect(res.headers.get('accept-ranges')).toBe('bytes');
      expect(res.headers.get('content-type')).toBe('video/mp4');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('sniffs extensionless MKV magic bytes in /api/proxy/resolve and verifies OPTIONS Range preflight', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'OPTIONS') {
        return new Response(null, { status: 403 });
      }
      const mkvHead = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0, 0, 0, 0]);
      return new Response(mkvHead, {
        status: 206,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Range': 'bytes 0-15/3500000000',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }) as typeof fetch;

    try {
      const res = await app.request(
        `/api/proxy/resolve?url=${encodeURIComponent('https://r2.example/blob-no-ext')}`,
        {},
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { contentType: string; corsAllowed: boolean; acceptRanges: string };
      expect(json.contentType).toBe('video/x-matroska');
      expect(json.corsAllowed).toBe(false);
      expect(json.acceptRanges).toBe('bytes');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('adds Accept-Ranges: bytes on 200 proxy responses with Content-Length when omitted upstream', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('hello', {
        status: 200,
        headers: {
          'Content-Type': 'video/matroska',
          'Content-Length': '5',
        },
      })) as typeof fetch;

    try {
      const res = await app.request(
        `/api/proxy?url=${encodeURIComponent('https://cdn.example/video-no-ar')}`,
        {},
        {},
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('accept-ranges')).toBe('bytes');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('resolves tmdb: series episode IDs to IMDb IDs via TMDB external_ids and Cinemeta fallback before querying streams', async () => {
    const origFetch = globalThis.fetch;
    const requestedStreamUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('api.themoviedb.org/3/tv/57532/external_ids')) {
        return new Response(JSON.stringify({ imdb_id: 'tt3121722' }), { status: 200 });
      }
      if (u.includes('v3-cinemeta.strem.io/catalog/series/top/search=')) {
        return new Response(
          JSON.stringify({ metas: [{ id: 'tt3121722', name: 'PAW Patrol', releaseInfo: '2013' }] }),
          { status: 200 },
        );
      }
      if (u.includes('aio.example/stream/')) {
        requestedStreamUrls.push(u);
        return new Response(
          JSON.stringify({
            streams: [
              {
                name: '[1080p] Torrentio ⚡',
                title: '🎬 PAW Patrol S01E01 1080p WEB-DL',
                url: 'https://cdn.example/paw.mp4',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes('subs.example/')) {
        return new Response('1\n00:00:01,000 --> 00:00:03,000\nSeverance dialogue.\n'.repeat(80), {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      return origFetch(input);
    }) as typeof fetch;

    try {
      // 1) With TMDB key -> uses /external_ids
      const r1 = await app.request(
        '/api/addons/streams',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-TMDB-Key': 'fake-key' },
          body: JSON.stringify({
            type: 'series',
            id: 'tmdb:57532:1:1',
            title: 'PAW Patrol',
            addons: [
              {
                id: 'aio',
                name: 'AIOStreams',
                kind: 'nuvio',
                enabled: true,
                manifestUrl: 'https://aio.example/manifest.json',
              },
            ],
          }),
        },
        {},
      );
      expect(r1.status).toBe(200);
      expect(requestedStreamUrls[0]).toContain('/stream/series/tt3121722%3A1%3A1.json');

      // 2) Without TMDB key -> falls back to Cinemeta search
      const r2 = await app.request(
        '/api/addons/streams',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'series',
            id: 'tmdb:57532:1:2',
            title: 'PAW Patrol',
            addons: [
              {
                id: 'aio',
                name: 'AIOStreams',
                kind: 'nuvio',
                enabled: true,
                manifestUrl: 'https://aio.example/manifest.json',
              },
            ],
          }),
        },
        {},
      );
      expect(r2.status).toBe(200);
      expect(requestedStreamUrls[1]).toContain('/stream/series/tt3121722%3A1%3A2.json');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
