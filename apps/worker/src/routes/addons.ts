import { Hono } from 'hono';
import {
  DEFAULT_TITLE_OPTIMIZER_CONFIG,
  detectAudioTag,
  detectStreamLanguages,
  extractFileSize,
  isBelow720pStream,
  isBlockedDrmOrDashStream,
  isMismatchedVodStreamTitle,
  normalizeManifestUrl,
  optimizeTitle,
  type DebridProvider,
  type ExternalSubtitleTrack,
  type InstalledAddon,
  type ResolvedStream,
  type StremioManifest,
  type StremioMeta,
  type StremioMetaPreview,
  type StremioStream,
  type TitleOptimizerConfig,
} from '@normandy/shared';
import { getCachedJson, setCachedJson, type WorkerEnv } from '../env.js';
import { fetchSafeExternal, isSafeExternalUrl } from './proxy.js';

export const addonRoutes = new Hono<{ Bindings: WorkerEnv }>();

export function splitAddonManifestUrl(manifestUrl: string): { base: string; query: string } {
  const qIndex = manifestUrl.indexOf('?');
  const pathPart = qIndex >= 0 ? manifestUrl.slice(0, qIndex) : manifestUrl;
  const query = qIndex >= 0 ? manifestUrl.slice(qIndex) : '';
  const base = pathPart.replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
  return { base, query };
}

export function addonBaseUrl(manifestUrl: string): string {
  return splitAddonManifestUrl(manifestUrl).base;
}

export function addonResourceUrl(
  manifestUrl: string,
  resource: 'catalog' | 'meta' | 'stream' | 'subtitles',
  type: string,
  id: string,
  extra?: Record<string, string>,
): string {
  const { base, query } = splitAddonManifestUrl(manifestUrl);
  const pairs = Object.entries(extra ?? {}).filter(
    ([key, value]) => key.length > 0 && value !== undefined && value !== '',
  );
  // Stremio addon extra parameters live in a single path segment (e.g. /skip=0&genre=All.json).
  const extraPath =
    pairs.length > 0
      ? `/${pairs.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&')}`
      : '';
  return `${base}/${resource}/${encodeURIComponent(type)}/${encodeURIComponent(id)}${extraPath}.json${query}`;
}

function isWebReadyStream(stream: StremioStream, rawText: string, audioTag?: string): boolean {
  if (stream.behaviorHints?.notWebReady) return false;
  if (!stream.url) return false;
  const lower = `${stream.url} ${rawText}`.toLowerCase();
  if (/\.(mkv|avi)(\?|$|\s)/i.test(lower)) return false;
  if (audioTag && /\b(dts|dts-hd|truehd|atmos|eac3|ac3|flac)\b/i.test(audioTag)) return false;
  return true;
}

addonRoutes.post('/addons/manifest', async (c) => {
  const body = await c.req.json<{ manifestUrl: string }>();
  if (!body.manifestUrl || !isSafeExternalUrl(body.manifestUrl)) {
    return c.json({ error: 'Invalid manifest URL' }, 400);
  }

  try {
    const { response: res } = await fetchSafeExternal(body.manifestUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return c.json({ error: `Addon responded with HTTP ${res.status}` }, 502);
    }
    const manifest = (await res.json()) as StremioManifest;
    if (!manifest.id || !manifest.name || !Array.isArray(manifest.resources)) {
      return c.json({ error: 'Invalid Stremio manifest structure' }, 422);
    }
    return c.json({ manifest });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Failed to load manifest' }, 502);
  }
});

addonRoutes.post('/addons/catalog', async (c) => {
  const body = await c.req.json<{
    manifestUrl: string;
    type: string;
    catalogId: string;
    search?: string;
    extra?: Record<string, string>;
    optimizerConfig?: TitleOptimizerConfig;
  }>();

  if (!body.manifestUrl || !isSafeExternalUrl(body.manifestUrl)) {
    return c.json({ error: 'Invalid manifest URL' }, 400);
  }

  const extra: Record<string, string> = {};
  for (const [key, value] of Object.entries(body.extra ?? {})) {
    if (typeof value === 'string' && value !== '') extra[key] = value;
  }
  if (body.search && body.search.trim()) extra.search = body.search.trim();
  const url = addonResourceUrl(
    body.manifestUrl,
    'catalog',
    body.type,
    body.catalogId,
    Object.keys(extra).length > 0 ? extra : undefined,
  );

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return c.json({ metas: [] });
    const data = (await res.json()) as { metas?: StremioMetaPreview[] };
    const optConfig = body.optimizerConfig ?? DEFAULT_TITLE_OPTIMIZER_CONFIG;
    const metas = (data.metas ?? []).map((m) => ({
      ...m,
      name: optimizeTitle(m.name, optConfig).cleanTitle,
    }));
    return c.json({ metas });
  } catch {
    return c.json({ metas: [] });
  }
});

addonRoutes.post('/addons/meta', async (c) => {
  const body = await c.req.json<{ manifestUrl: string; type: string; id: string }>();
  const normalizedManifest = normalizeManifestUrl(body.manifestUrl || '');
  if (!normalizedManifest || !isSafeExternalUrl(normalizedManifest)) {
    return c.json({ error: 'Invalid manifest URL' }, 400);
  }

  const candidateTypes = [
    ...new Set(
      [
        body.type,
        'series',
        'tv',
        'movie',
        'channel',
        'other',
        'sport',
        'sports',
        'events',
        'live',
      ].filter((t): t is string => typeof t === 'string' && t.length > 0),
    ),
  ].slice(0, 5);

  try {
    let lastStatus = 404;
    let fallbackMeta: StremioMeta | null = null;
    for (const candidateType of candidateTypes) {
      const url = addonResourceUrl(normalizedManifest, 'meta', candidateType, body.id);
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      lastStatus = res.status;
      if (!res.ok) continue;
      const data = (await res.json()) as { meta?: StremioMeta };
      if (data.meta) {
        // Prefer metadata with videos (e.g. replay containers); otherwise keep the first hit.
        if (data.meta.videos?.length) return c.json({ meta: data.meta });
        if (!fallbackMeta) fallbackMeta = data.meta;
      }
    }
    if (fallbackMeta) return c.json({ meta: fallbackMeta });
    return c.json({ meta: null }, lastStatus === 404 ? 404 : 200);
  } catch {
    return c.json({ meta: null }, 502);
  }
});

function shouldQueryAddonForStreams(
  addon: InstalledAddon,
  mediaType: string,
  mediaId: string,
): boolean {
  if (!addon.enabled || !isSafeExternalUrl(addon.manifestUrl)) return false;

  const lowerUrl = addon.manifestUrl.toLowerCase();
  if (!addon.manifest) {
    if (lowerUrl.includes('v3-cinemeta.strem.io') || lowerUrl.includes('opensubtitles-v3.strem.io')) {
      return false;
    }
    return true;
  }

  const resources = addon.manifest.resources ?? [];
  const streamRes = resources.find((r) => (typeof r === 'string' ? r === 'stream' : r.name === 'stream'));
  if (!streamRes) return false;

  if (typeof streamRes === 'object') {
    if (Array.isArray(streamRes.types) && streamRes.types.length > 0 && !streamRes.types.includes(mediaType)) {
      return false;
    }
    const prefixes = streamRes.idPrefixes?.length ? streamRes.idPrefixes : addon.manifest.idPrefixes;
    if (Array.isArray(prefixes) && prefixes.length > 0) {
      if (!prefixes.some((p) => mediaId.startsWith(p))) return false;
    }
  } else if (Array.isArray(addon.manifest.idPrefixes) && addon.manifest.idPrefixes.length > 0) {
    if (!addon.manifest.idPrefixes.some((p) => mediaId.startsWith(p))) return false;
  }

  return true;
}

async function resolveCinemetaTitleMeta(
  env: WorkerEnv,
  mediaType: string,
  rawId: string,
): Promise<{ title?: string; releaseYear?: string } | null> {
  if (mediaType !== 'movie' && mediaType !== 'series') return null;
  const baseImdbId = rawId.split(':')[0]?.trim();
  if (!baseImdbId || !/^tt\d+$/i.test(baseImdbId)) return null;

  const cacheKey = `cinemeta:meta:${mediaType}:${baseImdbId}`;
  const cached = await getCachedJson<{ title?: string; releaseYear?: string }>(env, cacheKey);
  if (cached?.title) return cached;

  try {
    const res = await fetch(
      `https://v3-cinemeta.strem.io/meta/${encodeURIComponent(mediaType)}/${encodeURIComponent(baseImdbId)}.json`,
      { signal: AbortSignal.timeout(1800) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      meta?: { name?: string; releaseInfo?: string | number; year?: string | number };
    };
    const title = data.meta?.name?.trim();
    const rawYear = data.meta?.releaseInfo ?? data.meta?.year;
    const releaseYear = rawYear !== undefined && rawYear !== null ? String(rawYear).trim() : undefined;
    if (!title) return null;
    const info = { title, releaseYear };
    await setCachedJson(env, cacheKey, info, 86400);
    return info;
  } catch {
    return null;
  }
}

async function resolveImdbIdByCinemetaSearch(
  env: WorkerEnv,
  mediaType: string,
  title: string,
  releaseYear?: string | number,
): Promise<string | null> {
  if (mediaType !== 'movie' && mediaType !== 'series') return null;
  const cleanTitle = title.trim();
  if (!cleanTitle) return null;
  const norm = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const targetNorm = norm(cleanTitle);
  if (!targetNorm) return null;
  const yearStr =
    mediaType === 'movie' && releaseYear !== undefined && releaseYear !== null
      ? String(releaseYear).match(/(19[2-9]\d|20[0-3]\d)/)?.[1]
      : undefined;

  const cacheKey = `cinemeta:title-imdb:${mediaType}:${targetNorm}${yearStr ? `:${yearStr}` : ''}`;
  const cached = await getCachedJson<{ imdbId?: string }>(env, cacheKey);
  if (cached?.imdbId && /^tt\d+$/i.test(cached.imdbId)) return cached.imdbId;

  try {
    const res = await fetch(
      `https://v3-cinemeta.strem.io/catalog/${encodeURIComponent(mediaType)}/top/search=${encodeURIComponent(cleanTitle)}.json`,
      { signal: AbortSignal.timeout(2500) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      metas?: Array<{ id?: string; name?: string; releaseInfo?: string | number; year?: string | number }>;
    };
    const metas = data.metas ?? [];
    const hit = metas.find((m) => {
      if (!m.id || !/^tt\d+$/i.test(m.id) || !m.name) return false;
      if (norm(m.name) !== targetNorm) return false;
      if (yearStr) {
        const metaYear = String(m.releaseInfo ?? m.year ?? '').match(/(19[2-9]\d|20[0-3]\d)/)?.[1];
        if (metaYear && Math.abs(Number(metaYear) - Number(yearStr)) > 1) return false;
      }
      return true;
    });
    if (hit?.id) {
      await setCachedJson(env, cacheKey, { imdbId: hit.id }, 86400);
      return hit.id;
    }
  } catch {
    // Non-fatal; caller keeps original ID
  }
  return null;
}

addonRoutes.post('/addons/streams', async (c) => {
  const body = await c.req.json<{
    addons: InstalledAddon[];
    type: string;
    id: string;
    title?: string;
    releaseYear?: string | number;
    optimizerConfig?: TitleOptimizerConfig;
  }>();

  const optConfig = body.optimizerConfig ?? DEFAULT_TITLE_OPTIMIZER_CONFIG;
  const isVod = body.type === 'movie' || body.type === 'series';
  const tmdbKey = c.req.header('X-TMDB-Key')?.trim() || c.env.TMDB_API_KEY;

  // Resolve `tmdb:` IDs (e.g. `tmdb:57532:1:1`) to IMDb IDs (`tt3121722:1:1`) before querying addons
  // because Torrentio, Comet, Meteor, and most Stremio scrapers inside AIOStreams require `tt...` IDs.
  let resolvedStreamId = body.id;
  if (isVod && body.id.startsWith('tmdb:')) {
    resolvedStreamId = await resolveImdbIdForSubtitles(c.env, tmdbKey, body.type, body.id);
    if (resolvedStreamId.startsWith('tmdb:') && body.title?.trim()) {
      const parts = body.id.split(':');
      const suffix = parts.length > 2 ? `:${parts.slice(2).join(':')}` : '';
      const imdbFromCinemeta = await resolveImdbIdByCinemetaSearch(
        c.env,
        body.type,
        body.title,
        body.releaseYear,
      );
      if (imdbFromCinemeta) {
        resolvedStreamId = `${imdbFromCinemeta}${suffix}`;
      }
    }
  }

  const enabledAddons = (body.addons ?? []).filter((a) =>
    shouldQueryAddonForStreams(a, body.type, resolvedStreamId),
  );

  const expectedMetaPromise =
    !body.title?.trim() && isVod && /^tt\d+/i.test(resolvedStreamId)
      ? resolveCinemetaTitleMeta(c.env, body.type, resolvedStreamId)
      : Promise.resolve(null);

  const [results, fetchedMeta] = await Promise.all([
    Promise.allSettled(
      enabledAddons.map(async (addon) => {
        const url = addonResourceUrl(addon.manifestUrl, 'stream', body.type, resolvedStreamId);
        const res = await fetch(url, { signal: AbortSignal.timeout(18000) });
        if (!res.ok) return [] as ResolvedStream[];
        const payload = (await res.json()) as { streams?: StremioStream[] };

        return (payload.streams ?? [])
          .filter((stream) => !isBlockedDrmOrDashStream(stream))
          .map((stream, index): ResolvedStream => {
            const raw = [stream.name, stream.title, stream.description].filter(Boolean).join(' · ') || 'Stream';
            const optimized = optimizeTitle(stream.title ?? stream.name ?? raw, optConfig);
            const fullText = `${raw} ${stream.behaviorHints?.filename ?? ''} ${stream.url ?? ''}`;
            const audioTag = detectAudioTag(fullText);
            const sizeText = extractFileSize(fullText);
            const webReady = isWebReadyStream(stream, fullText, audioTag);
            const languages = detectStreamLanguages(fullText);
            const badges = {
              ...optimized.extractedBadges,
              ...(languages.length > 0 ? { language: languages.join(' / ') } : {}),
            };
            return {
              id: `${addon.id}-${index}-${stream.infoHash ?? stream.url ?? index}`,
              addonId: addon.id,
              addonName: addon.name,
              rawTitle: raw,
              cleanTitle: optimized.cleanTitle,
              subtitle: stream.description || stream.behaviorHints?.filename || addon.name,
              filename: stream.behaviorHints?.filename,
              url: stream.url,
              infoHash: stream.infoHash,
              fileIdx: stream.fileIdx,
              badges,
              languages,
              originalIndex: index,
              isDebridCached:
                /\[(?:rd|tb|ad|pm|ed|dl|oc)\+\]|⚡|cached|instant/i.test(raw) &&
                !/⏳|\[(?:rd|tb|ad|pm|ed)\s*(?:download|-)\]|uncached/i.test(raw),
              webCompatible: webReady,
              bingeGroup: stream.behaviorHints?.bingeGroup,
              audioTag,
              sizeText,
              webAudioSafe: webReady,
            };
          });
      }),
    ),
    expectedMetaPromise,
  ]);

  const rawStreams: ResolvedStream[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') {
      rawStreams.push(...r.value);
    }
  }

  // Filter out wrong-title/wrong-year/featurette streams (e.g. mockbuster "Doomsday Avengers" for "Avengers: Doomsday").
  const expectedTitle = body.title?.trim() || fetchedMeta?.title;
  const expectedYear =
    body.type === 'movie'
      ? body.releaseYear !== undefined && body.releaseYear !== null && String(body.releaseYear).trim() !== ''
        ? body.releaseYear
        : fetchedMeta?.releaseYear
      : undefined;

  const titleMatchedStreams =
    isVod && expectedTitle
      ? rawStreams.filter(
          (s) => !isMismatchedVodStreamTitle(`${s.rawTitle} ${s.subtitle ?? ''}`, expectedTitle, expectedYear),
        )
      : rawStreams;

  // Enforce 720p minimum for VOD streams whenever at least one >= 720p/unlabelled stream exists.
  const hdOrBetter = titleMatchedStreams.filter(
    (s) => !isBelow720pStream(`${s.rawTitle} ${s.subtitle ?? ''}`, s.badges.resolution),
  );
  const streams = hdOrBetter.length > 0 ? hdOrBetter : titleMatchedStreams;

  return c.json({ streams });
});

addonRoutes.post('/debrid/verify', async (c) => {
  const body = await c.req.json<{ provider: DebridProvider; apiKey: string }>();
  if (!body.apiKey?.trim()) {
    return c.json({ valid: false, error: 'Missing API key' }, 400);
  }

  try {
    if (body.provider === 'real-debrid') {
      const res = await fetch('https://api.real-debrid.com/rest/1.0/user', {
        headers: { Authorization: `Bearer ${body.apiKey.trim()}` },
      });
      if (!res.ok) return c.json({ valid: false, error: `HTTP ${res.status}` }, 401);
      const user = (await res.json()) as { username?: string; expiration?: string; type?: string };
      return c.json({
        valid: true,
        username: user.username,
        expiresAt: user.expiration,
        tier: user.type,
      });
    }

    const res = await fetch('https://api.torbox.app/v1/api/user/me', {
      headers: { Authorization: `Bearer ${body.apiKey.trim()}` },
    });
    if (!res.ok) return c.json({ valid: false, error: `HTTP ${res.status}` }, 401);
    const data = (await res.json()) as { data?: { email?: string; plan?: number; premium_expires_at?: string } };
    return c.json({
      valid: true,
      username: data.data?.email ?? 'TorBox User',
      expiresAt: data.data?.premium_expires_at,
    });
  } catch (err) {
    return c.json({ valid: false, error: err instanceof Error ? err.message : 'Verification failed' }, 502);
  }
});

addonRoutes.post('/debrid/resolve', async (c) => {
  const body = await c.req.json<{
    provider: DebridProvider;
    infoHash?: string;
    magnet?: string;
    link?: string;
    fileIdx?: number;
  }>();

  const rdToken = c.req.header('X-RD-Token');
  const tbToken = c.req.header('X-TorBox-Token');

  if (body.provider === 'real-debrid') {
    if (!rdToken) return c.json({ error: 'Missing X-RD-Token header' }, 401);
    const headers = { Authorization: `Bearer ${rdToken}` };

    if (body.link && isSafeExternalUrl(body.link)) {
      const unrestrict = await fetch('https://api.real-debrid.com/rest/1.0/unrestrict/link', {
        method: 'POST',
        headers,
        body: new URLSearchParams({ link: body.link }),
      });
      if (!unrestrict.ok) return c.json({ error: 'Real-Debrid unrestrict failed' }, 502);
      const data = (await unrestrict.json()) as { download?: string; filename?: string };
      return c.json({ url: data.download, filename: data.filename });
    }

    const magnet =
      body.magnet || (body.infoHash ? `magnet:?xt=urn:btih:${body.infoHash}` : undefined);
    if (!magnet) return c.json({ error: 'Missing magnet, infoHash, or link' }, 400);

    const addRes = await fetch('https://api.real-debrid.com/rest/1.0/torrents/addMagnet', {
      method: 'POST',
      headers,
      body: new URLSearchParams({ magnet }),
    });
    if (!addRes.ok) return c.json({ error: 'Real-Debrid addMagnet failed' }, 502);
    const added = (await addRes.json()) as { id: string };

    await fetch(`https://api.real-debrid.com/rest/1.0/torrents/selectFiles/${added.id}`, {
      method: 'POST',
      headers,
      body: new URLSearchParams({ files: body.fileIdx !== undefined ? String(body.fileIdx + 1) : 'all' }),
    });

    const infoRes = await fetch(`https://api.real-debrid.com/rest/1.0/torrents/info/${added.id}`, {
      headers,
    });
    const info = (await infoRes.json()) as { links?: string[] };
    const firstLink = info.links?.[0];
    if (!firstLink) {
      return c.json({ status: 'caching', message: 'Torrent queued on Real-Debrid' }, 202);
    }

    const unrestrict = await fetch('https://api.real-debrid.com/rest/1.0/unrestrict/link', {
      method: 'POST',
      headers,
      body: new URLSearchParams({ link: firstLink }),
    });
    const unrestricted = (await unrestrict.json()) as { download?: string; filename?: string };
    return c.json({ url: unrestricted.download, filename: unrestricted.filename });
  }

  // TorBox resolution
  if (!tbToken) return c.json({ error: 'Missing X-TorBox-Token header' }, 401);
  const magnet = body.magnet || (body.infoHash ? `magnet:?xt=urn:btih:${body.infoHash}` : undefined);
  if (!magnet) return c.json({ error: 'Missing magnet or infoHash' }, 400);

  const createRes = await fetch('https://api.torbox.app/v1/api/torrents/createtorrent', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tbToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ magnet }),
  });
  if (!createRes.ok) return c.json({ error: 'TorBox create torrent failed' }, 502);
  const created = (await createRes.json()) as { data?: { torrent_id?: number } };
  const torrentId = created.data?.torrent_id;
  if (!torrentId) return c.json({ error: 'TorBox returned no torrent_id' }, 502);

  const dlRes = await fetch(
    `https://api.torbox.app/v1/api/torrents/requestdl?token=${encodeURIComponent(tbToken)}&torrent_id=${torrentId}&file_id=${body.fileIdx ?? 0}`,
  );
  const dlData = (await dlRes.json()) as { data?: string };
  return c.json({ url: dlData.data });
});

const SUB_LANG_LABELS: Record<string, string> = {
  eng: 'English',
  en: 'English',
  spa: 'Spanish',
  esp: 'Spanish',
  es: 'Spanish',
  fra: 'French',
  fre: 'French',
  fr: 'French',
  deu: 'German',
  ger: 'German',
  de: 'German',
  ita: 'Italian',
  it: 'Italian',
  por: 'Portuguese',
  pt: 'Portuguese',
  pob: 'Portuguese (Brazil)',
  'pt-br': 'Portuguese (Brazil)',
  jpn: 'Japanese',
  ja: 'Japanese',
  kor: 'Korean',
  ko: 'Korean',
  zho: 'Chinese',
  chi: 'Chinese',
  zh: 'Chinese',
  chs: 'Chinese',
  cht: 'Chinese',
  ara: 'Arabic',
  ar: 'Arabic',
  hin: 'Hindi',
  hi: 'Hindi',
  rus: 'Russian',
  ru: 'Russian',
  nld: 'Dutch',
  dut: 'Dutch',
  nl: 'Dutch',
  pol: 'Polish',
  pl: 'Polish',
  tur: 'Turkish',
  tr: 'Turkish',
  ukr: 'Ukrainian',
  uk: 'Ukrainian',
  swe: 'Swedish',
  sv: 'Swedish',
  dan: 'Danish',
  da: 'Danish',
  nor: 'Norwegian',
  no: 'Norwegian',
  fin: 'Finnish',
  fi: 'Finnish',
  gre: 'Greek',
  ell: 'Greek',
  el: 'Greek',
  heb: 'Hebrew',
  he: 'Hebrew',
  cze: 'Czech',
  ces: 'Czech',
  cs: 'Czech',
  hun: 'Hungarian',
  hu: 'Hungarian',
  rum: 'Romanian',
  ron: 'Romanian',
  ro: 'Romanian',
  tha: 'Thai',
  th: 'Thai',
  vie: 'Vietnamese',
  vi: 'Vietnamese',
  ind: 'Indonesian',
  id: 'Indonesian',
  may: 'Malay',
  msa: 'Malay',
  ms: 'Malay',
};

function formatSubLang(code?: string): string {
  if (!code) return 'Unknown';
  const norm = code.trim().toLowerCase();
  if (SUB_LANG_LABELS[norm]) return SUB_LANG_LABELS[norm];
  const base = norm.split(/[-_]/)[0];
  if (SUB_LANG_LABELS[base]) return SUB_LANG_LABELS[base];
  return code.toUpperCase();
}

const SUBTITLE_ADDON_NAME_RE = /subsense|subdl|subsource|opensub|subtitle|podnapisi|addic7ed/i;

const EXPLICIT_FILENAME_LANG_RE =
  /(?:^|[\s._(\[-])(malay|indonesian|arabic|vietnamese|turkish|spanish|french|german|italian|portuguese|russian|polish|dutch|hindi|korean|japanese|chinese|thai|hebrew|greek|romanian|hungarian|czech|ukrainian|swedish|danish|norwegian|finnish)(?:[\s._)\]-]*\.(?:srt|vtt|ass|ssa|sub))$/i;

function resolveSubtitleLangLabel(rawLang: string | undefined, detail: string): string {
  const base = formatSubLang(rawLang);
  if (base.toLowerCase() === 'english' && detail) {
    const m = detail.trim().match(EXPLICIT_FILENAME_LANG_RE);
    if (m?.[1]) {
      return m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
    }
  }
  return base;
}

type SubtitleProbeStatus = 'ok' | 'stub' | 'dc_blocked' | 'dead';
interface SubtitleProbeVerdict {
  status: SubtitleProbeStatus;
  bytes?: number;
}

async function readBoundedPrefix(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!body) return { bytes: new Uint8Array(0), truncated: false };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        truncated = true;
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore stream cancel errors
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return { bytes: merged, truncated };
}

function decodeProbeBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le', { fatal: false }).decode(bytes.subarray(2));
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be', { fatal: false }).decode(bytes.subarray(2));
    }
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function looksLikeValidSubtitleText(raw: string): boolean {
  const clean = raw.replace(/^\uFEFF/, '').trimStart();
  if (clean.length < 20) return false;
  const headLower = clean.slice(0, 120).toLowerCase();
  if (
    headLower.startsWith('<!doctype') ||
    headLower.startsWith('<html') ||
    headLower.startsWith('<head') ||
    headLower.startsWith('<body') ||
    headLower.startsWith('<?xml')
  ) {
    return false;
  }
  // Reject JSON error payloads (while keeping MicroDVD {start}{end} lines)
  if (clean.startsWith('{') && !/^\{\d+\}\{\d+\}/.test(clean)) {
    return false;
  }
  if (/^WEBVTT/i.test(clean)) return true;
  if (clean.includes('-->')) return true;
  if (/\[Script Info\]/i.test(clean) || /\[Events\]/i.test(clean) || /^Dialogue:\s*\d+,/m.test(clean)) {
    return true;
  }
  if (/^\{\d+\}\{\d+\}/m.test(clean)) return true;
  return false;
}

async function sha256ShortHex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf).subarray(0, 12))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function probeSubtitleUrl(env: WorkerEnv, url: string): Promise<SubtitleProbeVerdict> {
  const cacheKey = `sub:probe:v2:${await sha256ShortHex(url)}`;
  const cached = await getCachedJson<SubtitleProbeVerdict>(env, cacheKey);
  if (
    cached &&
    (cached.status === 'ok' ||
      cached.status === 'stub' ||
      cached.status === 'dc_blocked' ||
      cached.status === 'dead')
  ) {
    return cached;
  }

  let verdict: SubtitleProbeVerdict = { status: 'dead' };
  try {
    const { response: res } = await fetchSafeExternal(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 13; TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/vtt, text/plain, application/x-subrip, */*',
        Range: 'bytes=0-8191',
      },
      signal: AbortSignal.timeout(3200),
    });

    if (res.ok) {
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const isBadMime =
        contentType.includes('text/html') ||
        contentType.includes('application/json') ||
        contentType.startsWith('image/') ||
        contentType.startsWith('video/') ||
        contentType.startsWith('audio/');

      // Determine total file size from Content-Range (206) or Content-Length (200)
      let knownTotalBytes: number | undefined;
      const contentRange = res.headers.get('content-range');
      const rangeMatch = contentRange?.match(/\/(\d+)\s*$/);
      if (rangeMatch) {
        knownTotalBytes = Number(rangeMatch[1]);
      } else if (res.status === 200) {
        const cl = Number(res.headers.get('content-length'));
        if (Number.isFinite(cl) && cl > 0) knownTotalBytes = cl;
      }

      const { bytes, truncated } = await readBoundedPrefix(res.body, 8192);
      if (knownTotalBytes === undefined && !truncated) {
        knownTotalBytes = bytes.length;
      }

      const isPgs = bytes.length >= 3 && bytes[0] === 0x50 && bytes[1] === 0x47 && bytes[2] === 0x00;
      const isGzip = bytes.length >= 3 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08;
      const isZip =
        bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

      if (!isBadMime && !isPgs && bytes.length >= 24) {
        let valid = false;
        let effectiveTextBytes: number | undefined = knownTotalBytes;
        if (isGzip) {
          try {
            const inflatedStream = new Response(new Uint8Array(bytes)).body?.pipeThrough(
              new DecompressionStream('gzip'),
            );
            if (inflatedStream) {
              const { bytes: inflated, truncated: inflatedTruncated } = await readBoundedPrefix(
                inflatedStream,
                8192,
              );
              if (inflated.length > 0) {
                valid = looksLikeValidSubtitleText(decodeProbeBytes(inflated));
                effectiveTextBytes = inflatedTruncated || truncated ? 8192 : inflated.length;
              } else if (res.status === 206 || truncated) {
                // Partial 206 range of a gzipped subtitle cannot always flush before the cut
                valid = true;
                effectiveTextBytes = 8192;
              }
            }
          } catch {
            // Partial 206 range truncated mid-gzip stream — valid gzip header & non-HTML MIME
            valid = res.status === 206 || truncated;
            effectiveTextBytes = 8192;
          }
        } else if (isZip) {
          valid = true;
          // Compressed ZIP files are much smaller than plaintext; only treat tiny <900B ZIPs as stubs.
          effectiveTextBytes = knownTotalBytes !== undefined && knownTotalBytes >= 900 ? 8192 : knownTotalBytes;
        } else {
          valid = looksLikeValidSubtitleText(decodeProbeBytes(bytes));
        }

        if (valid) {
          const isStub = effectiveTextBytes !== undefined && effectiveTextBytes < 3000;
          verdict = { status: isStub ? 'stub' : 'ok', bytes: effectiveTextBytes };
        }
      }
    } else {
      // Detect datacenter-IP anti-bot challenges (e.g. dl.opensubtitles.org Anubis HTTP 401)
      // that block Cloudflare Worker proxy probes but succeed from residential TV clients.
      const host = (() => {
        try {
          return new URL(url).hostname.toLowerCase();
        } catch {
          return '';
        }
      })();
      if (
        (res.status === 401 || res.status === 403) &&
        /(?:^|\.)opensubtitles\.org$/i.test(host)
      ) {
        const { bytes: errBytes } = await readBoundedPrefix(res.body, 1024);
        const errHead = decodeProbeBytes(errBytes).toLowerCase();
        if (errHead.includes('anubis') || errHead.includes('not a bot') || errHead.includes('<!doctype')) {
          verdict = { status: 'dc_blocked' };
        }
      } else {
        try {
          await res.body?.cancel();
        } catch {
          // ignore cancel error
        }
      }
    }
  } catch {
    verdict = { status: 'dead' };
  }

  await setCachedJson(env, cacheKey, verdict, verdict.status === 'dead' ? 600 : 1800);
  return verdict;
}

function extractOpenSubtitlesFileId(url: string): string | null {
  const m = url.match(/(?:\/id\/|\/file\/)(\d{6,12})(?:\.srt|\.vtt|\.sub|[/?#]|$)/i);
  return m ? m[1] : null;
}

async function resolveSubtitleAddonManifest(
  env: WorkerEnv,
  addon: InstalledAddon,
): Promise<StremioManifest | null> {
  if (addon.manifest && Array.isArray(addon.manifest.resources)) {
    return addon.manifest;
  }
  const cacheKey = `addon:manifest:v2:${addon.manifestUrl}`;
  const cached = await getCachedJson<StremioManifest>(env, cacheKey);
  if (cached) return cached;

  try {
    const { response: res } = await fetchSafeExternal(addon.manifestUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'CitadelTV/2.1' },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const manifest = (await res.json()) as StremioManifest;
    if (manifest && Array.isArray(manifest.resources)) {
      await setCachedJson(env, cacheKey, manifest, 21600);
      return manifest;
    }
  } catch {
    // Non-fatal; caller falls back to name/URL heuristic
  }
  return null;
}

async function resolveImdbIdForSubtitles(
  env: WorkerEnv,
  tmdbKey: string | undefined,
  mediaType: string,
  rawId: string,
): Promise<string> {
  if (!rawId.startsWith('tmdb:') || !tmdbKey) return rawId;
  const parts = rawId.split(':');
  const tmdbNum = parts[1];
  if (!tmdbNum || !/^\d+$/.test(tmdbNum)) return rawId;
  const suffix = parts.length > 2 ? `:${parts.slice(2).join(':')}` : '';
  const tmdbType = mediaType === 'series' ? 'tv' : 'movie';
  const cacheKey = `tmdb:ext-imdb:${tmdbType}:${tmdbNum}`;

  const cached = await getCachedJson<{ imdbId?: string }>(env, cacheKey);
  if (cached?.imdbId && cached.imdbId.startsWith('tt')) {
    return `${cached.imdbId}${suffix}`;
  }

  try {
    const res = await fetch(
      `https://api.themoviedb.org/3/${tmdbType}/${tmdbNum}/external_ids?api_key=${encodeURIComponent(tmdbKey)}`,
      { signal: AbortSignal.timeout(4500) },
    );
    if (!res.ok) return rawId;
    const data = (await res.json()) as { imdb_id?: string | null };
    if (data.imdb_id && data.imdb_id.startsWith('tt')) {
      await setCachedJson(env, cacheKey, { imdbId: data.imdb_id }, 86400);
      return `${data.imdb_id}${suffix}`;
    }
  } catch {
    // Keep original ID if external_ids lookup fails
  }
  return rawId;
}

const SUB_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'part', 'movie', 'series', 'film', 'episode', 'season',
]);

const SUB_TECH_TOKENS = new Set([
  '1080p', '2160p', '720p', '480p', '360p', '4k', 'uhd', 'fhd', 'hd', 'sd',
  'hdr', 'hdr10', 'hdr10plus', 'dv', 'dovi', 'dolby', 'vision', 'sdr', '10bit', '8bit',
  'web', 'dl', 'webdl', 'webrip', 'bluray', 'bdrip', 'brrip', 'remux', 'hdtv', 'dvdrip', 'hdrip', 'cam', 'ts', 'tc',
  'x264', 'x265', 'h264', 'h265', 'hevc', 'avc', 'av1', 'xvid', 'mpeg2',
  'aac', 'ac3', 'eac3', 'ddp', 'dd5', 'ddp5', 'dts', 'dtshd', 'atmos', 'truehd', 'flac', 'mp3', 'opus', 'pcm', 'lpcm',
  'amzn', 'nf', 'netflix', 'dsnp', 'atvp', 'apple', 'hulu', 'hmax', 'max', 'pcok', 'pmtp', 'stan', 'crav', 'roku', 'it', 'itunes',
  'eng', 'english', 'spa', 'spanish', 'fre', 'fra', 'french', 'ger', 'deu', 'german', 'ita', 'italian', 'por', 'portuguese',
  'jpn', 'japanese', 'kor', 'korean', 'zho', 'chi', 'chinese', 'hin', 'hindi', 'ara', 'arabic', 'rus', 'russian', 'dut', 'nld', 'dutch',
  'pol', 'polish', 'tur', 'turkish', 'ukr', 'ukrainian', 'swe', 'dan', 'nor', 'fin', 'gre', 'heb', 'cze', 'hun', 'ron', 'tha', 'vie', 'ind',
  'srt', 'vtt', 'ass', 'ssa', 'sub', 'subs', 'subtitle', 'subtitles', 'sdh', 'forced', 'hi', 'cc', 'signs', 'songs',
  'proper', 'repack', 'rerip', 'internal', 'extended', 'unrated', 'theatrical', 'directors', 'cut', 'edition', 'imax',
  'subsense', 'opensubtitles', 'subdl', 'subsource', 'animetosho', 'wyzie', 'podnapisi', 'addic7ed',
  'yify', 'yts', 'rarbg', 'flux', 'ntb', 'sparks', 'evo', 'tgx', 'psa', 'successfulcrab', 'playweb',
  'multi', 'dual', 'audio', 'dub', 'dubbed', 'hybrid', 'nf', 'retail', 'complete', 'pack', 'hd',
]);

const RIP_SOURCE_GROUPS: Array<{ kind: string; re: RegExp }> = [
  { kind: 'bluray', re: /\b(?:blu-?ray|bdrip|brrip|remux)\b/i },
  { kind: 'webdl', re: /\b(?:web-?dl|webdl)\b/i },
  { kind: 'webrip', re: /\b(?:web-?rip|webrip)\b/i },
  { kind: 'hdtv', re: /\bhdtv\b/i },
  { kind: 'dvd', re: /\b(?:dvd-?rip|dvdscr|dvd)\b/i },
];

const PROVIDER_RE = /\b(amzn|nf|netflix|dsnp|atvp|hmax|hulu|pcok|pmtp)\b/i;
const FORCED_SUB_RE = /\b(forced|signs\s*(?:&|and|\/)?\s*songs|signs\s+only|songs\s+only|non[- ]?english\s+parts?)\b/i;
const SDH_SUB_RE = /\b(sdh|hearing\s*impaired|\[hi\]|\(hi\)|·\s*hi\b)/i;
const SPLIT_DISC_SUB_RE = /\b(?:cd|disc|disk)[\s._-]*[1-9]\b/i;
const BITMAP_SUB_RE =
  /\[(?:pgs|sup|vobsub|dvdsub|dvb|bitmap|sub\/idx|idx\/sub)\]|\.(?:sup|idx)(?:\.(?:xz|gz|bz2|zip))?(?:[?#\s"']|$)/i;
const MACHINE_TRANSLATED_SUB_RE = /\b(?:subtitlecat|machine[\s._-]*translat|google[\s._-]*translat)\b|(?:^|[·|]\s*)ai(?:\s*[·|]|$)/i;
const ANIMETOSHO_RE = /\banimetosho\b/i;
const SUBDL_RE = /\bsubdl\b/i;

function normalizeAlphaNum(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compactAlphaNum(input: string): string {
  return normalizeAlphaNum(input).replace(/\s+/g, '');
}

function extractCleanSubtitleFilename(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const extMatch = trimmed.match(/[^\s/\\|\n]+\.(?:mkv|mp4|avi|mov|m4v|webm)/i);
  if (extMatch) return extMatch[0].slice(0, 180);

  // Pick the most release-like line from multi-line AIOStreams / Debrid titles
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 6);
  const scored = lines
    .map((line) => {
      const cleaned = line
        .replace(/^\[[^\]]+\]\s*/g, '')
        .replace(/\|.*$/g, '')
        .trim();
      let score = 0;
      if (/S\d{1,2}\s*E\d{1,3}/i.test(cleaned)) score += 3;
      if (/\b(?:2160p|1080p|720p|480p|4k)\b/i.test(cleaned)) score += 2;
      if (/\b(?:web-?dl|webrip|bluray|remux|hdtv|x264|x265|hevc|av1)\b/i.test(cleaned)) score += 3;
      if (/\b(?:19|20)\d{2}\b/.test(cleaned)) score += 1;
      if (/[.-]/.test(cleaned)) score += 1;
      return { cleaned, score };
    })
    .sort((a, b) => b.score - a.score);
  return scored[0] && scored[0].score >= 3 ? scored[0].cleaned.slice(0, 180) : '';
}

function detectRipSource(text: string): string | null {
  for (const g of RIP_SOURCE_GROUPS) {
    if (g.re.test(text)) return g.kind;
  }
  return null;
}

function detectReleaseGroup(text: string): string | null {
  const withoutExt = text.replace(/\.(?:srt|vtt|ass|ssa|sub|mkv|mp4|avi|mov|m4v|webm)$/i, '').trim();
  // 1) Anime bracketed fansub/rip group prefix (e.g. [SubsPlease], [Erai-raws], [Judas], [EMBER], [THORA])
  const cleanedPrefix = withoutExt
    .replace(/^(?:opensubtitles|animetosho|subdl|subsource|subsense|podnapisi|addic7ed)\b[^·|\n]*[·|]\s*/gi, '')
    .replace(/\[(?:srt|vtt|ass|ssa|hi|sdh)\]\s*[·|]?\s*/gi, '')
    .trim();
  const bracketMatch = cleanedPrefix.match(/^\[([A-Za-z0-9][A-Za-z0-9._-]{1,20})\]/);
  if (bracketMatch) {
    const bg = bracketMatch[1].toLowerCase();
    if (!/^\d+$/.test(bg) && !SUB_TECH_TOKENS.has(bg) && !/^(?:bd|bd1080p|1080p|720p|480p|hevc|x265|x264|dual|multi|dub|sub)$/i.test(bg)) {
      return bg;
    }
  }
  // 2) Standard Western -ReleaseGroup suffix (e.g. -NTb, -SPARKS, -THORA)
  const m = withoutExt.match(/-([A-Za-z0-9]{2,16})(?:\s|$|\[|\(|\.)/);
  if (!m) return null;
  const g = m[1].toLowerCase();
  if (/^\d+$/.test(g) || SUB_TECH_TOKENS.has(g)) return null;
  return g;
}

function extractEpisodePairs(text: string): Array<{ s: number; e: number }> {
  const pairs: Array<{ s: number; e: number }> = [];
  const seRe = /\bS(\d{1,2})\s*[-.]?\s*E(\d{1,3})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = seRe.exec(text)) !== null) {
    pairs.push({ s: Number(m[1]), e: Number(m[2]) });
  }
  const xRe = /\b(\d{1,2})x(\d{2,3})\b/gi;
  while ((m = xRe.exec(text)) !== null) {
    pairs.push({ s: Number(m[1]), e: Number(m[2]) });
  }
  return pairs;
}

function extractSeasonOnlyNumbers(text: string): number[] {
  const seasons: number[] = [];
  const re = /\b(?:S(\d{1,2})|Season\s+(\d{1,2})|(\d{1,2})(?:st|nd|rd|th)\s+Season)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const num = Number(m[1] || m[2] || m[3]);
    if (Number.isFinite(num) && num >= 0 && num <= 50) seasons.push(num);
  }
  return seasons;
}

function tokenizeTitleWords(text: string): string[] {
  return normalizeAlphaNum(text)
    .split(' ')
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !SUB_STOP_WORDS.has(w) && !SUB_TECH_TOKENS.has(w));
}

function isValidSubtitleForTarget(
  detail: string,
  url: string,
  target: {
    type: string;
    imdbId?: string;
    title?: string;
    year?: number;
    season?: number;
    episode?: number;
  },
): boolean {
  let decodedUrlTail = '';
  try {
    decodedUrlTail = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
  } catch {
    decodedUrlTail = '';
  }
  const inspect = `${detail} ${decodedUrlTail}`.trim();

  // Reject junk sample/trailer/teaser, split multi-CD (CD1/CD2/CD3) partial files, and
  // binary image-based subtitles ([PGS]/Blu-ray .sup, VobSub .idx) that cannot render as text.
  if (/\b(sample|trailer|teaser)\b/i.test(inspect)) return false;
  if (SPLIT_DISC_SUB_RE.test(inspect)) return false;
  if (BITMAP_SUB_RE.test(`${inspect} ${url}`)) return false;
  // Decode base64 AnimeTosho proxy payloads (e.g. /proxy/<b64>) to catch binary .sup.xz files
  const proxyB64Match = url.match(/\/proxy\/([A-Za-z0-9_-]{16,})/);
  if (proxyB64Match) {
    try {
      const padded = proxyB64Match[1].replace(/-/g, '+').replace(/_/g, '/');
      const decodedProxy = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
      if (BITMAP_SUB_RE.test(decodedProxy)) return false;
    } catch {
      // Ignore invalid base64
    }
  }

  // 1. Explicit IMDb ID mismatch -> hard reject
  if (target.imdbId) {
    const targetImdbLower = target.imdbId.toLowerCase();
    const imdbMatches = `${detail} ${url}`.match(/tt\d{6,9}/gi) ?? [];
    if (imdbMatches.length > 0 && !imdbMatches.some((id) => id.toLowerCase() === targetImdbLower)) {
      return false;
    }
  }

  // 2. Wrong episode / wrong season / season pack check for TV series
  const isSeries = target.type === 'series' || target.type === 'tv';
  let hasExactEpisodeMatch = false;
  if (isSeries && target.season !== undefined && target.episode !== undefined) {
    const pairs = extractEpisodePairs(inspect);
    if (pairs.length > 0) {
      hasExactEpisodeMatch = pairs.some((p) => p.s === target.season && p.e === target.episode);
      if (!hasExactEpisodeMatch) return false;
    } else {
      const seasonsOnly = extractSeasonOnlyNumbers(inspect);
      if (seasonsOnly.length > 0 && !seasonsOnly.includes(target.season)) {
        return false;
      }
      if (/\b(complete\s+season|season\.?pack|s\d{1,2}\.complete)\b/i.test(inspect)) {
        return false;
      }
      // Accept explicit episode-number hints (e.g. "ep 14", "episode 14") when queried by exact IMDb S:E
      const epOnlyRe = new RegExp(`\\b(?:ep(?:isode)?\\.?\\s*0*${target.episode})\\b`, 'i');
      if (epOnlyRe.test(inspect)) {
        hasExactEpisodeMatch = true;
      }
    }
  }

  // 3. Explicit wrong year check for movies ONLY (multi-season TV episodes often include season air year,
  // e.g. X-Men premiered in 1992 while Season 4 aired in 1995 — rejecting by premiere year drops valid subs).
  if (!isSeries && target.year && target.year >= 1920 && target.year <= 2035 && detail) {
    const years = [...detail.matchAll(/(?<!\d)(19[2-9]\d|20[0-3]\d)(?!\d)/g)]
      .map((m) => Number(m[1]))
      .filter((y) => y !== 2160 && y !== 1080);
    if (years.length > 0 && !years.some((y) => Math.abs(y - target.year!) <= 1)) {
      return false;
    }
  }

  // 4. Explicit wrong movie/show title check:
  // Strip aggregator prefixes ("OpenSubtitles · [SRT] ·") first so episode-prefixed subtitles like
  // "OpenSubtitles · [SRT] · S04E14 - Beyond Good And Evil.srt" produce empty cleanedDetail and pass,
  // while wrong-show release names ("Completely.Different.Show.S01E03.WEB-DL.srt") are still rejected.
  // Skip title-word rejection for AnimeTosho entries because AnimeTosho matches by AniDB/IMDb ID
  // and commonly names releases in Japanese romaji (e.g. "Hauru no Ugoku Shiro", "Shingeki no Kyojin").
  if (target.title && detail && !ANIMETOSHO_RE.test(detail)) {
    // Strip leading aggregator prefixes like "OpenSubtitles · [SRT] ·" before comparing title words
    const withoutProviderPrefix = detail
      .replace(/^(?:opensubtitles|subdl|subsource|subsense|podnapisi|addic7ed|animetosho)\b[^·|\n]*[·|]\s*/gi, '')
      .replace(/\[(?:srt|vtt|ass|ssa|hi|sdh)\]\s*[·|]?\s*/gi, '')
      .trim();
    const cleanedDetail = withoutProviderPrefix
      .replace(/\bS\d{1,2}\s*E\d{1,3}\b.*$/i, '')
      .replace(/\b(?:19[2-9]\d|20[0-3]\d)\b.*$/i, '')
      .trim();
    const targetWords = tokenizeTitleWords(target.title);
    const detailWords = tokenizeTitleWords(cleanedDetail);
    // For movies, reject mismatched titles when >=2 words don't overlap; for TV series without SxxEyy,
    // only reject when it looks like a full multi-word release string (contains rip/codec/resolution tags)
    // so plain episode-name subtitles (e.g. "Night of the Sentinels Part 1.srt") are never dropped.
    const looksLikeReleaseName = /\b(?:2160p|1080p|720p|480p|web-?dl|webrip|bluray|bdrip|dvdrip|hdtv|x264|x265|hevc)\b/i.test(detail);
    if (targetWords.length >= 1 && detailWords.length >= 2 && (!isSeries || looksLikeReleaseName)) {
      const targetCompact = compactAlphaNum(target.title);
      const detailCompact = compactAlphaNum(cleanedDetail);
      const containsCompact =
        targetCompact.length >= 4 &&
        detailCompact.length >= 4 &&
        (detailCompact.includes(targetCompact) || targetCompact.includes(detailCompact));
      if (!containsCompact) {
        const targetSet = new Set(targetWords);
        const overlap = detailWords.filter((w) => targetSet.has(w)).length;
        if (overlap === 0) return false;
      }
    }
  }

  return true;
}

function scoreSubtitleSync(
  detail: string,
  addonName: string,
  streamFilename: string,
  targetSeason?: number,
  targetEpisode?: number,
  upstreamSource?: string,
): { score: number; isForced: boolean } {
  const isForced = FORCED_SUB_RE.test(detail);
  const isSdh = SDH_SUB_RE.test(detail);
  const sourceText = `${upstreamSource ?? ''} ${detail}`;
  let score = 0;

  if (/subsense/i.test(addonName)) {
    score += 14;
  } else if (!/opensubtitles\s*v3/i.test(addonName)) {
    score += 8;
  }

  // AnimeTosho extracts official muxed BluRay/Crunchyroll/HIDIVE subtitle tracks directly from anime
  // releases; prioritize it strongly and demote machine-translated SubtitleCat/AI tracks.
  if (ANIMETOSHO_RE.test(sourceText)) {
    score += 32;
  } else if (SUBDL_RE.test(sourceText)) {
    score += 10;
  }
  if (MACHINE_TRANSLATED_SUB_RE.test(sourceText)) {
    score -= 40;
  }
  if (/[·|]\s*full\b|\bfull\s+(?:dialogue|subtitles?)\b/i.test(detail)) {
    score += 8;
  }
  if (/\[(?:srt|vtt)\]/i.test(detail)) {
    score += 4;
  }

  if (streamFilename && detail) {
    const streamStem = compactAlphaNum(streamFilename.replace(/\.(?:mkv|mp4|avi|mov|m4v|webm)$/i, ''));
    const subStem = compactAlphaNum(detail.replace(/\.(?:srt|vtt|ass|ssa|sub)$/i, ''));
    if (streamStem.length >= 8 && subStem.length >= 8 && (subStem.includes(streamStem) || streamStem.includes(subStem))) {
      score += 100;
    }

    const streamGroup = detectReleaseGroup(streamFilename);
    const subGroup = detectReleaseGroup(detail);
    if (streamGroup && subGroup && streamGroup === subGroup) {
      score += 40;
    }

    const streamRip = detectRipSource(streamFilename);
    const subRip = detectRipSource(detail);
    if (streamRip && subRip) {
      if (streamRip === subRip || (streamRip === 'webdl' && subRip === 'webrip') || (streamRip === 'webrip' && subRip === 'webdl')) {
        score += 30;
      } else {
        score -= 25;
      }
    }

    const streamProv = streamFilename.match(PROVIDER_RE)?.[1]?.toLowerCase();
    const subProv = detail.match(PROVIDER_RE)?.[1]?.toLowerCase();
    if (streamProv && subProv && streamProv === subProv) {
      score += 20;
    }

    const resRe = /\b(2160p|1080p|720p|480p)\b/i;
    const streamRes = streamFilename.match(resRe)?.[1]?.toLowerCase();
    const subRes = detail.match(resRe)?.[1]?.toLowerCase();
    if (streamRes && subRes && streamRes === subRes) {
      score += 10;
    }

    const codecRe = /\b(x265|hevc|h\.?265|x264|h\.?264|av1)\b/i;
    const streamCodec = streamFilename.match(codecRe)?.[1]?.toLowerCase();
    const subCodec = detail.match(codecRe)?.[1]?.toLowerCase();
    if (streamCodec && subCodec && streamCodec === subCodec) {
      score += 10;
    }
  }

  if (targetSeason !== undefined && targetEpisode !== undefined) {
    const pairs = extractEpisodePairs(detail);
    if (pairs.some((p) => p.s === targetSeason && p.e === targetEpisode)) {
      score += 15;
    }
  }

  if (isForced) score -= 22;
  if (isSdh) score -= 4;

  return { score, isForced };
}

addonRoutes.post('/addons/subtitles', async (c) => {
  const body = await c.req.json<{
    addons?: InstalledAddon[];
    type?: string;
    id?: string;
    imdbId?: string;
    filename?: string;
    title?: string;
    releaseYear?: string | number;
    season?: number;
    episode?: number;
    preferredLanguages?: string[];
    verify?: boolean;
    clientDirect?: boolean;
  }>();

  const rawId = (body.id ?? body.imdbId ?? '').trim();
  const rawType = (body.type ?? '').trim();
  if (!rawId || !rawType) {
    return c.json({ error: 'type and id are required', subtitles: [], sources: [] }, 400);
  }

  const tmdbKey = c.req.header('X-TMDB-Key')?.trim() || c.env.TMDB_API_KEY;
  // Skip live-sports addons completely so slow sports manifests never delay subtitle discovery.
  const enabledSafeAddons = (body.addons ?? [])
    .filter((a) => a.enabled && a.manifestUrl && a.kind !== 'sports')
    .map((a) => ({
      ...a,
      manifestUrl: normalizeManifestUrl(a.manifestUrl),
    }))
    .filter((a) => isSafeExternalUrl(a.manifestUrl));

  // Hydrate missing manifests so newly imported subtitle addons (like SubSense) are discovered.
  const targetMap = new Map<
    string,
    {
      name: string;
      base: string;
      isUserAddon: boolean;
      isDedicatedSubtitleAddon: boolean;
      configurationRequired: boolean;
    }
  >();
  await Promise.allSettled(
    enabledSafeAddons.map(async (addon) => {
      const manifest = await resolveSubtitleAddonManifest(c.env, addon);
      const resources = manifest?.resources ?? [];
      const hasSubResource = manifest
        ? resources.some((r) => (typeof r === 'string' ? r === 'subtitles' : r.name === 'subtitles'))
        : SUBTITLE_ADDON_NAME_RE.test(`${addon.name} ${addon.manifestUrl}`);
      if (!hasSubResource) return;
      const hasStreamResource = manifest
        ? resources.some((r) => (typeof r === 'string' ? r === 'stream' : r.name === 'stream'))
        : false;
      const isDedicatedSubtitleAddon =
        !hasStreamResource || SUBTITLE_ADDON_NAME_RE.test(`${manifest?.name || addon.name} ${addon.manifestUrl}`);
      const base = addonBaseUrl(addon.manifestUrl);
      if (!targetMap.has(base)) {
        const configReq = Boolean(
          (manifest?.behaviorHints as { configurationRequired?: boolean } | undefined)
            ?.configurationRequired,
        );
        targetMap.set(base, {
          name: manifest?.name || addon.name,
          base,
          isUserAddon: true,
          isDedicatedSubtitleAddon,
          configurationRequired: configReq,
        });
      }
    }),
  );

  // Put dedicated subtitle addons (SubSense, SubDL, OpenSubtitles) FIRST so they win URL dedup
  // and display their addon name clearly instead of being crowded out by multi-resource aggregators.
  const targets = Array.from(targetMap.values()).sort(
    (a, b) => Number(b.isDedicatedSubtitleAddon) - Number(a.isDedicatedSubtitleAddon),
  );

  // Public Stremio OpenSubtitles v3 addon fallback when user has no subtitle addon installed
  if (targets.length === 0) {
    targets.push({
      name: 'OpenSubtitles v3',
      base: 'https://opensubtitles-v3.strem.io',
      isUserAddon: false,
      isDedicatedSubtitleAddon: true,
      configurationRequired: false,
    });
  }

  const effectiveId = await resolveImdbIdForSubtitles(
    c.env,
    tmdbKey,
    rawType,
    rawId,
  );

  const idParts = effectiveId.split(':');
  const targetImdbId = /^tt\d{6,9}$/i.test(idParts[0] || '') ? idParts[0] : undefined;
  const parsedSeason =
    typeof body.season === 'number' && Number.isFinite(body.season)
      ? body.season
      : idParts.length >= 3 && /^\d+$/.test(idParts[1])
        ? Number(idParts[1])
        : undefined;
  const parsedEpisode =
    typeof body.episode === 'number' && Number.isFinite(body.episode)
      ? body.episode
      : idParts.length >= 3 && /^\d+$/.test(idParts[2])
        ? Number(idParts[2])
        : undefined;
  const rawYearMatch = String(body.releaseYear ?? '').match(/\b(19[2-9]\d|20[0-3]\d)\b/);
  const targetYear = rawYearMatch ? Number(rawYearMatch[1]) : undefined;

  const preferredNormSet = new Set(
    (body.preferredLanguages ?? [])
      .map((l) => formatSubLang(l).toLowerCase())
      .filter((l) => l && l !== 'unknown'),
  );

  // Convert preferred languages to ISO-2 codes for bare SubSense auto-configuration
  const langNameToIso2: Record<string, string> = {
    english: 'en', spanish: 'es', french: 'fr', german: 'de', italian: 'it',
    portuguese: 'pt', 'portuguese (brazil)': 'pt-br', japanese: 'ja', korean: 'ko',
    chinese: 'zh', arabic: 'ar', hindi: 'hi', russian: 'ru', dutch: 'nl',
    polish: 'pl', turkish: 'tr', ukrainian: 'uk', swedish: 'sv', danish: 'da',
    norwegian: 'no', finnish: 'fi', greek: 'el', hebrew: 'he', czech: 'cs',
    hungarian: 'hu', romanian: 'ro', thai: 'th', vietnamese: 'vi', indonesian: 'id',
  };
  const iso2Langs = Array.from(
    new Set(
      (body.preferredLanguages ?? [])
        .map((l) => langNameToIso2[formatSubLang(l).toLowerCase()] ?? l.trim().toLowerCase().slice(0, 2))
        .filter((code) => /^[a-z]{2}(?:-[a-z]{2})?$/.test(code)),
    ),
  ).slice(0, 5);
  if (iso2Langs.length === 0) iso2Langs.push('en');

  const rawFilename = body.filename?.trim() || '';
  const cleanFilename = extractCleanSubtitleFilename(rawFilename);
  const streamCompareText = cleanFilename || rawFilename;

  interface StremioSubItem {
    id?: string;
    url?: string;
    lang?: string;
    title?: string;
    name?: string;
    label?: string;
    releaseName?: string;
    source?: string;
  }

  const fetchFromAddon = async (target: {
    name: string;
    base: string;
    configurationRequired: boolean;
  }) => {
    const typeEnc = encodeURIComponent(rawType);
    const idEnc = encodeURIComponent(effectiveId);
    const baseSubUrl = `${target.base}/subtitles/${typeEnc}/${idEnc}.json`;
    const isBareSubsense =
      /subsense\.nepiraw\.com$/i.test(target.base.replace(/^https?:\/\//i, '')) ||
      (target.configurationRequired && /subsense/i.test(`${target.name} ${target.base}`));

    // Query filename-matched URLs FIRST so addons return release-synced subtitles by default.
    const urlsToTry: string[] = [];
    if (isBareSubsense) {
      const cfgB64 = btoa(JSON.stringify({ languages: iso2Langs }));
      if (cleanFilename) {
        urlsToTry.push(`${target.base}/${cfgB64}/subtitles/${typeEnc}/${idEnc}/filename=${encodeURIComponent(cleanFilename)}.json`);
      }
      urlsToTry.push(`${target.base}/${cfgB64}/subtitles/${typeEnc}/${idEnc}.json`);
    }
    if (cleanFilename) {
      urlsToTry.push(
        `${target.base}/subtitles/${typeEnc}/${idEnc}/filename=${encodeURIComponent(cleanFilename)}.json`,
      );
    }
    urlsToTry.push(baseSubUrl);

    let items: StremioSubItem[] = [];
    let lastError: string | undefined;
    const deadlineMs = Date.now() + 9000;
    for (const url of urlsToTry) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs < 1200) break;
      const perTryTimeoutMs = urlsToTry.length === 1 ? remainingMs : Math.min(5500, remainingMs);
      try {
        const { response: res } = await fetchSafeExternal(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'CitadelTV/2.1' },
          signal: AbortSignal.timeout(perTryTimeoutMs),
        });
        if (!res.ok) {
          lastError = `HTTP ${res.status}`;
          continue;
        }
        const json = (await res.json()) as { subtitles?: StremioSubItem[] };
        if (Array.isArray(json.subtitles) && json.subtitles.length > 0) {
          const valid = json.subtitles.filter((s) => {
            if (!s.url || !isSafeExternalUrl(s.url)) return false;
            const detail = [s.releaseName, s.label, s.title, s.name].filter(Boolean).join(' ').trim();
            return isValidSubtitleForTarget(detail, s.url, {
              type: rawType,
              imdbId: targetImdbId,
              title: body.title,
              year: targetYear,
              season: parsedSeason,
              episode: parsedEpisode,
            });
          });
          if (valid.length > 0) {
            items = valid;
            lastError = undefined;
            break;
          }
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'fetch failed';
      }
    }

    const mapped: ExternalSubtitleTrack[] = items.map((s, idx): ExternalSubtitleTrack => {
      const detail = (s.label || s.releaseName || s.title || s.name || s.source || '').trim();
      const langLabel = resolveSubtitleLangLabel(s.lang, detail);
      const { score, isForced } = scoreSubtitleSync(
        detail,
        target.name,
        streamCompareText,
        parsedSeason,
        parsedEpisode,
        s.source,
      );
      return {
        id: `${target.name}-${s.id ?? idx}`,
        url: s.url!,
        lang: langLabel,
        label: detail ? `${langLabel} · ${detail} · ${target.name}` : `${langLabel} · ${target.name}`,
        addonName: target.name,
        syncScore: score,
        matchedRelease: score >= 30,
        isForced,
      };
    });

    mapped.sort((a, b) => {
      if (preferredNormSet.size > 0) {
        const aHit = preferredNormSet.has(a.lang.toLowerCase()) ? 0 : 1;
        const bHit = preferredNormSet.has(b.lang.toLowerCase()) ? 0 : 1;
        if (aHit !== bHit) return aHit - bHit;
      }
      return (b.syncScore ?? 0) - (a.syncScore ?? 0);
    });

    // Keep up to 30 tracks per addon so OpenSubtitles can never crowd out SubSense / AnimeTosho.
    const tracks = mapped.slice(0, 30);
    return { name: target.name, tracks, error: tracks.length === 0 ? lastError : undefined };
  };

  const settled = await Promise.allSettled(targets.map(fetchFromAddon));

  const seenUrls = new Set<string>();
  const subtitles: ExternalSubtitleTrack[] = [];
  const sources: Array<{ name: string; count: number; error?: string }> = [];
  for (let i = 0; i < settled.length; i++) {
    const r = settled[i];
    if (r.status !== 'fulfilled') {
      sources.push({
        name: targets[i].name,
        count: 0,
        error: r.reason instanceof Error ? r.reason.message : 'failed',
      });
      continue;
    }
    let added = 0;
    for (const track of r.value.tracks) {
      if (seenUrls.has(track.url)) continue;
      seenUrls.add(track.url);
      subtitles.push(track);
      added++;
      if (subtitles.length >= 120) break;
    }
    sources.push({
      name: r.value.name,
      count: added,
      error: r.value.error,
    });
    if (subtitles.length >= 120) break;
  }

  // Final sort across all addons: preferred language first, then highest release syncScore descending.
  subtitles.sort((a, b) => {
    if (preferredNormSet.size > 0) {
      const aHit = preferredNormSet.has(a.lang.toLowerCase()) ? 0 : 1;
      const bHit = preferredNormSet.has(b.lang.toLowerCase()) ? 0 : 1;
      if (aHit !== bHit) return aHit - bHit;
    }
    return (b.syncScore ?? 0) - (a.syncScore ?? 0);
  });

  // Live-verify top candidates in parallel (bounded to stay well within Workers subrequest limits,
  // with 30-min KV caching) so broken 404/403/HTML/empty/trailer-stub links never populate the UI.
  const shouldVerify = body.verify !== false;
  if (!shouldVerify || subtitles.length === 0) {
    return c.json({ subtitles, sources });
  }

  const MAX_VERIFY_CANDIDATES = 24;
  const candidatesToProbe = subtitles.slice(0, MAX_VERIFY_CANDIDATES);
  const verdicts = await Promise.all(
    candidatesToProbe.map((track) => probeSubtitleUrl(c.env, track.url)),
  );

  const allowDirectResidential = body.clientDirect === true;
  const okTracks: ExternalSubtitleTrack[] = [];
  const dcBlockedTracks: ExternalSubtitleTrack[] = [];
  const stubTracks: ExternalSubtitleTrack[] = [];
  let filteredOutCount = 0;

  for (let i = 0; i < candidatesToProbe.length; i++) {
    const v = verdicts[i];
    if (v.status === 'ok') {
      okTracks.push(candidatesToProbe[i]);
    } else if (v.status === 'dc_blocked' && allowDirectResidential) {
      dcBlockedTracks.push(candidatesToProbe[i]);
    } else if (v.status === 'stub') {
      stubTracks.push(candidatesToProbe[i]);
    } else {
      filteredOutCount++;
    }
  }

  // Prefer Worker-verified 200 OK tracks first, followed by residential-only direct tracks (on TV).
  const fullLengthVerified = [...okTracks, ...dcBlockedTracks];

  // For full-length movies, drop tiny (<3 KB) teaser/trailer stub subtitles whenever full-length
  // verified subtitles exist; keep stubs only if they are the sole working tracks (e.g. short films).
  const verifiedPool =
    rawType === 'movie' && fullLengthVerified.length > 0
      ? fullLengthVerified
      : [...fullLengthVerified, ...stubTracks];
  if (rawType === 'movie' && fullLengthVerified.length > 0) {
    filteredOutCount += stubTracks.length;
  }

  // Deduplicate identical OpenSubtitles file IDs across mirrors (e.g. sub.wyzie.io + dl.opensubtitles.org)
  // AFTER verification so if one mirror fails, the working mirror still survives.
  const seenOsFileIds = new Set<string>();
  const finalSubtitles: ExternalSubtitleTrack[] = [];
  for (const track of verifiedPool) {
    const osId = extractOpenSubtitlesFileId(track.url);
    if (osId) {
      const dedupeKey = `${osId}:${track.lang.toLowerCase()}`;
      if (seenOsFileIds.has(dedupeKey)) continue;
      seenOsFileIds.add(dedupeKey);
    }
    finalSubtitles.push(track);
  }

  // Reconcile per-addon source counts with the verified list.
  const verifiedCountByAddon = new Map<string, number>();
  for (const track of finalSubtitles) {
    const k = track.addonName || 'Unknown';
    verifiedCountByAddon.set(k, (verifiedCountByAddon.get(k) ?? 0) + 1);
  }
  const reconciledSources = sources.map((src) => ({
    ...src,
    count: verifiedCountByAddon.get(src.name) ?? 0,
  }));

  return c.json({
    subtitles: finalSubtitles,
    sources: reconciledSources,
    verified: true,
    filteredOutCount,
  });
});
