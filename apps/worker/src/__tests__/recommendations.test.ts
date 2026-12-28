import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../index.js';
import {
  buildTasteFingerprint,
  isKidsSafeSearchTmdbCandidate,
  isKidsSafeTmdbCandidate,
  isKidsSafeVerifiedMetadata,
  parseAiThemeRailsJson,
} from '../routes/recommendations.js';
import type { WorkerEnv } from '../env.js';

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeCandidate(
  id: number,
  title: string,
  mediaType: 'movie' | 'tv',
  genreIds: number[],
  extra?: Partial<{
    vote_average: number;
    vote_count: number;
    popularity: number;
    release_date: string;
    first_air_date: string;
    adult: boolean;
  }>,
) {
  return {
    id,
    media_type: mediaType,
    ...(mediaType === 'movie' ? { title, release_date: extra?.release_date ?? '2022-05-01' } : { name: title, first_air_date: extra?.first_air_date ?? '2021-09-01' }),
    poster_path: `/poster_${id}.jpg`,
    backdrop_path: `/backdrop_${id}.jpg`,
    overview: `Overview for ${title}`,
    vote_average: extra?.vote_average ?? 7.8,
    vote_count: extra?.vote_count ?? 500,
    popularity: extra?.popularity ?? 55,
    adult: extra?.adult ?? false,
    genre_ids: genreIds,
  };
}

describe('recommendations helpers', () => {
  it('filters out adult and mature genres in Kids Mode', () => {
    expect(isKidsSafeTmdbCandidate({ adult: true, genre_ids: [16, 10751] }, false)).toBe(false);
    expect(isKidsSafeTmdbCandidate({ adult: false, genre_ids: [27, 53] }, true)).toBe(false); // Horror/Thriller
    expect(isKidsSafeTmdbCandidate({ adult: false, genre_ids: [16, 10751, 80] }, true)).toBe(false); // Crime mixes rejected
    expect(isKidsSafeTmdbCandidate({ adult: false, genre_ids: [18] }, true)).toBe(false); // Drama alone without allowed kids genre
    expect(isKidsSafeTmdbCandidate({ adult: false, genre_ids: [16, 10751, 12] }, true)).toBe(true); // Animated Family Adventure
    expect(isKidsSafeTmdbCandidate({ adult: false, genre_ids: [27, 53] }, false)).toBe(true); // Standard profile allows horror
  });

  it('parses fenced markdown JSON from AI curator responses', () => {
    const raw = `Here are your curated rails:\n\`\`\`json\n${JSON.stringify({
      tasteSummary: 'Smart atmospheric sci-fi and tense mysteries',
      rails: [
        {
          title: 'Cerebral Sci-Fi Puzzles',
          subtitle: 'Mind-bending worlds worth decoding',
          picks: [
            { title: 'Arrival', year: 2016, type: 'movie' },
            { title: 'Ex Machina', year: 2014, type: 'movie' },
            { title: 'Dark', year: 2017, type: 'series' },
            { title: 'Severance', year: 2022, type: 'series' },
          ],
        },
      ],
    })}\n\`\`\``;
    const parsed = parseAiThemeRailsJson(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.tasteSummary).toBe('Smart atmospheric sci-fi and tense mysteries');
    expect(parsed?.rails).toHaveLength(1);
    expect(parsed?.rails[0].picks.map((p) => p.title)).toEqual([
      'Arrival',
      'Ex Machina',
      'Dark',
      'Severance',
    ]);
    expect(parsed?.rails[0].picks[2].type).toBe('series');
  });

  it('builds stable fingerprints that ignore order of seeds and vary on kids/ai flags', () => {
    const base = buildTasteFingerprint({
      kids: false,
      seeds: [
        { id: 'tmdb:100', mediaType: 'movie', title: 'Alpha', weight: 3 },
        { id: 'tt0000200:1:2', mediaType: 'series', title: 'Beta', weight: 2 },
      ],
      excludeIds: ['tmdb:100'],
      dislikedTitles: ['Bad Movie'],
      includeAi: true,
      providerHint: 'auto:w',
    });
    const reordered = buildTasteFingerprint({
      kids: false,
      seeds: [
        { id: 'tt0000200:3:1', mediaType: 'series', title: 'Beta', weight: 2 },
        { id: 'tmdb:100', mediaType: 'movie', title: 'Alpha', weight: 3 },
      ],
      excludeIds: ['tmdb:100'],
      dislikedTitles: ['bad movie'],
      includeAi: true,
      providerHint: 'auto:w',
    });
    const kids = buildTasteFingerprint({
      kids: true,
      seeds: [
        { id: 'tmdb:100', mediaType: 'movie', title: 'Alpha', weight: 3 },
        { id: 'tt0000200', mediaType: 'series', title: 'Beta', weight: 2 },
      ],
      excludeIds: ['tmdb:100'],
      dislikedTitles: ['Bad Movie'],
      includeAi: true,
      providerHint: 'auto:w',
    });
    expect(base).toBe(reordered);
    expect(base).not.toBe(kids);
  });
});

describe('POST /api/recommendations/for-you & GET /api/recommendations/search-seeds', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns empty shelves cleanly on cold start (no seeds)', async () => {
    const env: WorkerEnv = { TMDB_API_KEY: 'test-key' };
    const res = await app.request(
      '/api/recommendations/for-you',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: 'p1',
          profileName: 'Alex',
          kids: false,
          seeds: [],
          excludeIds: [],
        }),
      },
      env,
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { shelves: unknown[]; configured: boolean; usedAi: boolean };
    expect(data.configured).toBe(true);
    expect(data.shelves).toEqual([]);
    expect(data.usedAi).toBe(false);
  });

  it('builds deduplicated deterministic shelves + Creator Spotlight while excluding watched/episode-suffixed IDs', async () => {
    const sharedDirector = { id: 999, name: 'Denis Villeneuve', job: 'Director' };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);

      if (url.includes('/find/tt1160419')) {
        return jsonRes({ movie_results: [{ id: 100 }] });
      }
      if (url.includes('/movie/100?')) {
        return jsonRes({
          id: 100,
          title: 'Dune',
          release_date: '2021-10-22',
          genres: [{ id: 878, name: 'Science Fiction' }, { id: 12, name: 'Adventure' }],
          credits: {
            cast: [{ id: 501, name: 'Timothee Chalamet' }],
            crew: [sharedDirector],
          },
          recommendations: {
            results: [
              makeCandidate(201, 'Blade Runner 2049', 'movie', [878, 18]),
              makeCandidate(202, 'Arrival', 'movie', [878, 18]),
              makeCandidate(203, 'Interstellar', 'movie', [878, 12]),
              makeCandidate(204, 'Already Watched Film', 'movie', [878]), // will be excluded
              makeCandidate(205, 'Ex Machina', 'movie', [878, 18]),
              makeCandidate(206, 'Moon', 'movie', [878]),
              makeCandidate(207, 'Annihilation', 'movie', [878]),
              makeCandidate(208, 'District 9', 'movie', [878]),
            ],
          },
          similar: {
            results: [
              makeCandidate(209, 'Contact', 'movie', [878]),
              makeCandidate(210, 'The Martian', 'movie', [878, 12]),
            ],
          },
        });
      }
      if (url.includes('/tv/300?')) {
        return jsonRes({
          id: 300,
          name: 'Foundation',
          first_air_date: '2021-09-24',
          genres: [{ id: 10765, name: 'Sci-Fi & Fantasy' }],
          created_by: [{ id: 999, name: 'Denis Villeneuve' }],
          credits: { cast: [{ id: 502, name: 'Jared Harris' }], crew: [] },
          recommendations: {
            results: [
              makeCandidate(202, 'Arrival', 'movie', [878, 18]), // overlap boost!
              makeCandidate(301, 'The Expanse', 'tv', [10765]),
              makeCandidate(302, 'Silo', 'tv', [10765]),
              makeCandidate(303, 'Severance', 'tv', [10765]),
              makeCandidate(304, 'For All Mankind', 'tv', [10765]),
              makeCandidate(305, 'Dark', 'tv', [10765]),
              makeCandidate(306, 'Andor', 'tv', [10765]),
              makeCandidate(307, 'Westworld', 'tv', [10765]),
              makeCandidate(308, 'Excluded Show', 'tv', [10765]),
            ],
          },
          similar: {
            results: [
              makeCandidate(309, 'Altered Carbon', 'tv', [10765]),
              makeCandidate(310, 'Battlestar Galactica', 'tv', [10765]),
            ],
          },
        });
      }
      if (url.includes('/discover/movie')) {
        return jsonRes({
          results: [
            makeCandidate(401, 'Edge of Tomorrow', 'movie', [878, 28]),
            makeCandidate(402, 'Gravity', 'movie', [878, 18]),
            makeCandidate(403, 'Gattaca', 'movie', [878, 18]),
            makeCandidate(404, 'Children of Men', 'movie', [878, 18]),
            makeCandidate(405, 'Solaris', 'movie', [878, 18]),
            makeCandidate(406, 'Primer', 'movie', [878]),
          ],
        });
      }
      if (url.includes('/discover/tv')) {
        return jsonRes({
          results: [
            makeCandidate(411, 'Three Body', 'tv', [10765]),
            makeCandidate(412, 'Devs', 'tv', [10765]),
            makeCandidate(413, 'Counterpart', 'tv', [10765]),
            makeCandidate(414, 'Fringe', 'tv', [10765]),
            makeCandidate(415, 'Watchmen', 'tv', [10765]),
            makeCandidate(416, 'Fallout', 'tv', [10765]),
          ],
        });
      }
      if (url.includes('/person/999/combined_credits')) {
        return jsonRes({
          crew: [
            makeCandidate(501, 'Incendies', 'movie', [18], { job: 'Director' } as never),
            makeCandidate(502, 'Sicario', 'movie', [80, 53], { job: 'Director' } as never),
            makeCandidate(503, 'Enemy', 'movie', [9648, 53], { job: 'Director' } as never),
            makeCandidate(504, 'Prisoners', 'movie', [80, 53], { job: 'Director' } as never),
            makeCandidate(505, 'Polytechnique', 'movie', [18], { job: 'Director' } as never),
          ].map((x) => ({ ...x, job: 'Director' })),
          cast: [],
        });
      }
      return jsonRes({ results: [] });
    });

    const env: WorkerEnv = { TMDB_API_KEY: 'test-key' };
    const res = await app.request(
      '/api/recommendations/for-you',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: 'p1',
          profileName: 'Alex',
          kids: false,
          includeAi: false,
          seeds: [
            { id: 'tt1160419', mediaType: 'movie', title: 'Dune', weight: 3, origin: 'favorite' },
            { id: 'tmdb:300:1:4', mediaType: 'series', title: 'Foundation', weight: 2.5, origin: 'watched' },
          ],
          excludeIds: ['tmdb:204', 'tmdb:308:2:1', 'tt1160419'],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      configured: boolean;
      usedAi: boolean;
      shelves: Array<{ id: string; kind: string; title: string; items: Array<{ id: string; name: string }> }>;
    };
    expect(data.configured).toBe(true);
    expect(data.usedAi).toBe(false);
    expect(data.shelves.some((s) => s.kind === 'top_picks' && s.title === 'Top Picks for Alex')).toBe(true);
    expect(data.shelves.some((s) => s.kind === 'creator_spotlight' && s.title === 'More from Denis Villeneuve')).toBe(true);

    // Ensure no item appears twice across shelves & excluded IDs never leak through
    const allIds: string[] = [];
    for (const s of data.shelves) {
      for (const item of s.items) {
        allIds.push(`${item.id}:${item.name}`);
      }
    }
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(allIds.some((x) => x.includes('tmdb:204'))).toBe(false);
    expect(allIds.some((x) => x.includes('tmdb:308'))).toBe(false);
    expect(allIds.some((x) => x.includes('tmdb:100'))).toBe(false);
    expect(allIds.some((x) => x.includes('tmdb:300'))).toBe(false);
  });

  it('verifies AI theme picks against TMDB, drops hallucinated titles, and enforces Kids Mode', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/movie/600?')) {
        return jsonRes({
          id: 600,
          title: 'Toy Story',
          release_date: '1995-11-22',
          genres: [{ id: 16, name: 'Animation' }, { id: 10751, name: 'Family' }],
          credits: { cast: [], crew: [] },
          recommendations: {
            results: [
              makeCandidate(601, 'Monsters Inc', 'movie', [16, 10751]),
              makeCandidate(602, 'Finding Nemo', 'movie', [16, 10751]),
              makeCandidate(603, 'Inside Out', 'movie', [16, 10751]),
              makeCandidate(604, 'The Incredibles', 'movie', [16, 10751, 12]),
              makeCandidate(605, 'Scary Slasher', 'movie', [27, 53]), // Must be blocked in Kids Mode!
            ],
          },
          similar: { results: [] },
        });
      }
      if (url.includes('/discover/')) {
        return jsonRes({ results: [] });
      }
      if (url.includes('/search/movie')) {
        const q = decodeURIComponent(new URL(url).searchParams.get('query') || '');
        const table: Record<string, unknown[]> = {
          Coco: [makeCandidate(701, 'Coco', 'movie', [16, 10751], { release_date: '2017-11-22' })],
          'Klaus': [makeCandidate(702, 'Klaus', 'movie', [16, 10751], { release_date: '2019-11-15' })],
          'Wall-E': [makeCandidate(703, 'WALL·E', 'movie', [16, 10751], { release_date: '2008-06-27' })],
          'WALL-E': [makeCandidate(703, 'WALL·E', 'movie', [16, 10751], { release_date: '2008-06-27' })],
          'Paddington': [makeCandidate(704, 'Paddington', 'movie', [10751, 35], { release_date: '2014-11-24' })],
          'Fake Hallucinated Movie': [], // Should be dropped
          'Halloween Horror': [makeCandidate(799, 'Halloween Horror', 'movie', [27, 53], { release_date: '2018-10-19' })], // Blocked in Kids Mode
        };
        return jsonRes({ results: table[q] ?? [] });
      }
      return jsonRes({ results: [] });
    });

    const env: WorkerEnv = {
      TMDB_API_KEY: 'test-key',
      AI: {
        run: async () => ({
          response: JSON.stringify({
            tasteSummary: 'Heartwarming animated adventures',
            rails: [
              {
                title: 'Cozy Animated Wonders',
                subtitle: 'Feel-good stories for movie night',
                picks: [
                  { title: 'Coco', year: 2017, type: 'movie' },
                  { title: 'Klaus', year: 2019, type: 'movie' },
                  { title: 'Paddington', year: 2014, type: 'movie' },
                  { title: 'WALL-E', year: 2008, type: 'movie' },
                  { title: 'Fake Hallucinated Movie', year: 2025, type: 'movie' },
                  { title: 'Halloween Horror', year: 2018, type: 'movie' },
                ],
              },
            ],
          }),
        }),
      },
    };

    const res = await app.request(
      '/api/recommendations/for-you',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: 'kids-1',
          profileName: 'Kids',
          kids: true,
          includeAi: true,
          seeds: [{ id: 'tmdb:600', mediaType: 'movie', title: 'Toy Story', weight: 3, origin: 'favorite' }],
          excludeIds: [],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      usedAi: boolean;
      aiProvider?: string;
      tasteSummary?: string;
      shelves: Array<{ kind: string; title: string; items: Array<{ name: string }> }>;
    };
    expect(data.usedAi).toBe(true);
    expect(data.aiProvider).toBe('workers_ai');
    expect(data.tasteSummary).toBe('Heartwarming animated adventures');

    const allNames = data.shelves.flatMap((s) => s.items.map((i) => i.name));
    expect(allNames).not.toContain('Scary Slasher');
    expect(allNames).not.toContain('Halloween Horror');
    expect(allNames).not.toContain('Fake Hallucinated Movie');
    expect(data.shelves.some((s) => s.kind === 'ai_theme' && s.title === 'Cozy Animated Wonders')).toBe(true);
  });

  it('gracefully falls back to TMDB-only shelves when AI provider throws', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/movie/800?')) {
        return jsonRes({
          id: 800,
          title: 'Inception',
          release_date: '2010-07-16',
          genres: [{ id: 878, name: 'Science Fiction' }],
          credits: { cast: [], crew: [] },
          recommendations: {
            results: [
              makeCandidate(801, 'Tenet', 'movie', [878, 28]),
              makeCandidate(802, 'Memento', 'movie', [9648, 53]),
              makeCandidate(803, 'Shutter Island', 'movie', [53, 9648]),
              makeCandidate(804, 'Prestige', 'movie', [18, 9648]),
            ],
          },
          similar: { results: [] },
        });
      }
      return jsonRes({ results: [] });
    });

    const env: WorkerEnv = {
      TMDB_API_KEY: 'test-key',
      AI: {
        run: async () => {
          throw new Error('Workers AI down');
        },
      },
    };

    const res = await app.request(
      '/api/recommendations/for-you',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: 'p1',
          kids: false,
          includeAi: true,
          seeds: [{ id: 'tmdb:800', mediaType: 'movie', title: 'Inception', weight: 3 }],
          excludeIds: [],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as { usedAi: boolean; shelves: Array<{ kind: string }> };
    expect(data.usedAi).toBe(false);
    expect(data.shelves.some((s) => s.kind === 'top_picks')).toBe(true);
  });

  it('filters out adult and non-core titles strictly in Kids search', () => {
    expect(isKidsSafeSearchTmdbCandidate({ adult: true, genre_ids: [16, 10751], title: 'Bad' }, false)).toBe(false);
    expect(isKidsSafeSearchTmdbCandidate({ adult: false, genre_ids: [878, 12], title: 'Dune' }, true)).toBe(false);
    expect(isKidsSafeSearchTmdbCandidate({ adult: false, genre_ids: [35], title: "National Lampoon's Christmas Vacation" }, true)).toBe(false);
    expect(isKidsSafeSearchTmdbCandidate({ adult: false, genre_ids: [16, 10751], title: 'Toy Story' }, true)).toBe(true);
    expect(isKidsSafeSearchTmdbCandidate({ adult: false, genre_ids: [16, 35], title: 'Sausage Party' }, true)).toBe(false);

    // Verified metadata rules
    expect(isKidsSafeVerifiedMetadata({ title: 'A PAW Patrol Christmas', genres: ['Animation', 'Family'] })).toBe(true);
    expect(isKidsSafeVerifiedMetadata({ title: 'How the Grinch Stole Christmas', genres: ['Comedy', 'Family', 'Fantasy'], certification: 'PG' })).toBe(true);
    expect(isKidsSafeVerifiedMetadata({ title: "National Lampoon's Christmas Vacation", genres: ['Comedy'] })).toBe(false);
    expect(isKidsSafeVerifiedMetadata({ title: 'Home for Christmas', genres: ['Comedy', 'Drama', 'Romance'] })).toBe(false);
    expect(isKidsSafeVerifiedMetadata({ title: 'Deadpool', genres: ['Action', 'Comedy', 'Sci-Fi'], certification: 'R' })).toBe(false);
    expect(isKidsSafeVerifiedMetadata({ title: 'Sausage Party', genres: ['Animation', 'Comedy'], certification: 'R' })).toBe(false);
    expect(isKidsSafeVerifiedMetadata({ title: 'Hazbin Hotel', genres: ['Animation', 'Comedy'], certification: 'TV-MA' })).toBe(false);
  });

  it('returns filtered TasteSeedTitle results from /search-seeds', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('v3-cinemeta.strem.io/meta/movie/tt37671699.json')) {
        return jsonRes({ meta: { name: 'A PAW Patrol Christmas', genres: ['Animation', 'Family'] } });
      }
      if (url.includes('v3-cinemeta.strem.io/meta/movie/tt0097958.json')) {
        return jsonRes({ meta: { name: "National Lampoon's Christmas Vacation", genres: ['Comedy'] } });
      }
      if (url.includes('v3-cinemeta.strem.io/meta/series/tt10069398.json')) {
        return jsonRes({ meta: { name: 'Home for Christmas', genres: ['Comedy', 'Drama', 'Romance'] } });
      }
      if (url.includes('v3-cinemeta.strem.io/catalog/movie/')) {
        return jsonRes({
          metas: [
            { id: 'tt37671699', name: 'A PAW Patrol Christmas', type: 'movie', poster: 'https://img/paw.jpg', releaseInfo: '2025' },
            { id: 'tt0097958', name: "National Lampoon's Christmas Vacation", type: 'movie', poster: 'https://img/lampoon.jpg', releaseInfo: '1989' },
          ],
        });
      }
      if (url.includes('v3-cinemeta.strem.io/catalog/series/')) {
        return jsonRes({
          metas: [
            { id: 'tt10069398', name: 'Home for Christmas', type: 'series', poster: 'https://img/home.jpg', releaseInfo: '2019' },
          ],
        });
      }
      if (url.includes('/search/multi')) {
        return jsonRes({
          results: [
            makeCandidate(10, 'Toy Story Christmas', 'movie', [16, 10751]),
            makeCandidate(11, 'Saw Horror', 'movie', [27]),
            makeCandidate(12, 'Dune', 'movie', [878, 12]),
            makeCandidate(13, 'Sausage Party', 'movie', [16, 35]),
            makeCandidate(14, 'Hazbin Hotel', 'tv', [16, 35]),
            { id: 15, media_type: 'person', name: 'Random Actor' },
          ],
        });
      }
      if (url.includes('/movie/10/release_dates')) {
        return jsonRes({ results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'G' }] }] });
      }
      if (url.includes('/movie/13/release_dates')) {
        return jsonRes({ results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'R' }] }] });
      }
      if (url.includes('/tv/14/content_ratings')) {
        return jsonRes({ results: [{ iso_3166_1: 'US', rating: 'TV-MA' }] });
      }
      return jsonRes({ results: [] });
    });

    const env: WorkerEnv = { TMDB_API_KEY: 'test-key' };
    const res = await app.request('/api/recommendations/search-seeds?q=Christmas&kids=1', {}, env);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      configured: boolean;
      items: Array<{ id: string; title: string; genres?: string[]; certification?: string }>;
    };
    expect(data.configured).toBe(true);
    const titles = data.items.map((i) => i.title);
    expect(titles).toContain('A PAW Patrol Christmas');
    expect(titles).toContain('Toy Story Christmas');
    expect(titles).not.toContain('Saw Horror');
    expect(titles).not.toContain('Dune');
    expect(titles).not.toContain("National Lampoon's Christmas Vacation");
    expect(titles).not.toContain('Home for Christmas');
    expect(titles).not.toContain('Sausage Party');
    expect(titles).not.toContain('Hazbin Hotel');

    const paw = data.items.find((i) => i.id === 'tt37671699');
    expect(paw?.genres).toEqual(['Animation', 'Family']);
    const toy = data.items.find((i) => i.id === 'tmdb:10');
    expect(toy?.certification).toBe('G');
    expect(toy?.genres).toEqual(['Animation', 'Family']);
  });

  it('ranks prefix autocomplete matches like Rea -> Reacher first using Cinemeta + TMDB', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('v3-cinemeta.strem.io/catalog/series/')) {
        return jsonRes({
          metas: [
            { id: 'tt9288030', name: 'Reacher', type: 'series', poster: 'https://img/reacher.jpg', releaseInfo: '2022-' },
            { id: 'tt1837492', name: '13 Reasons Why', type: 'series', poster: 'https://img/13.jpg', releaseInfo: '2017-' },
          ],
        });
      }
      if (url.includes('v3-cinemeta.strem.io')) {
        return jsonRes({ metas: [] });
      }
      return jsonRes({ results: [] });
    });

    const env: WorkerEnv = {};
    const res = await app.request('/api/recommendations/search-seeds?q=Rea', {}, env);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { configured: boolean; items: Array<{ id: string; title: string }> };
    expect(data.configured).toBe(true);
    expect(data.items[0].title).toBe('Reacher');
    expect(data.items[0].id).toBe('tt9288030');
  });
});
