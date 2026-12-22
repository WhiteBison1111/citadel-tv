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

  it('reports 403-blocked addons in failedAddonIds and skips reinstall/token prompts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('blocked.test/manifest.json')) {
          return new Response('Forbidden', { status: 403 });
        }
        if (url.includes('cfg.test/catalog/sport/sports_american_football.json')) {
          return new Response(
            JSON.stringify({
              metas: [{ id: 'am1', type: 'sport', name: 'Kansas City Chiefs vs New England Patriots' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('cfg.test/stream/sport/am1.json')) {
          return new Response(
            JSON.stringify({
              streams: [
                {
                  name: 'Please reinstall the addon',
                  title: 'Visit example.test/configure',
                  url: 'https://example.test/configure',
                },
                {
                  name: 'Token Required',
                  title: 'Missing token',
                  url: 'https://example.test/stream.m3u8',
                },
                {
                  name: 'Live Feed',
                  title: 'CBS Live 1080p',
                  url: 'https://ok.test/cbs.m3u8',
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
            statusText: 'Q1 10:00',
            startTime: new Date().toISOString(),
            home: { id: 'kc', name: 'Kansas City Chiefs', shortName: 'Chiefs', abbreviation: 'KC' },
            away: { id: 'ne', name: 'New England Patriots', shortName: 'Patriots', abbreviation: 'NE' },
          },
          addons: [
            {
              id: 'blocked',
              name: 'Blocked Sports',
              kind: 'sports',
              manifestUrl: 'https://blocked.test/manifest.json',
              enabled: true,
            },
            {
              id: 'cfg',
              name: 'Multi Catalog Sports',
              kind: 'sports',
              manifestUrl: 'https://cfg.test/manifest.json',
              enabled: true,
              manifest: {
                id: 'cfg',
                name: 'Multi Catalog Sports',
                version: '1.0.0',
                catalogs: [
                  { type: 'sport', id: 'sports_football', name: 'Football' },
                  { type: 'sport', id: 'sports_american_football', name: 'American Football' },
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
      streams: Array<{ url: string }>;
      failedAddonIds: string[];
    };
    expect(data.failedAddonIds).toEqual(['blocked']);
    expect(data.streams.map((s) => s.url)).toEqual(['https://ok.test/cbs.m3u8']);
  });

  it('rejects wrong-game matchup entries like Chargers at Broncos on Chiefs vs Patriots', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/catalog/tv/live.json')) {
          return new Response(
            JSON.stringify({
              metas: [
                {
                  id: 'wrong-game',
                  type: 'tv',
                  name: 'Los Angeles Chargers at Denver Broncos',
                  description: 'NFL Live on ESPN',
                },
                {
                  id: 'right-game',
                  type: 'tv',
                  name: 'Kansas City Chiefs vs New England Patriots',
                  description: 'NFL Live on ESPN',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/stream/tv/wrong-game.json')) {
          return new Response(
            JSON.stringify({
              streams: [{ name: 'MediaFusion', title: 'Chargers Live', url: 'https://mf.test/chargers.m3u8' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/stream/tv/right-game.json')) {
          return new Response(
            JSON.stringify({
              streams: [{ name: 'MediaFusion', title: 'Chiefs Live', url: 'https://mf.test/chiefs.m3u8' }],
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
            statusText: 'Q1 10:00',
            startTime: new Date().toISOString(),
            home: { id: 'kc', name: 'Kansas City Chiefs', shortName: 'Chiefs', abbreviation: 'KC' },
            away: { id: 'ne', name: 'New England Patriots', shortName: 'Patriots', abbreviation: 'NE' },
          },
          addons: [
            {
              id: 'mf',
              name: 'MediaFusion',
              kind: 'sports',
              manifestUrl: 'https://mf.test/manifest.json',
              enabled: true,
              manifest: {
                id: 'mf',
                name: 'MediaFusion',
                version: '1.0.0',
                catalogs: [{ type: 'tv', id: 'live', name: 'Live Sports' }],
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
    const data = (await res.json()) as { streams: Array<{ url: string }> };
    expect(data.streams.map((s) => s.url)).toEqual(['https://mf.test/chiefs.m3u8']);
  });
});
