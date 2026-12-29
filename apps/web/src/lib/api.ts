import {
  isBelow720pStream,
  isBlockedDrmOrDashStream,
  isSportsPlaceholderOrNonStream,
  normalizeManifestUrl,
  optimizeTitle,
  type ActorProfile,
  type AppUpdateManifest,
  type ByokBackendConfig,
  type CastMember,
  type DebridConfig,
  type EncryptedQrAuthBlob,
  type EpgProgram,
  type ExternalSubtitleTrack,
  type InstalledAddon,
  type KidsCatalogShelf,
  type M3UChannel,
  type M3UPlaylistConfig,
  type MatchedSportStream,
  type MediaSegments,
  type PublicIptvPreset,
  type RecommendationsRequest,
  type RecommendationsResponse,
  type ResolvedStream,
  type ScannedSportsAddonSummary,
  type SportKey,
  type SportLeague,
  type SportMatch,
  type SportMatchSummary,
  type SportsAddonCatalogGroup,
  type SportsAddonPreset,
  type StreamProbeResult,
  type StreamingServiceShelf,
  type StudioCatalogShelf,
  type StremioCatalogRef,
  type StremioManifest,
  type StremioMeta,
  type StremioMetaPreview,
  type StremioStream,
  type TasteSeedTitle,
  type TitleOptimizerConfig,
  type TmdbSeasonDetails,
  type TmdbTitleDetails,
  type TransferImportCandidate,
  type WeTubeStreamResponse,
  type WeTubeVideo,
  type WorkedWithCoStar,
  type XRayResponse,
  type XtreamSeriesSeason,
  type XtreamVodCategory,
  type XtreamVodItem,
} from '@normandy/shared';

export const DEFAULT_WORKER_BASE = (
  (import.meta.env.VITE_WORKER_URL as string | undefined) || 'http://127.0.0.1:8787'
).replace(/\/+$/, '');

let runtimeByokOverride: Partial<ByokBackendConfig> | null = null;

export function setRuntimeByokConfig(byok: Partial<ByokBackendConfig> | null): void {
  runtimeByokOverride = byok ? { ...byok } : null;
}

function readStoredByok(): Partial<ByokBackendConfig> {
  let stored: Partial<ByokBackendConfig> = {};
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem('normandy-tv-storage-v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { state?: { byok?: Partial<ByokBackendConfig> } };
        stored = parsed.state?.byok ?? {};
      }
    }
  } catch {
    stored = {};
  }
  return runtimeByokOverride ? { ...stored, ...runtimeByokOverride } : stored;
}

export function getWorkerBase(): string {
  const custom = readStoredByok().customWorkerUrl?.trim();
  if (custom && /^https?:\/\//i.test(custom)) {
    return custom.replace(/\/+$/, '');
  }
  return DEFAULT_WORKER_BASE;
}

export function isWorkerUnconfigured(): boolean {
  if (typeof window === 'undefined') return false;
  const base = getWorkerBase();
  let isLocalTarget = false;
  try {
    const h = new URL(base).hostname.toLowerCase();
    isLocalTarget = h === 'localhost' || h === '127.0.0.1';
  } catch {
    return true;
  }
  if (!isLocalTarget) return false;

  const isCapNative = Boolean(
    (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.(),
  );
  if (isCapNative) return true;

  const pageHost = (window.location.hostname || '').toLowerCase();
  return Boolean(
    pageHost &&
      pageHost !== 'localhost' &&
      pageHost !== '127.0.0.1' &&
      window.location.protocol === 'https:',
  );
}

export const WORKER_BASE = DEFAULT_WORKER_BASE;

function sanitizeKey(raw?: string): string {
  return (raw ?? '').trim().replace(/^['"]+|['"]+$/g, '');
}

export interface DesktopMpvTrack {
  id: string;
  label: string;
  lang?: string;
  codec?: string;
  selected?: boolean;
}

export interface DesktopMpvBridge {
  available: boolean;
  embedded?: boolean;
  play: (opts: {
    url: string;
    title?: string;
    startSec?: number;
    audioLang?: string;
    volume?: number;
    muted?: boolean;
    speed?: number;
    aspectMode?: 'contain' | 'cover' | 'fill';
  }) => Promise<{ ok: boolean; error?: string }>;
  pause?: () => Promise<{ ok: boolean }>;
  resume?: () => Promise<{ ok: boolean }>;
  seek?: (sec: number) => Promise<{ ok: boolean }>;
  setVolume?: (volume: number) => Promise<{ ok: boolean }>;
  setMuted?: (muted: boolean) => Promise<{ ok: boolean }>;
  setSpeed?: (speed: number) => Promise<{ ok: boolean }>;
  setAspectMode?: (mode: 'contain' | 'cover' | 'fill') => Promise<{ ok: boolean }>;
  setAudioTrack?: (id: string) => Promise<{ ok: boolean }>;
  setSubtitleTrack?: (id: string) => Promise<{ ok: boolean }>;
  addExternalSubtitle?: (url: string) => Promise<{ ok: boolean }>;
  setSubtitleDelay?: (sec: number) => Promise<{ ok: boolean }>;
  stop: () => Promise<{ ok: boolean }>;
  getStatus: () => Promise<{
    active: boolean;
    positionSec: number;
    durationSec: number;
    paused: boolean;
    buffering?: boolean;
    volume?: number;
    muted?: boolean;
    audioTracks?: DesktopMpvTrack[];
    subtitleTracks?: DesktopMpvTrack[];
  }>;
  captureFrame: () => Promise<{ ok: boolean; base64?: string; error?: string }>;
}

export interface DesktopBridgeInfo {
  isDesktop?: boolean;
  embeddedMpv?: boolean;
  transmuxUrl?: string;
  version?: string;
  buildNumber?: number;
  platform?: string;
  window?: {
    toggleFullscreen: () => Promise<{ fullscreen: boolean }>;
    isFullscreen: () => Promise<boolean>;
  };
  updater?: {
    getInfo: () => Promise<{
      version: string;
      buildNumber: number;
      platform: string;
      exePath?: string;
      canSelfUpdate: boolean;
    }>;
    install: (opts: {
      url: string;
      fileName?: string;
      sha256?: string;
    }) => Promise<{ ok: boolean; error?: string }>;
  };
  mpv?: DesktopMpvBridge;
}

export function getDesktopBridgeInfo(): DesktopBridgeInfo | null {
  if (typeof window === 'undefined') return null;
  const info = (window as Window & { __CITADEL_DESKTOP__?: DesktopBridgeInfo }).__CITADEL_DESKTOP__;
  if (info && (info.isDesktop || info.embeddedMpv || info.transmuxUrl)) {
    return info;
  }
  return null;
}

export function isEmbeddedMpvShell(): boolean {
  const info = getDesktopBridgeInfo();
  return Boolean(info?.embeddedMpv && info?.mpv?.available);
}

export function getByokHeaders(override?: Partial<ByokBackendConfig>): Record<string, string> {
  const byok = { ...readStoredByok(), ...(override ?? {}) };
  const headers: Record<string, string> = {};
  const tmdbKey = sanitizeKey(byok.tmdbApiKey);
  if (tmdbKey) headers['X-TMDB-Key'] = tmdbKey;
  headers['X-Vision-Provider'] = byok.visionProvider || 'auto';
  const geminiKey = sanitizeKey(byok.geminiApiKey);
  if (geminiKey) headers['X-Gemini-Key'] = geminiKey;
  const groqKey = sanitizeKey(byok.groqApiKey);
  if (groqKey) headers['X-Groq-Key'] = groqKey;
  if (byok.customAiBaseUrl?.trim()) headers['X-Custom-AI-Url'] = byok.customAiBaseUrl.trim();
  const customKey = sanitizeKey(byok.customAiApiKey);
  if (customKey) headers['X-Custom-AI-Key'] = customKey;
  if (byok.customAiModel?.trim()) headers['X-Custom-AI-Model'] = byok.customAiModel.trim();
  return headers;
}

export function buildProxyStreamUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  const base = getWorkerBase();
  if (rawUrl.startsWith(base) || rawUrl.startsWith('blob:') || rawUrl.startsWith('data:')) {
    return rawUrl;
  }
  return `${base}/api/proxy?url=${encodeURIComponent(rawUrl)}`;
}

export async function resolveStreamUrlForWeb(rawUrl: string): Promise<{
  playableUrl: string;
  resolvedUrl: string;
  corsAllowed: boolean;
  usedProxy: boolean;
  contentType?: string;
  status?: number;
}> {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return { playableUrl: rawUrl, resolvedUrl: rawUrl, corsAllowed: true, usedProxy: false };
  }
  const base = getWorkerBase();
  if (rawUrl.startsWith(base)) {
    return { playableUrl: rawUrl, resolvedUrl: rawUrl, corsAllowed: true, usedProxy: true };
  }
  try {
    const res = await fetch(
      `${base}/api/proxy/resolve?url=${encodeURIComponent(rawUrl)}`,
      { signal: AbortSignal.timeout(6500) },
    );
    if (res.ok) {
      const data = (await res.json()) as {
        ok?: boolean;
        status?: number;
        resolvedUrl?: string;
        corsAllowed?: boolean;
        contentType?: string;
      };
      if (data.ok === false) {
        return {
          playableUrl: rawUrl,
          resolvedUrl: rawUrl,
          corsAllowed: false,
          usedProxy: false,
          contentType: data.contentType,
          status: data.status,
        };
      }
      const resolvedUrl = data.resolvedUrl || rawUrl;
      if (data.corsAllowed === true) {
        return {
          playableUrl: resolvedUrl,
          resolvedUrl,
          corsAllowed: true,
          usedProxy: false,
          contentType: data.contentType,
          status: data.status,
        };
      }
      return {
        playableUrl: buildProxyStreamUrl(resolvedUrl),
        resolvedUrl,
        corsAllowed: false,
        usedProxy: true,
        contentType: data.contentType,
        status: data.status,
      };
    }
  } catch {
    // Fall back to proxy URL
  }
  return {
    playableUrl: buildProxyStreamUrl(rawUrl),
    resolvedUrl: rawUrl,
    corsAllowed: false,
    usedProxy: true,
  };
}

async function getJson<T>(
  path: string,
  headers?: Record<string, string>,
  options?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<T> {
  const res = await fetch(`${getWorkerBase()}${path}`, {
    method: 'GET',
    headers: { ...getByokHeaders(), ...headers },
    signal: options?.signal ?? (options?.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined),
  });
  if (!res.ok) {
    throw new Error(`Worker HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function postJson<T>(
  path: string,
  body: unknown,
  headers?: Record<string, string>,
  options?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<T> {
  const res = await fetch(`${getWorkerBase()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getByokHeaders(), ...headers },
    body: JSON.stringify(body),
    signal: options?.signal ?? (options?.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined),
  });
  if (!res.ok) {
    throw new Error(`Worker HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function fetchAddonManifest(manifestUrl: string): Promise<StremioManifest> {
  const normalized = normalizeManifestUrl(manifestUrl);
  try {
    const res = await postJson<{ manifest: StremioManifest }>('/api/addons/manifest', {
      manifestUrl: normalized,
    });
    if (res.manifest?.id) return res.manifest;
  } catch {
    // Fall back to direct browser fetch when an addon blocks Cloudflare Worker egress IPs (e.g. HTTP 403).
  }
  const directRes = await fetch(normalized, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(9000),
  });
  if (!directRes.ok) {
    throw new Error(`Addon responded with HTTP ${directRes.status}`);
  }
  const manifest = (await directRes.json()) as StremioManifest;
  if (!manifest?.id || !manifest?.name || !Array.isArray(manifest.resources)) {
    throw new Error('Invalid Stremio manifest structure');
  }
  return manifest;
}

export async function fetchAddonCatalog(
  manifestUrl: string,
  type: string,
  catalogId: string,
  optimizerConfig: TitleOptimizerConfig,
  search?: string,
  extra?: Record<string, string>,
): Promise<StremioMetaPreview[]> {
  const res = await postJson<{ metas: StremioMetaPreview[] }>('/api/addons/catalog', {
    manifestUrl,
    type,
    catalogId,
    search,
    extra,
    optimizerConfig,
  });
  return res.metas ?? [];
}

export async function fetchAddonMeta(
  manifestUrl: string,
  type: string,
  id: string,
): Promise<StremioMeta | null> {
  const res = await postJson<{ meta: StremioMeta | null }>('/api/addons/meta', {
    manifestUrl,
    type,
    id,
  });
  return res.meta ?? null;
}

const streamResultCache = new Map<string, { expiresAt: number; streams: ResolvedStream[] }>();
const STREAM_CACHE_TTL_MS = 90_000;

export async function fetchStreamsForTitle(
  addons: InstalledAddon[],
  type: string,
  id: string,
  optimizerConfig: TitleOptimizerConfig,
  meta?: { title?: string; releaseYear?: string | number },
): Promise<ResolvedStream[]> {
  const enabledUrls = addons
    .filter((a) => a.enabled)
    .map((a) => a.manifestUrl)
    .sort()
    .join(',');
  const cleanTitle = meta?.title?.trim() ?? '';
  const releaseYear =
    type === 'movie' && meta?.releaseYear !== undefined && meta?.releaseYear !== null
      ? String(meta.releaseYear).trim()
      : undefined;
  const cacheKey = `${type}|${id}|${cleanTitle}|${releaseYear ?? ''}|${enabledUrls}`;
  const hit = streamResultCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.streams;
  }

  const res = await postJson<{ streams: ResolvedStream[] }>('/api/addons/streams', {
    addons,
    type,
    id,
    title: cleanTitle || undefined,
    releaseYear: releaseYear || undefined,
    optimizerConfig,
  });
  const streams = (res.streams ?? []).filter(
    (s) =>
      !isBlockedDrmOrDashStream({
        url: s.url,
        title: s.cleanTitle || s.rawTitle,
        description: s.subtitle,
      }),
  );
  if (streams.length > 0) {
    if (streamResultCache.size >= 30) {
      const oldestKey = streamResultCache.keys().next().value;
      if (oldestKey) streamResultCache.delete(oldestKey);
    }
    streamResultCache.set(cacheKey, {
      expiresAt: Date.now() + STREAM_CACHE_TTL_MS,
      streams,
    });
  }
  return streams;
}

export async function verifyDebridKey(
  provider: DebridConfig['provider'],
  apiKey: string,
): Promise<{ valid: boolean; username?: string; expiresAt?: string; error?: string }> {
  return postJson('/api/debrid/verify', { provider, apiKey });
}

export async function resolveDebridStream(
  debrid: DebridConfig,
  stream: ResolvedStream,
): Promise<string | null> {
  const headers: Record<string, string> = {};
  if (debrid.provider === 'real-debrid') headers['X-RD-Token'] = debrid.apiKey;
  else headers['X-TorBox-Token'] = debrid.apiKey;

  const res = await postJson<{ url?: string }>(
    '/api/debrid/resolve',
    {
      provider: debrid.provider,
      infoHash: stream.infoHash,
      link: stream.url,
      fileIdx: stream.fileIdx,
    },
    headers,
  );
  return res.url ?? null;
}

const actorProfileCache = new Map<string, { expiresAt: number; actor: ActorProfile }>();
const actorCoStarsCache = new Map<string, { expiresAt: number; coStars: WorkedWithCoStar[] }>();
const ACTOR_CACHE_TTL_MS = 10 * 60_000;

export async function fetchActorProfile(actorId: number): Promise<ActorProfile | null> {
  if (!Number.isFinite(actorId) || actorId <= 0) return null;
  const cacheKey = `${actorId}|${JSON.stringify(getByokHeaders())}`;
  const hit = actorProfileCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.actor;
  const res = await fetch(`${getWorkerBase()}/api/actors/${actorId}`, {
    headers: getByokHeaders(),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { actor?: ActorProfile | null };
  if (data.actor) {
    if (actorProfileCache.size >= 60) {
      const oldest = actorProfileCache.keys().next().value;
      if (oldest) actorProfileCache.delete(oldest);
    }
    actorProfileCache.set(cacheKey, {
      expiresAt: Date.now() + ACTOR_CACHE_TTL_MS,
      actor: data.actor,
    });
  }
  return data.actor ?? null;
}

export async function fetchActorWorkedWith(actorId: number): Promise<WorkedWithCoStar[]> {
  if (!Number.isFinite(actorId) || actorId <= 0) return [];
  const cacheKey = `${actorId}|${JSON.stringify(getByokHeaders())}`;
  const hit = actorCoStarsCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.coStars;
  const res = await fetch(`${getWorkerBase()}/api/actors/${actorId}/worked-with`, {
    headers: getByokHeaders(),
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { coStars?: WorkedWithCoStar[] };
  const coStars = data.coStars ?? [];
  if (coStars.length > 0) {
    if (actorCoStarsCache.size >= 40) {
      const oldest = actorCoStarsCache.keys().next().value;
      if (oldest) actorCoStarsCache.delete(oldest);
    }
    actorCoStarsCache.set(cacheKey, {
      expiresAt: Date.now() + ACTOR_CACHE_TTL_MS,
      coStars,
    });
  }
  return coStars;
}

export async function fetchTitleCredits(type: string, id: string): Promise<CastMember[]> {
  const res = await fetch(
    `${getWorkerBase()}/api/title/${encodeURIComponent(type)}/${encodeURIComponent(id)}/credits`,
    { headers: getByokHeaders(), signal: AbortSignal.timeout(5000) },
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { cast?: CastMember[] };
  return data.cast ?? [];
}

const segmentsResultCache = new Map<string, MediaSegments | null>();

export async function fetchMediaSegments(params: {
  id: string;
  type: 'movie' | 'series';
  season?: number;
  episode?: number;
}): Promise<MediaSegments | null> {
  const key = `${params.type}|${params.id}|${params.season ?? 0}|${params.episode ?? 0}`;
  if (segmentsResultCache.has(key)) {
    return segmentsResultCache.get(key) ?? null;
  }
  try {
    const qs = new URLSearchParams({
      id: params.id,
      type: params.type,
    });
    if (params.season !== undefined) qs.set('season', String(params.season));
    if (params.episode !== undefined) qs.set('episode', String(params.episode));
    const res = await fetch(`${getWorkerBase()}/api/segments?${qs.toString()}`, {
      headers: getByokHeaders(),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as MediaSegments;
    segmentsResultCache.set(key, data);
    return data;
  } catch {
    return null;
  }
}

export async function fetchTitleDetails(
  type: string,
  id: string,
): Promise<TmdbTitleDetails | null> {
  try {
    const res = await fetch(
      `${getWorkerBase()}/api/title/${encodeURIComponent(type)}/${encodeURIComponent(id)}/details`,
      { headers: getByokHeaders(), signal: AbortSignal.timeout(10000) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { details?: TmdbTitleDetails | null };
    return data.details ?? null;
  } catch {
    return null;
  }
}

export async function fetchSeasonDetails(
  id: string,
  season: number,
): Promise<TmdbSeasonDetails | null> {
  try {
    const res = await fetch(
      `${getWorkerBase()}/api/title/tv/${encodeURIComponent(id)}/season/${encodeURIComponent(String(season))}`,
      { headers: getByokHeaders(), signal: AbortSignal.timeout(10000) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { season?: TmdbSeasonDetails | null };
    return data.season ?? null;
  } catch {
    return null;
  }
}

export async function fetchDiscoverCategory(
  categoryId: string,
  type: 'all' | 'movie' | 'series' = 'all',
  page = 1,
  kids = false,
): Promise<{ items: StremioMetaPreview[]; configured: boolean; hasMore: boolean }> {
  try {
    const params = new URLSearchParams({
      category: categoryId,
      type,
      page: String(page),
    });
    if (kids) params.set('kids', '1');
    const res = await fetch(`${getWorkerBase()}/api/tmdb/discover?${params.toString()}`, {
      headers: getByokHeaders(),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return { items: [], configured: false, hasMore: false };
    const data = (await res.json()) as {
      items?: StremioMetaPreview[];
      configured?: boolean;
      hasMore?: boolean;
    };
    const items = data.items ?? [];
    return {
      items,
      configured: data.configured !== false,
      hasMore: Boolean(data.hasMore ?? items.length > 0),
    };
  } catch {
    return { items: [], configured: false, hasMore: false };
  }
}

export async function fetchPopularCatalog(
  type: 'movie' | 'series',
  kids = false,
  page = 1,
): Promise<{ items: StremioMetaPreview[]; configured: boolean; hasMore: boolean }> {
  try {
    const params = new URLSearchParams({
      type: type === 'series' ? 'tv' : 'movie',
      page: String(page),
    });
    if (kids) params.set('kids', '1');
    const res = await getJson<{
      items?: StremioMetaPreview[];
      configured?: boolean;
      hasMore?: boolean;
    }>(
      `/api/tmdb/popular?${params.toString()}`,
      undefined,
      { timeoutMs: 15_000 },
    );
    const items = res.items ?? [];
    return {
      items,
      configured: res.configured !== false,
      hasMore: Boolean(res.hasMore ?? items.length > 0),
    };
  } catch {
    return { items: [], configured: false, hasMore: false };
  }
}

export async function fetchKidsCatalogs(options?: {
  shelfId?: string;
  page?: number;
}): Promise<{
  shelves: KidsCatalogShelf[];
  configured: boolean;
  page?: number;
}> {
  try {
    const params = new URLSearchParams();
    if (options?.shelfId) params.set('shelf', options.shelfId);
    if (options?.page && options.page > 1) params.set('page', String(options.page));
    const qs = params.toString();
    const res = await getJson<{
      shelves?: KidsCatalogShelf[];
      configured?: boolean;
      page?: number;
    }>(
      qs ? `/api/tmdb/kids-catalogs?${qs}` : '/api/tmdb/kids-catalogs',
      undefined,
      { timeoutMs: 15_000 },
    );
    return {
      shelves: res.shelves ?? [],
      configured: res.configured !== false,
      page: res.page,
    };
  } catch {
    return { shelves: [], configured: false };
  }
}

export async function analyzeXRayFrame(
  payload: {
    mediaId: string;
    title: string;
    releaseYear?: number | string;
    mediaType: 'movie' | 'series' | 'sports' | 'channel';
    season?: number;
    episode?: number;
    timestampSec: number;
    frameBase64?: string;
    previousFrameBase64?: string;
    previousFrameDeltaSec?: number;
    zoomCropBase64?: string;
    castSheetBase64?: string;
    castSheetCount?: number;
    dialogueContext?: string;
    forceRescan?: boolean;
    cast: CastMember[];
  },
  options?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<XRayResponse> {
  return postJson<XRayResponse>('/api/xray/analyze', payload, undefined, {
    timeoutMs: options?.timeoutMs ?? 35000,
    signal: options?.signal,
  });
}

export async function fetchSportsScoreboard(
  sport: SportKey,
  league = 'all',
): Promise<{ leagues: SportLeague[]; matches: SportMatch[] }> {
  const res = await fetch(
    `${getWorkerBase()}/api/sports/scoreboard?sport=${encodeURIComponent(sport)}&league=${encodeURIComponent(league)}`,
    { headers: getByokHeaders(), signal: AbortSignal.timeout(12000) },
  );
  if (!res.ok) throw new Error('Scoreboard fetch failed');
  return (await res.json()) as { leagues: SportLeague[]; matches: SportMatch[] };
}

export async function testWorkerHealth(customUrl?: string): Promise<{
  ok: boolean;
  service?: string;
  visionProvider?: string;
  hasTmdbKey?: boolean;
  supportsByok?: boolean;
  error?: string;
}> {
  const base =
    customUrl?.trim() && /^https?:\/\//i.test(customUrl.trim())
      ? customUrl.trim().replace(/\/+$/, '')
      : getWorkerBase();
  try {
    const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return (await res.json()) as {
      ok: boolean;
      service?: string;
      visionProvider?: string;
      hasTmdbKey?: boolean;
      supportsByok?: boolean;
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Connection failed' };
  }
}

export async function testTmdbByokKey(apiKey: string): Promise<{ ok: boolean; error?: string }> {
  const trimmed = apiKey.trim();
  if (!trimmed) return { ok: false, error: 'Enter a TMDB v3 API key first' };
  try {
    const res = await fetch(`${getWorkerBase()}/api/title/movie/550/credits`, {
      headers: { 'X-TMDB-Key': trimmed },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return { ok: false, error: `Worker returned HTTP ${res.status}` };
    const data = (await res.json()) as { cast?: CastMember[] };
    if ((data.cast ?? []).length === 0) {
      return { ok: false, error: 'Key rejected or returned empty TMDB credits' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'TMDB test failed' };
  }
}

export async function parseM3uPlaylistWithMeta(
  playlist: M3UPlaylistConfig,
  optimizerConfig: TitleOptimizerConfig,
): Promise<{ channels: M3UChannel[]; total: number; embeddedEpgUrls: string[] }> {
  const res = await postJson<{
    channels: M3UChannel[];
    total?: number;
    embeddedEpgUrls?: string[];
  }>('/api/sports/m3u/parse', {
    playlist,
    optimizerConfig,
  });
  return {
    channels: res.channels ?? [],
    total: res.total ?? (res.channels?.length ?? 0),
    embeddedEpgUrls: res.embeddedEpgUrls ?? [],
  };
}

export async function parseM3uPlaylist(
  playlist: M3UPlaylistConfig,
  optimizerConfig: TitleOptimizerConfig,
): Promise<M3UChannel[]> {
  const res = await parseM3uPlaylistWithMeta(playlist, optimizerConfig);
  return res.channels;
}

export async function fetchLiveTvEpg(payload: {
  epgUrls: Array<{ url: string; shiftMinutes?: number }>;
  channelIds?: string[];
  channelNames?: string[];
  windowHours?: number;
  compact?: boolean;
}): Promise<{
  programsByChannel: Record<string, EpgProgram[]>;
  channelDisplayNames: Record<string, string>;
  totalPrograms: number;
  sourcesLoaded: number;
  errors: string[];
  nowPlayingByChannel?: Record<string, { now?: EpgProgram; next?: EpgProgram }>;
}> {
  return postJson('/api/livetv/epg', payload, undefined, { timeoutMs: 25_000 });
}

export async function fetchXtreamCatalog(payload: {
  server: string;
  username: string;
  password: string;
  kind: 'movie' | 'series';
  categoryId?: string;
  optimizerConfig?: TitleOptimizerConfig;
}): Promise<{
  categories: XtreamVodCategory[];
  items: XtreamVodItem[];
  total: number;
}> {
  return postJson('/api/livetv/xtream/catalog', payload, undefined, { timeoutMs: 20_000 });
}

export async function fetchXtreamSeriesInfo(payload: {
  server: string;
  username: string;
  password: string;
  seriesId: string;
}): Promise<{
  name?: string;
  plot?: string;
  backdrop?: string;
  seasons: XtreamSeriesSeason[];
}> {
  return postJson('/api/livetv/xtream/series-info', payload, undefined, { timeoutMs: 20_000 });
}

export async function fetchPublicLiveTvPresets(): Promise<{
  presets: PublicIptvPreset[];
  verifiedCount: number;
  source?: 'kv' | 'defaults';
}> {
  return getJson('/api/livetv/public/presets');
}

export async function fetchRecommendedSportsAddons(): Promise<{
  addons: SportsAddonPreset[];
  source?: 'kv' | 'defaults';
}> {
  return getJson('/api/config/sports-addons', undefined, { timeoutMs: 10_000 });
}

export async function fetchStreamingServiceShelves(options: {
  serviceIds: string[];
  region?: string;
  kids?: boolean;
  page?: number;
  exclusive?: boolean;
}): Promise<{
  shelves: StreamingServiceShelf[];
  configured?: boolean;
  region?: string;
  page?: number;
  exclusive?: boolean;
}> {
  const params = new URLSearchParams();
  if (options.serviceIds.length > 0) params.set('services', options.serviceIds.join(','));
  if (options.region) params.set('region', options.region);
  if (options.kids) params.set('kids', '1');
  if (options.page && options.page > 1) params.set('page', String(options.page));
  if (options.exclusive === false) params.set('exclusive', '0');
  return getJson(`/api/tmdb/streaming-shelves?${params.toString()}`, undefined, {
    timeoutMs: 25_000,
  });
}

export async function fetchStudioShelves(options: {
  studioIds: string[];
  kids?: boolean;
  page?: number;
}): Promise<{ shelves: StudioCatalogShelf[]; configured?: boolean; page?: number }> {
  const params = new URLSearchParams();
  if (options.studioIds.length > 0) params.set('studios', options.studioIds.join(','));
  if (options.kids) params.set('kids', '1');
  if (options.page && options.page > 1) params.set('page', String(options.page));
  return getJson(`/api/tmdb/studio-shelves?${params.toString()}`, undefined, {
    timeoutMs: 25_000,
  });
}

export async function fetchPublicLiveTvChannels(presets: string[]): Promise<{
  channels: M3UChannel[];
  loadedPresets: string[];
  epgUrls?: string[];
  nowPlayingByChannel?: Record<string, { now?: EpgProgram; next?: EpgProgram }>;
  errors: string[];
}> {
  const param = presets.length > 0 ? presets.join(',') : 'bundle';
  const res = await getJson<{
    channels: M3UChannel[];
    loadedPresets: string[];
    epgUrls?: string[];
    nowPlayingByChannel?: Record<string, { now?: EpgProgram; next?: EpgProgram }>;
    errors: string[];
  }>(`/api/livetv/public/channels?preset=${encodeURIComponent(param)}`, undefined, {
    timeoutMs: 25_000,
  });
  return {
    ...res,
    channels: (res.channels ?? []).filter(
      (ch) =>
        !isBlockedDrmOrDashStream({
          url: ch.url,
          name: ch.name,
          title: ch.cleanName,
          description: ch.groupTitle,
        }),
    ),
  };
}

export async function fetchSportMatchSummary(
  sport: SportKey,
  leagueId: string,
  eventId: string,
): Promise<SportMatchSummary | null> {
  try {
    const res = await getJson<{ parsed: SportMatchSummary | null; hasData?: boolean }>(
      `/api/sports/match/${encodeURIComponent(sport)}/${encodeURIComponent(leagueId)}/${encodeURIComponent(eventId)}`,
      undefined,
      { timeoutMs: 12_000 },
    );
    return res.parsed ?? null;
  } catch {
    return null;
  }
}

export async function fetchWeTubeTrending(
  category = 'all',
  kids = false,
): Promise<{
  videos: WeTubeVideo[];
  category: string;
  source: string;
}> {
  const qs = `category=${encodeURIComponent(category)}${kids ? '&kids=1' : ''}`;
  return getJson(`/api/wetube/trending?${qs}`, undefined, {
    timeoutMs: 18_000,
  });
}

export async function searchWeTube(
  query: string,
  kids = false,
): Promise<{
  videos: WeTubeVideo[];
  source: string;
}> {
  const qs = `q=${encodeURIComponent(query)}${kids ? '&kids=1' : ''}`;
  return getJson(`/api/wetube/search?${qs}`, undefined, {
    timeoutMs: 18_000,
  });
}

export async function fetchWeTubeChannel(channelId: string): Promise<{
  channelId: string;
  channelName: string;
  videos: WeTubeVideo[];
}> {
  return getJson(`/api/wetube/channel/${encodeURIComponent(channelId)}`, undefined, {
    timeoutMs: 15_000,
  });
}

export async function fetchWeTubePlaylist(playlistId: string): Promise<{
  playlistId: string;
  title: string;
  videos: WeTubeVideo[];
}> {
  return getJson(`/api/wetube/playlist/${encodeURIComponent(playlistId)}`, undefined, {
    timeoutMs: 15_000,
  });
}

export async function fetchWeTubeStream(
  videoId: string,
  kids = false,
): Promise<WeTubeStreamResponse> {
  const qs = kids ? '?kids=1' : '';
  return getJson(`/api/wetube/stream/${encodeURIComponent(videoId)}${qs}`, undefined, {
    timeoutMs: 22_000,
  });
}

function hasWholeTokenSimple(haystack: string, rawTerm: string): boolean {
  const clean = rawTerm.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || !haystack) return false;
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(haystack);
}

async function fetchMatchedSportStreamsDirect(
  match: SportMatch,
  addons: InstalledAddon[],
  optimizerConfig: TitleOptimizerConfig,
): Promise<{ streams: MatchedSportStream[]; scannedAddons: ScannedSportsAddonSummary[] }> {
  const streams: MatchedSportStream[] = [];
  const scannedAddons: ScannedSportsAddonSummary[] = [];
  const homeTokens = [match.home.shortName, match.home.name, match.home.abbreviation]
    .map((t) => t.toLowerCase())
    .filter((t) => t.length >= 3);
  const awayTokens = [match.away.shortName, match.away.name, match.away.abbreviation]
    .map((t) => t.toLowerCase())
    .filter((t) => t.length >= 3);
  const leagueLower = match.leagueName.toLowerCase();
  const isRedZone =
    match.leagueId === 'nfl-redzone' || match.id === 'nfl-redzone' || match.id === 'nfl-network';
  const wantsNetworkPrimary = match.id === 'nfl-network';
  const REDZONE_RE = /\bred\s*zone\b|\bredzone\b|\bnfl\s*konferenz\b|\bscott\s*hanson\b/i;
  const NFL_NET_RE = /\bnfl\s*network\b|\bsky\s*sports\s*nfl\b|\bnfl\s*tv\b/i;

  const catPriority = (cat: StremioCatalogRef): number => {
    const label = `${cat.id} ${cat.name ?? ''}`.toLowerCase();
    let score = 0;
    if (isRedZone) {
      if (/red\s*zone|redzone|\bnfl\b|american[\s._-]*football/.test(label)) score += 14;
      if (/networks?|channels?|dlhd|clown|\btv\b/.test(label)) score += 10;
      if (/\blive\b|\btoday\b|\ball\b|schedule/.test(label)) score += 6;
      if (
        (/soccer|cricket|tennis|golf|rugby|baseball|hockey|basketball|f1|motor/.test(label) ||
          (/\bfootball\b/.test(label) && !/american/.test(label))) &&
        !/\ball\b|live|networks?|channels?/.test(label)
      ) {
        score -= 6;
      }
      return score;
    }
    if (/\blive\b|\btoday\b/.test(label)) score += 3;
    if (match.sport === 'football') {
      if (/american[\s._-]*football|\bnfl\b|\bcfl\b|\bncaa\b/.test(label)) score += 10;
      else if (/\bfootball\b/.test(label) && !/american/.test(label)) score -= 5;
    } else if (match.sport === 'soccer') {
      if (/\bsoccer\b|\bfootball\b/.test(label) && !/american/.test(label)) score += 10;
    } else if (label.includes(match.sport)) {
      score += 10;
    }
    if (leagueLower && label.includes(leagueLower)) score += 8;
    return score;
  };

  await Promise.allSettled(
    addons.map(async (addon) => {
      let manifest: StremioManifest | undefined = addon.manifest;
      if (!manifest || !Array.isArray(manifest.catalogs)) {
        try {
          const mfRes = await fetch(normalizeManifestUrl(addon.manifestUrl), {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(5000),
          });
          if (!mfRes.ok) return;
          manifest = (await mfRes.json()) as StremioManifest;
        } catch {
          return;
        }
      }
      const catalogs = (manifest.catalogs ?? [])
        .filter((cat) => isUsableDirectSportsCatalog(addon, cat) && !DIRECT_REPLAY_RE.test(`${cat.id} ${cat.name ?? ''}`))
        .sort((a, b) => catPriority(b) - catPriority(a))
        .slice(0, isRedZone ? 7 : 5);
      if (catalogs.length === 0) return;

      const discovered: Array<{ meta: StremioMetaPreview; fallbackType: string; score: number; hitBoth: boolean }> = [];
      let catalogsScanned = 0;
      await Promise.allSettled(
        catalogs.map(async (cat) => {
          catalogsScanned++;
          const url = buildDirectAddonUrl(addon.manifestUrl, 'catalog', cat.type, cat.id);
          const res = await fetch(url, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) return;
          const data = (await res.json()) as { metas?: StremioMetaPreview[] };
          for (const meta of Array.isArray(data.metas) ? data.metas : []) {
            const rawText = `${meta.name} ${meta.description ?? ''} ${(meta.genres ?? []).join(' ')}`;
            if (DIRECT_REPLAY_RE.test(rawText) || /\bnflvideo\b|\bcondensed\s+game\b/i.test(rawText)) {
              continue;
            }
            const looksLikeSpecificMatchup = /\b(?:vs\.?|versus|at|v\.?)\b|@/i.test(meta.name);
            if (isRedZone) {
              const hitRz = REDZONE_RE.test(rawText);
              const hitNfl = NFL_NET_RE.test(rawText);
              if (!hitRz && !hitNfl) continue;
              if (looksLikeSpecificMatchup && !hitRz) continue;
              discovered.push({
                meta,
                fallbackType: cat.type,
                score: hitRz
                  ? wantsNetworkPrimary ? 130 : 220
                  : wantsNetworkPrimary ? 220 : 135,
                hitBoth: hitRz,
              });
              continue;
            }
            const norm = rawText.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
            const hitHome = homeTokens.some((t) => hasWholeTokenSimple(norm, t));
            const hitAway = awayTokens.some((t) => hasWholeTokenSimple(norm, t));
            if (looksLikeSpecificMatchup && !(hitHome && hitAway)) continue;
            if (!hitHome && !hitAway) continue;
            discovered.push({
              meta,
              fallbackType: cat.type,
              score: hitHome && hitAway ? 160 : 110,
              hitBoth: hitHome && hitAway,
            });
          }
        }),
      );

      discovered.sort((a, b) => b.score - a.score);
      let matchesFound = 0;
      await Promise.allSettled(
        discovered.slice(0, isRedZone ? 8 : 5).map(async ({ meta, fallbackType, score, hitBoth }) => {
          const url = buildDirectAddonUrl(addon.manifestUrl, 'stream', meta.type || fallbackType || 'tv', meta.id);
          const res = await fetch(url, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(6000),
          });
          if (!res.ok) return;
          const data = (await res.json()) as { streams?: StremioStream[] };
          for (const [idx, s] of (data.streams ?? []).entries()) {
            if (!s?.url || !/^https?:\/\//i.test(s.url)) continue;
            if (isBlockedDrmOrDashStream(s)) continue;
            const rawInfo = [s.name, s.title, s.description].filter(Boolean).join(' · ');
            if (
              /support us|donat|ko-fi|patreon/i.test(rawInfo) ||
              DIRECT_REPLAY_RE.test(rawInfo) ||
              isSportsPlaceholderOrNonStream({
                url: s.url,
                name: s.name,
                title: s.title,
                description: s.description,
                matchStatus: match.status,
                sport: match.sport,
              })
            ) {
              continue;
            }
            const combinedLabel =
              s.name && s.title && !s.title.toLowerCase().includes(s.name.toLowerCase())
                ? `${s.name} · ${s.title}`
                : s.title || s.name || meta.name;
            const opt = optimizeTitle(combinedLabel, optimizerConfig);
            if (isBelow720pStream(combinedLabel, opt.extractedBadges.resolution)) {
              continue;
            }
            let redzoneBonus = 0;
            if (isRedZone) {
              const streamText = `${combinedLabel} ${meta.name}`;
              const sHitRz = REDZONE_RE.test(streamText);
              const sHitNfl = NFL_NET_RE.test(streamText);
              if (!sHitRz && !sHitNfl) continue;
              if (sHitRz && !wantsNetworkPrimary) redzoneBonus = 25;
              else if (sHitNfl && wantsNetworkPrimary) redzoneBonus = 25;
            }
            const qualText = `${opt.extractedBadges.resolution ?? ''} ${combinedLabel}`.toLowerCase();
            let qualityBonus = 0;
            if (/\b(?:4k|2160p|uhd)\b/.test(qualText)) qualityBonus = 14;
            else if (/\b(?:1080p?|fhd)\b/.test(qualText)) qualityBonus = 10;
            else if (/\b(?:720p?|hd)\b/.test(qualText)) qualityBonus = 5;
            if (/\b(?:50|60)\s?fps\b|\b1080p?(?:50|60)\b|\b720p?(?:50|60)\b/.test(qualText)) {
              qualityBonus += 3;
            }
            matchesFound++;
            streams.push({
              id: `direct-${addon.id}-${meta.id}-${idx}`,
              sourceKind: 'stremio-addon',
              sourceName: manifest?.name || addon.name,
              channelName: meta.name,
              cleanTitle: opt.cleanTitle || meta.name,
              subtitle: isRedZone
                ? REDZONE_RE.test(`${combinedLabel} ${meta.name}`)
                  ? 'NFL RedZone'
                  : 'NFL Network'
                : hitBoth
                  ? `${match.home.shortName} vs ${match.away.shortName}`
                  : optimizeTitle(meta.name, optimizerConfig).cleanTitle || meta.name,
              logo: meta.poster,
              url: s.url,
              badges: opt.extractedBadges,
              score: score + qualityBonus + redzoneBonus,
              webCompatible: /\.(m3u8|mp4)(\?|$)|hls/i.test(s.url),
            });
          }
        }),
      );

      if (catalogsScanned > 0) {
        scannedAddons.push({
          id: addon.id,
          name: manifest?.name || addon.name,
          catalogsScanned,
          matchesFound,
        });
      }
    }),
  );

  return { streams, scannedAddons };
}

export async function fetchMatchedSportStreams(payload: {
  match: SportMatch;
  addons: InstalledAddon[];
  byoChannels: M3UChannel[];
  includeFallback: boolean;
  optimizerConfig: TitleOptimizerConfig;
}): Promise<{ streams: MatchedSportStream[]; scannedAddons: ScannedSportsAddonSummary[] }> {
  let streams: MatchedSportStream[] = [];
  let scannedAddons: ScannedSportsAddonSummary[] = [];
  let failedAddonIds: string[] = [];
  let workerFailed = false;

  try {
    const res = await postJson<{
      streams: MatchedSportStream[];
      scannedAddons?: ScannedSportsAddonSummary[];
      failedAddonIds?: string[];
    }>('/api/sports/streams', payload);
    streams = res.streams ?? [];
    scannedAddons = res.scannedAddons ?? [];
    failedAddonIds = Array.isArray(res.failedAddonIds) ? res.failedAddonIds : [];
  } catch {
    workerFailed = true;
  }

  // Direct browser CORS fallback for Worker-IP-blocked sports addons (e.g. configured sports.highfly.to)
  const failedSet = new Set(failedAddonIds);
  const directCandidates = payload.addons.filter((a) => {
    if (!a.enabled || !a.manifestUrl) return false;
    if (failedSet.has(a.id)) return true;
    if (workerFailed && (a.kind === 'sports' || a.kind === 'nuvio' || a.kind === 'stremio')) {
      return true;
    }
    return false;
  });

  if (directCandidates.length > 0) {
    try {
      const direct = await fetchMatchedSportStreamsDirect(
        payload.match,
        directCandidates,
        payload.optimizerConfig,
      );
      if (direct.streams.length > 0) {
        const seen = new Set(streams.map((s) => s.url));
        const merged = [...streams];
        for (const st of direct.streams) {
          if (!seen.has(st.url)) {
            seen.add(st.url);
            merged.push(st);
          }
        }
        merged.sort((a, b) => b.score - a.score);
        streams = merged;
      }
      if (direct.scannedAddons.length > 0) {
        const directById = new Map(direct.scannedAddons.map((s) => [s.id, s]));
        scannedAddons = [
          ...scannedAddons.filter((s) => !directById.has(s.id) || s.matchesFound > 0),
          ...direct.scannedAddons.filter((s) => s.matchesFound > 0 || !scannedAddons.some((o) => o.id === s.id)),
        ];
      }
    } catch {
      // Non-fatal
    }
  }

  return { streams, scannedAddons };
}

export async function probeSportsStreams(
  urls: string[],
  options?: { force?: boolean; signal?: AbortSignal },
): Promise<StreamProbeResult[]> {
  const clean = Array.from(new Set(urls.filter((u) => /^https?:\/\//i.test(u)))).slice(0, 24);
  if (clean.length === 0) return [];
  const res = await postJson<{ results?: StreamProbeResult[] }>(
    '/api/sports/probe-streams',
    { urls: clean, force: Boolean(options?.force) },
    undefined,
    { timeoutMs: 24_000, signal: options?.signal },
  );
  return Array.isArray(res.results) ? res.results : [];
}

const DIRECT_SPORTS_TYPES = new Set([
  'tv',
  'channel',
  'channels',
  'sports',
  'sport',
  'live',
  'events',
  'other',
]);
const DIRECT_SPORTS_CATALOG_RE =
  /sport|live|tv|ppv|nfl|nba|mlb|nhl|ufc|mma|soccer|football|f1|racing|espn|dazn|sky|fox|bein|daddy|usa|stream|channel|event|box|golf|tennis|cricket/i;
const DIRECT_REPLAY_RE =
  /replay|re-?watch|watch[\s._-]?again|highlight|full[\s._-]?(?:match|game|race)|classic[\s._-]?(?:match|game)|recap|catch[\s._-]?up/i;

function buildDirectAddonUrl(
  manifestUrl: string,
  resource: 'catalog' | 'meta' | 'stream',
  type: string,
  id: string,
): string {
  const norm = normalizeManifestUrl(manifestUrl);
  const qIdx = norm.indexOf('?');
  const pathPart = qIdx >= 0 ? norm.slice(0, qIdx) : norm;
  const query = qIdx >= 0 ? norm.slice(qIdx) : '';
  const base = pathPart.replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
  return `${base}/${resource}/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json${query}`;
}

function isUsableDirectSportsCatalog(addon: InstalledAddon, cat: StremioCatalogRef): boolean {
  const extras = cat.extra ?? [];
  if (extras.some((e) => e.name.toLowerCase() === 'search' && e.isRequired)) return false;
  if (addon.kind === 'sports') return true;
  if (DIRECT_SPORTS_TYPES.has(cat.type.toLowerCase())) return true;
  const text = `${cat.id} ${cat.name ?? ''} ${addon.name}`;
  return DIRECT_SPORTS_CATALOG_RE.test(text) || DIRECT_REPLAY_RE.test(text);
}

async function fetchSportsAddonCatalogsDirect(
  addons: InstalledAddon[],
  optimizerConfig: TitleOptimizerConfig,
): Promise<{ groups: SportsAddonCatalogGroup[]; scannedAddons: ScannedSportsAddonSummary[] }> {
  const groups: SportsAddonCatalogGroup[] = [];
  const scannedAddons: ScannedSportsAddonSummary[] = [];

  await Promise.allSettled(
    addons.map(async (addon) => {
      let manifest: StremioManifest | undefined = addon.manifest;
      if (!manifest || !Array.isArray(manifest.catalogs)) {
        try {
          const mfRes = await fetch(normalizeManifestUrl(addon.manifestUrl), {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(5000),
          });
          if (!mfRes.ok) return;
          manifest = (await mfRes.json()) as StremioManifest;
        } catch {
          return;
        }
      }
      const catalogs = (manifest?.catalogs ?? []).filter((cat) =>
        isUsableDirectSportsCatalog(addon, cat),
      );
      if (catalogs.length === 0) return;

      const replayCats = catalogs.filter((c) => DIRECT_REPLAY_RE.test(`${c.id} ${c.name ?? ''}`));
      const liveCats = catalogs.filter((c) => !DIRECT_REPLAY_RE.test(`${c.id} ${c.name ?? ''}`));
      const selected: StremioCatalogRef[] = [];
      const seen = new Set<string>();
      for (const c of [...liveCats.slice(0, 8), ...replayCats.slice(0, 6)]) {
        const key = `${c.type}:${c.id}`;
        if (!seen.has(key) && selected.length < 14) {
          seen.add(key);
          selected.push(c);
        }
      }

      let catalogsScanned = 0;
      let itemsFound = 0;
      const results = await Promise.allSettled(
        selected.map(async (cat) => {
          const url = buildDirectAddonUrl(addon.manifestUrl, 'catalog', cat.type, cat.id);
          const res = await fetch(url, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) return { cat, metas: [] as StremioMetaPreview[] };
          const data = (await res.json()) as { metas?: StremioMetaPreview[] };
          return { cat, metas: Array.isArray(data.metas) ? data.metas : [] };
        }),
      );

      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        catalogsScanned++;
        const { cat, metas } = r.value;
        if (metas.length === 0) continue;
        const groupIsReplay = DIRECT_REPLAY_RE.test(`${cat.id} ${cat.name ?? ''}`);
        const cleaned = metas.slice(0, 40).map((m) => {
          const text = `${m.id} ${m.name} ${m.description ?? ''} ${(m.genres ?? []).join(' ')}`;
          const itemIsReplay = groupIsReplay || DIRECT_REPLAY_RE.test(text);
          const defaultVideoId = m.behaviorHints?.defaultVideoId;
          const isCollection =
            (typeof defaultVideoId === 'string' &&
              defaultVideoId.length > 0 &&
              defaultVideoId !== m.id) ||
            (groupIsReplay && (m.type === 'series' || m.type === 'movie'));
          return {
            ...m,
            type: (m.type || cat.type || 'tv') as StremioMetaPreview['type'],
            name: optimizeTitle(m.name, optimizerConfig).cleanTitle || m.name,
            isReplay: itemIsReplay || undefined,
            isCollection: isCollection || undefined,
          };
        });
        itemsFound += cleaned.length;
        const genres = Array.from(
          new Set(cleaned.flatMap((m) => m.genres ?? []).filter((g) => g.trim().length > 0)),
        ).slice(0, 12);
        groups.push({
          addonId: addon.id,
          addonName: manifest?.name || addon.name,
          manifestUrl: addon.manifestUrl,
          catalogId: cat.id,
          catalogName: cat.name || cat.id,
          type: cat.type,
          isReplay: groupIsReplay || undefined,
          genres: genres.length > 0 ? genres : undefined,
          items: cleaned,
        });
      }

      if (catalogsScanned > 0) {
        scannedAddons.push({
          id: addon.id,
          name: manifest?.name || addon.name,
          catalogsScanned,
          matchesFound: itemsFound,
        });
      }
    }),
  );

  return { groups, scannedAddons };
}

export async function fetchSportsAddonCatalogs(
  addons: InstalledAddon[],
  optimizerConfig: TitleOptimizerConfig,
): Promise<{ groups: SportsAddonCatalogGroup[]; scannedAddons: ScannedSportsAddonSummary[] }> {
  let groups: SportsAddonCatalogGroup[] = [];
  let scannedAddons: ScannedSportsAddonSummary[] = [];
  let workerFailed = false;
  let failedAddonIds: string[] = [];

  try {
    const res = await postJson<{
      groups: SportsAddonCatalogGroup[];
      scannedAddons?: ScannedSportsAddonSummary[];
      failedAddonIds?: string[];
    }>('/api/sports/addon-catalogs', { addons, optimizerConfig });
    groups = res.groups ?? [];
    scannedAddons = res.scannedAddons ?? [];
    failedAddonIds = Array.isArray(res.failedAddonIds) ? res.failedAddonIds : [];
  } catch {
    workerFailed = true;
  }

  // Only run direct browser CORS fallback for addons that actually failed on the Worker
  // (e.g. HTTP 403 IP blocks like sports.highfly.to) instead of re-scanning Cinemeta, AIOStreams, etc.
  const matchedAddonIds = new Set(groups.map((g) => g.addonId));
  const failedSet = new Set(failedAddonIds);
  const missingAddons = addons.filter((a) => {
    if (!a.enabled || !a.manifestUrl || matchedAddonIds.has(a.id)) return false;
    if (failedSet.has(a.id)) return true;
    if (workerFailed && (a.kind === 'sports' || a.kind === 'nuvio' || a.kind === 'stremio')) {
      return true;
    }
    return false;
  });
  if (missingAddons.length > 0) {
    try {
      const direct = await fetchSportsAddonCatalogsDirect(missingAddons, optimizerConfig);
      if (direct.groups.length > 0) {
        groups = [...groups, ...direct.groups];
      }
      if (direct.scannedAddons.length > 0) {
        const directById = new Map(direct.scannedAddons.map((s) => [s.id, s]));
        scannedAddons = [
          ...scannedAddons.filter((s) => !directById.has(s.id) || s.matchesFound > 0),
          ...direct.scannedAddons.filter((s) => s.matchesFound > 0 || !scannedAddons.some((o) => o.id === s.id)),
        ];
      }
    } catch {
      // Non-fatal
    }
  }

  return { groups, scannedAddons };
}

export async function fetchSportsAddonItemStreams(payload: {
  manifestUrl: string;
  type: string;
  id: string;
  addonId?: string;
  addonName?: string;
  itemName?: string;
  poster?: string;
  isReplay?: boolean;
  optimizerConfig: TitleOptimizerConfig;
}): Promise<{ streams: MatchedSportStream[]; reason?: string }> {
  let streams: MatchedSportStream[] = [];
  let reason: string | undefined;

  try {
    const res = await postJson<{
      streams?: MatchedSportStream[];
      diagnostics?: { attempted?: string[]; reason?: string };
    }>('/api/sports/addon-stream', payload);
    streams = res.streams ?? [];
    reason = res.diagnostics?.reason;
  } catch (err) {
    reason = err instanceof Error ? err.message : undefined;
  }

  // Direct browser CORS fallback (also keeps IP-locked stream tokens bound to the user's IP)
  if (streams.length === 0 && payload.manifestUrl) {
    try {
      const url = buildDirectAddonUrl(payload.manifestUrl, 'stream', payload.type, payload.id);
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(9000),
      });
      if (res.ok) {
        const data = (await res.json()) as { streams?: StremioStream[] };
        const rawStreams = Array.isArray(data.streams) ? data.streams : [];
        streams = rawStreams
          .filter((s) => Boolean(s.url))
          .filter((s) => !isBlockedDrmOrDashStream(s))
          .map((s, idx): MatchedSportStream => {
            const rawLabel = [s.name, s.title].filter(Boolean).join(' · ') || payload.itemName || 'Live Stream';
            const opt = optimizeTitle(rawLabel, payload.optimizerConfig);
            return {
              id: `${payload.addonId || 'sports'}:${payload.id}:${idx}`,
              sourceKind: 'stremio-addon',
              sourceName: payload.addonName || 'Sports Addon',
              channelName: s.name || payload.itemName || 'Live Stream',
              cleanTitle: opt.cleanTitle || rawLabel,
              subtitle: s.title || undefined,
              logo: payload.poster || undefined,
              url: s.url!,
              isReplay: payload.isReplay || undefined,
              badges: opt.extractedBadges,
              score: 100 - idx,
              isHealthy: true,
              webCompatible: !/\.(mkv|avi)(\?|$)/i.test(s.url!),
            };
          });
        if (streams.length > 0) reason = undefined;
      }
    } catch {
      // Keep original reason
    }
  }

  return { streams, reason };
}

export function buildVttSubtitleProxyUrl(rawUrl: string, offsetSec = 0): string {
  if (!rawUrl) return rawUrl;
  const base = `${getWorkerBase()}/api/proxy/vtt?url=${encodeURIComponent(rawUrl)}`;
  return offsetSec !== 0 ? `${base}&offset=${encodeURIComponent(String(offsetSec))}` : base;
}

export interface SubtitleSourceDiagnostic {
  name: string;
  count: number;
  error?: string;
}

export async function fetchSubtitlesWithMeta(
  addons: InstalledAddon[],
  type: string,
  id: string,
  options?: {
    filename?: string;
    title?: string;
    releaseYear?: string;
    season?: number;
    episode?: number;
    preferredLanguages?: string[];
  },
): Promise<{ subtitles: ExternalSubtitleTrack[]; sources: SubtitleSourceDiagnostic[] }> {
  try {
    const res = await postJson<{
      subtitles: ExternalSubtitleTrack[];
      sources?: SubtitleSourceDiagnostic[];
    }>(
      '/api/addons/subtitles',
      {
        addons,
        type,
        id,
        filename: options?.filename,
        title: options?.title,
        releaseYear: options?.releaseYear,
        season: options?.season,
        episode: options?.episode,
        preferredLanguages: options?.preferredLanguages,
      },
      undefined,
      { timeoutMs: 24_000 },
    );
    return { subtitles: res.subtitles ?? [], sources: res.sources ?? [] };
  } catch {
    return { subtitles: [], sources: [] };
  }
}

export async function fetchSubtitlesForTitle(
  addons: InstalledAddon[],
  type: string,
  id: string,
  options?: { filename?: string; preferredLanguages?: string[] },
): Promise<ExternalSubtitleTrack[]> {
  const res = await fetchSubtitlesWithMeta(addons, type, id, options);
  return res.subtitles;
}

export async function testVisionByokKey(override?: Partial<ByokBackendConfig>): Promise<{
  ok: boolean;
  provider?: string;
  model?: string;
  visionVerified?: boolean;
  error?: string;
}> {
  try {
    const res = await fetch(`${getWorkerBase()}/api/xray/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getByokHeaders(override) },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(25000),
    });
    return (await res.json()) as {
      ok: boolean;
      provider?: string;
      model?: string;
      visionVerified?: boolean;
      error?: string;
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Vision test failed' };
  }
}

export async function importFromStremioAccount(payload: {
  email?: string;
  password?: string;
  authKey?: string;
}): Promise<TransferImportCandidate[]> {
  const res = await postJson<{ addons: TransferImportCandidate[]; error?: string }>(
    '/api/transfer/stremio',
    payload,
  );
  return res.addons ?? [];
}

export interface TransmuxProbeResult {
  ok: boolean;
  durationSec?: number;
  videoCodec?: string;
  audioTracks?: Array<{
    index: number;
    audioIdx: number;
    language?: string;
    title?: string;
    codec?: string;
    channels?: number;
  }>;
  error?: string;
}

export function normalizeTransmuxBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

export async function testTransmuxServer(
  baseUrl: string,
  timeoutMs = 4500,
): Promise<{
  ok: boolean;
  kind?: 'citadel' | 'stremio';
  ffmpeg?: boolean;
  hls?: boolean;
  thumbs?: boolean;
  hwEncoder?: string;
  version?: string;
  error?: string;
}> {
  const base = normalizeTransmuxBase(baseUrl);
  if (!base) return { ok: false, error: 'Enter a server URL first.' };

  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const json = (await res.json()) as {
        ok?: boolean;
        service?: string;
        ffmpeg?: boolean;
        hls?: boolean;
        thumbs?: boolean;
        hwEncoder?: string;
        version?: string;
      };
      if (json.service === 'citadel-transmux') {
        return {
          ok: Boolean(json.ok),
          kind: 'citadel',
          ffmpeg: Boolean(json.ffmpeg),
          hls: Boolean(json.hls),
          thumbs: Boolean(json.thumbs),
          hwEncoder: json.hwEncoder,
          version: json.version,
          error: json.ok ? undefined : 'Citadel Transmux responded, but FFmpeg was not found.',
        };
      }
    }
  } catch {
    // Fall through to Stremio Server check
  }

  try {
    const stRes = await fetch(`${base}/settings`, { signal: AbortSignal.timeout(timeoutMs) });
    if (stRes.ok) {
      return { ok: true, kind: 'stremio', ffmpeg: true, version: 'Stremio Server' };
    }
    return { ok: false, error: `Server responded with HTTP ${stRes.status}` };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `${err.message} (make sure apps/transmux or Stremio Server is running and reachable)`
          : 'Could not reach transmux server',
    };
  }
}

async function probeQuickCitadel(serverUrl: string): Promise<{
  serverUrl: string;
  kind: 'citadel';
  hls?: boolean;
  thumbs?: boolean;
  hwEncoder?: string;
} | null> {
  try {
    const res = await fetch(`${serverUrl}/health`, { signal: AbortSignal.timeout(450) });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      ok?: boolean;
      service?: string;
      hls?: boolean;
      thumbs?: boolean;
      hwEncoder?: string;
    };
    return json.service === 'citadel-transmux' && json.ok
      ? {
          serverUrl,
          kind: 'citadel',
          hls: Boolean(json.hls),
          thumbs: Boolean(json.thumbs),
          hwEncoder: json.hwEncoder,
        }
      : null;
  } catch {
    return null;
  }
}

async function probeQuickStremio(serverUrl: string): Promise<{
  serverUrl: string;
  kind: 'stremio';
  hls?: boolean;
  thumbs?: boolean;
  hwEncoder?: string;
} | null> {
  try {
    const res = await fetch(`${serverUrl}/settings`, { signal: AbortSignal.timeout(450) });
    return res.ok ? { serverUrl, kind: 'stremio' } : null;
  } catch {
    return null;
  }
}

export interface AutoDetectedTransmuxServer {
  serverUrl: string;
  kind: 'citadel' | 'stremio';
  hls?: boolean;
  thumbs?: boolean;
  hwEncoder?: string;
}

/**
 * Zero-setup bridge discovery: uses the embedded desktop FFmpeg engine immediately if running
 * in the Citadel Desktop app, or probes local Citadel Transmux (11471) + Stremio Streaming Server
 * (11470) in parallel with a 450ms timeout so stream startup is never delayed.
 */
export const AUTO_TRANSMUX_CANDIDATES = ['http://127.0.0.1:11471', 'http://127.0.0.1:11470'];
const AUTO_TRANSMUX_CACHE_KEY = 'citadel.autoTransmux.v2';
const AUTO_TRANSMUX_NEGATIVE_TTL_MS = 5 * 60 * 1000;
let autoTransmuxInflight: Promise<AutoDetectedTransmuxServer | null> | null = null;

export function autoDetectTransmuxServer(
  force = false,
): Promise<AutoDetectedTransmuxServer | null> {
  if (
    typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
  ) {
    return Promise.resolve(null);
  }

  const desktop = getDesktopBridgeInfo();
  if (desktop?.embeddedMpv) {
    return Promise.resolve(null);
  }
  if (desktop?.transmuxUrl) {
    return Promise.resolve({
      serverUrl: normalizeTransmuxBase(desktop.transmuxUrl),
      kind: 'citadel',
      hls: true,
      thumbs: true,
    });
  }

  if (!force) {
    try {
      const cached = sessionStorage.getItem(AUTO_TRANSMUX_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached) as AutoDetectedTransmuxServer & { missAt?: number };
        if (parsed.serverUrl && parsed.kind) {
          return Promise.resolve({
            serverUrl: parsed.serverUrl,
            kind: parsed.kind,
            hls: parsed.hls,
            thumbs: parsed.thumbs,
            hwEncoder: parsed.hwEncoder,
          });
        }
        if (parsed.missAt && Date.now() - parsed.missAt < AUTO_TRANSMUX_NEGATIVE_TTL_MS) {
          return Promise.resolve(null);
        }
      }
    } catch {
      // sessionStorage unavailable
    }
    if (autoTransmuxInflight) return autoTransmuxInflight;
  }

  autoTransmuxInflight = (async () => {
    const [citadel, stremio] = await Promise.all([
      probeQuickCitadel(AUTO_TRANSMUX_CANDIDATES[0]),
      probeQuickStremio(AUTO_TRANSMUX_CANDIDATES[1]),
    ]);
    const found: AutoDetectedTransmuxServer | null = citadel ?? stremio;
    if (found) {
      try {
        sessionStorage.setItem(AUTO_TRANSMUX_CACHE_KEY, JSON.stringify(found));
      } catch {
        // ignore
      }
      return found;
    }
    try {
      sessionStorage.setItem(AUTO_TRANSMUX_CACHE_KEY, JSON.stringify({ missAt: Date.now() }));
    } catch {
      // ignore
    }
    return null;
  })().finally(() => {
    autoTransmuxInflight = null;
  });
  return autoTransmuxInflight;
}

export async function probeTransmuxStream(
  baseUrl: string,
  rawUrl: string,
): Promise<TransmuxProbeResult> {
  const base = normalizeTransmuxBase(baseUrl);
  if (!base || !rawUrl) return { ok: false };
  try {
    const res = await fetch(`${base}/probe?url=${encodeURIComponent(rawUrl)}`, {
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return (await res.json()) as TransmuxProbeResult;
  } catch {
    return { ok: false };
  }
}

export function buildTransmuxStreamUrl(
  baseUrl: string,
  kind: 'citadel' | 'stremio',
  rawUrl: string,
  opts?: { startSec?: number; audioIdx?: number; isHevc?: boolean; vcodec?: 'copy' | 'h264' },
): string {
  const base = normalizeTransmuxBase(baseUrl);
  if (kind === 'stremio') {
    let hash = 0;
    for (let i = 0; i < rawUrl.length; i++) {
      hash = (hash * 31 + rawUrl.charCodeAt(i)) >>> 0;
    }
    return `${base}/hlsv2/citadel-${hash.toString(36)}/master.m3u8?mediaURL=${encodeURIComponent(rawUrl)}`;
  }
  const params = new URLSearchParams({
    url: rawUrl,
    t: String(Math.max(0, Math.floor(opts?.startSec ?? 0))),
    audio: String(Math.max(0, Math.floor(opts?.audioIdx ?? 0))),
  });
  if (opts?.isHevc) {
    params.set('hevc', '1');
  }
  if (opts?.vcodec === 'h264') {
    params.set('vcodec', 'h264');
  }
  return `${base}/play?${params.toString()}`;
}

export interface CitadelHlsSessionResult {
  ok: boolean;
  status?: number;
  sessionId?: string;
  playlistUrl?: string;
  durationSec?: number;
  effectiveStartSec?: number;
  videoCodec?: string;
  encoder?: string;
  selectedAudioIdx?: number;
  audioTracks?: TransmuxProbeResult['audioTracks'];
  error?: string;
}

export async function startCitadelHlsSession(
  baseUrl: string,
  rawUrl: string,
  opts?: {
    startSec?: number;
    audioIdx?: number;
    forceTranscode?: boolean;
    preferredLang?: string;
    explicitAudio?: boolean;
  },
): Promise<CitadelHlsSessionResult> {
  const base = normalizeTransmuxBase(baseUrl);
  if (!base || !rawUrl) return { ok: false, error: 'Missing server or stream URL' };
  const params = new URLSearchParams({
    url: rawUrl,
    t: String(Math.max(0, Math.floor(opts?.startSec ?? 0))),
    audio: String(Math.max(0, Math.floor(opts?.audioIdx ?? 0))),
  });
  if (opts?.forceTranscode) {
    params.set('forceTranscode', '1');
  }
  if (opts?.preferredLang) {
    params.set('preferredLang', opts.preferredLang);
  }
  if (opts?.explicitAudio) {
    params.set('explicitAudio', '1');
  }
  try {
    const res = await fetch(`${base}/hls/start?${params.toString()}`, {
      signal: AbortSignal.timeout(20000),
    });
    const data = (await res.json().catch(() => ({}))) as CitadelHlsSessionResult;
    return { ...data, ok: res.ok && Boolean(data.ok), status: res.status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to start local HLS engine',
    };
  }
}

export function stopCitadelHlsSession(baseUrl: string): void {
  const base = normalizeTransmuxBase(baseUrl);
  if (!base) return;
  void fetch(`${base}/hls/stop`, { signal: AbortSignal.timeout(2000) }).catch(() => {});
}

export function buildTransmuxThumbUrl(
  baseUrl: string,
  rawUrl: string,
  sec: number,
  opts?: { nearest?: boolean },
): string {
  const base = normalizeTransmuxBase(baseUrl);
  const bucketSec = Math.max(0, Math.round(sec / 5) * 5);
  const nearestPart = opts?.nearest ? '&nearest=1' : '';
  return `${base}/thumb?url=${encodeURIComponent(rawUrl)}&t=${bucketSec}${nearestPart}`;
}

export function triggerThumbPrewarm(
  baseUrl: string,
  rawUrl: string,
  durationSec: number,
  focusSec?: number,
): void {
  const base = normalizeTransmuxBase(baseUrl);
  if (!base || !rawUrl || !Number.isFinite(durationSec) || durationSec < 30) return;
  const dur = Math.floor(durationSec);
  const focusPart =
    typeof focusSec === 'number' && Number.isFinite(focusSec)
      ? `&focus=${Math.max(0, Math.floor(focusSec))}`
      : '';
  void fetch(
    `${base}/thumbs/prewarm?url=${encodeURIComponent(rawUrl)}&duration=${dur}${focusPart}`,
    { signal: AbortSignal.timeout(2500) },
  ).catch(() => {});
}

export async function fetchPersonalizedRecommendations(
  body: RecommendationsRequest,
  options?: { signal?: AbortSignal },
): Promise<RecommendationsResponse> {
  return postJson<RecommendationsResponse>('/api/recommendations/for-you', body, undefined, {
    timeoutMs: 20000,
    signal: options?.signal,
  });
}

export async function searchTasteSeeds(
  query: string,
  kids = false,
): Promise<{ items: TasteSeedTitle[]; configured: boolean }> {
  const clean = query.trim();
  if (clean.length < 2) return { items: [], configured: true };
  return getJson<{ items: TasteSeedTitle[]; configured: boolean }>(
    `/api/recommendations/search-seeds?q=${encodeURIComponent(clean)}&kids=${kids ? '1' : '0'}`,
    undefined,
    { timeoutMs: 8000 },
  );
}

export async function fetchAppUpdateManifest(fresh = false): Promise<AppUpdateManifest> {
  return getJson<AppUpdateManifest>(
    `/api/config/app-update${fresh ? '?fresh=1' : ''}`,
    undefined,
    { timeoutMs: 10000 },
  );
}

export async function startTvQrLogin(
  deviceName?: string,
  keyHash?: string,
): Promise<{
  code: string;
  pollSecret: string;
  expiresInSec: number;
  approveUrlBase: string;
}> {
  return postJson(
    '/api/config/tv-login/start',
    {
      deviceName: deviceName || 'Citadel TV Device',
      ...(keyHash ? { keyHash } : {}),
    },
    undefined,
    { timeoutMs: 10000 },
  );
}

export async function getTvQrLoginStatus(code: string): Promise<{
  valid: boolean;
  status: 'pending' | 'approved' | 'expired';
  deviceName?: string;
}> {
  return getJson(
    `/api/config/tv-login/status/${encodeURIComponent(code)}`,
    undefined,
    { timeoutMs: 8000 },
  );
}

export async function approveTvQrLogin(
  code: string,
  encryptedBlob: EncryptedQrAuthBlob,
  keyHash?: string,
): Promise<{ ok: boolean }> {
  return postJson(
    '/api/config/tv-login/approve',
    { code, encryptedBlob, ...(keyHash ? { keyHash } : {}) },
    undefined,
    {
      timeoutMs: 10000,
    },
  );
}

export async function createQrHandoff(
  encryptedBlob: EncryptedQrAuthBlob,
): Promise<{ code: string; claimSecret: string; expiresInSec: number }> {
  return postJson('/api/config/tv-login/handoff', { encryptedBlob }, undefined, {
    timeoutMs: 10000,
  });
}

export async function pollTvQrLogin(
  code: string,
  pollSecret: string,
): Promise<
  | { status: 'pending' }
  | { status: 'expired' }
  | { status: 'approved'; encryptedBlob: EncryptedQrAuthBlob }
> {
  return postJson('/api/config/tv-login/poll', { code, pollSecret }, undefined, {
    timeoutMs: 10000,
  });
}

export async function mintDedicatedTvSessionViaWorker(accessToken: string): Promise<
  | { supported: false }
  | { supported: true; accessToken: string; refreshToken: string; email: string }
> {
  const base = getWorkerBase();
  const res = await fetch(`${base}/api/config/tv-login/mint-session`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    return { supported: false };
  }
  const data = (await res.json()) as {
    supported?: boolean;
    accessToken?: string;
    refreshToken?: string;
    email?: string;
  };
  if (data.supported && data.accessToken && data.refreshToken) {
    return {
      supported: true,
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      email: data.email || '',
    };
  }
  return { supported: false };
}

export type LocalTvPushErrorKind = 'mixed_content' | 'unreachable' | 'rejected';

export class LocalTvPushError extends Error {
  kind: LocalTvPushErrorKind;
  constructor(kind: LocalTvPushErrorKind, message: string) {
    super(message);
    this.name = 'LocalTvPushError';
    this.kind = kind;
  }
}

export function isPrivateLanHostPort(rawHost: string): boolean {
  const clean = rawHost.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const m = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?$/);
  if (!m) return false;
  const octets = m.slice(1, 5).map(Number);
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return false;
  if (m[5] !== undefined) {
    const port = Number(m[5]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  const [a, b] = octets;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export async function pushDirectToLocalTv(
  tvHost: string,
  token: string,
  body: {
    workerUrl?: string;
    appUrl?: string;
    supabaseUrl?: string;
    supabaseAnonKey?: string;
    encryptedBlob?: EncryptedQrAuthBlob;
    pairCode?: string;
  },
): Promise<{ ok: boolean }> {
  const cleanHost = tvHost.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!isPrivateLanHostPort(cleanHost)) {
    throw new LocalTvPushError('rejected', 'Blocked non-private TV host address');
  }
  const isHttpsPage =
    typeof window !== 'undefined' && window.location.protocol === 'https:';
  // Detect HTTPS -> HTTP mixed content cleanly (Safari/Chrome block private HTTP fetches from HTTPS pages).
  const isPrivateIp = true;
  if (isHttpsPage && isPrivateIp) {
    try {
      const res = await fetch(
        `http://${cleanHost}/apply?t=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(3000),
        },
      );
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new LocalTvPushError('rejected', data.error || 'TV rejected setup payload.');
      }
      return { ok: true };
    } catch (err) {
      if (err instanceof LocalTvPushError) throw err;
      throw new LocalTvPushError(
        'mixed_content',
        'Browser blocked direct local Wi-Fi transfer from HTTPS.',
      );
    }
  }

  try {
    const res = await fetch(
      `http://${cleanHost}/apply?t=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(3000),
      },
    );
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      throw new LocalTvPushError('rejected', data.error || 'TV rejected setup payload.');
    }
    return { ok: true };
  } catch (err) {
    if (err instanceof LocalTvPushError) throw err;
    throw new LocalTvPushError(
      'unreachable',
      'Could not reach your TV on local Wi-Fi — make sure your phone and TV are on the same Wi-Fi network.',
    );
  }
}
