import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AppearanceSettings,
  CatalogPrefEntry,
  ControlCenterConfig,
  CustomCatalogConfig,
  EncryptedKeyVaultEnvelope,
  EpgSourceConfig,
  InstalledAddon,
  KeySyncMode,
  M3UPlaylistConfig,
  PlaybackSettings,
  ProfileTasteState,
  SportKey,
  StremioMetaPreview,
  SubtitleStyleSettings,
  SyncedByokKeys,
  TitleOptimizerConfig,
  UserProfile,
  WatchHistoryEntry,
  WeTubeCardScale,
  WeTubeChannelRef,
  WeTubeLayoutMode,
  WeTubePlaylistRef,
  WeTubeVideo,
} from '@normandy/shared';

const RUNTIME_SUPABASE_KEY = 'citadel:runtime-supabase-v1';

const envSupabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const envSupabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

export interface ActiveSupabaseConfig {
  url: string;
  anonKey: string;
  source: 'runtime' | 'env' | 'none';
}

function isValidSupabaseUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))
    );
  } catch {
    return false;
  }
}

export function getActiveSupabaseConfig(): ActiveSupabaseConfig {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(RUNTIME_SUPABASE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { url?: string; anonKey?: string };
        const url = (parsed.url ?? '').trim().replace(/\/+$/, '');
        const anonKey = (parsed.anonKey ?? '').trim();
        if (url && anonKey && isValidSupabaseUrl(url)) {
          return { url, anonKey, source: 'runtime' };
        }
      }
    }
  } catch {
    // Ignore malformed storage entry
  }

  if (envSupabaseUrl && envSupabaseAnonKey && isValidSupabaseUrl(envSupabaseUrl)) {
    return {
      url: envSupabaseUrl.replace(/\/+$/, ''),
      anonKey: envSupabaseAnonKey,
      source: 'env',
    };
  }
  return { url: '', anonKey: '', source: 'none' };
}

function createClientFromConfig(cfg: ActiveSupabaseConfig): SupabaseClient | null {
  if (!cfg.url || !cfg.anonKey) return null;
  return createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
  });
}

let activeSupabase: SupabaseClient | null = createClientFromConfig(getActiveSupabaseConfig());

export let isSupabaseConfigured: boolean = Boolean(activeSupabase);
export let supabase: SupabaseClient | null = activeSupabase;

const configListeners = new Set<() => void>();

function notifyConfigListeners(): void {
  for (const listener of configListeners) {
    try {
      listener();
    } catch {
      // Ignore listener error
    }
  }
}

export function onSupabaseConfigChange(listener: () => void): () => void {
  configListeners.add(listener);
  return () => {
    configListeners.delete(listener);
  };
}

export function getSupabaseClient(): SupabaseClient | null {
  return activeSupabase;
}

export function isSupabaseReady(): boolean {
  return Boolean(activeSupabase);
}

export function configureRuntimeSupabase(url: string, anonKey: string): boolean {
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const cleanKey = anonKey.trim();
  if (!cleanUrl || !cleanKey || !isValidSupabaseUrl(cleanUrl)) {
    return false;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        RUNTIME_SUPABASE_KEY,
        JSON.stringify({ url: cleanUrl, anonKey: cleanKey }),
      );
    }
  } catch {
    // Ignore storage error
  }
  activeSupabase = createClientFromConfig({ url: cleanUrl, anonKey: cleanKey, source: 'runtime' });
  supabase = activeSupabase;
  isSupabaseConfigured = Boolean(activeSupabase);
  notifyConfigListeners();
  return true;
}

export function clearRuntimeSupabase(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(RUNTIME_SUPABASE_KEY);
    }
  } catch {
    // Ignore storage error
  }
  activeSupabase = createClientFromConfig(getActiveSupabaseConfig());
  supabase = activeSupabase;
  isSupabaseConfigured = Boolean(activeSupabase);
  notifyConfigListeners();
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(id: string | null | undefined): boolean {
  return Boolean(id && UUID_REGEX.test(id));
}

export interface CloudProfileSettingsPayload {
  titleOptimizer: TitleOptimizerConfig;
  controlCenter: ControlCenterConfig;
  addons: InstalledAddon[];
  playlists: M3UPlaylistConfig[];
  epgSources?: EpgSourceConfig[];
  favoriteChannels?: string[];
  favoriteLiveGroups?: string[];
  hiddenLiveGroups?: string[];
  includePublicLiveTv?: boolean;
  enabledPublicLivePresets?: string[];
  wetubeSubscriptions?: WeTubeChannelRef[];
  wetubePlaylists?: WeTubePlaylistRef[];
  wetubeHistory?: WeTubeVideo[];
  wetubeSponsorBlock?: boolean;
  kidsModeOverride?: boolean;
  wetubeKidsMode?: boolean;
  wetubeAutoplayNext?: boolean;
  wetubeCardScale?: WeTubeCardScale;
  wetubeLayout?: WeTubeLayoutMode;
  watchHistoryTombstones?: Record<string, string>;
  watchlistAddedAt?: Record<string, string>;
  watchlistTombstones?: Record<string, string>;
  settingsUpdatedAt?: string;
  followedTeams: string[];
  favoriteSports: SportKey[];
  favoriteLeagues: string[];
  favoriteReplaySports?: string[];
  replaySportSort?: 'favorites' | 'default' | 'az' | 'za';
  appearance: AppearanceSettings;
  playback: PlaybackSettings;
  subtitleStyle: SubtitleStyleSettings;
  catalogPrefs?: Record<string, CatalogPrefEntry>;
  customCatalogs?: CustomCatalogConfig[];
  watchlist?: StremioMetaPreview[];
  watchedIds?: string[];
  tasteProfile?: ProfileTasteState;
  profileOrder?: string[];
  includeFtaFallback: boolean;
  autoProxyWebStreams: boolean;
  keySyncMode?: KeySyncMode;
  encryptedKeyVault?: EncryptedKeyVaultEnvelope | null;
  syncedByokKeys?: SyncedByokKeys | null;
}

export interface CloudAccountSnapshot {
  profiles: UserProfile[];
  settingsByProfileId: Record<string, Partial<CloudProfileSettingsPayload>>;
  watchHistoryByProfileId: Record<string, WatchHistoryEntry[]>;
}

export async function mintDedicatedDeviceSession(
  email: string,
  password: string,
): Promise<{ accessToken: string; refreshToken: string; email: string }> {
  const cfg = getActiveSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error('Supabase is not configured on this device.');
  }
  const ephemeral = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const { data, error } = await ephemeral.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error || !data.session) {
    throw new Error(error?.message || 'Invalid password for dedicated TV session.');
  }
  return {
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    email: data.session.user.email || email.trim(),
  };
}

export async function sha256Pin(pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(`normandy-pin:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function syncProfilesToCloud(
  userId: string,
  profiles: UserProfile[],
): Promise<void> {
  if (!supabase || !isValidUuid(userId)) return;
  const rows = profiles
    .filter((p) => isValidUuid(p.id))
    .map((p) => ({
      id: p.id,
      user_id: userId,
      name: p.name,
      avatar_id: p.avatarId,
      custom_avatar_url: p.customAvatarUrl ?? null,
      profile_type: p.type,
      pin_hash: p.pinHash ?? null,
      has_pin: p.hasPin,
      language: p.language,
      max_rating: p.maxRating,
      updated_at: new Date().toISOString(),
    }));
  if (rows.length === 0) return;
  const { error } = await supabase.from('profiles').upsert(rows, { onConflict: 'id' });
  if (error) throw new Error(error.message);
}

export async function deleteProfileFromCloud(profileId: string): Promise<void> {
  if (!supabase || !isValidUuid(profileId)) return;
  const { error } = await supabase.from('profiles').delete().eq('id', profileId);
  if (error) throw new Error(error.message);
}

export async function syncProfileSettingsToCloud(
  profileId: string,
  payload: CloudProfileSettingsPayload,
): Promise<void> {
  if (!supabase || !isValidUuid(profileId)) return;
  const { error } = await supabase.from('profile_settings').upsert(
    {
      profile_id: profileId,
      title_optimizer_json: payload.titleOptimizer,
      control_center_json: payload.controlCenter,
      addons_json: payload.addons,
      playlists_json: payload.playlists,
      followed_teams_json: payload.followedTeams,
      // Legacy column kept empty on purpose: Debrid/BYOK credentials must stay device-local.
      debrid_json: {},
      appearance_json: payload.appearance,
      playback_json: payload.playback,
      subtitle_style_json: payload.subtitleStyle,
      catalogs_json: {
        prefs: payload.catalogPrefs ?? {},
        customCatalogs: payload.customCatalogs ?? [],
        watchlist: payload.watchlist ?? [],
        watchedIds: payload.watchedIds ?? [],
        tasteProfile: payload.tasteProfile,
        profileOrder: payload.profileOrder ?? [],
        favoriteSports: payload.favoriteSports ?? [],
        favoriteLeagues: payload.favoriteLeagues ?? [],
        favoriteReplaySports: payload.favoriteReplaySports,
        replaySportSort: payload.replaySportSort,
        epgSources: payload.epgSources,
        favoriteChannels: payload.favoriteChannels,
        favoriteLiveGroups: payload.favoriteLiveGroups,
        hiddenLiveGroups: payload.hiddenLiveGroups,
        includePublicLiveTv: payload.includePublicLiveTv,
        enabledPublicLivePresets: payload.enabledPublicLivePresets,
        wetubeSubscriptions: payload.wetubeSubscriptions,
        wetubePlaylists: payload.wetubePlaylists,
        wetubeHistory: (payload.wetubeHistory ?? []).slice(0, 50),
        wetubeSponsorBlock: payload.wetubeSponsorBlock,
        kidsModeOverride: payload.kidsModeOverride,
        wetubeKidsMode: payload.wetubeKidsMode,
        wetubeAutoplayNext: payload.wetubeAutoplayNext,
        wetubeCardScale: payload.wetubeCardScale,
        wetubeLayout: payload.wetubeLayout,
        watchHistoryTombstones: payload.watchHistoryTombstones ?? {},
        watchlistAddedAt: payload.watchlistAddedAt ?? {},
        watchlistTombstones: payload.watchlistTombstones ?? {},
        settingsUpdatedAt: payload.settingsUpdatedAt ?? new Date().toISOString(),
        keySyncMode: payload.keySyncMode ?? 'local',
        encryptedKeyVault: payload.keySyncMode === 'vault' ? (payload.encryptedKeyVault ?? null) : null,
        syncedByokKeys: payload.keySyncMode === 'rls' ? (payload.syncedByokKeys ?? null) : null,
      },
      include_fta_fallback: payload.includeFtaFallback,
      auto_proxy_web_streams: payload.autoProxyWebStreams,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'profile_id' },
  );
  if (error) throw new Error(error.message);
}

export async function deleteWatchHistoryFromCloud(
  profileId: string,
  mediaId: string,
  season?: number,
  episode?: number,
): Promise<void> {
  if (!supabase || !isValidUuid(profileId)) return;
  let query = supabase
    .from('watch_history')
    .delete()
    .eq('profile_id', profileId)
    .eq('media_id', mediaId);
  query = season !== undefined ? query.eq('season', season) : query.is('season', null);
  query = episode !== undefined ? query.eq('episode', episode) : query.is('episode', null);
  const { error } = await query;
  if (error) throw new Error(error.message);
}

export async function clearAllWatchHistoryFromCloud(profileId: string): Promise<void> {
  if (!supabase || !isValidUuid(profileId)) return;
  const { error } = await supabase
    .from('watch_history')
    .delete()
    .eq('profile_id', profileId);
  if (error) throw new Error(error.message);
}

function normalizeWatchMediaType(raw: string): WatchHistoryEntry['mediaType'] {
  const t = (raw ?? '').trim().toLowerCase();
  if (t === 'series' || t === 'tv') return 'series';
  if (t === 'sports') return 'sports';
  if (t === 'channel') return 'channel';
  return 'movie';
}

function toWatchHistoryRow(profileId: string, entry: WatchHistoryEntry) {
  return {
    profile_id: profileId,
    media_id: entry.mediaId,
    media_type: normalizeWatchMediaType(entry.mediaType),
    title: entry.title,
    poster: entry.poster ?? null,
    backdrop: entry.backdrop ?? null,
    season: entry.season ?? null,
    episode: entry.episode ?? null,
    episode_title: entry.episodeTitle ?? null,
    position_sec: Math.round(entry.positionSec),
    duration_sec: Math.round(entry.durationSec),
    updated_at: entry.updatedAt,
  };
}

export async function syncWatchHistoryToCloud(
  profileId: string,
  entry: WatchHistoryEntry,
): Promise<void> {
  if (!supabase || !isValidUuid(profileId)) return;
  const { error } = await supabase
    .from('watch_history')
    .upsert(toWatchHistoryRow(profileId, entry), {
      onConflict: 'profile_id,media_id,season,episode',
    });
  if (error) throw new Error(error.message);
}

export async function syncWatchHistoryBatchToCloud(
  profileId: string,
  entries: WatchHistoryEntry[],
): Promise<void> {
  if (!supabase || !isValidUuid(profileId) || entries.length === 0) return;
  const chunkSize = 40;
  for (let i = 0; i < entries.length; i += chunkSize) {
    const chunk = entries.slice(i, i + chunkSize).map((e) => toWatchHistoryRow(profileId, e));
    const { error } = await supabase.from('watch_history').upsert(chunk, {
      onConflict: 'profile_id,media_id,season,episode',
    });
    if (error) throw new Error(error.message);
  }
}

interface RawSettingsRow {
  profile_id: string;
  title_optimizer_json?: TitleOptimizerConfig | null;
  control_center_json?: ControlCenterConfig | null;
  addons_json?: InstalledAddon[] | null;
  playlists_json?: M3UPlaylistConfig[] | null;
  followed_teams_json?: string[] | null;
  appearance_json?: AppearanceSettings | null;
  playback_json?: PlaybackSettings | null;
  subtitle_style_json?: SubtitleStyleSettings | null;
  catalogs_json?: {
    prefs?: Record<string, CatalogPrefEntry>;
    customCatalogs?: CustomCatalogConfig[];
    watchlist?: StremioMetaPreview[];
    watchedIds?: string[];
    tasteProfile?: ProfileTasteState;
    profileOrder?: string[];
    favoriteSports?: SportKey[];
    favoriteLeagues?: string[];
    favoriteReplaySports?: string[];
    replaySportSort?: 'favorites' | 'default' | 'az' | 'za';
    epgSources?: EpgSourceConfig[];
    favoriteChannels?: string[];
    favoriteLiveGroups?: string[];
    hiddenLiveGroups?: string[];
    includePublicLiveTv?: boolean;
    enabledPublicLivePresets?: string[];
    wetubeSubscriptions?: WeTubeChannelRef[];
    wetubePlaylists?: WeTubePlaylistRef[];
    wetubeHistory?: WeTubeVideo[];
    wetubeSponsorBlock?: boolean;
    kidsModeOverride?: boolean;
    wetubeKidsMode?: boolean;
    wetubeAutoplayNext?: boolean;
    wetubeCardScale?: WeTubeCardScale;
    wetubeLayout?: WeTubeLayoutMode;
    watchHistoryTombstones?: Record<string, string>;
    watchlistAddedAt?: Record<string, string>;
    watchlistTombstones?: Record<string, string>;
    settingsUpdatedAt?: string;
    keySyncMode?: KeySyncMode;
    encryptedKeyVault?: EncryptedKeyVaultEnvelope | null;
    syncedByokKeys?: SyncedByokKeys | null;
  } | null;
  include_fta_fallback?: boolean | null;
  auto_proxy_web_streams?: boolean | null;
}

function mapSettingsRow(row: RawSettingsRow): Partial<CloudProfileSettingsPayload> {
  const result: Partial<CloudProfileSettingsPayload> = {};
  if (row.title_optimizer_json && Object.keys(row.title_optimizer_json).length > 0) {
    result.titleOptimizer = row.title_optimizer_json;
  }
  if (row.control_center_json && Object.keys(row.control_center_json).length > 0) {
    result.controlCenter = row.control_center_json;
  }
  if (Array.isArray(row.addons_json)) {
    result.addons = row.addons_json;
  }
  if (Array.isArray(row.playlists_json)) {
    result.playlists = row.playlists_json;
  }
  if (Array.isArray(row.followed_teams_json)) {
    result.followedTeams = row.followed_teams_json;
  }
  if (row.appearance_json && Object.keys(row.appearance_json).length > 0) {
    result.appearance = row.appearance_json;
  }
  if (row.playback_json && Object.keys(row.playback_json).length > 0) {
    result.playback = row.playback_json;
  }
  if (row.subtitle_style_json && Object.keys(row.subtitle_style_json).length > 0) {
    result.subtitleStyle = row.subtitle_style_json;
  }
  if (row.catalogs_json) {
    if (row.catalogs_json.prefs) result.catalogPrefs = row.catalogs_json.prefs;
    if (Array.isArray(row.catalogs_json.customCatalogs)) {
      result.customCatalogs = row.catalogs_json.customCatalogs;
    }
    if (Array.isArray(row.catalogs_json.watchlist)) {
      result.watchlist = row.catalogs_json.watchlist;
    }
    if (Array.isArray(row.catalogs_json.watchedIds)) {
      result.watchedIds = row.catalogs_json.watchedIds;
    }
    if (
      row.catalogs_json.tasteProfile &&
      typeof row.catalogs_json.tasteProfile === 'object'
    ) {
      const tp = row.catalogs_json.tasteProfile as Partial<ProfileTasteState>;
      result.tasteProfile = {
        seedFavorites: Array.isArray(tp.seedFavorites) ? tp.seedFavorites : [],
        ratings: tp.ratings && typeof tp.ratings === 'object' ? tp.ratings : {},
        likedTitles: Array.isArray(tp.likedTitles) ? tp.likedTitles : [],
        dismissedShelfIds: Array.isArray(tp.dismissedShelfIds) ? tp.dismissedShelfIds : [],
      };
    }
    if (Array.isArray(row.catalogs_json.profileOrder)) {
      result.profileOrder = row.catalogs_json.profileOrder;
    }
    if (Array.isArray(row.catalogs_json.favoriteSports)) {
      result.favoriteSports = row.catalogs_json.favoriteSports;
    }
    if (Array.isArray(row.catalogs_json.favoriteLeagues)) {
      result.favoriteLeagues = row.catalogs_json.favoriteLeagues;
    }
    if (Array.isArray(row.catalogs_json.favoriteReplaySports)) {
      result.favoriteReplaySports = row.catalogs_json.favoriteReplaySports;
    }
    if (row.catalogs_json.replaySportSort) {
      result.replaySportSort = row.catalogs_json.replaySportSort;
    }
    if (Array.isArray(row.catalogs_json.epgSources)) {
      result.epgSources = row.catalogs_json.epgSources;
    }
    if (Array.isArray(row.catalogs_json.favoriteChannels)) {
      result.favoriteChannels = row.catalogs_json.favoriteChannels;
    }
    if (Array.isArray(row.catalogs_json.favoriteLiveGroups)) {
      result.favoriteLiveGroups = row.catalogs_json.favoriteLiveGroups;
    }
    if (Array.isArray(row.catalogs_json.hiddenLiveGroups)) {
      result.hiddenLiveGroups = row.catalogs_json.hiddenLiveGroups;
    }
    if (typeof row.catalogs_json.includePublicLiveTv === 'boolean') {
      result.includePublicLiveTv = row.catalogs_json.includePublicLiveTv;
    }
    if (Array.isArray(row.catalogs_json.enabledPublicLivePresets)) {
      result.enabledPublicLivePresets = row.catalogs_json.enabledPublicLivePresets;
    }
    if (Array.isArray(row.catalogs_json.wetubeSubscriptions)) {
      result.wetubeSubscriptions = row.catalogs_json.wetubeSubscriptions;
    }
    if (Array.isArray(row.catalogs_json.wetubePlaylists)) {
      result.wetubePlaylists = row.catalogs_json.wetubePlaylists;
    }
    if (Array.isArray(row.catalogs_json.wetubeHistory)) {
      result.wetubeHistory = row.catalogs_json.wetubeHistory;
    }
    if (
      row.catalogs_json.watchHistoryTombstones &&
      typeof row.catalogs_json.watchHistoryTombstones === 'object'
    ) {
      result.watchHistoryTombstones = row.catalogs_json.watchHistoryTombstones;
    }
    if (
      row.catalogs_json.watchlistAddedAt &&
      typeof row.catalogs_json.watchlistAddedAt === 'object'
    ) {
      result.watchlistAddedAt = row.catalogs_json.watchlistAddedAt;
    }
    if (
      row.catalogs_json.watchlistTombstones &&
      typeof row.catalogs_json.watchlistTombstones === 'object'
    ) {
      result.watchlistTombstones = row.catalogs_json.watchlistTombstones;
    }
    if (typeof row.catalogs_json.settingsUpdatedAt === 'string') {
      result.settingsUpdatedAt = row.catalogs_json.settingsUpdatedAt;
    }
    if (typeof row.catalogs_json.wetubeSponsorBlock === 'boolean') {
      result.wetubeSponsorBlock = row.catalogs_json.wetubeSponsorBlock;
    }
    if (typeof row.catalogs_json.kidsModeOverride === 'boolean') {
      result.kidsModeOverride = row.catalogs_json.kidsModeOverride;
    }
    if (typeof row.catalogs_json.wetubeKidsMode === 'boolean') {
      result.wetubeKidsMode = row.catalogs_json.wetubeKidsMode;
    }
    if (typeof row.catalogs_json.wetubeAutoplayNext === 'boolean') {
      result.wetubeAutoplayNext = row.catalogs_json.wetubeAutoplayNext;
    }
    if (row.catalogs_json.wetubeCardScale) {
      result.wetubeCardScale = row.catalogs_json.wetubeCardScale;
    }
    if (row.catalogs_json.wetubeLayout) {
      result.wetubeLayout = row.catalogs_json.wetubeLayout;
    }
    if (
      row.catalogs_json.keySyncMode === 'local' ||
      row.catalogs_json.keySyncMode === 'vault' ||
      row.catalogs_json.keySyncMode === 'rls'
    ) {
      result.keySyncMode = row.catalogs_json.keySyncMode;
    }
    if (row.catalogs_json.encryptedKeyVault && typeof row.catalogs_json.encryptedKeyVault === 'object') {
      result.encryptedKeyVault = row.catalogs_json.encryptedKeyVault;
    } else if (row.catalogs_json.encryptedKeyVault === null) {
      result.encryptedKeyVault = null;
    }
    if (row.catalogs_json.syncedByokKeys && typeof row.catalogs_json.syncedByokKeys === 'object') {
      result.syncedByokKeys = row.catalogs_json.syncedByokKeys;
    } else if (row.catalogs_json.syncedByokKeys === null) {
      result.syncedByokKeys = null;
    }
  }
  if (typeof row.include_fta_fallback === 'boolean') {
    result.includeFtaFallback = row.include_fta_fallback;
  }
  if (typeof row.auto_proxy_web_streams === 'boolean') {
    result.autoProxyWebStreams = row.auto_proxy_web_streams;
  }
  return result;
}

export async function pullSingleProfileSettings(
  profileId: string,
): Promise<Partial<CloudProfileSettingsPayload> | null> {
  if (!supabase || !isValidUuid(profileId)) return null;
  const { data, error } = await supabase
    .from('profile_settings')
    .select('*')
    .eq('profile_id', profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapSettingsRow(data as RawSettingsRow) : null;
}

export async function pullCloudAccountState(userId: string): Promise<CloudAccountSnapshot> {
  if (!supabase || !isValidUuid(userId)) {
    return { profiles: [], settingsByProfileId: {}, watchHistoryByProfileId: {} };
  }

  const { data: profileRows, error: profErr } = await supabase
    .from('profiles')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (profErr) throw new Error(profErr.message);

  const profiles: UserProfile[] = (profileRows ?? []).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    avatarId: String(row.avatar_id || 'popcorn'),
    customAvatarUrl: row.custom_avatar_url ? String(row.custom_avatar_url) : undefined,
    type: row.profile_type === 'kids' ? 'kids' : 'normal',
    pinHash: row.pin_hash ? String(row.pin_hash) : undefined,
    hasPin: Boolean(row.has_pin),
    language: String(row.language || 'system'),
    maxRating: String(row.max_rating || 'NC-17'),
  }));

  if (profiles.length === 0) {
    return { profiles: [], settingsByProfileId: {}, watchHistoryByProfileId: {} };
  }

  const profileIds = profiles.map((p) => p.id);

  const [{ data: settingsRows, error: setErr }, { data: historyRows, error: histErr }] =
    await Promise.all([
      supabase.from('profile_settings').select('*').in('profile_id', profileIds),
      supabase
        .from('watch_history')
        .select('*')
        .in('profile_id', profileIds)
        .order('updated_at', { ascending: false })
        .limit(300),
    ]);

  if (setErr) throw new Error(setErr.message);
  if (histErr) throw new Error(histErr.message);

  const settingsByProfileId: Record<string, Partial<CloudProfileSettingsPayload>> = {};
  for (const row of (settingsRows ?? []) as RawSettingsRow[]) {
    settingsByProfileId[row.profile_id] = mapSettingsRow(row);
  }

  const watchHistoryByProfileId: Record<string, WatchHistoryEntry[]> = {};
  for (const row of historyRows ?? []) {
    const pid = String(row.profile_id);
    if (!watchHistoryByProfileId[pid]) watchHistoryByProfileId[pid] = [];
    watchHistoryByProfileId[pid].push({
      mediaId: String(row.media_id),
      mediaType: row.media_type as WatchHistoryEntry['mediaType'],
      title: String(row.title),
      poster: row.poster ? String(row.poster) : undefined,
      backdrop: row.backdrop ? String(row.backdrop) : undefined,
      season: typeof row.season === 'number' ? row.season : undefined,
      episode: typeof row.episode === 'number' ? row.episode : undefined,
      episodeTitle: row.episode_title ? String(row.episode_title) : undefined,
      positionSec: Number(row.position_sec || 0),
      durationSec: Number(row.duration_sec || 0),
      updatedAt: String(row.updated_at),
    });
  }

  return { profiles, settingsByProfileId, watchHistoryByProfileId };
}

export interface WatchHistorySyncPayload {
  watchHistoryByProfileId: Record<string, WatchHistoryEntry[]>;
  watchedIdsByProfileId: Record<string, string[]>;
  tombstonesByProfileId: Record<string, Record<string, string>>;
  watchlistByProfileId: Record<string, StremioMetaPreview[]>;
  watchlistAddedAtByProfileId: Record<string, Record<string, string>>;
  watchlistTombstonesByProfileId: Record<string, Record<string, string>>;
}

export async function patchProfileWatchlistToCloud(
  profileId: string,
  watchlist: StremioMetaPreview[],
  watchlistAddedAt: Record<string, string>,
  watchlistTombstones: Record<string, string>,
): Promise<void> {
  if (!supabase || !isValidUuid(profileId)) return;
  const { data: row, error: readErr } = await supabase
    .from('profile_settings')
    .select('catalogs_json')
    .eq('profile_id', profileId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  const existing = (row?.catalogs_json && typeof row.catalogs_json === 'object'
    ? row.catalogs_json
    : {}) as Record<string, unknown>;
  const { error } = await supabase
    .from('profile_settings')
    .update({
      catalogs_json: {
        ...existing,
        watchlist: watchlist.slice(0, 250),
        watchlistAddedAt,
        watchlistTombstones,
      },
      updated_at: new Date().toISOString(),
    })
    .eq('profile_id', profileId);
  if (error) throw new Error(error.message);
}

export async function pullWatchHistoryForProfiles(
  profileIds: string[],
): Promise<WatchHistorySyncPayload> {
  const validIds = profileIds.filter((id) => isValidUuid(id));
  if (!supabase || validIds.length === 0) {
    return {
      watchHistoryByProfileId: {},
      watchedIdsByProfileId: {},
      tombstonesByProfileId: {},
      watchlistByProfileId: {},
      watchlistAddedAtByProfileId: {},
      watchlistTombstonesByProfileId: {},
    };
  }

  const [{ data: historyRows, error: histErr }, { data: settingsRows, error: setErr }] =
    await Promise.all([
      supabase
        .from('watch_history')
        .select('*')
        .in('profile_id', validIds)
        .order('updated_at', { ascending: false })
        .limit(300),
      supabase
        .from('profile_settings')
        .select('profile_id, catalogs_json')
        .in('profile_id', validIds),
    ]);

  if (histErr) throw new Error(histErr.message);
  if (setErr) throw new Error(setErr.message);

  const watchHistoryByProfileId: Record<string, WatchHistoryEntry[]> = {};
  for (const row of historyRows ?? []) {
    const pid = String(row.profile_id);
    if (!watchHistoryByProfileId[pid]) watchHistoryByProfileId[pid] = [];
    watchHistoryByProfileId[pid].push({
      mediaId: String(row.media_id),
      mediaType: normalizeWatchMediaType(String(row.media_type)),
      title: String(row.title),
      poster: row.poster ? String(row.poster) : undefined,
      backdrop: row.backdrop ? String(row.backdrop) : undefined,
      season: typeof row.season === 'number' ? row.season : undefined,
      episode: typeof row.episode === 'number' ? row.episode : undefined,
      episodeTitle: row.episode_title ? String(row.episode_title) : undefined,
      positionSec: Number(row.position_sec || 0),
      durationSec: Number(row.duration_sec || 0),
      updatedAt: String(row.updated_at),
    });
  }

  const watchedIdsByProfileId: Record<string, string[]> = {};
  const tombstonesByProfileId: Record<string, Record<string, string>> = {};
  const watchlistByProfileId: Record<string, StremioMetaPreview[]> = {};
  const watchlistAddedAtByProfileId: Record<string, Record<string, string>> = {};
  const watchlistTombstonesByProfileId: Record<string, Record<string, string>> = {};
  for (const row of (settingsRows ?? []) as Array<{
    profile_id: string;
    catalogs_json?: {
      watchedIds?: string[];
      watchHistoryTombstones?: Record<string, string>;
      watchlist?: StremioMetaPreview[];
      watchlistAddedAt?: Record<string, string>;
      watchlistTombstones?: Record<string, string>;
    } | null;
  }>) {
    const pid = String(row.profile_id);
    const cats = row.catalogs_json;
    if (Array.isArray(cats?.watchedIds)) {
      watchedIdsByProfileId[pid] = cats.watchedIds;
    }
    if (cats?.watchHistoryTombstones && typeof cats.watchHistoryTombstones === 'object') {
      tombstonesByProfileId[pid] = cats.watchHistoryTombstones;
    }
    if (Array.isArray(cats?.watchlist)) {
      watchlistByProfileId[pid] = cats.watchlist;
    }
    if (cats?.watchlistAddedAt && typeof cats.watchlistAddedAt === 'object') {
      watchlistAddedAtByProfileId[pid] = cats.watchlistAddedAt;
    }
    if (cats?.watchlistTombstones && typeof cats.watchlistTombstones === 'object') {
      watchlistTombstonesByProfileId[pid] = cats.watchlistTombstones;
    }
  }

  return {
    watchHistoryByProfileId,
    watchedIdsByProfileId,
    tombstonesByProfileId,
    watchlistByProfileId,
    watchlistAddedAtByProfileId,
    watchlistTombstonesByProfileId,
  };
}
