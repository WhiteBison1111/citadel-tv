import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../index.js';

describe('Sports live stream cleanup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('excludes replay catalogs, condensed games, Support Us, and web-only placeholders from live matchups', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/catalog/tv/replays.json')) {
          return new Response(
            JSON.stringify({
              metas: [
                { id: 'rep1', type: 'tv', name: 'Chiefs vs Patriots Full Game Replay' },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/catalog/tv/live.json')) {
          return new Response(
            JSON.stringify({
              metas: [
                { id: 'live1', type: 'tv', name: 'LIVE: New England Patriots at Kansas City Chiefs' },
                { id: 'rep2', type: 'tv', name: 'NFLVideo | Condensed Game TNF' },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/stream/tv/live1.json')) {
          return new Response(
            JSON.stringify({
              streams: [
                { name: 'Support Us', title: 'Donate on Ko-fi' },
                { name: 'Web Stream', title: 'CDNLiveTV Web Only' },
                {
                  name: 'Direct Stream',
                  title: 'NFLVideo | Condensed Game | HD',
                  url: 'https://cdn.test/condensed.m3u8',
                },
                {
                  name: 'Direct Stream',
                  title: 'Locked Header Feed HD',
                  url: 'https://cdn.test/locked.m3u8',
                  behaviorHints: { proxyHeaders: { request: { Referer: 'https://example.com' } } },
                },
                {
                  name: 'Direct Stream',
                  title: 'NFL Network Live 1080p',
                  url: 'https://cdn.test/nfl-live.m3u8',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const res = await app.request(
      'http://localhost/api/sports/streams',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          match: {
            id: '401873139',
            sport: 'football',
            leagueId: 'nfl',
            leagueName: 'NFL',
            status: 'live',
            statusText: 'Q1 14:10',
            startTime: new Date().toISOString(),
            home: { id: 'kc', name: 'Kansas City Chiefs', shortName: 'Chiefs', abbreviation: 'KC' },
            away: { id: 'ne', name: 'New England Patriots', shortName: 'Patriots', abbreviation: 'NE' },
          },
          addons: [
            {
              id: 'nuvio',
              name: 'Nuvio Live Sports',
              kind: 'sports',
              manifestUrl: 'https://addon.test/manifest.json',
              enabled: true,
              manifest: {
                id: 'nuvio',
                name: 'Nuvio Live Sports',
                version: '4.0.0',
                catalogs: [
                  { type: 'tv', id: 'replays', name: 'Sports Replays' },
                  { type: 'tv', id: 'live', name: 'Live Sports' },
                ],
              },
            },
          ],
          byoChannels: [],
          includeFallback: false,
        }),
      },
      {},
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      streams: Array<{ cleanTitle: string; url: string; score: number }>;
    };
    expect(data.streams.map((s) => s.url)).toEqual([
      'https://cdn.test/nfl-live.m3u8',
      'https://cdn.test/locked.m3u8',
    ]);
    expect(data.streams[0].score).toBeGreaterThan(data.streams[1].score);
  });
});
