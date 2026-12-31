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

type SegmentKind = 'intro' | 'outro' | 'recap' | 'postCredits';

function parseSeg(raw: unknown, kind: SegmentKind, isMovie: boolean): MediaTimeSegment | null {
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
  const confidence = typeof obj.confidence === 'number' ? obj.confidence : undefined;
  const submissionCount =
    typeof obj.submission_count === 'number' && Number.isFinite(obj.submission_count)
      ? obj.submission_count
      : undefined;
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0) {
    return null;
  }
  const dur = endSec - startSec;
  if (dur <= 1) return null;

  // Reject low-confidence or abnormally long timestamps so extra content is never skipped.
  if (confidence !== undefined && confidence < 0.6) {
    return null;
  }
  if (kind === 'intro') {
    if (dur < 5 || dur > 210 || startSec > 900) return null;
  } else if (kind === 'outro') {
    const maxOutroDur = isMovie ? 900 : 360;
    if (dur < 5 || dur > maxOutroDur || startSec < 90) return null;
  } else if (kind === 'recap') {
    if (dur < 5 || dur > 240 || startSec > 600) return null;
  } else if (kind === 'postCredits') {
    if (startSec < 90 || dur < 3) return null;
  }

  return {
    startSec,
    endSec,
    confidence,
    submissionCount,
  };
}

interface TmdbStingerHints {
  hasMidCredits: boolean;
  hasPostCredits: boolean;
}

async function fetchSeasonOutroDurationSec(
  imdbId: string,
  seasonNum: number,
  episodeNum: number,
  env: WorkerEnv,
): Promise<number | null> {
  const seasonCacheKey = `segments:season-outro:v1:${imdbId}:s${seasonNum}`;
  const cached = await getCachedJson<{ durationSec: number | null }>(env, seasonCacheKey);
  if (cached) return cached.durationSec;

  // Probe at most 2 sibling episodes in the same season to learn the show's standard credits length.
  const candidates = Array.from(
    new Set([episodeNum > 1 ? episodeNum - 1 : 2, episodeNum === 1 ? 3 : 1]),
  ).filter((ep) => ep >= 1 && ep !== episodeNum);

  for (const ep of candidates) {
    try {
      const res = await fetch(
        `https://api.introdb.app/segments?imdb_id=${encodeURIComponent(imdbId)}&season=${seasonNum}&episode=${ep}`,
        {
          headers: { 'User-Agent': 'CitadelTV/1.0' },
          signal: AbortSignal.timeout(2500),
        },
      );
      if (!res.ok) continue;
      const raw = (await res.json()) as { outro?: unknown };
      const parsed = parseSeg(raw.outro, 'outro', false);
      if (parsed) {
        const dur = Math.round(parsed.endSec - parsed.startSec);
        if (dur >= 18 && dur <= 120) {
          await setCachedJson(env, seasonCacheKey, { durationSec: dur }, 86400);
          return dur;
        }
      }
    } catch {
      // Ignore sibling lookup timeout
    }
  }
  await setCachedJson(env, seasonCacheKey, { durationSec: null }, 3600);
  return null;
}

async function fetchMovieStingerHints(
  rawId: string,
  imdbId: string,
  tmdbKey: string | undefined,
  env: WorkerEnv,
): Promise<TmdbStingerHints | null> {
  if (!tmdbKey) return null;
  const cacheKey = `tmdb-stingers:v1:${imdbId}`;
  const cached = await getCachedJson<TmdbStingerHints>(env, cacheKey);
  if (cached) return cached;

  try {
    let tmdbNum: string | null = null;
    const clean = rawId.trim();
    if (/^tmdb:\d+/i.test(clean)) {
      tmdbNum = clean.replace(/^tmdb:/i, '').split(':')[0];
    } else {
      const findRes = await fetch(
        `https://api.themoviedb.org/3/find/${encodeURIComponent(imdbId)}?external_source=imdb_id&api_key=${encodeURIComponent(tmdbKey)}`,
        { signal: AbortSignal.timeout(3000) },
      );
      if (findRes.ok) {
        const findJson = (await findRes.json()) as { movie_results?: Array<{ id?: number }> };
        const idNum = findJson.movie_results?.[0]?.id;
        if (typeof idNum === 'number' && Number.isFinite(idNum)) {
          tmdbNum = String(idNum);
        }
      }
    }
    if (!tmdbNum) return null;

    const kwRes = await fetch(
      `https://api.themoviedb.org/3/movie/${encodeURIComponent(tmdbNum)}/keywords?api_key=${encodeURIComponent(tmdbKey)}`,
      { signal: AbortSignal.timeout(3000) },
    );
    if (!kwRes.ok) return null;
    const kwJson = (await kwRes.json()) as { keywords?: Array<{ id?: number; name?: string }> };
    const kws = kwJson.keywords ?? [];
    // TMDB official keyword IDs: 179431 = duringcreditsstinger, 179430 = aftercreditsstinger
    const hasMidCredits = kws.some(
      (k) => k.id === 179431 || (k.name ?? '').toLowerCase() === 'duringcreditsstinger',
    );
    const hasPostCredits = kws.some(
      (k) => k.id === 179430 || (k.name ?? '').toLowerCase() === 'aftercreditsstinger',
    );
    const hints: TmdbStingerHints = { hasMidCredits, hasPostCredits };
    await setCachedJson(env, cacheKey, hints, 86400);
    return hints;
  } catch {
    return null;
  }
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
  const rawId = c.req.query('id') || c.req.query('imdbId') || '';
  const typeParam = (c.req.query('type') || '').toLowerCase();
  const hasSeasonEpParams = Boolean(c.req.query('season') && c.req.query('episode'));
  const isMovie =
    typeParam === 'movie'
      ? true
      : typeParam === 'series' || typeParam === 'tv' || hasSeasonEpParams
        ? false
        : true;

  const parts = rawId.split(':');
  const seasonNum = Math.max(1, Number(c.req.query('season') || (parts.length >= 3 ? parts[parts.length - 2] : 1)) || 1);
  const episodeNum = Math.max(1, Number(c.req.query('episode') || (parts.length >= 3 ? parts[parts.length - 1] : 1)) || 1);

  const tmdbKey = c.req.header('X-TMDB-Key')?.trim() || c.env.TMDB_API_KEY;
  const imdbId = await resolveImdbId(rawId, isMovie, tmdbKey, c.env);
  if (!imdbId) {
    return c.json(EMPTY_SEGMENTS);
  }

  const cacheKey = `segments:v5:${imdbId}:${isMovie ? 'm' : `${seasonNum}:${episodeNum}`}`;
  const cached = await getCachedJson<MediaSegments>(c.env, cacheKey);
  if (cached) {
    return c.json(cached);
  }

  const url = isMovie
    ? `https://api.introdb.app/segments?imdb_id=${encodeURIComponent(imdbId)}&is_movie=true`
    : `https://api.introdb.app/segments?imdb_id=${encodeURIComponent(imdbId)}&season=${seasonNum}&episode=${episodeNum}`;

  try {
    const [introDbResult, stingerHints] = await Promise.all([
      fetch(url, {
        headers: { 'User-Agent': 'CitadelTV/1.0' },
        signal: AbortSignal.timeout(5000),
      }).catch(() => null),
      isMovie ? fetchMovieStingerHints(rawId, imdbId, tmdbKey, c.env) : Promise.resolve(null),
    ]);

    if (!introDbResult || !introDbResult.ok) {
      const fallback: MediaSegments = {
        ...EMPTY_SEGMENTS,
        imdbId,
        hasMidCredits: stingerHints?.hasMidCredits || undefined,
        hasPostCredits: stingerHints?.hasPostCredits || undefined,
      };
      if (stingerHints?.hasMidCredits || stingerHints?.hasPostCredits) {
        await setCachedJson(c.env, cacheKey, fallback, 3600);
      }
      return c.json(fallback);
    }

    const raw = (await introDbResult.json()) as {
      intro?: unknown;
      recap?: unknown;
      outro?: unknown;
      post_credits?: unknown;
      no_intro?: boolean;
      no_outro?: boolean;
    };

    const parsedOutro = parseSeg(raw.outro, 'outro', isMovie);
    // If this series episode has no exact outro timestamp yet, learn the season's credits duration
    // from a sibling episode so Play Next pops up at the show's actual credits length (e.g. 40s).
    let estimatedOutroDurationSec: number | undefined;
    if (!isMovie && !parsedOutro && raw.no_outro !== true) {
      const learned = await fetchSeasonOutroDurationSec(imdbId, seasonNum, episodeNum, c.env);
      if (learned !== null) {
        estimatedOutroDurationSec = learned;
      }
    }

    const normalized: MediaSegments = {
      imdbId,
      intro: parseSeg(raw.intro, 'intro', isMovie),
      recap: parseSeg(raw.recap, 'recap', isMovie),
      outro: parsedOutro,
      postCredits: parseSeg(raw.post_credits, 'postCredits', isMovie),
      estimatedOutroDurationSec,
      hasMidCredits: stingerHints?.hasMidCredits || undefined,
      hasPostCredits: stingerHints?.hasPostCredits || undefined,
      noIntro: raw.no_intro === true,
      noOutro: raw.no_outro === true,
      source: 'introdb',
    };

    const hasAny = Boolean(
      normalized.intro ||
        normalized.recap ||
        normalized.outro ||
        normalized.postCredits ||
        normalized.estimatedOutroDurationSec ||
        normalized.hasMidCredits ||
        normalized.hasPostCredits,
    );
    await setCachedJson(c.env, cacheKey, normalized, hasAny ? 43200 : 3600);
    return c.json(normalized);
  } catch {
    return c.json({ ...EMPTY_SEGMENTS, imdbId });
  }
});
