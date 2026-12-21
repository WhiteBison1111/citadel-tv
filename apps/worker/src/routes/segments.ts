import { Hono } from 'hono';
import type { MediaSegments, MediaTimeSegment } from '@normandy/shared';
import { getCachedJson, setCachedJson, type WorkerEnv } from '../env.js';

export const segmentRoutes = new Hono<{ Bindings: WorkerEnv }>();

const EMPTY_SEGMENTS: MediaSegments = {
  intro: null,
  recap: null,
  outro: null,
  postCredits: null,
  source: 'none',
};

function parseSeg(raw: unknown): MediaTimeSegment | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const startSec =
    typeof obj.start_sec === 'number'
      ? obj.start_sec
      : typeof obj.start_ms === 'number'
        ? obj.start_ms / 1000
        : NaN;
  const endSec =
    typeof obj.end_sec === 'number'
      ? obj.end_sec
      : typeof obj.end_ms === 'number'
        ? obj.end_ms / 1000
        : NaN;
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec + 1) {
    return null;
  }
  return {
    startSec,
    endSec,
    confidence: typeof obj.confidence === 'number' ? obj.confidence : undefined,
  };
}

async function resolveImdbId(
  rawId: string,
  isMovie: boolean,
  tmdbKey: string | undefined,
  env: WorkerEnv,
): Promise<string | null> {
  const clean = rawId.trim();
  if (/^tt\d+/i.test(clean)) {
    return clean.split(':')[0];
  }
  if (/^tmdb:\d+/i.test(clean) && tmdbKey) {
    const tmdbNum = clean.replace(/^tmdb:/i, '').split(':')[0];
    const cacheKey = `tmdb-imdb:${isMovie ? 'm' : 't'}:${tmdbNum}`;
    const cached = await getCachedJson<string>(env, cacheKey);
    if (cached && /^tt\d+$/i.test(cached)) return cached;

    try {
      const kind = isMovie ? 'movie' : 'tv';
      const res = await fetch(
        `https://api.themoviedb.org/3/${kind}/${encodeURIComponent(tmdbNum)}/external_ids?api_key=${encodeURIComponent(tmdbKey)}`,
        { signal: AbortSignal.timeout(4500) },
      );
      if (res.ok) {
        const json = (await res.json()) as { imdb_id?: string };
        if (json.imdb_id && /^tt\d+$/i.test(json.imdb_id)) {
          await setCachedJson(env, cacheKey, json.imdb_id, 86400);
          return json.imdb_id;
        }
      }
    } catch {
      // Ignore TMDB resolution failure
    }
  }
  return null;
}

segmentRoutes.get('/', async (c) => {
  const rawId = c.req.query('id') || '';
  const type = (c.req.query('type') || 'movie').toLowerCase();
  const isMovie = type === 'movie';

  const parts = rawId.split(':');
  const seasonNum = Math.max(1, Number(c.req.query('season') || (parts.length >= 3 ? parts[parts.length - 2] : 1)) || 1);
  const episodeNum = Math.max(1, Number(c.req.query('episode') || (parts.length >= 3 ? parts[parts.length - 1] : 1)) || 1);

  const tmdbKey = c.req.header('X-TMDB-Key')?.trim() || c.env.TMDB_API_KEY;
  const imdbId = await resolveImdbId(rawId, isMovie, tmdbKey, c.env);
  if (!imdbId) {
    return c.json(EMPTY_SEGMENTS);
  }

  const cacheKey = `segments:v1:${imdbId}:${isMovie ? 'm' : `${seasonNum}:${episodeNum}`}`;
  const cached = await getCachedJson<MediaSegments>(c.env, cacheKey);
  if (cached) {
    return c.json(cached);
  }

  const url = isMovie
    ? `https://api.introdb.app/segments?imdb_id=${encodeURIComponent(imdbId)}&is_movie=true`
    : `https://api.introdb.app/segments?imdb_id=${encodeURIComponent(imdbId)}&season=${seasonNum}&episode=${episodeNum}`;

  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CitadelTV/1.0' },
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return c.json({ ...EMPTY_SEGMENTS, imdbId });
    }

    const raw = (await res.json()) as {
      intro?: unknown;
      recap?: unknown;
      outro?: unknown;
      post_credits?: unknown;
      no_intro?: boolean;
      no_outro?: boolean;
    };

    const normalized: MediaSegments = {
      imdbId,
      intro: parseSeg(raw.intro),
      recap: parseSeg(raw.recap),
      outro: parseSeg(raw.outro),
      postCredits: parseSeg(raw.post_credits),
      noIntro: raw.no_intro === true,
      noOutro: raw.no_outro === true,
      source: 'introdb',
    };

    const hasAny = Boolean(
      normalized.intro || normalized.recap || normalized.outro || normalized.postCredits,
    );
    await setCachedJson(c.env, cacheKey, normalized, hasAny ? 43200 : 3600);
    return c.json(normalized);
  } catch {
    return c.json({ ...EMPTY_SEGMENTS, imdbId });
  }
});
