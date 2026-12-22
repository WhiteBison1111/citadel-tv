import { Hono } from 'hono';
import {
  DEFAULT_TITLE_OPTIMIZER_CONFIG,
  detectAudioTag,
  detectStreamLanguages,
  extractFileSize,
  isBlockedDrmOrDashStream,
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
import { isSafeExternalUrl } from './proxy.js';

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
    const res = await fetch(body.manifestUrl, {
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

addonRoutes.post('/addons/streams', async (c) => {
  const body = await c.req.json<{
    addons: InstalledAddon[];
    type: string;
    id: string;
    optimizerConfig?: TitleOptimizerConfig;
  }>();

  const optConfig = body.optimizerConfig ?? DEFAULT_TITLE_OPTIMIZER_CONFIG;
  const enabledAddons = (body.addons ?? []).filter((a) =>
    shouldQueryAddonForStreams(a, body.type, body.id),
  );

  const results = await Promise.allSettled(
    enabledAddons.map(async (addon) => {
      const url = addonResourceUrl(addon.manifestUrl, 'stream', body.type, body.id);
      const res = await fetch(url, { signal: AbortSignal.timeout(6500) });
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
  );

  const streams: ResolvedStream[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') {
      streams.push(...r.value);
    }
  }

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

async function resolveSubtitleAddonManifest(
  env: WorkerEnv,
  addon: InstalledAddon,
): Promise<StremioManifest | null> {
  if (addon.manifest && Array.isArray(addon.manifest.resources)) {
    return addon.manifest;
  }
  const cacheKey = `addon:manifest:${addon.manifestUrl}`;
  const cached = await getCachedJson<StremioManifest>(env, cacheKey);
  if (cached) return cached;

  try {
    const res = await fetch(addon.manifestUrl, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const manifest = (await res.json()) as StremioManifest;
    if (manifest && Array.isArray(manifest.resources)) {
      await setCachedJson(env, cacheKey, manifest, 600);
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

addonRoutes.post('/addons/subtitles', async (c) => {
  const body = await c.req.json<{
    addons?: InstalledAddon[];
    type: string;
    id: string;
    filename?: string;
    preferredLanguages?: string[];
  }>();

  const tmdbKey = c.req.header('X-TMDB-Key')?.trim() || c.env.TMDB_API_KEY;
  const enabledSafeAddons = (body.addons ?? [])
    .filter((a) => a.enabled && a.manifestUrl)
    .map((a) => ({
      ...a,
      manifestUrl: normalizeManifestUrl(a.manifestUrl),
    }))
    .filter((a) => isSafeExternalUrl(a.manifestUrl));

  // Hydrate missing manifests so newly imported subtitle addons (like SubSense) are discovered.
  const targetMap = new Map<
    string,
    { name: string; base: string; isUserAddon: boolean; configurationRequired: boolean }
  >();
  await Promise.allSettled(
    enabledSafeAddons.map(async (addon) => {
      const manifest = await resolveSubtitleAddonManifest(c.env, addon);
      const hasSubResource = manifest
        ? (manifest.resources ?? []).some((r) =>
            typeof r === 'string' ? r === 'subtitles' : r.name === 'subtitles',
          )
        : SUBTITLE_ADDON_NAME_RE.test(`${addon.name} ${addon.manifestUrl}`);
      if (!hasSubResource) return;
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
          configurationRequired: configReq,
        });
      }
    }),
  );

  const targets = Array.from(targetMap.values());

  // Public Stremio OpenSubtitles v3 addon fallback when user has no subtitle addon installed
  if (targets.length === 0) {
    targets.push({
      name: 'OpenSubtitles v3',
      base: 'https://opensubtitles-v3.strem.io',
      isUserAddon: false,
      configurationRequired: false,
    });
  }

  const effectiveId = await resolveImdbIdForSubtitles(
    c.env,
    tmdbKey,
    body.type,
    body.id,
  );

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

  // Extract a real filename if the caller passed a multi-line AIOStreams title
  const rawFilename = body.filename?.trim() || '';
  const extractedFileMatch = rawFilename.match(/[^\s/\\|\n]+\.(?:mkv|mp4|avi|mov|m4v|webm)/i);
  const cleanFilename = extractedFileMatch ? extractedFileMatch[0].slice(0, 160) : '';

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
    const typeEnc = encodeURIComponent(body.type);
    const idEnc = encodeURIComponent(effectiveId);
    const baseSubUrl = `${target.base}/subtitles/${typeEnc}/${idEnc}.json`;
    const isBareSubsense =
      /subsense\.nepiraw\.com$/i.test(target.base.replace(/^https?:\/\//i, '')) ||
      (target.configurationRequired && /subsense/i.test(`${target.name} ${target.base}`));

    const urlsToTry: string[] = [];
    if (isBareSubsense) {
      const cfgB64 = btoa(JSON.stringify({ languages: iso2Langs }));
      urlsToTry.push(`${target.base}/${cfgB64}/subtitles/${typeEnc}/${idEnc}.json`);
    }
    urlsToTry.push(baseSubUrl);
    if (cleanFilename) {
      urlsToTry.push(
        `${target.base}/subtitles/${typeEnc}/${idEnc}/filename=${encodeURIComponent(cleanFilename)}.json`,
      );
    }

    let items: StremioSubItem[] = [];
    let lastError: string | undefined;
    for (const url of urlsToTry) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
        if (!res.ok) {
          lastError = `HTTP ${res.status}`;
          continue;
        }
        const json = (await res.json()) as { subtitles?: StremioSubItem[] };
        if (Array.isArray(json.subtitles) && json.subtitles.length > 0) {
          items = json.subtitles;
          lastError = undefined;
          break;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'fetch failed';
      }
    }

    const mapped: ExternalSubtitleTrack[] = items
      .filter((s) => s.url && isSafeExternalUrl(s.url))
      .map((s, idx): ExternalSubtitleTrack => {
        const langLabel = formatSubLang(s.lang);
        const detail = (s.label || s.releaseName || s.title || s.name || s.source || '').trim();
        return {
          id: `${target.name}-${s.id ?? idx}`,
          url: s.url!,
          lang: langLabel,
          label: detail ? `${langLabel} · ${detail} · ${target.name}` : `${langLabel} · ${target.name}`,
          addonName: target.name,
        };
      });

    if (preferredNormSet.size > 0) {
      mapped.sort((a, b) => {
        const aHit = preferredNormSet.has(a.lang.toLowerCase()) ? 0 : 1;
        const bHit = preferredNormSet.has(b.lang.toLowerCase()) ? 0 : 1;
        return aHit - bHit;
      });
    }

    // Keep up to 30 tracks per addon so OpenSubtitles can never crowd out SubSense.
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

  return c.json({ subtitles, sources });
});
