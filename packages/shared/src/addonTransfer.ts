import { buildXtreamM3uUrl } from './m3uParser.js';
import type {
  AppearanceSettings,
  DetectedDebridCredential,
  EpgSourceConfig,
  ImportedCatalogPref,
  InstalledAddon,
  M3UPlaylistConfig,
  PlaybackSettings,
  SubtitleStyleSettings,
  TitleOptimizerConfig,
  TransferImportCandidate,
  WatchHistoryEntry,
} from './types.js';

export interface ParsedNuvioLiveTvBackup {
  playlists: M3UPlaylistConfig[];
  epgSources: EpgSourceConfig[];
  favoriteChannels: string[];
  favoriteGroups: string[];
  hiddenGroups: string[];
  followedTeams: string[];
  device?: string;
  savedAtMs?: number;
}

export interface ParsedTransferBundle {
  candidates: TransferImportCandidate[];
  titleOptimizer?: TitleOptimizerConfig;
  appearance?: AppearanceSettings;
  playback?: PlaybackSettings;
  subtitleStyle?: SubtitleStyleSettings;
  watchHistory?: WatchHistoryEntry[];
  detectedDebrid?: DetectedDebridCredential;
  catalogPrefs?: ImportedCatalogPref[];
}

export function normalizeManifestUrl(url: string): string {
  const trimmed = url.trim().replace(/^stremio:\/\//i, 'https://');
  return trimmed.replace(/\/+$/, '');
}

/**
 * Computes the Stremio/Nuvio-style `/configure` URL for an installed addon,
 * preserving any existing config segment before `/manifest.json`.
 * Returns `null` for non-configurable addons (e.g. bare Cinemeta or `configurable: false`).
 */
export function getAddonConfigureUrl(
  addon: Pick<InstalledAddon, 'manifestUrl' | 'manifest'>,
): string | null {
  const normalized = normalizeManifestUrl(addon.manifestUrl ?? '');
  if (!/^https?:\/\//i.test(normalized)) return null;
  if (!/\/manifest\.json(\?.*)?$/i.test(normalized)) return null;
  if (addon.manifest?.behaviorHints?.configurable === false) return null;

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const hasConfigSegment = parsed.pathname.toLowerCase() !== '/manifest.json';
  const explicitConfigurable = addon.manifest?.behaviorHints?.configurable === true;

  if (
    !explicitConfigurable &&
    !hasConfigSegment &&
    host === 'v3-cinemeta.strem.io'
  ) {
    return null;
  }

  if (explicitConfigurable || hasConfigSegment || !addon.manifest) {
    return normalized.replace(/\/manifest\.json(\?.*)?$/i, '/configure');
  }

  return null;
}

function inferKind(name: string, url: string, explicitKind?: string): TransferImportCandidate['kind'] {
  if (explicitKind === 'sports' || explicitKind === 'nuvio' || explicitKind === 'stremio') {
    return explicitKind;
  }
  const haystack = `${name} ${url}`.toLowerCase();
  if (/sport|iptv|live|tv|espn|futbol/.test(haystack)) return 'sports';
  if (/nuvio|plavio/.test(haystack)) return 'nuvio';
  return 'stremio';
}

function buildNameFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return 'Imported Addon';
  }
}

function tryExtractUrl(obj: Record<string, unknown>): string {
  const raw =
    (typeof obj.transportUrl === 'string' && obj.transportUrl) ||
    (typeof obj.manifestUrl === 'string' && obj.manifestUrl) ||
    (typeof obj.manifest_url === 'string' && obj.manifest_url) ||
    (typeof obj.addonUrl === 'string' && obj.addonUrl) ||
    (typeof obj.url === 'string' && obj.url) ||
    '';
  if (!raw) return '';
  const norm = normalizeManifestUrl(raw);
  return /^https?:\/\//i.test(norm) ? norm : '';
}

function parseWatchHistoryArray(arr: unknown[]): WatchHistoryEntry[] {
  const entries: WatchHistoryEntry[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const mediaId =
      (typeof obj.mediaId === 'string' && obj.mediaId) ||
      (typeof obj.imdbId === 'string' && obj.imdbId) ||
      (typeof obj.id === 'string' && obj.id) ||
      '';
    const title =
      (typeof obj.title === 'string' && obj.title) ||
      (typeof obj.name === 'string' && obj.name) ||
      '';
    if (!mediaId || !title) continue;

    const rawType = typeof obj.mediaType === 'string' ? obj.mediaType : typeof obj.type === 'string' ? obj.type : 'movie';
    const mediaType: WatchHistoryEntry['mediaType'] =
      rawType === 'series' || rawType === 'tv'
        ? 'series'
        : rawType === 'sports'
          ? 'sports'
          : rawType === 'channel'
            ? 'channel'
            : 'movie';

    const positionSec = Number(obj.positionSec ?? obj.currentTime ?? obj.progress ?? 0) || 0;
    const durationSec = Number(obj.durationSec ?? obj.duration ?? 0) || 0;

    entries.push({
      mediaId,
      mediaType,
      title,
      poster: typeof obj.poster === 'string' ? obj.poster : undefined,
      backdrop: typeof obj.backdrop === 'string' ? obj.backdrop : undefined,
      season: typeof obj.season === 'number' ? obj.season : undefined,
      episode: typeof obj.episode === 'number' ? obj.episode : undefined,
      episodeTitle: typeof obj.episodeTitle === 'string' ? obj.episodeTitle : undefined,
      positionSec,
      durationSec,
      updatedAt:
        typeof obj.updatedAt === 'string'
          ? obj.updatedAt
          : typeof obj.lastWatched === 'string'
            ? obj.lastWatched
            : new Date().toISOString(),
    });
  }
  return entries;
}

export function parseTransferPayload(raw: string): ParsedTransferBundle {
  const text = raw.trim();
  if (!text) return { candidates: [] };

  const candidates: TransferImportCandidate[] = [];
  const watchHistory: WatchHistoryEntry[] = [];
  const catalogPrefs: ImportedCatalogPref[] = [];
  let titleOptimizer: TitleOptimizerConfig | undefined;
  let appearance: AppearanceSettings | undefined;
  let playback: PlaybackSettings | undefined;
  let subtitleStyle: SubtitleStyleSettings | undefined;
  let detectedDebrid: DetectedDebridCredential | undefined;

  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const rootJson = JSON.parse(text) as unknown;
      const visited = new Set<object>();

      const pushAddonObject = (
        obj: Record<string, unknown>,
        defaultFormat: TransferImportCandidate['sourceFormat'],
      ) => {
        const normUrl = tryExtractUrl(obj);
        if (!normUrl) return;
        const manifest =
          obj.manifest && typeof obj.manifest === 'object'
            ? (obj.manifest as Record<string, unknown>)
            : {};
        const name =
          (typeof manifest.name === 'string' && manifest.name) ||
          (typeof obj.name === 'string' && obj.name) ||
          buildNameFromUrl(normUrl);

        candidates.push({
          id:
            (typeof manifest.id === 'string' && manifest.id) ||
            (typeof obj.id === 'string' && obj.id) ||
            `imp-${candidates.length + 1}`,
          name,
          manifestUrl: normUrl,
          kind: inferKind(name, normUrl, typeof obj.kind === 'string' ? obj.kind : undefined),
          description:
            (typeof manifest.description === 'string' && manifest.description) ||
            (typeof obj.description === 'string' && obj.description) ||
            undefined,
          sourceFormat: defaultFormat,
        });
      };

      const walk = (node: unknown, depth = 0) => {
        if (!node || typeof node !== 'object' || depth > 8) return;
        if (visited.has(node as object)) return;
        visited.add(node as object);

        if (Array.isArray(node)) {
          for (const item of node) {
            if (typeof item === 'string') {
              const norm = normalizeManifestUrl(item);
              if (/^https?:\/\//i.test(norm)) {
                const name = buildNameFromUrl(norm);
                candidates.push({
                  id: `url-${candidates.length + 1}`,
                  name,
                  manifestUrl: norm,
                  kind: inferKind(name, norm),
                  sourceFormat: 'urls',
                });
              }
            } else if (item && typeof item === 'object') {
              const obj = item as Record<string, unknown>;
              if (tryExtractUrl(obj)) {
                pushAddonObject(obj, 'stremio');
              } else {
                walk(obj, depth + 1);
              }
            }
          }
          return;
        }

        const obj = node as Record<string, unknown>;
        const isNormandy = obj.app === 'Normandy TV';
        if (isNormandy) {
          titleOptimizer = (obj.titleOptimizer as TitleOptimizerConfig | undefined) ?? titleOptimizer;
          appearance = (obj.appearance as AppearanceSettings | undefined) ?? appearance;
          playback = (obj.playback as PlaybackSettings | undefined) ?? playback;
          subtitleStyle = (obj.subtitleStyle as SubtitleStyleSettings | undefined) ?? subtitleStyle;
        }

        // Detect Debrid credentials without applying automatically
        const rdKey =
          (typeof obj.realDebridApiKey === 'string' && obj.realDebridApiKey) ||
          (typeof obj.rdApiKey === 'string' && obj.rdApiKey) ||
          (typeof obj.rd_api_key === 'string' && obj.rd_api_key) ||
          (typeof obj.real_debrid_key === 'string' && obj.real_debrid_key) ||
          '';
        if (rdKey.trim() && !detectedDebrid) {
          detectedDebrid = { provider: 'real-debrid', apiKey: rdKey.trim() };
        }

        const tbKey =
          (typeof obj.torboxApiKey === 'string' && obj.torboxApiKey) ||
          (typeof obj.tbApiKey === 'string' && obj.tbApiKey) ||
          (typeof obj.torbox_api_key === 'string' && obj.torbox_api_key) ||
          '';
        if (tbKey.trim() && !detectedDebrid) {
          detectedDebrid = { provider: 'torbox', apiKey: tbKey.trim() };
        }

        // Addon arrays across Stremio / Nuvio / Normandy formats
        for (const key of ['addons', 'stremioAddons', 'installedAddons', 'plugins', 'localScrapers', 'manifests']) {
          const val = obj[key];
          if (Array.isArray(val)) {
            const fmt: TransferImportCandidate['sourceFormat'] = isNormandy
              ? 'normandy'
              : key === 'plugins' || key === 'localScrapers' || key === 'manifests'
                ? 'nuvio'
                : 'stremio';
            for (const entry of val) {
              if (typeof entry === 'string') {
                const norm = normalizeManifestUrl(entry);
                if (/^https?:\/\//i.test(norm)) {
                  const name = buildNameFromUrl(norm);
                  candidates.push({
                    id: `imp-${candidates.length + 1}`,
                    name,
                    manifestUrl: norm,
                    kind: fmt === 'nuvio' ? 'nuvio' : inferKind(name, norm),
                    sourceFormat: fmt,
                  });
                }
              } else if (entry && typeof entry === 'object') {
                pushAddonObject(entry as Record<string, unknown>, fmt);
              }
            }
          }
        }

        // Watch history / progress arrays
        for (const key of ['watchHistory', 'watchProgress', 'continueWatching']) {
          const val = obj[key];
          if (Array.isArray(val)) {
            watchHistory.push(...parseWatchHistoryArray(val));
          }
        }

        // Catalog preference arrays
        for (const key of ['catalogs', 'catalogSettings']) {
          const val = obj[key];
          if (Array.isArray(val)) {
            for (const cat of val) {
              if (!cat || typeof cat !== 'object') continue;
              const cObj = cat as Record<string, unknown>;
              if (typeof cObj.id === 'string' && typeof cObj.type === 'string') {
                catalogPrefs.push({
                  addonUrl: typeof cObj.addonUrl === 'string' ? normalizeManifestUrl(cObj.addonUrl) : undefined,
                  id: cObj.id,
                  type: cObj.type,
                  name: typeof cObj.name === 'string' ? cObj.name : undefined,
                  enabled: cObj.enabled !== false,
                });
              }
            }
          }
        }

        // Recurse into nested containers (e.g. result, data, profile, backup, settings)
        for (const [k, v] of Object.entries(obj)) {
          if (
            k === 'addons' ||
            k === 'stremioAddons' ||
            k === 'installedAddons' ||
            k === 'plugins' ||
            k === 'localScrapers' ||
            k === 'manifests' ||
            k === 'watchHistory' ||
            k === 'watchProgress' ||
            k === 'continueWatching' ||
            k === 'catalogs' ||
            k === 'catalogSettings'
          ) {
            continue;
          }
          if (v && typeof v === 'object') {
            walk(v, depth + 1);
          }
        }
      };

      walk(rootJson, 0);
    } catch {
      // Fall through to URL line extraction
    }
  }

  if (candidates.length === 0) {
    const lines = text.split(/[\r\n,\s]+/);
    for (const line of lines) {
      const normalized = normalizeManifestUrl(line);
      if (/^https?:\/\/[^\s]+$/i.test(normalized)) {
        const name = buildNameFromUrl(normalized);
        candidates.push({
          id: `url-${candidates.length + 1}`,
          name,
          manifestUrl: normalized,
          kind: inferKind(name, normalized),
          sourceFormat: 'urls',
        });
      }
    }
  }

  const seen = new Set<string>();
  const deduped: TransferImportCandidate[] = [];
  for (const c of candidates) {
    const key = c.manifestUrl.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(c);
  }

  return {
    candidates: deduped,
    titleOptimizer,
    appearance,
    playback,
    subtitleStyle,
    watchHistory: watchHistory.length > 0 ? watchHistory : undefined,
    detectedDebrid,
    catalogPrefs: catalogPrefs.length > 0 ? catalogPrefs : undefined,
  };
}

export function buildNormandyBackupJson(data: {
  addons: InstalledAddon[];
  titleOptimizer: TitleOptimizerConfig;
  appearance: AppearanceSettings;
  playback: PlaybackSettings;
  subtitleStyle: SubtitleStyleSettings;
}): string {
  return JSON.stringify(
    {
      app: 'Normandy TV',
      version: 1,
      exportedAt: new Date().toISOString(),
      addons: data.addons.map((a) => ({
        id: a.id,
        name: a.name,
        manifestUrl: a.manifestUrl,
        enabled: a.enabled,
        kind: a.kind,
      })),
      titleOptimizer: data.titleOptimizer,
      appearance: data.appearance,
      playback: data.playback,
      subtitleStyle: data.subtitleStyle,
    },
    null,
    2,
  );
}

function unwrapBackupString(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (obj.t === 'str' && typeof obj.v === 'string') return obj.v;
    if (typeof obj.v === 'string') return obj.v;
  }
  return null;
}

function unwrapBackupStringSet(value: unknown): string[] {
  const result: string[] = [];
  if (Array.isArray(value)) {
    for (const v of value) if (typeof v === 'string' && v.trim()) result.push(v.trim());
    return result;
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.v)) {
      for (const v of obj.v) if (typeof v === 'string' && v.trim()) result.push(v.trim());
      return result;
    }
    if (typeof obj.v === 'string' && obj.v.trim()) {
      try {
        const inner = JSON.parse(obj.v);
        if (Array.isArray(inner)) {
          for (const v of inner) if (typeof v === 'string' && v.trim()) result.push(v.trim());
          return result;
        }
      } catch {
        return obj.v
          .split(/[\r\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
    }
  }
  return result;
}

function dedupeStrings(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/**
 * Parses a NuvioPlusIPTV Live TV backup JSON (envelope `format: 1` with `data.playlists`,
 * `data.epg_sources`, `data.favorites*`, `data.favorite_groups*`, `data.hidden_groups*`,
 * and `data.sports_mine*`), or a plain JSON object containing those fields.
 */
export function parseNuvioLiveTvBackupJson(rawText: string): ParsedNuvioLiveTvBackup {
  const trimmed = rawText.trim();
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    return {
      playlists: [],
      epgSources: [],
      favoriteChannels: [],
      favoriteGroups: [],
      hiddenGroups: [],
      followedTeams: [],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      playlists: [],
      epgSources: [],
      favoriteChannels: [],
      favoriteGroups: [],
      hiddenGroups: [],
      followedTeams: [],
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      playlists: [],
      epgSources: [],
      favoriteChannels: [],
      favoriteGroups: [],
      hiddenGroups: [],
      followedTeams: [],
    };
  }

  const root = parsed as Record<string, unknown>;
  const dataObj =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const device = typeof root.device === 'string' && root.device.trim() ? root.device.trim() : undefined;
  const savedAtMs =
    typeof root.savedAt === 'number' && Number.isFinite(root.savedAt) ? root.savedAt : undefined;

  // --- Playlists ---
  let rawPlaylistArr: unknown[] = [];
  if (Array.isArray(dataObj.playlists)) {
    rawPlaylistArr = dataObj.playlists;
  } else {
    const playlistStr = unwrapBackupString(dataObj.playlists);
    if (playlistStr) {
      try {
        const inner = JSON.parse(playlistStr);
        if (Array.isArray(inner)) rawPlaylistArr = inner;
      } catch {
        // Ignore malformed inner playlist JSON
      }
    }
  }

  const playlists: M3UPlaylistConfig[] = [];
  const seenUrls = new Set<string>();
  for (let i = 0; i < rawPlaylistArr.length; i++) {
    const item = rawPlaylistArr[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;

    const id =
      typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `nuvio-pl-${i + 1}`;
    const name =
      typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `Imported Playlist ${i + 1}`;
    const enabled = obj.enabled !== false;

    const xtreamServer = typeof obj.xtreamServer === 'string' ? obj.xtreamServer.trim() : '';
    const xtreamUsername = typeof obj.xtreamUsername === 'string' ? obj.xtreamUsername.trim() : '';
    const xtreamPassword = typeof obj.xtreamPassword === 'string' ? obj.xtreamPassword.trim() : '';
    const sourceKind =
      typeof obj.sourceType === 'string'
        ? obj.sourceType.toLowerCase()
        : typeof obj.providerKind === 'string'
          ? obj.providerKind.toLowerCase()
          : '';
    const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : '';

    const hasXtreamCreds = Boolean(xtreamServer && xtreamUsername && xtreamPassword);
    if (hasXtreamCreds || (sourceKind === 'xtream' && hasXtreamCreds)) {
      const m3uUrl = buildXtreamM3uUrl(xtreamServer, xtreamUsername, xtreamPassword);
      const dedupeKey = m3uUrl.toLowerCase();
      if (seenUrls.has(dedupeKey)) continue;
      seenUrls.add(dedupeKey);
      playlists.push({
        id,
        name,
        kind: 'xtream',
        url: m3uUrl,
        xtreamServer,
        xtreamUsername,
        xtreamPassword,
        enabled,
        priority: 'byo',
      });
    } else if (/^https?:\/\//i.test(rawUrl)) {
      const dedupeKey = rawUrl.toLowerCase();
      if (seenUrls.has(dedupeKey)) continue;
      seenUrls.add(dedupeKey);
      playlists.push({
        id,
        name,
        kind: 'm3u',
        url: rawUrl,
        enabled,
        priority: 'byo',
      });
    }
  }

  // --- EPG Sources ---
  let rawEpgArr: unknown[] = [];
  if (Array.isArray(dataObj.epg_sources)) {
    rawEpgArr = dataObj.epg_sources;
  } else if (Array.isArray(dataObj.epgSources)) {
    rawEpgArr = dataObj.epgSources;
  } else {
    const epgStr = unwrapBackupString(dataObj.epg_sources ?? dataObj.epgSources);
    if (epgStr) {
      try {
        const inner = JSON.parse(epgStr);
        if (Array.isArray(inner)) rawEpgArr = inner;
      } catch {
        // Ignore malformed inner EPG JSON
      }
    }
  }

  const epgSources: EpgSourceConfig[] = [];
  const seenEpgUrls = new Set<string>();
  for (let i = 0; i < rawEpgArr.length; i++) {
    const item = rawEpgArr[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : '';
    if (!/^https?:\/\//i.test(rawUrl)) continue;
    const key = rawUrl.toLowerCase();
    if (seenEpgUrls.has(key)) continue;
    seenEpgUrls.add(key);
    epgSources.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `epg-${i + 1}`,
      name:
        typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `EPG Guide ${i + 1}`,
      url: rawUrl,
      enabled: obj.enabled !== false,
      shiftMinutes:
        typeof obj.shiftMinutes === 'number' && Number.isFinite(obj.shiftMinutes)
          ? obj.shiftMinutes
          : undefined,
    });
  }

  // --- Favorites & Hidden Groups (across profile copies) ---
  const rawFavChannels: string[] = [];
  const rawFavGroups: string[] = [];
  const rawHiddenGroups: string[] = [];
  for (const [key, value] of Object.entries(dataObj)) {
    if (key === 'favorites' || key === 'favoriteChannels' || /^favorites_p\d+$/i.test(key)) {
      rawFavChannels.push(...unwrapBackupStringSet(value));
    } else if (
      key === 'favorite_groups' ||
      key === 'favoriteGroups' ||
      /^favorite_groups_p\d+$/i.test(key)
    ) {
      rawFavGroups.push(...unwrapBackupStringSet(value));
    } else if (
      key === 'hidden_groups' ||
      key === 'hiddenGroups' ||
      /^hidden_groups_p\d+$/i.test(key)
    ) {
      rawHiddenGroups.push(...unwrapBackupStringSet(value));
    }
  }

  const favoriteChannels = dedupeStrings(rawFavChannels);
  const favoriteGroups = dedupeStrings(rawFavGroups);
  const hiddenGroups = dedupeStrings(rawHiddenGroups);

  // --- Followed Teams ---
  const followedTeams: string[] = [];
  const seenTeams = new Set<string>();
  const addTeam = (value: unknown) => {
    if (typeof value !== 'string') return;
    const clean = value.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seenTeams.has(key)) return;
    seenTeams.add(key);
    followedTeams.push(clean);
  };

  // Plain followedTeams array at root or dataObj
  for (const candidate of [root.followedTeams, dataObj.followedTeams]) {
    if (Array.isArray(candidate)) {
      for (const entry of candidate) {
        if (typeof entry === 'string') {
          addTeam(entry);
        } else if (entry && typeof entry === 'object') {
          const t = entry as Record<string, unknown>;
          addTeam(typeof t.n === 'string' && t.n.trim() ? t.n : typeof t.name === 'string' ? t.name : t.id);
        }
      }
    }
  }

  // NuvioPlusIPTV sports_mine and per-profile sports_mine_p* entries
  for (const [key, value] of Object.entries(dataObj)) {
    if (key !== 'sports_mine' && !/^sports_mine_p\d+$/i.test(key)) continue;
    const rawStr = unwrapBackupString(value);
    if (!rawStr) continue;
    try {
      const mine = JSON.parse(rawStr) as Record<string, unknown>;
      if (mine && Array.isArray(mine.teams)) {
        for (const t of mine.teams) {
          if (!t || typeof t !== 'object') continue;
          const teamObj = t as Record<string, unknown>;
          const label =
            typeof teamObj.n === 'string' && teamObj.n.trim()
              ? teamObj.n
              : typeof teamObj.name === 'string' && teamObj.name.trim()
                ? teamObj.name
                : typeof teamObj.id === 'string'
                  ? teamObj.id
                  : '';
          addTeam(label);
        }
      }
    } catch {
      // Ignore malformed sports_mine JSON
    }
  }

  return {
    playlists,
    epgSources,
    favoriteChannels,
    favoriteGroups,
    hiddenGroups,
    followedTeams,
    device,
    savedAtMs,
  };
}
