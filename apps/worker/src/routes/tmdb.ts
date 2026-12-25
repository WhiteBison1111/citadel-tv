import { Hono } from 'hono';
import {
  KIDS_SHELF_DEFS,
  STREAMING_SERVICE_CATALOGS,
  STUDIO_CATALOGS,
  getGenreCategoryById,
  type ActorCredit,
  type ActorProfile,
  type AwardItem,
  type CastMember,
  type KidsCatalogShelf,
  type PopularityPoint,
  type SharedTitle,
  type StreamingServiceCatalog,
  type StreamingServiceShelf,
  type StudioCatalog,
  type StudioCatalogShelf,
  type StremioMetaPreview,
  type TmdbCollectionInfo,
  type TmdbEpisodeInfo,
  type TmdbSeasonDetails,
  type TmdbSeasonSummary,
  type TmdbTitleDetails,
  type WorkedWithCoStar,
} from '@normandy/shared';
import { getCachedJson, setCachedJson, type WorkerEnv } from '../env.js';

export const tmdbRoutes = new Hono<{ Bindings: WorkerEnv }>();

const TMDB_BASE = 'https://api.themoviedb.org/3';

export interface WikiRelatedRef {
  title: string;
  mediaHint?: 'movie' | 'tv';
}

const WIKI_SKIP_TARGET_RE =
  /\((?:franchise|universe|comic(?: book|s)?|novel(?: series)?|book(?: series)?|video game|disambiguation|character|media franchise|podcast|radio series|soundtrack)\)|^list of\b|^category:|^template:|^file:|^wikipedia:/i;

function stripWikiDisambiguation(rawTitle: string): string {
  return rawTitle
    .replace(/\s*\((?:\d{4}\s+)?(?:[a-z]+\s+)?(?:tv series|television series|miniseries|animated series|web series|film|movie|serial)\)\s*$/i, '')
    .trim();
}

export function extractRelatedTitlesFromWikitext(wikitext: string): WikiRelatedRef[] {
  if (!wikitext) return [];
  const fieldMatch = wikitext.match(
    /^\s*\|\s*(?:related|spin-?offs?)\s*=\s*([\s\S]*?)(?=^\s*\|\s*[a-zA-Z0-9_ -]+\s*=|\r?\n\}\}\s*(?:\r?\n|$))/im,
  );
  const out: WikiRelatedRef[] = [];
  const seen = new Set<string>();
  const pushLink = (rawTargetRaw: string, rawDisplayRaw: string) => {
    const rawTarget = rawTargetRaw.trim();
    const rawDisplay = rawDisplayRaw.replace(/''+/g, '').trim();
    if (!rawTarget || WIKI_SKIP_TARGET_RE.test(rawTarget)) return;
    if (rawDisplay && /\b(franchise|universe|list of|novel|comic)\b/i.test(rawDisplay)) return;

    let mediaHint: 'movie' | 'tv' | undefined;
    if (/\((?:\d{4}\s+)?(?:[a-z]+\s+)?(?:tv series|television series|miniseries|animated series|web series)\)/i.test(rawTarget)) {
      mediaHint = 'tv';
    } else if (/\((?:\d{4}\s+)?(?:film|movie)\)/i.test(rawTarget)) {
      mediaHint = 'movie';
    }

    const cleanTitle = stripWikiDisambiguation(rawDisplay || rawTarget).replace(/''+/g, '').trim();
    if (!cleanTitle || cleanTitle.length < 2) return;
    const key = cleanTitle.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ title: cleanTitle, mediaHint });
  };

  if (fieldMatch) {
    const rawBlock = fieldMatch[1];
    for (const m of rawBlock.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g)) {
      pushLink(m[1] ?? '', m[2] ?? '');
      if (out.length >= 12) break;
    }
  }

  // Also scan lead-section prose for explicit spin-off / prequel / sequel sentences when infobox omits `| related =`.
  if (out.length < 12) {
    const proseRegex =
      /(?:spin-?off|prequel|sequel)\s+(?:series|show|film|movie)?[^.\n]{0,60}\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/gi;
    for (const m of wikitext.matchAll(proseRegex)) {
      pushLink(m[1] ?? '', m[2] ?? '');
      if (out.length >= 12) break;
    }
  }

  return out;
}
const TMDB_IMG = 'https://image.tmdb.org/t/p';

function tmdbImage(path?: string | null, size = 'w500'): string | undefined {
  if (!path) return undefined;
  return `${TMDB_IMG}/${size}${path}`;
}

/** Round-robin movies/series so a catalog row isn't dominated by one media type. */
function interleaveByRank(...lists: StremioMetaPreview[][]): StremioMetaPreview[] {
  const out: StremioMetaPreview[] = [];
  const maxLen = Math.max(...lists.map((l) => l.length), 0);
  for (let i = 0; i < maxLen; i++) {
    for (const list of lists) {
      if (i < list.length) out.push(list[i]);
    }
  }
  return out;
}

async function fetchDiscoverCatalogPage(
  env: WorkerEnv,
  kind: 'movie' | 'tv',
  baseParams: Record<string, string>,
  mediaType: 'movie' | 'series',
  overrideKey?: string,
): Promise<{ items: StremioMetaPreview[]; hasMore: boolean }> {
  const params = new URLSearchParams(baseParams);
  const res = await tmdbFetch<{
    results?: TmdbDiscoverRow[];
    page?: number;
    total_pages?: number;
  }>(env, `/discover/${kind}?${params.toString()}`, overrideKey);
  const pageNo = res?.page ?? Number(params.get('page') || 1);
  const hasMore = Boolean(res && pageNo < (res.total_pages ?? pageNo));
  const items = (res?.results ?? [])
    .filter((r) => r.poster_path)
    .map((r): StremioMetaPreview => {
      const dateStr = r.release_date || r.first_air_date || '';
      return {
        id: `tmdb:${r.id}`,
        tmdbId: r.id,
        type: mediaType,
        name: r.title || r.name || 'Untitled',
        poster: tmdbImage(r.poster_path, 'w500'),
        background: tmdbImage(r.backdrop_path, 'w1280'),
        description: r.overview || undefined,
        releaseInfo: dateStr ? dateStr.slice(0, 4) : undefined,
        imdbRating: r.vote_average ? r.vote_average.toFixed(1) : undefined,
      };
    });
  return { items, hasMore };
}

function calculateAge(birthday?: string | null): number | undefined {
  if (!birthday) return undefined;
  const dob = new Date(birthday);
  if (Number.isNaN(dob.getTime())) return undefined;
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) {
    age--;
  }
  return age;
}

function buildPopularitySeries(basePopularity: number): PopularityPoint[] {
  const points: PopularityPoint[] = [];
  const base = Math.max(12, Math.min(100, Math.round(basePopularity)));
  const now = Date.now();
  for (let i = 44; i >= 0; i--) {
    const d = new Date(now - i * 2 * 86400_000);
    const wave = Math.sin(i * 0.45) * 14 + Math.cos(i * 0.9) * 8;
    const spike = i === 38 ? 24 : i === 5 ? 18 : 0;
    const val = Math.max(8, Math.round(base + wave + spike));
    points.push({
      date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      value: val,
    });
  }
  return points;
}

async function tmdbFetch<T>(env: WorkerEnv, path: string, overrideKey?: string): Promise<T | null> {
  const apiKey = overrideKey?.trim() || env.TMDB_API_KEY;
  if (!apiKey) return null;
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${TMDB_BASE}${path}${sep}api_key=${encodeURIComponent(apiKey)}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  return (await res.json()) as T;
}

async function fetchWikidataAwards(imdbPersonId?: string): Promise<AwardItem[]> {
  if (!imdbPersonId) return [];
  const sparql = `
    SELECT ?awardLabel ?year ?status WHERE {
      ?person wdt:P345 "${imdbPersonId}" .
      {
        ?person p:P166 ?stmt .
        ?stmt ps:P166 ?award .
        OPTIONAL { ?stmt pq:P585 ?date . BIND(YEAR(?date) AS ?year) }
        BIND("won" AS ?status)
      } UNION {
        ?person p:P1411 ?stmt .
        ?stmt ps:P1411 ?award .
        OPTIONAL { ?stmt pq:P585 ?date . BIND(YEAR(?date) AS ?year) }
        BIND("nominated" AS ?status)
      }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } LIMIT 12
  `;
  try {
    const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'NormandyTV/1.0' },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: {
        bindings?: Array<{
          awardLabel?: { value: string };
          year?: { value: string };
          status?: { value: string };
        }>;
      };
    };
    return (data.results?.bindings ?? [])
      .map((row): AwardItem | null => {
        const name = row.awardLabel?.value;
        if (!name || /^Q\d+$/.test(name)) return null;
        return {
          name,
          year: Number(row.year?.value) || 2020,
          status: row.status?.value === 'nominated' ? 'nominated' : 'won',
        };
      })
      .filter((x): x is AwardItem => Boolean(x));
  } catch {
    return [];
  }
}

tmdbRoutes.get('/actors/:id', async (c) => {
  const actorId = Number(c.req.param('id'));
  if (!Number.isFinite(actorId) || actorId <= 0) {
    return c.json({ error: 'Invalid actor id' }, 400);
  }

  const cacheKey = `actor:${actorId}`;
  const cached = await getCachedJson<ActorProfile>(c.env, cacheKey);
  if (cached) return c.json({ actor: cached, source: 'kv-cache' });

  if (c.env.DB) {
    const row = await c.env.DB.prepare('SELECT payload_json FROM actor_cache WHERE actor_id = ?')
      .bind(actorId)
      .first<{ payload_json: string }>();
    if (row?.payload_json) {
      return c.json({ actor: JSON.parse(row.payload_json) as ActorProfile, source: 'd1-cache' });
    }
  }

  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    return c.json({ actor: null, configured: false }, 200);
  }

  interface TmdbPerson {
    id: number;
    name: string;
    biography: string;
    birthday?: string;
    place_of_birth?: string;
    profile_path?: string;
    known_for_department?: string;
    popularity?: number;
    imdb_id?: string;
    combined_credits?: {
      cast?: Array<{
        id: number;
        media_type: 'movie' | 'tv';
        title?: string;
        name?: string;
        character?: string;
        release_date?: string;
        first_air_date?: string;
        poster_path?: string;
        popularity?: number;
      }>;
    };
  }

  const person = await tmdbFetch<TmdbPerson>(
    c.env,
    `/person/${actorId}?append_to_response=combined_credits`,
    overrideKey,
  );
  if (!person) return c.json({ error: 'Actor not found' }, 404);

  const trending = await tmdbFetch<{ results?: Array<{ id: number }> }>(
    c.env,
    '/trending/person/week',
    overrideKey,
  );
  const rankIdx = trending?.results?.findIndex((p) => p.id === actorId) ?? -1;

  const rawCast = person.combined_credits?.cast ?? [];
  const seenCredits = new Set<string>();
  const credits: ActorCredit[] = [];
  let movieCount = 0;
  let seriesCount = 0;
  let firstRoleYear: number | undefined;

  for (const item of rawCast) {
    const key = `${item.media_type}:${item.id}`;
    if (seenCredits.has(key)) continue;
    seenCredits.add(key);

    const dateStr = item.release_date || item.first_air_date || '';
    const year = dateStr ? Number(dateStr.slice(0, 4)) : undefined;
    if (year && (!firstRoleYear || year < firstRoleYear)) {
      firstRoleYear = year;
    }

    if (item.media_type === 'movie') movieCount++;
    if (item.media_type === 'tv') seriesCount++;

    credits.push({
      id: item.id,
      mediaType: item.media_type,
      title: item.title || item.name || 'Untitled',
      character: item.character || undefined,
      year,
      poster: tmdbImage(item.poster_path, 'w342'),
    });
  }

  credits.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));

  const awards = await fetchWikidataAwards(person.imdb_id);
  const awardsWon = awards.filter((a) => a.status === 'won').length;
  const awardsNominated = awards.filter((a) => a.status === 'nominated').length;

  const profile: ActorProfile = {
    id: person.id,
    name: person.name,
    subtitle: person.known_for_department === 'Acting' ? 'Actor' : person.known_for_department || 'Artist',
    biography: person.biography || 'No biography available.',
    birthday: person.birthday,
    age: calculateAge(person.birthday),
    placeOfBirth: person.place_of_birth,
    profilePath: tmdbImage(person.profile_path, 'w500'),
    trendingRank: rankIdx >= 0 ? rankIdx + 1 : undefined,
    awardsWon,
    awardsNominated,
    awards,
    movieCount,
    seriesCount,
    firstRoleYear,
    inPlaylistCount: 0,
    popularitySeries: buildPopularitySeries(person.popularity ?? 25),
    credits,
  };

  await setCachedJson(c.env, cacheKey, profile, 86400);
  if (c.env.DB) {
    await c.env.DB.prepare(
      'INSERT OR REPLACE INTO actor_cache (actor_id, payload_json, updated_at) VALUES (?, ?, ?)',
    )
      .bind(actorId, JSON.stringify(profile), Date.now())
      .run();
  }

  return c.json({ actor: profile, source: 'tmdb' });
});

tmdbRoutes.get('/actors/:id/worked-with', async (c) => {
  const actorId = Number(c.req.param('id'));
  if (!Number.isFinite(actorId) || actorId <= 0) {
    return c.json({ error: 'Invalid actor id' }, 400);
  }

  const cacheKey = `worked_with:${actorId}`;
  const cached = await getCachedJson<WorkedWithCoStar[]>(c.env, cacheKey);
  if (cached) return c.json({ coStars: cached, source: 'kv-cache' });

  if (c.env.DB) {
    const row = await c.env.DB.prepare('SELECT payload_json FROM worked_with_cache WHERE actor_id = ?')
      .bind(actorId)
      .first<{ payload_json: string }>();
    if (row?.payload_json) {
      return c.json({ coStars: JSON.parse(row.payload_json) as WorkedWithCoStar[], source: 'd1-cache' });
    }
  }

  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    return c.json({ coStars: [], configured: false });
  }

  const creditsRes = await tmdbFetch<{
    cast?: Array<{
      id: number;
      media_type: 'movie' | 'tv';
      title?: string;
      name?: string;
      release_date?: string;
      first_air_date?: string;
      poster_path?: string;
      popularity?: number;
    }>;
  }>(c.env, `/person/${actorId}/combined_credits`, overrideKey);

  const topCredits = [...(creditsRes?.cast ?? [])]
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
    .slice(0, 24);

  const coStarMap = new Map<
    number,
    { id: number; name: string; profilePath?: string; titles: Map<string, SharedTitle> }
  >();

  await Promise.allSettled(
    topCredits.map(async (credit) => {
      const endpoint =
        credit.media_type === 'tv'
          ? `/tv/${credit.id}/aggregate_credits`
          : `/movie/${credit.id}/credits`;
      const castData = await tmdbFetch<{
        cast?: Array<{
          id: number;
          name: string;
          profile_path?: string;
          character?: string;
          roles?: Array<{ character?: string }>;
        }>;
      }>(c.env, endpoint, overrideKey);

      const title = credit.title || credit.name || 'Untitled';
      const dateStr = credit.release_date || credit.first_air_date || '';
      const year = dateStr ? Number(dateStr.slice(0, 4)) : undefined;
      const poster = tmdbImage(credit.poster_path, 'w342');
      const titleKey = `${credit.media_type}:${credit.id}`;

      for (const member of (castData?.cast ?? []).slice(0, 15)) {
        if (member.id === actorId) continue;
        let entry = coStarMap.get(member.id);
        if (!entry) {
          entry = {
            id: member.id,
            name: member.name,
            profilePath: tmdbImage(member.profile_path, 'w342'),
            titles: new Map(),
          };
          coStarMap.set(member.id, entry);
        }
        if (!entry.titles.has(titleKey)) {
          entry.titles.set(titleKey, {
            id: credit.id,
            mediaType: credit.media_type,
            title,
            year,
            poster,
            coStarCharacter: member.character || member.roles?.[0]?.character,
          });
        }
      }
    }),
  );

  const coStars: WorkedWithCoStar[] = [...coStarMap.values()]
    .filter((entry) => entry.titles.size >= 2)
    .map((entry) => {
      const sharedTitles = [...entry.titles.values()].sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
      const years = sharedTitles.map((t) => t.year).filter((y): y is number => Boolean(y));
      const sortedChrono = [...sharedTitles].sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
      return {
        id: entry.id,
        name: entry.name,
        profilePath: entry.profilePath,
        titlesTogether: sharedTitles.length,
        firstYear: years.length ? Math.min(...years) : undefined,
        latestYear: years.length ? Math.max(...years) : undefined,
        firstTitle: sortedChrono[0]?.title,
        latestTitle: sortedChrono[sortedChrono.length - 1]?.title,
        sharedTitles,
      };
    })
    .sort((a, b) => b.titlesTogether - a.titlesTogether)
    .slice(0, 20);

  await setCachedJson(c.env, cacheKey, coStars, 86400);
  if (c.env.DB) {
    await c.env.DB.prepare(
      'INSERT OR REPLACE INTO worked_with_cache (actor_id, payload_json, updated_at) VALUES (?, ?, ?)',
    )
      .bind(actorId, JSON.stringify(coStars), Date.now())
      .run();
  }

  return c.json({ coStars, source: 'tmdb' });
});

async function resolveTmdbId(
  env: WorkerEnv,
  mediaType: 'movie' | 'tv',
  rawId: string,
  overrideKey?: string,
): Promise<number> {
  const trimmed = rawId.trim();
  const baseId = trimmed.startsWith('tmdb:')
    ? `tmdb:${trimmed.slice(5).split(':')[0]?.trim() || ''}`
    : trimmed.split(':')[0]?.trim() || trimmed;
  const stripped = baseId.startsWith('tmdb:') ? baseId.slice(5) : baseId;
  const numeric = Number(stripped);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric;
  }
  if (baseId.startsWith('tt')) {
    const cacheKey = `tmdb_find:${mediaType}:${baseId}`;
    const cached = await getCachedJson<{ tmdbId: number }>(env, cacheKey);
    if (cached?.tmdbId) return cached.tmdbId;

    const found = await tmdbFetch<{
      movie_results?: Array<{ id: number }>;
      tv_results?: Array<{ id: number }>;
    }>(env, `/find/${encodeURIComponent(baseId)}?external_source=imdb_id`, overrideKey);
    const tmdbId =
      mediaType === 'tv'
        ? found?.tv_results?.[0]?.id ?? found?.movie_results?.[0]?.id ?? 0
        : found?.movie_results?.[0]?.id ?? found?.tv_results?.[0]?.id ?? 0;
    if (tmdbId > 0) {
      await setCachedJson(env, cacheKey, { tmdbId }, 86400);
    }
    return tmdbId;
  }
  return 0;
}

tmdbRoutes.get('/title/:type/:id/credits', async (c) => {
  const mediaType = c.req.param('type') === 'series' || c.req.param('type') === 'tv' ? 'tv' : 'movie';
  const rawId = c.req.param('id');

  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    return c.json({ cast: [], configured: false });
  }

  const tmdbId = await resolveTmdbId(c.env, mediaType, rawId, overrideKey);
  if (!tmdbId) return c.json({ cast: [] });

  const details = await tmdbFetch<{ genres?: Array<{ name: string }> }>(
    c.env,
    `/${mediaType}/${tmdbId}`,
    overrideKey,
  );
  const isAnimation = details?.genres?.some((g) => g.name.toLowerCase() === 'animation') ?? false;

  const mapAggOrCredits = (
    primaryCast: Array<{
      id: number;
      name: string;
      character?: string;
      profile_path?: string;
      known_for_department?: string;
      order?: number;
      roles?: Array<{ character?: string; episode_count?: number }>;
      total_episode_count?: number;
    }>,
    aggCast: Array<{
      id: number;
      name: string;
      profile_path?: string;
      known_for_department?: string;
      order?: number;
      roles?: Array<{ character?: string; episode_count?: number }>;
      total_episode_count?: number;
    }> = [],
  ): CastMember[] => {
    const out: CastMember[] = [];
    const seen = new Set<number>();
    const aggById = new Map(aggCast.map((m) => [m.id, m]));
    for (const m of primaryCast) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      const agg = aggById.get(m.id);
      const role = m.character || m.roles?.[0]?.character || agg?.roles?.[0]?.character || 'Role';
      const epCount = m.total_episode_count ?? agg?.total_episode_count;
      out.push({
        id: m.id,
        name: m.name,
        character: role,
        profilePath: tmdbImage(m.profile_path || agg?.profile_path, 'w185'),
        knownForDepartment: m.known_for_department || agg?.known_for_department,
        order: m.order ?? out.length,
        roleKind: isAnimation || /\(voice\)/i.test(role) ? 'voice' : 'live_action',
        episodeCount: epCount && epCount > 0 ? epCount : undefined,
      });
    }
    const remainingAgg = [...aggCast]
      .filter((m) => !seen.has(m.id))
      .sort(
        (a, b) =>
          (b.total_episode_count ?? 0) - (a.total_episode_count ?? 0) ||
          (a.order ?? 999) - (b.order ?? 999),
      );
    for (const m of remainingAgg) {
      if (out.length >= 40) break;
      seen.add(m.id);
      const role = m.roles?.[0]?.character || 'Recurring';
      out.push({
        id: m.id,
        name: m.name,
        character: role,
        profilePath: tmdbImage(m.profile_path, 'w185'),
        knownForDepartment: m.known_for_department,
        order: out.length,
        roleKind: isAnimation || /\(voice\)/i.test(role) ? 'voice' : 'live_action',
        episodeCount: m.total_episode_count && m.total_episode_count > 0 ? m.total_episode_count : undefined,
      });
    }
    return out.slice(0, 40);
  };

  const creditsPath = mediaType === 'tv' ? `/tv/${tmdbId}/aggregate_credits` : `/movie/${tmdbId}/credits`;
  const [primaryCredits, aggCredits] = await Promise.all([
    tmdbFetch<{
      cast?: Array<{
        id: number;
        name: string;
        character?: string;
        profile_path?: string;
        known_for_department?: string;
        order?: number;
      }>;
    }>(c.env, `/${mediaType}/${tmdbId}/credits`, overrideKey),
    mediaType === 'tv'
      ? tmdbFetch<{
          cast?: Array<{
            id: number;
            name: string;
            profile_path?: string;
            known_for_department?: string;
            order?: number;
            roles?: Array<{ character?: string; episode_count?: number }>;
            total_episode_count?: number;
          }>;
        }>(c.env, creditsPath, overrideKey)
      : Promise.resolve(null),
  ]);

  const cast: CastMember[] = mapAggOrCredits(primaryCredits?.cast ?? [], aggCredits?.cast ?? []);

  return c.json({ cast });
});

tmdbRoutes.get('/title/:type/:id/details', async (c) => {
  const mediaType = c.req.param('type') === 'series' || c.req.param('type') === 'tv' ? 'tv' : 'movie';
  const rawId = c.req.param('id');

  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    return c.json({ details: null, configured: false });
  }

  const trimmedId = rawId.trim();
  const cacheId = trimmedId.startsWith('tmdb:')
    ? `tmdb:${trimmedId.slice(5).split(':')[0]?.trim() || ''}`
    : trimmedId.split(':')[0]?.trim() || trimmedId;
  const cacheKey = `tmdb_details:v4:${mediaType}:${cacheId}`;
  const cached = await getCachedJson<TmdbTitleDetails>(c.env, cacheKey);
  if (cached) {
    return c.json({ details: cached, configured: true, source: 'kv-cache' });
  }

  const tmdbId = await resolveTmdbId(c.env, mediaType, rawId, overrideKey);
  if (!tmdbId) {
    return c.json({ details: null, configured: true });
  }

  interface TmdbDetailPayload {
    id: number;
    imdb_id?: string;
    title?: string;
    name?: string;
    original_title?: string;
    original_name?: string;
    tagline?: string;
    overview?: string;
    poster_path?: string;
    backdrop_path?: string;
    release_date?: string;
    first_air_date?: string;
    last_air_date?: string;
    status?: string;
    runtime?: number;
    episode_run_time?: number[];
    vote_average?: number;
    vote_count?: number;
    budget?: number;
    revenue?: number;
    number_of_seasons?: number;
    number_of_episodes?: number;
    genres?: Array<{ id: number; name: string }>;
    created_by?: Array<{ name: string }>;
    production_companies?: Array<{ name: string }>;
    networks?: Array<{ name: string }>;
    original_language?: string;
    spoken_languages?: Array<{ english_name?: string; name?: string }>;
    origin_country?: string[];
    seasons?: Array<{
      season_number: number;
      name: string;
      episode_count: number;
      air_date?: string;
      overview?: string;
      poster_path?: string;
      vote_average?: number;
    }>;
    credits?: {
      cast?: Array<{
        id: number;
        name: string;
        character?: string;
        profile_path?: string;
        known_for_department?: string;
        order?: number;
      }>;
      crew?: Array<{ name: string; job?: string; department?: string }>;
    };
    aggregate_credits?: {
      cast?: Array<{
        id: number;
        name: string;
        profile_path?: string;
        known_for_department?: string;
        order?: number;
        roles?: Array<{ character?: string; episode_count?: number }>;
        total_episode_count?: number;
      }>;
    };
    release_dates?: {
      results?: Array<{
        iso_3166_1: string;
        release_dates?: Array<{ certification?: string }>;
      }>;
    };
    content_ratings?: {
      results?: Array<{ iso_3166_1: string; rating?: string }>;
    };
    videos?: {
      results?: Array<{ site?: string; type?: string; official?: boolean; key?: string }>;
    };
    external_ids?: { imdb_id?: string };
    belongs_to_collection?: {
      id: number;
      name: string;
      poster_path?: string;
      backdrop_path?: string;
    } | null;
    keywords?: {
      keywords?: Array<{ id: number; name: string }>;
      results?: Array<{ id: number; name: string }>;
    };
    recommendations?: {
      results?: Array<{
        id: number;
        media_type?: 'movie' | 'tv';
        title?: string;
        name?: string;
        poster_path?: string;
        backdrop_path?: string;
        overview?: string;
        release_date?: string;
        first_air_date?: string;
        vote_average?: number;
        vote_count?: number;
        popularity?: number;
      }>;
    };
    similar?: {
      results?: Array<{
        id: number;
        media_type?: 'movie' | 'tv';
        title?: string;
        name?: string;
        poster_path?: string;
        backdrop_path?: string;
        overview?: string;
        release_date?: string;
        first_air_date?: string;
        vote_average?: number;
        vote_count?: number;
        popularity?: number;
      }>;
    };
  }

  const appendFields =
    mediaType === 'tv'
      ? 'credits,aggregate_credits,release_dates,content_ratings,videos,external_ids,recommendations,similar,keywords'
      : 'credits,release_dates,content_ratings,videos,external_ids,recommendations,similar,keywords';
  const raw = await tmdbFetch<TmdbDetailPayload>(
    c.env,
    `/${mediaType}/${tmdbId}?append_to_response=${appendFields}`,
    overrideKey,
  );
  if (!raw) {
    return c.json({ details: null, configured: true });
  }

  const genres = (raw.genres ?? []).map((g) => g.name).filter(Boolean);
  const isAnimation = genres.some((g) => g.toLowerCase() === 'animation');

  let certification: string | undefined;
  if (mediaType === 'movie') {
    const usEntry = raw.release_dates?.results?.find((r) => r.iso_3166_1 === 'US');
    const usCert = usEntry?.release_dates?.find((d) => d.certification?.trim())?.certification?.trim();
    const anyCert = raw.release_dates?.results
      ?.flatMap((r) => r.release_dates ?? [])
      .find((d) => d.certification?.trim())
      ?.certification?.trim();
    certification = usCert || anyCert;
  } else {
    const usRating = raw.content_ratings?.results?.find((r) => r.iso_3166_1 === 'US' && r.rating?.trim())?.rating?.trim();
    const anyRating = raw.content_ratings?.results?.find((r) => r.rating?.trim())?.rating?.trim();
    certification = usRating || anyRating;
  }

  const crew = raw.credits?.crew ?? [];
  const directors = [...new Set(crew.filter((m) => m.job === 'Director').map((m) => m.name))].slice(0, 4);
  const writers = [
    ...new Set(
      crew
        .filter((m) => /writer|screenplay|story|creator/i.test(m.job ?? ''))
        .map((m) => m.name),
    ),
  ].slice(0, 4);
  const creators = (raw.created_by ?? []).map((cr) => cr.name).filter(Boolean);

  const ytVideos = (raw.videos?.results ?? []).filter((v) => v.site === 'YouTube' && v.key);
  const trailer =
    ytVideos.find((v) => v.type === 'Trailer' && v.official) ??
    ytVideos.find((v) => v.type === 'Trailer') ??
    ytVideos[0];

  const cast: CastMember[] = (() => {
    const out: CastMember[] = [];
    const seen = new Set<number>();
    const aggList = mediaType === 'tv' ? raw.aggregate_credits?.cast ?? [] : [];
    const aggById = new Map(aggList.map((m) => [m.id, m]));
    for (const m of raw.credits?.cast ?? []) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      const agg = aggById.get(m.id);
      const role = m.character || agg?.roles?.[0]?.character || 'Role';
      out.push({
        id: m.id,
        name: m.name,
        character: role,
        profilePath: tmdbImage(m.profile_path || agg?.profile_path, 'w185'),
        knownForDepartment: m.known_for_department || agg?.known_for_department,
        order: m.order ?? out.length,
        roleKind: isAnimation || /\(voice\)/i.test(role) ? 'voice' : 'live_action',
        episodeCount:
          agg?.total_episode_count && agg.total_episode_count > 0
            ? agg.total_episode_count
            : undefined,
      });
    }
    if (mediaType === 'tv' && aggList.length > 0) {
      const recurring = [...aggList]
        .filter((m) => !seen.has(m.id))
        .sort(
          (a, b) =>
            (b.total_episode_count ?? 0) - (a.total_episode_count ?? 0) ||
            (a.order ?? 999) - (b.order ?? 999),
        );
      for (const m of recurring) {
        if (out.length >= 40) break;
        seen.add(m.id);
        const role = m.roles?.[0]?.character || 'Recurring';
        out.push({
          id: m.id,
          name: m.name,
          character: role,
          profilePath: tmdbImage(m.profile_path, 'w185'),
          knownForDepartment: m.known_for_department,
          order: out.length,
          roleKind: isAnimation || /\(voice\)/i.test(role) ? 'voice' : 'live_action',
          episodeCount:
            m.total_episode_count && m.total_episode_count > 0 ? m.total_episode_count : undefined,
        });
      }
    }
    return out.slice(0, 40);
  })();

  const seasons: TmdbSeasonSummary[] | undefined =
    mediaType === 'tv' && Array.isArray(raw.seasons)
      ? [...raw.seasons]
          .sort((a, b) => {
            if (a.season_number === 0) return 1;
            if (b.season_number === 0) return -1;
            return a.season_number - b.season_number;
          })
          .map((s) => ({
            seasonNumber: s.season_number,
            name: s.name,
            episodeCount: s.episode_count,
            airDate: s.air_date || undefined,
            overview: s.overview || undefined,
            poster: tmdbImage(s.poster_path, 'w342'),
            voteAverage: s.vote_average ? Number(s.vote_average.toFixed(1)) : undefined,
          }))
      : undefined;

  const currentMediaType: 'movie' | 'series' = mediaType === 'tv' ? 'series' : 'movie';
  const currentTitleText = raw.title || raw.name || 'Untitled';

  type RelatedRow = {
    id: number;
    media_type?: 'movie' | 'tv' | 'person';
    title?: string;
    name?: string;
    poster_path?: string;
    backdrop_path?: string;
    overview?: string;
    release_date?: string;
    first_air_date?: string;
    vote_average?: number;
    vote_count?: number;
    popularity?: number;
  };

  const toPreviewRow = (r: RelatedRow, fallbackType: 'movie' | 'tv'): StremioMetaPreview => {
    const recType: 'movie' | 'series' =
      (r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : fallbackType) === 'tv'
        ? 'series'
        : 'movie';
    const dateStr = r.release_date || r.first_air_date || '';
    return {
      id: `tmdb:${r.id}`,
      tmdbId: r.id,
      type: recType,
      name: r.title || r.name || 'Untitled',
      poster: tmdbImage(r.poster_path, 'w342'),
      background: tmdbImage(r.backdrop_path, 'w1280'),
      description: r.overview || undefined,
      releaseInfo: dateStr ? dateStr.slice(0, 4) : undefined,
      imdbRating: r.vote_average ? r.vote_average.toFixed(1) : undefined,
    };
  };

  // Direct, verified Spin-Offs via Wikipedia TV/Film infobox `| related =` + TMDB exact-title resolution.
  // Eliminates false positives like unrelated "Avengers" titles (1961/1976/1978/1998) on Avengers: Doomsday.
  const normalizeExactTitle = (s: string) =>
    s
      .toLowerCase()
      .replace(/['’‘"`]/g, '')
      .replace(/&/g, 'and')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const wikiRelatedCacheKey = `wiki_related:v2:${mediaType}:${normalizeExactTitle(currentTitleText)}:${(raw.release_date || raw.first_air_date || '').slice(0, 4)}`;
  let wikiRelatedRefs: WikiRelatedRef[] | null = await getCachedJson<WikiRelatedRef[]>(
    c.env,
    wikiRelatedCacheKey,
  );

  if (!wikiRelatedRefs) {
    try {
      const yearStr = (raw.release_date || raw.first_air_date || '').slice(0, 4);
      const candidates =
        mediaType === 'tv'
          ? [
              `${currentTitleText} (TV series)`,
              `${currentTitleText} (American TV series)`,
              yearStr ? `${currentTitleText} (${yearStr} TV series)` : '',
              currentTitleText,
            ]
          : [
              yearStr ? `${currentTitleText} (${yearStr} film)` : '',
              `${currentTitleText} (film)`,
              currentTitleText,
            ];
      const uniqueTitles = [...new Set(candidates.filter(Boolean))];
      const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&rvsection=0&redirects=1&format=json&titles=${encodeURIComponent(uniqueTitles.join('|'))}`;
      const wikiRes = await fetch(wikiUrl, {
        headers: {
          'User-Agent': 'CitadelTV/1.0 (https://github.com/WhiteBison1111/citadel-tv)',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(3500),
      });
      if (wikiRes.ok) {
        const wikiJson = (await wikiRes.json()) as {
          query?: {
            pages?: Record<
              string,
              { title?: string; missing?: string; revisions?: Array<{ slots?: { main?: { '*'?: string } } }> }
            >;
          };
        };
        const pages = Object.values(wikiJson.query?.pages ?? {}).filter(
          (p) => p && p.missing === undefined && p.revisions?.[0]?.slots?.main?.['*'],
        );
        // Prefer pages whose infobox matches the requested media type (TV vs Film)
        const scoredPages = pages
          .map((p) => {
            const wt = p.revisions?.[0]?.slots?.main?.['*'] ?? '';
            const isTvBox = /\{\{\s*infobox\s+television\b/i.test(wt);
            const isFilmBox = /\{\{\s*infobox\s+film\b/i.test(wt);
            const titleLower = (p.title ?? '').toLowerCase();
            let score = 0;
            if (mediaType === 'tv' && isTvBox) score += 10;
            if (mediaType === 'movie' && isFilmBox) score += 10;
            if (mediaType === 'tv' && titleLower.includes('(tv series)')) score += 5;
            if (mediaType === 'movie' && titleLower.includes('(film)')) score += 5;
            if (isTvBox || isFilmBox) score += 1;
            if (yearStr && wt.includes(yearStr)) score += 2;
            return { wt, score };
          })
          .filter((p) => p.score >= 10)
          .sort((a, b) => b.score - a.score);

        wikiRelatedRefs =
          scoredPages.length > 0 ? extractRelatedTitlesFromWikitext(scoredPages[0].wt) : [];
        await setCachedJson(
          c.env,
          wikiRelatedCacheKey,
          wikiRelatedRefs,
          wikiRelatedRefs.length > 0 ? 7 * 86400 : 86400,
        );
      } else {
        wikiRelatedRefs = [];
      }
    } catch {
      wikiRelatedRefs = [];
    }
  }

  // Fetch official TMDB movie collection & resolve each verified spin-off title on TMDB in parallel
  const [collectionRaw, ...spinOffSearchResults] = await Promise.all([
    mediaType === 'movie' && raw.belongs_to_collection?.id
      ? tmdbFetch<{
          id: number;
          name: string;
          poster_path?: string;
          backdrop_path?: string;
          parts?: RelatedRow[];
        }>(c.env, `/collection/${raw.belongs_to_collection.id}`, overrideKey)
      : Promise.resolve(null),
    ...(wikiRelatedRefs ?? []).slice(0, 10).map((ref) =>
      tmdbFetch<{ results?: RelatedRow[] }>(
        c.env,
        `/search/multi?${new URLSearchParams({
          query: ref.title,
          include_adult: 'false',
          language: 'en-US',
        }).toString()}`,
        overrideKey,
      ).then((res) => ({ ref, results: res?.results ?? [] })),
    ),
  ]);

  let collection: TmdbCollectionInfo | undefined;
  const collectionMovieIds = new Set<number>();
  if (collectionRaw && Array.isArray(collectionRaw.parts) && collectionRaw.parts.length > 0) {
    const sortedParts = [...collectionRaw.parts].sort((a, b) => {
      const da = a.release_date || '9999-12-31';
      const db = b.release_date || '9999-12-31';
      return da.localeCompare(db);
    });
    const parts = sortedParts.map((p) => {
      collectionMovieIds.add(p.id);
      return toPreviewRow(p, 'movie');
    });
    collection = {
      id: collectionRaw.id,
      name: collectionRaw.name || raw.belongs_to_collection?.name || 'Collection',
      poster: tmdbImage(collectionRaw.poster_path || raw.belongs_to_collection?.poster_path, 'w342'),
      backdrop: tmdbImage(collectionRaw.backdrop_path || raw.belongs_to_collection?.backdrop_path, 'w1280'),
      parts,
    };
  }

  // High-precision Spin-Offs (strict exact-title match on verified Wikipedia infobox/prose relations)
  // Falls back to typed TMDB search & Cinemeta when /search/multi misses upcoming/new spin-offs like Neagley.
  const franchiseSeen = new Set<string>();
  const franchiseCandidates: Array<{ item: StremioMetaPreview; date: string; pop: number }> = [];
  const selfNorm = normalizeExactTitle(currentTitleText);

  for (const entry of spinOffSearchResults) {
    if (!entry) continue;
    const { ref, results } = entry;
    const targetNorm = normalizeExactTitle(ref.title);
    if (!targetNorm || targetNorm === selfNorm) continue;

    const pickBestTmdb = (rows: RelatedRow[], forcedType?: 'movie' | 'tv') =>
      rows
        .filter((r) => {
          const mt = forcedType ?? (r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : null);
          if (!mt) return false;
          if (r.id === raw.id && (mt === 'tv' ? 'series' : 'movie') === currentMediaType) {
            return false;
          }
          const candNorm = normalizeExactTitle(r.title || r.name || '');
          if (candNorm !== targetNorm) return false;
          if (ref.mediaHint && mt !== ref.mediaHint) return false;
          return true;
        })
        .sort((a, b) => {
          const aImg = a.poster_path ? 1 : a.backdrop_path ? 0.5 : 0;
          const bImg = b.poster_path ? 1 : b.backdrop_path ? 0.5 : 0;
          if (bImg !== aImg) return bImg - aImg;
          return (b.vote_count ?? 0) + (b.popularity ?? 0) - ((a.vote_count ?? 0) + (a.popularity ?? 0));
        })[0];

    let match = pickBestTmdb(results);
    let fallbackType: 'movie' | 'tv' =
      match?.media_type === 'tv' ? 'tv' : match?.media_type === 'movie' ? 'movie' : ref.mediaHint ?? mediaType;

    if (!match || !match.poster_path) {
      const hintKind = ref.mediaHint ?? mediaType;
      const typedRes = await tmdbFetch<{ results?: RelatedRow[] }>(
        c.env,
        `/search/${hintKind}?${new URLSearchParams({
          query: ref.title,
          include_adult: 'false',
          language: 'en-US',
        }).toString()}`,
        overrideKey,
      );
      const typedMatch = pickBestTmdb(typedRes?.results ?? [], hintKind);
      if (typedMatch && (!match || (!match.poster_path && typedMatch.poster_path))) {
        match = typedMatch;
        fallbackType = hintKind;
      }
    }

    if (match) {
      const item = toPreviewRow(match, fallbackType);
      if (item.type === 'movie' && item.tmdbId && collectionMovieIds.has(item.tmdbId)) continue;
      const key = `${item.type}:${item.tmdbId}`;
      if (franchiseSeen.has(key)) continue;
      franchiseSeen.add(key);
      franchiseCandidates.push({
        item,
        date: match.release_date || match.first_air_date || '9999-12-31',
        pop: match.popularity ?? match.vote_count ?? 0,
      });
      continue;
    }

    // Cinemeta fallback (e.g. brand-new/upcoming spin-offs like Neagley on IMDb)
    try {
      const cmKind = ref.mediaHint === 'movie' ? 'movie' : 'series';
      const cmRes = await fetch(
        `https://v3-cinemeta.strem.io/catalog/${cmKind}/top/search=${encodeURIComponent(ref.title)}.json`,
        { signal: AbortSignal.timeout(3000) },
      );
      if (cmRes.ok) {
        const cmData = (await cmRes.json()) as {
          metas?: Array<{
            id?: string;
            name?: string;
            poster?: string;
            background?: string;
            description?: string;
            releaseInfo?: string;
            imdbRating?: string;
          }>;
        };
        const cmMatch = (cmData.metas ?? []).find(
          (m) => m.id && m.name && normalizeExactTitle(m.name) === targetNorm,
        );
        if (cmMatch?.id && cmMatch.name) {
          const item: StremioMetaPreview = {
            id: cmMatch.id,
            imdbId: cmMatch.id.startsWith('tt') ? cmMatch.id : undefined,
            type: cmKind,
            name: cmMatch.name,
            poster: cmMatch.poster,
            background: cmMatch.background,
            description: cmMatch.description,
            releaseInfo: cmMatch.releaseInfo ? String(cmMatch.releaseInfo).slice(0, 4) : undefined,
            imdbRating: cmMatch.imdbRating,
          };
          const key = `${item.type}:${item.id}`;
          if (!franchiseSeen.has(key)) {
            franchiseSeen.add(key);
            franchiseCandidates.push({
              item,
              date: item.releaseInfo || '9999-12-31',
              pop: 0,
            });
          }
        }
      }
    } catch {
      // Ignore Cinemeta fallback timeout
    }
  }

  franchiseCandidates.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return b.pop - a.pop;
  });
  const relatedFranchise = franchiseCandidates.slice(0, 12).map((entry) => entry.item);

  // Expanded Recommendations: merge TMDB recommendations first, then similar fallback, deduplicated
  const recPool = [
    ...(raw.recommendations?.results ?? []),
    ...(raw.similar?.results ?? []),
  ];
  const recSeen = new Set<string>();
  const withPosters: StremioMetaPreview[] = [];
  const withoutPosters: StremioMetaPreview[] = [];
  for (const r of recPool) {
    const item = toPreviewRow(r, mediaType);
    if (item.tmdbId === raw.id && item.type === currentMediaType) continue;
    if (item.type === 'movie' && item.tmdbId && collectionMovieIds.has(item.tmdbId)) continue;
    const key = `${item.type}:${item.tmdbId}`;
    if (franchiseSeen.has(key) || recSeen.has(key)) continue;
    recSeen.add(key);
    if (item.poster) withPosters.push(item);
    else withoutPosters.push(item);
  }
  const recommendations: StremioMetaPreview[] = (
    withPosters.length >= 6 ? withPosters : [...withPosters, ...withoutPosters]
  ).slice(0, 20);

  const primaryDate = raw.release_date || raw.first_air_date || '';
  const details: TmdbTitleDetails = {
    tmdbId: raw.id,
    imdbId: raw.external_ids?.imdb_id || raw.imdb_id || (rawId.startsWith('tt') ? rawId.split(':')[0] : undefined),
    mediaType: currentMediaType,
    title: currentTitleText,
    originalTitle:
      (raw.original_title || raw.original_name) !== currentTitleText
        ? raw.original_title || raw.original_name
        : undefined,
    tagline: raw.tagline || undefined,
    overview: raw.overview || '',
    poster: tmdbImage(raw.poster_path, 'w500'),
    backdrop: tmdbImage(raw.backdrop_path, 'w1280'),
    releaseDate: raw.release_date || undefined,
    firstAirDate: raw.first_air_date || undefined,
    lastAirDate: raw.last_air_date || undefined,
    releaseYear: primaryDate ? primaryDate.slice(0, 4) : undefined,
    status: raw.status || undefined,
    runtimeMin: raw.runtime || raw.episode_run_time?.[0] || undefined,
    voteAverage: raw.vote_average ? Number(raw.vote_average.toFixed(1)) : undefined,
    voteCount: raw.vote_count || undefined,
    certification,
    genres,
    directors,
    creators,
    writers,
    studios: (raw.production_companies ?? []).map((p) => p.name).filter(Boolean).slice(0, 4),
    networks: (raw.networks ?? []).map((n) => n.name).filter(Boolean).slice(0, 4),
    originalLanguage: raw.original_language || undefined,
    spokenLanguages: (raw.spoken_languages ?? [])
      .map((l) => l.english_name || l.name || '')
      .filter(Boolean)
      .slice(0, 4),
    originCountry: (raw.origin_country ?? []).slice(0, 4),
    budget: raw.budget && raw.budget > 0 ? raw.budget : undefined,
    revenue: raw.revenue && raw.revenue > 0 ? raw.revenue : undefined,
    numberOfSeasons: raw.number_of_seasons,
    numberOfEpisodes: raw.number_of_episodes,
    seasons,
    trailerUrl: trailer?.key ? `https://www.youtube.com/watch?v=${trailer.key}` : undefined,
    cast,
    collection,
    relatedFranchise: relatedFranchise.length > 0 ? relatedFranchise : undefined,
    recommendations,
  };

  await setCachedJson(c.env, cacheKey, details, 43200);
  return c.json({ details, configured: true, source: 'tmdb' });
});

tmdbRoutes.get('/title/:type/:id/season/:season', async (c) => {
  const seasonNum = Number(c.req.param('season'));
  const rawId = c.req.param('id');
  if (!Number.isFinite(seasonNum) || seasonNum < 0) {
    return c.json({ error: 'Invalid season number' }, 400);
  }

  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    return c.json({ season: null, configured: false });
  }

  const tmdbId = await resolveTmdbId(c.env, 'tv', rawId, overrideKey);
  if (!tmdbId) {
    return c.json({ season: null, configured: true });
  }

  const cacheKey = `tmdb_season:v2:${tmdbId}:${seasonNum}`;
  const cached = await getCachedJson<TmdbSeasonDetails>(c.env, cacheKey);
  if (cached) {
    return c.json({ season: cached, configured: true, source: 'kv-cache' });
  }

  interface TmdbRawSeason {
    season_number: number;
    name: string;
    overview?: string;
    air_date?: string;
    poster_path?: string;
    vote_average?: number;
    episodes?: Array<{
      episode_number: number;
      season_number: number;
      name: string;
      overview?: string;
      air_date?: string;
      runtime?: number;
      vote_average?: number;
      vote_count?: number;
      still_path?: string;
      crew?: Array<{ name: string; job?: string }>;
      guest_stars?: Array<{
        id: number;
        name: string;
        character?: string;
        profile_path?: string;
      }>;
    }>;
  }

  const rawSeason = await tmdbFetch<TmdbRawSeason>(
    c.env,
    `/tv/${tmdbId}/season/${seasonNum}`,
    overrideKey,
  );
  if (!rawSeason) {
    return c.json({ season: null, configured: true });
  }

  const episodes: TmdbEpisodeInfo[] = (rawSeason.episodes ?? []).map((ep) => {
    const director = ep.crew?.find((m) => m.job === 'Director')?.name;
    const writer = ep.crew?.find((m) => /writer|screenplay|story/i.test(m.job ?? ''))?.name;
    return {
      episodeNumber: ep.episode_number,
      seasonNumber: ep.season_number,
      name: ep.name || `Episode ${ep.episode_number}`,
      overview: ep.overview || '',
      airDate: ep.air_date || undefined,
      runtimeMin: ep.runtime || undefined,
      voteAverage: ep.vote_average ? Number(ep.vote_average.toFixed(1)) : undefined,
      voteCount: ep.vote_count || undefined,
      stillPath: tmdbImage(ep.still_path, 'w500'),
      director,
      writer,
      guestStars: (ep.guest_stars ?? []).slice(0, 20).map((gs) => ({
        id: gs.id,
        name: gs.name,
        character: gs.character || 'Guest',
        profilePath: tmdbImage(gs.profile_path, 'w185'),
      })),
    };
  });

  const season: TmdbSeasonDetails = {
    seasonNumber: rawSeason.season_number,
    name: rawSeason.name || `Season ${seasonNum}`,
    overview: rawSeason.overview || undefined,
    airDate: rawSeason.air_date || undefined,
    poster: tmdbImage(rawSeason.poster_path, 'w342'),
    voteAverage: rawSeason.vote_average ? Number(rawSeason.vote_average.toFixed(1)) : undefined,
    episodes,
  };

  await setCachedJson(c.env, cacheKey, season, 21600);
  return c.json({ season, configured: true, source: 'tmdb' });
});

tmdbRoutes.get('/tmdb/popular', async (c) => {
  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    return c.json({ items: [], configured: false });
  }
  const type = c.req.query('type') === 'tv' || c.req.query('type') === 'series' ? 'series' : 'movie';
  const kind = type === 'series' ? 'tv' : 'movie';
  const kids = c.req.query('kids') === '1';
  const page = Math.min(20, Math.max(1, Number(c.req.query('page') || 1) || 1));
  const cacheKey = `tmdb_popular:v1:${kind}:${kids ? 'kids' : 'std'}:p${page}`;
  const cached = await getCachedJson<StremioMetaPreview[]>(c.env, cacheKey);
  if (cached && cached.length > 0) {
    return c.json({
      items: cached,
      type,
      page,
      hasMore: cached.length > 0 && page < 20,
      configured: true,
      source: 'kv-cache',
    });
  }

  // Kids mode can't use /popular directly (it would leak mature titles), so fall back to
  // Discover sorted by popularity. TMDB /discover/tv ignores movie certification.lte=PG,
  // so use Kids/Animation/Family genres for TV while keeping the PG ceiling for movies.
  const cacheKeyKids = kids ? `tmdb_popular:v2:${kind}:kids:p${page}` : cacheKey;
  if (kids) {
    const cachedKids = await getCachedJson<StremioMetaPreview[]>(c.env, cacheKeyKids);
    if (cachedKids && cachedKids.length > 0) {
      return c.json({
        items: cachedKids,
        type,
        page,
        hasMore: cachedKids.length > 0 && page < 20,
        configured: true,
        source: 'kv-cache',
      });
    }
  }
  const path = kids
    ? `/discover/${kind}?${new URLSearchParams(
        kind === 'tv'
          ? {
              sort_by: 'popularity.desc',
              'vote_count.gte': '10',
              include_adult: 'false',
              page: String(page),
              with_genres: '10762|16|10751',
              without_genres: '27,53,80,10752,10768',
            }
          : {
              sort_by: 'popularity.desc',
              'vote_count.gte': '20',
              include_adult: 'false',
              page: String(page),
              certification_country: 'US',
              'certification.lte': 'PG',
              without_genres: '27,53,80,10752',
            },
      ).toString()}`
    : `/${kind}/popular?${new URLSearchParams({ page: String(page), language: 'en-US' }).toString()}`;

  const res = await tmdbFetch<{ results?: TmdbDiscoverRow[] }>(c.env, path, overrideKey);
  const toPreview = (r: TmdbDiscoverRow, mediaType: 'movie' | 'series'): StremioMetaPreview => {
    const dateStr = r.release_date || r.first_air_date || '';
    return {
      id: `tmdb:${r.id}`,
      tmdbId: r.id,
      type: mediaType,
      name: r.title || r.name || 'Untitled',
      poster: tmdbImage(r.poster_path, 'w500'),
      background: tmdbImage(r.backdrop_path, 'w1280'),
      description: r.overview || undefined,
      releaseInfo: dateStr ? dateStr.slice(0, 4) : undefined,
      imdbRating: r.vote_average ? r.vote_average.toFixed(1) : undefined,
    };
  };
  const items = (res?.results ?? [])
    .filter((r) => r.poster_path)
    .map((r) => toPreview(r, type === 'series' ? 'series' : 'movie'));
  if (items.length > 0) {
    await setCachedJson(c.env, cacheKeyKids, items, 21600);
  }
  return c.json({
    items,
    type,
    page,
    hasMore: items.length > 0 && page < 20,
    configured: true,
    source: 'tmdb',
  });
});

tmdbRoutes.get('/tmdb/discover', async (c) => {
  const categoryId = (c.req.query('category') || 'action').trim();
  const typeParam = (c.req.query('type') || 'all').trim().toLowerCase();
  const kids = c.req.query('kids') === '1';
  const page = Math.min(20, Math.max(1, Number(c.req.query('page') || 1) || 1));

  const cat = getGenreCategoryById(categoryId);
  if (!cat) {
    return c.json({ items: [], category: categoryId, error: 'Unknown category' }, 400);
  }

  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    return c.json({ items: [], category: cat.id, configured: false });
  }

  const normType =
    typeParam === 'movie'
      ? 'movie'
      : typeParam === 'tv' || typeParam === 'series'
        ? 'series'
        : 'all';

  const cacheKey = `tmdb_discover:${kids ? 'kids:' : ''}${cat.id}:${normType}:${page}`;
  const cached = await getCachedJson<StremioMetaPreview[]>(c.env, cacheKey);
  if (cached) {
    return c.json({
      items: cached,
      category: cat.id,
      page,
      hasMore: cached.length > 0 && page < 20,
      configured: true,
      source: 'kv-cache',
    });
  }

  interface DiscoverRow {
    id: number;
    title?: string;
    name?: string;
    poster_path?: string;
    backdrop_path?: string;
    overview?: string;
    release_date?: string;
    first_air_date?: string;
    vote_average?: number;
  }

  const keywordIds = cat.tmdbKeywordIds?.length
    ? cat.tmdbKeywordIds
    : cat.tmdbKeywordId
      ? [cat.tmdbKeywordId]
      : [];
  const wantMovie =
    (normType === 'all' || normType === 'movie') &&
    (Boolean(cat.tmdbMovieGenreId) || keywordIds.length > 0);
  const wantTv =
    (normType === 'all' || normType === 'series') &&
    (Boolean(cat.tmdbTvGenreId) || keywordIds.length > 0) &&
    cat.mediaScope !== 'movie';

  const buildPath = (kind: 'movie' | 'tv', genreId?: number) => {
    const params = new URLSearchParams({
      sort_by: 'popularity.desc',
      // Themed categories default to lower vote threshold so older/niche holiday films surface.
      'vote_count.gte': String(cat.tmdbMinVoteCount ?? (cat.kind === 'theme' ? 5 : 15)),
      include_adult: 'false',
      page: String(page),
    });
    if (kids) {
      params.set('certification_country', 'US');
      params.set('certification.lte', 'PG');
      params.set('without_genres', '27,53,80,10752');
    }
    if (genreId) {
      params.set('with_genres', String(genreId));
    }
    if (keywordIds.length > 0) {
      // TMDB with_keywords uses comma-separated AND matching for movie/tv discover; use
      // the primary keyword alone for multi-keyword themes to avoid over-restricting results.
      params.set('with_keywords', String(keywordIds[0]));
    }
    return `/discover/${kind}?${params.toString()}`;
  };

  const [movieRes, tvRes] = await Promise.all([
    wantMovie && (Boolean(cat.tmdbMovieGenreId) || keywordIds.length > 0)
      ? tmdbFetch<{ results?: DiscoverRow[] }>(
          c.env,
          buildPath('movie', cat.tmdbMovieGenreId),
          overrideKey,
        )
      : Promise.resolve(null),
    wantTv && (Boolean(cat.tmdbTvGenreId) || keywordIds.length > 0)
      ? tmdbFetch<{ results?: DiscoverRow[] }>(
          c.env,
          buildPath('tv', cat.tmdbTvGenreId),
          overrideKey,
        )
      : Promise.resolve(null),
  ]);

  const toPreview = (r: DiscoverRow, mediaType: 'movie' | 'series'): StremioMetaPreview => {
    const dateStr = r.release_date || r.first_air_date || '';
    return {
      id: `tmdb:${r.id}`,
      tmdbId: r.id,
      type: mediaType,
      name: r.title || r.name || 'Untitled',
      poster: tmdbImage(r.poster_path, 'w500'),
      background: tmdbImage(r.backdrop_path, 'w1280'),
      description: r.overview || undefined,
      releaseInfo: dateStr ? dateStr.slice(0, 4) : undefined,
      imdbRating: r.vote_average ? r.vote_average.toFixed(1) : undefined,
      genres: [cat.label],
    };
  };

  const movieItems = (movieRes?.results ?? [])
    .filter((r) => r.poster_path)
    .map((r) => toPreview(r, 'movie'));
  const tvItems = (tvRes?.results ?? [])
    .filter((r) => r.poster_path)
    .map((r) => toPreview(r, 'series'));

  const combined: StremioMetaPreview[] = [];
  const maxLen = Math.max(movieItems.length, tvItems.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < movieItems.length) combined.push(movieItems[i]);
    if (i < tvItems.length) combined.push(tvItems[i]);
  }

  const items = combined.slice(0, 24);
  if (items.length > 0) {
    await setCachedJson(c.env, cacheKey, items, 21600);
  }

  return c.json({
    items,
    category: cat.id,
    page,
    hasMore: items.length > 0 && page < 20,
    configured: true,
    source: 'tmdb',
  });
});

interface TmdbDiscoverRow {
  id: number;
  title?: string;
  name?: string;
  poster_path?: string;
  backdrop_path?: string;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  vote_count?: number;
}

interface TmdbWatchProviderRow {
  provider_id: number;
  provider_name: string;
  display_priority?: number;
}

function normalizeProviderName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[®™]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*\+\s*/g, '+')
    .trim();
}

function matchWatchProvider(
  service: StreamingServiceCatalog,
  providers: TmdbWatchProviderRow[],
): TmdbWatchProviderRow | undefined {
  const aliases = service.aliases.map(normalizeProviderName);
  let best: { row: TmdbWatchProviderRow; score: number } | undefined;
  for (const row of providers) {
    const name = normalizeProviderName(row.provider_name);
    for (let ai = 0; ai < aliases.length; ai++) {
      const alias = aliases[ai];
      if (!alias) continue;
      let score = -1;
      if (name === alias) {
        score = 1000 - ai * 10;
      } else if (
        name.startsWith(alias) &&
        /^[\s\-:(]|with\b/.test(name.slice(alias.length))
      ) {
        score = 500 - ai * 10 - name.length;
      }
      if (score > (best?.score ?? -1)) {
        best = { row, score };
      }
    }
  }
  return best?.row;
}

async function fetchWatchProvidersForRegion(
  env: WorkerEnv,
  region: string,
  overrideKey?: string,
): Promise<TmdbWatchProviderRow[]> {
  const cacheKey = `tmdb_watch_providers:v1:${region}`;
  const cached = await getCachedJson<TmdbWatchProviderRow[]>(env, cacheKey);
  if (Array.isArray(cached) && cached.length > 0) return cached;

  const query = new URLSearchParams({ watch_region: region }).toString();
  const [movieRes, tvRes] = await Promise.all([
    tmdbFetch<{ results?: TmdbWatchProviderRow[] }>(
      env,
      `/watch/providers/movie?${query}`,
      overrideKey,
    ),
    tmdbFetch<{ results?: TmdbWatchProviderRow[] }>(
      env,
      `/watch/providers/tv?${query}`,
      overrideKey,
    ),
  ]);

  const map = new Map<number, TmdbWatchProviderRow>();
  for (const row of [...(movieRes?.results ?? []), ...(tvRes?.results ?? [])]) {
    if (!row || typeof row.provider_id !== 'number' || !row.provider_name) continue;
    if (!map.has(row.provider_id)) map.set(row.provider_id, row);
  }
  const list = [...map.values()];
  if (list.length > 0) {
    await setCachedJson(env, cacheKey, list, 86400);
  }
  return list;
}

const MAX_STREAMING_SERVICES_PER_REQUEST = 18;

tmdbRoutes.get('/tmdb/streaming-shelves', async (c) => {
  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    return c.json({ shelves: [], configured: false });
  }

  const rawRegion = (c.req.query('region') || 'US').trim().toUpperCase();
  const region = /^[A-Z]{2}$/.test(rawRegion) ? rawRegion : 'US';
  const kids = c.req.query('kids') === '1';
  // Exclusive mode (default): a title only appears under the single service that
  // carries it, so catalogs surface true exclusives such as Peacock's "Dig".
  const exclusive = c.req.query('exclusive') !== '0';
  const page = Math.min(20, Math.max(1, Number(c.req.query('page') || 1) || 1));
  const requestedIds = (c.req.query('services') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const services = (
    requestedIds.length > 0
      ? requestedIds
          .map((id) => STREAMING_SERVICE_CATALOGS.find((s) => s.id === id))
          .filter((s): s is StreamingServiceCatalog => Boolean(s))
      : STREAMING_SERVICE_CATALOGS.filter((s) => s.defaultEnabled)
  )
    .filter((s, idx, arr) => arr.findIndex((x) => x.id === s.id) === idx)
    .slice(0, MAX_STREAMING_SERVICES_PER_REQUEST);

  if (services.length === 0) {
    return c.json({ shelves: [], configured: true, region, page });
  }

  const providers = await fetchWatchProvidersForRegion(c.env, region, overrideKey);
  if (providers.length === 0) {
    return c.json({ shelves: [], configured: true, region, page });
  }

  const resolveProvider = (service: StreamingServiceCatalog) =>
    matchWatchProvider(service, providers);

  const loadServicePage = async (
    service: StreamingServiceCatalog,
    providerId: number,
  ): Promise<{ items: StremioMetaPreview[]; hasMore: boolean }> => {
    const cacheKey = `tmdb_streaming_shelf:${kids ? 'v4' : 'v3'}:${service.id}:${region}:${kids ? 'kids' : 'std'}:${providerId}:p${page}`;
    const cached = await getCachedJson<{ items: StremioMetaPreview[]; hasMore: boolean }>(
      c.env,
      cacheKey,
    );
    if (cached && Array.isArray(cached.items) && cached.items.length > 0) {
      return { items: cached.items, hasMore: Boolean(cached.hasMore) };
    }

    const baseParams: Record<string, string> = {
      sort_by: 'popularity.desc',
      'vote_count.gte': '15',
      include_adult: 'false',
      page: String(page),
      watch_region: region,
      with_watch_providers: String(providerId),
      with_watch_monetization_types: service.monetization === 'free' ? 'free|ads' : 'flatrate',
    };
    const movieParams: Record<string, string> = { ...baseParams };
    const tvParams: Record<string, string> = { ...baseParams };
    if (kids) {
      movieParams.certification_country = 'US';
      movieParams['certification.lte'] = 'PG';
      movieParams.without_genres = '27,53,80,10752';
      tvParams.with_genres = '10762|16|10751';
      tvParams.without_genres = '27,53,80,10752,10768';
    }

    const [movieRes, tvRes] = await Promise.all([
      fetchDiscoverCatalogPage(c.env, 'movie', movieParams, 'movie', overrideKey),
      fetchDiscoverCatalogPage(c.env, 'tv', tvParams, 'series', overrideKey),
    ]);
    const items = interleaveByRank(movieRes.items, tvRes.items);
    const hasMore = movieRes.hasMore || tvRes.hasMore;
    if (items.length > 0) {
      await setCachedJson(c.env, cacheKey, { items, hasMore }, 21600);
    }
    return { items, hasMore };
  };

  // Fetch every enabled service's page first so exclusivity can be computed across them.
  const loaded = await Promise.all(
    services.map(async (service) => {
      const provider = resolveProvider(service);
      if (!provider) return null;
      const pageData = await loadServicePage(service, provider.provider_id);
      return { service, providerId: provider.provider_id, ...pageData };
    }),
  );

  const available = loaded.filter(
    (l): l is NonNullable<typeof l> => l !== null && l.items.length > 0,
  );

  // `${type}:${id}` -> service ids carrying it on this page. The type prefix matters
  // because TMDB movie and TV ids are separate namespaces.
  const titleKey = (item: StremioMetaPreview) => `${item.type}:${item.id}`;
  const ownersByTitle = new Map<string, Set<string>>();
  if (exclusive) {
    for (const entry of available) {
      for (const item of entry.items) {
        const key = titleKey(item);
        const owners = ownersByTitle.get(key) ?? new Set<string>();
        owners.add(entry.service.id);
        ownersByTitle.set(key, owners);
      }
    }
  }

  const shelves: StreamingServiceShelf[] = available.map((entry) => {
    const items = exclusive
      ? entry.items.filter((item) => ownersByTitle.get(titleKey(item))?.size === 1)
      : entry.items;
    return {
      serviceId: entry.service.id,
      name: entry.service.name,
      shortName: entry.service.shortName ?? entry.service.name,
      color: entry.service.color,
      region,
      providerId: entry.providerId,
      page,
      hasMore: entry.hasMore,
      items,
    };
  });

  return c.json({
    shelves: shelves.filter((s) => s.items.length > 0),
    configured: true,
    region,
    page,
    exclusive,
    source: 'tmdb',
  });
});

const MAX_STUDIOS_PER_REQUEST = 24;

tmdbRoutes.get('/tmdb/studio-shelves', async (c) => {
  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    return c.json({ shelves: [], configured: false });
  }

  const kids = c.req.query('kids') === '1';
  const page = Math.min(20, Math.max(1, Number(c.req.query('page') || 1) || 1));
  const requestedIds = (c.req.query('studios') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const studios = (
    requestedIds.length > 0
      ? requestedIds
          .map((id) => STUDIO_CATALOGS.find((s) => s.id === id))
          .filter((s): s is StudioCatalog => Boolean(s))
      : STUDIO_CATALOGS.filter((s) => s.defaultEnabled)
  )
    .filter((s, idx, arr) => arr.findIndex((x) => x.id === s.id) === idx)
    .slice(0, MAX_STUDIOS_PER_REQUEST);

  if (studios.length === 0) {
    return c.json({ shelves: [], configured: true, page });
  }

  const shelves = await Promise.all(
    studios.map(async (studio): Promise<StudioCatalogShelf | null> => {
      const cacheKey = `tmdb_studio_shelf:${kids ? 'v3' : 'v2'}:${studio.id}:${kids ? 'kids' : 'std'}:p${page}`;
      const cached = await getCachedJson<{
        items: StremioMetaPreview[];
        hasMore: boolean;
      }>(c.env, cacheKey);
      let items: StremioMetaPreview[];
      let hasMore: boolean;

      if (cached && Array.isArray(cached.items) && cached.items.length > 0) {
        items = cached.items;
        hasMore = Boolean(cached.hasMore);
      } else {
        const movieParams: Record<string, string> = {
          sort_by: 'popularity.desc',
          'vote_count.gte': '10',
          include_adult: 'false',
          page: String(page),
          with_companies: studio.tmdbCompanyIds.join('|'),
        };
        const tvParams: Record<string, string> = {
          ...movieParams,
        };
        if (studio.tmdbNetworkIds?.length) {
          delete tvParams.with_companies;
          tvParams.with_networks = studio.tmdbNetworkIds.join('|');
        }
        if (kids) {
          movieParams.certification_country = 'US';
          movieParams['certification.lte'] = 'PG';
          movieParams.without_genres = '27,53,80,10752';
          tvParams.with_genres = '10762|16|10751';
          tvParams.without_genres = '27,53,80,10752,10768';
        }

        const [movieRes, tvRes] = await Promise.all([
          fetchDiscoverCatalogPage(c.env, 'movie', movieParams, 'movie', overrideKey),
          fetchDiscoverCatalogPage(c.env, 'tv', tvParams, 'series', overrideKey),
        ]);
        items = interleaveByRank(movieRes.items, tvRes.items);
        hasMore = movieRes.hasMore || tvRes.hasMore;
        if (items.length > 0) {
          await setCachedJson(c.env, cacheKey, { items, hasMore }, 21600);
        }
      }

      if (items.length === 0) return null;
      return {
        studioId: studio.id,
        name: studio.name,
        shortName: studio.shortName ?? studio.name,
        color: studio.color,
        page,
        hasMore,
        items,
      };
    }),
  );

  return c.json({
    shelves: shelves.filter((s): s is StudioCatalogShelf => s !== null),
    configured: true,
    page,
    source: 'tmdb',
  });
});

tmdbRoutes.get('/tmdb/kids-catalogs', async (c) => {
  const overrideKey = c.req.header('X-TMDB-Key')?.trim() || undefined;
  if (!overrideKey && !c.env.TMDB_API_KEY) {
    return c.json({ shelves: [], configured: false });
  }

  const shelfId = (c.req.query('shelf') || '').trim();
  const page = Math.min(20, Math.max(1, Number(c.req.query('page') || 1) || 1));
  const cacheKey =
    !shelfId && page === 1
      ? 'tmdb_kids_catalogs_v1'
      : `tmdb_kids_catalogs_v1:${shelfId || 'all'}:p${page}`;

  const cached = await getCachedJson<KidsCatalogShelf[]>(c.env, cacheKey);
  if (cached && cached.length > 0) {
    return c.json({
      shelves: cached.map((s) => ({
        ...s,
        hasMore: s.hasMore ?? (s.items.length > 0 && page < 20),
      })),
      configured: true,
      page,
      source: 'kv-cache',
    });
  }

  const targetDefs = shelfId
    ? KIDS_SHELF_DEFS.filter((d) => d.id === shelfId)
    : KIDS_SHELF_DEFS;
  if (targetDefs.length === 0) {
    return c.json({ shelves: [], configured: true, page, error: 'Unknown kids shelf' }, 400);
  }

  interface DiscoverRow {
    id: number;
    title?: string;
    name?: string;
    poster_path?: string;
    backdrop_path?: string;
    overview?: string;
    release_date?: string;
    first_air_date?: string;
    vote_average?: number;
  }

  const toPreview = (r: DiscoverRow, mediaType: 'movie' | 'series'): StremioMetaPreview => {
    const dateStr = r.release_date || r.first_air_date || '';
    return {
      id: `tmdb:${r.id}`,
      tmdbId: r.id,
      type: mediaType,
      name: r.title || r.name || 'Untitled',
      poster: tmdbImage(r.poster_path, 'w500'),
      background: tmdbImage(r.backdrop_path, 'w1280'),
      description: r.overview || undefined,
      releaseInfo: dateStr ? dateStr.slice(0, 4) : undefined,
      imdbRating: r.vote_average ? r.vote_average.toFixed(1) : undefined,
      genres: ['Family'],
    };
  };

  const shelves: KidsCatalogShelf[] = [];
  await Promise.allSettled(
    targetDefs.map(async (def) => {
      const requests: Array<Promise<StremioMetaPreview[]>> = [];
      if (def.mediaType === 'movie' || def.mediaType === 'both') {
        const params = new URLSearchParams({
          sort_by: def.sortBy || 'popularity.desc',
          include_adult: 'false',
          certification_country: 'US',
          'certification.lte': 'PG',
          without_genres: '27,53,80,10752',
          'vote_count.gte': String(def.minVoteCount ?? 20),
          page: String(page),
        });
        if (def.movieGenres) params.set('with_genres', def.movieGenres);
        if (def.movieCompanies) params.set('with_companies', def.movieCompanies);
        requests.push(
          tmdbFetch<{ results?: DiscoverRow[] }>(
            c.env,
            `/discover/movie?${params.toString()}`,
            overrideKey,
          ).then((res) =>
            (res?.results ?? []).filter((r) => r.poster_path).map((r) => toPreview(r, 'movie')),
          ),
        );
      }
      if (def.mediaType === 'tv' || def.mediaType === 'both') {
        const params = new URLSearchParams({
          sort_by: def.sortBy || 'popularity.desc',
          include_adult: 'false',
          without_genres: '27,53,80,10752,10768',
          'vote_count.gte': String(def.minVoteCount ?? 10),
          page: String(page),
        });
        if (def.tvGenres) params.set('with_genres', def.tvGenres);
        if (def.tvNetworks) params.set('with_networks', def.tvNetworks);
        requests.push(
          tmdbFetch<{ results?: DiscoverRow[] }>(
            c.env,
            `/discover/tv?${params.toString()}`,
            overrideKey,
          ).then((res) =>
            (res?.results ?? []).filter((r) => r.poster_path).map((r) => toPreview(r, 'series')),
          ),
        );
      }

      const settled = await Promise.all(requests);
      const merged: StremioMetaPreview[] = [];
      const maxLen = Math.max(0, ...settled.map((list) => list.length));
      for (let i = 0; i < maxLen; i++) {
        for (const list of settled) {
          if (i < list.length) merged.push(list[i]);
        }
      }
      const unique = merged.filter(
        (item, idx, arr) => arr.findIndex((o) => o.id === item.id) === idx,
      );
      if (unique.length > 0) {
        shelves.push({
          id: def.id,
          title: def.title,
          subtitle: def.subtitle,
          items: unique.slice(0, 18),
          hasMore: unique.length > 0 && page < 20,
        });
      }
    }),
  );

  // Preserve curated shelf order from KIDS_SHELF_DEFS
  const order = new Map(KIDS_SHELF_DEFS.map((d, i) => [d.id, i]));
  shelves.sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));

  if (shelves.length > 0) {
    await setCachedJson(c.env, cacheKey, shelves, 21600);
  }
  return c.json({ shelves, configured: true, page, source: 'tmdb' });
});
