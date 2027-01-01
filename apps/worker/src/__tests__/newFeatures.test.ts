import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../index.js';
import type { WorkerEnv } from '../env.js';

describe('Public Live TV, Multi-Sport Summary, & WeTube routes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns curated public IPTV presets', async () => {
    const res = await app.request('http://localhost/api/livetv/public/presets', {}, {});
    expect(res.status).toBe(200);
    const data = (await res.json()) as { presets: Array<{ id: string }>; verifiedCount: number };
    expect(data.presets.length).toBeGreaterThanOrEqual(8);
    expect(data.presets.some((p) => p.id === 'iptv-org-sports')).toBe(true);
    expect(data.presets.some((p) => p.id === 'free-tv-global')).toBe(true);
  });

  it('serves recommended sports addons from defaults and KV overrides', async () => {
    const defaultRes = await app.request('http://localhost/api/config/sports-addons', {}, {});
    expect(defaultRes.status).toBe(200);
    const defaults = (await defaultRes.json()) as {
      addons: Array<{ id: string; manifestUrl: string; kind: string }>;
      source: string;
    };
    expect(defaults.source).toBe('defaults');
    expect(
      defaults.addons.some(
        (a) => a.manifestUrl === 'https://nuviosports.xyz/manifest.json' && a.kind === 'sports',
      ),
    ).toBe(true);

    const env = {
      CACHE: {
        get: async (_key: string) =>
          JSON.stringify({
            addons: [
              {
                id: 'custom-sports',
                name: 'Custom Sports',
                manifestUrl: 'https://sports.example/manifest.json',
                description: 'Remote sports addon',
                badge: 'New',
              },
              {
                id: 'bad-url',
                name: 'Bad',
                manifestUrl: 'javascript:alert(1)',
                description: 'Invalid URL',
              },
            ],
          }),
        put: async () => {},
      },
    } as unknown as WorkerEnv;

    const res = await app.request('http://localhost/api/config/sports-addons', {}, env);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      addons: Array<{ id: string; kind: string; badge?: string }>;
      source: string;
    };
    expect(data.source).toBe('kv');
    expect(data.addons).toHaveLength(1);
    expect(data.addons[0]).toMatchObject({
      id: 'custom-sports',
      kind: 'sports',
      badge: 'New',
    });
  });

  it('serves public IPTV presets from KV overrides and resolves their channels', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          '#EXTM3U\n#EXTINF:-1 group-title="Sports",Override Sports\nhttps://example.com/override.m3u8\n',
          { status: 200 },
        ),
      ),
    );
    const env = {
      CACHE: {
        get: async (key: string) =>
          key === 'config:public-iptv-presets:v1'
            ? JSON.stringify({
                presets: [
                  {
                    id: 'custom-sports',
                    name: 'Custom Sports',
                    shortName: 'Custom',
                    category: 'Sports',
                    description: 'Remote playlist preset',
                    url: 'https://example.com/custom.m3u',
                    kind: 'm3u',
                  },
                ],
              })
            : null,
        put: async () => {},
      },
    } as unknown as WorkerEnv;

    const presetsRes = await app.request('http://localhost/api/livetv/public/presets', {}, env);
    expect(presetsRes.status).toBe(200);
    const presetsData = (await presetsRes.json()) as {
      presets: Array<{ id: string; url: string }>;
      source: string;
    };
    expect(presetsData.source).toBe('kv');
    expect(presetsData.presets).toHaveLength(1);
    expect(presetsData.presets[0]?.id).toBe('custom-sports');

    const channelsRes = await app.request(
      'http://localhost/api/livetv/public/channels?preset=custom-sports',
      {},
      env,
    );
    expect(channelsRes.status).toBe(200);
    const channelsData = (await channelsRes.json()) as {
      channels: Array<{ cleanName: string }>;
      loadedPresets: string[];
    };
    expect(channelsData.loadedPresets).toEqual(['custom-sports']);
    expect(channelsData.channels).toHaveLength(1);
    expect(channelsData.channels[0]?.cleanName).toBe('Override Sports');
  });

  it('falls back to fallbackUrls when a public IPTV preset primary URL fails', async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requested.push(url);
        if (url === 'https://example.com/primary.m3u') {
          return new Response('Not Found', { status: 404 });
        }
        if (url === 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8') {
          return new Response(
            '#EXTM3U\n#EXTINF:-1 group-title="Sports",Fallback Sports\nhttps://example.com/fb.m3u8\n',
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );
    const kv = new Map<string, string>();
    const env = {
      CACHE: {
        get: async (key: string) => kv.get(key) ?? null,
        put: async (key: string, value: string) => {
          kv.set(key, value);
        },
      },
    } as unknown as WorkerEnv;

    const res = await app.request(
      'http://localhost/api/livetv/public/channels?preset=world-iptv',
      {},
      env,
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      channels: Array<{ cleanName: string }>;
      loadedPresets: string[];
      errors: string[];
    };
    expect(data.loadedPresets).toEqual(['world-iptv']);
    expect(data.channels[0]?.cleanName).toBe('Fallback Sports');
    expect(requested).toContain(
      'https://raw.githubusercontent.com/Romaxa55/world_ip_tv/master/output/index.m3u',
    );
    expect(requested).toContain(
      'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8',
    );
  });

  it('exposes the working sports presets and filters Free-TV sports channels', async () => {
    const res = await app.request('http://localhost/api/livetv/public/presets', {}, {});
    const data = (await res.json()) as {
      presets: Array<{
        id: string;
        url: string;
        epgUrl?: string;
        fallbackUrls?: string[];
        includeKeywords?: string[];
      }>;
    };
    const worldIptv = data.presets.find((p) => p.id === 'world-iptv');
    expect(worldIptv?.url).toBe(
      'https://raw.githubusercontent.com/Romaxa55/world_ip_tv/master/output/index.m3u',
    );
    expect(worldIptv?.fallbackUrls?.length).toBeGreaterThanOrEqual(2);
    const freeTvSports = data.presets.find((p) => p.id === 'free-tv-sports');
    expect(freeTvSports?.url).toContain('Free-TV/IPTV');
    expect(freeTvSports?.includeKeywords).toContain('sport');
    expect(freeTvSports?.fallbackUrls).toContain(
      'https://iptv-org.github.io/iptv/categories/sports.m3u',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          [
            '#EXTM3U',
            '#EXTINF:-1 group-title="Italy",Rai Sport',
            'https://example.com/rai-sport.m3u8',
            '#EXTINF:-1 group-title="Italy",Rai 1',
            'https://example.com/rai1.m3u8',
            '#EXTINF:-1 group-title="Greece",ERT Sports 1',
            'https://example.com/ert-sports.mpd',
            '#EXTINF:-1 group-title="UK",1080p ClearKey DASH Plays only in Nebula Player',
            'https://example.com/nebula-sports.m3u8',
            '#EXTINF:-1 group-title="UK",BT Sport HD',
            'https://example.com/bt-sport.m3u8',
          ].join('\n'),
          { status: 200 },
        ),
      ),
    );
    const kv = new Map<string, string>();
    const env = {
      CACHE: {
        get: async (key: string) => kv.get(key) ?? null,
        put: async (key: string, value: string) => {
          kv.set(key, value);
        },
      },
    } as unknown as WorkerEnv;
    const channelsRes = await app.request(
      'http://localhost/api/livetv/public/channels?preset=free-tv-sports',
      {},
      env,
    );
    expect(channelsRes.status).toBe(200);
    const channelsData = (await channelsRes.json()) as {
      channels: Array<{ cleanName: string }>;
      loadedPresets: string[];
    };
    expect(channelsData.loadedPresets).toEqual(['free-tv-sports']);
    const names = channelsData.channels.map((c) => c.cleanName);
    expect(names).toContain('Rai Sport');
    expect(names).toContain('BT Sport');
    expect(names).not.toContain('Rai 1');
    expect(names).not.toContain('ERT Sports 1');
    expect(names.some((n) => /clearkey|nebula/i.test(n))).toBe(false);
  });

  it('resolves TMDB streaming service shelves from watch providers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/watch/providers/movie') || url.includes('/watch/providers/tv')) {
          return new Response(
            JSON.stringify({
              results: [
                { provider_id: 8, provider_name: 'Netflix', display_priority: 1 },
                { provider_id: 350, provider_name: 'Apple TV+', display_priority: 2 },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/discover/movie')) {
          const params = new URL(url).searchParams;
          const providerId = params.get('with_watch_providers') ?? '0';
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 1000 + Number(providerId),
                  title: `Movie ${providerId}`,
                  poster_path: '/movie.jpg',
                  overview: 'Movie overview',
                  release_date: '2024-01-01',
                  vote_average: 7.5,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/discover/tv')) {
          const params = new URL(url).searchParams;
          const providerId = params.get('with_watch_providers') ?? '0';
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 2000 + Number(providerId),
                  name: `Series ${providerId}`,
                  poster_path: '/series.jpg',
                  overview: 'Series overview',
                  first_air_date: '2023-01-01',
                  vote_average: 8.0,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const noKeyRes = await app.request(
      'http://localhost/api/tmdb/streaming-shelves?services=netflix,apple-tv-plus&region=US',
      {},
      {},
    );
    expect(noKeyRes.status).toBe(200);
    const noKey = (await noKeyRes.json()) as { shelves: unknown[]; configured: boolean };
    expect(noKey.configured).toBe(false);
    expect(noKey.shelves).toHaveLength(0);

    const res = await app.request(
      'http://localhost/api/tmdb/streaming-shelves?services=netflix,apple-tv-plus&region=US',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      shelves: Array<{ serviceId: string; name: string; providerId: number; items: Array<{ id: string; name: string }> }>;
      configured: boolean;
      region: string;
    };
    expect(data.configured).toBe(true);
    expect(data.region).toBe('US');
    expect(data.shelves).toHaveLength(2);
    expect(data.shelves[0]).toMatchObject({ serviceId: 'netflix', providerId: 8 });
    expect(data.shelves[0].items).toHaveLength(2);
    expect(data.shelves[1]).toMatchObject({ serviceId: 'apple-tv-plus', providerId: 350 });
  });

  it('serves TMDB popular movies and TV, and uses certified discover in kids mode', async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requested.push(url);
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 42,
                title: 'Popular Title',
                name: 'Popular Show',
                poster_path: '/p.jpg',
                release_date: '2024-03-03',
                vote_average: 8.1,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const noKey = await app.request('http://localhost/api/tmdb/popular?type=movie', {}, {});
    expect(((await noKey.json()) as { configured: boolean }).configured).toBe(false);

    const movieRes = await app.request(
      'http://localhost/api/tmdb/popular?type=movie',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    const movieData = (await movieRes.json()) as {
      items: Array<{ name: string; type: string }>;
      type: string;
    };
    expect(movieData.type).toBe('movie');
    expect(movieData.items[0]).toMatchObject({ name: 'Popular Title', type: 'movie' });
    expect(requested.some((u) => u.includes('/movie/popular'))).toBe(true);

    const tvRes = await app.request(
      'http://localhost/api/tmdb/popular?type=tv',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    const tvData = (await tvRes.json()) as { items: Array<{ type: string }> };
    expect(tvData.items[0]?.type).toBe('series');

    requested.length = 0;
    await app.request(
      'http://localhost/api/tmdb/popular?type=movie&kids=1',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    const kidsUrl = requested.find((u) => u.includes('discover')) ?? '';
    expect(kidsUrl).toContain('certification.lte=PG');
    expect(kidsUrl).not.toContain('/movie/popular');
  });

  it('keeps only service exclusives by default and can include all service titles', async () => {
    const discoverFor = (providerId: number) => ({
      results: [
        // Shared across both services -> never exclusive.
        { id: 900, title: 'Shared Title', poster_path: '/shared.jpg', release_date: '2024-01-01' },
        // Unique per service.
        {
          id: providerId === 8 ? 901 : 902,
          title: providerId === 8 ? 'Netflix Only' : 'Apple Only',
          poster_path: '/unique.jpg',
          release_date: '2024-02-02',
        },
      ],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/watch/providers/movie') || url.includes('/watch/providers/tv')) {
          return new Response(
            JSON.stringify({
              results: [
                { provider_id: 8, provider_name: 'Netflix', display_priority: 1 },
                { provider_id: 350, provider_name: 'Apple TV+', display_priority: 2 },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/discover/movie')) {
          const providerId = Number(new URL(url).searchParams.get('with_watch_providers') ?? '0');
          return new Response(JSON.stringify(discoverFor(providerId)), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/discover/tv')) {
          return new Response(JSON.stringify({ results: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const exclusiveRes = await app.request(
      'http://localhost/api/tmdb/streaming-shelves?services=netflix,apple-tv-plus&region=US',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    const exclusiveData = (await exclusiveRes.json()) as {
      shelves: Array<{ serviceId: string; items: Array<{ name: string }> }>;
      exclusive: boolean;
    };
    expect(exclusiveData.exclusive).toBe(true);
    const netflix = exclusiveData.shelves.find((s) => s.serviceId === 'netflix');
    const apple = exclusiveData.shelves.find((s) => s.serviceId === 'apple-tv-plus');
    expect(netflix?.items.map((i) => i.name)).toEqual(['Netflix Only']);
    expect(apple?.items.map((i) => i.name)).toEqual(['Apple Only']);

    const allRes = await app.request(
      'http://localhost/api/tmdb/streaming-shelves?services=netflix,apple-tv-plus&region=US&exclusive=0',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    const allData = (await allRes.json()) as {
      shelves: Array<{ serviceId: string; items: Array<{ name: string }> }>;
      exclusive: boolean;
    };
    expect(allData.exclusive).toBe(false);
    expect(
      allData.shelves
        .find((s) => s.serviceId === 'netflix')
        ?.items.some((i) => i.name === 'Shared Title'),
    ).toBe(true);
  });

  it('resolves TMDB studio shelves from company ids', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/discover/movie')) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 11,
                  title: 'Studio Movie',
                  poster_path: '/studio-movie.jpg',
                  overview: 'Studio movie overview',
                  release_date: '2024-01-01',
                  vote_average: 7.1,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/discover/tv')) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 12,
                  name: 'Studio Series',
                  poster_path: '/studio-series.jpg',
                  overview: 'Studio series overview',
                  first_air_date: '2023-01-01',
                  vote_average: 8.1,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const noKeyRes = await app.request(
      'http://localhost/api/tmdb/studio-shelves?studios=marvel,studio-ghibli',
      {},
      {},
    );
    expect(noKeyRes.status).toBe(200);
    const noKey = (await noKeyRes.json()) as { shelves: unknown[]; configured: boolean };
    expect(noKey.configured).toBe(false);
    expect(noKey.shelves).toHaveLength(0);

    const res = await app.request(
      'http://localhost/api/tmdb/studio-shelves?studios=marvel,studio-ghibli',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      shelves: Array<{ studioId: string; name: string; items: Array<{ id: string }> }>;
      configured: boolean;
    };
    expect(data.configured).toBe(true);
    expect(data.shelves).toHaveLength(2);
    expect(data.shelves[0]).toMatchObject({ studioId: 'marvel', name: 'Marvel' });
    expect(data.shelves[0].items).toHaveLength(2);
    expect(data.shelves[1]).toMatchObject({ studioId: 'studio-ghibli' });

    const requestedUrls = vi
      .mocked(fetch)
      .mock.calls.map((call) => decodeURIComponent(String(call[0])))
      .join('\n');
    expect(requestedUrls).toContain('with_companies=420|7505');
    expect(requestedUrls).toContain('with_companies=10342');
  });

  it('rejects unknown public IPTV preset IDs', async () => {
    const res = await app.request('http://localhost/api/livetv/public/channels?preset=evil-url', {}, {});
    expect(res.status).toBe(400);
  });

  it('fetches and parses a public IPTV M3U preset', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          '#EXTM3U url-tvg="https://guide.example.com/guide.xml.gz"\n#EXTINF:-1 tvg-id="espn.us" group-title="Sports" tvg-logo="https://img/espn.png",Test Sports HD\nhttps://example.com/live/sports.m3u8\n',
          { status: 200 },
        ),
      ),
    );
    const res = await app.request(
      'http://localhost/api/livetv/public/channels?preset=iptv-org-sports',
      {},
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      channels: Array<{ cleanName: string; priority: string }>;
      loadedPresets: string[];
      epgUrls: string[];
    };
    expect(data.loadedPresets).toEqual(['iptv-org-sports']);
    expect(data.channels).toHaveLength(1);
    expect(data.channels[0]?.priority).toBe('fallback');
    expect(data.epgUrls[0]).toBe('https://guide.example.com/guide.xml.gz');
    expect(data.epgUrls).toContain('https://epgshare01.online/epgshare01/epg_ripper_US_SPORTS1.xml.gz');
    expect(data.epgUrls).toContain('https://epgshare01.online/epgshare01/epg_ripper_PLEX1.xml.gz');
  });

  it('parses NFL match summary into real football stats with no soccer fallback', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            header: {
              competitions: [
                {
                  competitors: [
                    { homeAway: 'home', team: { id: '21' }, linescores: [{ value: 7 }] },
                    { homeAway: 'away', team: { id: '26' }, linescores: [{ value: 3 }] },
                  ],
                },
              ],
            },
            boxscore: {
              teams: [
                {
                  homeAway: 'home',
                  team: { id: '21' },
                  statistics: [{ name: 'totalYards', displayValue: '350' }],
                },
                {
                  homeAway: 'away',
                  team: { id: '26' },
                  statistics: [{ name: 'totalYards', displayValue: '280' }],
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    const res = await app.request('http://localhost/api/sports/match/football/nfl/401', {}, {});
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      hasData: boolean;
      parsed: { sport: string; teamStats: Array<{ label: string; home: string; away: string }>; soccerStats?: unknown };
    };
    expect(data.hasData).toBe(true);
    expect(data.parsed.sport).toBe('football');
    expect(data.parsed.soccerStats).toBeUndefined();
    expect(data.parsed.teamStats[0]).toMatchObject({ label: 'Total Yards', home: '350', away: '280' });
  });

  it('rejects invalid WeTube video and channel IDs', async () => {
    const badVid = await app.request('http://localhost/api/wetube/stream/not-valid', {}, {});
    expect(badVid.status).toBe(400);
    const badCh = await app.request('http://localhost/api/wetube/channel/bad', {}, {});
    expect(badCh.status).toBe(400);
  });

  it('returns WeTube stream response with SponsorBlock and embed fallback gracefully', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('sponsor.ajay.app')) {
          return new Response(JSON.stringify([{ segment: [10, 35], category: 'sponsor' }]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('{}', { status: 403 });
      }),
    );

    const res = await app.request('http://localhost/api/wetube/stream/dQw4w9WgXcQ', {}, {});
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      videoId: string;
      mode: string;
      embedUrl: string;
      sponsorSegments: Array<{ startSec: number; endSec: number; category: string }>;
    };
    expect(data.videoId).toBe('dQw4w9WgXcQ');
    expect(data.mode).toBe('embed');
    expect(data.embedUrl).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(data.sponsorSegments).toEqual([{ startSec: 10, endSec: 35, category: 'sponsor' }]);
  });

  it('auto-configures bare SubSense URLs, normalizes stremio://, and returns sources metadata', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/manifest.json')) {
          return new Response(
            JSON.stringify({
              id: 'com.subsense.nepiraw',
              name: 'SubSense',
              resources: ['subtitles'],
              behaviorHints: { configurationRequired: true },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        // Configured base64 path returns real SubSense tracks with `label`
        if (/subsense\.nepiraw\.com\/[A-Za-z0-9+/=]+\/subtitles\//.test(url)) {
          return new Response(
            JSON.stringify({
              subtitles: [
                {
                  id: 'ss-1',
                  url: 'https://subsense.nepiraw.com/api/yify/proxy/dune-2021',
                  lang: 'eng',
                  label: 'Yts-subs · [SRT] · Dune 2021',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/api/yify/proxy/')) {
          return new Response('1\n00:00:01,000 --> 00:00:03,000\nDune dialogue line.\n'.repeat(80), {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
          });
        }
        return new Response('Not found', { status: 404 });
      }),
    );

    const res = await app.request('http://localhost/api/addons/subtitles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        addons: [
          {
            id: 'subsense',
            name: 'SubSense',
            manifestUrl: 'stremio://subsense.nepiraw.com/manifest.json',
            enabled: true,
            kind: 'stremio',
          },
        ],
        type: 'movie',
        id: 'tt1160419',
        filename: '⚡ [RD+] 4K\nDune.2021.2160p.mkv\n62 GB',
        preferredLanguages: ['English'],
      }),
    }, {});

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      subtitles: Array<{ label: string; addonName: string }>;
      sources: Array<{ name: string; count: number }>;
    };
    expect(data.subtitles).toHaveLength(1);
    expect(data.subtitles[0]?.addonName).toBe('SubSense');
    expect(data.subtitles[0]?.label).toContain('Yts-subs');
    expect(data.sources).toEqual([{ name: 'SubSense', count: 1 }]);
  });

  it('filters mature videos when WeTube kids=1 is requested', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            contents: {
              twoColumnSearchResultsRenderer: {
                primaryContents: {
                  sectionListRenderer: {
                    contents: [
                      {
                        itemSectionRenderer: {
                          contents: [
                            {
                              videoRenderer: {
                                videoId: 'aaaaaaaaaaa',
                                title: { simpleText: 'Bluey Full Episode Fun' },
                                ownerText: { runs: [{ text: 'Bluey Official' }] },
                              },
                            },
                            {
                              videoRenderer: {
                                videoId: 'bbbbbbbbbbb',
                                title: { simpleText: 'Scary Horror True Crime 18+' },
                                ownerText: { runs: [{ text: 'DarkChannel' }] },
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    const res = await app.request('http://localhost/api/wetube/search?q=fun&kids=1', {}, {});
    expect(res.status).toBe(200);
    const data = (await res.json()) as { videos: Array<{ videoId: string; title: string }> };
    expect(data.videos.map((v) => v.videoId)).toEqual(['aaaaaaaaaaa']);
  });

  it('parses YouTube playlist Atom RSS feed in WeTube', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          `<feed><title>Saved Tech Videos</title><entry><yt:videoId>ccccccccccc</yt:videoId><title>Cool Demo</title><author><name>DemoChan</name></author><published>2026-12-01T00:00:00+00:00</published></entry></feed>`,
          { status: 200 },
        ),
      ),
    );
    const res = await app.request('http://localhost/api/wetube/playlist/PL1234567890abcdef', {}, {});
    expect(res.status).toBe(200);
    const data = (await res.json()) as { title: string; videos: Array<{ videoId: string; title: string }> };
    expect(data.title).toBe('Saved Tech Videos');
    expect(data.videos).toHaveLength(1);
    expect(data.videos[0]?.videoId).toBe('ccccccccccc');
  });

  it('paginates TMDB popular catalog with page param and hasMore flag', async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 501,
                title: 'Page 2 Hit',
                poster_path: '/p2.jpg',
                release_date: '2026-01-01',
                vote_average: 7.4,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const res = await app.request(
      'http://localhost/api/tmdb/popular?type=movie&page=2',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      items: Array<{ id: string; name: string }>;
      hasMore: boolean;
      page: number;
    };
    expect(data.page).toBe(2);
    expect(data.hasMore).toBe(true);
    expect(data.items[0]?.name).toBe('Page 2 Hit');
    expect(requestedUrls.some((u) => u.includes('/movie/popular') && u.includes('page=2'))).toBe(
      true,
    );
  });

  it('paginates a single Kids catalog shelf with shelf and page params', async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 901,
                title: 'Family Adventure 2',
                poster_path: '/fam2.jpg',
                release_date: '2025-06-01',
                vote_average: 7.9,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const res = await app.request(
      'http://localhost/api/tmdb/kids-catalogs?shelf=kids-movies&page=2',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      shelves: Array<{ id: string; items: Array<{ name: string }>; hasMore?: boolean }>;
      page: number;
    };
    expect(data.page).toBe(2);
    expect(data.shelves).toHaveLength(1);
    expect(data.shelves[0]?.id).toBe('kids-movies');
    expect(data.shelves[0]?.hasMore).toBe(true);
    expect(requestedUrls.length).toBeGreaterThan(0);
    expect(requestedUrls.every((u) => u.includes('page=2'))).toBe(true);
  });

  it('returns sorted movie collection and deduplicated similar recommendations', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/movie/1771?')) {
          return new Response(
            JSON.stringify({
              id: 1771,
              title: 'Captain America: The First Avenger',
              release_date: '2011-07-22',
              belongs_to_collection: {
                id: 131295,
                name: 'Captain America Collection',
                poster_path: '/cap-col.jpg',
              },
              recommendations: {
                results: [
                  {
                    id: 100402,
                    media_type: 'movie',
                    title: 'Captain America: The Winter Soldier',
                    poster_path: '/ws.jpg',
                    release_date: '2014-03-20',
                    vote_count: 15000,
                  },
                  {
                    id: 1726,
                    media_type: 'movie',
                    title: 'Iron Man',
                    poster_path: '/im.jpg',
                    release_date: '2008-05-02',
                    vote_count: 20000,
                  },
                ],
              },
              similar: {
                results: [
                  {
                    id: 1726,
                    title: 'Iron Man',
                    poster_path: '/im.jpg',
                    release_date: '2008-05-02',
                  },
                  {
                    id: 10195,
                    title: 'Thor',
                    poster_path: '/thor.jpg',
                    release_date: '2011-04-21',
                  },
                ],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/collection/131295')) {
          return new Response(
            JSON.stringify({
              id: 131295,
              name: 'Captain America Collection',
              parts: [
                {
                  id: 271110,
                  title: 'Captain America: Civil War',
                  poster_path: '/cw.jpg',
                  release_date: '2016-04-27',
                  vote_average: 7.4,
                },
                {
                  id: 1771,
                  title: 'Captain America: The First Avenger',
                  poster_path: '/fa.jpg',
                  release_date: '2011-07-22',
                  vote_average: 7.0,
                },
                {
                  id: 100402,
                  title: 'Captain America: The Winter Soldier',
                  poster_path: '/ws.jpg',
                  release_date: '2014-03-20',
                  vote_average: 7.7,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/search/multi')) {
          return new Response(JSON.stringify({ results: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const res = await app.request(
      'http://localhost/api/title/movie/tmdb:1771/details',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      details: {
        collection?: { name: string; parts: Array<{ tmdbId: number; name: string }> };
        recommendations: Array<{ tmdbId: number; name: string }>;
      };
    };
    expect(data.details.collection?.name).toBe('Captain America Collection');
    expect(data.details.collection?.parts.map((p) => p.tmdbId)).toEqual([1771, 100402, 271110]);
    expect(data.details.recommendations.map((r) => r.tmdbId)).toEqual([1726, 10195]);
  });

  it('returns TV spin-offs and cross-media companions in relatedFranchise', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/tv/1396?')) {
          return new Response(
            JSON.stringify({
              id: 1396,
              name: 'Breaking Bad',
              first_air_date: '2008-01-20',
              recommendations: {
                results: [
                  {
                    id: 60059,
                    media_type: 'tv',
                    name: 'Better Call Saul',
                    poster_path: '/bcs.jpg',
                    first_air_date: '2015-02-08',
                    vote_count: 5000,
                  },
                ],
              },
              similar: {
                results: [
                  {
                    id: 69740,
                    name: 'Ozark',
                    poster_path: '/ozark.jpg',
                    first_air_date: '2017-07-21',
                  },
                ],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('en.wikipedia.org/w/api.php')) {
          return new Response(
            JSON.stringify({
              query: {
                pages: {
                  '1': {
                    title: 'Breaking Bad',
                    revisions: [
                      {
                        slots: {
                          main: {
                            '*': `{{Infobox television\n| name = Breaking Bad\n| related = {{Plainlist|\n* ''[[El Camino: A Breaking Bad Movie]]''\n}}\n| first_aired = 2008\n}}`,
                          },
                        },
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/search/multi')) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 1396,
                  media_type: 'tv',
                  name: 'Breaking Bad',
                  poster_path: '/bb.jpg',
                  vote_count: 10000,
                },
                {
                  id: 559969,
                  media_type: 'movie',
                  title: 'El Camino: A Breaking Bad Movie',
                  poster_path: '/ec.jpg',
                  release_date: '2019-10-11',
                  vote_count: 5000,
                },
                {
                  id: 99999,
                  media_type: 'movie',
                  title: 'Breaking Bad Fan Clip',
                  poster_path: '/fan.jpg',
                  vote_count: 2,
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
      'http://localhost/api/title/tv/tmdb:1396/details',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      details: {
        relatedFranchise?: Array<{ tmdbId: number; type: string; name: string }>;
        recommendations: Array<{ tmdbId: number; name: string }>;
      };
    };
    expect(data.details.relatedFranchise?.map((f) => f.tmdbId)).toEqual([559969]);
    expect(data.details.relatedFranchise?.[0]?.type).toBe('movie');
    expect(data.details.recommendations.map((r) => r.tmdbId)).toEqual([60059, 69740]);
  });

  it('validates /api/addons/subtitles and accepts imdbId fallback', async () => {
    const badRes = await app.request(
      'http://localhost/api/addons/subtitles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'movie' }),
      },
      {},
    );
    expect(badRes.status).toBe(400);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('subs.example.com/en.srt')) {
          return new Response('1\n00:00:01,000 --> 00:00:03,000\nInception dialogue.\n'.repeat(80), {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
          });
        }
        return new Response(
          JSON.stringify({
            subtitles: [
              { id: '1', url: 'https://subs.example.com/en.srt', lang: 'eng', title: 'Inception' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );
    const okRes = await app.request(
      'http://localhost/api/addons/subtitles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imdbId: 'tt1375666', type: 'movie', addons: [] }),
      },
      {},
    );
    expect(okRes.status).toBe(200);
    const data = (await okRes.json()) as { subtitles: Array<{ url: string }> };
    expect(data.subtitles).toHaveLength(1);
  });

  it('skips sports addons, prioritizes SubSense, and keeps episode-titled SubSense subs across multi-season air years', async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        requestedUrls.push(url);
        if (url.includes('sports.example')) {
          throw new Error('sports addon should never be queried for subtitles');
        }
        if (url.endsWith('/manifest.json')) {
          if (url.includes('subsense.nepiraw.com')) {
            return new Response(
              JSON.stringify({ id: 'com.subsense.nepiraw', name: 'SubSense', resources: ['subtitles'] }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({ id: 'com.aio', name: 'AIOStreams', resources: ['stream', 'subtitles'] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('subsense.nepiraw.com')) {
          return new Response(
            JSON.stringify({
              subtitles: [
                {
                  id: 'ss-1',
                  url: 'https://dl.opensubtitles.org/file/1953247078.srt',
                  lang: 'eng',
                  label: 'OpenSubtitles · [SRT] · Beyond Good And Evil (Part 3) 1995.srt',
                  releaseName: 'Beyond Good And Evil (Part 3) 1995',
                },
                {
                  id: 'ss-2',
                  url: 'https://dl.opensubtitles.org/file/1957139358.srt',
                  lang: 'eng',
                  label: 'OpenSubtitles · [SRT] · S04E14 - Beyond Good And Evil.srt',
                  releaseName: 'S04E14 - Beyond Good And Evil',
                },
                {
                  id: 'ss-wrong-ep',
                  url: 'https://dl.opensubtitles.org/file/999.srt',
                  lang: 'eng',
                  label: 'X-Men S04E15 Wrong Episode.srt',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('dl.opensubtitles.org/file/')) {
          return new Response('1\n00:00:01,000 --> 00:00:03,000\nX-Men dialogue.\n'.repeat(80), {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
          });
        }
        // AIOStreams returns duplicate URL — SubSense must win attribution
        return new Response(
          JSON.stringify({
            subtitles: [
              {
                id: 'aio-dup',
                url: 'https://dl.opensubtitles.org/file/1957139358.srt',
                lang: 'eng',
                label: 'S04E14 - Beyond Good And Evil.srt',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const res = await app.request(
      'http://localhost/api/addons/subtitles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'series',
          id: 'tt0103584:4:14',
          title: 'X-Men',
          releaseYear: '1992',
          season: 4,
          episode: 14,
          preferredLanguages: ['en'],
          addons: [
            { id: 'sp', name: 'Sports', manifestUrl: 'https://sports.example/manifest.json', enabled: true, kind: 'sports' },
            { id: 'aio', name: 'AIOStreams', manifestUrl: 'https://aio.example/cfg/manifest.json', enabled: true, kind: 'nuvio' },
            { id: 'ss', name: 'SubSense', manifestUrl: 'https://subsense.nepiraw.com/cfg/manifest.json', enabled: true, kind: 'nuvio' },
          ],
        }),
      },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      subtitles: Array<{ url: string; addonName?: string }>;
      sources: Array<{ name: string; count: number }>;
    };
    expect(requestedUrls.some((u) => u.includes('sports.example'))).toBe(false);
    expect(data.subtitles).toHaveLength(2);
    expect(data.subtitles.every((s) => s.addonName === 'SubSense')).toBe(true);
  });

  it('returns IntroDB movie post-credits and TMDB stinger flags from /api/segments', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('api.introdb.app/segments')) {
          return new Response(
            JSON.stringify({
              intro: null,
              recap: null,
              outro: { start_sec: 8405, end_sec: 8479, confidence: 1 },
              post_credits: { start_sec: 8482, end_sec: 8577, confidence: 1 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/find/tt6791350')) {
          return new Response(JSON.stringify({ movie_results: [{ id: 447365 }] }), { status: 200 });
        }
        if (url.includes('/movie/447365/keywords')) {
          return new Response(
            JSON.stringify({
              keywords: [
                { id: 179431, name: 'duringcreditsstinger' },
                { id: 179430, name: 'aftercreditsstinger' },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const res = await app.request(
      'http://localhost/api/segments?id=tt6791350&type=movie',
      { headers: { 'X-TMDB-Key': 'test-key' } },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      outro: { startSec: number; endSec: number } | null;
      postCredits: { startSec: number; endSec: number } | null;
      hasMidCredits?: boolean;
      hasPostCredits?: boolean;
    };
    expect(data.outro?.startSec).toBe(8405);
    expect(data.postCredits?.startSec).toBe(8482);
    expect(data.hasMidCredits).toBe(true);
    expect(data.hasPostCredits).toBe(true);
  });

  it('learns season estimatedOutroDurationSec from sibling episode when an episode has no IntroDB outro', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('season=4&episode=16')) {
          return new Response(
            JSON.stringify({ intro: null, recap: null, outro: null, post_credits: null, no_outro: false }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('season=4&episode=15')) {
          return new Response(
            JSON.stringify({
              intro: null,
              recap: null,
              outro: { start_sec: 1223.22, end_sec: 1263.22, confidence: 1 },
              post_credits: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const res = await app.request(
      'http://localhost/api/segments?id=tt0103584&type=series&season=4&episode=16',
      {},
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { outro: unknown; estimatedOutroDurationSec?: number };
    expect(data.outro).toBeNull();
    expect(data.estimatedOutroDurationSec).toBe(40);
  });

  it('ranks AnimeTosho Full subtitles first, rejects CD1/CD2 & wrong ordinal seasons, and converts ASS to VTT', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/manifest.json')) {
          return new Response(
            JSON.stringify({ id: 'com.subsense.nepiraw', name: 'SubSense', resources: ['subtitles'] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('subs.example/howl-')) {
          return new Response('1\n00:00:01,000 --> 00:00:03,000\nHowl dialogue.\n'.repeat(80), {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
          });
        }
        return new Response(
          JSON.stringify({
            subtitles: [
              {
                id: 'cd1',
                url: 'https://subs.example/howl-cd1.srt',
                lang: 'eng',
                source: 'opensubtitles',
                label: 'OpenSubtitles · [SRT] · Howls.Moving.Castle.2004.XviD.CD1-WAF.srt',
              },
              {
                id: 'ai-junk',
                url: 'https://subs.example/howl-ai.srt',
                lang: 'eng',
                source: 'subtitlecat',
                label: 'SubtitleCat · [SRT] · Howls Moving Castle 2004.srt',
              },
              {
                id: 'at-signs',
                url: 'https://subs.example/howl-signs.srt',
                lang: 'eng',
                source: 'animetosho-xyz',
                label: "AnimeTosho · [SRT] · Howl's Moving Castle (2004) 1080p BD.mkv · Signs/Songs",
              },
              {
                id: 'pgs-binary',
                url: 'https://subsense.nepiraw.com/api/animetosho-xyz/proxy/eyJpIjoxNzExOTAwLCJwIjoiYXR0YWNobWVudHMvMDAxNDQvYzY0Lnh6P2ZpbGVuYW1lPVNwaXJpdGVkLkF3YXkuMjAwMS5zdXAueHoifQ?fmt=vtt',
                lang: 'eng',
                source: 'animetosho-xyz',
                label: 'AnimeTosho · [PGS] · Spirited.Away.2001.1080p.BluRay.mkv · English',
              },
              {
                id: 'at-full',
                url: 'https://subs.example/howl-full.srt',
                lang: 'eng',
                source: 'animetosho-xyz',
                label: "AnimeTosho · [SRT] · [Judas] Hauru no Ugoku Shiro (2004) 1080p BD.mkv · Full",
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const res = await app.request(
      'http://localhost/api/addons/subtitles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'movie',
          id: 'tt0347149',
          title: "Howl's Moving Castle",
          releaseYear: '2004',
          filename: '[Judas] Howls.Moving.Castle.2004.1080p.BluRay.x265.mkv',
          preferredLanguages: ['en'],
          addons: [
            { id: 'ss', name: 'SubSense', manifestUrl: 'https://subsense.nepiraw.com/cfg/manifest.json', enabled: true, kind: 'nuvio' },
          ],
        }),
      },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { subtitles: Array<{ url: string; isForced?: boolean }> };
    expect(data.subtitles.some((s) => s.url.includes('howl-cd1'))).toBe(false);
    expect(data.subtitles.some((s) => s.url.includes('animetosho-xyz/proxy'))).toBe(false);
    expect(data.subtitles[0]?.url).toBe('https://subs.example/howl-full.srt');
    expect(data.subtitles[0]?.isForced).toBe(false);
    const signsTrack = data.subtitles.find((s) => s.url.includes('howl-signs'));
    expect(signsTrack?.isForced).toBe(true);

    // Verify ASS/SSA to WebVTT conversion strips override tags and skips vector drawings
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          [
            '[Script Info]',
            'Title: Anime',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:00:01.20,0:00:03.50,Default,,0,0,0,,{\\i1}Hello\\NSophie!{\\i0}',
            'Dialogue: 0,0:00:04.00,0:00:05.00,Signs,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}',
          ].join('\n'),
          { status: 200 },
        ),
      ),
    );
    const vttRes = await app.request(
      'http://localhost/api/proxy/vtt?url=' + encodeURIComponent('https://subs.example/anime.ass'),
      {},
      {},
    );
    expect(vttRes.status).toBe(200);
    const vttText = await vttRes.text();
    expect(vttText).toContain('WEBVTT');
    expect(vttText).toContain('00:00:01.200 --> 00:00:03.500');
    expect(vttText).toContain('Hello\nSophie!');
    expect(vttText).not.toContain('m 0 0 l 100');
  });

  it('verifies subtitle URLs, drops dead/HTML/PGS/trailer-stub tracks, fixes mislabelled Malay subs, and deduplicates OpenSubtitles mirrors', async () => {
    const fullSrt = '1\n00:00:05,000 --> 00:00:08,000\nWhy does the sun go on shining?\n'.repeat(120);
    const tinyTrailerSrt = '1\n00:00:02,168 --> 00:00:04,838\nVictor was always the smartest guy.\n';
    const gzStream = new Response(fullSrt).body!.pipeThrough(new CompressionStream('gzip'));
    const gzBytes = new Uint8Array(await new Response(gzStream).arrayBuffer());

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/manifest.json')) {
          return new Response(
            JSON.stringify({ id: 'com.subsense.nepiraw', name: 'SubSense', resources: ['subtitles'] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/subtitles/movie/')) {
          return new Response(
            JSON.stringify({
              subtitles: [
                {
                  id: 'dead-404',
                  url: 'https://subs.example/dead-404.srt',
                  lang: 'eng',
                  label: 'OpenSubtitles · [SRT] · Avengers.Doomsday.2026.1080p.WEB-DL.srt',
                },
                {
                  id: 'html-cf',
                  url: 'https://subs.example/cf-block.srt',
                  lang: 'eng',
                  label: 'OpenSubtitles · [SRT] · Avengers.Doomsday.2026.1080p.srt',
                },
                {
                  id: 'pgs-bin',
                  url: 'https://subs.example/hidden-pgs',
                  lang: 'eng',
                  label: 'OpenSubtitles · [SRT] · Avengers.Doomsday.2026.1080p.BluRay.srt',
                },
                {
                  id: 'trailer-stub',
                  url: 'https://subs.plavio.site/file/5084.srt',
                  lang: 'eng',
                  label: 'Plavio · Avengers Doomsday 2026',
                },
                {
                  id: 'wyzie-ok',
                  url: 'https://sub.wyzie.io/c/19e00c5d/id/1962849391',
                  lang: 'eng',
                  label: 'OpenSubtitles · [SRT] · Avengers.Doomsday.2026.1080p.V2.CAM.x264-DKS.srt',
                },
                {
                  id: 'os-mirror-dup',
                  url: 'https://dl.opensubtitles.org/download/vrf-19e00c5d/file/1962849391.srt',
                  lang: 'eng',
                  label: 'OpenSubtitles · [SRT] · Avengers.Doomsday.2026.1080p.V2.CAM.x264-DKS.srt',
                },
                {
                  id: 'malay-mislabeled',
                  url: 'https://sub.wyzie.io/c/19c30c54/id/1962837214',
                  lang: 'eng',
                  label: 'OpenSubtitles · [SRT] · Avengers Doomsday (2026) (1080P).Malay.srt',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('dead-404.srt')) return new Response('Not Found', { status: 404 });
        if (url.includes('cf-block.srt')) {
          return new Response('<!DOCTYPE html><html><title>Just a moment...</title></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        }
        if (url.includes('hidden-pgs')) {
          return new Response(new Uint8Array([0x50, 0x47, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16]), {
            status: 200,
            headers: { 'Content-Type': 'application/octet-stream' },
          });
        }
        if (url.includes('subs.plavio.site/file/5084.srt')) {
          return new Response(tinyTrailerSrt, {
            status: 200,
            headers: { 'Content-Type': 'application/x-subrip' },
          });
        }
        if (url.includes('sub.wyzie.io/c/19e00c5d/id/1962849391')) {
          return new Response(gzBytes, {
            status: 200,
            headers: { 'Content-Type': 'application/octet-stream' },
          });
        }
        return new Response(fullSrt, {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }),
    );

    const res = await app.request(
      'http://localhost/api/addons/subtitles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'movie',
          id: 'tt21357150',
          title: 'Avengers: Doomsday',
          releaseYear: 2026,
          preferredLanguages: ['English'],
          addons: [
            { id: 'ss', name: 'SubSense', manifestUrl: 'https://subsense.nepiraw.com/cfg/manifest.json', enabled: true, kind: 'nuvio' },
          ],
        }),
      },
      {},
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      subtitles: Array<{ url: string; lang: string; label: string }>;
      verified?: boolean;
      filteredOutCount?: number;
    };
    expect(data.verified).toBe(true);
    expect(data.filteredOutCount).toBe(4); // 404 + HTML + PGS + 1KB movie trailer stub
    const urls = data.subtitles.map((s) => s.url);
    expect(urls).not.toContain('https://subs.example/dead-404.srt');
    expect(urls).not.toContain('https://subs.example/cf-block.srt');
    expect(urls).not.toContain('https://subs.example/hidden-pgs');
    expect(urls).not.toContain('https://subs.plavio.site/file/5084.srt');
    // Only ONE of the two duplicate OpenSubtitles 1962849391 mirrors remains
    expect(urls.filter((u) => u.includes('1962849391'))).toHaveLength(1);
    // Mislabelled Malay track was re-tagged out of English so English ranks first
    const malayTrack = data.subtitles.find((s) => s.url.includes('1962837214'));
    expect(malayTrack?.lang).toBe('Malay');
    expect(data.subtitles[0]?.lang).toBe('English');

    // /api/proxy/vtt must also reject HTML error pages with HTTP 502 instead of wrapping HTML as WEBVTT
    const htmlProxyRes = await app.request(
      'http://localhost/api/proxy/vtt?url=' + encodeURIComponent('https://subs.example/cf-block.srt'),
      {},
      {},
    );
    expect(htmlProxyRes.status).toBe(502);
  });

  it('drops datacenter-blocked OpenSubtitles tracks on Web but keeps them for clientDirect Android TV', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/manifest.json')) {
          return new Response(
            JSON.stringify({ id: 'com.subsense.nepiraw', name: 'SubSense', resources: ['subtitles'] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/subtitles/movie/')) {
          return new Response(
            JSON.stringify({
              subtitles: [
                {
                  id: 'wyzie-429',
                  url: 'https://sub.wyzie.io/c/abc/id/1962849391',
                  lang: 'eng',
                  label: 'OpenSubtitles · [SRT] · Movie.2026.srt',
                },
                {
                  id: 'os-anubis',
                  url: 'https://dl.opensubtitles.org/en/download/src-api/vrf-abc/file/1962849391.srt',
                  lang: 'eng',
                  label: 'OpenSubtitles · [SRT] · Movie.2026.srt',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('sub.wyzie.io')) {
          return new Response(JSON.stringify({ code: 429, message: 'Daily request limit reached' }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('<!doctype html><html><head><title>Making sure you are not a bot!</title></head></html>', {
          status: 401,
          headers: { 'Content-Type': 'text/html' },
        });
      }),
    );

    const payload = {
      type: 'movie',
      id: 'tt21357150',
      title: 'Movie',
      releaseYear: 2026,
      preferredLanguages: ['English'],
      addons: [
        { id: 'ss', name: 'SubSense', manifestUrl: 'https://subsense.nepiraw.com/cfg/manifest.json', enabled: true, kind: 'nuvio' },
      ],
    };

    const webRes = await app.request(
      'http://localhost/api/addons/subtitles',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) },
      {},
    );
    const webData = (await webRes.json()) as { subtitles: Array<{ url: string }> };
    expect(webData.subtitles).toHaveLength(0);

    const tvRes = await app.request(
      'http://localhost/api/addons/subtitles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, clientDirect: true }),
      },
      {},
    );
    const tvData = (await tvRes.json()) as { subtitles: Array<{ url: string }> };
    expect(tvData.subtitles).toHaveLength(1);
    expect(tvData.subtitles[0]?.url).toContain('dl.opensubtitles.org');
  });
});
