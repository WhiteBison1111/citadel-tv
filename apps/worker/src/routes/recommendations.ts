import { Hono } from 'hono';
import {
  KIDS_ALLOWED_RATINGS,
  KIDS_BLOCKED_GENRES_RE,
  KIDS_BLOCKED_KEYWORDS_RE,
  type PersonalizedShelf,
  type RecommendationSeedInput,
  type RecommendationsRequest,
  type RecommendationsResponse,
  type StremioMetaPreview,
  type TasteSeedTitle,
} from '@normandy/shared';
import { getCachedJson, setCachedJson, type WorkerEnv } from '../env.js';
import { fetchSafeExternal, isSafeExternalUrl } from './proxy.js';

export const recommendationsRoutes = new Hono<{ Bindings: WorkerEnv }>();

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p';

const KIDS_BLOCKED_GENRES = new Set([27, 53, 80, 10752, 10768]); // Horror, Thriller, Crime, War, War & Politics
const KIDS_ALLOWED_GENRES = new Set([10751, 16, 10762, 12, 35, 14]); // Family, Animation, Kids, Adventure, Comedy, Fantasy
const KIDS_CORE_GENRES = new Set([10751, 10762, 16]); // Family, Kids, Animation
const KIDS_MATURE_COMPANION_GENRES = new Set([18, 10749, 9648, 28, 10759]); // Drama, Romance, Mystery, Action, Action & Adventure
const KIDS_CORE_GENRE_NAME_RE = /\b(family|kids?|children|animation)\b/i;
const KIDS_MATURE_COMPANION_NAME_RE = /\b(drama|romance|mystery|action)\b/i;
const KIDS_FAMILY_NAME_RE = /\b(family|kids?|children)\b/i;

export const TMDB_GENRE_ID_TO_NAME: Record<number, string> = {
  16: 'Animation',
  10751: 'Family',
  10762: 'Kids',
  35: 'Comedy',
  12: 'Adventure',
  14: 'Fantasy',
  28: 'Action',
  878: 'Sci-Fi',
  18: 'Drama',
  27: 'Horror',
  53: 'Thriller',
  80: 'Crime',
  10749: 'Romance',
  9648: 'Mystery',
  10752: 'War',
  10768: 'War & Politics',
  99: 'Documentary',
  10402: 'Music',
  36: 'History',
  37: 'Western',
  10759: 'Action & Adventure',
  10765: 'Sci-Fi & Fantasy',
  10770: 'TV Movie',
};

function mapTmdbGenreIds(genreIds?: number[]): string[] | undefined {
  if (!Array.isArray(genreIds) || genreIds.length === 0) return undefined;
  const names = genreIds
    .map((id) => TMDB_GENRE_ID_TO_NAME[id])
    .filter((name): name is string => Boolean(name));
  return names.length > 0 ? [...new Set(names)] : undefined;
}

const MOVIE_TO_TV_GENRE: Record<number, number> = {
  28: 10759, // Action -> Action & Adventure
  12: 10759, // Adventure -> Action & Adventure
  878: 10765, // Sci-Fi -> Sci-Fi & Fantasy
  14: 10765, // Fantasy -> Sci-Fi & Fantasy
  10752: 10768, // War -> War & Politics
};

const TV_TO_MOVIE_GENRE: Record<number, number> = {
  10759: 28,
  10765: 878,
  10768: 10752,
};

interface TmdbCandidateRow {
  id: number;
  media_type?: 'movie' | 'tv' | 'person' | string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  vote_count?: number;
  popularity?: number;
  adult?: boolean;
  genre_ids?: number[];
}

interface TmdbEnrichedTitle {
  id: number;
  mediaType: 'movie' | 'tv';
  title: string;
  year?: string;
  genres: Array<{ id: number; name: string }>;
  keywords: string[];
  directors: Array<{ id: number; name: string }>;
  cast: Array<{ id: number; name: string }>;
  recommendations: TmdbCandidateRow[];
  similar: TmdbCandidateRow[];
}

export interface AiParsedPick {
  title: string;
  year?: number;
  type: 'movie' | 'series';
}

export interface AiParsedRail {
  title: string;
  subtitle?: string;
  picks: AiParsedPick[];
}

export interface AiParsedThemeResponse {
  tasteSummary?: string;
  rails: AiParsedRail[];
}

function tmdbImage(path?: string | null, size = 'w500'): string | undefined {
  if (!path) return undefined;
  return `${TMDB_IMG}/${size}${path}`;
}

export function normalizeMediaId(rawId: string): string {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('tmdb:')) {
    const core = trimmed.slice(5).split(':')[0]?.trim() || '';
    return core ? `tmdb:${core}` : '';
  }
  return trimmed.split(':')[0]?.trim() || trimmed;
}

function normalizeTitleText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/['’‘"`]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isKidsSafeTmdbCandidate(
  candidate: Pick<TmdbCandidateRow, 'adult' | 'genre_ids'>,
  kids: boolean,
): boolean {
  if (candidate.adult === true) return false;
  if (!kids) return true;
  const genreIds = Array.isArray(candidate.genre_ids) ? candidate.genre_ids : [];
  if (genreIds.some((g) => KIDS_BLOCKED_GENRES.has(g))) return false;
  if (genreIds.length > 0 && !genreIds.some((g) => KIDS_ALLOWED_GENRES.has(g))) return false;
  return true;
}

export function isKidsSafeSearchTmdbCandidate(
  candidate: Pick<TmdbCandidateRow, 'adult' | 'genre_ids' | 'title' | 'name'>,
  kids: boolean,
): boolean {
  if (candidate.adult === true) return false;
  if (!kids) return true;
  const title = String(candidate.title || candidate.name || '').trim();
  if (title && KIDS_BLOCKED_KEYWORDS_RE.test(title)) return false;
  const genreIds = Array.isArray(candidate.genre_ids) ? candidate.genre_ids : [];
  if (genreIds.some((g) => KIDS_BLOCKED_GENRES.has(g))) return false;
  if (!genreIds.some((g) => KIDS_CORE_GENRES.has(g))) return false;
  return true;
}

export function isKidsSafeVerifiedMetadata(meta: {
  title?: string;
  genres?: string[];
  certification?: string;
}): boolean {
  const title = (meta.title ?? '').trim();
  if (title && KIDS_BLOCKED_KEYWORDS_RE.test(title)) return false;
  const cert = (meta.certification ?? '').trim().toUpperCase();
  if (cert && !KIDS_ALLOWED_RATINGS.has(cert)) return false;
  const genres = (meta.genres ?? []).filter(Boolean);
  if (genres.some((g) => KIDS_BLOCKED_GENRES_RE.test(g))) return false;
  const hasAllowedCert = Boolean(cert && KIDS_ALLOWED_RATINGS.has(cert));
  const hasFamilyOrKids = genres.some((g) => KIDS_FAMILY_NAME_RE.test(g));
  const hasCoreKidsGenre = genres.some((g) => KIDS_CORE_GENRE_NAME_RE.test(g));
  const hasMatureCompanion = genres.some((g) => KIDS_MATURE_COMPANION_NAME_RE.test(g));
  if (hasAllowedCert) {
    return hasCoreKidsGenre || hasFamilyOrKids || genres.length === 0;
  }
  if (hasFamilyOrKids) return true;
  if (hasCoreKidsGenre && !hasMatureCompanion) return true;
  return false;
}

async function fetchTmdbUsCertification(
  env: WorkerEnv,
  kind: 'movie' | 'tv',
  tmdbId: number,
  overrideKey?: string,
): Promise<string | undefined> {
  if (!Number.isFinite(tmdbId) || tmdbId <= 0) return undefined;
  const cacheKey = `rec:cert:v1:${kind}:${tmdbId}`;
  const cached = await getCachedJson<{ cert?: string }>(env, cacheKey);
  if (cached && 'cert' in cached) return cached.cert || undefined;

  let cert = '';
  if (kind === 'movie') {
    const data = await tmdbFetch<{
      results?: Array<{
        iso_3166_1?: string;
        release_dates?: Array<{ certification?: string }>;
      }>;
    }>(env, `/movie/${tmdbId}/release_dates`, overrideKey, 3000);
    const us = (data?.results ?? []).find((r) => r.iso_3166_1 === 'US');
    cert =
      (us?.release_dates ?? [])
        .map((d) => (d.certification ?? '').trim().toUpperCase())
        .find((c) => c.length > 0) ?? '';
  } else {
    const data = await tmdbFetch<{
      results?: Array<{ iso_3166_1?: string; rating?: string }>;
    }>(env, `/tv/${tmdbId}/content_ratings`, overrideKey, 3000);
    const us = (data?.results ?? []).find((r) => r.iso_3166_1 === 'US');
    cert = (us?.rating ?? '').trim().toUpperCase();
  }

  await setCachedJson(env, cacheKey, { cert }, 7 * 86400);
  return cert || undefined;
}

async function fetchCinemetaMetaForKids(
  env: WorkerEnv,
  mediaType: 'movie' | 'series',
  imdbId: string,
): Promise<{ genres?: string[]; name?: string; certification?: string } | null> {
  if (!/^tt\d+$/i.test(imdbId)) return null;
  const cacheKey = `rec:cm-meta:v1:${mediaType}:${imdbId}`;
  const cached = await getCachedJson<{ genres?: string[]; name?: string; certification?: string }>(
    env,
    cacheKey,
  );
  if (cached) return cached;

  try {
    const res = await fetch(
      `https://v3-cinemeta.strem.io/meta/${mediaType}/${encodeURIComponent(imdbId)}.json`,
      { signal: AbortSignal.timeout(2200) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      meta?: {
        name?: string;
        genres?: string[];
        certification?: string;
      };
    };
    const genres = Array.isArray(data.meta?.genres)
      ? data.meta!.genres.filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
      : undefined;
    const payload = {
      name: data.meta?.name?.trim() || undefined,
      genres,
      certification: data.meta?.certification?.trim().toUpperCase() || undefined,
    };
    await setCachedJson(env, cacheKey, payload, 7 * 86400);
    return payload;
  } catch {
    return null;
  }
}

async function lookupTmdbIdByImdb(
  env: WorkerEnv,
  kind: 'movie' | 'tv',
  imdbId: string,
  overrideKey?: string,
): Promise<number> {
  if (!/^tt\d+$/i.test(imdbId)) return 0;
  const cacheKey = `rec:id-map:v1:${kind}:${imdbId}`;
  const cached = await getCachedJson<{ tmdbId: number }>(env, cacheKey);
  if (cached && Number.isFinite(cached.tmdbId)) return cached.tmdbId;
  const found = await tmdbFetch<{
    movie_results?: Array<{ id: number }>;
    tv_results?: Array<{ id: number }>;
  }>(env, `/find/${encodeURIComponent(imdbId)}?external_source=imdb_id`, overrideKey, 3000);
  const id =
    kind === 'tv'
      ? found?.tv_results?.[0]?.id ?? found?.movie_results?.[0]?.id ?? 0
      : found?.movie_results?.[0]?.id ?? found?.tv_results?.[0]?.id ?? 0;
  if (id > 0) {
    await setCachedJson(env, cacheKey, { tmdbId: id }, 86400);
  }
  return id;
}

function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function buildTasteFingerprint(params: {
  kids: boolean;
  seeds: RecommendationSeedInput[];
  excludeIds: string[];
  dislikedTitles: string[];
  includeAi: boolean;
  providerHint: string;
}): string {
  const topSeeds = [...params.seeds]
    .map((s) => ({
      id: normalizeMediaId(s.id),
      t: s.mediaType,
      w: Math.round((s.weight ?? 1) * 10) / 10,
    }))
    .filter((s) => s.id)
    .sort((a, b) => b.w - a.w || a.id.localeCompare(b.id))
    .slice(0, 10);

  const normalizedDisliked = params.dislikedTitles
    .map((t) => normalizeTitleText(t))
    .filter(Boolean)
    .sort()
    .slice(0, 15);

  const excludedSample = params.excludeIds
    .map((id) => normalizeMediaId(id))
    .filter(Boolean)
    .sort()
    .slice(0, 40);

  const raw = JSON.stringify({
    k: params.kids ? 1 : 0,
    s: topSeeds,
    d: normalizedDisliked,
    e: excludedSample.length,
    eh: hashString(excludedSample.join('|')),
    ai: params.includeAi ? 1 : 0,
    p: params.providerHint,
  });
  return hashString(raw);
}

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

export function parseAiThemeRailsJson(rawText: string): AiParsedThemeResponse | null {
  if (!rawText || typeof rawText !== 'string') return null;
  try {
    const jsonText = stripJsonFences(rawText);
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const rawRails = parsed.rails;
    if (!Array.isArray(rawRails)) return null;

    const rails: AiParsedRail[] = [];
    for (const r of rawRails) {
      if (!r || typeof r !== 'object') continue;
      const rec = r as Record<string, unknown>;
      const title = typeof rec.title === 'string' ? rec.title.trim() : '';
      if (!title) continue;
      const subtitle = typeof rec.subtitle === 'string' ? rec.subtitle.trim() : undefined;
      const rawPicks = Array.isArray(rec.picks) ? rec.picks : [];
      const picks: AiParsedPick[] = [];
      const seenPick = new Set<string>();
      for (const p of rawPicks) {
        if (!p || typeof p !== 'object') continue;
        const pRec = p as Record<string, unknown>;
        const pTitle = typeof pRec.title === 'string' ? pRec.title.trim() : '';
        if (!pTitle || pTitle.length < 2) continue;
        const rawType = String(pRec.type || 'movie').toLowerCase();
        const type: 'movie' | 'series' =
          rawType === 'series' || rawType === 'tv' || rawType === 'show' ? 'series' : 'movie';
        const yearNum = Number(pRec.year);
        const year = Number.isFinite(yearNum) && yearNum >= 1900 && yearNum <= 2100 ? Math.round(yearNum) : undefined;
        const key = `${type}:${normalizeTitleText(pTitle)}`;
        if (seenPick.has(key)) continue;
        seenPick.add(key);
        picks.push({ title: pTitle, year, type });
        if (picks.length >= 8) break;
      }
      if (picks.length >= 3) {
        rails.push({
          title: title.slice(0, 64),
          subtitle: subtitle ? subtitle.slice(0, 120) : undefined,
          picks,
        });
      }
      if (rails.length >= 2) break;
    }

    if (rails.length === 0) return null;
    const tasteSummary =
      typeof parsed.tasteSummary === 'string' && parsed.tasteSummary.trim()
        ? parsed.tasteSummary.trim().slice(0, 96)
        : undefined;
    return { tasteSummary, rails };
  } catch {
    return null;
  }
}

function candidateToPreview(
  row: TmdbCandidateRow,
  fallbackKind: 'movie' | 'tv',
): StremioMetaPreview {
  const kind: 'movie' | 'tv' =
    row.media_type === 'tv' || row.media_type === 'movie' ? row.media_type : fallbackKind;
  const dateStr = row.release_date || row.first_air_date || '';
  return {
    id: `tmdb:${row.id}`,
    tmdbId: row.id,
    type: kind === 'tv' ? 'series' : 'movie',
    name: row.title || row.name || row.original_title || row.original_name || 'Untitled',
    poster: tmdbImage(row.poster_path, 'w500'),
    background: tmdbImage(row.backdrop_path, 'w1280'),
    description: row.overview || undefined,
    releaseInfo: dateStr ? dateStr.slice(0, 4) : undefined,
    imdbRating:
      typeof row.vote_average === 'number' && row.vote_average > 0
        ? row.vote_average.toFixed(1)
        : undefined,
  };
}

function candidateKey(row: Pick<TmdbCandidateRow, 'id' | 'media_type'>, fallbackKind: 'movie' | 'tv'): string {
  const kind: 'movie' | 'tv' =
    row.media_type === 'tv' || row.media_type === 'movie' ? row.media_type : fallbackKind;
  return `${kind}:${row.id}`;
}

async function tmdbFetch<T>(
  env: WorkerEnv,
  path: string,
  overrideKey?: string,
  timeoutMs = 6000,
): Promise<T | null> {
  const apiKey = overrideKey?.trim() || env.TMDB_API_KEY;
  if (!apiKey) return null;
  const sep = path.includes('?') ? '&' : '?';
  try {
    const res = await fetch(`${TMDB_BASE}${path}${sep}api_key=${encodeURIComponent(apiKey)}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function resolveTmdbIdForRec(
  env: WorkerEnv,
  mediaType: 'movie' | 'tv',
  rawId: string,
  title: string | undefined,
  overrideKey?: string,
): Promise<number> {
  const norm = normalizeMediaId(rawId);
  if (norm.startsWith('tmdb:')) {
    const num = Number(norm.slice(5));
    return Number.isFinite(num) && num > 0 ? num : 0;
  }

  if (norm.startsWith('tt')) {
    const cacheKey = `rec:id-map:v1:${mediaType}:${norm}`;
    const cached = await getCachedJson<{ tmdbId: number }>(env, cacheKey);
    if (cached && Number.isFinite(cached.tmdbId)) return cached.tmdbId;

    const found = await tmdbFetch<{
      movie_results?: Array<{ id: number }>;
      tv_results?: Array<{ id: number }>;
    }>(env, `/find/${encodeURIComponent(norm)}?external_source=imdb_id`, overrideKey);
    const id =
      mediaType === 'tv'
        ? found?.tv_results?.[0]?.id ?? found?.movie_results?.[0]?.id ?? 0
        : found?.movie_results?.[0]?.id ?? found?.tv_results?.[0]?.id ?? 0;
    if (id > 0) {
      await setCachedJson(env, cacheKey, { tmdbId: id }, 86400);
      return id;
    }
  }

  if (title && title.trim().length >= 2) {
    const cacheKey = `rec:title-map:v1:${mediaType}:${normalizeTitleText(title)}`;
    const cached = await getCachedJson<{ tmdbId: number }>(env, cacheKey);
    if (cached && Number.isFinite(cached.tmdbId)) return cached.tmdbId;

    const found = await tmdbFetch<{ results?: TmdbCandidateRow[] }>(
      env,
      `/search/${mediaType}?query=${encodeURIComponent(title.trim())}&include_adult=false&language=en-US&page=1`,
      overrideKey,
    );
    const first = found?.results?.find((r) => r.id > 0);
    if (first) {
      await setCachedJson(env, cacheKey, { tmdbId: first.id }, 86400);
      return first.id;
    }
  }

  return 0;
}

async function fetchEnrichedSeed(
  env: WorkerEnv,
  seed: RecommendationSeedInput,
  overrideKey?: string,
): Promise<TmdbEnrichedTitle | null> {
  const mediaType: 'movie' | 'tv' = seed.mediaType === 'series' ? 'tv' : 'movie';
  const tmdbId = await resolveTmdbIdForRec(env, mediaType, seed.id, seed.title, overrideKey);
  if (!tmdbId) return null;

  const cacheKey = `rec:seed-meta:v1:${mediaType}:${tmdbId}`;
  const cached = await getCachedJson<TmdbEnrichedTitle>(env, cacheKey);
  if (cached) return cached;

  interface RawEnrichedPayload {
    id: number;
    title?: string;
    name?: string;
    release_date?: string;
    first_air_date?: string;
    genres?: Array<{ id: number; name: string }>;
    keywords?: {
      keywords?: Array<{ name: string }>;
      results?: Array<{ name: string }>;
    };
    credits?: {
      cast?: Array<{ id: number; name: string }>;
      crew?: Array<{ id: number; name: string; job?: string }>;
    };
    created_by?: Array<{ id: number; name: string }>;
    recommendations?: { results?: TmdbCandidateRow[] };
    similar?: { results?: TmdbCandidateRow[] };
  }

  const raw = await tmdbFetch<RawEnrichedPayload>(
    env,
    `/${mediaType}/${tmdbId}?append_to_response=recommendations,similar,credits,keywords`,
    overrideKey,
  );
  if (!raw) return null;

  const directors =
    mediaType === 'tv'
      ? (raw.created_by ?? []).slice(0, 3).map((c) => ({ id: c.id, name: c.name }))
      : (raw.credits?.crew ?? [])
          .filter((c) => c.job === 'Director')
          .slice(0, 3)
          .map((c) => ({ id: c.id, name: c.name }));

  const keywordList = [
    ...(raw.keywords?.keywords ?? []),
    ...(raw.keywords?.results ?? []),
  ]
    .map((k) => k.name)
    .filter(Boolean)
    .slice(0, 12);

  const dateStr = raw.release_date || raw.first_air_date || '';
  const enriched: TmdbEnrichedTitle = {
    id: raw.id,
    mediaType,
    title: raw.title || raw.name || seed.title,
    year: dateStr ? dateStr.slice(0, 4) : undefined,
    genres: (raw.genres ?? []).slice(0, 5),
    keywords: keywordList,
    directors,
    cast: (raw.credits?.cast ?? []).slice(0, 5).map((c) => ({ id: c.id, name: c.name })),
    recommendations: (raw.recommendations?.results ?? []).slice(0, 20),
    similar: (raw.similar?.results ?? []).slice(0, 16),
  };

  await setCachedJson(env, cacheKey, enriched, 43200);
  return enriched;
}

function buildAiPrompt(params: {
  enrichedSeeds: Array<{ seed: RecommendationSeedInput; meta: TmdbEnrichedTitle }>;
  dislikedTitles: string[];
  kids: boolean;
  profileName?: string;
}): string {
  const seedLines = params.enrichedSeeds.map(({ seed, meta }) => {
    const genreText = meta.genres.map((g) => g.name).slice(0, 3).join(', ');
    const originLabel = seed.origin === 'favorite' ? 'favorite' : seed.origin === 'liked' ? 'liked' : 'watched';
    return `- "${meta.title}"${meta.year ? ` (${meta.year})` : ''} [${meta.mediaType === 'tv' ? 'series' : 'movie'}, ${originLabel}${genreText ? `, ${genreText}` : ''}]`;
  });

  const avoidLines = params.dislikedTitles.slice(0, 15).map((t) => `"${t}"`).join(', ');

  return [
    `You are a Netflix-style movie and TV curator for Citadel TV${params.profileName ? ` (profile: ${params.profileName})` : ''}.`,
    `User taste profile based on their history and favorites:`,
    ...seedLines,
    avoidLines ? `Titles to AVOID (do not recommend or mimic closely): ${avoidLines}` : '',
    params.kids
      ? `STRICT KIDS MODE IS ON: Recommend ONLY family-friendly G/PG/TV-Y/TV-G/TV-PG movies and TV shows. NO horror, crime, thriller, war, intense violence, or mature content.`
      : `Match the user's tone, themes, pacing, and quality level without repeating the seed titles.`,
    ``,
    `Generate EXACTLY 2 distinct, catchy thematic micro-genre rails (like "Slow-Burn Sci-Fi Mysteries" or "Witty Ensemble Comedies" — NOT generic names like "Recommended" or "Popular").`,
    `Include 8 real, well-known, TMDB-listed picks per rail. Prefer a mix of acclaimed gems and satisfying crowd-pleasers.`,
    `Do NOT include any seed title above.`,
    `Return ONLY valid JSON with this exact shape:`,
    `{"tasteSummary":"Short 6-12 word vibe summary","rails":[{"title":"Catchy Rail Title","subtitle":"One short enticing line","picks":[{"title":"Exact Title","year":2019,"type":"movie"}]}]}`,
    `Use "type": "movie" or "series".`,
  ]
    .filter(Boolean)
    .join('\n');
}

function extractWorkersAiText(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  const rec = result as Record<string, unknown>;
  if (typeof rec.response === 'string') return rec.response;
  const choices = rec.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const content = (choices[0] as { message?: { content?: unknown } })?.message?.content;
    if (typeof content === 'string') return content;
  }
  return '';
}

async function callGeminiText(
  apiKey: string,
  prompt: string,
): Promise<{ parsed: AiParsedThemeResponse; model: string } | null> {
  const models = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-flash-latest'];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.7,
            maxOutputTokens: 1200,
          },
        }),
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      const parsed = parseAiThemeRailsJson(text);
      if (parsed) return { parsed, model };
    } catch {
      // Try next Gemini model
    }
  }
  return null;
}

async function callGroqText(
  apiKey: string,
  prompt: string,
): Promise<{ parsed: AiParsedThemeResponse; model: string } | null> {
  const models = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];
  for (const model of models) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'You output strictly valid JSON only.' },
            { role: 'user', content: prompt },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.7,
          max_tokens: 1200,
        }),
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content ?? '';
      const parsed = parseAiThemeRailsJson(text);
      if (parsed) return { parsed, model };
    } catch {
      // Try next Groq model
    }
  }
  return null;
}

async function callCustomOpenAiText(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string,
): Promise<{ parsed: AiParsedThemeResponse; model: string } | null> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const endpoint = cleanBase.endsWith('/chat/completions')
    ? cleanBase
    : `${cleanBase}/chat/completions`;
  if (!isSafeExternalUrl(endpoint)) return null;
  try {
    const { response: res } = await fetchSafeExternal(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: 'You output strictly valid JSON only.' },
          { role: 'user', content: prompt },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.7,
        max_tokens: 1200,
      }),
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content ?? '';
    const parsed = parseAiThemeRailsJson(text);
    if (parsed) return { parsed, model: model || 'gpt-4o-mini' };
  } catch {
    return null;
  }
  return null;
}

async function callWorkersAiText(
  env: WorkerEnv,
  prompt: string,
): Promise<{ parsed: AiParsedThemeResponse; model: string } | null> {
  if (!env.AI) return null;
  const models = [
    '@cf/meta/llama-3.1-8b-instruct',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  ];
  for (const model of models) {
    try {
      const result = await env.AI.run(model, {
        messages: [
          { role: 'system', content: 'Return strictly valid JSON only, with no markdown or prose.' },
          { role: 'user', content: prompt },
        ],
        max_tokens: 1200,
        temperature: 0.7,
      });
      const text = extractWorkersAiText(result);
      const parsed = parseAiThemeRailsJson(text);
      if (parsed) return { parsed, model };
    } catch {
      // Try next Workers AI model
    }
  }
  return null;
}

async function runAiCurator(params: {
  env: WorkerEnv;
  prompt: string;
  providerMode: string;
  geminiKey?: string;
  groqKey?: string;
  customUrl?: string;
  customKey?: string;
  customModel?: string;
}): Promise<{ parsed: AiParsedThemeResponse; provider: string; model: string } | null> {
  const mode = params.providerMode || 'auto';
  const attemptOrder: Array<'gemini' | 'groq' | 'openai_compat' | 'workers_ai'> =
    mode === 'gemini'
      ? ['gemini']
      : mode === 'groq'
        ? ['groq']
        : mode === 'openai_compat'
          ? ['openai_compat']
          : mode === 'workers_ai'
            ? ['workers_ai']
            : ['gemini', 'groq', 'openai_compat', 'workers_ai'];

  for (const provider of attemptOrder) {
    if (provider === 'gemini' && params.geminiKey) {
      const res = await callGeminiText(params.geminiKey, params.prompt);
      if (res) return { ...res, provider: 'gemini' };
    } else if (provider === 'groq' && params.groqKey) {
      const res = await callGroqText(params.groqKey, params.prompt);
      if (res) return { ...res, provider: 'groq' };
    } else if (provider === 'openai_compat' && params.customUrl && params.customKey) {
      const res = await callCustomOpenAiText(
        params.customUrl,
        params.customKey,
        params.customModel || 'gpt-4o-mini',
        params.prompt,
      );
      if (res) return { ...res, provider: 'openai_compat' };
    } else if (provider === 'workers_ai' && params.env.AI) {
      const res = await callWorkersAiText(params.env, params.prompt);
      if (res) return { ...res, provider: 'workers_ai' };
    }
  }
  return null;
}

async function verifyAiPickOnTmdb(
  env: WorkerEnv,
  pick: AiParsedPick,
  kids: boolean,
  overrideKey?: string,
): Promise<{ row: TmdbCandidateRow; kind: 'movie' | 'tv' } | null> {
  const kind: 'movie' | 'tv' = pick.type === 'series' ? 'tv' : 'movie';
  const yearParam = pick.year
    ? kind === 'movie'
      ? `&year=${pick.year}`
      : `&first_air_date_year=${pick.year}`
    : '';
  const data = await tmdbFetch<{ results?: TmdbCandidateRow[] }>(
    env,
    `/search/${kind}?query=${encodeURIComponent(pick.title)}&include_adult=false&language=en-US&page=1${yearParam}`,
    overrideKey,
    4500,
  );
  const candidates = data?.results ?? [];
  if (candidates.length === 0) return null;

  const targetNorm = normalizeTitleText(pick.title);
  const match = candidates.find((cand) => {
    if (!cand.poster_path || !cand.id) return false;
    if (!isKidsSafeTmdbCandidate(cand, kids)) return false;
    const candTitle = normalizeTitleText(cand.title || cand.name || cand.original_title || '');
    const titleOk =
      candTitle === targetNorm ||
      (targetNorm.length >= 4 && (candTitle.includes(targetNorm) || targetNorm.includes(candTitle)));
    if (!titleOk) return false;
    if (pick.year) {
      const candDate = cand.release_date || cand.first_air_date || '';
      const candYear = Number(candDate.slice(0, 4));
      if (Number.isFinite(candYear) && candYear > 0 && Math.abs(candYear - pick.year) > 1) {
        return false;
      }
    }
    return true;
  });

  if (!match) return null;
  return { row: match, kind };
}

recommendationsRoutes.get('/search-seeds', async (c) => {
  const q = (c.req.query('q') || '').trim();
  const kids = c.req.query('kids') === '1';
  if (q.length < 2) {
    return c.json({ items: [] as TasteSeedTitle[], configured: true });
  }

  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  const hasTmdb = Boolean(overrideKey || c.env.TMDB_API_KEY);
  const normQ = normalizeTitleText(q);

  const cacheKey = `rec:seed-search:v3:${kids ? 'kids' : 'std'}:${normQ}`;
  const cached = await getCachedJson<TasteSeedTitle[]>(c.env, cacheKey);
  if (cached && cached.length > 0) {
    return c.json({ items: cached, configured: true, source: 'kv-cache' });
  }

  interface ScoredCandidate {
    item: TasteSeedTitle;
    score: number;
    fromTmdb: boolean;
  }

  const scoreCandidate = (
    title: string,
    opts: { pop?: number; votes?: number; cinemetaRank?: number },
  ): number => {
    const nt = normalizeTitleText(title);
    let score = 0;
    if (nt === normQ) score += 1000;
    else if (nt.startsWith(normQ)) score += 600;
    else if (nt.split(' ').some((w) => w.startsWith(normQ))) score += 300;
    else if (nt.includes(normQ)) score += 100;

    const popBoost = Math.min(
      250,
      Math.log10((opts.pop ?? 0) + 1) * 70 + Math.log10((opts.votes ?? 0) + 1) * 40,
    );
    score += popBoost;
    if (opts.cinemetaRank !== undefined && opts.cinemetaRank < 5 && nt.startsWith(normQ)) {
      score += 140 - opts.cinemetaRank * 18;
    } else if (opts.cinemetaRank !== undefined && opts.cinemetaRank < 8) {
      score += Math.max(0, 60 - opts.cinemetaRank * 6);
    }
    return score;
  };

  interface CinemetaMeta {
    id?: string;
    name?: string;
    type?: string;
    poster?: string;
    releaseInfo?: string;
    year?: string | number;
    genres?: string[];
  }

  const fetchCinemeta = async (mediaKind: 'series' | 'movie'): Promise<CinemetaMeta[]> => {
    try {
      const url = `https://v3-cinemeta.strem.io/catalog/${mediaKind}/top/search=${encodeURIComponent(q)}.json`;
      const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
      if (!res.ok) return [];
      const data = (await res.json()) as { metas?: CinemetaMeta[] };
      return Array.isArray(data.metas) ? data.metas.slice(0, 15) : [];
    } catch {
      return [];
    }
  };

  const encQ = encodeURIComponent(q);
  const [tmdbMulti, tmdbTv, tmdbMovie, cmSeries, cmMovies] = await Promise.all([
    hasTmdb
      ? tmdbFetch<{ results?: TmdbCandidateRow[] }>(
          c.env,
          `/search/multi?query=${encQ}&include_adult=false&language=en-US&page=1`,
          overrideKey,
        )
      : Promise.resolve(null),
    hasTmdb
      ? tmdbFetch<{ results?: TmdbCandidateRow[] }>(
          c.env,
          `/search/tv?query=${encQ}&include_adult=false&language=en-US&page=1`,
          overrideKey,
        )
      : Promise.resolve(null),
    hasTmdb
      ? tmdbFetch<{ results?: TmdbCandidateRow[] }>(
          c.env,
          `/search/movie?query=${encQ}&include_adult=false&language=en-US&page=1`,
          overrideKey,
        )
      : Promise.resolve(null),
    fetchCinemeta('series'),
    fetchCinemeta('movie'),
  ]);

  const byKey = new Map<string, ScoredCandidate>();
  const register = (cand: ScoredCandidate) => {
    const k = `${cand.item.mediaType}:${normalizeTitleText(cand.item.title)}`;
    if (!k || k.endsWith(':')) return;
    const prev = byKey.get(k);
    if (!prev) {
      byKey.set(k, cand);
      return;
    }
    // Prefer TMDB entries when both exist, keeping the higher relevance score.
    if (cand.fromTmdb && !prev.fromTmdb) {
      byKey.set(k, { item: cand.item, score: Math.max(cand.score, prev.score), fromTmdb: true });
    } else if (cand.fromTmdb === prev.fromTmdb && cand.score > prev.score) {
      byKey.set(k, cand);
    } else if (prev.fromTmdb && !cand.fromTmdb && cand.score > prev.score) {
      byKey.set(k, { item: prev.item, score: cand.score, fromTmdb: true });
    }
  };

  const addTmdbRows = (
    rows: TmdbCandidateRow[] | undefined,
    forcedType?: 'movie' | 'tv',
  ) => {
    for (const r of rows ?? []) {
      const mType = forcedType ?? (r.media_type === 'tv' ? 'tv' : r.media_type === 'movie' ? 'movie' : null);
      if (!mType || !r.poster_path) continue;
      if (!isKidsSafeSearchTmdbCandidate(r, kids)) continue;
      const title = r.title || r.name || r.original_title || r.original_name || '';
      if (!title) continue;
      const dateStr = r.release_date || r.first_air_date || '';
      const mediaType: 'movie' | 'series' = mType === 'tv' ? 'series' : 'movie';
      register({
        item: {
          id: `tmdb:${r.id}`,
          mediaType,
          title,
          poster: tmdbImage(r.poster_path, 'w342'),
          releaseInfo: dateStr ? dateStr.slice(0, 4) : undefined,
          genres: mapTmdbGenreIds(r.genre_ids),
        },
        score: scoreCandidate(title, {
          pop: (r as { popularity?: number }).popularity ?? 0,
          votes: (r as { vote_count?: number }).vote_count ?? 0,
        }),
        fromTmdb: true,
      });
    }
  };

  addTmdbRows(tmdbMulti?.results);
  addTmdbRows(tmdbTv?.results, 'tv');
  addTmdbRows(tmdbMovie?.results, 'movie');

  const addCinemetaRows = (metas: CinemetaMeta[], mediaType: 'series' | 'movie') => {
    metas.forEach((m, idx) => {
      if (!m.id || !m.name || !m.poster) return;
      if (kids) {
        if (
          m.genres?.some((g) => KIDS_BLOCKED_GENRES_RE.test(g)) ||
          KIDS_BLOCKED_KEYWORDS_RE.test(m.name)
        ) {
          return;
        }
      }
      const rel = m.releaseInfo ? String(m.releaseInfo).slice(0, 4) : m.year ? String(m.year).slice(0, 4) : undefined;
      register({
        item: {
          id: m.id,
          mediaType,
          title: m.name,
          poster: m.poster,
          releaseInfo: rel,
          genres: m.genres,
        },
        score: scoreCandidate(m.name, { cinemetaRank: idx }),
        fromTmdb: false,
      });
    });
  };

  addCinemetaRows(cmSeries, 'series');
  addCinemetaRows(cmMovies, 'movie');

  const ranked = [...byKey.values()].sort((a, b) => b.score - a.score);
  let items: TasteSeedTitle[];

  if (kids) {
    const pool = ranked.slice(0, 24);
    const verified = await Promise.all(
      pool.map(async (entry): Promise<TasteSeedTitle | null> => {
        const item = { ...entry.item };
        const kind: 'movie' | 'tv' = item.mediaType === 'series' ? 'tv' : 'movie';

        if (item.id.startsWith('tmdb:')) {
          const tmdbId = Number(item.id.slice(5));
          const cert = hasTmdb
            ? await fetchTmdbUsCertification(c.env, kind, tmdbId, overrideKey)
            : undefined;
          if (cert) item.certification = cert;
          if (!isKidsSafeVerifiedMetadata({ title: item.title, genres: item.genres, certification: cert })) {
            return null;
          }
          return item;
        }

        if (/^tt\d+$/i.test(item.id)) {
          const cmMeta = await fetchCinemetaMetaForKids(c.env, item.mediaType, item.id);
          const genres = cmMeta?.genres?.length ? cmMeta.genres : item.genres;
          let cert = cmMeta?.certification;
          if (genres?.length) item.genres = genres;

          const hasFamilyOrKids = Boolean(genres?.some((g) => KIDS_FAMILY_NAME_RE.test(g)));
          const hasAnimationOnly =
            Boolean(genres?.some((g) => /\banimation\b/i.test(g))) && !hasFamilyOrKids;

          if (hasTmdb && !cert && (hasAnimationOnly || !genres?.length)) {
            const tmdbId = await lookupTmdbIdByImdb(c.env, kind, item.id, overrideKey);
            if (tmdbId > 0) {
              cert = await fetchTmdbUsCertification(c.env, kind, tmdbId, overrideKey);
            }
          }
          if (cert) item.certification = cert;
          if (!isKidsSafeVerifiedMetadata({ title: item.title, genres, certification: cert })) {
            return null;
          }
          return item;
        }

        return isKidsSafeVerifiedMetadata({
          title: item.title,
          genres: item.genres,
          certification: item.certification,
        })
          ? item
          : null;
      }),
    );
    items = verified.filter((x): x is TasteSeedTitle => Boolean(x)).slice(0, 24);
  } else {
    items = ranked.slice(0, 24).map((entry) => entry.item);
  }

  if (items.length > 0) {
    await setCachedJson(c.env, cacheKey, items, 1800);
  }
  return c.json({
    items,
    configured: hasTmdb || items.length > 0,
    source: hasTmdb ? 'tmdb+cinemeta' : 'cinemeta',
  });
});

recommendationsRoutes.post('/for-you', async (c) => {
  const nowIso = new Date().toISOString();
  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    const empty: RecommendationsResponse = {
      shelves: [],
      configured: false,
      usedAi: false,
      generatedAt: nowIso,
      source: 'live',
    };
    return c.json(empty);
  }

  let body: Partial<RecommendationsRequest> = {};
  try {
    body = (await c.req.json()) as Partial<RecommendationsRequest>;
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const kids = Boolean(body.kids);
  const includeAi = body.includeAi !== false;
  const forceRefresh = Boolean(body.forceRefresh);
  const profileName = typeof body.profileName === 'string' ? body.profileName.trim().slice(0, 40) : '';

  const rawSeeds = Array.isArray(body.seeds) ? body.seeds : [];
  const seedMap = new Map<string, RecommendationSeedInput>();
  for (const s of rawSeeds) {
    if (!s || typeof s.id !== 'string' || typeof s.title !== 'string') continue;
    const normId = normalizeMediaId(s.id);
    if (!normId) continue;
    const mediaType: 'movie' | 'series' = s.mediaType === 'series' ? 'series' : 'movie';
    const key = `${mediaType}:${normId}`;
    const weight = Number.isFinite(Number(s.weight)) ? Math.max(0.5, Math.min(5, Number(s.weight))) : 1;
    const existing = seedMap.get(key);
    if (!existing || weight > (existing.weight ?? 1)) {
      seedMap.set(key, {
        id: normId,
        mediaType,
        title: s.title.trim().slice(0, 100),
        weight,
        origin: s.origin,
      });
    }
  }
  const seeds = [...seedMap.values()]
    .sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1))
    .slice(0, 24);

  if (seeds.length === 0) {
    const empty: RecommendationsResponse = {
      shelves: [],
      configured: true,
      usedAi: false,
      generatedAt: nowIso,
      source: 'live',
    };
    return c.json(empty);
  }

  const excludeIds = (Array.isArray(body.excludeIds) ? body.excludeIds : [])
    .map((id) => normalizeMediaId(String(id)))
    .filter(Boolean)
    .slice(0, 250);
  const dislikedTitles = (Array.isArray(body.dislikedTitles) ? body.dislikedTitles : [])
    .map((t) => String(t).trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 20);

  const geminiKey = c.req.header('X-Gemini-Key')?.trim() || c.env.GEMINI_API_KEY?.trim() || undefined;
  const groqKey = c.req.header('X-Groq-Key')?.trim() || c.env.GROQ_API_KEY?.trim() || undefined;
  const customUrl = c.req.header('X-Custom-AI-Url')?.trim() || undefined;
  const customKey = c.req.header('X-Custom-AI-Key')?.trim() || undefined;
  const customModel = c.req.header('X-Custom-AI-Model')?.trim() || 'gpt-4o-mini';
  const providerMode = (c.req.header('X-Vision-Provider')?.trim().toLowerCase()) || 'auto';
  const providerHint = `${providerMode}:${geminiKey ? 'g' : ''}${groqKey ? 'q' : ''}${customUrl && customKey ? 'c' : ''}${c.env.AI ? 'w' : ''}`;

  const fingerprint = buildTasteFingerprint({
    kids,
    seeds,
    excludeIds,
    dislikedTitles,
    includeAi,
    providerHint,
  });
  const cacheKey = `rec:for-you:v1:${fingerprint}`;
  if (!forceRefresh) {
    const cached = await getCachedJson<RecommendationsResponse>(c.env, cacheKey);
    if (cached && Array.isArray(cached.shelves) && cached.shelves.length > 0) {
      return c.json({ ...cached, source: 'kv-cache' });
    }
  }

  // Track excluded IDs & normalized titles so watched/disliked/seed titles never reappear
  const excludedTmdbKeys = new Set<string>();
  const excludedRawIds = new Set<string>();
  const excludedTitleSet = new Set<string>(dislikedTitles.map((t) => normalizeTitleText(t)));

  for (const id of excludeIds) {
    excludedRawIds.add(id.toLowerCase());
    if (id.startsWith('tmdb:')) {
      const num = id.slice(5);
      excludedTmdbKeys.add(`movie:${num}`);
      excludedTmdbKeys.add(`tv:${num}`);
    }
  }
  for (const s of seeds) {
    excludedRawIds.add(s.id.toLowerCase());
    excludedTitleSet.add(normalizeTitleText(s.title));
  }

  // Enrich top 5 weighted seeds in parallel (keeps Worker subrequest budget well under 50)
  const topSeedsToEnrich = seeds.slice(0, 5);
  const enrichedResults = await Promise.all(
    topSeedsToEnrich.map(async (seed) => {
      const meta = await fetchEnrichedSeed(c.env, seed, overrideKey);
      return meta ? { seed, meta } : null;
    }),
  );
  const enrichedSeeds = enrichedResults.filter(
    (x): x is { seed: RecommendationSeedInput; meta: TmdbEnrichedTitle } => Boolean(x),
  );

  for (const { meta } of enrichedSeeds) {
    excludedTmdbKeys.add(`${meta.mediaType}:${meta.id}`);
    excludedTitleSet.add(normalizeTitleText(meta.title));
  }

  const genreWeights = new Map<number, number>();
  const peopleMap = new Map<
    number,
    { id: number; name: string; score: number; seedIds: Set<number>; role: 'director' | 'cast' }
  >();

  interface ScoredCandidate {
    row: TmdbCandidateRow;
    kind: 'movie' | 'tv';
    matchCount: number;
    score: number;
  }
  const pooledCandidates = new Map<string, ScoredCandidate>();

  for (const { seed, meta } of enrichedSeeds) {
    const w = seed.weight ?? 1;
    for (const g of meta.genres) {
      if (kids && KIDS_BLOCKED_GENRES.has(g.id)) continue;
      genreWeights.set(g.id, (genreWeights.get(g.id) ?? 0) + w);
    }

    for (const d of meta.directors) {
      if (!d.id || !d.name) continue;
      const existing = peopleMap.get(d.id) ?? {
        id: d.id,
        name: d.name,
        score: 0,
        seedIds: new Set<number>(),
        role: 'director' as const,
      };
      existing.score += w * 1.4;
      existing.seedIds.add(meta.id);
      peopleMap.set(d.id, existing);
    }
    for (const actor of meta.cast) {
      if (!actor.id || !actor.name) continue;
      const existing = peopleMap.get(actor.id) ?? {
        id: actor.id,
        name: actor.name,
        score: 0,
        seedIds: new Set<number>(),
        role: 'cast' as const,
      };
      existing.score += w;
      existing.seedIds.add(meta.id);
      peopleMap.set(actor.id, existing);
    }

    const combined = [...meta.recommendations, ...meta.similar];
    const seenForSeed = new Set<string>();
    for (const row of combined) {
      if (!row?.id || !row.poster_path) continue;
      if (!isKidsSafeTmdbCandidate(row, kids)) continue;
      const key = candidateKey(row, meta.mediaType);
      if (seenForSeed.has(key) || excludedTmdbKeys.has(key)) continue;
      const titleNorm = normalizeTitleText(row.title || row.name || '');
      if (titleNorm && excludedTitleSet.has(titleNorm)) continue;
      seenForSeed.add(key);

      const kind: 'movie' | 'tv' =
        row.media_type === 'tv' || row.media_type === 'movie' ? row.media_type : meta.mediaType;
      const existing = pooledCandidates.get(key);
      if (existing) {
        existing.matchCount += 1;
      } else {
        pooledCandidates.set(key, { row, kind, matchCount: 1, score: 0 });
      }
    }
  }

  // Enrich diversity with up to 2 TMDB /discover queries using the profile's top genres
  const topGenreIds = [...genreWeights.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id)
    .slice(0, 2);

  if (topGenreIds.length > 0) {
    const movieGenres = topGenreIds
      .map((id) => TV_TO_MOVIE_GENRE[id] ?? id)
      .filter((id, idx, arr) => (!kids || !KIDS_BLOCKED_GENRES.has(id)) && arr.indexOf(id) === idx);
    const tvGenres = topGenreIds
      .map((id) => MOVIE_TO_TV_GENRE[id] ?? id)
      .filter((id, idx, arr) => (!kids || !KIDS_BLOCKED_GENRES.has(id)) && arr.indexOf(id) === idx);

    const discoverPromises: Array<Promise<{ kind: 'movie' | 'tv'; rows: TmdbCandidateRow[] }>> = [];
    if (movieGenres.length > 0) {
      const p = new URLSearchParams({
        sort_by: 'vote_average.desc',
        'vote_count.gte': '150',
        include_adult: 'false',
        with_genres: movieGenres.join('|'),
        page: '1',
      });
      if (kids) {
        p.set('certification_country', 'US');
        p.set('certification.lte', 'PG');
        p.set('without_genres', '27,53,80,10752');
      }
      discoverPromises.push(
        tmdbFetch<{ results?: TmdbCandidateRow[] }>(c.env, `/discover/movie?${p.toString()}`, overrideKey).then(
          (r) => ({ kind: 'movie', rows: r?.results ?? [] }),
        ),
      );
    }
    if (tvGenres.length > 0) {
      const p = new URLSearchParams({
        sort_by: 'vote_average.desc',
        'vote_count.gte': '100',
        include_adult: 'false',
        with_genres: tvGenres.join('|'),
        page: '1',
      });
      if (kids) {
        p.set('without_genres', '27,53,80,10752,10768');
      }
      discoverPromises.push(
        tmdbFetch<{ results?: TmdbCandidateRow[] }>(c.env, `/discover/tv?${p.toString()}`, overrideKey).then(
          (r) => ({ kind: 'tv', rows: r?.results ?? [] }),
        ),
      );
    }
    const discoverResults = await Promise.all(discoverPromises);
    for (const { kind, rows } of discoverResults) {
      for (const row of rows) {
        if (!row?.id || !row.poster_path) continue;
        if (!isKidsSafeTmdbCandidate(row, kids)) continue;
        const key = `${kind}:${row.id}`;
        if (excludedTmdbKeys.has(key) || pooledCandidates.has(key)) continue;
        const titleNorm = normalizeTitleText(row.title || row.name || '');
        if (titleNorm && excludedTitleSet.has(titleNorm)) continue;
        pooledCandidates.set(key, { row, kind, matchCount: 0, score: 0 });
      }
    }
  }

  // Score pooled candidates
  const maxGenreWeight = Math.max(1, ...genreWeights.values());
  for (const cand of pooledCandidates.values()) {
    const gIds = Array.isArray(cand.row.genre_ids) ? cand.row.genre_ids : [];
    let affinity = 0;
    for (const g of gIds) {
      const mapped = genreWeights.get(g) ?? 0;
      if (mapped > 0) affinity += mapped / maxGenreWeight;
    }
    const ratingBoost = (typeof cand.row.vote_average === 'number' ? cand.row.vote_average : 0) * 0.6;
    const popBoost = Math.min(2.0, Math.log10((cand.row.popularity || 1) + 1));
    cand.score = cand.matchCount * 3.5 + Math.min(3.5, affinity * 2) + ratingBoost + popBoost;
  }

  const usedKeys = new Set<string>();
  const claimItems = (
    entries: Array<{ row: TmdbCandidateRow; kind: 'movie' | 'tv' }>,
    limit: number,
  ): StremioMetaPreview[] => {
    const out: StremioMetaPreview[] = [];
    for (const entry of entries) {
      const key = `${entry.kind}:${entry.row.id}`;
      if (usedKeys.has(key) || excludedTmdbKeys.has(key)) continue;
      const titleNorm = normalizeTitleText(entry.row.title || entry.row.name || '');
      if (titleNorm && excludedTitleSet.has(titleNorm)) continue;
      usedKeys.add(key);
      out.push(candidateToPreview(entry.row, entry.kind));
      if (out.length >= limit) break;
    }
    return out;
  };

  // 1. Top Picks shelf
  let topPicksShelf: PersonalizedShelf | null = null;
  const sortedPool = [...pooledCandidates.values()].sort((a, b) => b.score - a.score);
  const topPickItems = claimItems(sortedPool, 18);
  if (topPickItems.length >= 4) {
    topPicksShelf = {
      id: 'top-picks',
      kind: 'top_picks',
      title: profileName ? `Top Picks for ${profileName}` : 'Top Picks for You',
      subtitle: kids ? 'Family-safe recommendations tuned to this profile' : 'Blended from your history, likes & favorites',
      source: 'tmdb',
      items: topPickItems,
    };
  }

  // 2. "Because you watched / liked <Title>" (up to 2 shelves, preferring mixed movie+series)
  const becauseShelves: PersonalizedShelf[] = [];
  const chosenBecauseSeeds: Array<{ seed: RecommendationSeedInput; meta: TmdbEnrichedTitle }> = [];
  const firstMovie = enrichedSeeds.find((x) => x.meta.mediaType === 'movie');
  const firstSeries = enrichedSeeds.find((x) => x.meta.mediaType === 'tv');
  if (firstMovie) chosenBecauseSeeds.push(firstMovie);
  if (firstSeries) chosenBecauseSeeds.push(firstSeries);
  for (const cand of enrichedSeeds) {
    if (chosenBecauseSeeds.length >= 2) break;
    if (!chosenBecauseSeeds.some((x) => x.meta.id === cand.meta.id && x.meta.mediaType === cand.meta.mediaType)) {
      chosenBecauseSeeds.push(cand);
    }
  }

  for (const { seed, meta } of chosenBecauseSeeds) {
    const rawList = [...meta.recommendations, ...meta.similar]
      .filter((r) => Boolean(r?.id && r.poster_path && isKidsSafeTmdbCandidate(r, kids)))
      .map((row) => ({
        row,
        kind: (row.media_type === 'tv' || row.media_type === 'movie'
          ? row.media_type
          : meta.mediaType) as 'movie' | 'tv',
      }));
    const uniqueForSeed = rawList.filter(
      (item, idx, arr) => arr.findIndex((o) => o.kind === item.kind && o.row.id === item.row.id) === idx,
    );
    const items = claimItems(uniqueForSeed, 16);
    if (items.length >= 4) {
      const verb = seed.origin === 'liked' || seed.origin === 'favorite' ? 'liked' : 'watched';
      becauseShelves.push({
        id: `because-${meta.mediaType}-${meta.id}`,
        kind: 'because_watched',
        title: `Because you ${verb} ${meta.title}`,
        subtitle: meta.genres.slice(0, 2).map((g) => g.name).join(' · ') || undefined,
        reason: meta.title,
        source: 'tmdb',
        items,
      });
    }
  }

  // 3. Creator Spotlight (recurring actor/director)
  let creatorShelf: PersonalizedShelf | null = null;
  const recurringPeople = [...peopleMap.values()]
    .filter((p) => p.seedIds.size >= 2)
    .sort((a, b) => b.seedIds.size - a.seedIds.size || b.score - a.score);
  const spotlightPerson =
    recurringPeople[0] ??
    (enrichedSeeds.length >= 2
      ? [...peopleMap.values()].sort((a, b) => b.score - a.score)[0]
      : undefined);

  if (spotlightPerson) {
    const personCacheKey = `rec:person-credits:v1:${spotlightPerson.id}`;
    let creditsRows = await getCachedJson<Array<TmdbCandidateRow & { job?: string }>>(
      c.env,
      personCacheKey,
    );
    if (!creditsRows) {
      const creditsData = await tmdbFetch<{
        cast?: TmdbCandidateRow[];
        crew?: Array<TmdbCandidateRow & { job?: string }>;
      }>(c.env, `/person/${spotlightPerson.id}/combined_credits`, overrideKey);
      const rawCast = creditsData?.cast ?? [];
      const rawCrew = (creditsData?.crew ?? []).filter(
        (cr) => cr.job === 'Director' || cr.job === 'Creator',
      );
      creditsRows = spotlightPerson.role === 'director' ? [...rawCrew, ...rawCast] : [...rawCast, ...rawCrew];
      await setCachedJson(c.env, personCacheKey, creditsRows.slice(0, 60), 86400);
    }

    const validCredits = (creditsRows ?? [])
      .filter(
        (r) =>
          (r.media_type === 'movie' || r.media_type === 'tv') &&
          Boolean(r.poster_path) &&
          (r.vote_count ?? 0) >= 25 &&
          isKidsSafeTmdbCandidate(r, kids),
      )
      .sort((a, b) => {
        const sa = (b.vote_average ?? 0) * 0.5 + Math.log10((b.popularity ?? 1) + 1) * 2;
        const sb = (a.vote_average ?? 0) * 0.5 + Math.log10((a.popularity ?? 1) + 1) * 2;
        return sa - sb;
      })
      .map((row) => ({
        row,
        kind: (row.media_type === 'tv' ? 'tv' : 'movie') as 'movie' | 'tv',
      }));

    const dedupCredits = validCredits.filter(
      (item, idx, arr) => arr.findIndex((o) => o.kind === item.kind && o.row.id === item.row.id) === idx,
    );
    const spotlightItems = claimItems(dedupCredits, 14);
    if (spotlightItems.length >= 4) {
      creatorShelf = {
        id: `creator-${spotlightPerson.id}`,
        kind: 'creator_spotlight',
        title:
          spotlightPerson.role === 'director'
            ? `More from ${spotlightPerson.name}`
            : `More with ${spotlightPerson.name}`,
        subtitle:
          spotlightPerson.seedIds.size >= 2
            ? `Appears across ${spotlightPerson.seedIds.size} of your favorites`
            : `Because you enjoyed ${enrichedSeeds[0]?.meta.title ?? 'their work'}`,
        source: 'tmdb',
        items: spotlightItems,
      };
    }
  }

  // 4. Optional AI Curator Layer (thematic micro-genre rails, TMDB-verified to prevent hallucinations)
  const aiShelves: PersonalizedShelf[] = [];
  let usedAi = false;
  let aiProvider: string | undefined;
  let aiModel: string | undefined;
  let tasteSummary: string | undefined;

  if (includeAi && enrichedSeeds.length > 0) {
    const prompt = buildAiPrompt({
      enrichedSeeds,
      dislikedTitles,
      kids,
      profileName,
    });
    const aiResult = await runAiCurator({
      env: c.env,
      prompt,
      providerMode,
      geminiKey,
      groqKey,
      customUrl,
      customKey,
      customModel,
    });

    if (aiResult) {
      tasteSummary = aiResult.parsed.tasteSummary;
      const verifiedRails = await Promise.all(
        aiResult.parsed.rails.map(async (rail, idx) => {
          const verified = await Promise.all(
            rail.picks.map((pick) => verifyAiPickOnTmdb(c.env, pick, kids, overrideKey)),
          );
          const validEntries = verified.filter(
            (v): v is { row: TmdbCandidateRow; kind: 'movie' | 'tv' } => Boolean(v),
          );
          return { rail, idx, validEntries };
        }),
      );

      for (const { rail, idx, validEntries } of verifiedRails) {
        const items = claimItems(validEntries, 14);
        if (items.length >= 4) {
          aiShelves.push({
            id: `ai-rail-${idx}-${hashString(rail.title)}`,
            kind: 'ai_theme',
            title: rail.title,
            subtitle: rail.subtitle,
            source: 'ai',
            items,
          });
        }
      }

      if (aiShelves.length > 0) {
        usedAi = true;
        aiProvider = aiResult.provider;
        aiModel = aiResult.model;
      }
    }
  }

  const orderedShelves: PersonalizedShelf[] = [];
  if (topPicksShelf) orderedShelves.push(topPicksShelf);
  if (aiShelves[0]) orderedShelves.push(aiShelves[0]);
  if (becauseShelves[0]) orderedShelves.push(becauseShelves[0]);
  if (aiShelves[1]) orderedShelves.push(aiShelves[1]);
  if (becauseShelves[1]) orderedShelves.push(becauseShelves[1]);
  if (creatorShelf) orderedShelves.push(creatorShelf);

  const responsePayload: RecommendationsResponse = {
    shelves: orderedShelves,
    configured: true,
    usedAi,
    aiProvider,
    aiModel,
    tasteSummary,
    generatedAt: nowIso,
    source: 'live',
  };

  if (orderedShelves.length > 0) {
    await setCachedJson(c.env, cacheKey, responsePayload, 21600);
  }

  return c.json(responsePayload);
});
