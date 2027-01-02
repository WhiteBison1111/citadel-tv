import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Film,
  Info,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
  Trash2,
  X,
} from 'lucide-react';
import {
  CONTENT_GENRE_CATEGORIES,
  DEFAULT_ENABLED_GENRES,
  DEFAULT_ENABLED_STREAMING_SERVICE_IDS,
  DEFAULT_ENABLED_STUDIO_IDS,
  KIDS_SAFE_GENRE_IDS,
  STREAMING_SERVICE_CATALOGS,
  STUDIO_CATALOGS,
  dedupeWatchHistory,
  formatMediaTypeLabel,
  getGenreCategoryById,
  isAnimeContent,
  isKidsSafeTitle,
  matchGenreCategories,
  optimizeTitle,
  scoreStreamForPlayback,
  type CardScale,
  type HeroSourceMode,
  type KidsCatalogShelf,
  type PersonalizedShelf,
  type RecommendationSeedInput,
  type ResolvedStream,
  type StreamingServiceShelf,
  type StudioCatalogShelf,
  type StremioMeta,
  type StremioMetaPreview,
  type StremioVideoEpisode,
  type WatchHistoryEntry,
} from '@normandy/shared';
import { useAppStore } from '../store/useAppStore';
import {
  detectBrowserAudioCapabilities,
  getDeviceLocale,
  isIosDevice,
  isNativeAndroidTv,
} from '../lib/playerBridge';
import { isTvPlatform } from '../lib/platform';
import { readHomeCache, trimShelfItems, writeHomeCache } from '../lib/homeCache';
import { HeroBanner } from '../components/HeroBanner';
import {
  DEMO_CATALOG,
  DEMO_CAST_BY_TITLE,
  DEMO_SAMPLE_STREAMS,
} from '../lib/mockData';
import {
  fetchAddonCatalog,
  fetchAddonManifest,
  fetchAddonMeta,
  fetchDiscoverCategory,
  fetchKidsCatalogs,
  fetchPersonalizedRecommendations,
  fetchPopularCatalog,
  fetchSeasonDetails,
  fetchStreamingServiceShelves,
  fetchStreamsForTitle,
  fetchStudioShelves,
  fetchTitleDetails,
  searchTasteSeeds,
} from '../lib/api';
import { TitleDetailView } from '../components/TitleDetailView';
import { TasteTunerModal } from '../components/TasteTunerModal';

interface LiveCatalogShelf {
  key: string;
  title: string;
  addonName: string;
  type: string;
  items: StremioMeta[];
  manifestUrl?: string;
  catalogId?: string;
  hasMore?: boolean;
  isKidsShelf?: boolean;
}

const KIDS_ALLOWED_RATINGS = new Set(['G', 'PG', 'TV-Y', 'TV-Y7', 'TV-G', 'TV-PG']);

const MAX_CATALOG_PAGES = 20;
const AUTO_PREFETCH_PAGE_LIMIT = 3;

function mergeUniqueCatalogItems<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const seen = new Set(existing.map((item) => item.id));
  return [...existing, ...incoming.filter((item) => !seen.has(item.id))];
}

function normalizeTasteKey(rawId: string): string {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('tmdb:')) {
    const core = trimmed.slice(5).split(':')[0]?.trim() || '';
    return core ? `tmdb:${core}` : '';
  }
  return trimmed.split(':')[0]?.trim() || trimmed;
}

const FOR_YOU_CACHE_TTL_MS = 6 * 3600_000;

interface ForYouClientCacheEntry {
  fingerprint: string;
  shelves: PersonalizedShelf[];
  usedAi: boolean;
  aiProvider?: string;
  aiModel?: string;
  tasteSummary?: string;
  configured: boolean;
  savedAt: number;
}

function catalogInitials(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9+ ]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function addonHasResource(
  addon: { manifest?: { resources?: Array<string | { name: string }> } },
  resource: string,
): boolean {
  const res = addon.manifest?.resources;
  if (!res) return false;
  return res.some((r) => (typeof r === 'string' ? r === resource : r.name === resource));
}

export const HomePage: React.FC = () => {
  const {
    profiles,
    activeProfileId,
    selectedTitle,
    openTitleDetail,
    openActorProfile,
    startPlayback,
    addons,
    updateAddonManifest,
    titleOptimizer,
    controlCenter,
    watchHistory,
    removeWatchProgress,
    clearWatchHistory,
    catalogPrefs,
    customCatalogs,
    watchlist,
    watchedIds,
    tasteProfile,
    toggleWatchlist,
    toggleWatched,
    toggleWatchedKeys,
    rateTitle,
    toggleTasteSeed,
    dismissRecShelf,
    restoreDismissedRecShelves,
    appearance,
    setAppearance,
    playback,
    setActiveTab,
    librarySection: libraryTab,
    setLibrarySection: setLibraryTab,
    librarySearchOpen,
    setLibrarySearchOpen,
    kidsModeOverride,
    setKidsModeOverride,
    byok,
  } = useAppStore();

  const byokWorkerBase = byok.customWorkerUrl?.trim() ?? '';
  const byokTmdbKey = byok.tmdbApiKey?.trim() ?? '';
  const hasTmdbKeyFlag = byokTmdbKey ? '1' : '0';
  const byokAiSig = `${byok.visionProvider ?? 'auto'}|${byok.geminiApiKey?.trim() ? '1' : '0'}|${byok.groqApiKey?.trim() ? '1' : '0'}|${byok.customAiBaseUrl?.trim() ?? ''}|${byok.customAiApiKey?.trim() ? '1' : '0'}|${byok.customAiModel?.trim() ?? ''}`;

  const [kidsShelves, setKidsShelves] = useState<KidsCatalogShelf[]>([]);
  const [kidsShelfPages, setKidsShelfPages] = useState<Record<string, number>>({});
  const [kidsShelfHasMore, setKidsShelfHasMore] = useState<Record<string, boolean>>({});
  const [popularMovies, setPopularMovies] = useState<StremioMetaPreview[]>([]);
  const [popularSeries, setPopularSeries] = useState<StremioMetaPreview[]>([]);
  const [popularMoviesPage, setPopularMoviesPage] = useState(1);
  const [popularSeriesPage, setPopularSeriesPage] = useState(1);
  const [popularMoviesHasMore, setPopularMoviesHasMore] = useState(false);
  const [popularSeriesHasMore, setPopularSeriesHasMore] = useState(false);
  const [loadingPopular, setLoadingPopular] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [isSearchingCatalogs, setIsSearchingCatalogs] = useState(false);
  const [tmdbSearchResults, setTmdbSearchResults] = useState<StremioMetaPreview[]>([]);
  const [searchMediaFilter, setSearchMediaFilter] = useState<'all' | 'movie' | 'series'>('all');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [liveShelves, setLiveShelves] = useState<LiveCatalogShelf[]>([]);
  const [loadingLiveShelves, setLoadingLiveShelves] = useState(false);
  const [fallbackLiveShelves, setFallbackLiveShelves] = useState<LiveCatalogShelf[]>([]);
  const [fallbackLiveAttempted, setFallbackLiveAttempted] = useState(false);
  const [showQuickCustomize, setShowQuickCustomize] = useState(false);
  const [showTasteModal, setShowTasteModal] = useState(false);
  const [forYouShelves, setForYouShelves] = useState<PersonalizedShelf[]>([]);
  const [forYouLoading, setForYouLoading] = useState(false);
  const [forYouConfigured, setForYouConfigured] = useState(true);
  const [forYouUsedAi, setForYouUsedAi] = useState(false);
  const [forYouTasteSummary, setForYouTasteSummary] = useState<string | undefined>(undefined);
  const [forYouRefreshNonce, setForYouRefreshNonce] = useState(0);
  const forYouForceNextRef = useRef(false);
  const lastHomeScrollYRef = useRef<number>(0);
  const prevSelectedTitleRef = useRef<StremioMeta | null>(null);

  // Remember Home scroll position while browsing so returning from a title detail page lands right back where you were.
  useEffect(() => {
    if (selectedTitle) return;
    const onScroll = () => {
      lastHomeScrollYRef.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [selectedTitle]);

  useEffect(() => {
    const prev = prevSelectedTitleRef.current;
    prevSelectedTitleRef.current = selectedTitle;
    if (!prev && selectedTitle) {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    } else if (prev && !selectedTitle) {
      const savedY = lastHomeScrollYRef.current;
      if (savedY > 0) {
        const raf1 = window.requestAnimationFrame(() => {
          const raf2 = window.requestAnimationFrame(() => {
            window.scrollTo({ top: savedY, behavior: 'instant' as ScrollBehavior });
          });
          return () => window.cancelAnimationFrame(raf2);
        });
        return () => window.cancelAnimationFrame(raf1);
      }
    }
  }, [selectedTitle]);

  // Continue Watching hold/action menu & bulk clear state
  const [cwMenuItem, setCwMenuItem] = useState<WatchHistoryEntry | null>(null);
  const [confirmClearAllCw, setConfirmClearAllCw] = useState(false);
  const cwHoldTimerRef = useRef<number | null>(null);
  const cwHoldTriggeredRef = useRef(false);
  const cwTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const cwMenuPrimaryRef = useRef<HTMLButtonElement | null>(null);

  const clearCwHoldTimer = () => {
    if (cwHoldTimerRef.current !== null) {
      window.clearTimeout(cwHoldTimerRef.current);
      cwHoldTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearCwHoldTimer();
    };
  }, []);

  useEffect(() => {
    if (!cwMenuItem) return;
    const focusTimer = window.setTimeout(() => {
      cwMenuPrimaryRef.current?.focus();
    }, 30);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        setCwMenuItem(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [cwMenuItem]);

  useEffect(() => {
    if (librarySearchOpen) {
      const id = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(id);
    }
  }, [librarySearchOpen]);

  // Genre & Content Category Filter State
  const [activeGenreId, setActiveGenreId] = useState<string>('all');
  const [genreMediaFilter, setGenreMediaFilter] = useState<'all' | 'movie' | 'series'>('all');
  const [discoverItems, setDiscoverItems] = useState<StremioMetaPreview[]>([]);
  const [discoverPage, setDiscoverPage] = useState(1);
  const [discoverHasMore, setDiscoverHasMore] = useState(false);
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [loadingMoreDiscover, setLoadingMoreDiscover] = useState(false);
  const [discoverConfigured, setDiscoverConfigured] = useState(true);
  const [streamingShelves, setStreamingShelves] = useState<StreamingServiceShelf[]>([]);
  const [loadingStreaming, setLoadingStreaming] = useState(false);
  const [studioShelves, setStudioShelves] = useState<StudioCatalogShelf[]>([]);
  const [loadingStudios, setLoadingStudios] = useState(false);
  const [openStreamingCatalogIds, setOpenStreamingCatalogIds] = useState<Set<string>>(
    new Set(),
  );
  const [openStudioCatalogIds, setOpenStudioCatalogIds] = useState<Set<string>>(new Set());
  const [streamingMorePages, setStreamingMorePages] = useState<Record<string, number>>({});
  const [studioMorePages, setStudioMorePages] = useState<Record<string, number>>({});
  const [loadingMoreCatalogId, setLoadingMoreCatalogId] = useState<string | null>(null);
  const loadingCatalogPagesRef = useRef<Set<string>>(new Set());

  // Watchlist Filters
  const [wlTypeFilter, setWlTypeFilter] = useState<'all' | 'movie' | 'series' | 'unwatched' | 'watched'>('all');
  const [wlSort, setWlSort] = useState<'recent' | 'alpha' | 'rating' | 'newest'>('recent');

  // Autoplay resolving status toast
  const [resolvingPlaybackMsg, setResolvingPlaybackMsg] = useState<string | null>(null);

  const isTv = isTvPlatform();
  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const isActualKidsProfile = activeProfile?.type === 'kids';
  const isKidsProfile = isActualKidsProfile || kidsModeOverride;
  const profileHistory = useMemo(
    () => dedupeWatchHistory(watchHistory[activeProfileId] ?? []).kept,
    [watchHistory, activeProfileId],
  );
  const showForYouShelves = appearance.showForYouShelves !== false;
  const enableAiForYouRows = appearance.enableAiForYouRows !== false;

  const dislikedKeySet = useMemo(() => {
    const out = new Set<string>();
    for (const [k, v] of Object.entries(tasteProfile?.ratings ?? {})) {
      if (v === 'dislike') out.add(normalizeTasteKey(k));
    }
    return out;
  }, [tasteProfile?.ratings]);

  const forYouInput = useMemo(() => {
    const seedMap = new Map<string, RecommendationSeedInput>();
    const addSeed = (seed: RecommendationSeedInput) => {
      const key = normalizeTasteKey(seed.id);
      if (!key || dislikedKeySet.has(key)) return;
      const existing = seedMap.get(key);
      if (!existing || (seed.weight ?? 1) > (existing.weight ?? 1)) {
        seedMap.set(key, { ...seed, id: key });
      }
    };

    for (const fav of tasteProfile?.seedFavorites ?? []) {
      addSeed({ id: fav.id, mediaType: fav.mediaType, title: fav.title, weight: 3, origin: 'favorite' });
    }
    for (const liked of tasteProfile?.likedTitles ?? []) {
      addSeed({ id: liked.id, mediaType: liked.mediaType, title: liked.title, weight: 3, origin: 'liked' });
    }
    for (const h of profileHistory) {
      if (h.mediaType !== 'movie' && h.mediaType !== 'series') continue;
      const pct = h.durationSec > 0 ? h.positionSec / h.durationSec : 0;
      addSeed({
        id: h.mediaId,
        mediaType: h.mediaType,
        title: h.title,
        weight: pct >= 0.5 ? 2.5 : 1.5,
        origin: 'watched',
      });
    }
    for (const w of watchlist) {
      if (w.type !== 'movie' && w.type !== 'series') continue;
      addSeed({ id: w.id, mediaType: w.type, title: w.name, weight: 1, origin: 'watchlist' });
    }

    const seeds = [...seedMap.values()]
      .sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1))
      .slice(0, 20);

    const excludeSet = new Set<string>();
    for (const wid of watchedIds) excludeSet.add(normalizeTasteKey(wid));
    for (const h of profileHistory) {
      if (h.mediaType === 'movie' || h.mediaType === 'series') {
        excludeSet.add(normalizeTasteKey(h.mediaId));
      }
    }
    for (const dk of dislikedKeySet) excludeSet.add(dk);
    const excludeIds = [...excludeSet].filter(Boolean).slice(0, 250);

    const titleLookup = new Map<string, string>();
    for (const h of profileHistory) titleLookup.set(normalizeTasteKey(h.mediaId), h.title);
    for (const w of watchlist) titleLookup.set(normalizeTasteKey(w.id), w.name);
    for (const p of popularMovies) titleLookup.set(normalizeTasteKey(p.id), p.name);
    for (const p of popularSeries) titleLookup.set(normalizeTasteKey(p.id), p.name);
    const dislikedTitles = [...dislikedKeySet]
      .map((k) => titleLookup.get(k))
      .filter((t): t is string => Boolean(t))
      .slice(0, 20);

    const fingerprint = JSON.stringify({
      k: isKidsProfile ? 1 : 0,
      ai: enableAiForYouRows ? 1 : 0,
      s: seeds.slice(0, 10).map((s) => `${s.id}:${s.weight ?? 1}`),
      d: [...dislikedKeySet].sort().slice(0, 20),
    });

    return { seeds, excludeIds, dislikedTitles, fingerprint };
  }, [
    tasteProfile?.seedFavorites,
    tasteProfile?.likedTitles,
    profileHistory,
    watchlist,
    watchedIds,
    dislikedKeySet,
    popularMovies,
    popularSeries,
    isKidsProfile,
    enableAiForYouRows,
  ]);

  useEffect(() => {
    if (!showForYouShelves || forYouInput.seeds.length === 0) {
      setForYouShelves([]);
      setForYouLoading(false);
      setForYouUsedAi(false);
      setForYouTasteSummary(undefined);
      return;
    }

    const storageKey = `citadel:for-you-cache:v1:${activeProfileId}:${isKidsProfile ? 'kids' : 'std'}`;
    const forceRefresh = forYouForceNextRef.current;
    forYouForceNextRef.current = false;

    if (!forceRefresh) {
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (raw) {
          const cached = JSON.parse(raw) as ForYouClientCacheEntry;
          if (
            cached.fingerprint === forYouInput.fingerprint &&
            Date.now() - cached.savedAt < FOR_YOU_CACHE_TTL_MS &&
            Array.isArray(cached.shelves) &&
            cached.shelves.length > 0
          ) {
            setForYouShelves(cached.shelves);
            setForYouUsedAi(Boolean(cached.usedAi));
            setForYouTasteSummary(cached.tasteSummary);
            setForYouConfigured(cached.configured !== false);
            setForYouLoading(false);
            return;
          }
        }
      } catch {
        // Ignore stale or malformed cache
      }
    }

    const controller = new AbortController();
    setForYouLoading(true);
    void fetchPersonalizedRecommendations(
      {
        profileId: activeProfileId,
        profileName: activeProfile?.name,
        kids: isKidsProfile,
        seeds: forYouInput.seeds,
        excludeIds: forYouInput.excludeIds,
        dislikedTitles: forYouInput.dislikedTitles,
        includeAi: enableAiForYouRows,
        forceRefresh,
      },
      { signal: controller.signal },
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setForYouConfigured(res.configured !== false);
        setForYouShelves(res.shelves ?? []);
        setForYouUsedAi(Boolean(res.usedAi));
        setForYouTasteSummary(res.tasteSummary);
        if ((res.shelves?.length ?? 0) > 0) {
          try {
            const entry: ForYouClientCacheEntry = {
              fingerprint: forYouInput.fingerprint,
              shelves: res.shelves,
              usedAi: Boolean(res.usedAi),
              aiProvider: res.aiProvider,
              aiModel: res.aiModel,
              tasteSummary: res.tasteSummary,
              configured: res.configured !== false,
              savedAt: Date.now(),
            };
            window.localStorage.setItem(storageKey, JSON.stringify(entry));
          } catch {
            // Non-fatal quota error
          }
        }
      })
      .catch(() => {
        // Leave previous shelves intact on transient error
      })
      .finally(() => {
        if (!controller.signal.aborted) setForYouLoading(false);
      });

    return () => controller.abort();
  }, [
    showForYouShelves,
    activeProfileId,
    activeProfile?.name,
    isKidsProfile,
    enableAiForYouRows,
    forYouInput.fingerprint,
    forYouRefreshNonce,
    byokWorkerBase,
    byokTmdbKey,
    byokAiSig,
  ]);

  const enabledStreamingServiceIds = useMemo(() => {
    const all = STREAMING_SERVICE_CATALOGS.map((s) => s.id);
    const savedOrder = appearance.streamingServiceOrder ?? all;
    const order = [
      ...savedOrder.filter((id) => all.includes(id)),
      ...all.filter((id) => !savedOrder.includes(id)),
    ];
    const enabled = new Set(
      appearance.enabledStreamingServices ?? DEFAULT_ENABLED_STREAMING_SERVICE_IDS,
    );
    return order.filter((id) => enabled.has(id));
  }, [appearance.enabledStreamingServices, appearance.streamingServiceOrder]);
  const streamingServiceIdsKey = enabledStreamingServiceIds.join(',');
  const streamingServiceRegion = appearance.streamingServiceRegion || 'US';
  const enabledStudioIds = useMemo(() => {
    const all = STUDIO_CATALOGS.map((s) => s.id);
    const savedOrder = appearance.studioOrder ?? all;
    const order = [
      ...savedOrder.filter((id) => all.includes(id)),
      ...all.filter((id) => !savedOrder.includes(id)),
    ];
    const enabled = new Set(appearance.enabledStudios ?? DEFAULT_ENABLED_STUDIO_IDS);
    return order.filter((id) => enabled.has(id));
  }, [appearance.enabledStudios, appearance.studioOrder]);
  const studioIdsKey = enabledStudioIds.join(',');
  const alwaysOpenStreamingIds = new Set(appearance.alwaysOpenStreamingServices ?? []);
  const alwaysOpenStudioIds = new Set(appearance.alwaysOpenStudios ?? []);
  const alwaysOpenStreamingKey = [...alwaysOpenStreamingIds].sort().join(',');
  const alwaysOpenStudioKey = [...alwaysOpenStudioIds].sort().join(',');
  const isStreamingCatalogOpen = (id: string) =>
    alwaysOpenStreamingIds.has(id) || openStreamingCatalogIds.has(id);
  const isStudioCatalogOpen = (id: string) =>
    alwaysOpenStudioIds.has(id) || openStudioCatalogIds.has(id);
  const toggleStreamingCatalogOpen = (id: string) => {
    const wasOpen = isStreamingCatalogOpen(id);
    setOpenStreamingCatalogIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (!wasOpen) {
      const shelf = streamingShelves.find((s) => s.serviceId === id);
      if (shelf?.hasMore !== false) {
        void loadStreamingCatalogPages(id, AUTO_PREFETCH_PAGE_LIMIT);
      }
    }
  };
  const toggleStudioCatalogOpen = (id: string) => {
    const wasOpen = isStudioCatalogOpen(id);
    setOpenStudioCatalogIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (!wasOpen) {
      const shelf = studioShelves.find((s) => s.studioId === id);
      if (shelf?.hasMore !== false) {
        void loadStudioCatalogPages(id, AUTO_PREFETCH_PAGE_LIMIT);
      }
    }
  };

  const loadStreamingCatalogPages = async (serviceId: string, untilPage: number) => {
    const guardKey = `stream-${serviceId}`;
    if (loadingCatalogPagesRef.current.has(guardKey)) return;
    loadingCatalogPagesRef.current.add(guardKey);
    setLoadingMoreCatalogId(guardKey);
    let lastPage = streamingMorePages[serviceId] ?? 1;
    try {
      while (lastPage < Math.min(untilPage, MAX_CATALOG_PAGES)) {
        const nextPage = lastPage + 1;
        // Fetch every enabled service together: exclusives are decided across the whole set.
        const res = await fetchStreamingServiceShelves({
          serviceIds: streamingServiceIdsKey ? streamingServiceIdsKey.split(',') : [serviceId],
          region: streamingServiceRegion,
          page: nextPage,
          exclusive: appearance.streamingExclusivesOnly !== false,
        });
        const byService = new Map(res.shelves.map((s) => [s.serviceId, s]));
        setStreamingShelves((prev) =>
          prev.map((s) => {
            const incoming = byService.get(s.serviceId);
            if (!incoming) return { ...s, hasMore: false };
            return {
              ...s,
              hasMore: incoming.hasMore,
              items: mergeUniqueCatalogItems(s.items, incoming.items),
            };
          }),
        );
        setStreamingMorePages((prev) => {
          const next = { ...prev };
          for (const id of streamingServiceIdsKey ? streamingServiceIdsKey.split(',') : [serviceId]) {
            next[id] = nextPage;
          }
          return next;
        });
        lastPage = nextPage;
        if (!res.shelves.some((s) => s.hasMore)) break;
      }
    } catch {
      // Keep the existing shelf; the user can retry.
    } finally {
      loadingCatalogPagesRef.current.delete(guardKey);
      setLoadingMoreCatalogId(null);
    }
  };

  const loadStudioCatalogPages = async (studioId: string, untilPage: number) => {
    const guardKey = `studio-${studioId}`;
    if (loadingCatalogPagesRef.current.has(guardKey)) return;
    loadingCatalogPagesRef.current.add(guardKey);
    setLoadingMoreCatalogId(guardKey);
    let lastPage = studioMorePages[studioId] ?? 1;
    try {
      while (lastPage < Math.min(untilPage, MAX_CATALOG_PAGES)) {
        const nextPage = lastPage + 1;
        const res = await fetchStudioShelves({
          studioIds: [studioId],
          kids: isKidsProfile,
          page: nextPage,
        });
        const shelf = res.shelves[0];
        if (!shelf) break;
        setStudioShelves((prev) =>
          prev.map((s) =>
            s.studioId === studioId
              ? {
                  ...s,
                  hasMore: shelf.hasMore,
                  items: mergeUniqueCatalogItems(s.items, shelf.items),
                }
              : s,
          ),
        );
        setStudioMorePages((prev) => ({ ...prev, [studioId]: nextPage }));
        lastPage = nextPage;
        if (!shelf.hasMore) break;
      }
    } catch {
      // Keep the existing shelf; the user can retry.
    } finally {
      loadingCatalogPagesRef.current.delete(guardKey);
      setLoadingMoreCatalogId(null);
    }
  };

  // Load TMDB watch-provider shelves for enabled streaming services (SWR cached)
  useEffect(() => {
    if (isKidsProfile || !streamingServiceIdsKey) {
      setStreamingShelves([]);
      setLoadingStreaming(false);
      return;
    }
    const cacheKey = `streaming:${hasTmdbKeyFlag}:${streamingServiceRegion}:${appearance.streamingExclusivesOnly !== false}:${streamingServiceIdsKey}`;
    const cached = readHomeCache<StreamingServiceShelf[]>(cacheKey);
    if (cached && cached.data.length > 0) {
      setStreamingShelves(cached.data);
      setLoadingStreaming(false);
      if (cached.fresh) return;
    } else {
      setLoadingStreaming(true);
    }
    let cancelled = false;
    void fetchStreamingServiceShelves({
      serviceIds: streamingServiceIdsKey.split(','),
      region: streamingServiceRegion,
      exclusive: appearance.streamingExclusivesOnly !== false,
    })
      .then((res) => {
        if (cancelled) return;
        const shelves = res.shelves ?? [];
        setStreamingShelves(shelves);
        if (shelves.length > 0) {
          writeHomeCache(
            cacheKey,
            shelves.map((s) => ({ ...s, items: trimShelfItems(s.items, 20) })),
          );
        }
      })
      .catch(() => {
        if (!cancelled && !cached) setStreamingShelves([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingStreaming(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    streamingServiceIdsKey,
    streamingServiceRegion,
    isKidsProfile,
    appearance.streamingExclusivesOnly,
    byokWorkerBase,
    byokTmdbKey,
    hasTmdbKeyFlag,
  ]);

  // Load TMDB studio/company shelves for enabled studios (SWR cached)
  useEffect(() => {
    if (!studioIdsKey) {
      setStudioShelves([]);
      setLoadingStudios(false);
      return;
    }
    const cacheKey = `studios:${hasTmdbKeyFlag}:${isKidsProfile ? 'kids' : 'std'}:${studioIdsKey}`;
    const cached = readHomeCache<StudioCatalogShelf[]>(cacheKey);
    if (cached && cached.data.length > 0) {
      setStudioShelves(cached.data);
      setLoadingStudios(false);
      if (cached.fresh) return;
    } else {
      setLoadingStudios(true);
    }
    let cancelled = false;
    void fetchStudioShelves({
      studioIds: studioIdsKey.split(','),
      kids: isKidsProfile,
    })
      .then((res) => {
        if (cancelled) return;
        const shelves = res.shelves ?? [];
        setStudioShelves(shelves);
        if (shelves.length > 0) {
          writeHomeCache(
            cacheKey,
            shelves.map((s) => ({ ...s, items: trimShelfItems(s.items, 20) })),
          );
        }
      })
      .catch(() => {
        if (!cancelled && !cached) setStudioShelves([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingStudios(false);
      });
    return () => {
      cancelled = true;
    };
  }, [studioIdsKey, isKidsProfile, byokWorkerBase, byokTmdbKey, hasTmdbKeyFlag]);

  // Pinned catalogs auto-prefetch the first few pages once their shelf exists.
  useEffect(() => {
    if (loadingStreaming || loadingStudios) return;
    for (const id of alwaysOpenStreamingIds) {
      const shelf = streamingShelves.find((s) => s.serviceId === id);
      if (shelf?.hasMore !== false) {
        void loadStreamingCatalogPages(id, AUTO_PREFETCH_PAGE_LIMIT);
      }
    }
    for (const id of alwaysOpenStudioIds) {
      const shelf = studioShelves.find((s) => s.studioId === id);
      if (shelf?.hasMore !== false) {
        void loadStudioCatalogPages(id, AUTO_PREFETCH_PAGE_LIMIT);
      }
    }
  }, [
    alwaysOpenStreamingKey,
    alwaysOpenStudioKey,
    streamingShelves.length,
    studioShelves.length,
    loadingStreaming,
    loadingStudios,
    streamingServiceRegion,
    isKidsProfile,
  ]);

  // Load curated Simple Kids Profile TMDB shelves whenever Kids Mode is active (SWR cached)
  useEffect(() => {
    if (!isKidsProfile) {
      setKidsShelves([]);
      setKidsShelfPages({});
      setKidsShelfHasMore({});
      return;
    }
    const cacheKey = `kids:${hasTmdbKeyFlag}:default`;
    const cached = readHomeCache<KidsCatalogShelf[]>(cacheKey);
    if (cached && cached.data.length > 0) {
      setKidsShelves(cached.data);
      const pages: Record<string, number> = {};
      const more: Record<string, boolean> = {};
      for (const sh of cached.data) {
        pages[sh.id] = 1;
        more[sh.id] = sh.hasMore ?? sh.items.length > 0;
      }
      setKidsShelfPages(pages);
      setKidsShelfHasMore(more);
      if (cached.fresh) return;
    }
    let cancelled = false;
    void fetchKidsCatalogs().then((res) => {
      if (cancelled) return;
      setKidsShelves(res.shelves);
      const pages: Record<string, number> = {};
      const more: Record<string, boolean> = {};
      for (const sh of res.shelves) {
        pages[sh.id] = 1;
        more[sh.id] = sh.hasMore ?? sh.items.length > 0;
      }
      setKidsShelfPages(pages);
      setKidsShelfHasMore(more);
      if (res.shelves.length > 0) {
        writeHomeCache(
          cacheKey,
          res.shelves.map((s) => ({ ...s, items: trimShelfItems(s.items, 20) })),
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isKidsProfile, byokWorkerBase, byokTmdbKey, hasTmdbKeyFlag]);

  const loadMoreKidsShelf = async (shelfId: string) => {
    const guardKey = `kids-${shelfId}`;
    if (loadingCatalogPagesRef.current.has(guardKey)) return;
    const nextPage = (kidsShelfPages[shelfId] ?? 1) + 1;
    if (nextPage > MAX_CATALOG_PAGES) {
      setKidsShelfHasMore((prev) => ({ ...prev, [shelfId]: false }));
      return;
    }
    loadingCatalogPagesRef.current.add(guardKey);
    setLoadingMoreCatalogId(guardKey);
    try {
      const res = await fetchKidsCatalogs({ shelfId, page: nextPage });
      const incoming = res.shelves.find((s) => s.id === shelfId) ?? res.shelves[0];
      if (!incoming || incoming.items.length === 0) {
        setKidsShelfHasMore((prev) => ({ ...prev, [shelfId]: false }));
        return;
      }
      let addedCount = 0;
      setKidsShelves((prev) =>
        prev.map((s) => {
          if (s.id !== shelfId) return s;
          const merged = mergeUniqueCatalogItems(s.items, incoming.items);
          addedCount = merged.length - s.items.length;
          return { ...s, items: merged, hasMore: incoming.hasMore };
        }),
      );
      setKidsShelfPages((prev) => ({ ...prev, [shelfId]: nextPage }));
      setKidsShelfHasMore((prev) => ({
        ...prev,
        [shelfId]: addedCount > 0 && Boolean(incoming.hasMore ?? true) && nextPage < MAX_CATALOG_PAGES,
      }));
    } catch {
      // Keep existing titles so the user can retry.
    } finally {
      loadingCatalogPagesRef.current.delete(guardKey);
      setLoadingMoreCatalogId(null);
    }
  };

  // TMDB Popular Movies / TV Shows shelves (extra catalog source beyond addons, SWR cached).
  useEffect(() => {
    if (kidsModeOverride) {
      setLoadingPopular(false);
      return;
    }
    const cacheKey = `popular:${hasTmdbKeyFlag}:${isKidsProfile ? 'kids' : 'std'}`;
    const cached = readHomeCache<{
      movies: StremioMetaPreview[];
      moviesHasMore: boolean;
      series: StremioMetaPreview[];
      seriesHasMore: boolean;
    }>(cacheKey);
    if (cached && (cached.data.movies.length > 0 || cached.data.series.length > 0)) {
      setPopularMovies(cached.data.movies);
      setPopularMoviesHasMore(cached.data.moviesHasMore);
      setPopularSeries(cached.data.series);
      setPopularSeriesHasMore(cached.data.seriesHasMore);
      setLoadingPopular(false);
      if (cached.fresh) return;
    } else {
      setLoadingPopular(true);
    }
    let cancelled = false;
    setPopularMoviesPage(1);
    setPopularSeriesPage(1);
    void Promise.all([
      fetchPopularCatalog('movie', isKidsProfile, 1),
      fetchPopularCatalog('series', isKidsProfile, 1),
    ])
      .then(([movies, series]) => {
        if (cancelled) return;
        const moviesHasMore = movies.hasMore && movies.items.length > 0;
        const seriesHasMore = series.hasMore && series.items.length > 0;
        setPopularMovies(movies.items);
        setPopularMoviesHasMore(moviesHasMore);
        setPopularSeries(series.items);
        setPopularSeriesHasMore(seriesHasMore);
        if (movies.items.length > 0 || series.items.length > 0) {
          writeHomeCache(cacheKey, {
            movies: trimShelfItems(movies.items, 20),
            moviesHasMore,
            series: trimShelfItems(series.items, 20),
            seriesHasMore,
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPopular(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isKidsProfile, kidsModeOverride, byokWorkerBase, byokTmdbKey, hasTmdbKeyFlag]);

  const loadMorePopular = async (kind: 'movie' | 'series') => {
    const guardKey = `popular-${kind}`;
    if (loadingCatalogPagesRef.current.has(guardKey)) return;
    const currentPage = kind === 'movie' ? popularMoviesPage : popularSeriesPage;
    const nextPage = currentPage + 1;
    if (nextPage > MAX_CATALOG_PAGES) {
      if (kind === 'movie') setPopularMoviesHasMore(false);
      else setPopularSeriesHasMore(false);
      return;
    }
    loadingCatalogPagesRef.current.add(guardKey);
    setLoadingMoreCatalogId(guardKey);
    try {
      const res = await fetchPopularCatalog(kind, isKidsProfile, nextPage);
      if (res.items.length === 0) {
        if (kind === 'movie') setPopularMoviesHasMore(false);
        else setPopularSeriesHasMore(false);
        return;
      }
      if (kind === 'movie') {
        let added = 0;
        setPopularMovies((prev) => {
          const merged = mergeUniqueCatalogItems(prev, res.items);
          added = merged.length - prev.length;
          return merged;
        });
        setPopularMoviesPage(nextPage);
        setPopularMoviesHasMore(added > 0 && res.hasMore && nextPage < MAX_CATALOG_PAGES);
      } else {
        let added = 0;
        setPopularSeries((prev) => {
          const merged = mergeUniqueCatalogItems(prev, res.items);
          added = merged.length - prev.length;
          return merged;
        });
        setPopularSeriesPage(nextPage);
        setPopularSeriesHasMore(added > 0 && res.hasMore && nextPage < MAX_CATALOG_PAGES);
      }
    } catch {
      // Keep existing shelf so the user can retry.
    } finally {
      loadingCatalogPagesRef.current.delete(guardKey);
      setLoadingMoreCatalogId(null);
    }
  };

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setDebouncedSearchQuery('');
      setTmdbSearchResults([]);
      setIsSearchingCatalogs(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(trimmed);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const q = debouncedSearchQuery.trim();
    if (q.length < 2) {
      setTmdbSearchResults([]);
      return;
    }
    let cancelled = false;
    setIsSearchingCatalogs(true);
    void searchTasteSeeds(q, isKidsProfile)
      .then((res) => {
        if (cancelled) return;
        const mapped: StremioMetaPreview[] = (res.items ?? []).map((item) => ({
          id: item.id,
          type: item.mediaType,
          name: item.title,
          poster: item.poster,
          releaseInfo: item.releaseInfo,
          genres: item.genres,
          certification: item.certification,
        }));
        setTmdbSearchResults(mapped);
      })
      .catch(() => {
        if (!cancelled) setTmdbSearchResults([]);
      })
      .finally(() => {
        if (!cancelled) setIsSearchingCatalogs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedSearchQuery, isKidsProfile]);

  const catalogPrefsSig = useMemo(() => {
    return Object.keys(catalogPrefs)
      .sort()
      .map((k) => {
        const e = catalogPrefs[k];
        return `${k}:${e?.enabled === false ? 0 : 1}:${e?.order ?? ''}:${e?.customTitle ?? ''}`;
      })
      .join('|');
  }, [catalogPrefs]);

  // Hydrate manifests & fetch live multi-addon catalog shelves
  useEffect(() => {
    const enabledAddons = addons.filter((a) => a.enabled && a.manifestUrl);
    if (enabledAddons.length === 0) {
      setLiveShelves([]);
      setLoadingLiveShelves(false);
      return;
    }
    let cancelled = false;

    const load = async () => {
      const trimmedQuery = debouncedSearchQuery.trim();
      if (trimmedQuery && isKidsProfile) {
        // Kids search uses the verified TMDB + Cinemeta endpoint (/search-seeds?kids=1);
        // skip raw unfiltered addon search catalogs so adult titles never leak into Kids Mode.
        if (!cancelled) {
          setLoadingLiveShelves(false);
        }
        return;
      }
      const addonCacheKey = `addons:${enabledAddons.map((a) => `${a.id}:${a.manifestUrl}`).join('|')}|${catalogPrefsSig}`;
      let usedFreshCache = false;
      if (!trimmedQuery) {
        const cached = readHomeCache<LiveCatalogShelf[]>(addonCacheKey);
        if (cached && cached.data.length > 0) {
          setLiveShelves(cached.data);
          setLoadingLiveShelves(false);
          if (cached.fresh) {
            usedFreshCache = true;
            return;
          }
        }
      }
      if (!usedFreshCache && !cancelled) {
        setLoadingLiveShelves(true);
      }
      if (trimmedQuery && !cancelled) {
        setIsSearchingCatalogs(true);
      }
      try {
        const hydrated = await Promise.all(
          enabledAddons.map(async (addon) => {
            if (addon.manifest) return addon;
            try {
              const manifest = await fetchAddonManifest(addon.manifestUrl);
              if (!cancelled) updateAddonManifest(addon.id, manifest);
              return { ...addon, name: manifest.name || addon.name, manifest };
            } catch {
              return addon;
            }
          }),
        );

        if (cancelled) return;

        const catalogRequests: Array<{
          addonName: string;
          manifestUrl: string;
          type: string;
          id: string;
          title: string;
        }> = [];

        for (const addon of hydrated) {
          const cats = addon.manifest?.catalogs ?? [];
          if (cats.length === 0 && addon.id === 'cinemeta') {
            catalogRequests.push({
              addonName: addon.name,
              manifestUrl: addon.manifestUrl,
              type: 'movie',
              id: 'top',
              title: 'Popular Movies',
            });
            continue;
          }
          for (const cat of cats) {
            if (cat.type !== 'movie' && cat.type !== 'series') continue;
            const requiresSearch = cat.extra?.some((e) => e.name === 'search' && e.isRequired);
            const supportsSearch = cat.extra?.some((e) => e.name === 'search');
            if (trimmedQuery) {
              if (!supportsSearch) continue;
            } else if (requiresSearch) {
              continue;
            }
            const catKey = `${addon.manifestUrl}:${cat.type}:${cat.id}`;
            if (catalogPrefs[catKey]?.enabled === false) continue;
            catalogRequests.push({
              addonName: addon.name,
              manifestUrl: addon.manifestUrl,
              type: cat.type,
              id: cat.id,
              title:
                catalogPrefs[catKey]?.customTitle ||
                (cat.name
                  ? `${cat.name} (${cat.type === 'series' ? 'Series' : 'Movies'})`
                  : `${addon.name} · ${cat.id}`),
            });
          }
        }

        for (const cc of customCatalogs) {
          if (!cc.enabled || !cc.manifestUrl) continue;
          const catKey = `${cc.manifestUrl}:${cc.type}:${cc.catalogId}`;
          if (catalogPrefs[catKey]?.enabled === false) continue;
          catalogRequests.push({
            addonName: cc.name || 'Custom Catalog',
            manifestUrl: cc.manifestUrl,
            type: cc.type,
            id: cc.catalogId,
            title: catalogPrefs[catKey]?.customTitle || cc.name,
          });
        }

        catalogRequests.sort((a, b) => {
          const ka = `${a.manifestUrl}:${a.type}:${a.id}`;
          const kb = `${b.manifestUrl}:${b.type}:${b.id}`;
          return (catalogPrefs[ka]?.order ?? 999) - (catalogPrefs[kb]?.order ?? 999);
        });

        const targetReqs = catalogRequests.slice(0, 16);
        if (targetReqs.length === 0) {
          setLiveShelves([]);
          return;
        }
        const settled = await Promise.allSettled(
          targetReqs.map(async (req): Promise<LiveCatalogShelf> => {
            const metas = await fetchAddonCatalog(
              req.manifestUrl,
              req.type,
              req.id,
              titleOptimizer,
              trimmedQuery || undefined,
            );
            return {
              key: `${req.manifestUrl}:${req.type}:${req.id}`,
              title: req.title,
              addonName: req.addonName,
              type: req.type,
              items: metas.slice(0, 20).map((m) => ({ ...m })),
              manifestUrl: req.manifestUrl,
              catalogId: req.id,
              hasMore: metas.length >= 10,
            } satisfies LiveCatalogShelf;
          }),
        );

        if (cancelled) return;
        const shelves = settled
          .filter((r): r is PromiseFulfilledResult<LiveCatalogShelf> => r.status === 'fulfilled')
          .map((r) => r.value)
          .filter((s) => s.items.length > 0);

        setLiveShelves(shelves);
        if (!trimmedQuery && shelves.length > 0) {
          writeHomeCache(
            addonCacheKey,
            shelves.slice(0, 10).map((s) => ({ ...s, items: trimShelfItems(s.items, 18) })),
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingLiveShelves(false);
          if (trimmedQuery) {
            setIsSearchingCatalogs(false);
          }
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [
    addons,
    customCatalogs,
    catalogPrefs,
    catalogPrefsSig,
    debouncedSearchQuery,
    isKidsProfile,
    titleOptimizer,
    byokWorkerBase,
  ]);

  const loadMoreAddonShelf = async (shelfKey: string) => {
    const shelf = liveShelves.find((s) => s.key === shelfKey);
    if (!shelf || !shelf.manifestUrl || !shelf.catalogId) return;
    const guardKey = `addon-${shelfKey}`;
    if (loadingCatalogPagesRef.current.has(guardKey)) return;
    loadingCatalogPagesRef.current.add(guardKey);
    setLoadingMoreCatalogId(guardKey);
    try {
      const more = await fetchAddonCatalog(
        shelf.manifestUrl,
        shelf.type,
        shelf.catalogId,
        titleOptimizer,
        searchQuery.trim() || undefined,
        { skip: String(shelf.items.length) },
      );
      if (more.length === 0) {
        setLiveShelves((prev) =>
          prev.map((s) => (s.key === shelfKey ? { ...s, hasMore: false } : s)),
        );
        return;
      }
      setLiveShelves((prev) =>
        prev.map((s) => {
          if (s.key !== shelfKey) return s;
          const merged = mergeUniqueCatalogItems(
            s.items,
            more.map((m) => ({ ...m })),
          );
          const added = merged.length - s.items.length;
          return {
            ...s,
            items: merged,
            hasMore: added > 0 && more.length >= 10,
          };
        }),
      );
    } catch {
      // Keep existing items so the user can retry.
    } finally {
      loadingCatalogPagesRef.current.delete(guardKey);
      setLoadingMoreCatalogId(null);
    }
  };

  const filterItem = (item: StremioMeta): boolean => {
    if (
      controlCenter.movies.hiddenItems.includes(item.id) ||
      controlCenter.series.hiddenItems.includes(item.id)
    ) {
      return false;
    }
    if (isKidsProfile) {
      if (!isKidsSafeTitle(item)) return false;
      const cert = (item.certification ?? '').toUpperCase();
      const isFamily = item.genres?.some((g) => /animation|family|kids|children/i.test(g));
      if (cert && !KIDS_ALLOWED_RATINGS.has(cert)) return false;
      if (!cert && !isFamily && liveShelves.length > 0) return false;
    }
    return true;
  };

  const displayedStreamingShelves = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return streamingShelves
      .map((shelf) => ({
        ...shelf,
        items: shelf.items
          .filter(filterItem)
          .filter((item) =>
            q
              ? item.name.toLowerCase().includes(q) ||
                (item.description ?? '').toLowerCase().includes(q)
              : true,
          ),
      }))
      .filter((shelf) => shelf.items.length > 0);
  }, [streamingShelves, controlCenter, isKidsProfile, searchQuery]);

  const displayedStudioShelves = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return studioShelves
      .map((shelf) => ({
        ...shelf,
        items: shelf.items
          .filter(filterItem)
          .filter((item) =>
            q
              ? item.name.toLowerCase().includes(q) ||
                (item.description ?? '').toLowerCase().includes(q)
              : true,
          ),
      }))
      .filter((shelf) => shelf.items.length > 0);
  }, [studioShelves, controlCenter, isKidsProfile, searchQuery]);

  const hasLiveTmdbContent =
    popularMovies.length > 0 ||
    popularSeries.length > 0 ||
    displayedStreamingShelves.length > 0 ||
    displayedStudioShelves.length > 0 ||
    forYouShelves.some((s) => s.items.length > 0) ||
    kidsShelves.some((s) => s.items.length > 0);

  const isInitialHomeLoading =
    loadingLiveShelves || loadingPopular || loadingStreaming || loadingStudios;

  // Automatic live Cinemeta fallback when user has no TMDB key unlocked and all addon catalogs are hidden
  useEffect(() => {
    if (debouncedSearchQuery.trim()) return;
    if (liveShelves.length > 0 || hasLiveTmdbContent) {
      if (fallbackLiveShelves.length > 0) setFallbackLiveShelves([]);
      if (fallbackLiveAttempted) setFallbackLiveAttempted(false);
      return;
    }
    if (isInitialHomeLoading || fallbackLiveAttempted) return;

    let cancelled = false;
    const cacheKey = 'cinemeta-fallback:v1';
    const cached = readHomeCache<LiveCatalogShelf[]>(cacheKey);
    if (cached && cached.data.length > 0) {
      setFallbackLiveShelves(cached.data);
      setFallbackLiveAttempted(true);
      if (cached.fresh) return;
    }

    const cinemetaUrl = 'https://v3-cinemeta.strem.io/manifest.json';
    void Promise.allSettled([
      fetchAddonCatalog(cinemetaUrl, 'movie', 'top', titleOptimizer),
      fetchAddonCatalog(cinemetaUrl, 'series', 'top', titleOptimizer),
    ]).then(([moviesRes, seriesRes]) => {
      if (cancelled) return;
      const shelves: LiveCatalogShelf[] = [];
      if (moviesRes.status === 'fulfilled' && moviesRes.value.length > 0) {
        shelves.push({
          key: `${cinemetaUrl}:movie:top:fallback`,
          title: 'Popular Movies',
          addonName: 'Cinemeta',
          type: 'movie',
          items: moviesRes.value.slice(0, 20).map((m) => ({ ...m })),
          manifestUrl: cinemetaUrl,
          catalogId: 'top',
          hasMore: moviesRes.value.length >= 10,
        });
      }
      if (seriesRes.status === 'fulfilled' && seriesRes.value.length > 0) {
        shelves.push({
          key: `${cinemetaUrl}:series:top:fallback`,
          title: 'Popular Series',
          addonName: 'Cinemeta',
          type: 'series',
          items: seriesRes.value.slice(0, 20).map((m) => ({ ...m })),
          manifestUrl: cinemetaUrl,
          catalogId: 'top',
          hasMore: seriesRes.value.length >= 10,
        });
      }
      setFallbackLiveShelves(shelves);
      setFallbackLiveAttempted(true);
      if (shelves.length > 0) {
        writeHomeCache(
          cacheKey,
          shelves.map((s) => ({ ...s, items: trimShelfItems(s.items, 18) })),
        );
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    debouncedSearchQuery,
    isInitialHomeLoading,
    liveShelves.length,
    hasLiveTmdbContent,
    fallbackLiveAttempted,
    fallbackLiveShelves.length,
    titleOptimizer,
    byokWorkerBase,
  ]);

  const visibleShelves = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const curatedKidsLive: LiveCatalogShelf[] = isKidsProfile
      ? kidsShelves
          .map((ks) => ({
            key: ks.id,
            title: ks.title,
            addonName: 'Kids Collection',
            type: 'movie',
            isKidsShelf: true,
            hasMore: kidsShelfHasMore[ks.id] ?? ks.hasMore ?? ks.items.length > 0,
            items: ks.items
              .filter((it) =>
                q ? it.name.toLowerCase().includes(q) || (it.description ?? '').toLowerCase().includes(q) : true,
              )
              .map((it) => ({ ...it } as StremioMeta)),
          }))
          .filter((sh) => sh.items.length > 0)
      : [];

    if (curatedKidsLive.length > 0) {
      const safeAddons = liveShelves
        .map((sh) => ({ ...sh, items: sh.items.filter(filterItem) }))
        .filter((sh) => sh.items.length > 0);
      return [...curatedKidsLive, ...safeAddons];
    }

    if (liveShelves.length > 0) {
      return liveShelves
        .map((sh) => ({ ...sh, items: sh.items.filter(filterItem) }))
        .filter((sh) => sh.items.length > 0);
    }

    if (hasLiveTmdbContent) {
      return [];
    }

    if (fallbackLiveShelves.length > 0) {
      return fallbackLiveShelves
        .map((sh) => ({ ...sh, items: sh.items.filter(filterItem) }))
        .filter((sh) => sh.items.length > 0);
    }

    if (isInitialHomeLoading || !fallbackLiveAttempted) {
      return [];
    }

    const demoFiltered = DEMO_CATALOG.filter((item) => {
      if (!filterItem(item)) return false;
      if (q) {
        return item.name.toLowerCase().includes(q) || (item.description ?? '').toLowerCase().includes(q);
      }
      return true;
    });
    return [
      {
        key: 'demo-catalog',
        title: isKidsProfile ? 'Kids Favorites (Sample)' : 'Movies & Series (Demo Fallback)',
        addonName: 'Local Sample',
        type: 'movie',
        items: demoFiltered,
      },
    ];
  }, [
    liveShelves,
    fallbackLiveShelves,
    kidsShelves,
    kidsShelfHasMore,
    controlCenter,
    isKidsProfile,
    searchQuery,
    hasLiveTmdbContent,
    isInitialHomeLoading,
    fallbackLiveAttempted,
  ]);

  // Content Filter Categories
  const enabledGenreIds = appearance.enabledGenres ?? DEFAULT_ENABLED_GENRES;
  const enabledGenreList = useMemo(
    () =>
      CONTENT_GENRE_CATEGORIES.filter(
        (c) =>
          enabledGenreIds.includes(c.id) &&
          (!isKidsProfile || KIDS_SAFE_GENRE_IDS.has(c.id)),
      ),
    [enabledGenreIds, isKidsProfile],
  );
  const matchingSearchGenres = useMemo(
    () =>
      searchQuery.trim()
        ? matchGenreCategories(searchQuery).filter(
            (g) =>
              enabledGenreIds.includes(g.id) &&
              (!isKidsProfile || KIDS_SAFE_GENRE_IDS.has(g.id)),
          )
        : [],
    [searchQuery, enabledGenreIds, isKidsProfile],
  );

  const mergedSearchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const seen = new Set<string>();
    const results: StremioMetaPreview[] = [];

    const pushIfMatch = (item: StremioMetaPreview, skipTextCheck = false) => {
      if (!filterItem(item as StremioMeta)) return;
      if (searchMediaFilter !== 'all' && item.type !== searchMediaFilter) return;
      const key = `${item.type}:${normalizeTasteKey(item.id)}`;
      const nameKey = `${item.type}:${item.name.trim().toLowerCase()}:${item.releaseInfo ?? ''}`;
      if (seen.has(key) || seen.has(nameKey)) return;
      if (!skipTextCheck) {
        const hay = `${item.name} ${item.description ?? ''} ${(item.genres ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return;
      }
      seen.add(key);
      seen.add(nameKey);
      results.push(item);
    };

    // Prioritize direct TMDB search matches & live addon search results
    for (const item of tmdbSearchResults) {
      pushIfMatch(item, true);
    }
    const isSyncedAddonSearch =
      debouncedSearchQuery.trim().toLowerCase() === q && debouncedSearchQuery.trim().length > 0;
    for (const shelf of visibleShelves) {
      if (shelf.key === 'demo-catalog') continue;
      for (const item of shelf.items) {
        pushIfMatch(item, isSyncedAddonSearch && !shelf.isKidsShelf && !isKidsProfile);
      }
    }
    // Include instant local matches from already-loaded shelves & watchlist
    for (const item of popularMovies) pushIfMatch(item);
    for (const item of popularSeries) pushIfMatch(item);
    for (const shelf of streamingShelves) {
      for (const item of shelf.items) pushIfMatch(item);
    }
    for (const shelf of studioShelves) {
      for (const item of shelf.items) pushIfMatch(item);
    }
    for (const item of watchlist) pushIfMatch(item);
    if (results.length === 0) {
      for (const item of DEMO_CATALOG) pushIfMatch(item);
    }

    return results;
  }, [
    searchQuery,
    debouncedSearchQuery,
    tmdbSearchResults,
    visibleShelves,
    popularMovies,
    popularSeries,
    streamingShelves,
    studioShelves,
    watchlist,
    searchMediaFilter,
    controlCenter,
    isKidsProfile,
  ]);

  const searchMovieResults = useMemo(
    () => mergedSearchResults.filter((item) => item.type !== 'series'),
    [mergedSearchResults],
  );
  const searchSeriesResults = useMemo(
    () => mergedSearchResults.filter((item) => item.type === 'series'),
    [mergedSearchResults],
  );

  // Fetch Worker TMDB Discover when a genre category is selected
  useEffect(() => {
    if (activeGenreId === 'all') {
      setDiscoverItems([]);
      setDiscoverPage(1);
      setDiscoverHasMore(false);
      return;
    }
    let cancelled = false;
    setLoadingDiscover(true);
    setDiscoverPage(1);
    void fetchDiscoverCategory(activeGenreId, genreMediaFilter, 1, isKidsProfile)
      .then((res) => {
        if (cancelled) return;
        setDiscoverConfigured(res.configured);
        setDiscoverItems(res.items);
        setDiscoverHasMore(res.hasMore && res.items.length > 0);
      })
      .finally(() => {
        if (!cancelled) setLoadingDiscover(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeGenreId, genreMediaFilter, isKidsProfile, byokWorkerBase, byokTmdbKey]);

  const loadMoreDiscoverCategory = async () => {
    if (activeGenreId === 'all' || loadingMoreDiscover) return;
    const nextPage = discoverPage + 1;
    if (nextPage > MAX_CATALOG_PAGES) {
      setDiscoverHasMore(false);
      return;
    }
    setLoadingMoreDiscover(true);
    try {
      const res = await fetchDiscoverCategory(activeGenreId, genreMediaFilter, nextPage, isKidsProfile);
      if (res.items.length === 0) {
        setDiscoverHasMore(false);
        return;
      }
      let added = 0;
      setDiscoverItems((prev) => {
        const merged = mergeUniqueCatalogItems(prev, res.items);
        added = merged.length - prev.length;
        return merged;
      });
      setDiscoverPage(nextPage);
      setDiscoverHasMore(added > 0 && res.hasMore && nextPage < MAX_CATALOG_PAGES);
    } finally {
      setLoadingMoreDiscover(false);
    }
  };

  // Local addon shelf genre fallback when TMDB key isn't set or returns empty
  const activeGenreItems = useMemo(() => {
    if (activeGenreId === 'all') return [];
    const cat = getGenreCategoryById(activeGenreId);
    if (!cat) return [];

    if (discoverItems.length > 0) {
      return discoverItems.filter(filterItem);
    }

    const seen = new Set<string>();
    const localHits: StremioMeta[] = [];
    for (const sh of visibleShelves) {
      for (const item of sh.items) {
        if (seen.has(item.id)) continue;
        if (genreMediaFilter !== 'all' && item.type !== genreMediaFilter) continue;
        const hay = `${item.name} ${item.description ?? ''} ${(item.genres ?? []).join(' ')}`.toLowerCase();
        const matches =
          cat.matchTerms.some((t) => hay.includes(t)) || hay.includes(cat.label.toLowerCase());
        if (matches) {
          seen.add(item.id);
          localHits.push(item);
        }
      }
    }
    return localHits;
  }, [activeGenreId, genreMediaFilter, discoverItems, visibleShelves, controlCenter, isKidsProfile]);

  // Customizable Hero Items List (up to 10 titles)
  const heroItems = useMemo(() => {
    const mode: HeroSourceMode = appearance.heroSource ?? 'popular_mixed';
    const seen = new Set<string>();
    const pool: StremioMeta[] = [];
    const pushItem = (item: StremioMeta | StremioMetaPreview) => {
      if (!item?.id || seen.has(item.id)) return;
      seen.add(item.id);
      pool.push({ ...item } as StremioMeta);
    };
    const interleavePools = (pools: Array<Array<StremioMeta | StremioMetaPreview>>, max = 30) => {
      for (let idx = 0; idx < max && pool.length < max; idx++) {
        let addedAny = false;
        for (const list of pools) {
          const cand = list[idx];
          if (cand) {
            pushItem(cand);
            addedAny = true;
          }
          if (pool.length >= max) break;
        }
        if (!addedAny) break;
      }
    };

    const liveNonDemoShelves = visibleShelves.filter((s) => s.key !== 'demo-catalog');
    const popMovies = popularMovies.filter(filterItem);
    const popSeries = popularSeries.filter(filterItem);
    const kidsPools = isKidsProfile
      ? kidsShelves.map((s) => s.items.filter(filterItem)).filter((l) => l.length > 0)
      : [];
    const moviePools = [
      ...kidsPools,
      popMovies,
      ...liveNonDemoShelves.filter((s) => s.type === 'movie').map((s) => s.items),
      ...displayedStreamingShelves.map((s) => s.items.filter((i) => i.type === 'movie')),
      ...displayedStudioShelves.map((s) => s.items.filter((i) => i.type === 'movie')),
    ].filter((l) => l.length > 0);
    const seriesPools = [
      ...kidsPools,
      popSeries,
      ...liveNonDemoShelves.filter((s) => s.type === 'series').map((s) => s.items),
      ...displayedStreamingShelves.map((s) => s.items.filter((i) => i.type === 'series')),
      ...displayedStudioShelves.map((s) => s.items.filter((i) => i.type === 'series')),
    ].filter((l) => l.length > 0);
    const mixedPools = [
      ...kidsPools,
      popMovies,
      popSeries,
      ...liveNonDemoShelves.map((s) => s.items),
      ...forYouShelves.map((s) => s.items.filter(filterItem)),
      ...displayedStreamingShelves.map((s) => s.items),
      ...displayedStudioShelves.map((s) => s.items),
    ].filter((l) => l.length > 0);

    if (mode === 'watchlist' && watchlist.length > 0) {
      watchlist.filter(filterItem).forEach(pushItem);
    } else if (mode === 'custom_catalog' && appearance.heroCustomCatalogKey) {
      const target = liveNonDemoShelves.find((s) => s.key === appearance.heroCustomCatalogKey);
      target?.items.forEach(pushItem);
    } else if (mode === 'popular_movies') {
      interleavePools(moviePools);
    } else if (mode === 'popular_series') {
      interleavePools(seriesPools);
    } else {
      interleavePools(mixedPools);
    }

    if (pool.length === 0) {
      liveNonDemoShelves.forEach((s) => s.items.forEach(pushItem));
    }
    if (pool.length === 0) {
      visibleShelves.forEach((s) => s.items.forEach(pushItem));
    }
    if (pool.length === 0 && !isInitialHomeLoading && fallbackLiveAttempted) {
      DEMO_CATALOG.forEach(pushItem);
    }

    // Prefer titles with rich backdrop/poster artwork while preserving interleave order
    const withBackdrop = pool.filter((item) => Boolean(item.background?.trim()));
    const withPosterOnly = pool.filter(
      (item) => !item.background?.trim() && Boolean(item.poster?.trim()),
    );
    const withoutArt = pool.filter(
      (item) => !item.background?.trim() && !item.poster?.trim(),
    );
    return [...withBackdrop, ...withPosterOnly, ...withoutArt].slice(0, 10);
  }, [
    appearance.heroSource,
    appearance.heroCustomCatalogKey,
    visibleShelves,
    popularMovies,
    popularSeries,
    displayedStreamingShelves,
    displayedStudioShelves,
    forYouShelves,
    kidsShelves,
    watchlist,
    controlCenter,
    isKidsProfile,
    isInitialHomeLoading,
    fallbackLiveAttempted,
  ]);

  // Hero Auto-Cycle Timer lives inside isolated HeroBanner component so cycling never re-renders HomePage.
  const heroCycleSec = appearance.heroCycleSec ?? 8;

  // Unified Autoplay Handler (never uses stale streams across titles)
  const handlePlayTitle = async (
    meta: StremioMeta,
    explicitStream?: ResolvedStream,
    episodeIdx = 0,
    resumeEntry?: WatchHistoryEntry,
    imdbOverride?: string,
  ) => {
    if (!explicitStream && playback.autoPlayBestStream === false) {
      openTitleDetail(meta);
      return;
    }

    const cleanName = optimizeTitle(meta.name, titleOptimizer).cleanTitle;
    if (!explicitStream) {
      const epTag =
        resumeEntry?.season !== undefined && resumeEntry?.episode !== undefined
          ? ` S${String(resumeEntry.season).padStart(2, '0')}E${String(resumeEntry.episode).padStart(2, '0')}`
          : '';
      setResolvingPlaybackMsg(`Searching for streams for ${cleanName}${epTag}...`);
    }

    try {
      let resolvedMeta = meta;
      let resolvedOriginalLanguage: string | undefined;
      let resolvedImdb =
        imdbOverride ||
        meta.imdbId ||
        (meta.id.startsWith('tt') ? meta.id.split(':')[0] : undefined);

      // Resolve TMDB IDs -> IMDb ID + details so Stremio/AIOStreams/Debrid addons can stream TMDB Discover items
      let resolvedShowStatus: string | undefined;
      let resolvedLastSeason: { seasonNumber: number; episodeCount: number } | undefined;
      if (!resolvedImdb && meta.id.startsWith('tmdb:')) {
        const tmdbDetails = await fetchTitleDetails(meta.type, meta.id).catch(() => null);
        if (tmdbDetails) {
          resolvedImdb = tmdbDetails.imdbId;
          resolvedOriginalLanguage = tmdbDetails.originalLanguage;
          resolvedShowStatus = tmdbDetails.status;
          const validSeasons = (tmdbDetails.seasons ?? []).filter((s) => s.seasonNumber > 0);
          if (validSeasons.length > 0) {
            resolvedLastSeason = validSeasons.reduce((a, b) =>
              b.seasonNumber > a.seasonNumber ? b : a,
            );
          }
          resolvedMeta = {
            ...resolvedMeta,
            name: tmdbDetails.title || resolvedMeta.name,
            poster: tmdbDetails.poster || resolvedMeta.poster,
            background: tmdbDetails.backdrop || resolvedMeta.background,
            imdbId: tmdbDetails.imdbId,
            tmdbId: tmdbDetails.tmdbId,
          };
        }
      }

      const addonLookupId = resolvedImdb || resolvedMeta.id;
      let preloadedSeriesStreams: ResolvedStream[] | null = null;

      if (resolvedMeta.type === 'series' && !resolvedMeta.videos?.length) {
        const enabledAddons = addons.filter((a) => a.enabled);
        const metaAddon =
          enabledAddons.find((a) => addonHasResource(a, 'meta')) ?? enabledAddons[0];
        const targetSeason = resumeEntry?.season ?? 1;
        const targetEpisode = resumeEntry?.episode ?? 1;
        const parallelStreamId = `${addonLookupId}:${targetSeason}:${targetEpisode}`;

        if (!explicitStream) {
          const [fullMeta, parallelStreams] = await Promise.all([
            metaAddon
              ? fetchAddonMeta(metaAddon.manifestUrl, resolvedMeta.type, addonLookupId).catch(() => null)
              : Promise.resolve(null),
            fetchStreamsForTitle(addons, resolvedMeta.type, parallelStreamId, titleOptimizer, {
              title: cleanName,
            }).catch(
              () => [] as ResolvedStream[],
            ),
          ]);
          if (fullMeta) {
            resolvedMeta = { ...resolvedMeta, ...fullMeta };
          }
          if (parallelStreams.length > 0) {
            preloadedSeriesStreams = parallelStreams;
          }
        } else if (metaAddon) {
          try {
            const fullMeta = await fetchAddonMeta(metaAddon.manifestUrl, resolvedMeta.type, addonLookupId);
            if (fullMeta) {
              resolvedMeta = { ...resolvedMeta, ...fullMeta };
            }
          } catch {
            // Keep partial meta
          }
        }
      }

      let epList: StremioVideoEpisode[] = [...(resolvedMeta.videos ?? [])];
      if (resolvedMeta.type === 'series' && epList.length === 0) {
        const fallbackSeason = resumeEntry?.season ?? 1;
        const tmdbSeason = await fetchSeasonDetails(resolvedMeta.id, fallbackSeason).catch(() => null);
        if (tmdbSeason?.episodes?.length) {
          epList = tmdbSeason.episodes.map((te) => ({
            id: `${addonLookupId}:${te.seasonNumber}:${te.episodeNumber}`,
            title: te.name || `Episode ${te.episodeNumber}`,
            season: te.seasonNumber,
            episode: te.episodeNumber,
            overview: te.overview,
            thumbnail: te.stillPath,
            released: te.airDate,
          }));
          const isLastInSeason =
            resumeEntry?.episode !== undefined &&
            resumeEntry.episode >= Math.max(...tmdbSeason.episodes.map((te) => te.episodeNumber));
          if (isLastInSeason) {
            const nextSeasonData = await fetchSeasonDetails(resolvedMeta.id, fallbackSeason + 1).catch(
              () => null,
            );
            if (nextSeasonData?.episodes?.length) {
              epList.push(
                ...nextSeasonData.episodes.map((te) => ({
                  id: `${addonLookupId}:${te.seasonNumber}:${te.episodeNumber}`,
                  title: te.name || `Episode ${te.episodeNumber}`,
                  season: te.seasonNumber,
                  episode: te.episodeNumber,
                  overview: te.overview,
                  thumbnail: te.stillPath,
                  released: te.airDate,
                })),
              );
            }
          }
        }
      }
      if (resolvedMeta.type === 'series' && epList.length > 0) {
        const keepSpecials =
          resumeEntry?.season === 0 || epList.every((v) => (v.season ?? 1) === 0);
        epList = epList
          .filter((v) => keepSpecials || (v.season ?? 1) > 0)
          .sort(
            (a, b) =>
              (a.season ?? 1) - (b.season ?? 1) || (a.episode ?? 0) - (b.episode ?? 0),
          );
      }

      let resolvedEpIdx = episodeIdx;
      if (resumeEntry && resumeEntry.season !== undefined && epList.length > 0) {
        const foundIdx = epList.findIndex(
          (v) => v.season === resumeEntry.season && v.episode === resumeEntry.episode,
        );
        if (foundIdx >= 0) resolvedEpIdx = foundIdx;
      } else if (resolvedMeta.type === 'series' && resolvedMeta.videos?.length && epList.length > 0) {
        const requestedEp = resolvedMeta.videos[episodeIdx];
        if (requestedEp) {
          const foundIdx = epList.findIndex(
            (v) => v.season === requestedEp.season && v.episode === requestedEp.episode,
          );
          if (foundIdx >= 0) resolvedEpIdx = foundIdx;
        }
      }
      if (resolvedEpIdx >= epList.length) resolvedEpIdx = 0;

      const ep = epList[resolvedEpIdx];
      let rawStreams: ResolvedStream[] = explicitStream
        ? [explicitStream]
        : (preloadedSeriesStreams ?? []);

      if (!explicitStream && rawStreams.length === 0) {
        let streamTargetId = addonLookupId;
        if (resolvedMeta.type === 'series') {
          const targetSeason = ep?.season ?? resumeEntry?.season ?? 1;
          const targetEpisode = ep?.episode ?? resumeEntry?.episode ?? 1;
          streamTargetId =
            ep?.id && !ep.id.startsWith('tmdb:')
              ? ep.id
              : `${addonLookupId}:${targetSeason}:${targetEpisode}`;
        }

        try {
          rawStreams = await fetchStreamsForTitle(
            addons,
            resolvedMeta.type,
            streamTargetId,
            titleOptimizer,
            {
              title: cleanName,
              releaseYear:
                resolvedMeta.type === 'movie' ? resolvedMeta.releaseInfo : undefined,
            },
          );
        } catch {
          rawStreams = [];
        }

        if (rawStreams.length === 0 && resolvedMeta.id.startsWith('tt-')) {
          rawStreams = DEMO_SAMPLE_STREAMS[resolvedMeta.id] ?? DEMO_SAMPLE_STREAMS['tt-northbound'] ?? [];
        }
      }

      const onWeb = !isNativeAndroidTv();
      const isIos = isIosDevice();
      const locale = getDeviceLocale();
      const caps = detectBrowserAudioCapabilities();
      const availableStreams = explicitStream
        ? [explicitStream]
        : [...rawStreams].sort(
            (a, b) =>
              scoreStreamForPlayback(b, { onWeb, isIos, caps, playback, deviceLocale: locale }) -
              scoreStreamForPlayback(a, { onWeb, isIos, caps, playback, deviceLocale: locale }),
          );

      const chosen = explicitStream ?? availableStreams[0];
      if (!chosen) {
        openTitleDetail(resolvedMeta);
        return;
      }

      if (!explicitStream) {
        setResolvingPlaybackMsg(`Connecting to stream for ${cleanName}...`);
      }

      // Start playback immediately without blocking on credits; VideoPlayerModal fetches cast on pause if needed
      const finalCast = resolvedMeta.id.startsWith('tt-')
        ? (DEMO_CAST_BY_TITLE[resolvedMeta.id] ?? DEMO_CAST_BY_TITLE['tt-northbound'] ?? [])
        : [];

      const historyMatch =
        resumeEntry ??
        profileHistory.find(
          (h) =>
            (h.mediaId === resolvedMeta.id || (resolvedImdb && h.mediaId === resolvedImdb)) &&
            (!ep || (h.season === ep.season && h.episode === ep.episode)),
        );

      const resolvedSeasonNum =
        resolvedMeta.type === 'series'
          ? (ep?.season ?? resumeEntry?.season ?? 1)
          : undefined;
      const resolvedEpisodeNum =
        resolvedMeta.type === 'series'
          ? (ep?.episode ?? resumeEntry?.episode ?? 1)
          : undefined;
      const isSeriesFinale = Boolean(
        resolvedMeta.type === 'series' &&
          resolvedLastSeason &&
          resolvedSeasonNum !== undefined &&
          resolvedEpisodeNum !== undefined &&
          resolvedSeasonNum >= resolvedLastSeason.seasonNumber &&
          resolvedLastSeason.episodeCount > 0 &&
          resolvedEpisodeNum >= resolvedLastSeason.episodeCount,
      );

      startPlayback({
        mediaId: resolvedMeta.id,
        imdbId: resolvedImdb,
        mediaType: resolvedMeta.type === 'series' ? 'series' : 'movie',
        title: cleanName,
        originalLanguage: resolvedOriginalLanguage,
        genres: resolvedMeta.genres,
        isAnime: isAnimeContent({
          originalLanguage: resolvedOriginalLanguage,
          genres: resolvedMeta.genres,
          mediaId: resolvedMeta.id,
          streamText: `${chosen.rawTitle} ${chosen.filename ?? ''}`,
        }),
        showStatus: resolvedShowStatus,
        isSeriesFinale,
        releaseYear: resolvedMeta.releaseInfo,
        poster: resolvedMeta.poster,
        backdrop: ep?.thumbnail || resolvedMeta.background || resolvedMeta.poster,
        season: resolvedSeasonNum,
        episode: resolvedEpisodeNum,
        episodeTitle:
          resolvedMeta.type === 'series'
            ? (ep?.title ?? resumeEntry?.episodeTitle)
            : undefined,
        currentStream: chosen,
        versions: availableStreams,
        cast: finalCast,
        initialPositionSec: historyMatch?.positionSec ?? 0,
        isLive: false,
        episodesList: epList.length > 0 ? epList : undefined,
        currentEpisodeIndex: epList.length > 0 ? resolvedEpIdx : undefined,
      });
    } finally {
      setResolvingPlaybackMsg(null);
    }
  };

  // Filtered & Sorted Watchlist
  const filteredWatchlist = useMemo(() => {
    const base = watchlist.filter((item) => {
      if (!filterItem(item)) return false;
      if (wlTypeFilter === 'movie') return item.type === 'movie';
      if (wlTypeFilter === 'series') return item.type === 'series';
      if (wlTypeFilter === 'watched') return watchedIds.includes(item.id);
      if (wlTypeFilter === 'unwatched') return !watchedIds.includes(item.id);
      return true;
    });
    if (wlSort === 'alpha') {
      return [...base].sort((a, b) => a.name.localeCompare(b.name));
    }
    if (wlSort === 'rating') {
      return [...base].sort(
        (a, b) => (Number(b.imdbRating) || 0) - (Number(a.imdbRating) || 0),
      );
    }
    if (wlSort === 'newest') {
      return [...base].sort(
        (a, b) =>
          (parseInt((b.releaseInfo ?? '').slice(0, 4), 10) || 0) -
          (parseInt((a.releaseInfo ?? '').slice(0, 4), 10) || 0),
      );
    }
    return base;
  }, [watchlist, wlTypeFilter, wlSort, watchedIds, controlCenter, isKidsProfile]);

  const watchlistIdSet = useMemo(() => new Set(watchlist.map((w) => w.id)), [watchlist]);
  const handleHeroPlay = useCallback(
    (item: StremioMeta) => {
      void handlePlayTitle(item);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playback.autoPlayBestStream, titleOptimizer, addons, activeProfileId],
  );

  if (selectedTitle) {
    return (
      <TitleDetailView
        selectedTitle={selectedTitle}
        addons={addons}
        titleOptimizer={titleOptimizer}
        playback={playback}
        profileHistory={profileHistory}
        watchlist={watchlist}
        watchedIds={watchedIds}
        onBack={() => openTitleDetail(null)}
        onOpenTitle={(meta) => openTitleDetail(meta)}
        onUpdateTitleMeta={(meta) => openTitleDetail(meta)}
        onOpenActor={(id, name) => openActorProfile(id, name)}
        onToggleWatchlist={(item) => toggleWatchlist(item)}
        onToggleWatched={(id) => (Array.isArray(id) ? toggleWatchedKeys(id) : toggleWatched(id))}
        tasteRating={tasteProfile?.ratings?.[normalizeTasteKey(selectedTitle.id)] ?? null}
        onRateTitle={(item, value) => rateTitle(item, value)}
        onPlayTitle={handlePlayTitle}
      />
    );
  }

  const cardScale: CardScale = appearance.cardScale ?? 'md';
  const cardStyle = appearance.cardStyle ?? 'poster';
  const rowGap = appearance.rowGap ?? 'normal';
  const layoutMode = appearance.layoutMode ?? 'row';
  const showHero = appearance.showHero !== false && appearance.heroStyle !== 'hidden';
  const showCw =
    appearance.showContinueWatching !== false &&
    profileHistory.length > 0 &&
    !controlCenter.movies.hiddenRows.includes('Continue Watching');
  const showSearchBar = appearance.showSearchBar !== false;
  const showGenreBar = appearance.showGenreBar !== false && enabledGenreList.length > 0;
  const showCardTitles = appearance.showCardTitles !== false;
  const showMediaTypeBadge = appearance.showMediaTypeBadge !== false;
  const showWatchlistRow = appearance.showWatchlistRow !== false;

  const gapClass =
    rowGap === 'tight' ? 'gap-2.5' : rowGap === 'spacious' ? 'gap-6' : 'gap-4';

  const gridColsClass =
    cardStyle === 'landscape'
      ? cardScale === 'xs' || cardScale === 'sm'
        ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4'
        : cardScale === 'lg' || cardScale === 'xl'
          ? 'grid-cols-1 sm:grid-cols-2'
          : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
      : cardScale === 'xs'
        ? 'grid-cols-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8'
        : cardScale === 'sm' || appearance.posterDensity === 'compact'
          ? 'grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6'
          : cardScale === 'lg'
            ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4'
            : cardScale === 'xl' || appearance.posterDensity === 'large'
              ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3'
              : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5';

  const rowCardWidthClass =
    cardStyle === 'landscape'
      ? cardScale === 'xs'
        ? 'w-44 sm:w-48'
        : cardScale === 'sm'
          ? 'w-52 sm:w-56'
          : cardScale === 'lg'
            ? 'w-72 sm:w-80'
            : cardScale === 'xl'
              ? 'w-80 sm:w-96'
              : 'w-60 sm:w-68'
      : cardScale === 'xs'
        ? 'w-28 sm:w-32'
        : cardScale === 'sm'
          ? 'w-32 sm:w-36'
          : cardScale === 'lg'
            ? 'w-44 sm:w-52'
            : cardScale === 'xl'
              ? 'w-52 sm:w-64'
              : 'w-36 sm:w-44';

  const cwCardWidthClass =
    cardScale === 'xs'
      ? 'w-40 sm:w-44'
      : cardScale === 'sm'
        ? 'w-48 sm:w-52'
        : cardScale === 'lg'
          ? 'w-64 sm:w-72'
          : cardScale === 'xl'
            ? 'w-72 sm:w-80'
            : 'w-56 sm:w-60';

  const heroMinHeightClass = isTv
    ? appearance.heroHeight === 'cinema'
      ? 'min-h-[54vh]'
      : 'min-h-[44vh]'
    : appearance.heroStyle === 'compact' || appearance.heroHeight === 'compact'
      ? 'min-h-[54vh]'
      : appearance.heroHeight === 'cinema'
        ? 'min-h-[82vh]'
        : 'min-h-[70vh] sm:min-h-[76vh]';

  const resolveWatchTargetMeta = (item: WatchHistoryEntry): StremioMeta => {
    for (const shelf of liveShelves) {
      const hit = shelf.items.find((m) => m.id === item.mediaId);
      if (hit) return hit;
    }
    const demoHit = DEMO_CATALOG.find((c) => c.id === item.mediaId);
    if (demoHit) return demoHit;
    return {
      id: item.mediaId,
      type: item.mediaType === 'series' ? 'series' : 'movie',
      name: item.title,
      poster: item.poster,
      background: item.backdrop || item.poster,
    };
  };

  const renderLoadMoreCard = (loading: boolean, onClick: () => void, key: string) => (
    <button
      key={key}
      type="button"
      data-focusable="true"
      disabled={loading}
      onClick={onClick}
      className={`tv-panel group flex shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/20 bg-white/[0.03] px-3 text-center text-zinc-300 transition duration-200 hover:-translate-y-0.5 hover:border-white/45 hover:bg-white/[0.08] hover:text-white disabled:opacity-50 ${
        layoutMode === 'row' ? rowCardWidthClass : ''
      } ${cardStyle === 'landscape' ? 'aspect-video' : 'aspect-[2/3]'}`}
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 transition group-hover:scale-105 group-hover:bg-white/20">
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin text-white" />
        ) : (
          <Plus className="h-5 w-5 text-white" />
        )}
      </span>
      <span className="text-xs font-semibold leading-tight">
        {loading ? 'Loading...' : 'Load more'}
      </span>
    </button>
  );

  /** Renders catalog items split into Movies and TV Series sub-rows when both exist. */
  const renderCatalogItemsGrouped = (
    items: StremioMetaPreview[],
    keyPrefix: string,
    opts?: { onLoadMore?: () => void; loadingMore?: boolean; hasMore?: boolean },
  ) => {
    const movies = items.filter((item) => item.type === 'movie');
    const series = items.filter((item) => item.type !== 'movie');
    const gridClass =
      layoutMode === 'row'
        ? `flex ${gapClass} overflow-x-auto pb-3`
        : `grid ${gapClass} ${gridColsClass}`;
    const showRowMore = Boolean(layoutMode === 'row' && opts?.hasMore && opts?.onLoadMore);

    if (movies.length === 0 || series.length === 0) {
      return (
        <div data-tv-row={layoutMode === 'row' ? 'true' : undefined} className={gridClass}>
          {items.map((item) => renderMediaCard(item, keyPrefix))}
          {showRowMore &&
            renderLoadMoreCard(Boolean(opts?.loadingMore), opts!.onLoadMore!, `${keyPrefix}-more`)}
        </div>
      );
    }

    return (
      <div className="space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>Movies</span>
            <span className="rounded-full bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-500">
              {movies.length}
            </span>
          </div>
          <div data-tv-row={layoutMode === 'row' ? 'true' : undefined} className={gridClass}>
            {movies.map((item) => renderMediaCard(item, `${keyPrefix}-movie`))}
            {showRowMore &&
              renderLoadMoreCard(
                Boolean(opts?.loadingMore),
                opts!.onLoadMore!,
                `${keyPrefix}-movie-more`,
              )}
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>TV Series</span>
            <span className="rounded-full bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-500">
              {series.length}
            </span>
          </div>
          <div data-tv-row={layoutMode === 'row' ? 'true' : undefined} className={gridClass}>
            {series.map((item) => renderMediaCard(item, `${keyPrefix}-series`))}
            {showRowMore &&
              renderLoadMoreCard(
                Boolean(opts?.loadingMore),
                opts!.onLoadMore!,
                `${keyPrefix}-series-more`,
              )}
          </div>
        </div>
      </div>
    );
  };

  const renderMediaCard = (
    item: StremioMetaPreview,
    keyPrefix: string,
    opts?: { onDismiss?: () => void },
  ) => {
    const clean = optimizeTitle(item.name, titleOptimizer).cleanTitle;
    const saved = watchlist.some((w) => w.id === item.id);
    const thumbUrl =
      cardStyle === 'landscape' ? item.background || item.poster : item.poster || item.background;

    return (
      <div
        key={`${keyPrefix}-${item.id}`}
        className={`tv-panel tv-card-shell group relative flex shrink-0 flex-col overflow-hidden rounded-2xl transition duration-200 hover:-translate-y-0.5 hover:border-white/40 ${
          layoutMode === 'row' ? rowCardWidthClass : ''
        }`}
      >
        <button
          type="button"
          data-focusable="true"
          data-tv-card="true"
          onClick={() => openTitleDetail(item)}
          className="flex flex-1 flex-col text-left"
        >
          <div
            className={`relative w-full overflow-hidden bg-zinc-900 ${
              cardStyle === 'landscape' ? 'aspect-video' : 'aspect-[2/3]'
            }`}
          >
            {thumbUrl ? (
              <img
                src={thumbUrl}
                alt={clean}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-zinc-600">
                <Film className="h-8 w-8" />
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent opacity-80" />

            {showMediaTypeBadge && (
              <span className="absolute left-2 top-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-200">
                {formatMediaTypeLabel(item.type)}
              </span>
            )}
            {appearance.showRatings && item.imdbRating && (
              <span className="absolute right-2 top-2 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-bold accent-text">
                ★ {item.imdbRating}
              </span>
            )}
          </div>

          {showCardTitles && (
            <div className="p-2.5 sm:p-3">
              <div className="truncate text-sm font-semibold text-white">{clean}</div>
              <div className="mt-0.5 truncate text-xs text-zinc-400">
                {appearance.showReleaseYear ? `${item.releaseInfo ?? '—'} · ` : ''}
                {formatMediaTypeLabel(item.type)}
              </div>
            </div>
          )}
        </button>

        {/* Subtle Hover Quick Actions (Web/Desktop/Mobile only — kept off TV remote focus path) */}
        {!isTv && (
          <div className="absolute bottom-2 right-2 z-10 flex items-center gap-1.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
            {opts?.onDismiss && (
              <button
                type="button"
                title={`Not interested in ${clean}`}
                aria-label={`Not interested in ${clean}`}
                onClick={(e) => {
                  e.stopPropagation();
                  opts.onDismiss?.();
                }}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/80 text-zinc-200 shadow-lg transition hover:border-rose-400/60 hover:bg-rose-600/80 hover:text-white"
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              title={`Play ${clean}`}
              onClick={(e) => {
                e.stopPropagation();
                void handlePlayTitle(item);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full accent-bg shadow-lg transition hover:scale-105"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
            </button>
            <button
              type="button"
              title={saved ? 'Remove from Watchlist' : 'Add to Watchlist'}
              onClick={(e) => {
                e.stopPropagation();
                toggleWatchlist(item);
              }}
              className={`flex h-8 w-8 items-center justify-center rounded-full border shadow-lg transition ${
                saved
                  ? 'border-white/50 bg-white text-black'
                  : 'border-white/20 bg-black/80 text-white hover:bg-black'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${saved ? 'fill-current' : ''}`} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const heroSectionEl =
    showHero && heroItems.length > 0 ? (
      <HeroBanner
        items={heroItems}
        isTv={isTv}
        heroMinHeightClass={heroMinHeightClass}
        heroCycleSec={heroCycleSec}
        paused={Boolean(selectedTitle) || libraryTab !== 'discover'}
        titleOptimizer={titleOptimizer}
        watchlistIds={watchlistIdSet}
        onOpenDetail={openTitleDetail}
        onPlay={handleHeroPlay}
        onToggleWatchlist={toggleWatchlist}
      />
    ) : null;

  const continueSectionEl = showCw ? (
    <section key="continue_watching" className="tv-shelf">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-white">Continue Watching</h2>
          <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[10px] font-medium text-zinc-400">
            {isTv ? 'Hold OK to manage or clear' : 'Hold OK or tap × to clear'}
          </span>
        </div>
        {confirmClearAllCw ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                clearWatchHistory();
                setConfirmClearAllCw(false);
                setCwMenuItem(null);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-rose-400/50 bg-rose-600 px-3 py-1 text-[11px] font-bold text-white shadow transition hover:bg-rose-500"
            >
              <Trash2 className="h-3 w-3" />
              <span>Confirm Clear All</span>
            </button>
            <button
              type="button"
              data-focusable="true"
              onClick={() => setConfirmClearAllCw(false)}
              className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/20"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            data-focusable="true"
            onClick={() => setConfirmClearAllCw(true)}
            className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 transition hover:border-rose-400/40 hover:bg-rose-500/15 hover:text-rose-200"
          >
            <Trash2 className="h-3 w-3" />
            <span>Clear All</span>
          </button>
        )}
      </div>
      <div data-tv-row="true" className={`flex ${gapClass} overflow-x-auto pb-2`}>
        {profileHistory.map((item) => {
          const pct =
            item.durationSec > 0
              ? Math.min(100, Math.round((item.positionSec / item.durationSec) * 100))
              : 15;
          const thumb = item.backdrop || item.poster;
          const target = resolveWatchTargetMeta(item);
          const openEntry = () => {
            if (playback.autoPlayBestStream !== false) {
              void handlePlayTitle(target, undefined, 0, item);
            } else {
              openTitleDetail(target);
            }
          };
          const isSelectKey = (e: React.KeyboardEvent<HTMLButtonElement>) =>
            e.key === 'Enter' ||
            e.key === ' ' ||
            e.key === 'Select' ||
            e.keyCode === 23 ||
            e.keyCode === 66;

          return (
            <div
              key={`${item.mediaId}-${item.season ?? 0}-${item.episode ?? 0}`}
              className={`tv-panel tv-card-shell group relative shrink-0 overflow-hidden rounded-2xl transition hover:-translate-y-0.5 hover:border-white/40 ${cwCardWidthClass}`}
            >
              <button
                type="button"
                data-focusable="true"
                data-tv-card="true"
                onClick={() => {
                  if (cwHoldTriggeredRef.current) {
                    cwHoldTriggeredRef.current = false;
                    return;
                  }
                  openEntry();
                }}
                onKeyDown={(e) => {
                  if (!isSelectKey(e)) return;
                  e.preventDefault();
                  if (!e.repeat) {
                    cwHoldTriggeredRef.current = false;
                    clearCwHoldTimer();
                    cwHoldTimerRef.current = window.setTimeout(() => {
                      cwHoldTriggeredRef.current = true;
                      cwHoldTimerRef.current = null;
                      setCwMenuItem(item);
                    }, 500);
                  }
                }}
                onKeyUp={(e) => {
                  if (!isSelectKey(e)) return;
                  e.preventDefault();
                  const hadPending = cwHoldTimerRef.current !== null;
                  clearCwHoldTimer();
                  if (!cwHoldTriggeredRef.current && hadPending) {
                    openEntry();
                  }
                }}
                onBlur={() => {
                  clearCwHoldTimer();
                }}
                onTouchStart={(e) => {
                  const t = e.touches[0];
                  if (!t) return;
                  cwTouchStartRef.current = { x: t.clientX, y: t.clientY };
                  cwHoldTriggeredRef.current = false;
                  clearCwHoldTimer();
                  cwHoldTimerRef.current = window.setTimeout(() => {
                    cwHoldTriggeredRef.current = true;
                    cwHoldTimerRef.current = null;
                    setCwMenuItem(item);
                  }, 550);
                }}
                onTouchMove={(e) => {
                  const start = cwTouchStartRef.current;
                  const t = e.touches[0];
                  if (!start || !t) return;
                  if (Math.abs(t.clientX - start.x) > 10 || Math.abs(t.clientY - start.y) > 10) {
                    clearCwHoldTimer();
                    cwTouchStartRef.current = null;
                  }
                }}
                onTouchEnd={() => {
                  clearCwHoldTimer();
                  cwTouchStartRef.current = null;
                }}
                onTouchCancel={() => {
                  clearCwHoldTimer();
                  cwTouchStartRef.current = null;
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  clearCwHoldTimer();
                  setCwMenuItem(item);
                }}
                className="w-full select-none text-left"
              >
                <div className="relative aspect-video w-full overflow-hidden bg-zinc-900">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={item.title}
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-950 text-zinc-500">
                      <Film className="h-7 w-7" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />
                  {item.season !== undefined && item.episode !== undefined && (
                    <span className="absolute left-2.5 top-2.5 rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-bold text-white">
                      S{String(item.season).padStart(2, '0')}E{String(item.episode).padStart(2, '0')}
                    </span>
                  )}
                  <span className="absolute bottom-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-full accent-bg shadow">
                    <Play className="h-3.5 w-3.5 fill-current" />
                  </span>
                </div>
                <div className={cardScale === 'xs' || cardScale === 'sm' || isTv ? 'p-2' : 'p-3'}>
                  <div className={`truncate font-semibold text-white ${cardScale === 'xs' || cardScale === 'sm' || isTv ? 'text-xs' : 'text-sm'}`}>{item.title}</div>
                  <div className={`mt-0.5 truncate text-zinc-400 ${cardScale === 'xs' || cardScale === 'sm' || isTv ? 'text-[10px]' : 'text-xs'}`}>
                    {item.episodeTitle
                      ? `S${item.season ?? 1}E${item.episode ?? 1} · ${item.episodeTitle}`
                      : `Resume · ${pct}%`}
                  </div>
                  <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      style={{ width: `${pct}%`, backgroundColor: 'var(--accent)' }}
                      className="h-full transition-all"
                    />
                  </div>
                </div>
              </button>
              {!isTv && (
                <div className="absolute right-2 top-2 z-10 flex gap-1.5 opacity-100 transition [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100">
                  <button
                    type="button"
                    data-focusable="true"
                    title="Title Details & Episodes"
                    aria-label={`Title details for ${item.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openTitleDetail(target);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/75 text-zinc-200 backdrop-blur-sm transition hover:bg-black hover:text-white"
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    data-focusable="true"
                    title="Clear from Watch History"
                    aria-label="Clear from Watch History"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeWatchProgress(item.mediaId, item.season, item.episode);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/75 text-zinc-200 backdrop-blur-sm transition hover:border-rose-400/50 hover:bg-rose-600/85 hover:text-white active:bg-rose-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  ) : null;

  const baseOrder = appearance.homeSectionOrder ?? ['hero', 'continue_watching'];
  const searchActive = librarySearchOpen || searchQuery.trim().length > 0;
  const hasSearchQuery = searchQuery.trim().length > 0;
  const showFullBleedTopHero =
    libraryTab === 'discover' &&
    Boolean(heroSectionEl) &&
    !searchActive &&
    activeGenreId === 'all' &&
    baseOrder[0] !== 'continue_watching';

  const orderedContentBlocks: React.ReactNode[] = [];
  if (!searchActive && activeGenreId === 'all') {
    for (const key of baseOrder) {
      if (key === 'hero' && heroSectionEl && !showFullBleedTopHero) {
        orderedContentBlocks.push(heroSectionEl);
      }
      if (key === 'continue_watching' && continueSectionEl) {
        orderedContentBlocks.push(continueSectionEl);
      }
    }
    if (!baseOrder.includes('continue_watching') && continueSectionEl) {
      orderedContentBlocks.push(continueSectionEl);
    }
  } else if (!hasSearchQuery && activeGenreId === 'all' && continueSectionEl) {
    orderedContentBlocks.push(continueSectionEl);
  }

  const activeCategoryObj = activeGenreId !== 'all' ? getGenreCategoryById(activeGenreId) : undefined;

  return (
    <div className="pb-16">
      {/* Floating Glass Search Overlay (opened via Left Rail Search icon or active query) */}
      {searchActive && (
        <div
          className={
            isTv
              ? 'sticky top-4 z-20 mx-auto max-w-2xl pl-[80px] pr-8 pt-4'
              : 'sticky top-14 z-20 mx-auto max-w-2xl px-4 pt-14 sm:px-6 md:top-4 md:pl-[92px] md:pt-4'
          }
        >
          <div className="tv-glass flex items-center gap-2 rounded-full border border-white/20 px-4 py-2.5 shadow-2xl">
            <Search className="h-4 w-4 shrink-0 text-zinc-300" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search movies, series, genres..."
              className="w-full bg-transparent text-sm text-white placeholder:text-zinc-400 focus:outline-none"
            />
            {isSearchingCatalogs && hasSearchQuery && (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-zinc-300" />
            )}
            <button
              type="button"
              aria-label="Close search"
              onClick={() => {
                setSearchQuery('');
                setSearchMediaFilter('all');
                setLibrarySearchOpen(false);
              }}
              className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Full-Bleed Nuvio Hero when Discover Top Hero is active */}
      {showFullBleedTopHero && heroSectionEl}

      <div
        className={
          isTv
            ? `mx-auto max-w-[1600px] space-y-4 pl-[80px] pr-8 ${
                showFullBleedTopHero ? 'pt-3' : searchActive ? 'pt-3' : 'pt-12'
              }`
            : `mx-auto max-w-[1600px] space-y-6 px-4 sm:px-8 md:pl-[92px] md:pr-10 ${
                showFullBleedTopHero ? 'pt-6' : searchActive ? 'pt-4' : 'pt-16'
              }`
        }
      >
        {/* Subtle Library Utility Bar (Search Pill / Genre Quick Action / Customize View) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {showSearchBar && !searchActive ? (
            <button
              type="button"
              data-focusable="true"
              onClick={() => setLibrarySearchOpen(true)}
              className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-zinc-900/75 px-4 py-2 text-xs font-medium text-zinc-300 transition hover:border-white/30 hover:text-white"
            >
              <Search className="h-3.5 w-3.5 text-zinc-400" />
              <span>Search catalogs, genres...</span>
            </button>
          ) : (
            <div />
          )}

          <div className="flex flex-wrap items-center gap-2">
            {isActualKidsProfile ? (
              <div className="inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-500/15 px-3.5 py-1.5 text-xs font-semibold text-sky-200">
                <ShieldAlert className="h-3.5 w-3.5" />
                Kids Profile Safe
              </div>
            ) : (
              <button
                type="button"
                data-focusable="true"
                onClick={() => {
                  setKidsModeOverride(!kidsModeOverride);
                  setActiveGenreId('all');
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition ${
                  kidsModeOverride
                    ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                    : 'border-white/10 bg-zinc-900/80 text-zinc-300 hover:border-white/30 hover:text-white'
                }`}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>Kids Mode: {kidsModeOverride ? 'On' : 'Off'}</span>
              </button>
            )}

            {/* Inline Catalog Resizing right below the Hero */}
            <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-zinc-900/80 p-1">
              <span className="px-2 text-[11px] font-medium text-zinc-400">Size</span>
              {(['xs', 'sm', 'md', 'lg', 'xl'] as CardScale[]).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  data-focusable="true"
                  onClick={() => setAppearance({ ...appearance, cardScale: sz })}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase transition ${
                    cardScale === sz
                      ? 'accent-bg'
                      : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>

            <button
              type="button"
              data-focusable="true"
              onClick={() => setShowQuickCustomize((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition ${
                showQuickCustomize
                  ? 'border-white/40 bg-white/15 text-white'
                  : 'border-white/10 bg-zinc-900/80 text-zinc-300 hover:border-white/30 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Customize View</span>
            </button>
          </div>
        </div>

      {/* Matching Genre Pills when typing a genre in search */}
      {matchingSearchGenres.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-zinc-400">Matching genres:</span>
          {matchingSearchGenres.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => {
                setLibraryTab('discover');
                setActiveGenreId(g.id);
                setGenreMediaFilter('all');
                setSearchQuery('');
                setLibrarySearchOpen(false);
              }}
              className="rounded-full border border-white/20 bg-white/10 px-3 py-1 font-semibold text-white hover:bg-white hover:text-black"
            >
              {g.label}
            </button>
          ))}
        </div>
      )}

      {/* Nuvio-Style Inline Quick Customize Popover */}
      {showQuickCustomize && (
        <div className="tv-panel rounded-2xl p-4 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-white">Library Layout &amp; Scaling</span>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="text-xs font-semibold accent-text hover:underline"
            >
              All Appearance &amp; Category Settings &rarr;
            </button>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <div className="mb-1.5 text-[11px] text-zinc-400">Poster Scale</div>
              <div className="flex gap-1">
                {(['xs', 'sm', 'md', 'lg', 'xl'] as CardScale[]).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setAppearance({ ...appearance, cardScale: sz })}
                    className={`flex-1 rounded-lg py-1.5 font-bold uppercase ${
                      cardScale === sz ? 'accent-bg' : 'bg-white/5 text-zinc-300'
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] text-zinc-400">Layout &amp; Card Style</div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      layoutMode: layoutMode === 'row' ? 'grid' : 'row',
                    })
                  }
                  className="flex-1 rounded-lg bg-white/10 py-1.5 font-semibold text-white"
                >
                  {layoutMode === 'row' ? 'Rows' : 'Grid'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      cardStyle: cardStyle === 'poster' ? 'landscape' : 'poster',
                    })
                  }
                  className="flex-1 rounded-lg bg-white/10 py-1.5 font-semibold text-white"
                >
                  {cardStyle === 'poster' ? 'Poster 2:3' : 'Wide 16:9'}
                </button>
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] text-zinc-400">Hero Source</div>
              <select
                value={appearance.heroSource ?? 'popular_mixed'}
                onChange={(e) =>
                  setAppearance({
                    ...appearance,
                    heroSource: e.target.value as HeroSourceMode,
                  })
                }
                className="w-full rounded-lg border border-white/15 bg-zinc-950 px-2.5 py-1.5 text-white"
              >
                <option value="popular_mixed">Popular Movies &amp; TV</option>
                <option value="popular_movies">Popular Movies</option>
                <option value="popular_series">Popular TV Series</option>
                <option value="watchlist">My Watchlist</option>
                <option value="custom_catalog">Custom Catalog Shelf</option>
              </select>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] text-zinc-400">Hero Cycle Interval</div>
              <select
                value={String(heroCycleSec)}
                onChange={(e) =>
                  setAppearance({ ...appearance, heroCycleSec: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-white/15 bg-zinc-950 px-2.5 py-1.5 text-white"
              >
                <option value="0">Manual Only</option>
                <option value="6">Every 6s</option>
                <option value="8">Every 8s</option>
                <option value="12">Every 12s</option>
                <option value="18">Every 18s</option>
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setAppearance({
                    ...appearance,
                    showForYouShelves: !showForYouShelves,
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold transition ${
                  showForYouShelves
                    ? 'border-white/30 bg-white/15 text-white'
                    : 'border-white/10 bg-white/5 text-zinc-400 hover:text-white'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 accent-text" />
                <span>For You Rows: {showForYouShelves ? 'On' : 'Off'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowTasteModal(true)}
                className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
              >
                Tune Taste
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discover Tab */}
      {libraryTab === 'discover' && hasSearchQuery && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-bold text-white">
                Results for &ldquo;{searchQuery.trim()}&rdquo;
              </h2>
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300">
                {mergedSearchResults.length}
              </span>
              {isSearchingCatalogs && (
                <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Searching...
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'movie', label: 'Movies' },
                  { id: 'series', label: 'TV Series' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  data-focusable="true"
                  onClick={() => setSearchMediaFilter(f.id)}
                  className={`rounded-full px-3 py-1 font-semibold transition ${
                    searchMediaFilter === f.id
                      ? 'bg-white text-black'
                      : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                  }`}
                >
                  {f.label}
                </button>
              ))}
              <button
                type="button"
                data-focusable="true"
                onClick={() => {
                  setSearchQuery('');
                  setSearchMediaFilter('all');
                }}
                className="rounded-full border border-white/15 bg-white/5 px-3 py-1 font-semibold text-zinc-300 hover:bg-white/15 hover:text-white"
              >
                Clear
              </button>
            </div>
          </div>

          {isSearchingCatalogs && mergedSearchResults.length === 0 ? (
            <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-zinc-900/50 p-6 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Searching movies &amp; TV series...</span>
            </div>
          ) : mergedSearchResults.length === 0 ? (
            <div className="tv-panel rounded-3xl p-10 text-center">
              <Search className="mx-auto h-8 w-8 text-zinc-500" />
              <div className="mt-3 text-sm font-semibold text-white">
                No titles found for &ldquo;{searchQuery.trim()}&rdquo;
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                Try a different title, switch the Movies / TV Series filter, or clear search.
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {searchMediaFilter !== 'series' && searchMovieResults.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2.5">
                    <h3 className="text-base font-bold text-white">Movies</h3>
                    <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300">
                      {searchMovieResults.length}
                    </span>
                  </div>
                  <div className={`grid ${gapClass} ${gridColsClass}`}>
                    {searchMovieResults.map((item) => renderMediaCard(item, 'search-movie'))}
                  </div>
                </div>
              )}
              {searchMediaFilter !== 'movie' && searchSeriesResults.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2.5">
                    <h3 className="text-base font-bold text-white">TV Series</h3>
                    <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300">
                      {searchSeriesResults.length}
                    </span>
                  </div>
                  <div className={`grid ${gapClass} ${gridColsClass}`}>
                    {searchSeriesResults.map((item) => renderMediaCard(item, 'search-series'))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {libraryTab === 'discover' && !hasSearchQuery && (
        <>
          {orderedContentBlocks}

          {/* Toggleable Content Filter Categories Bar */}
          {showGenreBar && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div data-tv-row="true" className="flex max-w-full gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setActiveGenreId('all')}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    activeGenreId === 'all'
                      ? 'accent-bg'
                      : 'border border-white/10 bg-zinc-900/70 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  All Catalogs
                </button>
                {enabledGenreList.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    data-focusable="true"
                    onClick={() => {
                      setActiveGenreId(cat.id);
                      setGenreMediaFilter('all');
                    }}
                    className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      activeGenreId === cat.id
                        ? 'accent-bg'
                        : 'border border-white/10 bg-zinc-900/70 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Active Category Showcase */}
          {activeCategoryObj && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-lg font-bold text-white">{activeCategoryObj.label}</h2>
                  {!discoverConfigured && (
                    <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-amber-300">
                      Local Shelf Filter (add TMDB key for full Discover)
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-xs">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'movie', label: 'Movies' },
                      { id: 'series', label: 'TV Series' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setGenreMediaFilter(f.id)}
                      className={`rounded-full px-3 py-1 font-semibold ${
                        genreMediaFilter === f.id
                          ? 'bg-white text-black'
                          : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {loadingDiscover ? (
                <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-zinc-900/50 p-6 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Loading {activeCategoryObj.label} titles...</span>
                </div>
              ) : activeGenreItems.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-zinc-900/50 p-6 text-xs text-zinc-400">
                  No titles matched {activeCategoryObj.label} yet.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className={`grid ${gapClass} ${gridColsClass}`}>
                    {activeGenreItems.map((item) => renderMediaCard(item, `cat-${activeGenreId}`))}
                  </div>
                  {discoverItems.length > 0 && discoverHasMore && (
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={loadingMoreDiscover}
                      onClick={() => void loadMoreDiscoverCategory()}
                      className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
                    >
                      {loadingMoreDiscover ? 'Loading more...' : 'Load more titles'}
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Personalized "For You" Shelves (TMDB Taste Engine + Optional AI Theme Rails) */}
          {activeGenreId === 'all' && showForYouShelves && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Sparkles className="h-4 w-4 accent-text" />
                    <h2 className="text-base font-bold text-white">
                      For {activeProfile?.name || 'You'}
                    </h2>
                    <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-300">
                      {forYouUsedAi ? 'AI + TMDB' : 'TMDB'}
                    </span>
                  </div>
                  {forYouTasteSummary && (
                    <p className="mt-0.5 text-xs text-zinc-400">{forYouTasteSummary}</p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {(tasteProfile.dismissedShelfIds?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => restoreDismissedRecShelves()}
                      className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-zinc-300 transition hover:bg-white/15 hover:text-white"
                    >
                      <span>Restore hidden ({tasteProfile.dismissedShelfIds!.length})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setShowTasteModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 transition hover:bg-white/15 hover:text-white"
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    <span>Tune Taste</span>
                  </button>
                  {forYouInput.seeds.length > 0 && (
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={forYouLoading}
                      onClick={() => {
                        forYouForceNextRef.current = true;
                        setForYouRefreshNonce((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 transition hover:bg-white/15 hover:text-white disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${forYouLoading ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                  )}
                </div>
              </div>

              {!forYouConfigured ? (
                <div className="rounded-2xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                  Add your TMDB API key in Settings → API Keys &amp; Backend to unlock personalized For You rows.
                </div>
              ) : forYouInput.seeds.length === 0 ? (
                <div className="tv-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-gradient-to-r from-white/[0.05] to-transparent p-5">
                  <div className="max-w-xl">
                    <div className="text-sm font-bold text-white">
                      Personalize your Home screen
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">
                      Pick 3–5 favorite movies or TV shows — or start watching — to unlock dynamic &ldquo;Top Picks&rdquo;, &ldquo;Because you watched&rdquo;, and AI-curated theme rows tailored to {activeProfile?.name || 'this profile'}.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setShowTasteModal(true)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full accent-bg px-5 py-2.5 text-xs font-bold shadow"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Pick Favorites</span>
                  </button>
                </div>
              ) : forYouLoading && forYouShelves.length === 0 ? (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin accent-text" />
                    <span>Building personalized recommendations for {activeProfile?.name || 'you'}...</span>
                  </div>
                  <div className={`flex ${gapClass} overflow-x-hidden pb-2`}>
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div
                        key={`fy-skel-${idx}`}
                        className={`shrink-0 animate-pulse rounded-2xl bg-white/[0.05] ${rowCardWidthClass} ${
                          cardStyle === 'landscape' ? 'aspect-video' : 'aspect-[2/3]'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                forYouShelves
                  .filter((shelf) => {
                    const dismissed = tasteProfile.dismissedShelfIds ?? [];
                    return !dismissed.includes(shelf.id) && !dismissed.includes(shelf.title.toLowerCase());
                  })
                  .map((shelf) => {
                  const shelfItems = shelf.items
                    .filter(filterItem)
                    .filter((item) => !dislikedKeySet.has(normalizeTasteKey(item.id)));
                  if (shelfItems.length === 0) return null;
                  return (
                    <section key={`fy-${shelf.id}`} className="tv-shelf space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-semibold text-white">{shelf.title}</h3>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                shelf.source === 'ai'
                                  ? 'border-fuchsia-400/30 bg-fuchsia-500/15 text-fuchsia-200'
                                  : 'border-white/10 bg-white/5 text-zinc-400'
                              }`}
                            >
                              {shelf.source === 'ai' ? 'AI Pick' : 'TMDB'}
                            </span>
                          </div>
                          {shelf.subtitle && (
                            <p className="mt-0.5 text-[11px] text-zinc-400">{shelf.subtitle}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-zinc-500">{shelfItems.length} titles</span>
                          <button
                            type="button"
                            data-focusable="true"
                            aria-label={`Dismiss ${shelf.title}`}
                            title="Dismiss this row"
                            onClick={() => dismissRecShelf(shelf.id)}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-400 transition hover:border-rose-400/40 hover:bg-rose-500/15 hover:text-rose-200"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                      <div
                        data-tv-row={layoutMode === 'row' ? 'true' : undefined}
                        className={
                          layoutMode === 'row'
                            ? `flex ${gapClass} overflow-x-auto pb-3`
                            : `grid ${gapClass} ${gridColsClass}`
                        }
                      >
                        {shelfItems.map((item) =>
                          renderMediaCard(item, `foryou-${shelf.id}`, {
                            onDismiss: () => rateTitle(item, 'dislike'),
                          }),
                        )}
                      </div>
                    </section>
                  );
                })
              )}
            </div>
          )}

          {/* TMDB Popular Movies / TV Shows (extra catalog source beside addons) */}
          {activeGenreId === 'all' &&
            [
              {
                id: 'popular-movies',
                kind: 'movie' as const,
                title: 'Popular Movies',
                items: popularMovies,
                hasMore: popularMoviesHasMore,
              },
              {
                id: 'popular-tv',
                kind: 'series' as const,
                title: 'Popular TV Shows',
                items: popularSeries,
                hasMore: popularSeriesHasMore,
              },
            ]
              .filter((row) => row.items.length > 0)
              .map((row) => {
                const isLoadingMore = loadingMoreCatalogId === `popular-${row.kind}`;
                const filteredItems = row.items.filter(filterItem);
                return (
                  <section key={row.id} className="tv-shelf space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-semibold text-white">{row.title}</h2>
                        <span className="text-xs text-zinc-500">TMDB</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-zinc-500">{filteredItems.length} titles</span>
                        {row.hasMore && (
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={isLoadingMore}
                            onClick={() => void loadMorePopular(row.kind)}
                            className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
                          >
                            {isLoadingMore ? 'Loading...' : 'Load more'}
                          </button>
                        )}
                      </div>
                    </div>
                    <div
                      data-tv-row={layoutMode === 'row' ? 'true' : undefined}
                      className={
                        layoutMode === 'row'
                          ? `flex ${gapClass} overflow-x-auto pb-3`
                          : `grid ${gapClass} ${gridColsClass}`
                      }
                    >
                      {filteredItems.map((item) => renderMediaCard(item, row.id))}
                      {layoutMode === 'row' &&
                        row.hasMore &&
                        renderLoadMoreCard(
                          isLoadingMore,
                          () => void loadMorePopular(row.kind),
                          `${row.id}-more`,
                        )}
                    </div>
                    {layoutMode !== 'row' && row.hasMore && (
                      <button
                        type="button"
                        data-focusable="true"
                        disabled={isLoadingMore}
                        onClick={() => void loadMorePopular(row.kind)}
                        className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
                      >
                        {isLoadingMore ? 'Loading more...' : 'Load more titles'}
                      </button>
                    )}
                  </section>
                );
              })}

          {/* Optional Watchlist Shelf in Discover */}
          {showWatchlistRow && watchlist.length > 0 && activeGenreId === 'all' && (
            <section className="tv-shelf">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-white">Watchlist</h2>
                  <span className="text-xs text-zinc-500">{watchlist.length} saved</span>
                </div>
                <button
                  type="button"
                  onClick={() => setLibraryTab('watchlist')}
                  className="text-xs font-semibold accent-text hover:underline"
                >
                  Filter &amp; Manage &rarr;
                </button>
              </div>
              <div
                data-tv-row={layoutMode === 'row' ? 'true' : undefined}
                className={
                  layoutMode === 'row'
                    ? `flex ${gapClass} overflow-x-auto pb-3`
                    : `grid ${gapClass} ${gridColsClass}`
                }
              >
                {watchlist.filter(filterItem).map((item) => renderMediaCard(item, 'wl-row'))}
              </div>
            </section>
          )}

          {/* Streaming Service Catalog Shelves (TMDB watch providers) */}
          {activeGenreId === 'all' && !isKidsProfile && (
            loadingStreaming && streamingShelves.length === 0 ? (
              <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-zinc-900/40 p-4 text-xs text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading streaming service catalogs...</span>
              </div>
            ) : displayedStreamingShelves.length > 0 ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-white">Streaming Services</h2>
                    <p className="text-[11px] text-zinc-500">
                      Popular movies &amp; series available on your selected services (
                      {streamingServiceRegion})
                    </p>
                  </div>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setActiveTab('settings')}
                    className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    Manage Services
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                  {displayedStreamingShelves.map((shelf) => {
                    const open = isStreamingCatalogOpen(shelf.serviceId);
                    const pinned = alwaysOpenStreamingIds.has(shelf.serviceId);
                    return (
                      <button
                        key={`streaming-tile-${shelf.serviceId}`}
                        type="button"
                        data-focusable="true"
                        onClick={() => toggleStreamingCatalogOpen(shelf.serviceId)}
                        title={pinned ? 'Always open (unpin in Settings)' : open ? 'Hide catalog' : 'Open catalog'}
                        className={`group relative flex h-28 flex-col justify-between overflow-hidden rounded-2xl border p-3.5 text-left transition ${
                          open
                            ? 'border-white/40 bg-white/[0.07]'
                            : 'border-white/10 bg-zinc-950/70 hover:border-white/30 hover:bg-white/5'
                        }`}
                      >
                        <span
                          className="pointer-events-none absolute -bottom-5 -right-1 text-6xl font-black leading-none opacity-10"
                          style={{ color: shelf.color }}
                        >
                          {catalogInitials(shelf.name)}
                        </span>
                        <span className="relative flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: shelf.color }}
                          />
                          {pinned ? 'Pinned' : open ? 'Open' : 'Streaming'}
                        </span>
                        <span className="relative text-sm font-bold leading-tight text-white">
                          {shelf.name}
                        </span>
                        <span className="relative text-[10px] text-zinc-500">
                          {shelf.items.length} titles · {open ? 'Hide' : 'Browse'}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {displayedStreamingShelves
                  .filter((shelf) => isStreamingCatalogOpen(shelf.serviceId))
                  .map((shelf) => {
                    const pinned = alwaysOpenStreamingIds.has(shelf.serviceId);
                    return (
                      <section key={`streaming-open-${shelf.serviceId}`} className="tv-shelf space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <span
                              className="h-3 w-3 rounded-full ring-2 ring-white/10"
                              style={{ backgroundColor: shelf.color }}
                            />
                            <h3 className="text-base font-semibold text-white">{shelf.name}</h3>
                            <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[10px] font-medium text-zinc-300">
                              Streaming Catalog
                            </span>
                            {pinned && (
                              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                                Always open
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-zinc-500">{shelf.items.length} titles</span>
                            {!pinned && (
                              <button
                                type="button"
                                data-focusable="true"
                                onClick={() => toggleStreamingCatalogOpen(shelf.serviceId)}
                                className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                              >
                                Collapse
                              </button>
                            )}
                          </div>
                        </div>
                        {renderCatalogItemsGrouped(shelf.items, `stream-${shelf.serviceId}`, {
                          hasMore: shelf.hasMore,
                          loadingMore: loadingMoreCatalogId === `stream-${shelf.serviceId}`,
                          onLoadMore: () =>
                            void loadStreamingCatalogPages(
                              shelf.serviceId,
                              (streamingMorePages[shelf.serviceId] ?? 1) + 1,
                            ),
                        })}
                        {shelf.hasMore && (
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={loadingMoreCatalogId === `stream-${shelf.serviceId}`}
                            onClick={() =>
                              void loadStreamingCatalogPages(
                                shelf.serviceId,
                                (streamingMorePages[shelf.serviceId] ?? 1) + 1,
                              )
                            }
                            className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
                          >
                            {loadingMoreCatalogId === `stream-${shelf.serviceId}`
                              ? 'Loading more...'
                              : 'Load more titles'}
                          </button>
                        )}
                      </section>
                    );
                  })}
              </div>
            ) : null
          )}

          {/* Studio Catalog Shelves (TMDB companies/networks) */}
          {activeGenreId === 'all' && (
            loadingStudios && studioShelves.length === 0 ? (
              <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-zinc-900/40 p-4 text-xs text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading studio catalogs...</span>
              </div>
            ) : displayedStudioShelves.length > 0 ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-white">Studios</h2>
                    <p className="text-[11px] text-zinc-500">
                      Popular films &amp; series from Marvel, DC, Studio Ghibli and more
                    </p>
                  </div>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setActiveTab('settings')}
                    className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    Manage Studios
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {displayedStudioShelves.map((shelf) => {
                    const open = isStudioCatalogOpen(shelf.studioId);
                    const pinned = alwaysOpenStudioIds.has(shelf.studioId);
                    return (
                      <button
                        key={`studio-tile-${shelf.studioId}`}
                        type="button"
                        data-focusable="true"
                        onClick={() => toggleStudioCatalogOpen(shelf.studioId)}
                        title={pinned ? 'Always open (unpin in Settings)' : open ? 'Hide catalog' : 'Open catalog'}
                        className={`group relative flex h-28 flex-col justify-between overflow-hidden rounded-2xl border p-3.5 text-left transition ${
                          open
                            ? 'border-white/40 bg-white/[0.07]'
                            : 'border-white/10 bg-zinc-950/70 hover:border-white/30 hover:bg-white/5'
                        }`}
                      >
                        <span
                          className="pointer-events-none absolute -bottom-5 -right-1 text-6xl font-black leading-none opacity-10"
                          style={{ color: shelf.color }}
                        >
                          {catalogInitials(shelf.name)}
                        </span>
                        <span className="relative flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: shelf.color }}
                          />
                          {pinned ? 'Pinned' : open ? 'Open' : 'Studio'}
                        </span>
                        <span className="relative text-sm font-bold leading-tight text-white">
                          {shelf.name}
                        </span>
                        <span className="relative text-[10px] text-zinc-500">
                          {shelf.items.length} titles · {open ? 'Hide' : 'Browse'}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {displayedStudioShelves
                  .filter((shelf) => isStudioCatalogOpen(shelf.studioId))
                  .map((shelf) => {
                    const pinned = alwaysOpenStudioIds.has(shelf.studioId);
                    return (
                      <section key={`studio-open-${shelf.studioId}`} className="tv-shelf space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <span
                              className="h-3 w-3 rounded-full ring-2 ring-white/10"
                              style={{ backgroundColor: shelf.color }}
                            />
                            <h3 className="text-base font-semibold text-white">{shelf.name}</h3>
                            <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[10px] font-medium text-zinc-300">
                              Studio Catalog
                            </span>
                            {pinned && (
                              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                                Always open
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-zinc-500">{shelf.items.length} titles</span>
                            {!pinned && (
                              <button
                                type="button"
                                data-focusable="true"
                                onClick={() => toggleStudioCatalogOpen(shelf.studioId)}
                                className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                              >
                                Collapse
                              </button>
                            )}
                          </div>
                        </div>
                        {renderCatalogItemsGrouped(shelf.items, `studio-${shelf.studioId}`, {
                          hasMore: shelf.hasMore,
                          loadingMore: loadingMoreCatalogId === `studio-${shelf.studioId}`,
                          onLoadMore: () =>
                            void loadStudioCatalogPages(
                              shelf.studioId,
                              (studioMorePages[shelf.studioId] ?? 1) + 1,
                            ),
                        })}
                        {shelf.hasMore && (
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={loadingMoreCatalogId === `studio-${shelf.studioId}`}
                            onClick={() =>
                              void loadStudioCatalogPages(
                                shelf.studioId,
                                (studioMorePages[shelf.studioId] ?? 1) + 1,
                              )
                            }
                            className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
                          >
                            {loadingMoreCatalogId === `studio-${shelf.studioId}`
                              ? 'Loading more...'
                              : 'Load more titles'}
                          </button>
                        )}
                      </section>
                    );
                  })}
              </div>
            ) : null
          )}

          {/* Live Multi-Addon & Kids Catalog Shelves */}
          {activeGenreId === 'all' &&
            visibleShelves.map((shelf) => {
              const isKids = Boolean(shelf.isKidsShelf);
              const loadKey = isKids ? `kids-${shelf.key}` : `addon-${shelf.key}`;
              const isLoadingMore = loadingMoreCatalogId === loadKey;
              const canLoadMore = Boolean(
                shelf.hasMore && (isKids || (shelf.manifestUrl && shelf.catalogId)),
              );
              const handleLoadMore = () => {
                if (isKids) void loadMoreKidsShelf(shelf.key);
                else void loadMoreAddonShelf(shelf.key);
              };
              return (
                <section key={shelf.key} className="tv-shelf space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-base font-semibold text-white">{shelf.title}</h2>
                      <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-medium text-zinc-300">
                        {shelf.addonName}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-zinc-500">{shelf.items.length} titles</span>
                      {canLoadMore && (
                        <button
                          type="button"
                          data-focusable="true"
                          disabled={isLoadingMore}
                          onClick={handleLoadMore}
                          className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
                        >
                          {isLoadingMore ? 'Loading...' : 'Load more'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    data-tv-row={layoutMode === 'row' ? 'true' : undefined}
                    className={
                      layoutMode === 'row'
                        ? `flex ${gapClass} overflow-x-auto pb-3`
                        : `grid ${gapClass} ${gridColsClass}`
                    }
                  >
                    {shelf.items.map((item) => renderMediaCard(item, shelf.key))}
                    {layoutMode === 'row' &&
                      canLoadMore &&
                      renderLoadMoreCard(isLoadingMore, handleLoadMore, `${shelf.key}-more`)}
                  </div>
                  {layoutMode !== 'row' && canLoadMore && (
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={isLoadingMore}
                      onClick={handleLoadMore}
                      className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
                    >
                      {isLoadingMore ? 'Loading more...' : 'Load more titles'}
                    </button>
                  )}
                </section>
              );
            })}
        </>
      )}

      {/* Dedicated Filterable Watchlist View */}
      {libraryTab === 'watchlist' && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-white">Watchlist</h1>
              <p className="text-xs text-zinc-400">
                Filter your saved Movies &amp; TV Series ({filteredWatchlist.length} shown)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {filteredWatchlist.length > 0 && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    const pick =
                      filteredWatchlist[Math.floor(Math.random() * filteredWatchlist.length)];
                    if (pick) openTitleDetail(pick);
                  }}
                  className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
                >
                  🎲 Pick something
                </button>
              )}
              {watchedIds.length > 0 && watchlist.some((w) => watchedIds.includes(w.id)) && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    for (const item of watchlist) {
                      if (watchedIds.includes(item.id)) toggleWatchlist(item);
                    }
                  }}
                  className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
                >
                  Remove watched
                </button>
              )}
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'movie', label: 'Movies' },
                    { id: 'series', label: 'TV Series' },
                    { id: 'unwatched', label: 'Unwatched' },
                    { id: 'watched', label: 'Watched' },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    data-focusable="true"
                    onClick={() => setWlTypeFilter(chip.id)}
                    className={`rounded-full px-3.5 py-1.5 font-semibold transition ${
                      wlTypeFilter === chip.id
                        ? 'accent-bg'
                        : 'border border-white/10 bg-zinc-900/80 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <select
                value={wlSort}
                onChange={(e) =>
                  setWlSort(e.target.value as 'recent' | 'alpha' | 'rating' | 'newest')
                }
                aria-label="Sort watchlist"
                className="rounded-full border border-white/15 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200"
              >
                <option value="recent">Recently Added</option>
                <option value="alpha">Title (A–Z)</option>
                <option value="rating">Highest Rated</option>
                <option value="newest">Newest Year</option>
              </select>
            </div>
          </div>

          {filteredWatchlist.length === 0 ? (
            <div className="tv-panel rounded-3xl p-10 text-center">
              <Bookmark className="mx-auto h-8 w-8 text-zinc-500" />
              <div className="mt-3 text-sm font-semibold text-white">
                {watchlist.length === 0
                  ? 'Your Watchlist is empty'
                  : 'No titles match this Watchlist filter'}
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                Click the bookmark icon on any Movie or TV Series to save it here.
              </p>
            </div>
          ) : (
            <div className={`grid ${gapClass} ${gridColsClass}`}>
              {filteredWatchlist.map((item) => renderMediaCard(item, 'wl-grid'))}
            </div>
          )}
        </section>
      )}

      {/* Autoplay Stream Connecting Overlay */}
      {resolvingPlaybackMsg && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
          <div className="tv-glass flex w-full max-w-sm flex-col items-center gap-2.5 rounded-3xl border border-white/15 px-7 py-6 text-center shadow-2xl">
            <Loader2 className="h-8 w-8 animate-spin accent-text" />
            <div className="text-sm font-bold text-white">Connecting Stream</div>
            <div className="text-xs text-zinc-300">{resolvingPlaybackMsg}</div>
          </div>
        </div>
      )}

      {/* Taste Tuner Modal */}
      <TasteTunerModal
        open={showTasteModal}
        onClose={() => setShowTasteModal(false)}
        profileName={activeProfile?.name || 'You'}
        isKidsProfile={isKidsProfile}
        tasteProfile={tasteProfile ?? { seedFavorites: [], ratings: {}, likedTitles: [] }}
        suggestedStarters={
          isKidsProfile
            ? kidsShelves.flatMap((s) => s.items)
            : [...popularMovies, ...popularSeries]
        }
        enableAiRows={enableAiForYouRows}
        onToggleAiRows={(enabled) =>
          setAppearance({ ...appearance, enableAiForYouRows: enabled })
        }
        onToggleSeed={(seed) => toggleTasteSeed(seed)}
        onClearRating={(id) =>
          rateTitle({ id, type: 'movie', name: id }, null)
        }
        onApplyAndRefresh={() => {
          forYouForceNextRef.current = true;
          setForYouRefreshNonce((n) => n + 1);
        }}
      />

      {/* Continue Watching Hold / Action Modal (Android TV D-pad + Mobile Touch + Desktop) */}
      {cwMenuItem && (() => {
        const menuTarget = resolveWatchTargetMeta(cwMenuItem);
        const menuPct =
          cwMenuItem.durationSec > 0
            ? Math.min(100, Math.round((cwMenuItem.positionSec / cwMenuItem.durationSec) * 100))
            : 15;
        const menuThumb = cwMenuItem.backdrop || cwMenuItem.poster;
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Continue Watching options for ${cwMenuItem.title}`}
            onClick={() => setCwMenuItem(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="tv-glass w-full max-w-md overflow-hidden rounded-3xl border border-white/15 shadow-2xl"
            >
              <div className="flex items-center gap-3.5 border-b border-white/10 p-4">
                <div className="relative h-16 w-28 shrink-0 overflow-hidden rounded-xl bg-zinc-900">
                  {menuThumb ? (
                    <img
                      src={menuThumb}
                      alt={cwMenuItem.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-500">
                      <Film className="h-6 w-6" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-base font-bold text-white">{cwMenuItem.title}</h3>
                  <p className="mt-0.5 truncate text-xs text-zinc-400">
                    {cwMenuItem.season !== undefined && cwMenuItem.episode !== undefined
                      ? `S${String(cwMenuItem.season).padStart(2, '0')}E${String(cwMenuItem.episode).padStart(2, '0')}${cwMenuItem.episodeTitle ? ` · ${cwMenuItem.episodeTitle}` : ''}`
                      : `Resume · ${menuPct}%`}
                  </p>
                </div>
              </div>

              <div className="space-y-2 p-4">
                <button
                  ref={cwMenuPrimaryRef}
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    removeWatchProgress(cwMenuItem.mediaId, cwMenuItem.season, cwMenuItem.episode);
                    setCwMenuItem(null);
                  }}
                  className="flex w-full items-center gap-3 rounded-2xl border border-rose-400/40 bg-rose-600/90 px-4 py-3 text-left text-sm font-bold text-white shadow transition hover:bg-rose-500"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  <span>Clear from Watch History</span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    const entry = cwMenuItem;
                    setCwMenuItem(null);
                    void handlePlayTitle(menuTarget, undefined, 0, entry);
                  }}
                  className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/10 px-4 py-3 text-left text-sm font-semibold text-white transition hover:bg-white/20"
                >
                  <Play className="h-4 w-4 shrink-0 fill-current" />
                  <span>Resume Playback</span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    setCwMenuItem(null);
                    openTitleDetail(menuTarget);
                  }}
                  className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-left text-sm font-semibold text-zinc-100 transition hover:bg-white/15"
                >
                  <Info className="h-4 w-4 shrink-0" />
                  <span>Title Details &amp; Episodes</span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setCwMenuItem(null)}
                  className="flex w-full items-center justify-center rounded-2xl border border-white/10 bg-transparent px-4 py-2.5 text-sm font-semibold text-zinc-300 transition hover:bg-white/10 hover:text-white"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      </div>
    </div>
  );
};
