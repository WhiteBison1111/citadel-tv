import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  ALL_STREAMING_SERVICE_IDS,
  ALL_STUDIO_IDS,
  DEFAULT_ENABLED_GENRES,
  DEFAULT_ENABLED_STREAMING_SERVICE_IDS,
  DEFAULT_ENABLED_STUDIO_IDS,
  DEFAULT_PUBLIC_IPTV_PRESET_IDS,
  DEFAULT_TITLE_OPTIMIZER_CONFIG,
  WATCH_HISTORY_CLEAR_ALL_KEY,
  canonicalMediaBaseId,
  decryptKeyVault,
  dedupeWatchHistory,
  encryptKeyVault,
  isSameWatchShow,
  mergeSyncedByokKeys,
  mergeWatchHistoryWithTombstones,
  mergeWatchlistWithTombstones,
  normalizeManifestUrl,
  pickSyncableByokKeys,
  pruneWatchTombstones,
  watchEntryKey,
  type AppearanceSettings,
  type ByokBackendConfig,
  type CastMember,
  type CatalogPrefEntry,
  type ControlCenterConfig,
  type CustomCatalogConfig,
  type DebridConfig,
  type EncryptedKeyVaultEnvelope,
  type EpgSourceConfig,
  type InstalledAddon,
  type KeySyncMode,
  type M3UChannel,
  type M3UPlaylistConfig,
  type PlaybackSettings,
  type ProfileTasteState,
  type ResolvedStream,
  type SponsorBlockSegment,
  type SportKey,
  type SportMatch,
  type StremioManifest,
  type StremioMeta,
  type StremioMetaPreview,
  type StremioVideoEpisode,
  type SubtitleStyleSettings,
  type SyncedByokKeys,
  type TasteRatingValue,
  hasEnabledVodStreamAddon,
  inheritMissingProfileAddons,
  isFinishedMovieEntry,
  shouldRemoveFinishedSeries,
  type TasteSeedTitle,
  type TitleOptimizerConfig,
  type TransferImportCandidate,
  type UserProfile,
  type WatchHistoryEntry,
  type WeTubeCardScale,
  type WeTubeChannelRef,
  type WeTubeLayoutMode,
  type WeTubePlaylistRef,
  type WeTubeVideo,
} from '@normandy/shared';
import {
  DEFAULT_ADDONS,
  DEFAULT_CONTROL_CENTER,
} from '../lib/mockData';
import { setRuntimeByokConfig } from '../lib/api';
import {
  clearAllWatchHistoryFromCloud,
  deleteProfileFromCloud,
  deleteWatchHistoryFromCloud,
  isValidUuid,
  patchProfileWatchlistToCloud,
  pullCloudAccountState,
  pullSingleProfileSettings,
  pullWatchHistoryForProfiles,
  syncProfileSettingsToCloud,
  syncProfilesToCloud,
  syncWatchHistoryBatchToCloud,
  syncWatchHistoryToCloud,
  type CloudProfileSettingsPayload,
} from '../lib/supabase';

export type ActiveTab = 'home' | 'live' | 'sports' | 'wetube' | 'profiles' | 'settings';

export type ReplaySportSortMode = 'favorites' | 'default' | 'az' | 'za';

export interface YoutubeAccountSession {
  accessToken: string;
  expiresAt: number;
  channelName: string;
  channelAvatar?: string;
  channelId?: string;
}

export interface ProfileSeedOptions {
  /** Profile ID to copy selected add-ons/settings from (null = start fresh with default Cinemeta only). */
  sourceProfileId: string | null;
  /** Exact addon IDs to carry over from the source profile. */
  addonIds?: string[];
  includePlaylists?: boolean;
  includeWetubeSubs?: boolean;
  includeAppearance?: boolean;
}

export interface CopyProfileAddonsOptions {
  sourceProfileId: string;
  targetProfileIds: string[];
  addonIds: string[];
  mode: 'merge' | 'replace';
  includePlaylists?: boolean;
  includeWetubeSubs?: boolean;
}

export interface ActivePlaybackSession {
  mediaId: string;
  /** IMDb ID when known (e.g. tt0099785) — subtitle addons such as SubSense key on this. */
  imdbId?: string;
  mediaType: 'movie' | 'series' | 'sports' | 'channel' | 'wetube';
  title: string;
  originalLanguage?: string;
  genres?: string[];
  isAnime?: boolean;
  showStatus?: string;
  isSeriesFinale?: boolean;
  releaseYear?: string;
  poster?: string;
  backdrop?: string;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  currentStream: ResolvedStream;
  versions: ResolvedStream[];
  cast: CastMember[];
  initialPositionSec: number;
  isLive?: boolean;
  episodesList?: StremioVideoEpisode[];
  currentEpisodeIndex?: number;
  sponsorSegments?: SponsorBlockSegment[];
}

interface AppState {
  activeTab: ActiveTab;
  librarySection: 'discover' | 'watchlist';
  librarySearchOpen: boolean;
  selectedTitle: StremioMeta | null;
  selectedActorId: number | null;
  selectedActorName: string | null;
  activePlayback: ActivePlaybackSession | null;

  // Auth & Profiles
  cloudUserEmail: string | null;
  cloudUserId: string | null;
  lastAccountEmail: string | null;
  lastProfileByUserId: Record<string, string>;
  deviceDefaultProfileId: string | null;
  pendingProfilePicker: boolean;
  cloudSyncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  cloudLastSyncedAt: string | null;
  cloudSyncError: string | null;
  profileSettingsCache: Record<string, Partial<CloudProfileSettingsPayload>>;
  localSettingsUpdatedAt: Record<string, string>;
  unsyncedLocalAddonsCount: number;
  profiles: UserProfile[];
  activeProfileId: string;
  unlockedProfileIds: string[];

  // Settings & Sources
  titleOptimizer: TitleOptimizerConfig;
  controlCenter: ControlCenterConfig;
  addons: InstalledAddon[];
  debrid: DebridConfig;
  playlists: M3UPlaylistConfig[];
  byoChannels: M3UChannel[];
  epgSources: EpgSourceConfig[];
  favoriteChannels: string[];
  favoriteLiveGroups: string[];
  hiddenLiveGroups: string[];
  recentChannels: string[];
  includePublicLiveTv: boolean;
  enabledPublicLivePresets: string[];
  wetubeSubscriptions: WeTubeChannelRef[];
  wetubePlaylists: WeTubePlaylistRef[];
  wetubeHistory: WeTubeVideo[];
  wetubeSponsorBlock: boolean;
  youtubeAccount: YoutubeAccountSession | null;
  youtubeAccountsByProfile: Record<string, YoutubeAccountSession | null>;
  kidsModeOverride: boolean;
  wetubeKidsMode: boolean;
  wetubeAutoplayNext: boolean;
  wetubeCardScale: WeTubeCardScale;
  wetubeLayout: WeTubeLayoutMode;
  includeFtaFallback: boolean;
  autoProxyWebStreams: boolean;
  preferredSubtitleLang: string;
  appearance: AppearanceSettings;
  playback: PlaybackSettings;
  subtitleStyle: SubtitleStyleSettings;
  catalogPrefs: Record<string, CatalogPrefEntry>;
  customCatalogs: CustomCatalogConfig[];
  watchlist: StremioMetaPreview[];
  watchedIds: string[];
  tasteProfile: ProfileTasteState;
  playerVolume: number;
  playerMuted: boolean;
  byok: ByokBackendConfig;
  keySyncMode: KeySyncMode;
  remoteKeyVault: EncryptedKeyVaultEnvelope | null;
  vaultUnlocked: boolean;

  // Watch History & Sports Pinned Score
  watchHistory: Record<string, WatchHistoryEntry[]>;
  watchHistoryTombstones: Record<string, Record<string, string>>;
  watchlistAddedAt: Record<string, Record<string, string>>;
  watchlistTombstones: Record<string, Record<string, string>>;
  followedTeams: string[];
  favoriteSports: SportKey[];
  favoriteLeagues: string[];
  pinnedMatch: SportMatch | null;
  favoriteReplaySports: string[];
  replaySportSort: ReplaySportSortMode;

  // Actions
  setActiveTab: (tab: ActiveTab) => void;
  setLibrarySection: (section: 'discover' | 'watchlist') => void;
  setLibrarySearchOpen: (open: boolean) => void;
  openTitleDetail: (meta: StremioMeta | null) => void;
  openActorProfile: (actorId: number | null, actorName?: string | null) => void;
  startPlayback: (session: ActivePlaybackSession) => void;
  switchPlaybackVersion: (stream: ResolvedStream) => void;
  closePlayback: () => void;

  setCloudSession: (userId: string | null, email: string | null) => void;
  setPendingProfilePicker: (open: boolean) => void;
  hydrateFromCloud: (
    userId: string,
    email: string | null,
    options?: { interactiveLogin?: boolean; forcePullRemote?: boolean },
  ) => Promise<void>;
  syncNow: () => Promise<void>;
  syncWatchHistoryNow: () => Promise<void>;
  pushActiveProfileToCloud: () => Promise<void>;
  pullActiveProfileFromCloud: () => Promise<void>;
  addOrUpdateProfile: (profile: UserProfile, seedOptions?: ProfileSeedOptions) => void;
  copyProfileAddons: (opts: CopyProfileAddonsOptions) => Promise<{ updatedProfiles: number; copiedAddons: number }>;
  selectProfile: (profileId: string) => void;
  unlockProfile: (profileId: string) => void;
  deleteProfile: (profileId: string) => void;
  reorderProfiles: (fromIndex: number, toIndex: number) => void;
  setDeviceDefaultProfile: (profileId: string | null) => void;

  setTitleOptimizer: (cfg: TitleOptimizerConfig) => void;
  setControlCenter: (cfg: ControlCenterConfig) => void;
  setAddons: (addons: InstalledAddon[]) => void;
  setDebrid: (debrid: DebridConfig) => void;
  setPlaylists: (playlists: M3UPlaylistConfig[]) => void;
  setByoChannels: (channels: M3UChannel[]) => void;
  setEpgSources: (sources: EpgSourceConfig[]) => void;
  toggleFavoriteChannel: (key: string) => void;
  setFavoriteChannels: (keys: string[]) => void;
  toggleFavoriteLiveGroup: (group: string) => void;
  setFavoriteLiveGroups: (groups: string[]) => void;
  toggleHiddenLiveGroup: (group: string) => void;
  setHiddenLiveGroups: (groups: string[]) => void;
  recordRecentChannel: (key: string) => void;
  setIncludePublicLiveTv: (enabled: boolean) => void;
  togglePublicLivePreset: (presetId: string) => void;
  toggleWetubeSubscription: (ch: Omit<WeTubeChannelRef, 'subscribedAt'>) => void;
  mergeWetubeSubscriptions: (channels: WeTubeChannelRef[]) => number;
  addWetubePlaylist: (pl: WeTubePlaylistRef) => void;
  removeWetubePlaylist: (playlistId: string) => void;
  importWetubeHistory: (videos: WeTubeVideo[]) => number;
  setYoutubeAccount: (acct: YoutubeAccountSession | null) => void;
  recordWetubeHistory: (video: WeTubeVideo) => void;
  clearWetubeHistory: () => void;
  setWetubeSponsorBlock: (enabled: boolean) => void;
  setKidsModeOverride: (enabled: boolean) => void;
  setWetubeKidsMode: (enabled: boolean) => void;
  setWetubeAutoplayNext: (enabled: boolean) => void;
  setWetubeCardScale: (scale: WeTubeCardScale) => void;
  setWetubeLayout: (layout: WeTubeLayoutMode) => void;
  setIncludeFtaFallback: (enabled: boolean) => void;
  setAutoProxyWebStreams: (enabled: boolean) => void;
  setPreferredSubtitleLang: (lang: string) => void;
  setAppearance: (cfg: AppearanceSettings) => void;
  setPlayback: (cfg: PlaybackSettings) => void;
  setSubtitleStyle: (cfg: SubtitleStyleSettings) => void;
  setCatalogPref: (key: string, entry: CatalogPrefEntry) => void;
  setCatalogPrefs: (prefs: Record<string, CatalogPrefEntry>) => void;
  addCustomCatalog: (cat: CustomCatalogConfig) => void;
  removeCustomCatalog: (id: string) => void;
  toggleWatchlist: (item: StremioMetaPreview) => void;
  importWatchlist: (items: StremioMetaPreview[]) => number;
  toggleWatched: (id: string) => void;
  markWatched: (ids: string | string[]) => void;
  toggleWatchedKeys: (ids: string[]) => void;
  rateTitle: (item: StremioMetaPreview, value: TasteRatingValue | null) => void;
  setTasteSeeds: (seeds: TasteSeedTitle[]) => void;
  toggleTasteSeed: (item: TasteSeedTitle) => void;
  dismissRecShelf: (shelfId: string) => void;
  restoreDismissedRecShelves: () => void;
  setPlayerAudio: (volume: number, muted: boolean) => void;
  setByok: (cfg: ByokBackendConfig) => void;
  setKeySyncMode: (mode: KeySyncMode) => Promise<void>;
  saveKeyVaultToCloud: (passphrase: string) => Promise<void>;
  unlockKeyVaultFromCloud: (passphrase: string) => Promise<SyncedByokKeys>;
  mergeImportedAddons: (candidates: TransferImportCandidate[]) => number;
  updateAddonManifest: (addonId: string, manifest: StremioManifest) => void;
  importWatchHistory: (entries: WatchHistoryEntry[]) => number;

  recordWatchProgress: (
    entry: WatchHistoryEntry,
    opts?: { showStatus?: string; isSeriesFinale?: boolean },
  ) => void;
  removeWatchProgress: (mediaId: string, season?: number, episode?: number) => void;
  clearWatchHistory: () => void;
  toggleFollowTeam: (teamId: string) => void;
  toggleFavoriteSport: (sport: SportKey) => void;
  toggleFavoriteLeague: (leagueKey: string) => void;
  setPinnedMatch: (match: SportMatch | null) => void;
  toggleFavoriteReplaySport: (sportKey: string) => void;
  setReplaySportSort: (sort: ReplaySportSortMode) => void;
}

const INITIAL_PROFILES: UserProfile[] = [
  {
    id: 'profile-main',
    name: 'Alex',
    avatarId: 'popcorn',
    type: 'normal',
    hasPin: false,
    language: 'system',
    maxRating: 'NC-17',
  },
  {
    id: 'profile-kids',
    name: 'Kids',
    avatarId: 'blue-pup',
    type: 'kids',
    hasPin: false,
    language: 'system',
    maxRating: 'PG',
  },
];

const DEFAULT_APPEARANCE: AppearanceSettings = {
  heroStyle: 'cinematic',
  heroSource: 'popular_mixed',
  heroCycleSec: 8,
  heroHeight: 'standard',
  posterDensity: 'comfortable',
  accentTheme: 'white',
  showRatings: true,
  showReleaseYear: true,
  clockFormat: '12h',
  showClock: true,
  rowOrder: ['Continue Watching', 'Movies & Series'],
  cardScale: 'md',
  uiScale: 1,
  cardStyle: 'poster',
  rowGap: 'normal',
  layoutMode: 'row',
  showHero: true,
  showContinueWatching: true,
  showSearchBar: true,
  showSportsTab: true,
  showWetubeTab: true,
  showCardTitles: true,
  showMediaTypeBadge: true,
  blurUnwatchedEpisodes: false,
  hideUnwatchedDescriptions: false,
  showWatchlistRow: true,
  showGenreBar: true,
  enabledGenres: DEFAULT_ENABLED_GENRES,
  enabledStreamingServices: DEFAULT_ENABLED_STREAMING_SERVICE_IDS,
  streamingServiceOrder: ALL_STREAMING_SERVICE_IDS,
  streamingServiceRegion: 'US',
  streamingExclusivesOnly: true,
  alwaysOpenStreamingServices: [],
  enabledStudios: DEFAULT_ENABLED_STUDIO_IDS,
  studioOrder: ALL_STUDIO_IDS,
  alwaysOpenStudios: [],
  homeSectionOrder: ['hero', 'continue_watching'],
  showForYouShelves: true,
  enableAiForYouRows: true,
};

const DEFAULT_TASTE_PROFILE: ProfileTasteState = {
  seedFavorites: [],
  ratings: {},
  likedTitles: [],
};

function normalizeTasteMediaKey(rawId: string): string {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('tmdb:')) {
    const core = trimmed.slice(5).split(':')[0]?.trim() || '';
    return core ? `tmdb:${core}` : '';
  }
  return trimmed.split(':')[0]?.trim() || trimmed;
}

const DEFAULT_PLAYBACK: PlaybackSettings = {
  maxQuality: 'auto',
  preferredAudioLang: 'device',
  onlyShowPreferredAudioLanguages: true,
  includeOriginalAudio: true,
  audioBoostDb: 10,
  autoPlayNextEpisode: true,
  preferCachedDebrid: true,
  xrayAutoOnPause: true,
  hardwareAcceleration: true,
  autoPlayBestStream: true,
  autoPlayCountdownSec: 10,
  autoSkipSilentWebStreams: false,
  preferWebSafeAudio: false,
  externalPlayer: 'builtin',
  defaultPlaybackSpeed: 1,
  defaultAspectRatio: 'contain',
  skipStepSec: 10,
  transmuxMode: 'auto',
  showSeekPreview: true,
};

const DEFAULT_SUBTITLE_STYLE: SubtitleStyleSettings = {
  language: 'English',
  onlyShowPreferredLanguages: true,
  autoEnable: true,
  animeSubtitleSource: 'animetosho',
  fontSize: 'md',
  textColor: '#ffffff',
  backgroundOpacity: 'semi',
  backgroundColor: '#000000',
  fontFamily: 'sans',
  edgeStyle: 'shadow',
};

export const DEFAULT_BYOK: ByokBackendConfig = {
  customWorkerUrl: '',
  tmdbApiKey: '',
  visionProvider: 'auto',
  geminiApiKey: '',
  groqApiKey: '',
  customAiBaseUrl: '',
  customAiApiKey: '',
  customAiModel: 'gpt-4o-mini',
  transmuxServerUrl: '',
};

function resolveProfileAddonsWithDonor(
  addons: InstalledAddon[] | undefined,
  activeProfileId: string,
  profiles: UserProfile[],
  cache: Record<string, Partial<CloudProfileSettingsPayload>>,
  extraDonorAddons?: InstalledAddon[],
): InstalledAddon[] | undefined {
  if (!addons) return addons;
  const primaryDonorProfile = profiles.find((p) => p.type !== 'kids' && p.id !== activeProfileId);
  const donorAddons =
    (primaryDonorProfile ? cache[primaryDonorProfile.id]?.addons : undefined) ??
    Object.entries(cache).find(
      ([pid, snap]) => pid !== activeProfileId && hasEnabledVodStreamAddon(snap?.addons),
    )?.[1]?.addons ??
    extraDonorAddons;
  return inheritMissingProfileAddons(addons, donorAddons);
}

function createProfileScopedDefaults(profile?: UserProfile): Partial<AppState> {
  return {
    titleOptimizer: DEFAULT_TITLE_OPTIMIZER_CONFIG,
    controlCenter: DEFAULT_CONTROL_CENTER,
    addons: DEFAULT_ADDONS.map((a) => ({ ...a })),
    playlists: [],
    epgSources: [],
    favoriteChannels: [],
    favoriteLiveGroups: [],
    hiddenLiveGroups: [],
    recentChannels: [],
    includePublicLiveTv: true,
    enabledPublicLivePresets: [...DEFAULT_PUBLIC_IPTV_PRESET_IDS],
    wetubeSubscriptions: [],
    wetubePlaylists: [],
    wetubeHistory: [],
    wetubeSponsorBlock: true,
    kidsModeOverride: false,
    wetubeKidsMode: profile?.type === 'kids',
    wetubeAutoplayNext: true,
    wetubeCardScale: 'md',
    wetubeLayout: 'grid',
    includeFtaFallback: true,
    autoProxyWebStreams: true,
    preferredSubtitleLang: 'English',
    appearance: DEFAULT_APPEARANCE,
    playback: DEFAULT_PLAYBACK,
    subtitleStyle: DEFAULT_SUBTITLE_STYLE,
    catalogPrefs: {},
    customCatalogs: [],
    watchlist: [],
    watchedIds: [],
    tasteProfile: DEFAULT_TASTE_PROFILE,
    followedTeams: ['northfield'],
    favoriteSports: [],
    favoriteLeagues: [],
    favoriteReplaySports: [],
    replaySportSort: 'favorites',
  };
}

function createAccountScopedDefaults(): Partial<AppState> {
  return {
    profileSettingsCache: {},
    localSettingsUpdatedAt: {},
    unsyncedLocalAddonsCount: 0,
    unlockedProfileIds: [],
    byoChannels: [],
    youtubeAccount: null,
    youtubeAccountsByProfile: {},
    watchHistory: {},
    watchHistoryTombstones: {},
    watchlistAddedAt: {},
    watchlistTombstones: {},
    pinnedMatch: null,
    pendingProfilePicker: false,
    selectedTitle: null,
    selectedActorId: null,
    selectedActorName: null,
    activePlayback: null,
    ...createProfileScopedDefaults(),
  };
}

function buildSettingsPayload(state: AppState): CloudProfileSettingsPayload {
  return {
    titleOptimizer: state.titleOptimizer,
    controlCenter: state.controlCenter,
    addons: state.addons,
    playlists: state.playlists,
    epgSources: state.epgSources,
    favoriteChannels: state.favoriteChannels,
    favoriteLiveGroups: state.favoriteLiveGroups,
    hiddenLiveGroups: state.hiddenLiveGroups,
    includePublicLiveTv: state.includePublicLiveTv,
    enabledPublicLivePresets: state.enabledPublicLivePresets,
    wetubeSubscriptions: state.wetubeSubscriptions,
    wetubePlaylists: state.wetubePlaylists,
    wetubeHistory: state.wetubeHistory.slice(0, 50),
    wetubeSponsorBlock: state.wetubeSponsorBlock,
    kidsModeOverride: state.kidsModeOverride,
    wetubeKidsMode: state.wetubeKidsMode,
    wetubeAutoplayNext: state.wetubeAutoplayNext,
    wetubeCardScale: state.wetubeCardScale,
    wetubeLayout: state.wetubeLayout,
    watchHistoryTombstones: state.watchHistoryTombstones[state.activeProfileId] ?? {},
    watchlistAddedAt: state.watchlistAddedAt[state.activeProfileId] ?? {},
    watchlistTombstones: state.watchlistTombstones[state.activeProfileId] ?? {},
    settingsUpdatedAt: state.localSettingsUpdatedAt[state.activeProfileId] ?? undefined,
    followedTeams: state.followedTeams,
    favoriteSports: state.favoriteSports,
    favoriteLeagues: state.favoriteLeagues,
    favoriteReplaySports: state.favoriteReplaySports,
    replaySportSort: state.replaySportSort,
    appearance: state.appearance,
    playback: state.playback,
    subtitleStyle: state.subtitleStyle,
    catalogPrefs: state.catalogPrefs,
    customCatalogs: state.customCatalogs,
    watchlist: state.watchlist,
    watchedIds: state.watchedIds,
    tasteProfile: state.tasteProfile,
    profileOrder: state.profiles.map((p) => p.id),
    includeFtaFallback: state.includeFtaFallback,
    autoProxyWebStreams: state.autoProxyWebStreams,
    keySyncMode: state.keySyncMode,
    encryptedKeyVault: state.keySyncMode === 'vault' ? state.remoteKeyVault : null,
    syncedByokKeys: state.keySyncMode === 'rls' ? pickSyncableByokKeys(state.byok) : null,
  };
}

// In-memory only: never persisted to localStorage or uploaded anywhere.
let sessionVaultPassphrase: string | null = null;
let vaultSyncTimer: ReturnType<typeof setTimeout> | null = null;
const settingsSyncTimers = new Map<string, ReturnType<typeof setTimeout>>();

function resolveAccountKeySync(
  activeRemote: Partial<CloudProfileSettingsPayload> | undefined,
  allByProfile: Record<string, Partial<CloudProfileSettingsPayload>>,
): {
  keySyncMode?: KeySyncMode;
  encryptedKeyVault?: EncryptedKeyVaultEnvelope | null;
  syncedByokKeys?: SyncedByokKeys | null;
} {
  if (
    activeRemote?.keySyncMode === 'vault' &&
    activeRemote.encryptedKeyVault
  ) {
    return {
      keySyncMode: 'vault',
      encryptedKeyVault: activeRemote.encryptedKeyVault,
      syncedByokKeys: null,
    };
  }
  if (
    activeRemote?.keySyncMode === 'rls' &&
    activeRemote.syncedByokKeys
  ) {
    return {
      keySyncMode: 'rls',
      encryptedKeyVault: null,
      syncedByokKeys: activeRemote.syncedByokKeys,
    };
  }

  let newestVault: EncryptedKeyVaultEnvelope | null = null;
  let rlsKeys: SyncedByokKeys | null = null;
  for (const snap of Object.values(allByProfile)) {
    if (snap?.keySyncMode === 'vault' && snap.encryptedKeyVault) {
      if (
        !newestVault ||
        (Date.parse(snap.encryptedKeyVault.updatedAt) || 0) >
          (Date.parse(newestVault.updatedAt) || 0)
      ) {
        newestVault = snap.encryptedKeyVault;
      }
    } else if (snap?.keySyncMode === 'rls' && snap.syncedByokKeys && !rlsKeys) {
      rlsKeys = snap.syncedByokKeys;
    }
  }

  if (newestVault) {
    return { keySyncMode: 'vault', encryptedKeyVault: newestVault, syncedByokKeys: null };
  }
  if (rlsKeys) {
    return { keySyncMode: 'rls', encryptedKeyVault: null, syncedByokKeys: rlsKeys };
  }
  if (activeRemote?.keySyncMode === 'local') {
    return { keySyncMode: 'local', encryptedKeyVault: null, syncedByokKeys: null };
  }
  return {};
}

function normalizeLocalProfileUuids(state: AppState): {
  profiles: UserProfile[];
  activeProfileId: string;
  unlockedProfileIds: string[];
  watchHistory: Record<string, WatchHistoryEntry[]>;
  watchHistoryTombstones: Record<string, Record<string, string>>;
  watchlistAddedAt: Record<string, Record<string, string>>;
  watchlistTombstones: Record<string, Record<string, string>>;
  profileSettingsCache: Record<string, Partial<CloudProfileSettingsPayload>>;
  youtubeAccountsByProfile: Record<string, YoutubeAccountSession | null>;
} {
  const idMap = new Map<string, string>();
  const profiles = state.profiles.map((p) => {
    if (isValidUuid(p.id)) {
      idMap.set(p.id, p.id);
      return p;
    }
    const nextId = crypto.randomUUID();
    idMap.set(p.id, nextId);
    return { ...p, id: nextId };
  });

  const activeProfileId = idMap.get(state.activeProfileId) ?? profiles[0]?.id ?? state.activeProfileId;
  const unlockedProfileIds = state.unlockedProfileIds.map((id) => idMap.get(id) ?? id);
  const watchHistory: Record<string, WatchHistoryEntry[]> = {};
  for (const [k, entries] of Object.entries(state.watchHistory)) {
    const mappedKey = idMap.get(k) ?? k;
    watchHistory[mappedKey] = entries;
  }
  const watchHistoryTombstones: Record<string, Record<string, string>> = {};
  for (const [k, map] of Object.entries(state.watchHistoryTombstones ?? {})) {
    watchHistoryTombstones[idMap.get(k) ?? k] = map;
  }
  const watchlistAddedAt: Record<string, Record<string, string>> = {};
  for (const [k, map] of Object.entries(state.watchlistAddedAt ?? {})) {
    watchlistAddedAt[idMap.get(k) ?? k] = map;
  }
  const watchlistTombstones: Record<string, Record<string, string>> = {};
  for (const [k, map] of Object.entries(state.watchlistTombstones ?? {})) {
    watchlistTombstones[idMap.get(k) ?? k] = map;
  }
  const profileSettingsCache: Record<string, Partial<CloudProfileSettingsPayload>> = {};
  for (const [k, snap] of Object.entries(state.profileSettingsCache ?? {})) {
    profileSettingsCache[idMap.get(k) ?? k] = snap;
  }
  const youtubeAccountsByProfile: Record<string, YoutubeAccountSession | null> = {};
  for (const [k, acct] of Object.entries(state.youtubeAccountsByProfile ?? {})) {
    youtubeAccountsByProfile[idMap.get(k) ?? k] = acct;
  }

  return {
    profiles,
    activeProfileId,
    unlockedProfileIds,
    watchHistory,
    watchHistoryTombstones,
    watchlistAddedAt,
    watchlistTombstones,
    profileSettingsCache,
    youtubeAccountsByProfile,
  };
}

function applySettingsSnapshot(
  snap: Partial<CloudProfileSettingsPayload> | undefined,
  state: AppState,
): Partial<AppState> {
  if (!snap) return {};
  const next: Partial<AppState> = {};
  if (snap.titleOptimizer) next.titleOptimizer = { ...DEFAULT_TITLE_OPTIMIZER_CONFIG, ...snap.titleOptimizer };
  if (snap.controlCenter) next.controlCenter = { ...DEFAULT_CONTROL_CENTER, ...snap.controlCenter };
  if (snap.addons) next.addons = snap.addons;
  if (snap.playlists) next.playlists = snap.playlists;
  if (snap.epgSources) next.epgSources = snap.epgSources;
  if (snap.favoriteChannels) next.favoriteChannels = snap.favoriteChannels;
  if (snap.favoriteLiveGroups) next.favoriteLiveGroups = snap.favoriteLiveGroups;
  if (snap.hiddenLiveGroups) next.hiddenLiveGroups = snap.hiddenLiveGroups;
  if (typeof snap.includePublicLiveTv === 'boolean') next.includePublicLiveTv = snap.includePublicLiveTv;
  if (Array.isArray(snap.enabledPublicLivePresets)) next.enabledPublicLivePresets = snap.enabledPublicLivePresets;
  if (Array.isArray(snap.wetubeSubscriptions)) next.wetubeSubscriptions = snap.wetubeSubscriptions;
  if (Array.isArray(snap.wetubePlaylists)) next.wetubePlaylists = snap.wetubePlaylists;
  if (Array.isArray(snap.wetubeHistory)) next.wetubeHistory = snap.wetubeHistory;
  if (typeof snap.wetubeSponsorBlock === 'boolean') next.wetubeSponsorBlock = snap.wetubeSponsorBlock;
  if (typeof snap.kidsModeOverride === 'boolean') next.kidsModeOverride = snap.kidsModeOverride;
  if (typeof snap.wetubeKidsMode === 'boolean') next.wetubeKidsMode = snap.wetubeKidsMode;
  if (typeof snap.wetubeAutoplayNext === 'boolean') next.wetubeAutoplayNext = snap.wetubeAutoplayNext;
  if (snap.wetubeCardScale) next.wetubeCardScale = snap.wetubeCardScale;
  if (snap.wetubeLayout) next.wetubeLayout = snap.wetubeLayout;
  if (snap.followedTeams) next.followedTeams = snap.followedTeams;
  if (snap.favoriteSports) next.favoriteSports = snap.favoriteSports;
  if (snap.favoriteLeagues) next.favoriteLeagues = snap.favoriteLeagues;
  if (Array.isArray(snap.favoriteReplaySports)) next.favoriteReplaySports = snap.favoriteReplaySports;
  if (snap.replaySportSort) next.replaySportSort = snap.replaySportSort;
  if (snap.appearance) next.appearance = { ...DEFAULT_APPEARANCE, ...snap.appearance };
  if (snap.playback) next.playback = { ...DEFAULT_PLAYBACK, ...snap.playback };
  if (snap.subtitleStyle) {
    next.subtitleStyle = { ...DEFAULT_SUBTITLE_STYLE, ...snap.subtitleStyle };
    next.preferredSubtitleLang = next.subtitleStyle.language;
  }
  if (snap.catalogPrefs) next.catalogPrefs = snap.catalogPrefs;
  if (snap.customCatalogs) next.customCatalogs = snap.customCatalogs;
  if (snap.watchlist) next.watchlist = snap.watchlist;
  if (snap.watchedIds) next.watchedIds = snap.watchedIds;
  if (snap.tasteProfile) {
    next.tasteProfile = {
      seedFavorites: Array.isArray(snap.tasteProfile.seedFavorites) ? snap.tasteProfile.seedFavorites : [],
      ratings: snap.tasteProfile.ratings && typeof snap.tasteProfile.ratings === 'object' ? snap.tasteProfile.ratings : {},
      likedTitles: Array.isArray(snap.tasteProfile.likedTitles) ? snap.tasteProfile.likedTitles : [],
      dismissedShelfIds: Array.isArray(snap.tasteProfile.dismissedShelfIds) ? snap.tasteProfile.dismissedShelfIds : [],
    };
  }
  if (typeof snap.includeFtaFallback === 'boolean') next.includeFtaFallback = snap.includeFtaFallback;
  if (typeof snap.autoProxyWebStreams === 'boolean') next.autoProxyWebStreams = snap.autoProxyWebStreams;
  if (snap.keySyncMode === 'rls' && snap.syncedByokKeys) {
    next.keySyncMode = 'rls';
    next.remoteKeyVault = null;
    next.byok = mergeSyncedByokKeys(state.byok, snap.syncedByokKeys);
  } else if (snap.keySyncMode === 'vault' && snap.encryptedKeyVault) {
    next.keySyncMode = 'vault';
    next.remoteKeyVault = snap.encryptedKeyVault;
  }
  return next;
}

function triggerSettingsCloudSync(state: AppState): void {
  const pid = state.activeProfileId;
  const nowIso = new Date().toISOString();
  const snapshot: CloudProfileSettingsPayload = {
    ...buildSettingsPayload(state),
    settingsUpdatedAt: nowIso,
  };
  if (pid) {
    useAppStore.setState((cur) => ({
      localSettingsUpdatedAt: {
        ...cur.localSettingsUpdatedAt,
        [pid]: nowIso,
      },
      profileSettingsCache: {
        ...cur.profileSettingsCache,
        [pid]: snapshot,
      },
    }));
  }
  if (!state.cloudUserId || !isValidUuid(pid)) return;

  const existingTimer = settingsSyncTimers.get(pid);
  if (existingTimer) clearTimeout(existingTimer);

  const timer = setTimeout(() => {
    settingsSyncTimers.delete(pid);
    const latest = useAppStore.getState();
    if (!latest.cloudUserId || !isValidUuid(pid)) return;
    const isStillActive = latest.activeProfileId === pid;
    const freshTs = latest.localSettingsUpdatedAt[pid] ?? new Date().toISOString();
    const freshPayload: CloudProfileSettingsPayload = isStillActive
      ? { ...buildSettingsPayload(latest), settingsUpdatedAt: freshTs }
      : {
          ...buildSettingsPayload(latest),
          ...(latest.profileSettingsCache[pid] ?? snapshot),
          settingsUpdatedAt: freshTs,
        };
    void syncProfileSettingsToCloud(pid, freshPayload)
      .then(() => {
        useAppStore.setState({
          unsyncedLocalAddonsCount: 0,
          cloudLastSyncedAt: freshTs,
          cloudSyncStatus: 'synced',
          cloudSyncError: null,
        });
      })
      .catch((err) => {
        useAppStore.setState({
          cloudSyncError: err instanceof Error ? err.message : 'Settings sync failed',
        });
      });
  }, 600);
  settingsSyncTimers.set(pid, timer);
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      activeTab: 'home',
      librarySection: 'discover',
      librarySearchOpen: false,
      selectedTitle: null,
      selectedActorId: null,
      selectedActorName: null,
      activePlayback: null,

      cloudUserEmail: null,
      cloudUserId: null,
      lastAccountEmail: null,
      lastProfileByUserId: {},
      deviceDefaultProfileId: null,
      pendingProfilePicker: false,
      cloudSyncStatus: 'idle',
      cloudLastSyncedAt: null,
      cloudSyncError: null,
      profileSettingsCache: {},
      localSettingsUpdatedAt: {},
      unsyncedLocalAddonsCount: 0,
      profiles: INITIAL_PROFILES,
      activeProfileId: INITIAL_PROFILES[0].id,
      unlockedProfileIds: [INITIAL_PROFILES[0].id],

      titleOptimizer: DEFAULT_TITLE_OPTIMIZER_CONFIG,
      controlCenter: DEFAULT_CONTROL_CENTER,
      addons: DEFAULT_ADDONS,
      debrid: { provider: 'real-debrid', apiKey: '', enabled: false },
      playlists: [],
      byoChannels: [],
      epgSources: [],
      favoriteChannels: [],
      favoriteLiveGroups: [],
      hiddenLiveGroups: [],
      recentChannels: [],
      includePublicLiveTv: true,
      enabledPublicLivePresets: [...DEFAULT_PUBLIC_IPTV_PRESET_IDS],
      wetubeSubscriptions: [],
      wetubePlaylists: [],
      wetubeHistory: [],
      wetubeSponsorBlock: true,
      youtubeAccount: null,
      youtubeAccountsByProfile: {},
      kidsModeOverride: false,
      wetubeKidsMode: false,
      wetubeAutoplayNext: true,
      wetubeCardScale: 'md',
      wetubeLayout: 'grid',
      includeFtaFallback: true,
      autoProxyWebStreams: true,
      preferredSubtitleLang: 'English',
      appearance: DEFAULT_APPEARANCE,
      playback: DEFAULT_PLAYBACK,
      subtitleStyle: DEFAULT_SUBTITLE_STYLE,
      catalogPrefs: {},
      customCatalogs: [],
      watchlist: [],
      watchedIds: [],
      tasteProfile: DEFAULT_TASTE_PROFILE,
      playerVolume: 1,
      playerMuted: false,
      byok: DEFAULT_BYOK,
      keySyncMode: 'local',
      remoteKeyVault: null,
      vaultUnlocked: false,

      watchHistory: {},
      watchHistoryTombstones: {},
      watchlistAddedAt: {},
      watchlistTombstones: {},
      followedTeams: ['northfield'],
      favoriteSports: [],
      favoriteLeagues: [],
      pinnedMatch: null,
      favoriteReplaySports: [],
      replaySportSort: 'favorites',

      setActiveTab: (activeTab) => set({ activeTab }),
      setLibrarySection: (librarySection) => set({ librarySection }),
      setLibrarySearchOpen: (librarySearchOpen) => set({ librarySearchOpen }),
      openTitleDetail: (selectedTitle) => set({ selectedTitle }),
      openActorProfile: (selectedActorId, actorName = null) =>
        set({
          selectedActorId,
          selectedActorName: selectedActorId ? (actorName ?? null) : null,
        }),

      // Strict single-player singleton: replacing activePlayback closes any existing stream
      startPlayback: (activePlayback) => set({ activePlayback }),
      switchPlaybackVersion: (stream) =>
        set((s) =>
          s.activePlayback
            ? { activePlayback: { ...s.activePlayback, currentStream: stream } }
            : s,
        ),
      closePlayback: () => set({ activePlayback: null }),

      setCloudSession: (cloudUserId, cloudUserEmail) =>
        set((s) => {
          if (!cloudUserId) {
            sessionVaultPassphrase = null;
            if (vaultSyncTimer) {
              clearTimeout(vaultSyncTimer);
              vaultSyncTimer = null;
            }
            const clearedSession = {
              cloudUserId: null,
              cloudUserEmail: null,
              cloudSyncStatus: 'idle' as const,
              cloudLastSyncedAt: null,
              cloudSyncError: null,
              pendingProfilePicker: false,
              keySyncMode: 'local' as KeySyncMode,
              remoteKeyVault: null,
              vaultUnlocked: false,
            };
            // Initial load while signed out must not wipe local-only data.
            if (!s.cloudUserId) return clearedSession;
            return {
              ...createAccountScopedDefaults(),
              profiles: INITIAL_PROFILES,
              activeProfileId: INITIAL_PROFILES[0].id,
              unlockedProfileIds: [INITIAL_PROFILES[0].id],
              lastProfileByUserId: s.lastProfileByUserId,
        deviceDefaultProfileId: s.deviceDefaultProfileId,
              ...clearedSession,
            };
          }
          if (s.cloudUserId === cloudUserId) {
            return {
              cloudUserId,
              cloudUserEmail,
              lastAccountEmail: cloudUserEmail ?? s.lastAccountEmail,
            };
          }
          return {
            ...createAccountScopedDefaults(),
            profiles: [],
            activeProfileId: '',
            cloudUserId,
            cloudUserEmail,
            lastAccountEmail: cloudUserEmail ?? s.lastAccountEmail,
            cloudSyncStatus: 'syncing',
            cloudSyncError: null,
          };
        }),
      setPendingProfilePicker: (pendingProfilePicker) => set({ pendingProfilePicker }),

      hydrateFromCloud: async (userId, email, options) => {
        if (!isValidUuid(userId)) return;
        const currentBefore = get();
        const previousEmail = currentBefore.lastAccountEmail;
        const emailChanged = Boolean(
          !currentBefore.cloudUserId &&
            previousEmail &&
            email &&
            previousEmail.toLowerCase() !== email.toLowerCase(),
        );
        const isAccountSwitch =
          Boolean(currentBefore.cloudUserId && currentBefore.cloudUserId !== userId) || emailChanged;
        if (isAccountSwitch) {
          sessionVaultPassphrase = null;
          if (vaultSyncTimer) {
            clearTimeout(vaultSyncTimer);
            vaultSyncTimer = null;
          }
        }
        set({
          ...(isAccountSwitch
            ? {
                ...createAccountScopedDefaults(),
                profiles: [],
                activeProfileId: '',
                keySyncMode: 'local' as KeySyncMode,
                remoteKeyVault: null,
                vaultUnlocked: false,
              }
            : {}),
          cloudUserId: userId,
          cloudUserEmail: email,
          lastAccountEmail: email ?? currentBefore.lastAccountEmail,
          cloudSyncStatus: 'syncing',
          cloudSyncError: null,
        });

        try {
          const remote = await pullCloudAccountState(userId);

          if (remote.profiles.length === 0) {
            // Fresh account: clear any account-scoped state from a previous user or local mode.
            // Device-local BYOK/Debrid credentials and player volume are intentionally preserved.
            set({
              ...createAccountScopedDefaults(),
              profiles: [],
              activeProfileId: '',
              cloudSyncStatus: 'synced',
              cloudLastSyncedAt: new Date().toISOString(),
              cloudSyncError: null,
            });
            return;
          }

          const current = get();
          const preferredOrder = Object.values(remote.settingsByProfileId).find(
            (s) => Array.isArray(s?.profileOrder) && s.profileOrder.length > 0,
          )?.profileOrder;
          const orderedRemoteProfiles =
            preferredOrder && preferredOrder.length > 0
              ? [...remote.profiles].sort((a, b) => {
                  const ia = preferredOrder.indexOf(a.id);
                  const ib = preferredOrder.indexOf(b.id);
                  if (ia === -1 && ib === -1) return 0;
                  if (ia === -1) return 1;
                  if (ib === -1) return -1;
                  return ia - ib;
                })
              : remote.profiles;

          const deviceDefaultId = current.deviceDefaultProfileId;
          const hasDeviceDefault = Boolean(
            deviceDefaultId && orderedRemoteProfiles.some((p) => p.id === deviceDefaultId),
          );
          const rememberedId = current.lastProfileByUserId[userId];
          const hasRemembered = Boolean(
            rememberedId && orderedRemoteProfiles.some((p) => p.id === rememberedId),
          );
          const hasCurrentActive = orderedRemoteProfiles.some(
            (p) => p.id === current.activeProfileId,
          );
          const nextActiveId =
            !options?.forcePullRemote && hasDeviceDefault
              ? (deviceDefaultId as string)
              : hasRemembered
                ? rememberedId
                : hasCurrentActive
                  ? current.activeProfileId
                  : orderedRemoteProfiles[0].id;

          const shouldPromptPicker =
            options?.interactiveLogin === true ||
            (!hasDeviceDefault &&
              orderedRemoteProfiles.length > 1 &&
              !hasRemembered &&
              !hasCurrentActive);

          const latestLocal = get();
          const mergedHistory: Record<string, WatchHistoryEntry[]> = { ...latestLocal.watchHistory };
          const mergedTombstonesByProfile: Record<string, Record<string, string>> = {
            ...latestLocal.watchHistoryTombstones,
          };
          const mergedWlAddedByProfile: Record<string, Record<string, string>> = {
            ...latestLocal.watchlistAddedAt,
          };
          const mergedWlTombsByProfile: Record<string, Record<string, string>> = {
            ...latestLocal.watchlistTombstones,
          };
          const mergedWatchlistByProfile: Record<string, StremioMetaPreview[]> = {};
          const pendingWatchlistUploads: Array<{
            pid: string;
            watchlist: StremioMetaPreview[];
            addedAt: Record<string, string>;
            tombstones: Record<string, string>;
          }> = [];
          const pendingUploads: Array<{ pid: string; entries: WatchHistoryEntry[] }> = [];
          const pendingDeletes: Array<{
            pid: string;
            keys: Array<{ mediaId: string; season?: number; episode?: number }>;
          }> = [];
          const tombstonesDirtyPids = new Set<string>();

          for (const rp of remote.profiles) {
            const localEntries = latestLocal.watchHistory[rp.id] ?? [];
            const remoteEntries = remote.watchHistoryByProfileId[rp.id] ?? [];
            const localTombs = latestLocal.watchHistoryTombstones[rp.id] ?? {};
            const remoteTombs = remote.settingsByProfileId[rp.id]?.watchHistoryTombstones ?? {};
            const { merged, uploadCandidates, remoteDeleteKeys, mergedTombstones } =
              mergeWatchHistoryWithTombstones(localEntries, remoteEntries, localTombs, remoteTombs);
            mergedHistory[rp.id] = merged;
            mergedTombstonesByProfile[rp.id] = mergedTombstones;
            if (JSON.stringify(mergedTombstones) !== JSON.stringify(remoteTombs)) {
              tombstonesDirtyPids.add(rp.id);
            }
            if (uploadCandidates.length > 0) {
              pendingUploads.push({ pid: rp.id, entries: uploadCandidates });
            }
            if (remoteDeleteKeys.length > 0) {
              pendingDeletes.push({ pid: rp.id, keys: remoteDeleteKeys });
            }

            const localWl =
              rp.id === latestLocal.activeProfileId
                ? latestLocal.watchlist
                : (latestLocal.profileSettingsCache[rp.id]?.watchlist ?? []);
            const remoteWl = remote.settingsByProfileId[rp.id]?.watchlist ?? [];
            const wlMerge = mergeWatchlistWithTombstones(
              localWl,
              remoteWl,
              latestLocal.watchlistAddedAt[rp.id] ?? {},
              remote.settingsByProfileId[rp.id]?.watchlistAddedAt ?? {},
              latestLocal.watchlistTombstones[rp.id] ?? {},
              remote.settingsByProfileId[rp.id]?.watchlistTombstones ?? {},
            );
            mergedWatchlistByProfile[rp.id] = wlMerge.merged;
            mergedWlAddedByProfile[rp.id] = wlMerge.mergedAddedAt;
            mergedWlTombsByProfile[rp.id] = wlMerge.mergedTombstones;
            if (wlMerge.remoteDirty && isValidUuid(rp.id)) {
              pendingWatchlistUploads.push({
                pid: rp.id,
                watchlist: wlMerge.merged,
                addedAt: wlMerge.mergedAddedAt,
                tombstones: wlMerge.mergedTombstones,
              });
            }
          }

          if (pendingWatchlistUploads.length > 0) {
            void Promise.all(
              pendingWatchlistUploads.map((u) =>
                patchProfileWatchlistToCloud(u.pid, u.watchlist, u.addedAt, u.tombstones).catch(
                  () => {},
                ),
              ),
            );
          }

          if (pendingUploads.length > 0) {
            void Promise.all(
              pendingUploads.map((item) => syncWatchHistoryBatchToCloud(item.pid, item.entries)),
            );
          }
          if (pendingDeletes.length > 0) {
            void Promise.all(
              pendingDeletes.flatMap((item) =>
                item.keys.map((k) =>
                  deleteWatchHistoryFromCloud(item.pid, k.mediaId, k.season, k.episode).catch(() => {}),
                ),
              ),
            );
          }

          const activeRemoteSettings = remote.settingsByProfileId[nextActiveId];
          const resolvedKeySync = resolveAccountKeySync(
            activeRemoteSettings,
            remote.settingsByProfileId,
          );
          const mergedActiveSettings: Partial<CloudProfileSettingsPayload> | undefined =
            activeRemoteSettings || resolvedKeySync.keySyncMode
              ? {
                  ...(activeRemoteSettings ?? {}),
                  ...resolvedKeySync,
                  watchHistoryTombstones: mergedTombstonesByProfile[nextActiveId] ?? {},
                }
              : undefined;
          const nextSettingsCache: Record<string, Partial<CloudProfileSettingsPayload>> = {
            ...remote.settingsByProfileId,
          };
          for (const pid of tombstonesDirtyPids) {
            if (nextSettingsCache[pid]) {
              nextSettingsCache[pid] = {
                ...nextSettingsCache[pid],
                watchHistoryTombstones: mergedTombstonesByProfile[pid] ?? {},
              };
            }
          }
          if (!activeRemoteSettings || Object.keys(activeRemoteSettings).length === 0) {
            void syncProfileSettingsToCloud(nextActiveId, {
              ...buildSettingsPayload(latestLocal),
              watchHistoryTombstones: mergedTombstonesByProfile[nextActiveId] ?? {},
            });
          } else if (tombstonesDirtyPids.has(nextActiveId)) {
            void syncProfileSettingsToCloud(nextActiveId, {
              ...buildSettingsPayload(latestLocal),
              ...(mergedActiveSettings ?? {}),
              watchHistoryTombstones: mergedTombstonesByProfile[nextActiveId] ?? {},
            }).catch(() => {});
          }

          const targetProfile = orderedRemoteProfiles.find((p) => p.id === nextActiveId);
          const localTs = Date.parse(latestLocal.localSettingsUpdatedAt[nextActiveId] ?? '') || 0;
          const remoteTs = Date.parse(activeRemoteSettings?.settingsUpdatedAt ?? '') || 0;
          const defaultUrls = new Set(
            DEFAULT_ADDONS.map((a) => normalizeManifestUrl(a.manifestUrl).toLowerCase()),
          );
          const remoteAddonUrls = new Set(
            (activeRemoteSettings?.addons ?? []).map((a) =>
              normalizeManifestUrl(a.manifestUrl).toLowerCase(),
            ),
          );
          const localOnlyCustomAddons = latestLocal.addons.filter((a) => {
            const norm = normalizeManifestUrl(a.manifestUrl).toLowerCase();
            return norm && !defaultUrls.has(norm) && !remoteAddonUrls.has(norm);
          });

          const canPreserveLocal =
            !isAccountSwitch &&
            !options?.forcePullRemote &&
            latestLocal.activeProfileId === nextActiveId;

          const localIsStrictlyNewer =
            canPreserveLocal && localTs > 0 && localTs > remoteTs;
          const protectUnstampedLocalAddons =
            canPreserveLocal &&
            !localIsStrictlyNewer &&
            remoteTs === 0 &&
            Boolean(activeRemoteSettings?.addons) &&
            localOnlyCustomAddons.length > 0;

          if (localIsStrictlyNewer) {
            // Local edits are strictly newer than cloud — push local settings up instead of overwriting.
            const pushedAt = new Date(Math.max(Date.now(), localTs)).toISOString();
            const pushedPayload: CloudProfileSettingsPayload = {
              ...buildSettingsPayload(latestLocal),
              ...resolvedKeySync,
              watchHistoryTombstones: mergedTombstonesByProfile[nextActiveId] ?? {},
              settingsUpdatedAt: pushedAt,
            };
            nextSettingsCache[nextActiveId] = pushedPayload;
            void syncProfileSettingsToCloud(nextActiveId, pushedPayload).catch(() => {});
            set({
              profiles: orderedRemoteProfiles,
              activeProfileId: nextActiveId,
              lastProfileByUserId: {
                ...latestLocal.lastProfileByUserId,
                [userId]: nextActiveId,
              },
              pendingProfilePicker: shouldPromptPicker,
              watchHistory: mergedHistory,
              watchHistoryTombstones: mergedTombstonesByProfile,
              watchlistAddedAt: mergedWlAddedByProfile,
              watchlistTombstones: mergedWlTombsByProfile,
              watchlist: mergedWatchlistByProfile[nextActiveId] ?? latestLocal.watchlist,
              profileSettingsCache: nextSettingsCache,
              localSettingsUpdatedAt: {
                ...latestLocal.localSettingsUpdatedAt,
                [nextActiveId]: pushedAt,
              },
              unsyncedLocalAddonsCount: 0,
              youtubeAccount: latestLocal.youtubeAccountsByProfile[nextActiveId] ?? null,
              ...(resolvedKeySync.keySyncMode === 'rls' && resolvedKeySync.syncedByokKeys
                ? {
                    keySyncMode: 'rls' as KeySyncMode,
                    remoteKeyVault: null,
                    byok: mergeSyncedByokKeys(latestLocal.byok, resolvedKeySync.syncedByokKeys),
                  }
                : resolvedKeySync.keySyncMode === 'vault' && resolvedKeySync.encryptedKeyVault
                  ? {
                      keySyncMode: 'vault' as KeySyncMode,
                      remoteKeyVault: resolvedKeySync.encryptedKeyVault,
                    }
                  : {}),
              cloudSyncStatus: 'synced',
              cloudLastSyncedAt: new Date().toISOString(),
              cloudSyncError: null,
            });
          } else {
            const snapshotToApply = applySettingsSnapshot(mergedActiveSettings, latestLocal);
            const baseResolvedAddons = protectUnstampedLocalAddons
              ? latestLocal.addons
              : snapshotToApply.addons;
            const resolvedAddons = resolveProfileAddonsWithDonor(
              baseResolvedAddons ?? DEFAULT_ADDONS,
              nextActiveId,
              orderedRemoteProfiles,
              nextSettingsCache,
              latestLocal.addons,
            );
            if (protectUnstampedLocalAddons && nextSettingsCache[nextActiveId]) {
              nextSettingsCache[nextActiveId] = {
                ...nextSettingsCache[nextActiveId],
                addons: latestLocal.addons,
              };
            }
            set({
              profiles: orderedRemoteProfiles,
              activeProfileId: nextActiveId,
              lastProfileByUserId: {
                ...latestLocal.lastProfileByUserId,
                [userId]: nextActiveId,
              },
              pendingProfilePicker: shouldPromptPicker,
              watchHistory: mergedHistory,
              watchHistoryTombstones: mergedTombstonesByProfile,
              watchlistAddedAt: mergedWlAddedByProfile,
              watchlistTombstones: mergedWlTombsByProfile,
              profileSettingsCache: nextSettingsCache,
              localSettingsUpdatedAt: {
                ...latestLocal.localSettingsUpdatedAt,
                [nextActiveId]:
                  activeRemoteSettings?.settingsUpdatedAt ??
                  latestLocal.localSettingsUpdatedAt[nextActiveId] ??
                  '',
              },
              unsyncedLocalAddonsCount: protectUnstampedLocalAddons
                ? localOnlyCustomAddons.length
                : 0,
              youtubeAccount: latestLocal.youtubeAccountsByProfile[nextActiveId] ?? null,
              ...createProfileScopedDefaults(targetProfile),
              ...snapshotToApply,
              watchlist: mergedWatchlistByProfile[nextActiveId] ?? snapshotToApply.watchlist ?? [],
              ...(resolvedAddons ? { addons: resolvedAddons } : {}),
              cloudSyncStatus: 'synced',
              cloudLastSyncedAt: new Date().toISOString(),
              cloudSyncError: null,
            });
          }

          if (
            resolvedKeySync.keySyncMode === 'vault' &&
            resolvedKeySync.encryptedKeyVault &&
            sessionVaultPassphrase
          ) {
            try {
              const decrypted = await decryptKeyVault(
                resolvedKeySync.encryptedKeyVault,
                sessionVaultPassphrase,
              );
              set((cur) => ({
                byok: mergeSyncedByokKeys(cur.byok, decrypted),
                vaultUnlocked: true,
              }));
            } catch {
              sessionVaultPassphrase = null;
              set({ vaultUnlocked: false });
            }
          }
        } catch (err) {
          set({
            cloudSyncStatus: 'error',
            cloudSyncError: err instanceof Error ? err.message : 'Cloud sync failed',
          });
        }
      },

      syncNow: async () => {
        const s = get();
        if (!s.cloudUserId || !isValidUuid(s.cloudUserId)) return;
        set({ cloudSyncStatus: 'syncing', cloudSyncError: null });
        try {
          const normalized = normalizeLocalProfileUuids(s);
          if (normalized.activeProfileId !== s.activeProfileId) {
            set({
              profiles: normalized.profiles,
              activeProfileId: normalized.activeProfileId,
              unlockedProfileIds: normalized.unlockedProfileIds,
              watchHistory: normalized.watchHistory,
              watchHistoryTombstones: normalized.watchHistoryTombstones,
              profileSettingsCache: normalized.profileSettingsCache,
              youtubeAccountsByProfile: normalized.youtubeAccountsByProfile,
            });
          }
          await syncProfilesToCloud(s.cloudUserId, normalized.profiles);
          const remote = await pullCloudAccountState(s.cloudUserId);
          const pid = normalized.activeProfileId;
          const localTs = Date.parse(get().localSettingsUpdatedAt[pid] ?? '') || 0;
          const remoteTs = Date.parse(remote.settingsByProfileId[pid]?.settingsUpdatedAt ?? '') || 0;
          const hasRemoteRow = Boolean(
            remote.settingsByProfileId[pid] &&
              Object.keys(remote.settingsByProfileId[pid] ?? {}).length > 0,
          );
          if (!hasRemoteRow || (localTs > 0 && localTs > remoteTs)) {
            const nowIso = new Date().toISOString();
            const payload: CloudProfileSettingsPayload = {
              ...buildSettingsPayload(get()),
              settingsUpdatedAt: nowIso,
            };
            await syncProfileSettingsToCloud(pid, payload);
            set((cur) => ({
              localSettingsUpdatedAt: { ...cur.localSettingsUpdatedAt, [pid]: nowIso },
              profileSettingsCache: { ...cur.profileSettingsCache, [pid]: payload },
              unsyncedLocalAddonsCount: 0,
            }));
          }
          const activeHist = normalized.watchHistory[pid] ?? [];
          if (activeHist.length > 0) {
            await syncWatchHistoryBatchToCloud(pid, activeHist);
          }
          await get().hydrateFromCloud(s.cloudUserId, s.cloudUserEmail);
        } catch (err) {
          set({
            cloudSyncStatus: 'error',
            cloudSyncError: err instanceof Error ? err.message : 'Manual sync failed',
          });
        }
      },

      syncWatchHistoryNow: async () => {
        const s = get();
        if (!s.cloudUserId || !isValidUuid(s.cloudUserId)) return;
        const validIds = s.profiles.map((p) => p.id).filter((id) => isValidUuid(id));
        if (validIds.length === 0) return;

        try {
          const remote = await pullWatchHistoryForProfiles(validIds);
          const latestLocal = get();
          const mergedHistory: Record<string, WatchHistoryEntry[]> = {
            ...latestLocal.watchHistory,
          };
          const mergedTombstonesByProfile: Record<string, Record<string, string>> = {
            ...latestLocal.watchHistoryTombstones,
          };
          const mergedWlAddedByProfile: Record<string, Record<string, string>> = {
            ...latestLocal.watchlistAddedAt,
          };
          const mergedWlTombsByProfile: Record<string, Record<string, string>> = {
            ...latestLocal.watchlistTombstones,
          };
          const nextSettingsCache: Record<string, Partial<CloudProfileSettingsPayload>> = {
            ...latestLocal.profileSettingsCache,
          };
          const pendingWatchlistUploads: Array<{
            pid: string;
            watchlist: StremioMetaPreview[];
            addedAt: Record<string, string>;
            tombstones: Record<string, string>;
          }> = [];
          const pendingUploads: Array<{ pid: string; entries: WatchHistoryEntry[] }> = [];
          const pendingDeletes: Array<{
            pid: string;
            keys: Array<{ mediaId: string; season?: number; episode?: number }>;
          }> = [];
          let activeWatchedIds = latestLocal.watchedIds;
          let activeWatchlist = latestLocal.watchlist;
          let historyChanged = false;
          let watchedChanged = false;
          let watchlistChanged = false;

          for (const pid of validIds) {
            const localEntries = latestLocal.watchHistory[pid] ?? [];
            const remoteEntries = remote.watchHistoryByProfileId[pid] ?? [];
            const localTombs = latestLocal.watchHistoryTombstones[pid] ?? {};
            const remoteTombs = remote.tombstonesByProfileId[pid] ?? {};
            const { merged, uploadCandidates, remoteDeleteKeys, mergedTombstones } =
              mergeWatchHistoryWithTombstones(localEntries, remoteEntries, localTombs, remoteTombs);

            if (JSON.stringify(merged) !== JSON.stringify(localEntries)) {
              mergedHistory[pid] = merged;
              historyChanged = true;
            }
            if (JSON.stringify(mergedTombstones) !== JSON.stringify(localTombs)) {
              mergedTombstonesByProfile[pid] = mergedTombstones;
              historyChanged = true;
            }
            if (uploadCandidates.length > 0) {
              pendingUploads.push({ pid, entries: uploadCandidates });
            }
            if (remoteDeleteKeys.length > 0) {
              pendingDeletes.push({ pid, keys: remoteDeleteKeys });
            }

            const remoteWatched = remote.watchedIdsByProfileId[pid];
            if (Array.isArray(remoteWatched) && remoteWatched.length > 0) {
              if (pid === latestLocal.activeProfileId) {
                const union = [...new Set([...latestLocal.watchedIds, ...remoteWatched])].slice(0, 1500);
                if (union.length !== latestLocal.watchedIds.length) {
                  activeWatchedIds = union;
                  watchedChanged = true;
                }
              }
              const cached = nextSettingsCache[pid];
              const existingCached = cached?.watchedIds ?? [];
              const mergedCached = [...new Set([...existingCached, ...remoteWatched])].slice(0, 1500);
              if (cached) {
                nextSettingsCache[pid] = {
                  ...cached,
                  watchedIds: mergedCached,
                  watchHistoryTombstones: mergedTombstones,
                };
              }
            }

            const localWl =
              pid === latestLocal.activeProfileId
                ? latestLocal.watchlist
                : (latestLocal.profileSettingsCache[pid]?.watchlist ?? []);
            const remoteWl = remote.watchlistByProfileId[pid] ?? [];
            const wlMerge = mergeWatchlistWithTombstones(
              localWl,
              remoteWl,
              latestLocal.watchlistAddedAt[pid] ?? {},
              remote.watchlistAddedAtByProfileId[pid] ?? {},
              latestLocal.watchlistTombstones[pid] ?? {},
              remote.watchlistTombstonesByProfileId[pid] ?? {},
            );
            if (wlMerge.localDirty) {
              mergedWlAddedByProfile[pid] = wlMerge.mergedAddedAt;
              mergedWlTombsByProfile[pid] = wlMerge.mergedTombstones;
              if (pid === latestLocal.activeProfileId) {
                activeWatchlist = wlMerge.merged;
              }
              if (nextSettingsCache[pid]) {
                nextSettingsCache[pid] = {
                  ...nextSettingsCache[pid],
                  watchlist: wlMerge.merged,
                  watchlistAddedAt: wlMerge.mergedAddedAt,
                  watchlistTombstones: wlMerge.mergedTombstones,
                };
              }
              watchlistChanged = true;
            }
            if (wlMerge.remoteDirty && isValidUuid(pid)) {
              pendingWatchlistUploads.push({
                pid,
                watchlist: wlMerge.merged,
                addedAt: wlMerge.mergedAddedAt,
                tombstones: wlMerge.mergedTombstones,
              });
            }
          }

          if (pendingWatchlistUploads.length > 0) {
            void Promise.all(
              pendingWatchlistUploads.map((u) =>
                patchProfileWatchlistToCloud(u.pid, u.watchlist, u.addedAt, u.tombstones).catch(
                  () => {},
                ),
              ),
            );
          }

          if (pendingUploads.length > 0) {
            void Promise.all(
              pendingUploads.map((item) =>
                syncWatchHistoryBatchToCloud(item.pid, item.entries).catch(() => {}),
              ),
            );
          }
          if (pendingDeletes.length > 0) {
            void Promise.all(
              pendingDeletes.flatMap((item) =>
                item.keys.map((k) =>
                  deleteWatchHistoryFromCloud(item.pid, k.mediaId, k.season, k.episode).catch(() => {}),
                ),
              ),
            );
          }

          if (historyChanged || watchedChanged || watchlistChanged) {
            set({
              watchHistory: mergedHistory,
              watchHistoryTombstones: mergedTombstonesByProfile,
              watchlistAddedAt: mergedWlAddedByProfile,
              watchlistTombstones: mergedWlTombsByProfile,
              profileSettingsCache: nextSettingsCache,
              ...(watchedChanged ? { watchedIds: activeWatchedIds } : {}),
              ...(watchlistChanged ? { watchlist: activeWatchlist } : {}),
            });
          }
        } catch {
          // Silent background sync — keep local state intact on transient network errors.
        }
      },

      pushActiveProfileToCloud: async () => {
        const s = get();
        if (!s.cloudUserId || !isValidUuid(s.cloudUserId)) {
          throw new Error('Sign in to Supabase Cloud first under Profiles.');
        }
        set({ cloudSyncStatus: 'syncing', cloudSyncError: null });
        try {
          const normalized = normalizeLocalProfileUuids(s);
          if (normalized.activeProfileId !== s.activeProfileId) {
            set({
              profiles: normalized.profiles,
              activeProfileId: normalized.activeProfileId,
              unlockedProfileIds: normalized.unlockedProfileIds,
              watchHistory: normalized.watchHistory,
              watchHistoryTombstones: normalized.watchHistoryTombstones,
              profileSettingsCache: normalized.profileSettingsCache,
              youtubeAccountsByProfile: normalized.youtubeAccountsByProfile,
            });
          }
          const pid = normalized.activeProfileId;
          const nowIso = new Date().toISOString();
          await syncProfilesToCloud(s.cloudUserId, normalized.profiles);
          const payload: CloudProfileSettingsPayload = {
            ...buildSettingsPayload(get()),
            settingsUpdatedAt: nowIso,
          };
          await syncProfileSettingsToCloud(pid, payload);
          const activeHist = normalized.watchHistory[pid] ?? [];
          if (activeHist.length > 0) {
            await syncWatchHistoryBatchToCloud(pid, activeHist);
          }
          set((cur) => ({
            localSettingsUpdatedAt: { ...cur.localSettingsUpdatedAt, [pid]: nowIso },
            profileSettingsCache: { ...cur.profileSettingsCache, [pid]: payload },
            unsyncedLocalAddonsCount: 0,
            cloudSyncStatus: 'synced',
            cloudLastSyncedAt: nowIso,
            cloudSyncError: null,
          }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Push to cloud failed';
          set({ cloudSyncStatus: 'error', cloudSyncError: msg });
          throw err;
        }
      },

      pullActiveProfileFromCloud: async () => {
        const s = get();
        if (!s.cloudUserId || !isValidUuid(s.cloudUserId)) {
          throw new Error('Sign in to Supabase Cloud first under Profiles.');
        }
        await get().hydrateFromCloud(s.cloudUserId, s.cloudUserEmail, { forcePullRemote: true });
      },

      addOrUpdateProfile: (profile, seedOptions) => {
        const s = get();
        const exists = s.profiles.some((p) => p.id === profile.id);
        const nextProfiles = exists
          ? s.profiles.map((p) => (p.id === profile.id ? profile : p))
          : [...s.profiles, profile];

        if (exists) {
          set({ profiles: nextProfiles });
          if (s.cloudUserId && isValidUuid(s.cloudUserId)) {
            void syncProfilesToCloud(s.cloudUserId, nextProfiles).catch(() => {});
          }
          return;
        }

        // Persist outgoing active profile's live state & YouTube session before switching
        const prevId = s.activeProfileId;
        const outgoingSnapshot = prevId ? buildSettingsPayload(s) : null;
        const nextCache: Record<string, Partial<CloudProfileSettingsPayload>> = {
          ...s.profileSettingsCache,
          ...(prevId && outgoingSnapshot ? { [prevId]: outgoingSnapshot } : {}),
        };
        const nextYtMap: Record<string, YoutubeAccountSession | null> = {
          ...s.youtubeAccountsByProfile,
          ...(prevId ? { [prevId]: s.youtubeAccount } : {}),
          [profile.id]: null,
        };

        // Build isolated defaults for the new profile, carrying over ONLY what the user selected
        const seedDefaults = createProfileScopedDefaults(profile);
        let seededStatePatch: Partial<AppState> = { ...seedDefaults };
        if (seedOptions?.sourceProfileId) {
          const srcSnap =
            seedOptions.sourceProfileId === prevId
              ? outgoingSnapshot
              : nextCache[seedOptions.sourceProfileId];
          if (srcSnap) {
            if (Array.isArray(seedOptions.addonIds)) {
              const wanted = new Set(seedOptions.addonIds);
              const carriedAddons = (srcSnap.addons ?? [])
                .filter((a) => wanted.has(a.id))
                .map((a) => ({ ...a }));
              if (carriedAddons.length > 0) {
                seededStatePatch.addons = carriedAddons;
              }
            }
            if (seedOptions.includePlaylists) {
              seededStatePatch.playlists = (srcSnap.playlists ?? []).map((p) => ({ ...p }));
              seededStatePatch.epgSources = (srcSnap.epgSources ?? []).map((e) => ({ ...e }));
            }
            if (seedOptions.includeWetubeSubs) {
              seededStatePatch.wetubeSubscriptions = (srcSnap.wetubeSubscriptions ?? []).map((c) => ({ ...c }));
              seededStatePatch.wetubePlaylists = (srcSnap.wetubePlaylists ?? []).map((p) => ({ ...p }));
            }
            if (seedOptions.includeAppearance && srcSnap.appearance) {
              seededStatePatch.appearance = { ...DEFAULT_APPEARANCE, ...srcSnap.appearance };
            }
          }
        }
        // Guarantee newly created Kids/secondary profiles inherit enabled VOD stream & subtitle addons
        // from the primary profile when they would otherwise start with catalog-only defaults.
        if (!hasEnabledVodStreamAddon(seededStatePatch.addons)) {
          const inherited = resolveProfileAddonsWithDonor(
            seededStatePatch.addons ?? DEFAULT_ADDONS,
            profile.id,
            nextProfiles,
            nextCache,
            s.addons,
          );
          if (inherited) {
            seededStatePatch.addons = inherited;
          }
        }

        const newProfilePayload = buildSettingsPayload({
          ...s,
          ...seededStatePatch,
          profiles: nextProfiles,
          activeProfileId: profile.id,
          watchHistoryTombstones: { ...s.watchHistoryTombstones, [profile.id]: {} },
        });
        nextCache[profile.id] = newProfilePayload;

        set({
          ...seededStatePatch,
          profiles: nextProfiles,
          activeProfileId: profile.id,
          profileSettingsCache: nextCache,
          youtubeAccount: null,
          youtubeAccountsByProfile: nextYtMap,
          pendingProfilePicker: false,
          selectedTitle: null,
          selectedActorId: null,
          selectedActorName: null,
          librarySearchOpen: false,
          lastProfileByUserId: s.cloudUserId
            ? { ...s.lastProfileByUserId, [s.cloudUserId]: profile.id }
            : s.lastProfileByUserId,
          unlockedProfileIds: [...new Set([...s.unlockedProfileIds, profile.id])],
        });

        if (s.cloudUserId && isValidUuid(s.cloudUserId)) {
          void syncProfilesToCloud(s.cloudUserId, nextProfiles)
            .then(() => {
              if (isValidUuid(profile.id)) {
                return syncProfileSettingsToCloud(profile.id, newProfilePayload);
              }
            })
            .catch(() => {});
        }
      },

      copyProfileAddons: async ({
        sourceProfileId,
        targetProfileIds,
        addonIds,
        mode,
        includePlaylists,
        includeWetubeSubs,
      }) => {
        const s = get();
        const srcSnap: Partial<CloudProfileSettingsPayload> =
          sourceProfileId === s.activeProfileId
            ? buildSettingsPayload(s)
            : (s.profileSettingsCache[sourceProfileId] ?? {});

        const wantedIds = new Set(addonIds);
        const chosenAddons = (srcSnap.addons ?? [])
          .filter((a) => wantedIds.has(a.id))
          .map((a) => ({ ...a }));

        const targets = targetProfileIds.filter(
          (id) => id !== sourceProfileId && s.profiles.some((p) => p.id === id),
        );
        if (targets.length === 0) {
          return { updatedProfiles: 0, copiedAddons: 0 };
        }

        const nextCache: Record<string, Partial<CloudProfileSettingsPayload>> = {
          ...s.profileSettingsCache,
        };
        const syncTasks: Array<Promise<void>> = [];
        let activePatch: Partial<AppState> | null = null;

        for (const targetId of targets) {
          const targetProfile = s.profiles.find((p) => p.id === targetId);
          const baseState = buildSettingsPayload({
            ...s,
            ...createProfileScopedDefaults(targetProfile),
            ...applySettingsSnapshot(
              targetId === s.activeProfileId ? buildSettingsPayload(s) : nextCache[targetId],
              s,
            ),
            activeProfileId: targetId,
          });

          let nextAddons: InstalledAddon[];
          if (mode === 'replace') {
            nextAddons = chosenAddons.map((a) => ({ ...a }));
          } else {
            const existing = baseState.addons ?? [];
            const seenUrls = new Set(existing.map((a) => normalizeManifestUrl(a.manifestUrl).toLowerCase()));
            const toAdd = chosenAddons.filter((a) => {
              const norm = normalizeManifestUrl(a.manifestUrl).toLowerCase();
              if (!norm || seenUrls.has(norm)) return false;
              seenUrls.add(norm);
              return true;
            });
            nextAddons = [...existing, ...toAdd];
          }

          const updatedPayload: CloudProfileSettingsPayload = {
            ...baseState,
            addons: nextAddons,
            ...(includePlaylists
              ? {
                  playlists: [
                    ...(baseState.playlists ?? []),
                    ...(srcSnap.playlists ?? []).filter(
                      (p) => !(baseState.playlists ?? []).some((e) => e.url === p.url),
                    ),
                  ],
                  epgSources: [
                    ...(baseState.epgSources ?? []),
                    ...(srcSnap.epgSources ?? []).filter(
                      (e) => !(baseState.epgSources ?? []).some((ex) => ex.url === e.url),
                    ),
                  ],
                }
              : {}),
            ...(includeWetubeSubs
              ? {
                  wetubeSubscriptions: [
                    ...(baseState.wetubeSubscriptions ?? []),
                    ...(srcSnap.wetubeSubscriptions ?? []).filter(
                      (c) =>
                        !(baseState.wetubeSubscriptions ?? []).some(
                          (ex) => ex.channelId === c.channelId,
                        ),
                    ),
                  ].slice(0, 120),
                  wetubePlaylists: [
                    ...(baseState.wetubePlaylists ?? []),
                    ...(srcSnap.wetubePlaylists ?? []).filter(
                      (p) =>
                        !(baseState.wetubePlaylists ?? []).some(
                          (ex) => ex.playlistId === p.playlistId,
                        ),
                    ),
                  ].slice(0, 40),
                }
              : {}),
          };

          nextCache[targetId] = updatedPayload;
          if (targetId === s.activeProfileId) {
            activePatch = {
              addons: updatedPayload.addons,
              ...(includePlaylists
                ? { playlists: updatedPayload.playlists, epgSources: updatedPayload.epgSources }
                : {}),
              ...(includeWetubeSubs
                ? {
                    wetubeSubscriptions: updatedPayload.wetubeSubscriptions,
                    wetubePlaylists: updatedPayload.wetubePlaylists,
                  }
                : {}),
            };
          }
          if (s.cloudUserId && isValidUuid(targetId)) {
            syncTasks.push(syncProfileSettingsToCloud(targetId, updatedPayload).catch(() => {}));
          }
        }

        set({
          profileSettingsCache: nextCache,
          ...(activePatch ?? {}),
        });
        if (syncTasks.length > 0) {
          await Promise.all(syncTasks);
        }
        return { updatedProfiles: targets.length, copiedAddons: chosenAddons.length };
      },

      selectProfile: (activeProfileId) => {
        const s = get();
        if (activeProfileId === s.activeProfileId) {
          set({ pendingProfilePicker: false });
          return;
        }
        const prevId = s.activeProfileId;
        const outgoingSnapshot = prevId ? buildSettingsPayload(s) : null;
        const nextCache: Record<string, Partial<CloudProfileSettingsPayload>> = {
          ...s.profileSettingsCache,
          ...(prevId && outgoingSnapshot ? { [prevId]: outgoingSnapshot } : {}),
        };
        const nextYtMap: Record<string, YoutubeAccountSession | null> = {
          ...s.youtubeAccountsByProfile,
          ...(prevId ? { [prevId]: s.youtubeAccount } : {}),
        };
        const targetProfile = s.profiles.find((p) => p.id === activeProfileId);
        const cached = nextCache[activeProfileId];
        const cachedDefaults = createProfileScopedDefaults(targetProfile);
        const cachedSnap = applySettingsSnapshot(cached, s);
        const effectiveCachedAddons = resolveProfileAddonsWithDonor(
          cachedSnap.addons ?? cachedDefaults.addons,
          activeProfileId,
          s.profiles,
          nextCache,
          s.addons,
        );
        set({
          activeProfileId,
          profileSettingsCache: nextCache,
          youtubeAccountsByProfile: nextYtMap,
          youtubeAccount: nextYtMap[activeProfileId] ?? null,
          pendingProfilePicker: false,
          selectedTitle: null,
          selectedActorId: null,
          selectedActorName: null,
          librarySearchOpen: false,
          lastProfileByUserId: s.cloudUserId
            ? { ...s.lastProfileByUserId, [s.cloudUserId]: activeProfileId }
            : s.lastProfileByUserId,
          ...cachedDefaults,
          ...cachedSnap,
          ...(effectiveCachedAddons ? { addons: effectiveCachedAddons } : {}),
        });
        if (s.cloudUserId && isValidUuid(activeProfileId)) {
          void pullSingleProfileSettings(activeProfileId)
            .then((remoteSettings) => {
              if (!remoteSettings) return;
              const latest = get();
              const target = latest.profiles.find((p) => p.id === activeProfileId);
              const mergedTombs = pruneWatchTombstones({
                ...(latest.watchHistoryTombstones[activeProfileId] ?? {}),
                ...(remoteSettings.watchHistoryTombstones ?? {}),
              });
              const updatedCache = {
                ...latest.profileSettingsCache,
                [activeProfileId]: {
                  ...remoteSettings,
                  watchHistoryTombstones: mergedTombs,
                },
              };
              const remoteDefaults = createProfileScopedDefaults(target);
              const remoteSnap = applySettingsSnapshot(remoteSettings, latest);
              const effectiveRemoteAddons = resolveProfileAddonsWithDonor(
                remoteSnap.addons ?? remoteDefaults.addons,
                activeProfileId,
                latest.profiles,
                updatedCache,
              );
              set({
                profileSettingsCache: updatedCache,
                watchHistoryTombstones: {
                  ...latest.watchHistoryTombstones,
                  [activeProfileId]: mergedTombs,
                },
                ...(latest.activeProfileId === activeProfileId
                  ? {
                      ...remoteDefaults,
                      ...remoteSnap,
                      ...(effectiveRemoteAddons ? { addons: effectiveRemoteAddons } : {}),
                    }
                  : {}),
              });
            })
            .catch(() => {});
        }
      },

      unlockProfile: (profileId) =>
        set((s) => ({
          unlockedProfileIds: [...new Set([...s.unlockedProfileIds, profileId])],
        })),
      deleteProfile: (profileId) =>
        set((s) => {
          const remaining = s.profiles.filter((p) => p.id !== profileId);
          if (remaining.length === 0) return s;
          if (s.cloudUserId && isValidUuid(profileId)) {
            void deleteProfileFromCloud(profileId).catch(() => {});
          }
          return {
            profiles: remaining,
            activeProfileId:
              s.activeProfileId === profileId ? remaining[0].id : s.activeProfileId,
            deviceDefaultProfileId:
              s.deviceDefaultProfileId === profileId ? null : s.deviceDefaultProfileId,
          };
        }),
      setDeviceDefaultProfile: (profileId) =>
        set({ deviceDefaultProfileId: profileId || null }),
      reorderProfiles: (fromIndex, toIndex) => {
        const s = get();
        if (
          fromIndex === toIndex ||
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= s.profiles.length ||
          toIndex >= s.profiles.length
        ) {
          return;
        }
        const nextProfiles = [...s.profiles];
        const [moved] = nextProfiles.splice(fromIndex, 1);
        nextProfiles.splice(toIndex, 0, moved);
        set({ profiles: nextProfiles });
        triggerSettingsCloudSync(get());
      },

      setTitleOptimizer: (titleOptimizer) => {
        set({ titleOptimizer });
        triggerSettingsCloudSync(get());
      },
      setControlCenter: (controlCenter) => {
        set({ controlCenter });
        triggerSettingsCloudSync(get());
      },
      setAddons: (addons) => {
        set({ addons });
        triggerSettingsCloudSync(get());
      },
      setDebrid: (debrid) => {
        set({ debrid });
        triggerSettingsCloudSync(get());
      },
      setPlaylists: (playlists) => {
        set({ playlists });
        triggerSettingsCloudSync(get());
      },
      setByoChannels: (byoChannels) => set({ byoChannels }),
      setEpgSources: (epgSources) => {
        set({ epgSources });
        triggerSettingsCloudSync(get());
      },
      toggleFavoriteChannel: (key) => {
        const clean = key.trim().toLowerCase();
        if (!clean) return;
        set((s) => ({
          favoriteChannels: s.favoriteChannels.includes(clean)
            ? s.favoriteChannels.filter((k) => k !== clean)
            : [...s.favoriteChannels, clean],
        }));
        triggerSettingsCloudSync(get());
      },
      setFavoriteChannels: (favoriteChannels) => {
        set({ favoriteChannels });
        triggerSettingsCloudSync(get());
      },
      toggleFavoriteLiveGroup: (group) => {
        const clean = group.trim();
        if (!clean) return;
        set((s) => ({
          favoriteLiveGroups: s.favoriteLiveGroups.includes(clean)
            ? s.favoriteLiveGroups.filter((g) => g !== clean)
            : [...s.favoriteLiveGroups, clean],
        }));
        triggerSettingsCloudSync(get());
      },
      setFavoriteLiveGroups: (favoriteLiveGroups) => {
        set({ favoriteLiveGroups });
        triggerSettingsCloudSync(get());
      },
      toggleHiddenLiveGroup: (group) => {
        const clean = group.trim();
        if (!clean) return;
        set((s) => ({
          hiddenLiveGroups: s.hiddenLiveGroups.includes(clean)
            ? s.hiddenLiveGroups.filter((g) => g !== clean)
            : [...s.hiddenLiveGroups, clean],
        }));
        triggerSettingsCloudSync(get());
      },
      setHiddenLiveGroups: (hiddenLiveGroups) => {
        set({ hiddenLiveGroups });
        triggerSettingsCloudSync(get());
      },
      recordRecentChannel: (key) => {
        const clean = key.trim().toLowerCase();
        if (!clean) return;
        set((s) => ({
          recentChannels: [clean, ...s.recentChannels.filter((k) => k !== clean)].slice(0, 20),
        }));
      },
      setIncludePublicLiveTv: (includePublicLiveTv) => {
        set({ includePublicLiveTv });
        triggerSettingsCloudSync(get());
      },
      togglePublicLivePreset: (presetId) => {
        set((s) => {
          const exists = s.enabledPublicLivePresets.includes(presetId);
          const next = exists
            ? s.enabledPublicLivePresets.filter((id) => id !== presetId)
            : [...s.enabledPublicLivePresets, presetId];
          return { enabledPublicLivePresets: next };
        });
        triggerSettingsCloudSync(get());
      },
      toggleWetubeSubscription: (ch) => {
        if (!ch.channelId) return;
        set((s) => {
          const exists = s.wetubeSubscriptions.some((sub) => sub.channelId === ch.channelId);
          return {
            wetubeSubscriptions: exists
              ? s.wetubeSubscriptions.filter((sub) => sub.channelId !== ch.channelId)
              : [{ ...ch, subscribedAt: new Date().toISOString() }, ...s.wetubeSubscriptions],
          };
        });
        triggerSettingsCloudSync(get());
      },
      mergeWetubeSubscriptions: (channels) => {
        if (channels.length === 0) return 0;
        const current = get().wetubeSubscriptions;
        const seen = new Set(current.map((c) => c.channelId));
        const added: WeTubeChannelRef[] = [];
        for (const ch of channels) {
          if (!ch.channelId || seen.has(ch.channelId)) continue;
          seen.add(ch.channelId);
          added.push(ch);
        }
        if (added.length > 0) {
          set({ wetubeSubscriptions: [...added, ...current].slice(0, 120) });
          triggerSettingsCloudSync(get());
        }
        return added.length;
      },
      addWetubePlaylist: (pl) => {
        if (!pl.playlistId) return;
        set((s) => ({
          wetubePlaylists: [
            pl,
            ...s.wetubePlaylists.filter((p) => p.playlistId !== pl.playlistId),
          ].slice(0, 40),
        }));
        triggerSettingsCloudSync(get());
      },
      removeWetubePlaylist: (playlistId) => {
        set((s) => ({
          wetubePlaylists: s.wetubePlaylists.filter((p) => p.playlistId !== playlistId),
        }));
        triggerSettingsCloudSync(get());
      },
      importWetubeHistory: (videos) => {
        if (videos.length === 0) return 0;
        const current = get().wetubeHistory;
        const seen = new Set(current.map((v) => v.videoId));
        const fresh = videos.filter((v) => v.videoId && !seen.has(v.videoId));
        if (fresh.length > 0) {
          set({ wetubeHistory: [...fresh, ...current].slice(0, 80) });
          triggerSettingsCloudSync(get());
        }
        return fresh.length;
      },
      setYoutubeAccount: (youtubeAccount) =>
        set((s) => ({
          youtubeAccount,
          youtubeAccountsByProfile: {
            ...s.youtubeAccountsByProfile,
            [s.activeProfileId]: youtubeAccount,
          },
        })),
      recordWetubeHistory: (video) => {
        set((s) => ({
          wetubeHistory: [
            video,
            ...s.wetubeHistory.filter((v) => v.videoId !== video.videoId),
          ].slice(0, 50),
        }));
        triggerSettingsCloudSync(get());
      },
      clearWetubeHistory: () => {
        set({ wetubeHistory: [] });
        triggerSettingsCloudSync(get());
      },
      setWetubeSponsorBlock: (wetubeSponsorBlock) => {
        set({ wetubeSponsorBlock });
        triggerSettingsCloudSync(get());
      },
      setKidsModeOverride: (kidsModeOverride) => {
        set({ kidsModeOverride });
        triggerSettingsCloudSync(get());
      },
      setWetubeKidsMode: (wetubeKidsMode) => {
        set({ wetubeKidsMode });
        triggerSettingsCloudSync(get());
      },
      setWetubeAutoplayNext: (wetubeAutoplayNext) => {
        set({ wetubeAutoplayNext });
        triggerSettingsCloudSync(get());
      },
      setWetubeCardScale: (wetubeCardScale) => {
        set({ wetubeCardScale });
        triggerSettingsCloudSync(get());
      },
      setWetubeLayout: (wetubeLayout) => {
        set({ wetubeLayout });
        triggerSettingsCloudSync(get());
      },
      setIncludeFtaFallback: (includeFtaFallback) => {
        set({ includeFtaFallback });
        triggerSettingsCloudSync(get());
      },
      setAutoProxyWebStreams: (autoProxyWebStreams) => {
        set({ autoProxyWebStreams });
        triggerSettingsCloudSync(get());
      },
      setPreferredSubtitleLang: (preferredSubtitleLang) => {
        set((s) => ({
          preferredSubtitleLang,
          subtitleStyle: { ...s.subtitleStyle, language: preferredSubtitleLang },
        }));
        triggerSettingsCloudSync(get());
      },
      setAppearance: (appearance) => {
        set({ appearance });
        triggerSettingsCloudSync(get());
      },
      setPlayback: (playback) => {
        set({ playback });
        triggerSettingsCloudSync(get());
      },
      setSubtitleStyle: (subtitleStyle) => {
        set({ subtitleStyle, preferredSubtitleLang: subtitleStyle.language });
        triggerSettingsCloudSync(get());
      },
      setCatalogPref: (key, entry) => {
        set((s) => ({
          catalogPrefs: { ...s.catalogPrefs, [key]: entry },
        }));
        triggerSettingsCloudSync(get());
      },
      setCatalogPrefs: (catalogPrefs) => {
        set({ catalogPrefs });
        triggerSettingsCloudSync(get());
      },
      addCustomCatalog: (cat) => {
        set((s) => ({
          customCatalogs: [...s.customCatalogs.filter((x) => x.id !== cat.id), cat],
        }));
        triggerSettingsCloudSync(get());
      },
      removeCustomCatalog: (id) => {
        set((s) => ({
          customCatalogs: s.customCatalogs.filter((x) => x.id !== id),
        }));
        triggerSettingsCloudSync(get());
      },
      toggleWatchlist: (item) => {
        set((s) => {
          const pid = s.activeProfileId;
          const nowIso = new Date().toISOString();
          const exists = s.watchlist.some((x) => x.id === item.id);
          const nextAddedAt = { ...(s.watchlistAddedAt[pid] ?? {}) };
          const nextTombs = { ...(s.watchlistTombstones[pid] ?? {}) };
          if (exists) {
            nextTombs[item.id] = nowIso;
          } else {
            nextAddedAt[item.id] = nowIso;
          }
          return {
            watchlist: exists ? s.watchlist.filter((x) => x.id !== item.id) : [item, ...s.watchlist],
            watchlistAddedAt: { ...s.watchlistAddedAt, [pid]: nextAddedAt },
            watchlistTombstones: { ...s.watchlistTombstones, [pid]: nextTombs },
          };
        });
        triggerSettingsCloudSync(get());
      },
      importWatchlist: (items) => {
        const existing = new Set(get().watchlist.map((x) => x.id));
        const fresh = items.filter((x) => x.id && !existing.has(x.id));
        if (fresh.length > 0) {
          const nowIso = new Date().toISOString();
          set((s) => {
            const pid = s.activeProfileId;
            const nextAddedAt = { ...(s.watchlistAddedAt[pid] ?? {}) };
            for (const item of fresh) {
              nextAddedAt[item.id] = nowIso;
            }
            return {
              watchlist: [...s.watchlist, ...fresh],
              watchlistAddedAt: { ...s.watchlistAddedAt, [pid]: nextAddedAt },
            };
          });
          triggerSettingsCloudSync(get());
        }
        return fresh.length;
      },
      toggleWatched: (id) => {
        set((s) => {
          const exists = s.watchedIds.includes(id);
          return {
            watchedIds: exists ? s.watchedIds.filter((x) => x !== id) : [id, ...s.watchedIds],
          };
        });
        triggerSettingsCloudSync(get());
      },
      markWatched: (ids) => {
        const incoming = (Array.isArray(ids) ? ids : [ids]).filter((x) => Boolean(x && x.trim()));
        if (incoming.length === 0) return;
        let changed = false;
        set((s) => {
          const fresh = incoming.filter((id) => !s.watchedIds.includes(id));
          if (fresh.length === 0) return s;
          changed = true;
          return { watchedIds: [...fresh, ...s.watchedIds].slice(0, 1500) };
        });
        if (changed) triggerSettingsCloudSync(get());
      },
      toggleWatchedKeys: (ids) => {
        const clean = ids.filter((x) => Boolean(x && x.trim()));
        if (clean.length === 0) return;
        const keySet = new Set(clean);
        set((s) => {
          const anyPresent = clean.some((k) => s.watchedIds.includes(k));
          const next = anyPresent
            ? s.watchedIds.filter((x) => !keySet.has(x))
            : [...clean.filter((k) => !s.watchedIds.includes(k)), ...s.watchedIds].slice(0, 1500);
          return { watchedIds: next };
        });
        triggerSettingsCloudSync(get());
      },
      rateTitle: (item, value) => {
        const key = normalizeTasteMediaKey(item.id);
        if (!key) return;
        set((s) => {
          const cur = s.tasteProfile ?? DEFAULT_TASTE_PROFILE;
          const prevVal = cur.ratings[key];
          const nextRatings = { ...cur.ratings };
          const effectiveValue = value === null || value === prevVal ? null : value;
          if (effectiveValue === null) {
            delete nextRatings[key];
          } else {
            nextRatings[key] = effectiveValue;
          }

          const existingLiked = cur.likedTitles ?? [];
          let nextLiked = existingLiked.filter((t) => normalizeTasteMediaKey(t.id) !== key);
          if (effectiveValue === 'like') {
            nextLiked = [
              {
                id: key,
                mediaType: item.type === 'series' ? ('series' as const) : ('movie' as const),
                title: item.name,
                poster: item.poster,
                releaseInfo: item.releaseInfo,
                genres: item.genres,
              },
              ...nextLiked,
            ].slice(0, 40);
          }

          return {
            tasteProfile: {
              ...cur,
              ratings: nextRatings,
              likedTitles: nextLiked,
            },
          };
        });
        triggerSettingsCloudSync(get());
      },
      setTasteSeeds: (seeds) => {
        const seen = new Set<string>();
        const deduped: TasteSeedTitle[] = [];
        for (const seed of seeds) {
          const key = normalizeTasteMediaKey(seed.id);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          deduped.push({ ...seed, id: key });
          if (deduped.length >= 15) break;
        }
        set((s) => ({
          tasteProfile: {
            ...(s.tasteProfile ?? DEFAULT_TASTE_PROFILE),
            seedFavorites: deduped,
          },
        }));
        triggerSettingsCloudSync(get());
      },
      toggleTasteSeed: (item) => {
        const key = normalizeTasteMediaKey(item.id);
        if (!key) return;
        set((s) => {
          const cur = s.tasteProfile ?? DEFAULT_TASTE_PROFILE;
          const exists = cur.seedFavorites.some((x) => normalizeTasteMediaKey(x.id) === key);
          const nextSeeds = exists
            ? cur.seedFavorites.filter((x) => normalizeTasteMediaKey(x.id) !== key)
            : [{ ...item, id: key }, ...cur.seedFavorites].slice(0, 15);
          return {
            tasteProfile: {
              ...cur,
              seedFavorites: nextSeeds,
            },
          };
        });
        triggerSettingsCloudSync(get());
      },
      dismissRecShelf: (shelfId) => {
        if (!shelfId) return;
        set((s) => {
          const cur = s.tasteProfile ?? DEFAULT_TASTE_PROFILE;
          const prev = cur.dismissedShelfIds ?? [];
          if (prev.includes(shelfId)) return {};
          return {
            tasteProfile: {
              ...cur,
              dismissedShelfIds: [...prev, shelfId].slice(-50),
            },
          };
        });
        triggerSettingsCloudSync(get());
      },
      restoreDismissedRecShelves: () => {
        set((s) => {
          const cur = s.tasteProfile ?? DEFAULT_TASTE_PROFILE;
          return {
            tasteProfile: {
              ...cur,
              dismissedShelfIds: [],
            },
          };
        });
        triggerSettingsCloudSync(get());
      },
      setPlayerAudio: (playerVolume, playerMuted) =>
        set({
          playerVolume: Math.max(0, Math.min(1, playerVolume)),
          playerMuted,
        }),
      setByok: (byok) => {
        set({ byok });
        const s = get();
        if (!s.cloudUserId || !isValidUuid(s.activeProfileId)) return;
        if (s.keySyncMode === 'rls') {
          triggerSettingsCloudSync(s);
        } else if (s.keySyncMode === 'vault' && sessionVaultPassphrase) {
          if (vaultSyncTimer) clearTimeout(vaultSyncTimer);
          const pass = sessionVaultPassphrase;
          vaultSyncTimer = setTimeout(() => {
            vaultSyncTimer = null;
            const latest = get();
            if (!latest.cloudUserId || latest.keySyncMode !== 'vault' || !sessionVaultPassphrase) {
              return;
            }
            void encryptKeyVault(pickSyncableByokKeys(latest.byok), pass)
              .then((envelope) => {
                set({ remoteKeyVault: envelope, vaultUnlocked: true });
                return syncProfileSettingsToCloud(latest.activeProfileId, buildSettingsPayload(get()));
              })
              .catch((err) => {
                useAppStore.setState({
                  cloudSyncError: err instanceof Error ? err.message : 'Vault sync failed',
                });
              });
          }, 500);
        }
      },
      setKeySyncMode: async (mode) => {
        if (vaultSyncTimer) {
          clearTimeout(vaultSyncTimer);
          vaultSyncTimer = null;
        }
        const s = get();
        if (mode === 'local') {
          sessionVaultPassphrase = null;
          set({ keySyncMode: 'local', remoteKeyVault: null, vaultUnlocked: false });
          if (s.cloudUserId && isValidUuid(s.activeProfileId)) {
            await syncProfileSettingsToCloud(s.activeProfileId, buildSettingsPayload(get()));
            const nextState = get();
            set({
              cloudLastSyncedAt: new Date().toISOString(),
              cloudSyncStatus: 'synced',
              cloudSyncError: null,
              profileSettingsCache: {
                ...nextState.profileSettingsCache,
                [nextState.activeProfileId]: {
                  ...(nextState.profileSettingsCache[nextState.activeProfileId] ?? {}),
                  keySyncMode: 'local',
                  encryptedKeyVault: null,
                  syncedByokKeys: null,
                },
              },
            });
          }
          return;
        }
        if (mode === 'rls') {
          sessionVaultPassphrase = null;
          set({ keySyncMode: 'rls', remoteKeyVault: null, vaultUnlocked: false });
          if (s.cloudUserId && isValidUuid(s.activeProfileId)) {
            await syncProfileSettingsToCloud(s.activeProfileId, buildSettingsPayload(get()));
            const nextState = get();
            set({
              cloudLastSyncedAt: new Date().toISOString(),
              cloudSyncStatus: 'synced',
              cloudSyncError: null,
              profileSettingsCache: {
                ...nextState.profileSettingsCache,
                [nextState.activeProfileId]: {
                  ...(nextState.profileSettingsCache[nextState.activeProfileId] ?? {}),
                  keySyncMode: 'rls',
                  encryptedKeyVault: null,
                  syncedByokKeys: pickSyncableByokKeys(nextState.byok),
                },
              },
            });
          }
          return;
        }
        set({ keySyncMode: 'vault' });
      },
      saveKeyVaultToCloud: async (passphrase) => {
        const clean = passphrase.trim();
        if (clean.length < 6) {
          throw new Error('Vault passphrase must be at least 6 characters.');
        }
        const s = get();
        if (!s.cloudUserId || !isValidUuid(s.cloudUserId)) {
          throw new Error('Sign in under Profiles → Cloud Sync before saving an encrypted vault.');
        }
        const normalized = normalizeLocalProfileUuids(s);
        if (normalized.activeProfileId !== s.activeProfileId) {
          set({
            profiles: normalized.profiles,
            activeProfileId: normalized.activeProfileId,
            unlockedProfileIds: normalized.unlockedProfileIds,
            watchHistory: normalized.watchHistory,
          });
          await syncProfilesToCloud(s.cloudUserId, normalized.profiles);
        }
        const envelope = await encryptKeyVault(pickSyncableByokKeys(get().byok), clean);
        sessionVaultPassphrase = clean;
        set({
          keySyncMode: 'vault',
          remoteKeyVault: envelope,
          vaultUnlocked: true,
        });
        await syncProfileSettingsToCloud(normalized.activeProfileId, buildSettingsPayload(get()));
        const latest = get();
        set({
          cloudLastSyncedAt: new Date().toISOString(),
          cloudSyncStatus: 'synced',
          cloudSyncError: null,
          profileSettingsCache: {
            ...latest.profileSettingsCache,
            [normalized.activeProfileId]: {
              ...(latest.profileSettingsCache[normalized.activeProfileId] ?? {}),
              keySyncMode: 'vault',
              encryptedKeyVault: envelope,
              syncedByokKeys: null,
            },
          },
        });
      },
      unlockKeyVaultFromCloud: async (passphrase) => {
        const clean = passphrase.trim();
        const vault = get().remoteKeyVault;
        if (!vault) {
          throw new Error('No encrypted key vault found on this account yet.');
        }
        const decrypted = await decryptKeyVault(vault, clean);
        sessionVaultPassphrase = clean;
        set((cur) => ({
          byok: mergeSyncedByokKeys(cur.byok, decrypted),
          keySyncMode: 'vault',
          vaultUnlocked: true,
        }));
        return decrypted;
      },
      mergeImportedAddons: (candidates) => {
        const current = get().addons;
        const existingUrls = new Set(current.map((a) => normalizeManifestUrl(a.manifestUrl).toLowerCase()));
        const toAdd: InstalledAddon[] = [];
        for (const c of candidates) {
          const norm = normalizeManifestUrl(c.manifestUrl);
          if (!norm || existingUrls.has(norm.toLowerCase())) continue;
          existingUrls.add(norm.toLowerCase());
          toAdd.push({
            id: c.id || `imp-${Date.now()}-${toAdd.length}`,
            name: c.name,
            manifestUrl: norm,
            enabled: true,
            kind: c.kind,
          });
        }
        if (toAdd.length > 0) {
          const nextAddons = [...current, ...toAdd];
          set({ addons: nextAddons });
          triggerSettingsCloudSync(get());
        }
        return toAdd.length;
      },
      updateAddonManifest: (addonId, manifest) => {
        // Local manifest cache update only — never overwrite Supabase addons_json on background refresh.
        set((s) => {
          const nextAddons = s.addons.map((a) =>
            a.id === addonId
              ? { ...a, name: manifest.name || a.name, manifest, manifestUpdatedAt: Date.now() }
              : a,
          );
          const pid = s.activeProfileId;
          return {
            addons: nextAddons,
            profileSettingsCache: pid
              ? {
                  ...s.profileSettingsCache,
                  [pid]: { ...(s.profileSettingsCache[pid] ?? {}), addons: nextAddons },
                }
              : s.profileSettingsCache,
          };
        });
      },
      importWatchHistory: (entries) => {
        if (entries.length === 0) return 0;
        const pid = get().activeProfileId;
        const existing = get().watchHistory[pid] ?? [];
        const existingKeys = new Set(
          existing.map((e) => `${e.mediaId}:${e.season ?? 0}:${e.episode ?? 0}`),
        );
        const fresh = entries.filter(
          (e) => !existingKeys.has(`${e.mediaId}:${e.season ?? 0}:${e.episode ?? 0}`),
        );
        if (fresh.length > 0) {
          set((s) => ({
            watchHistory: {
              ...s.watchHistory,
              [pid]: [...fresh, ...(s.watchHistory[pid] ?? [])].slice(0, 80),
            },
          }));
          if (get().cloudUserId && isValidUuid(pid)) {
            void syncWatchHistoryBatchToCloud(pid, fresh).catch(() => {});
          }
        }
        return fresh.length;
      },

      recordWatchProgress: (entry, opts) =>
        set((s) => {
          const pid = s.activeProfileId;
          const existing = s.watchHistory[pid] ?? [];
          const superseded = existing.filter((e) => isSameWatchShow(e, entry));
          const remaining = existing.filter((e) => !isSameWatchShow(e, entry));
          let nextWatchedIds = s.watchedIds;
          let watchedChanged = false;
          if (entry.durationSec > 60 && entry.positionSec / entry.durationSec >= 0.85) {
            const base = canonicalMediaBaseId(entry.mediaId);
            const autoKey =
              entry.season !== undefined && entry.episode !== undefined
                ? `${base}:${entry.season}:${entry.episode}`
                : base;
            if (autoKey && !s.watchedIds.includes(autoKey)) {
              nextWatchedIds = [autoKey, ...s.watchedIds].slice(0, 1500);
              watchedChanged = true;
            }
          }
          // Finished movies (and finished finales of Ended/Canceled shows) auto-remove from Continue Watching.
          // Active/returning TV shows ALWAYS remain on Continue Watching.
          const autoRemove =
            isFinishedMovieEntry(entry) ||
            shouldRemoveFinishedSeries({
              showStatus: opts?.showStatus,
              isSeriesFinale: opts?.isSeriesFinale,
              positionSec: entry.positionSec,
              durationSec: entry.durationSec,
            });
          if (autoRemove) {
            const nowIso = new Date().toISOString();
            const prevTombs = s.watchHistoryTombstones[pid] ?? {};
            const nextProfileTombs: Record<string, string> = {
              ...prevTombs,
              [watchEntryKey(entry.mediaId, entry.season, entry.episode)]: nowIso,
            };
            for (const old of superseded) {
              nextProfileTombs[watchEntryKey(old.mediaId, old.season, old.episode)] = nowIso;
            }
            const prunedTombs = pruneWatchTombstones(nextProfileTombs);
            if (s.cloudUserId && isValidUuid(pid)) {
              const delTargets = superseded.length > 0 ? superseded : [entry];
              for (const item of delTargets) {
                void deleteWatchHistoryFromCloud(pid, item.mediaId, item.season, item.episode).catch(() => {});
              }
              void deleteWatchHistoryFromCloud(pid, entry.mediaId, entry.season, entry.episode).catch(() => {});
            }
            setTimeout(() => triggerSettingsCloudSync(get()), 0);
            return {
              watchHistory: { ...s.watchHistory, [pid]: remaining },
              watchHistoryTombstones: { ...s.watchHistoryTombstones, [pid]: prunedTombs },
              ...(watchedChanged ? { watchedIds: nextWatchedIds } : {}),
            };
          }
          const nextList = [entry, ...remaining].slice(0, 40);
          if (s.cloudUserId) {
            void syncWatchHistoryToCloud(pid, entry).catch(() => {});
            if (isValidUuid(pid)) {
              for (const old of superseded) {
                if (
                  old.mediaId !== entry.mediaId ||
                  (old.season ?? undefined) !== (entry.season ?? undefined) ||
                  (old.episode ?? undefined) !== (entry.episode ?? undefined)
                ) {
                  void deleteWatchHistoryFromCloud(
                    pid,
                    old.mediaId,
                    old.season,
                    old.episode,
                  ).catch(() => {});
                }
              }
            }
          }
          if (watchedChanged) {
            setTimeout(() => triggerSettingsCloudSync(get()), 0);
          }
          return {
            watchHistory: { ...s.watchHistory, [pid]: nextList },
            ...(watchedChanged ? { watchedIds: nextWatchedIds } : {}),
          };
        }),

      removeWatchProgress: (mediaId, season, episode) => {
        set((s) => {
          const pid = s.activeProfileId;
          const existing = s.watchHistory[pid] ?? [];
          const target = existing.find(
            (e) =>
              e.mediaId === mediaId &&
              (e.season ?? undefined) === (season ?? undefined) &&
              (e.episode ?? undefined) === (episode ?? undefined),
          );
          const toRemove = existing.filter((e) =>
            target
              ? isSameWatchShow(e, target)
              : e.mediaId === mediaId &&
                (e.season ?? undefined) === (season ?? undefined) &&
                (e.episode ?? undefined) === (episode ?? undefined),
          );
          const removeKeySet = new Set(
            toRemove.map((e) => watchEntryKey(e.mediaId, e.season, e.episode)),
          );
          const nextList = existing.filter(
            (e) => !removeKeySet.has(watchEntryKey(e.mediaId, e.season, e.episode)),
          );
          const nowIso = new Date().toISOString();
          const tombUpdates: Record<string, string> = {
            [watchEntryKey(mediaId, season, episode)]: nowIso,
          };
          for (const rem of toRemove) {
            tombUpdates[watchEntryKey(rem.mediaId, rem.season, rem.episode)] = nowIso;
          }
          const nextTombs = pruneWatchTombstones({
            ...(s.watchHistoryTombstones[pid] ?? {}),
            ...tombUpdates,
          });
          if (s.cloudUserId && isValidUuid(pid)) {
            if (toRemove.length > 0) {
              for (const rem of toRemove) {
                void deleteWatchHistoryFromCloud(pid, rem.mediaId, rem.season, rem.episode).catch(
                  () => {},
                );
              }
            } else {
              void deleteWatchHistoryFromCloud(pid, mediaId, season, episode).catch(() => {});
            }
          }
          return {
            watchHistory: { ...s.watchHistory, [pid]: nextList },
            watchHistoryTombstones: { ...s.watchHistoryTombstones, [pid]: nextTombs },
          };
        });
        triggerSettingsCloudSync(get());
      },

      clearWatchHistory: () => {
        set((s) => {
          const pid = s.activeProfileId;
          const nextTombs = pruneWatchTombstones({
            ...(s.watchHistoryTombstones[pid] ?? {}),
            [WATCH_HISTORY_CLEAR_ALL_KEY]: new Date().toISOString(),
          });
          if (s.cloudUserId && isValidUuid(pid)) {
            void clearAllWatchHistoryFromCloud(pid).catch(() => {});
          }
          return {
            watchHistory: { ...s.watchHistory, [pid]: [] },
            watchHistoryTombstones: { ...s.watchHistoryTombstones, [pid]: nextTombs },
          };
        });
        triggerSettingsCloudSync(get());
      },

      toggleFollowTeam: (teamId) => {
        set((s) => ({
          followedTeams: s.followedTeams.includes(teamId)
            ? s.followedTeams.filter((id) => id !== teamId)
            : [...s.followedTeams, teamId],
        }));
        triggerSettingsCloudSync(get());
      },

      toggleFavoriteSport: (sport) => {
        set((s) => ({
          favoriteSports: s.favoriteSports.includes(sport)
            ? s.favoriteSports.filter((x) => x !== sport)
            : [...s.favoriteSports, sport],
        }));
        triggerSettingsCloudSync(get());
      },

      toggleFavoriteLeague: (leagueKey) => {
        set((s) => ({
          favoriteLeagues: s.favoriteLeagues.includes(leagueKey)
            ? s.favoriteLeagues.filter((x) => x !== leagueKey)
            : [...s.favoriteLeagues, leagueKey],
        }));
        triggerSettingsCloudSync(get());
      },

      setPinnedMatch: (pinnedMatch) => set({ pinnedMatch }),

      toggleFavoriteReplaySport: (sportKey) => {
        set((s) => ({
          favoriteReplaySports: s.favoriteReplaySports.includes(sportKey)
            ? s.favoriteReplaySports.filter((key) => key !== sportKey)
            : [...s.favoriteReplaySports, sportKey],
        }));
        triggerSettingsCloudSync(get());
      },

      setReplaySportSort: (replaySportSort) => {
        set({ replaySportSort });
        triggerSettingsCloudSync(get());
      },
    }),
    {
      name: 'normandy-tv-storage-v1',
      partialize: (s) => ({
        profiles: s.profiles,
        activeProfileId: s.activeProfileId,
        lastAccountEmail: s.lastAccountEmail,
        lastProfileByUserId: s.lastProfileByUserId,
        deviceDefaultProfileId: s.deviceDefaultProfileId,
        profileSettingsCache: s.profileSettingsCache,
        localSettingsUpdatedAt: s.localSettingsUpdatedAt,
        youtubeAccountsByProfile: s.youtubeAccountsByProfile,
        titleOptimizer: s.titleOptimizer,
        controlCenter: s.controlCenter,
        addons: s.addons,
        debrid: s.debrid,
        playlists: s.playlists,
        byoChannels: s.byoChannels,
        epgSources: s.epgSources,
        favoriteChannels: s.favoriteChannels,
        favoriteLiveGroups: s.favoriteLiveGroups,
        hiddenLiveGroups: s.hiddenLiveGroups,
        recentChannels: s.recentChannels,
        includePublicLiveTv: s.includePublicLiveTv,
        enabledPublicLivePresets: s.enabledPublicLivePresets,
        wetubeSubscriptions: s.wetubeSubscriptions,
        wetubePlaylists: s.wetubePlaylists,
        wetubeHistory: s.wetubeHistory,
        wetubeSponsorBlock: s.wetubeSponsorBlock,
        kidsModeOverride: s.kidsModeOverride,
        wetubeKidsMode: s.wetubeKidsMode,
        wetubeAutoplayNext: s.wetubeAutoplayNext,
        wetubeCardScale: s.wetubeCardScale,
        wetubeLayout: s.wetubeLayout,
        includeFtaFallback: s.includeFtaFallback,
        autoProxyWebStreams: s.autoProxyWebStreams,
        preferredSubtitleLang: s.preferredSubtitleLang,
        appearance: s.appearance,
        playback: s.playback,
        subtitleStyle: s.subtitleStyle,
        catalogPrefs: s.catalogPrefs,
        customCatalogs: s.customCatalogs,
        watchlist: s.watchlist,
        watchedIds: s.watchedIds,
        tasteProfile: s.tasteProfile,
        playerVolume: s.playerVolume,
        playerMuted: s.playerMuted,
        byok: s.byok,
        keySyncMode: s.keySyncMode,
        remoteKeyVault: s.remoteKeyVault,
        watchHistory: s.watchHistory,
        watchHistoryTombstones: s.watchHistoryTombstones,
        watchlistAddedAt: s.watchlistAddedAt,
        watchlistTombstones: s.watchlistTombstones,
        followedTeams: s.followedTeams,
        favoriteSports: s.favoriteSports,
        favoriteLeagues: s.favoriteLeagues,
        pinnedMatch: s.pinnedMatch,
        favoriteReplaySports: s.favoriteReplaySports,
        replaySportSort: s.replaySportSort,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        try {
          if (typeof window === 'undefined' || !window.localStorage) return;
          const patch: Partial<typeof state> = {};
          let changed = false;

          // Deduplicate any stale Continue Watching entries already in localStorage
          const rawHistory = state.watchHistory ?? {};
          const nextHistory: Record<string, WatchHistoryEntry[]> = {};
          let historyDeduped = false;
          for (const [pid, entries] of Object.entries(rawHistory)) {
            const { kept, superseded } = dedupeWatchHistory(entries ?? []);
            nextHistory[pid] = kept;
            if (superseded.length > 0) historyDeduped = true;
          }
          if (historyDeduped) {
            patch.watchHistory = nextHistory;
            changed = true;
          }

          const flag = 'citadel_audio_boost_v10_migrated';
          if (window.localStorage.getItem(flag) !== '1') {
            if (state.playback.audioBoostDb === undefined || state.playback.audioBoostDb === 6) {
              patch.playback = { ...state.playback, audioBoostDb: 10 };
              changed = true;
            }
            const cache = state.profileSettingsCache ?? {};
            let cacheChanged = false;
            const nextCache = { ...cache };
            for (const [k, snap] of Object.entries(cache)) {
              if (snap?.playback && (snap.playback.audioBoostDb === undefined || snap.playback.audioBoostDb === 6)) {
                nextCache[k] = {
                  ...snap,
                  playback: { ...snap.playback, audioBoostDb: 10 },
                };
                cacheChanged = true;
              }
            }
            if (cacheChanged) {
              patch.profileSettingsCache = nextCache;
              changed = true;
            }
            window.localStorage.setItem(flag, '1');
          }

          if (changed) {
            useAppStore.setState(patch);
          }
          setRuntimeByokConfig(state.byok);
          if (
            state.deviceDefaultProfileId &&
            state.deviceDefaultProfileId !== state.activeProfileId &&
            state.profiles.some((p) => p.id === state.deviceDefaultProfileId)
          ) {
            const targetId = state.deviceDefaultProfileId;
            queueMicrotask(() => {
              useAppStore.getState().selectProfile(targetId);
            });
          }
        } catch {
          // ignore storage errors in restricted contexts/tests
        }
      },
    },
  ),
);

setRuntimeByokConfig(useAppStore.getState().byok);
useAppStore.subscribe((state, prev) => {
  if (state.byok !== prev.byok) {
    setRuntimeByokConfig(state.byok);
  }
});
