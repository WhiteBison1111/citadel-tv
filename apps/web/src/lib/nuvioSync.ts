import {
  normalizeManifestUrl,
  parseTransferPayload,
  type DetectedDebridCredential,
  type StremioMetaPreview,
  type TransferImportCandidate,
  type WatchHistoryEntry,
} from '@normandy/shared';

/**
 * Direct, browser-side Nuvio account import.
 *
 * Nuvio exposes a documented Supabase-compatible Server API (https://nuvio.tv/docs/server-api)
 * with permissive CORS, so credentials go straight from this device to Nuvio and are never
 * sent to the Citadel TV Worker or stored. Only the resulting session lives in memory.
 */

export const NUVIO_DEFAULT_API_URL = 'https://api.nuvio.tv';
// Public publishable (anon) client key served by https://nuvio.tv/config.js. Not a secret.
export const NUVIO_DEFAULT_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzgxNTIxMzQ2LCJleHAiOjE5MzkyMDEzNDZ9.tmQaj682pwzehpqlgCDMnySOqiUvpgRbrE43T4VJpDI';

export interface NuvioServerConfig {
  apiUrl: string;
  anonKey: string;
}

export interface NuvioSession {
  accessToken: string;
  email?: string;
  server: NuvioServerConfig;
}

export interface NuvioProfile {
  profileIndex: number;
  name: string;
  colorHex?: string;
  avatarUrl?: string;
  usesPrimaryAddons: boolean;
  pinEnabled: boolean;
}

export interface NuvioCatalogPrefImport {
  key: string;
  enabled: boolean;
  order: number;
  customTitle?: string;
}

export interface NuvioProfileImport {
  profile: NuvioProfile;
  addons: TransferImportCandidate[];
  watchlist: StremioMetaPreview[];
  watchHistory: WatchHistoryEntry[];
  catalogPrefs: NuvioCatalogPrefImport[];
  collectionsCount: number;
  settings: {
    autoPlayNext?: boolean;
    subtitleLanguage?: string;
    audioLanguage?: string;
  };
  detectedDebrid?: DetectedDebridCredential;
  warnings: string[];
}

function resolveServer(custom?: Partial<NuvioServerConfig>): NuvioServerConfig {
  const apiUrl = (custom?.apiUrl?.trim() || NUVIO_DEFAULT_API_URL).replace(/\/+$/, '');
  const anonKey = custom?.anonKey?.trim() || NUVIO_DEFAULT_ANON_KEY;
  return { apiUrl, anonKey };
}

async function readError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as Record<string, unknown>;
    const msg =
      (typeof data.error_description === 'string' && data.error_description) ||
      (typeof data.msg === 'string' && data.msg) ||
      (typeof data.message === 'string' && data.message) ||
      (typeof data.error === 'string' && data.error) ||
      '';
    return msg || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export async function loginToNuvio(
  email: string,
  password: string,
  custom?: Partial<NuvioServerConfig>,
): Promise<NuvioSession> {
  const server = resolveServer(custom);
  const res = await fetch(`${server.apiUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: server.anonKey },
    body: JSON.stringify({ email: email.trim(), password }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const msg = await readError(res);
    throw new Error(
      /invalid/i.test(msg) ? 'Nuvio login failed — check your email and password.' : `Nuvio login failed: ${msg}`,
    );
  }
  const data = (await res.json()) as { access_token?: string; user?: { email?: string } };
  if (!data.access_token) throw new Error('Nuvio did not return a session token.');
  return { accessToken: data.access_token, email: data.user?.email ?? email.trim(), server };
}

function authHeaders(session: NuvioSession, json = false): Record<string, string> {
  return {
    apikey: session.server.anonKey,
    Authorization: `Bearer ${session.accessToken}`,
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  };
}

async function rpc<T>(session: NuvioSession, fn: string, body?: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${session.server.apiUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: authHeaders(session, true),
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${fn}: ${await readError(res)}`);
  return (await res.json()) as T;
}

export async function fetchNuvioProfiles(session: NuvioSession): Promise<NuvioProfile[]> {
  const rows = await rpc<Array<Record<string, unknown>>>(session, 'sync_pull_profiles');
  const list = (Array.isArray(rows) ? rows : [])
    .map((r) => ({
      profileIndex: Number(r.profile_index ?? 1) || 1,
      name: typeof r.name === 'string' && r.name.trim() ? r.name : `Profile ${r.profile_index ?? 1}`,
      colorHex: typeof r.avatar_color_hex === 'string' ? r.avatar_color_hex : undefined,
      avatarUrl: typeof r.avatar_url === 'string' ? r.avatar_url : undefined,
      usesPrimaryAddons: r.uses_primary_addons === true,
      pinEnabled: r.pin_enabled === true,
    }))
    .sort((a, b) => a.profileIndex - b.profileIndex);
  return list.length > 0
    ? list
    : [{ profileIndex: 1, name: 'Main', usesPrimaryAddons: false, pinEnabled: false }];
}

function inferAddonKind(name: string, url: string): TransferImportCandidate['kind'] {
  const hay = `${name} ${url}`.toLowerCase();
  if (/sport|iptv|live ?tv|espn|futbol|ppv|streamed/.test(hay)) return 'sports';
  if (/nuvio|plavio/.test(hay)) return 'nuvio';
  return 'stremio';
}

async function fetchAddonsFor(session: NuvioSession, profileIndex: number) {
  const q = new URLSearchParams({
    select: '*',
    profile_id: `eq.${profileIndex}`,
    order: 'sort_order',
  });
  const res = await fetch(`${session.server.apiUrl}/rest/v1/addons?${q.toString()}`, {
    headers: authHeaders(session),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`addons: ${await readError(res)}`);
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  const out: TransferImportCandidate[] = [];
  const seen = new Set<string>();
  for (const r of Array.isArray(rows) ? rows : []) {
    const raw = typeof r.url === 'string' ? r.url : '';
    if (!raw) continue;
    let url = normalizeManifestUrl(raw);
    if (!/^https?:\/\//i.test(url)) continue;
    if (!/manifest\.json$/i.test(url)) url = `${url}/manifest.json`;
    if (seen.has(url.toLowerCase())) continue;
    seen.add(url.toLowerCase());
    let name = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '';
    if (!name) {
      try {
        name = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        name = 'Nuvio Addon';
      }
    }
    out.push({
      id: `nuvio-${profileIndex}-${out.length + 1}`,
      name,
      manifestUrl: url,
      kind: inferAddonKind(name, url),
      description: r.enabled === false ? 'Disabled in Nuvio' : undefined,
      sourceFormat: 'nuvio',
    });
  }
  return out;
}

function toMetaType(t: unknown): StremioMetaPreview['type'] {
  return t === 'series' || t === 'tv' || t === 'show' ? 'series' : 'movie';
}

async function fetchLibraryFor(session: NuvioSession, profileIndex: number) {
  const items: StremioMetaPreview[] = [];
  const pageSize = 500;
  for (let offset = 0; offset < 5000; offset += pageSize) {
    const rows = await rpc<Array<Record<string, unknown>>>(session, 'sync_pull_library', {
      p_profile_id: profileIndex,
      p_limit: pageSize,
      p_offset: offset,
    });
    const page = Array.isArray(rows) ? rows : [];
    for (const r of page) {
      const id = typeof r.content_id === 'string' ? r.content_id : '';
      const name = typeof r.name === 'string' ? r.name : '';
      if (!id || !name) continue;
      const tmdbMatch = /^tmdb:(\d+)/.exec(id);
      items.push({
        id,
        type: toMetaType(r.content_type),
        name,
        poster: typeof r.poster === 'string' ? r.poster : undefined,
        background: typeof r.background === 'string' ? r.background : undefined,
        description: typeof r.description === 'string' ? r.description : undefined,
        releaseInfo: typeof r.release_info === 'string' ? r.release_info : undefined,
        imdbRating: r.imdb_rating != null ? String(r.imdb_rating) : undefined,
        genres: Array.isArray(r.genres) ? r.genres.filter((g): g is string => typeof g === 'string') : undefined,
        imdbId: /^tt\d+/.test(id) ? id.split(':')[0] : undefined,
        tmdbId: tmdbMatch ? Number(tmdbMatch[1]) : undefined,
      });
    }
    if (page.length < pageSize) break;
  }
  return items;
}

async function fetchProgressFor(
  session: NuvioSession,
  profileIndex: number,
  libraryById: Map<string, StremioMetaPreview>,
) {
  const rows = await rpc<Array<Record<string, unknown>>>(session, 'sync_pull_watch_progress', {
    p_profile_id: profileIndex,
    p_limit: 200,
  });
  const entries: WatchHistoryEntry[] = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const id = typeof r.content_id === 'string' ? r.content_id : '';
    if (!id) continue;
    const meta = libraryById.get(id);
    const positionMs = Number(r.position ?? 0) || 0;
    const durationMs = Number(r.duration ?? 0) || 0;
    const lastWatched = Number(r.last_watched ?? 0) || Date.now();
    const season = typeof r.season === 'number' ? r.season : undefined;
    const episode = typeof r.episode === 'number' ? r.episode : undefined;
    entries.push({
      mediaId: id,
      mediaType: r.content_type === 'series' || season != null ? 'series' : 'movie',
      title: meta?.name ?? (typeof r.name === 'string' ? r.name : id),
      poster: meta?.poster,
      backdrop: meta?.background,
      season,
      episode,
      positionSec: Math.round(positionMs / 1000),
      durationSec: Math.round(durationMs / 1000),
      updatedAt: new Date(lastWatched).toISOString(),
    });
  }
  return entries;
}

/** Best-effort mapping of Nuvio's app-defined home catalog JSON onto Citadel catalog keys. */
function extractCatalogPrefs(settingsJson: unknown, addonUrls: string[]): NuvioCatalogPrefImport[] {
  const out: NuvioCatalogPrefImport[] = [];
  const seen = new Set<string>();
  const baseToManifest = new Map<string, string>();
  for (const u of addonUrls) baseToManifest.set(u.replace(/\/manifest\.json$/i, '').toLowerCase(), u);

  const resolveManifest = (raw: string) => {
    const norm = normalizeManifestUrl(raw).replace(/\/manifest\.json$/i, '').toLowerCase();
    return baseToManifest.get(norm) ?? (raw.endsWith('manifest.json') ? raw : `${normalizeManifestUrl(raw)}/manifest.json`);
  };

  const hidden = new Set<string>();
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 7) return;
    if (Array.isArray(node)) {
      node.forEach((n) => walk(n, depth + 1));
      return;
    }
    const obj = node as Record<string, unknown>;
    for (const key of ['hidden_catalogs', 'hiddenCatalogs', 'disabledCatalogs']) {
      const v = obj[key];
      if (Array.isArray(v)) v.forEach((x) => typeof x === 'string' && hidden.add(x.toLowerCase()));
    }
    const addonUrl =
      (typeof obj.addonUrl === 'string' && obj.addonUrl) ||
      (typeof obj.addon_url === 'string' && obj.addon_url) ||
      (typeof obj.addonBaseUrl === 'string' && obj.addonBaseUrl) ||
      (typeof obj.addon_base_url === 'string' && obj.addon_base_url) ||
      (typeof obj.transportUrl === 'string' && obj.transportUrl) ||
      '';
    const catId =
      (typeof obj.catalogId === 'string' && obj.catalogId) ||
      (typeof obj.catalog_id === 'string' && obj.catalog_id) ||
      (typeof obj.id === 'string' && addonUrl ? obj.id : '');
    const type = typeof obj.type === 'string' ? obj.type : typeof obj.catalogType === 'string' ? obj.catalogType : '';
    if (addonUrl && catId && type && /^https?:/i.test(addonUrl)) {
      const key = `${resolveManifest(addonUrl)}:${type}:${catId}`;
      if (!seen.has(key)) {
        seen.add(key);
        const disabled =
          obj.enabled === false || obj.hidden === true || obj.visible === false || obj.isEnabled === false;
        out.push({
          key,
          enabled: !disabled,
          order: out.length,
          customTitle:
            (typeof obj.customTitle === 'string' && obj.customTitle) ||
            (typeof obj.custom_title === 'string' && obj.custom_title) ||
            undefined,
        });
      }
    }
    Object.values(obj).forEach((v) => walk(v, depth + 1));
  };
  walk(settingsJson, 0);

  if (hidden.size > 0) {
    for (const p of out) {
      const lower = p.key.toLowerCase();
      for (const h of hidden) {
        if (lower.endsWith(`:${h}`) || lower.includes(h)) p.enabled = false;
      }
    }
  }
  return out;
}

function findSetting(obj: unknown, patterns: RegExp[], depth = 0): unknown {
  if (!obj || typeof obj !== 'object' || depth > 5) return undefined;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (patterns.some((p) => p.test(k)) && (typeof v === 'string' || typeof v === 'boolean')) return v;
  }
  for (const v of Object.values(obj as Record<string, unknown>)) {
    const found = findSetting(v, patterns, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

async function pullFirstRow(
  session: NuvioSession,
  fn: string,
  profileIndex: number,
  platforms: string[],
): Promise<unknown> {
  for (const p_platform of platforms) {
    try {
      const rows = await rpc<Array<Record<string, unknown>>>(session, fn, {
        p_profile_id: profileIndex,
        p_platform,
      });
      const row = Array.isArray(rows) ? rows[0] : undefined;
      if (row?.settings_json && typeof row.settings_json === 'object') {
        const sj = row.settings_json as Record<string, unknown>;
        if (Object.keys(sj).length > 0) return sj;
      }
    } catch {
      // try next platform namespace
    }
  }
  return undefined;
}

export async function pullNuvioProfileData(
  session: NuvioSession,
  profile: NuvioProfile,
): Promise<NuvioProfileImport> {
  const warnings: string[] = [];
  const addonProfile = profile.usesPrimaryAddons ? 1 : profile.profileIndex;
  const platforms = ['tv', 'mobile', 'desktop', 'web'];

  const [addonsRes, libraryRes, homeRes, settingsRes, collectionsRes] = await Promise.allSettled([
    fetchAddonsFor(session, addonProfile),
    fetchLibraryFor(session, profile.profileIndex),
    pullFirstRow(session, 'sync_pull_home_catalog_settings', profile.profileIndex, platforms),
    pullFirstRow(session, 'sync_pull_profile_settings_blob', profile.profileIndex, platforms),
    rpc<Array<Record<string, unknown>>>(session, 'sync_pull_collections', { p_profile_id: profile.profileIndex }),
  ]);

  const addons = addonsRes.status === 'fulfilled' ? addonsRes.value : [];
  if (addonsRes.status === 'rejected') warnings.push('Could not read addons.');
  const watchlist = libraryRes.status === 'fulfilled' ? libraryRes.value : [];
  if (libraryRes.status === 'rejected') warnings.push('Could not read library.');

  const libraryById = new Map(watchlist.map((m) => [m.id, m]));
  let watchHistory: WatchHistoryEntry[] = [];
  try {
    watchHistory = await fetchProgressFor(session, profile.profileIndex, libraryById);
  } catch {
    warnings.push('Could not read watch progress.');
  }

  const homeJson = homeRes.status === 'fulfilled' ? homeRes.value : undefined;
  const settingsJson = settingsRes.status === 'fulfilled' ? settingsRes.value : undefined;
  const catalogPrefs = extractCatalogPrefs(
    { home: homeJson, settings: settingsJson },
    addons.map((a) => a.manifestUrl),
  );

  const autoPlay = findSetting(settingsJson, [/auto_?play_?next/i, /autoplay/i]);
  const subLang = findSetting(settingsJson, [/subtitle_?lang/i, /preferred_?subtitle/i]);
  const audioLang = findSetting(settingsJson, [/audio_?lang/i, /preferred_?audio/i]);

  // Reuse the generic transfer parser to spot debrid keys stored in settings blobs.
  const parsed = settingsJson ? parseTransferPayload(JSON.stringify(settingsJson)) : undefined;

  const collections = collectionsRes.status === 'fulfilled' ? collectionsRes.value : [];
  const collectionsJson = Array.isArray(collections) ? collections[0]?.collections_json : undefined;

  return {
    profile,
    addons,
    watchlist,
    watchHistory,
    catalogPrefs,
    collectionsCount: Array.isArray(collectionsJson) ? collectionsJson.length : 0,
    settings: {
      autoPlayNext: typeof autoPlay === 'boolean' ? autoPlay : undefined,
      subtitleLanguage: typeof subLang === 'string' ? subLang : undefined,
      audioLanguage: typeof audioLang === 'string' ? audioLang : undefined,
    },
    detectedDebrid: parsed?.detectedDebrid,
    warnings,
  };
}
