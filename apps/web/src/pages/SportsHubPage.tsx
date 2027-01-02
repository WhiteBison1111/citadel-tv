import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Film, History, LayoutGrid, Loader2, Maximize2, Play, Radio, RefreshCw, Search, Star, Trophy, Tv, Wifi } from 'lucide-react';
import {
  MAX_APPROVED_SPORTS_STREAMS,
  SPORT_CATEGORIES,
  SPORT_LEAGUES,
  SPORTS_ADDON_PRESETS,
  findSportLeagueByKey,
  getSportCategory,
  getSportsProviderReliabilityBonus,
  rankAndTrimSportsStreams,
  sportLeagueKey,
  type M3UChannel,
  type MatchedSportStream,
  type ScannedSportsAddonSummary,
  type SportKey,
  type SportLeague,
  type SportMatch,
  type SportMatchSummary,
  type SportsAddonCatalogGroup,
  type SportsAddonPreset,
  type StreamProbeResult,
  type StremioMetaPreview,
  type StremioVideoEpisode,
  isBlockedDrmOrDashStream,
} from '@normandy/shared';
import { useAppStore, type ReplaySportSortMode } from '../store/useAppStore';
import {
  DEMO_SPORTS_LEAGUES,
  DEMO_SPORTS_MATCHES,
  DEMO_SPORT_STREAMS,
} from '../lib/mockData';
import {
  fetchAddonManifest,
  fetchAddonMeta,
  fetchMatchedSportStreams,
  fetchPublicLiveTvChannels,
  fetchRecommendedSportsAddons,
  fetchSportMatchSummary,
  fetchSportsAddonCatalogs,
  fetchSportsAddonItemStreams,
  fetchSportsScoreboard,
  probeSportsStreams,
} from '../lib/api';
import {
  findInstalledSportsPreset,
  installSportsAddonPreset,
} from '../lib/sportsAddonPresets';
import { mountSinglePlayer, stopActivePlayer, syncActivePlayerToLiveEdge } from '../lib/playerBridge';
import { SportsPitchStats } from '../components/SportsPitchStats';
import { SportsMatchModal, type ModalTab } from '../components/SportsMatchModal';
import { SportsMultiView } from '../components/SportsMultiView';

type CenterPanelTab = 'stats' | 'boxscore' | 'lineups' | 'events' | 'table';
type SportsViewMode = 'scoreboard' | 'addons' | 'replays';

function fallbackLeaguesForSport(sport: SportKey): SportLeague[] {
  return SPORT_LEAGUES[sport].map((def) => ({
    id: def.slug,
    sport,
    name: def.name,
    slug: def.slug,
    liveCount: 0,
    totalCount: 0,
  }));
}

const REPLAY_SPORT_LABELS: Record<string, string> = {
  american_football: 'American Football',
  soccer: 'Soccer',
  motorsport: 'Motorsport',
  basketball: 'Basketball',
  baseball: 'Baseball',
  rugby: 'Rugby',
  tennis: 'Tennis',
  hockey: 'Hockey',
  mma: 'MMA',
  boxing: 'Boxing',
  wrestling: 'Wrestling',
  golf: 'Golf',
  cricket: 'Cricket',
  darts: 'Darts',
  volleyball: 'Volleyball',
  snooker: 'Snooker',
  college: 'College Sports',
  all: 'All Sports',
};

function detectReplaySportKey(text: string): string {
  const t = text.toLowerCase();
  if (/american[\s._-]*football|\bnfl\b|college football/.test(t)) return 'american_football';
  if (/\bsoccer\b|\bfootball\b|premier league|champions league|la liga|serie a|bundesliga/.test(t)) {
    return 'soccer';
  }
  if (/motorsport|\bmotor\b|racing|\bf1\b|formula[\s._-]?1|nascar|motogp|indycar/.test(t)) {
    return 'motorsport';
  }
  if (/basketball|\bnba\b|\bwnba\b/.test(t)) return 'basketball';
  if (/baseball|\bmlb\b/.test(t)) return 'baseball';
  if (/rugby|\bnrl\b/.test(t)) return 'rugby';
  if (/tennis|\batp\b|\bwta\b/.test(t)) return 'tennis';
  if (/hockey|\bnhl\b/.test(t)) return 'hockey';
  if (/\bmma\b|\bufc\b|combat/.test(t)) return 'mma';
  if (/boxing/.test(t)) return 'boxing';
  if (/wrestling|\bwwe\b|\baew\b/.test(t)) return 'wrestling';
  if (/golf|\bpga\b/.test(t)) return 'golf';
  if (/cricket|\bipl\b/.test(t)) return 'cricket';
  if (/darts/.test(t)) return 'darts';
  if (/volleyball/.test(t)) return 'volleyball';
  if (/snooker/.test(t)) return 'snooker';
  if (/college/.test(t)) return 'college';
  if (/\ball sports\b|\ball replays\b/.test(t)) return 'all';
  return '';
}

function replaySportLabel(key: string, fallback: string): string {
  return REPLAY_SPORT_LABELS[key] ?? fallback;
}

function getReplayGroupTitle(group: SportsAddonCatalogGroup): string {
  if (group.isReplay && !/replay|highlight|recap/i.test(group.catalogName)) {
    return `${group.catalogName} Replays`;
  }
  return group.catalogName;
}

function sortReplaySports<T>(
  entries: T[],
  options: {
    favorites: string[];
    mode: ReplaySportSortMode;
    getKey: (entry: T) => string;
    getName: (entry: T) => string;
  },
): T[] {
  if (options.mode === 'default') return entries;
  const indexed = entries.map((entry, idx) => {
    const key = options.getKey(entry);
    return {
      entry,
      idx,
      key,
      name: options.getName(entry),
      favIndex: key ? options.favorites.indexOf(key) : -1,
    };
  });
  indexed.sort((a, b) => {
    if (options.mode === 'favorites') {
      const aFav = a.favIndex >= 0;
      const bFav = b.favIndex >= 0;
      if (aFav !== bFav) return aFav ? -1 : 1;
      if (aFav && bFav && a.favIndex !== b.favIndex) return a.favIndex - b.favIndex;
      return a.idx - b.idx;
    }
    const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    if (cmp !== 0) return options.mode === 'az' ? cmp : -cmp;
    return a.idx - b.idx;
  });
  return indexed.map((item) => item.entry);
}

export const SportsHubPage: React.FC = () => {
  const {
    addons,
    setAddons,
    updateAddonManifest,
    byoChannels,
    includeFtaFallback,
    titleOptimizer,
    autoProxyWebStreams,
    startPlayback,
    activePlayback,
    setActiveTab,
    favoriteSports,
    favoriteLeagues,
    toggleFavoriteSport,
    toggleFavoriteLeague,
    favoriteReplaySports,
    replaySportSort,
    toggleFavoriteReplaySport,
    setReplaySportSort,
    includePublicLiveTv,
    enabledPublicLivePresets,
  } = useAppStore();

  const [viewMode, setViewMode] = useState<SportsViewMode>('scoreboard');
  const [initialSelection] = useState<{ sport: SportKey; leagueId: string }>(() => {
    let saved: { sport?: SportKey; leagueId?: string } | null = null;
    try {
      const raw = window.localStorage.getItem('citadel:sports-last-selection');
      if (raw) saved = JSON.parse(raw) as { sport?: SportKey; leagueId?: string };
    } catch {
      saved = null;
    }
    const validSport = (s?: string): s is SportKey =>
      Boolean(s && SPORT_CATEGORIES.some((c) => c.key === s));

    // 1. If the user's last selection matches a favorited league, open straight back on it
    if (saved && validSport(saved.sport) && saved.leagueId && saved.leagueId !== 'all') {
      const savedKey = sportLeagueKey(saved.sport, saved.leagueId);
      if (favoriteLeagues.includes(savedKey)) {
        return { sport: saved.sport, leagueId: saved.leagueId };
      }
    }
    // 2. Otherwise default to their first favorited league (e.g. Football -> NFL)
    for (const favKey of favoriteLeagues) {
      const found = findSportLeagueByKey(favKey);
      if (found) return { sport: found.sport, leagueId: found.slug };
    }
    // 3. Otherwise favorited sport (keeping last league if compatible)
    if (favoriteSports.length > 0 && validSport(favoriteSports[0])) {
      const favSport = favoriteSports[0];
      return {
        sport: favSport,
        leagueId: saved?.sport === favSport && saved.leagueId ? saved.leagueId : 'all',
      };
    }
    // 4. Otherwise last visited sport/league, else soccer/all
    if (saved && validSport(saved.sport)) {
      return { sport: saved.sport, leagueId: saved.leagueId || 'all' };
    }
    return { sport: 'soccer', leagueId: 'all' };
  });
  const [sport, setSport] = useState<SportKey>(initialSelection.sport);
  const [leagueSearch, setLeagueSearch] = useState('');
  const [selectedLeagueId, setSelectedLeagueId] = useState<string>(initialSelection.leagueId);
  const [onlyLive, setOnlyLive] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [loadingScoreboard, setLoadingScoreboard] = useState(false);

  const [leagues, setLeagues] = useState<SportLeague[]>(DEMO_SPORTS_LEAGUES);
  const [matches, setMatches] = useState<SportMatch[]>(DEMO_SPORTS_MATCHES);
  const [selectedMatchId, setSelectedMatchId] = useState<string>(DEMO_SPORTS_MATCHES[0]?.id ?? '');
  const [centerTab, setCenterTab] = useState<CenterPanelTab>('stats');
  const [activeMatchSummary, setActiveMatchSummary] = useState<SportMatchSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [standingsView, setStandingsView] = useState<'divisions' | 'overall'>('divisions');
  const [inlinePlayFilter, setInlinePlayFilter] = useState<'all' | 'scoring'>('all');
  const [inlineBoxSide, setInlineBoxSide] = useState<'away' | 'home'>('away');
  const [modalInitialTab, setModalInitialTab] = useState<ModalTab>('stats');
  const [syncingLivePreview, setSyncingLivePreview] = useState(false);
  const [matchedStreams, setMatchedStreams] = useState<MatchedSportStream[]>(DEMO_SPORT_STREAMS);
  const [streamHealth, setStreamHealth] = useState<Record<string, StreamProbeResult>>({});
  const [probingStreams, setProbingStreams] = useState(false);
  const [hideDeadStreams, setHideDeadStreams] = useState(true);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [scannedAddons, setScannedAddons] = useState<ScannedSportsAddonSummary[]>([]);
  const [previewStream, setPreviewStream] = useState<MatchedSportStream | null>(
    DEMO_SPORT_STREAMS[0],
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [multiViewStreams, setMultiViewStreams] = useState<MatchedSportStream[]>([]);
  const [multiViewOpen, setMultiViewOpen] = useState(false);

  // Live Addons & Channels Browser State
  const [addonGroups, setAddonGroups] = useState<SportsAddonCatalogGroup[]>([]);
  const [addonSearch, setAddonSearch] = useState('');
  const [replaySearch, setReplaySearch] = useState('');
  const [loadingAddonCatalogs, setLoadingAddonCatalogs] = useState(false);
  const [iptvSportsChannels, setIptvSportsChannels] = useState<M3UChannel[]>([]);
  const [loadingIptvSports, setLoadingIptvSports] = useState(false);
  const [iptvSportsError, setIptvSportsError] = useState<string | null>(null);
  const [resolvingAddonItemId, setResolvingAddonItemId] = useState<string | null>(null);
  const [addonStreamNotice, setAddonStreamNotice] = useState<string | null>(null);
  const [selectedAddonCollection, setSelectedAddonCollection] = useState<{
    group: SportsAddonCatalogGroup;
    item: StremioMetaPreview;
    videos: StremioVideoEpisode[];
  } | null>(null);
  const [collectionSearch, setCollectionSearch] = useState('');
  const [collectionLimit, setCollectionLimit] = useState(60);
  const [youtubeReplay, setYoutubeReplay] = useState<{
    ytId: string;
    title: string;
    poster?: string;
    externalUrl?: string;
  } | null>(null);
  const [recommendedSportsAddons, setRecommendedSportsAddons] =
    useState<SportsAddonPreset[]>(SPORTS_ADDON_PRESETS);
  const [installingPresetId, setInstallingPresetId] = useState<string | null>(null);
  const [presetNotice, setPresetNotice] = useState<string | null>(null);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchRecommendedSportsAddons()
      .then((res) => {
        if (!cancelled && Array.isArray(res.addons) && res.addons.length > 0) {
          setRecommendedSportsAddons(res.addons);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const hasConfiguredSportsSources =
    addons.some((a) => a.enabled && (a.kind === 'sports' || a.kind === 'nuvio' || a.kind === 'stremio')) ||
    byoChannels.length > 0;

  // Hydrate missing addon manifests so sports catalogs are discovered automatically
  useEffect(() => {
    const missing = addons.filter((a) => a.enabled && !a.manifest && a.manifestUrl);
    if (missing.length === 0) return;
    let cancelled = false;
    void Promise.allSettled(
      missing.map(async (a) => {
        const m = await fetchAddonManifest(a.manifestUrl);
        if (!cancelled) updateAddonManifest(a.id, m);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [addons.length]);

  // Remember the active sport & league across visits/reloads
  useEffect(() => {
    try {
      window.localStorage.setItem(
        'citadel:sports-last-selection',
        JSON.stringify({ sport, leagueId: selectedLeagueId }),
      );
    } catch {
      // ignore storage errors
    }
  }, [sport, selectedLeagueId]);

  // Fetch live scoreboard from ESPN via Worker. Always replace state even when a
  // sport is off-season so stale scores from the previous sport never leak through.
  useEffect(() => {
    let cancelled = false;
    setLoadingScoreboard(true);
    setMatches([]);
    setSelectedMatchId('');
    const load = async () => {
      try {
        const res = await fetchSportsScoreboard(sport, selectedLeagueId);
        if (cancelled) return;
        setLeagues(res.leagues.length > 0 ? res.leagues : fallbackLeaguesForSport(sport));
        setMatches(res.matches);
        setSelectedMatchId(res.matches[0]?.id ?? '');
      } catch {
        if (cancelled) return;
        const demoMatches = DEMO_SPORTS_MATCHES.filter((m) => m.sport === sport);
        const demoLeagues = DEMO_SPORTS_LEAGUES.filter((l) => l.sport === sport);
        setLeagues(
          demoLeagues.length > 0 ? demoLeagues : fallbackLeaguesForSport(sport),
        );
        setMatches(demoMatches);
        setSelectedMatchId(demoMatches[0]?.id ?? '');
      } finally {
        if (!cancelled) setLoadingScoreboard(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [sport, selectedLeagueId]);

  const orderedSports = useMemo(() => {
    return [...SPORT_CATEGORIES].sort((a, b) => {
      const aFav = favoriteSports.includes(a.key) ? 0 : 1;
      const bFav = favoriteSports.includes(b.key) ? 0 : 1;
      return aFav - bFav;
    });
  }, [favoriteSports]);

  const filteredLeagues = useMemo(() => {
    const q = leagueSearch.trim().toLowerCase();
    return leagues.filter((l) => {
      if (q && !l.name.toLowerCase().includes(q)) return false;
      if (favoritesOnly && !favoriteLeagues.includes(sportLeagueKey(l.sport, l.slug))) {
        return false;
      }
      return true;
    });
  }, [leagues, leagueSearch, favoritesOnly, favoriteLeagues]);

  const visibleMatches = useMemo(() => {
    return matches.filter((m) => {
      if (onlyLive && m.status !== 'live') return false;
      if (selectedLeagueId !== 'all' && m.leagueId !== selectedLeagueId) return false;
      return true;
    });
  }, [matches, onlyLive, selectedLeagueId]);

  const activeMatch =
    visibleMatches.find((m) => m.id === selectedMatchId) ?? visibleMatches[0] ?? null;

  // Fetch real multi-sport ESPN match summary (boxscore, periods, leaders, roster, events)
  useEffect(() => {
    if (!activeMatch || activeMatch.id.startsWith('demo-') || activeMatch.id.startsWith('m-')) {
      setActiveMatchSummary(null);
      setLoadingSummary(false);
      return;
    }
    let cancelled = false;
    setLoadingSummary(true);
    setActiveMatchSummary(null);
    void fetchSportMatchSummary(activeMatch.sport, activeMatch.leagueId, activeMatch.id)
      .then((res) => {
        if (!cancelled) setActiveMatchSummary(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingSummary(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeMatch?.id, activeMatch?.sport, activeMatch?.leagueId]);

  const selectSportCategory = (nextSport: SportKey) => {
    setSport(nextSport);
    setSelectedLeagueId('all');
    setOnlyLive(false);
    setModalOpen(false);
  };

  // Run dual-adapter stream matcher whenever activeMatch changes
  useEffect(() => {
    if (!activeMatch) {
      setMatchedStreams([]);
      setPreviewStream(null);
      return;
    }
    let cancelled = false;

    const loadStreams = async () => {
      try {
        const res = await fetchMatchedSportStreams({
          match: activeMatch,
          addons,
          byoChannels,
          includeFallback: includeFtaFallback,
          optimizerConfig: titleOptimizer,
        });
        if (!cancelled) {
          setScannedAddons(res.scannedAddons);
          if (res.streams.length > 0) {
            setMatchedStreams(res.streams);
            setPreviewStream(res.streams[0]);
            return;
          }
          if (hasConfiguredSportsSources) {
            setMatchedStreams([]);
            setPreviewStream(null);
            return;
          }
        }
      } catch {
        // Fallback below only when no real sources or worker offline
      }
      if (!cancelled) {
        if (hasConfiguredSportsSources) {
          setMatchedStreams([]);
          setPreviewStream(null);
        } else {
          setMatchedStreams(DEMO_SPORT_STREAMS);
          setPreviewStream(DEMO_SPORT_STREAMS[0]);
        }
      }
    };

    void loadStreams();
    return () => {
      cancelled = true;
    };
  }, [activeMatch?.id, addons, byoChannels, includeFtaFallback, titleOptimizer, hasConfiguredSportsSources]);

  const probeCandidateBatch = async (streamsToProbe: MatchedSportStream[], force = false) => {
    if (streamsToProbe.length === 0) return;
    // Prioritize reliable providers (Nebula Sports -> Sports Streams -> other -> Nuvio) before round-robin bucketing
    // so reliable streams are always probed first even when one addon returns 100+ links.
    const prioritized = [...streamsToProbe].sort(
      (a, b) =>
        getSportsProviderReliabilityBonus(b.sourceName, b.sourceKind) -
        getSportsProviderReliabilityBonus(a.sourceName, a.sourceKind),
    );
    const buckets = new Map<string, string[]>();
    for (const st of prioritized) {
      if (!st.url || !/^https?:\/\//i.test(st.url)) continue;
      let host = 'other';
      try {
        host = new URL(st.url).hostname.toLowerCase();
      } catch {
        host = 'other';
      }
      const key = `${st.sourceName}|${host}`;
      const list = buckets.get(key) ?? [];
      list.push(st.url);
      buckets.set(key, list);
    }
    const picked: string[] = [];
    let round = 0;
    while (picked.length < 64) {
      let addedAny = false;
      for (const list of buckets.values()) {
        if (round < list.length && picked.length < 64) {
          picked.push(list[round]);
          addedAny = true;
        }
      }
      if (!addedAny) break;
      round++;
    }
    if (picked.length === 0) return;

    setProbingStreams(true);
    try {
      const chunks: string[][] = [];
      for (let i = 0; i < picked.length; i += 24) {
        chunks.push(picked.slice(i, i + 24));
      }
      const chunkResults = await Promise.all(
        chunks.map((chunk) => probeSportsStreams(chunk, { force })),
      );
      const results = chunkResults.flat();
      const next: Record<string, StreamProbeResult> = {};
      const SHARED_PROXY_HOSTS = new Set([
        'nuviosports.xyz',
        'sports.nebulapro.xyz',
        'sports.highfly.to',
        'addon.plavio.site',
      ]);
      const hostStats = new Map<
        string,
        { ok: number; hardDead: number; reason?: string; code?: number }
      >();
      for (const r of results) {
        next[r.url] = r;
        try {
          const h = new URL(r.url).hostname.toLowerCase();
          const cur = hostStats.get(h) ?? { ok: 0, hardDead: 0 };
          if (r.status === 'ok') cur.ok++;
          else if (
            r.status === 'blocked' ||
            r.reason === 'Unreachable' ||
            r.reason === 'Timeout'
          ) {
            cur.hardDead++;
            if (!cur.reason) cur.reason = r.reason;
            if (!cur.code) cur.code = r.httpCode;
          }
          hostStats.set(h, cur);
        } catch {
          // ignore
        }
      }
      // Infer failing status only on non-shared hosts where >= 4 hard transport failures occurred and 0 passed.
      for (const st of streamsToProbe) {
        if (!st.url || next[st.url]) continue;
        try {
          const h = new URL(st.url).hostname.toLowerCase();
          if (SHARED_PROXY_HOSTS.has(h)) continue;
          const hs = hostStats.get(h);
          if (hs && hs.ok === 0 && hs.hardDead >= 4) {
            next[st.url] = {
              url: st.url,
              status: 'dead',
              httpCode: hs.code,
              reason: hs.reason ? `Host failing (${hs.reason})` : 'Host failing',
              inferred: true,
            };
          }
        } catch {
          // ignore
        }
      }
      setStreamHealth((prev) => ({ ...prev, ...next }));
      // If current preview stream is confirmed non-working, jump to the highest-quality, lowest-latency verified stream
      const mergedHealth = { ...streamHealth, ...next };
      const firstOk = rankAndTrimSportsStreams(streamsToProbe, mergedHealth, {
        maxApproved: MAX_APPROVED_SPORTS_STREAMS,
      }).approved.find((s) => mergedHealth[s.url]?.status === 'ok');
      if (firstOk) {
        setPreviewStream((cur) => {
          const curStatus = cur ? mergedHealth[cur.url]?.status : undefined;
          return !cur || curStatus !== 'ok' ? firstOk : cur;
        });
      }
    } catch {
      // Non-fatal; leave streams usable
    } finally {
      setProbingStreams(false);
    }
  };

  useEffect(() => {
    setStreamHealth({});
    if (matchedStreams.length === 0 || matchedStreams === DEMO_SPORT_STREAMS) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) void probeCandidateBatch(matchedStreams, false);
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeMatch?.id, matchedStreams]);

  const rankedMatched = useMemo(
    () =>
      rankAndTrimSportsStreams(matchedStreams, streamHealth, {
        maxApproved: MAX_APPROVED_SPORTS_STREAMS,
      }),
    [matchedStreams, streamHealth],
  );

  const deadStreamsCount = rankedMatched.invalidCount;
  const verifiedStreamsCount = rankedMatched.verifiedCount;

  const visibleMatchedStreams = useMemo(() => {
    if (verifiedOnly && verifiedStreamsCount > 0) {
      return rankedMatched.approved.filter((st) => streamHealth[st.url]?.status === 'ok');
    }
    if (!hideDeadStreams) {
      return [...rankedMatched.approved, ...rankedMatched.invalid];
    }
    return rankedMatched.approved;
  }, [rankedMatched, streamHealth, hideDeadStreams, verifiedOnly, verifiedStreamsCount]);

  const loadSportsAddonCatalogs = async (overrideAddons = addons) => {
    setLoadingAddonCatalogs(true);
    setAddonStreamNotice(null);
    setSelectedAddonCollection(null);
    setCollectionSearch('');
    setCollectionLimit(60);
    try {
      const res = await fetchSportsAddonCatalogs(overrideAddons, titleOptimizer);
      setAddonGroups(res.groups);
      if (res.scannedAddons.length > 0) {
        setScannedAddons(res.scannedAddons);
      }
    } catch {
      setAddonStreamNotice('Could not reach Worker to scan sports addons.');
    } finally {
      setLoadingAddonCatalogs(false);
    }
  };

  const loadIptvSportsChannels = async (presetIds: string[] = enabledPublicLivePresets) => {
    if (!includePublicLiveTv || presetIds.length === 0) {
      setIptvSportsChannels([]);
      setIptvSportsError(null);
      return;
    }
    setLoadingIptvSports(true);
    setIptvSportsError(null);
    try {
      const res = await fetchPublicLiveTvChannels(presetIds);
      setIptvSportsChannels(
        res.channels.filter(
          (ch) =>
            !isBlockedDrmOrDashStream({
              url: ch.url,
              name: ch.name,
              title: ch.cleanName,
              description: ch.groupTitle,
            }),
        ),
      );
      if (res.channels.length === 0 && res.errors.length > 0) {
        setIptvSportsError(res.errors[0]);
      }
    } catch (err) {
      setIptvSportsError(
        err instanceof Error ? err.message : 'Could not load IPTV sports channels',
      );
    } finally {
      setLoadingIptvSports(false);
    }
  };

  useEffect(() => {
    if (viewMode !== 'addons') return;
    if (iptvSportsChannels.length > 0 || loadingIptvSports) return;
    void loadIptvSportsChannels();
  }, [viewMode, includePublicLiveTv, enabledPublicLivePresets.join(',')]);

  const handleQuickInstallSportsPreset = async (preset: SportsAddonPreset) => {
    setInstallingPresetId(preset.id);
    setPresetNotice(`Installing ${preset.name}...`);
    const { nextAddons, entry } = await installSportsAddonPreset(
      preset,
      useAppStore.getState().addons,
    );
    setAddons(nextAddons);
    setPresetNotice(`${entry.name} installed. Scanning its live and replay catalogs...`);
    await loadSportsAddonCatalogs(nextAddons);
    setInstallingPresetId(null);
  };

  useEffect(() => {
    if ((viewMode === 'addons' || viewMode === 'replays') && addonGroups.length === 0 && !loadingAddonCatalogs) {
      void loadSportsAddonCatalogs();
    }
  }, [viewMode]);

  // Mount single lightweight preview player ONLY when fullscreen player modal is closed
  useEffect(() => {
    if (activePlayback || !previewStream?.url || viewMode !== 'scoreboard') {
      return;
    }
    void mountSinglePlayer(previewVideoRef.current, previewStream.url, {
      title: previewStream.cleanTitle,
      isLive: true,
      useCorsProxy: autoProxyWebStreams,
      muted: true,
    });
    return () => {
      void stopActivePlayer();
    };
  }, [previewStream?.id, activePlayback, autoProxyWebStreams, viewMode]);

  useEffect(() => {
    if (!youtubeReplay) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setYoutubeReplay(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [youtubeReplay]);

  const isYouTubePageUrl = (url?: string) =>
    Boolean(url && /(?:youtube\.com\/watch|youtu\.be\/)/i.test(url));
  const extractYouTubeId = (url?: string) =>
    url?.match(
      /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/,
    )?.[1];

  const launchFullscreenStream = (
    stream: MatchedSportStream,
    allStreams?: MatchedSportStream[],
    options?: { isLive?: boolean; title?: string; mediaId?: string },
  ) => {
    void stopActivePlayer();
    setModalOpen(false);
    const ytId = stream.ytId || extractYouTubeId(stream.url);
    if (ytId && (!stream.url || isYouTubePageUrl(stream.url))) {
      setYoutubeReplay({
        ytId,
        title: options?.title || stream.cleanTitle || stream.channelName,
        poster: stream.logo,
        externalUrl: stream.externalUrl,
      });
      return;
    }
    const list = allStreams && allStreams.length > 0 ? allStreams : visibleMatchedStreams;
    startPlayback({
      mediaId: options?.mediaId ?? `sport-${activeMatch?.id ?? stream.id}`,
      mediaType: 'sports',
      title:
        options?.title ||
        stream.subtitle ||
        (activeMatch
          ? `${activeMatch.home.shortName} vs ${activeMatch.away.shortName}`
          : stream.cleanTitle),
      poster: stream.logo,
      currentStream: {
        id: stream.id,
        addonId: stream.sourceKind,
        addonName: stream.sourceName,
        rawTitle: stream.channelName,
        cleanTitle: stream.cleanTitle,
        subtitle: stream.subtitle,
        url: stream.url,
        badges: stream.badges,
        webCompatible: stream.webCompatible,
      },
      versions: (list.length > 0 ? list : [stream]).map((ms) => ({
        id: ms.id,
        addonId: ms.sourceKind,
        addonName: ms.sourceName,
        rawTitle: ms.channelName,
        cleanTitle: ms.cleanTitle,
        subtitle: ms.subtitle,
        url: ms.url,
        badges: ms.badges,
        webCompatible: ms.webCompatible,
      })),
      cast: [],
      initialPositionSec: 0,
      isLive: options?.isLive ?? true,
    });
  };

  const toggleMultiViewStream = (stream: MatchedSportStream) => {
    setMultiViewStreams((prev) => {
      const exists = prev.some((s) => s.id === stream.id);
      if (exists) {
        const next = prev.filter((s) => s.id !== stream.id);
        if (next.length === 0) setMultiViewOpen(false);
        return next;
      }
      if (prev.length >= 4) return prev;
      setMultiViewOpen(true);
      return [...prev, stream];
    });
  };

  const removeMultiViewStream = (streamId: string) => {
    setMultiViewStreams((prev) => {
      const next = prev.filter((s) => s.id !== streamId);
      if (next.length === 0) setMultiViewOpen(false);
      return next;
    });
  };

  const handlePlayAddonCatalogItem = async (
    group: SportsAddonCatalogGroup,
    item: StremioMetaPreview,
  ) => {
    setResolvingAddonItemId(item.id);
    setAddonStreamNotice(null);
    try {
      const itemType = item.type || group.type;
      const replayContext = Boolean(group.isReplay || item.isReplay || item.isCollection);
      const { streams, reason } = await fetchSportsAddonItemStreams({
        manifestUrl: group.manifestUrl,
        type: itemType,
        id: item.id,
        addonId: group.addonId,
        addonName: group.addonName,
        itemName: item.name,
        poster: item.poster,
        isReplay: replayContext,
        optimizerConfig: titleOptimizer,
      });
      if (streams.length > 0) {
        launchFullscreenStream(
          {
            ...streams[0],
            subtitle: item.name,
          },
          streams,
          {
            isLive: !replayContext && !streams[0].isReplay,
            title: item.name,
            mediaId: `sport-addon-${group.addonId}-${item.id}`,
          },
        );
        return;
      }

      // Container / replay category items (e.g. "Football Replays") expose playable items via /meta/{type}/{id}.json
      const meta = await fetchAddonMeta(group.manifestUrl, itemType, item.id).catch(() => null);
      if (meta?.videos && meta.videos.length > 0) {
        setSelectedAddonCollection({
          group,
          item: { ...item, ...meta, name: meta.name || item.name },
          videos: meta.videos,
        });
        setCollectionSearch('');
        setCollectionLimit(60);
        return;
      }

      setAddonStreamNotice(
        `No playable stream links returned for "${item.name}".${reason ? ` ${reason}` : ''}`,
      );
    } catch {
      setAddonStreamNotice(`Failed to resolve streams for "${item.name}".`);
    } finally {
      setResolvingAddonItemId(null);
    }
  };

  const handlePlayCollectionVideo = async (video: StremioVideoEpisode) => {
    if (!selectedAddonCollection) return;
    const { group, item } = selectedAddonCollection;
    const videoTitle = video.title || item.name;
    setResolvingAddonItemId(video.id);
    setAddonStreamNotice(null);
    try {
      const { streams, reason } = await fetchSportsAddonItemStreams({
        manifestUrl: group.manifestUrl,
        type: item.type || group.type,
        id: video.id,
        addonId: group.addonId,
        addonName: group.addonName,
        itemName: videoTitle,
        poster: video.thumbnail || item.poster,
        isReplay: true,
        optimizerConfig: titleOptimizer,
      });
      if (streams.length === 0) {
        setAddonStreamNotice(
          `No playable stream links returned for "${videoTitle}".${reason ? ` ${reason}` : ''}`,
        );
        return;
      }
      launchFullscreenStream(
        {
          ...streams[0],
          subtitle: videoTitle,
        },
        streams,
        {
          isLive: false,
          title: videoTitle,
          mediaId: `sport-replay-${group.addonId}-${video.id}`,
        },
      );
    } catch {
      setAddonStreamNotice(`Failed to resolve streams for "${videoTitle}".`);
    } finally {
      setResolvingAddonItemId(null);
    }
  };

  const filterGroupsByQuery = (
    groups: SportsAddonCatalogGroup[],
    query: string,
  ): SportsAddonCatalogGroup[] => {
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (i) =>
            i.name.toLowerCase().includes(q) ||
            (i.description ?? '').toLowerCase().includes(q) ||
            (i.genres ?? []).some((genre) => genre.toLowerCase().includes(q)),
        ),
      }))
      .filter((g) => g.items.length > 0);
  };

  // Replay groups are catalog feeds marked as replays (or containing replay/collection items).
  const replayGroups = useMemo(() => {
    return addonGroups
      .filter((g) => g.isReplay || g.items.some((i) => i.isReplay || i.isCollection))
      .map((g) => ({
        ...g,
        isReplay: true,
        items: g.items.filter((i) => g.isReplay || i.isReplay || i.isCollection),
      }))
      .filter((g) => g.items.length > 0);
  }, [addonGroups]);

  const liveAddonGroups = useMemo(() => {
    return addonGroups
      .filter((g) => !g.isReplay)
      .map((g) => ({
        ...g,
        items: g.items.filter((i) => !i.isReplay && !i.isCollection),
      }))
      .filter((g) => g.items.length > 0);
  }, [addonGroups]);

  const filteredAddonGroups = useMemo(
    () => filterGroupsByQuery(liveAddonGroups, addonSearch),
    [liveAddonGroups, addonSearch],
  );
  const filteredReplayGroups = useMemo(
    () => filterGroupsByQuery(replayGroups, replaySearch),
    [replayGroups, replaySearch],
  );
  const sortedReplayGroups = useMemo(() => {
    const sortedGroups = sortReplaySports(filteredReplayGroups, {
      favorites: favoriteReplaySports,
      mode: replaySportSort,
      getKey: (g) => detectReplaySportKey(`${g.catalogId} ${g.catalogName}`),
      getName: getReplayGroupTitle,
    });
    return sortedGroups.map((group) => {
      if (!group.isReplay) return group;
      const collections = group.items.filter(
        (item) => item.isCollection || item.type === 'series' || item.type === 'movie',
      );
      if (collections.length === 0) return group;
      const collectionIds = new Set(collections.map((item) => item.id));
      const sortedCollections = sortReplaySports(collections, {
        favorites: favoriteReplaySports,
        mode: replaySportSort,
        getKey: (item) => detectReplaySportKey(`${item.id} ${item.name}`),
        getName: (item) => item.name,
      });
      return {
        ...group,
        items: [
          ...sortedCollections,
          ...group.items.filter((item) => !collectionIds.has(item.id)),
        ],
      };
    });
  }, [filteredReplayGroups, favoriteReplaySports, replaySportSort]);
  const activeAddonGroups = viewMode === 'replays' ? sortedReplayGroups : filteredAddonGroups;
  const activeReplayFeedCount = useMemo(
    () => replayGroups.reduce((acc, g) => acc + g.items.length, 0),
    [replayGroups],
  );
  const collectionSportKey = selectedAddonCollection
    ? detectReplaySportKey(
        `${selectedAddonCollection.item.id} ${selectedAddonCollection.item.name}`,
      ) ||
      detectReplaySportKey(
        `${selectedAddonCollection.group.catalogId} ${selectedAddonCollection.group.catalogName}`,
      )
    : '';
  const collectionSportFav = collectionSportKey
    ? favoriteReplaySports.includes(collectionSportKey)
    : false;

  const visibleCollectionVideos = useMemo(() => {
    if (!selectedAddonCollection) return [];
    const q = collectionSearch.trim().toLowerCase();
    if (!q) return selectedAddonCollection.videos;
    return selectedAddonCollection.videos.filter(
      (v) =>
        (v.title ?? '').toLowerCase().includes(q) ||
        (v.overview ?? '').toLowerCase().includes(q) ||
        (v.released ?? '').toLowerCase().includes(q),
    );
  }, [selectedAddonCollection, collectionSearch]);

  const switchViewMode = (mode: SportsViewMode) => {
    if (mode === viewMode) return;
    setSelectedAddonCollection(null);
    setAddonStreamNotice(null);
    setViewMode(mode);
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-12 pt-1 space-y-4">
      {/* Top Mode Switcher: Scoreboard vs Live Addons & Channels vs Sports Replays */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div data-tv-row="true" className="inline-flex flex-wrap rounded-full border border-white/10 bg-zinc-900/80 p-1">
          <button
            data-focusable="true"
            onClick={() => switchViewMode('scoreboard')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              viewMode === 'scoreboard' ? 'accent-bg' : 'text-zinc-300 hover:text-white'
            }`}
          >
            Scoreboard &amp; Matchups
          </button>
          <button
            data-focusable="true"
            onClick={() => switchViewMode('addons')}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              viewMode === 'addons' ? 'accent-bg' : 'text-zinc-300 hover:text-white'
            }`}
          >
            <Wifi className="h-3.5 w-3.5" />
            <span>Live Addons &amp; Channels</span>
          </button>
          <button
            data-focusable="true"
            onClick={() => switchViewMode('replays')}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              viewMode === 'replays' ? 'accent-bg' : 'text-zinc-300 hover:text-white'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>Sports Replays</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <button
            type="button"
            data-focusable="true"
            onClick={() => {
              if (multiViewStreams.length > 0) {
                setMultiViewOpen((open) => !open);
              } else if (previewStream) {
                toggleMultiViewStream(previewStream);
              } else {
                setViewMode('scoreboard');
                setMultiViewOpen(true);
              }
            }}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
              multiViewOpen && multiViewStreams.length > 0
                ? 'accent-bg border-transparent shadow'
                : multiViewStreams.length > 0
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                  : 'border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10 hover:text-white'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span>
              Multi-View{multiViewStreams.length > 0 ? ` (${multiViewStreams.length}/4)` : ''}
            </span>
          </button>
          {scannedAddons.length > 0 && (
            <span className="rounded-full bg-white/5 px-3 py-1">
              Scanned {scannedAddons.length} addon(s) ·{' '}
              {scannedAddons.reduce((acc, a) => acc + a.matchesFound, 0)} feed(s)
            </span>
          )}
          <button
            data-focusable="true"
            onClick={() => setActiveTab('settings')}
            className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            Manage Sports Addons
          </button>
        </div>
      </div>

      {/* Full-Width Sports Multi-View Theater (accessible from any Sports tab) */}
      {multiViewOpen && (
        multiViewStreams.length > 0 ? (
          <SportsMultiView
            streams={multiViewStreams}
            useCorsProxy={autoProxyWebStreams}
            onRemove={removeMultiViewStream}
            onOpenFullscreen={(st) => launchFullscreenStream(st)}
            onClose={() => setMultiViewOpen(false)}
            onAddMore={() => setViewMode('scoreboard')}
          />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-white/15 bg-zinc-950/85 px-5 py-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl accent-bg">
                <LayoutGrid className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-white">Sports Multi-View (Up to 4 Live Games)</div>
                <div className="text-[11px] text-zinc-400">
                  Pick any game below and tap <strong className="text-zinc-200">+ Multi</strong> on a matched stream (or inside the match modal) to watch up to 4 live feeds side-by-side with click-to-switch audio.
                </div>
              </div>
            </div>
            <button
              type="button"
              data-focusable="true"
              onClick={() => setMultiViewOpen(false)}
              className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )
      )}

      {viewMode !== 'scoreboard' ? (
        <div className="space-y-5">
          <div className="tv-panel flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={viewMode === 'replays' ? replaySearch : addonSearch}
                onChange={(e) =>
                  viewMode === 'replays'
                    ? setReplaySearch(e.target.value)
                    : setAddonSearch(e.target.value)
                }
                placeholder={
                  viewMode === 'replays'
                    ? 'Search replays, teams, leagues, dates...'
                    : 'Search live channels, UFC, NBA, soccer events...'
                }
                className="w-full rounded-full border border-white/10 bg-zinc-950/70 py-2 pl-9 pr-4 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {viewMode === 'replays' && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1.5 text-[11px] font-semibold text-amber-200">
                  <History className="h-3 w-3" />
                  {activeReplayFeedCount} replay feed(s)
                </span>
              )}
              <button
                data-focusable="true"
                disabled={loadingAddonCatalogs}
                onClick={() => void loadSportsAddonCatalogs()}
                className="inline-flex items-center gap-1.5 rounded-full accent-bg px-4 py-2 text-xs font-bold"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingAddonCatalogs ? 'animate-spin' : ''}`} />
                <span>
                  {loadingAddonCatalogs
                    ? 'Scanning Addons...'
                    : viewMode === 'replays'
                      ? 'Rescan Replays'
                      : 'Rescan Sports Addons'}
                </span>
              </button>
            </div>
          </div>

          {viewMode === 'replays' && (
            <div className="tv-panel flex flex-wrap items-center justify-between gap-3 rounded-3xl px-4 py-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-white">Sort sports</span>
                <span className="text-[11px] text-zinc-500">
                  Tap the star on a sport or replay collection to pin it to the top
                </span>
              </div>
              <div className="inline-flex flex-wrap rounded-full border border-white/10 bg-zinc-950/70 p-1">
                {(
                  [
                    { id: 'favorites', label: 'Favorites first' },
                    { id: 'default', label: 'Addon order' },
                    { id: 'az', label: 'A–Z' },
                    { id: 'za', label: 'Z–A' },
                  ] as Array<{ id: ReplaySportSortMode; label: string }>
                ).map((sortMode) => (
                  <button
                    key={sortMode.id}
                    type="button"
                    data-focusable="true"
                    onClick={() => setReplaySportSort(sortMode.id)}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                      replaySportSort === sortMode.id
                        ? 'accent-bg'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    {sortMode.id === 'favorites' ? '★ ' : ''}
                    {sortMode.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {addonStreamNotice && (
            <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
              {addonStreamNotice}
            </div>
          )}

          {selectedAddonCollection ? (
            <section className="tv-panel rounded-3xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <button
                    data-focusable="true"
                    onClick={() => {
                      setSelectedAddonCollection(null);
                      setAddonStreamNotice(null);
                    }}
                    className="rounded-full border border-white/10 bg-white/5 px-3.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
                  >
                    &larr; Back
                  </button>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-white">{selectedAddonCollection.item.name}</h2>
                      {(viewMode === 'replays' ||
                        selectedAddonCollection.group.isReplay ||
                        selectedAddonCollection.item.isReplay) && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-200">
                          <History className="h-2.5 w-2.5" /> Replays
                        </span>
                      )}
                      {collectionSportKey && (
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => toggleFavoriteReplaySport(collectionSportKey)}
                          aria-label={
                            collectionSportFav
                              ? `Remove ${replaySportLabel(collectionSportKey, selectedAddonCollection.item.name)} from favorite replay sports`
                              : `Favorite ${replaySportLabel(collectionSportKey, selectedAddonCollection.item.name)} replays`
                          }
                          title={collectionSportFav ? 'Remove from favorites' : 'Pin this sport to the top'}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
                            collectionSportFav
                              ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                              : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          <Star className={`h-3 w-3 ${collectionSportFav ? 'fill-current' : ''}`} />
                          <span>{collectionSportFav ? 'Favorited' : 'Favorite'}</span>
                        </button>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      {selectedAddonCollection.group.addonName} · {visibleCollectionVideos.length} replay video(s)
                    </div>
                  </div>
                </div>
                <div className="relative w-full max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={collectionSearch}
                    onChange={(e) => {
                      setCollectionSearch(e.target.value);
                      setCollectionLimit(60);
                    }}
                    placeholder="Filter replays by team, league, date..."
                    className="w-full rounded-full border border-white/10 bg-zinc-950/70 py-1.5 pl-9 pr-3 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none"
                  />
                </div>
              </div>
              {visibleCollectionVideos.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-zinc-950/60 p-6 text-center text-xs text-zinc-400">
                  No replays in this collection match your filter.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {visibleCollectionVideos.slice(0, collectionLimit).map((video) => {
                      const busy = resolvingAddonItemId === video.id;
                      const thumb = video.thumbnail || selectedAddonCollection.item.poster;
                      return (
                        <button
                          key={video.id}
                          data-focusable="true"
                          disabled={busy}
                          onClick={() => void handlePlayCollectionVideo(video)}
                          className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/70 text-left transition hover:border-white/40 hover:bg-white/5"
                        >
                          <div className="relative aspect-video w-full overflow-hidden bg-zinc-900">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={video.title || selectedAddonCollection.item.name}
                                className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                              />
                            ) : (
                              <div className="flex h-full items-center justify-center text-zinc-600">
                                <Tv className="h-6 w-6" />
                              </div>
                            )}
                            <span className="absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-full accent-bg shadow">
                              <Play className="h-3 w-3 fill-current" />
                            </span>
                          </div>
                          <div className="p-2.5">
                            <div className="truncate text-xs font-semibold text-white">
                              {busy ? 'Loading streams...' : video.title || selectedAddonCollection.item.name}
                            </div>
                            {video.released && (
                              <div className="mt-0.5 truncate text-[10px] text-zinc-400">
                                {video.released.slice(0, 10)}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {visibleCollectionVideos.length > collectionLimit && (
                    <div className="flex justify-center">
                      <button
                        data-focusable="true"
                        onClick={() => setCollectionLimit((n) => n + 120)}
                        className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
                      >
                        Show more ({visibleCollectionVideos.length - collectionLimit} remaining)
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          ) : activeAddonGroups.length === 0 && loadingAddonCatalogs ? (
            <div className="tv-panel rounded-3xl p-8 text-center">
              <Loader2 className="mx-auto h-8 w-8 animate-spin text-zinc-300" />
              <div className="mt-3 text-sm font-semibold text-white">
                {viewMode === 'replays'
                  ? 'Scanning sports addons for replays...'
                  : 'Scanning sports addons...'}
              </div>
            </div>
          ) : activeAddonGroups.length === 0 ? (
            <div className="tv-panel rounded-3xl p-8 text-center space-y-3">
              {viewMode === 'replays' ? (
                <History className="mx-auto h-8 w-8 text-amber-300/80" />
              ) : (
                <Tv className="mx-auto h-8 w-8 text-zinc-500" />
              )}
              <div className="text-sm font-semibold text-white">
                {viewMode === 'replays'
                  ? 'No Sports Replays catalogs found in your addons yet'
                  : 'No Sports / Live TV addon catalogs found yet'}
              </div>
              <p className="mx-auto max-w-lg text-xs text-zinc-400">
                {viewMode === 'replays' ? (
                  <>
                    Sports replays come from addons with replay, recap or highlight catalogs (like{' '}
                    <strong>Nuvio Live Sports</strong>, HighFly or StremVerse). Import your sports
                    addon in <strong>Settings &rarr; Playlists &amp; Add-ons</strong> and click{' '}
                    <strong>Rescan Replays</strong>.
                  </>
                ) : (
                  <>
                    Install or import your Nuvio / Stremio sports addon in{' '}
                    <strong>Settings &rarr; Playlists &amp; Add-ons</strong> (set its type to{' '}
                    <strong>Sports Addon</strong> if it uses custom catalog types) and click Refresh
                    Manifests, or add a BYO M3U/Xtream guide.
                  </>
                )}
              </p>
              <button
                data-focusable="true"
                onClick={() => setActiveTab('settings')}
                className="rounded-full accent-bg px-5 py-2 text-xs font-bold"
              >
                Open Add-ons Settings
              </button>
              {recommendedSportsAddons.some(
                (preset) => !findInstalledSportsPreset(addons, preset)?.enabled,
              ) && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {recommendedSportsAddons.map((preset) => {
                    const installed = findInstalledSportsPreset(addons, preset);
                    if (installed?.enabled) return null;
                    const busy = installingPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-focusable="true"
                        disabled={busy}
                        onClick={() => void handleQuickInstallSportsPreset(preset)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-xs font-bold text-black transition hover:bg-zinc-200 disabled:opacity-60"
                      >
                        <Trophy className="h-3.5 w-3.5" />
                        {busy ? 'Installing...' : `Install ${preset.name}`}
                      </button>
                    );
                  })}
                </div>
              )}
              {presetNotice && <div className="mt-3 text-[11px] text-emerald-300">{presetNotice}</div>}
            </div>
          ) : (
            <>
              {viewMode === 'addons' && (loadingIptvSports || iptvSportsChannels.length > 0 || iptvSportsError) && (
                <section className="tv-panel rounded-3xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-bold text-white">IPTV Sports Channels</h2>
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-200">
                          <Tv className="h-2.5 w-2.5" /> Public IPTV
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        {loadingIptvSports
                          ? 'Loading public IPTV sports channels...'
                          : `${iptvSportsChannels.length} channel(s) from your enabled Live TV presets`}
                      </div>
                    </div>
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={loadingIptvSports}
                      onClick={() => void loadIptvSportsChannels()}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/10 disabled:opacity-60"
                    >
                      <RefreshCw className={`h-3 w-3 ${loadingIptvSports ? 'animate-spin' : ''}`} />
                      <span>Reload</span>
                    </button>
                  </div>
                  {iptvSportsError && (
                    <div className="text-[11px] text-amber-300">{iptvSportsError}</div>
                  )}
                  {loadingIptvSports && iptvSportsChannels.length === 0 ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="h-6 w-6 animate-spin text-zinc-300" />
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                      {iptvSportsChannels.slice(0, 120).map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          data-focusable="true"
                          onClick={() => {
                            void stopActivePlayer();
                            setModalOpen(false);
                            startPlayback({
                              mediaId: `iptv-sport-${ch.id}`,
                              mediaType: 'sports',
                              title: ch.cleanName || ch.name,
                              poster: ch.logo,
                              currentStream: {
                                id: ch.id,
                                addonId: ch.sourceId || 'iptv-sports',
                                addonName: 'Public IPTV Sports',
                                rawTitle: ch.name,
                                cleanTitle: ch.cleanName || ch.name,
                                subtitle: ch.groupTitle,
                                url: ch.url,
                                badges: ch.badges,
                                webCompatible: /\.m3u8(\?|$)/i.test(ch.url),
                              },
                              versions: [
                                {
                                  id: ch.id,
                                  addonId: ch.sourceId || 'iptv-sports',
                                  addonName: 'Public IPTV Sports',
                                  rawTitle: ch.name,
                                  cleanTitle: ch.cleanName || ch.name,
                                  subtitle: ch.groupTitle,
                                  url: ch.url,
                                  badges: ch.badges,
                                  webCompatible: /\.m3u8(\?|$)/i.test(ch.url),
                                },
                              ],
                              cast: [],
                              initialPositionSec: 0,
                              isLive: true,
                            });
                          }}
                          className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/70 text-left transition hover:border-sky-300/50 hover:bg-white/5"
                        >
                          <div className="relative aspect-video w-full overflow-hidden bg-zinc-900">
                            {ch.logo ? (
                              <img
                                src={ch.logo}
                                alt={ch.name}
                                className="h-full w-full object-contain p-3 transition duration-300 group-hover:scale-105"
                              />
                            ) : (
                              <div className="flex h-full items-center justify-center text-zinc-600">
                                <Tv className="h-6 w-6" />
                              </div>
                            )}
                            <span className="absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-full accent-bg shadow">
                              <Play className="h-3 w-3 fill-current" />
                            </span>
                          </div>
                          <div className="p-2.5">
                            <div className="truncate text-xs font-semibold text-white">
                              {ch.cleanName || ch.name}
                            </div>
                            {ch.groupTitle && (
                              <div className="mt-0.5 truncate text-[10px] text-zinc-400">
                                {ch.groupTitle}
                              </div>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
              {activeAddonGroups.map((group) => {
                const isReplayGroup = Boolean(group.isReplay);
              const collections = isReplayGroup
                ? group.items.filter(
                    (item) =>
                      item.isCollection || item.type === 'series' || item.type === 'movie',
                  )
                : [];
              const collectionIds = new Set(collections.map((item) => item.id));
              const directItems = group.items.filter((item) => !collectionIds.has(item.id));
              const groupTitle = getReplayGroupTitle(group);
              const groupSportKey = isReplayGroup
                ? detectReplaySportKey(`${group.catalogId} ${group.catalogName}`)
                : '';
              const groupSportFav = groupSportKey
                ? favoriteReplaySports.includes(groupSportKey)
                : false;
              return (
                <section
                  key={`${group.manifestUrl}:${group.catalogId}`}
                  className="tv-panel rounded-3xl p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-bold text-white">{groupTitle}</h2>
                        {isReplayGroup && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-200">
                            <History className="h-2.5 w-2.5" /> Replays
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        {group.addonName} · {group.items.length}{' '}
                        {isReplayGroup ? 'replay feed(s)' : 'events/channels'}
                      </div>
                    </div>
                    {groupSportKey && (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => toggleFavoriteReplaySport(groupSportKey)}
                        aria-label={
                          groupSportFav
                            ? `Remove ${replaySportLabel(groupSportKey, groupTitle)} from favorite replay sports`
                            : `Favorite ${replaySportLabel(groupSportKey, groupTitle)} replays`
                        }
                        title={groupSportFav ? 'Remove from favorites' : 'Pin this sport to the top'}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                          groupSportFav
                            ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                            : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <Star className={`h-3 w-3 ${groupSportFav ? 'fill-current' : ''}`} />
                        <span>{groupSportFav ? 'Favorited' : 'Favorite'}</span>
                      </button>
                    )}
                  </div>

                  {collections.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[10px] font-semibold uppercase tracking-widest text-amber-300/80">
                        Replay collections · browse by sport or date
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {collections.map((item) => {
                          const busy = resolvingAddonItemId === item.id;
                          const itemSportKey = detectReplaySportKey(`${item.id} ${item.name}`);
                          const itemFav = itemSportKey
                            ? favoriteReplaySports.includes(itemSportKey)
                            : false;
                          return (
                            <div
                              key={item.id}
                              className={`group relative flex items-center rounded-2xl border bg-zinc-950/70 transition ${
                                busy
                                  ? 'border-white/20 opacity-80'
                                  : 'border-white/10 hover:border-amber-300/50 hover:bg-white/5'
                              }`}
                            >
                              <button
                                type="button"
                                data-focusable="true"
                                disabled={busy}
                                onClick={() => void handlePlayAddonCatalogItem(group, item)}
                                className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left"
                              >
                                <div className="relative h-20 w-32 shrink-0 overflow-hidden rounded-xl bg-zinc-900">
                                  {item.poster ? (
                                    <img
                                      src={item.poster}
                                      alt={item.name}
                                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                    />
                                  ) : (
                                    <div className="flex h-full items-center justify-center text-zinc-600">
                                      <History className="h-6 w-6" />
                                    </div>
                                  )}
                                  <span className="absolute bottom-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full accent-bg shadow">
                                    <Film className="h-3 w-3" />
                                  </span>
                                </div>
                                <div className="min-w-0 flex-1 pr-5">
                                  <div className="truncate text-xs font-semibold text-white">
                                    {busy ? 'Loading replays...' : item.name}
                                  </div>
                                  {item.description && (
                                    <div className="mt-1 line-clamp-2 text-[10px] text-zinc-400">
                                      {item.description}
                                    </div>
                                  )}
                                  <div className="mt-1.5 inline-flex items-center rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 group-hover:bg-white/20">
                                    {busy ? 'Loading collection...' : 'Browse replays →'}
                                  </div>
                                </div>
                              </button>
                              {itemSportKey && (
                                <button
                                  type="button"
                                  data-focusable="true"
                                  onClick={() => toggleFavoriteReplaySport(itemSportKey)}
                                  aria-label={
                                    itemFav
                                      ? `Remove ${replaySportLabel(itemSportKey, item.name)} from favorite replay sports`
                                      : `Favorite ${replaySportLabel(itemSportKey, item.name)} replays`
                                  }
                                  title={itemFav ? 'Remove from favorites' : 'Pin to top'}
                                  className={`absolute right-2 top-2 rounded-full border p-1.5 transition ${
                                    itemFav
                                      ? 'border-amber-400/40 bg-amber-500/20 text-amber-300'
                                      : 'border-white/10 bg-black/40 text-zinc-400 hover:bg-white/10 hover:text-white'
                                  }`}
                                >
                                  <Star className={`h-3 w-3 ${itemFav ? 'fill-current' : ''}`} />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {directItems.length > 0 && (
                    <div className={collections.length > 0 ? 'space-y-2' : undefined}>
                      {collections.length > 0 && (
                        <div className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                          {isReplayGroup ? 'Latest replays & highlights' : 'Live events & channels'}
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                        {directItems.map((item) => {
                          const busy = resolvingAddonItemId === item.id;
                          return (
                            <button
                              key={item.id}
                              data-focusable="true"
                              disabled={busy}
                              onClick={() => void handlePlayAddonCatalogItem(group, item)}
                              className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/70 text-left transition hover:border-white/40 hover:bg-white/5"
                            >
                              <div className="relative aspect-video w-full overflow-hidden bg-zinc-900">
                                {item.poster ? (
                                  <img
                                    src={item.poster}
                                    alt={item.name}
                                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                  />
                                ) : (
                                  <div className="flex h-full items-center justify-center text-zinc-600">
                                    <Tv className="h-6 w-6" />
                                  </div>
                                )}
                                {item.isReplay && (
                                  <span className="absolute left-2 top-2 rounded-full bg-black/75 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-200">
                                    {/highlight/i.test(item.name)
                                      ? 'Highlights'
                                      : /condensed/i.test(item.name)
                                        ? 'Condensed'
                                        : 'Replay'}
                                  </span>
                                )}
                                <span className="absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-full accent-bg shadow">
                                  <Play className="h-3 w-3 fill-current" />
                                </span>
                              </div>
                              <div className="p-2.5">
                                <div className="truncate text-xs font-semibold text-white">
                                  {busy ? 'Loading streams...' : item.name}
                                </div>
                                {(item.releaseInfo || item.released) && (
                                  <div className="mt-0.5 truncate text-[10px] text-zinc-400">
                                    {(item.releaseInfo || item.released || '').slice(0, 24)}
                                  </div>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
            </>
          )}
        </div>
      ) : (
        /* 3-Pane Sports Mode Layout matching Image 7 */
        <div className="space-y-4">
          {/* Sports Categories Bar */}
          <div className="tv-panel rounded-3xl p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Trophy className="h-3.5 w-3.5 text-amber-300" />
                <span>Sports Categories</span>
              </div>
              <span className="text-[11px] text-zinc-500">
                Pick a sport · tap the star to favorite it
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {orderedSports.map((sp) => {
                const active = sport === sp.key;
                const isFavorite = favoriteSports.includes(sp.key);
                return (
                  <div
                    key={sp.key}
                    className={`inline-flex items-center rounded-full border transition ${
                      active
                        ? 'border-transparent accent-bg'
                        : 'border-white/10 bg-white/5 hover:bg-white/10'
                    }`}
                  >
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => selectSportCategory(sp.key)}
                      title={sp.description}
                      className={`rounded-l-full py-1.5 pl-3 pr-2 text-[11px] font-semibold ${
                        active ? 'text-white' : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      {sp.label}
                    </button>
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => toggleFavoriteSport(sp.key)}
                      aria-label={
                        isFavorite
                          ? `Remove ${sp.label} from favorite sports`
                          : `Favorite ${sp.label}`
                      }
                      title={isFavorite ? 'Remove favorite sport' : 'Favorite sport'}
                      className={`rounded-r-full py-1.5 pl-1.5 pr-2.5 transition ${
                        isFavorite
                          ? 'text-amber-300 hover:text-amber-200'
                          : active
                            ? 'text-white/70 hover:text-white'
                            : 'text-zinc-500 hover:text-white'
                      }`}
                    >
                      <Star className={`h-3 w-3 ${isFavorite ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Pane: League Navigator */}
          <aside className="tv-panel flex flex-col gap-3 rounded-3xl p-4 lg:col-span-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={leagueSearch}
                onChange={(e) => setLeagueSearch(e.target.value)}
                placeholder="Search leagues"
                className="w-full rounded-xl border border-white/10 bg-zinc-950/70 py-2 pl-9 pr-3 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <button
                data-focusable="true"
                onClick={() => {
                  setSelectedLeagueId('all');
                  setOnlyLive(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium ${
                  selectedLeagueId === 'all' && !onlyLive
                    ? 'bg-white/15 text-white'
                    : 'text-zinc-300 hover:bg-white/5'
                }`}
              >
                <span>All today</span>
                <span className="text-zinc-400">{matches.length}</span>
              </button>
              <button
                data-focusable="true"
                onClick={() => setOnlyLive((v) => !v)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium ${
                  onlyLive ? 'bg-white/15 text-white' : 'text-zinc-300 hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  Live now
                </span>
                <span className="text-zinc-400">
                  {matches.filter((m) => m.status === 'live').length}
                </span>
              </button>
            </div>

            {favoriteLeagues.length > 0 && (
              <div className="border-t border-white/10 pt-2">
                <div className="mb-2 flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-widest text-amber-300/90">
                  <Star className="h-3 w-3 fill-current" />
                  <span>Favorite leagues</span>
                </div>
                <div className="space-y-1">
                  {favoriteLeagues.map((favKey) => {
                    const def = findSportLeagueByKey(favKey);
                    if (!def) return null;
                    const active = sport === def.sport && selectedLeagueId === def.slug;
                    return (
                      <div key={favKey} className="flex items-center gap-1">
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => {
                            setSport(def.sport);
                            setSelectedLeagueId(def.slug);
                            setOnlyLive(false);
                            setModalOpen(false);
                          }}
                          className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition ${
                            active
                              ? 'accent-bg font-semibold text-white'
                              : 'text-zinc-200 hover:bg-white/5'
                          }`}
                        >
                          <span className="truncate">{def.name}</span>
                          <span className="shrink-0 text-[10px] text-zinc-400">
                            {getSportCategory(def.sport).shortLabel}
                          </span>
                        </button>
                        <button
                          type="button"
                          data-focusable="true"
                          aria-label={`Remove ${def.name} from favorite leagues`}
                          title="Remove favorite league"
                          onClick={() => toggleFavoriteLeague(favKey)}
                          className="rounded-lg p-2 text-amber-300 hover:bg-white/10"
                        >
                          <Star className="h-3.5 w-3.5 fill-current" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="border-t border-white/10 pt-2">
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <div className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                  {getSportCategory(sport).shortLabel} leagues
                </div>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setFavoritesOnly((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                    favoritesOnly
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'text-zinc-500 hover:bg-white/10 hover:text-zinc-200'
                  }`}
                >
                  <Star className={`h-2.5 w-2.5 ${favoritesOnly ? 'fill-current' : ''}`} />
                  <span>Favorites only</span>
                </button>
              </div>
              <div className="space-y-1 max-h-[420px] overflow-y-auto pr-1">
                {filteredLeagues.length === 0 ? (
                  <div className="rounded-xl border border-white/10 bg-zinc-950/50 px-3 py-3 text-[11px] text-zinc-400">
                    {favoritesOnly
                      ? 'No favorite leagues in this sport yet. Tap a star next to a league.'
                      : loadingScoreboard
                        ? 'Loading leagues...'
                        : 'No leagues match your search.'}
                  </div>
                ) : (
                  filteredLeagues.map((lg) => {
                    const favKey = sportLeagueKey(lg.sport, lg.slug);
                    const isFavorite = favoriteLeagues.includes(favKey);
                    return (
                      <div key={`${lg.sport}:${lg.id}`} className="flex items-center gap-1">
                        <button
                          data-focusable="true"
                          onClick={() => setSelectedLeagueId(lg.id)}
                          className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs transition ${
                            selectedLeagueId === lg.id
                              ? 'accent-bg font-semibold text-white'
                              : 'text-zinc-200 hover:bg-white/5'
                          }`}
                        >
                          <span className="truncate">{lg.name}</span>
                          <span className="flex shrink-0 items-center gap-1 text-[11px]">
                            {lg.liveCount > 0 && (
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            )}
                            {lg.totalCount}
                          </span>
                        </button>
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => toggleFavoriteLeague(favKey)}
                          aria-label={
                            isFavorite
                              ? `Remove ${lg.name} from favorite leagues`
                              : `Favorite ${lg.name}`
                          }
                          title={isFavorite ? 'Remove favorite league' : 'Favorite league'}
                          className={`rounded-lg p-2 transition ${
                            isFavorite
                              ? 'text-amber-300 hover:bg-white/10'
                              : 'text-zinc-500 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          <Star className={`h-3.5 w-3.5 ${isFavorite ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </aside>

          {/* Center Pane: Tactical Pitch / Stats + Live Matches List */}
          <section className="flex flex-col gap-4 lg:col-span-5">
            {!activeMatch && (
              <div className="tv-panel rounded-3xl p-8 text-center">
                {loadingScoreboard ? (
                  <Loader2 className="mx-auto h-8 w-8 animate-spin text-zinc-300" />
                ) : (
                  <Trophy className="mx-auto h-8 w-8 text-zinc-500" />
                )}
                <div className="mt-3 text-sm font-semibold text-white">
                  {loadingScoreboard
                    ? `Loading ${getSportCategory(sport).label} scoreboard...`
                    : `No ${getSportCategory(sport).label} matchups scheduled right now`}
                </div>
                <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
                  {getSportCategory(sport).description}. Try another category, clear the league/live
                  filter, or check back closer to game time.
                </p>
              </div>
            )}
            {activeMatch && (
              <div className="tv-panel rounded-3xl p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-semibold text-emerald-300">
                      {activeMatch.status === 'live' ? 'Live' : activeMatch.statusText}
                    </span>
                    <span className="font-semibold text-white">
                      {activeMatch.home.shortName} vs {activeMatch.away.shortName}
                    </span>
                  </div>
                  <button
                    data-focusable="true"
                    onClick={() => {
                      const mapped: ModalTab =
                        centerTab === 'events'
                          ? 'commentary'
                          : centerTab === 'boxscore'
                            ? 'boxscore'
                            : centerTab === 'lineups'
                              ? 'lineups'
                              : centerTab === 'table'
                                ? 'table'
                                : 'stats';
                      setModalInitialTab(mapped);
                      setModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-white hover:bg-white hover:text-black"
                  >
                    <Maximize2 className="h-3 w-3" />
                    <span>Match Hub</span>
                  </button>
                </div>

                {centerTab === 'lineups' && (
                  <SportsPitchStats
                    sport={activeMatch.sport}
                    status={activeMatch.status}
                    statusText={activeMatch.statusText}
                    mode="lineups"
                    home={activeMatch.home}
                    away={activeMatch.away}
                    summary={activeMatchSummary}
                    loading={loadingSummary}
                    lineups={activeMatch.lineups}
                  />
                )}
                {centerTab === 'stats' && (
                  <SportsPitchStats
                    sport={activeMatch.sport}
                    status={activeMatch.status}
                    statusText={activeMatch.statusText}
                    mode="stats"
                    home={activeMatch.home}
                    away={activeMatch.away}
                    summary={activeMatchSummary}
                    loading={loadingSummary}
                    stats={activeMatch.stats}
                  />
                )}
                {centerTab === 'boxscore' && (() => {
                  const boxTeams = activeMatchSummary?.boxScore ?? [];
                  const activeBoxTeam =
                    boxTeams.find((t) => t.side === inlineBoxSide) ?? boxTeams[0] ?? null;
                  return (
                    <div className="h-64 space-y-2.5 overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950/70 p-3">
                      {loadingSummary && boxTeams.length === 0 ? (
                        <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                          Loading box score…
                        </div>
                      ) : !activeBoxTeam ? (
                        <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                          Box score unavailable for this game yet.
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1">
                              {(['away', 'home'] as const).map((side) => {
                                const tb = boxTeams.find((t) => t.side === side);
                                if (!tb) return null;
                                const active = activeBoxTeam.side === side;
                                return (
                                  <button
                                    key={side}
                                    type="button"
                                    data-focusable="true"
                                    onClick={() => setInlineBoxSide(side)}
                                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                                      active
                                        ? 'bg-white text-black'
                                        : 'bg-white/5 text-zinc-400 hover:text-white'
                                    }`}
                                  >
                                    {tb.teamAbbr || tb.teamName}
                                  </button>
                                );
                              })}
                            </div>
                            <button
                              type="button"
                              data-focusable="true"
                              onClick={() => {
                                setModalInitialTab('boxscore');
                                setModalOpen(true);
                              }}
                              className="text-[10px] font-semibold text-zinc-400 hover:text-white"
                            >
                              Full box score →
                            </button>
                          </div>

                          <div className="space-y-3">
                            {activeBoxTeam.categories.map((cat) => (
                              <div key={cat.name} className="space-y-1">
                                <div className="sticky top-0 z-10 rounded-md bg-zinc-900/95 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                                  {cat.label}
                                </div>
                                <div className="overflow-x-auto">
                                  <table className="w-full min-w-[340px] text-left text-[11px]">
                                    <thead className="border-b border-white/10 text-[9px] uppercase text-zinc-500">
                                      <tr>
                                        <th className="sticky left-0 z-10 min-w-[125px] bg-zinc-950/95 py-1 pr-2 font-semibold">
                                          Player
                                        </th>
                                        {cat.columns.map((col, idx) => (
                                          <th
                                            key={`${cat.name}-h-${idx}`}
                                            className="whitespace-nowrap px-1.5 py-1 text-right font-semibold"
                                          >
                                            {col}
                                          </th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {cat.rows.map((row) => (
                                        <tr
                                          key={`${cat.name}-${row.id}`}
                                          className="border-b border-white/5 text-zinc-200 last:border-b-0"
                                        >
                                          <td className="sticky left-0 z-10 bg-zinc-950/95 py-1 pr-2">
                                            <div className="flex items-center gap-1">
                                              <span className="max-w-[115px] truncate font-medium text-white">
                                                {row.name}
                                              </span>
                                              {row.starter && (
                                                <span className="h-1 w-1 shrink-0 rounded-full bg-emerald-400" />
                                              )}
                                            </div>
                                          </td>
                                          {row.note ? (
                                            <td
                                              colSpan={Math.max(1, cat.columns.length)}
                                              className="px-1.5 py-1 text-right text-[10px] italic text-zinc-500"
                                            >
                                              {row.note}
                                            </td>
                                          ) : (
                                            cat.columns.map((_, idx) => (
                                              <td
                                                key={`${row.id}-v-${idx}`}
                                                className="whitespace-nowrap px-1.5 py-1 text-right tabular-nums"
                                              >
                                                {row.stats[idx] ?? '–'}
                                              </td>
                                            ))
                                          )}
                                        </tr>
                                      ))}
                                      {cat.totals && cat.totals.length > 0 && (
                                        <tr className="border-t border-white/15 bg-white/[0.05] font-bold text-white">
                                          <td className="sticky left-0 z-10 bg-zinc-900 py-1 pr-2 text-[10px] uppercase">
                                            Totals
                                          </td>
                                          {cat.columns.map((_, idx) => (
                                            <td
                                              key={`${cat.name}-t-${idx}`}
                                              className="whitespace-nowrap px-1.5 py-1 text-right tabular-nums"
                                            >
                                              {cat.totals?.[idx] ?? '–'}
                                            </td>
                                          ))}
                                        </tr>
                                      )}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })()}
                {centerTab === 'events' && (() => {
                  const allPlays = activeMatchSummary?.plays ?? [];
                  const shownPlays =
                    inlinePlayFilter === 'scoring'
                      ? allPlays.filter((p) => p.isScoring)
                      : allPlays;
                  const fallbackEvents =
                    (activeMatchSummary?.events?.length
                      ? activeMatchSummary.events
                      : activeMatch.events) ?? [];
                  return (
                    <div className="h-64 space-y-2 overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950/70 p-3">
                      {allPlays.length > 0 ? (
                        <>
                          <div className="flex items-center justify-between gap-2 pb-0.5">
                            <div className="flex items-center gap-1">
                              {(
                                [
                                  { id: 'all', label: `All (${allPlays.length})` },
                                  {
                                    id: 'scoring',
                                    label: `Scoring (${allPlays.filter((p) => p.isScoring).length})`,
                                  },
                                ] as const
                              ).map((f) => (
                                <button
                                  key={f.id}
                                  type="button"
                                  data-focusable="true"
                                  onClick={() => setInlinePlayFilter(f.id)}
                                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                                    inlinePlayFilter === f.id
                                      ? 'bg-white text-black'
                                      : 'bg-white/5 text-zinc-400 hover:text-white'
                                  }`}
                                >
                                  {f.label}
                                </button>
                              ))}
                            </div>
                            <button
                              type="button"
                              data-focusable="true"
                              onClick={() => {
                                setModalInitialTab('commentary');
                                setModalOpen(true);
                              }}
                              className="text-[10px] font-semibold text-zinc-400 hover:text-white"
                            >
                              {activeMatchSummary?.drives?.length
                                ? 'Full drives →'
                                : 'Expand plays →'}
                            </button>
                          </div>

                          {shownPlays.length === 0 ? (
                            <div className="py-6 text-center text-xs text-zinc-500">
                              No scoring plays yet.
                            </div>
                          ) : (
                            shownPlays.map((p) => {
                              const stamp = [p.period, p.clock].filter(Boolean).join(' ');
                              const hasScore =
                                typeof p.awayScore === 'number' &&
                                typeof p.homeScore === 'number';
                              return (
                                <div
                                  key={p.id}
                                  className={`rounded-xl border px-3 py-2 text-xs ${
                                    p.isScoring
                                      ? 'border-emerald-400/40 bg-emerald-500/10'
                                      : 'border-white/5 bg-white/5'
                                  }`}
                                >
                                  <div className="mb-0.5 flex flex-wrap items-center justify-between gap-1.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {stamp && (
                                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white">
                                          {stamp}
                                        </span>
                                      )}
                                      {p.teamAbbr && (
                                        <span className="text-[10px] font-bold uppercase text-zinc-300">
                                          {p.teamAbbr}
                                        </span>
                                      )}
                                      {p.downDistance && (
                                        <span className="text-[10px] text-zinc-400">
                                          {p.downDistance}
                                        </span>
                                      )}
                                    </div>
                                    {hasScore && (
                                      <span className="text-[10px] font-bold tabular-nums text-zinc-300">
                                        {p.awayScore}–{p.homeScore}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] leading-relaxed text-zinc-200">
                                    {p.text}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </>
                      ) : fallbackEvents.length === 0 ? (
                        <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                          No plays or events recorded yet.
                        </div>
                      ) : (
                        fallbackEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className="flex items-center justify-between gap-2 rounded-xl bg-white/5 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <span className="font-semibold text-white">
                                {ev.minute} · {ev.player}
                              </span>
                              {ev.detail && (
                                <div className="text-[11px] text-zinc-400">{ev.detail}</div>
                              )}
                            </div>
                            <span className="shrink-0 text-[10px] uppercase text-zinc-500">
                              {ev.type.replace('_', ' ')}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  );
                })()}
                {centerTab === 'table' && (
                  <div className="h-64 space-y-2 overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950/70 p-3">
                    {((activeMatchSummary?.table?.length ? activeMatchSummary.table : activeMatch.table) ?? []).length === 0 ? (
                      <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                        Standings unavailable for this event.
                      </div>
                    ) : (
                      <>
                        {activeMatchSummary?.tableGroups && activeMatchSummary.tableGroups.length > 1 && (
                          <div className="flex items-center gap-1 pb-1">
                            {(
                              [
                                { id: 'divisions', label: 'By Division' },
                                { id: 'overall', label: 'Overall' },
                              ] as const
                            ).map((mode) => (
                              <button
                                key={mode.id}
                                type="button"
                                data-focusable="true"
                                onClick={() => setStandingsView(mode.id)}
                                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                                  standingsView === mode.id
                                    ? 'bg-white text-black'
                                    : 'bg-white/5 text-zinc-400 hover:text-white'
                                }`}
                              >
                                {mode.label}
                              </button>
                            ))}
                          </div>
                        )}

                        {standingsView === 'divisions' &&
                        activeMatchSummary?.tableGroups &&
                        activeMatchSummary.tableGroups.length > 1 ? (
                          activeMatchSummary.tableGroups.map((group) => (
                            <div key={group.name} className="space-y-0.5">
                              <div className="sticky top-0 rounded-md bg-zinc-900/95 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                                {group.name}
                              </div>
                              {group.rows.map((r) => (
                                <div
                                  key={`${group.name}-${r.teamId}`}
                                  className="flex items-center justify-between border-b border-white/5 px-2 py-1.5 text-xs"
                                >
                                  <span className="truncate text-zinc-200">
                                    {r.rank}. {r.teamName}
                                  </span>
                                  <span className="shrink-0 font-bold text-white">
                                    {activeMatch.sport === 'soccer'
                                      ? `${r.points} pts`
                                      : `${r.won}-${r.lost}${r.drawn ? `-${r.drawn}` : ''}`}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ))
                        ) : (
                          ((activeMatchSummary?.table?.length ? activeMatchSummary.table : activeMatch.table) ?? []).map((r) => (
                            <div
                              key={r.teamId}
                              className="flex items-center justify-between gap-2 border-b border-white/5 py-1.5 text-xs"
                            >
                              <span className="min-w-0 truncate text-zinc-200">
                                {r.rank}. {r.teamName}
                                {r.division && (
                                  <span className="ml-1.5 text-[10px] text-zinc-500">
                                    {r.division}
                                  </span>
                                )}
                              </span>
                              <span className="shrink-0 font-bold text-white">
                                {activeMatch.sport === 'soccer'
                                  ? `${r.points} pts`
                                  : `${r.won}-${r.lost}${r.drawn ? `-${r.drawn}` : ''}`}
                              </span>
                            </div>
                          ))
                        )}
                      </>
                    )}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'stats', label: 'Stats' },
                      { id: 'boxscore', label: 'Box Score' },
                      {
                        id: 'events',
                        label: activeMatch.sport === 'soccer' ? 'Events' : 'Plays',
                      },
                      {
                        id: 'lineups',
                        label: activeMatch.sport === 'soccer' ? 'Lineups' : 'Roster',
                      },
                      {
                        id: 'table',
                        label: activeMatch.sport === 'soccer' ? 'Table' : 'Standings',
                      },
                    ] as Array<{ id: CenterPanelTab; label: string }>
                  ).map((t) => (
                    <button
                      key={t.id}
                      data-focusable="true"
                      onClick={() => setCenterTab(t.id)}
                      className={`rounded-full px-3.5 py-1 text-xs font-semibold ${
                        centerTab === t.id
                          ? 'accent-bg'
                          : 'text-zinc-400 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Match List */}
            <div className="tv-panel space-y-2 rounded-3xl p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Matches</span>
                </div>
                <span className="text-[10px] text-zinc-500">
                  {getSportCategory(sport).label}
                  {selectedLeagueId !== 'all' ? ' · league filter' : ''}
                </span>
              </div>

              {visibleMatches.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400">
                  {loadingScoreboard
                    ? 'Fetching latest scores...'
                    : onlyLive
                      ? 'No live games match this filter right now.'
                      : 'No matchups match this filter. Try All today or another league.'}
                </div>
              ) : (
                visibleMatches.map((m) => {
                  const isSelected = m.id === activeMatch?.id;
                  const leaderboardSport = m.sport === 'golf' || m.sport === 'racing';
                  return (
                    <button
                      key={m.id}
                      data-focusable="true"
                      onClick={() => setSelectedMatchId(m.id)}
                      onDoubleClick={() => setModalOpen(true)}
                      className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left transition ${
                        isSelected
                          ? 'border-white bg-white/10'
                          : 'border-white/10 bg-zinc-950/60 hover:border-white/30'
                      }`}
                    >
                      <span className="w-1/3 truncate text-xs font-semibold text-white">
                        {m.home.shortName}
                      </span>
                      <div className="text-center">
                        <div className="text-sm font-bold text-white">
                          {leaderboardSport
                            ? m.statusText
                            : `${m.home.score ?? 0} - ${m.away.score ?? 0}`}
                        </div>
                        <div className="text-[10px] text-emerald-400">
                          {leaderboardSport ? `${m.leagueName}` : m.statusText}
                        </div>
                      </div>
                      <span className="w-1/3 truncate text-right text-xs font-semibold text-white">
                        {m.away.shortName}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Right Pane: Single 16:9 Preview Player + Dual-Adapter Channel List */}
          <section className="flex flex-col gap-4 lg:col-span-4">
            {/* Single Active Preview Player */}
            <div className="tv-panel overflow-hidden rounded-3xl p-3">
              <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-black">
                <video
                  ref={previewVideoRef}
                  muted
                  playsInline
                  crossOrigin="anonymous"
                  className="h-full w-full object-cover"
                />
                <div className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-semibold text-white">
                  <Radio className="h-3 w-3 text-emerald-400" />
                  <span>{previewStream?.cleanTitle ?? 'Select a channel'}</span>
                </div>
                {previewStream && (
                  <button
                    type="button"
                    data-focusable="true"
                    title="Sync to Live Edge (reduce delay)"
                    onClick={() => {
                      setSyncingLivePreview(true);
                      void syncActivePlayerToLiveEdge(
                        previewVideoRef.current,
                        previewStream.url,
                        autoProxyWebStreams,
                      ).finally(() => {
                        window.setTimeout(() => setSyncingLivePreview(false), 600);
                      });
                    }}
                    className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-semibold text-emerald-300 hover:bg-black/90"
                  >
                    <RefreshCw className={`h-3 w-3 ${syncingLivePreview ? 'animate-spin' : ''}`} />
                    <span>Live</span>
                  </button>
                )}
                {previewStream && (
                  <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={
                        !multiViewStreams.some((m) => m.id === previewStream.id) &&
                        multiViewStreams.length >= 4
                      }
                      onClick={() => toggleMultiViewStream(previewStream)}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold shadow-pill transition disabled:opacity-40 ${
                        multiViewStreams.some((m) => m.id === previewStream.id)
                          ? 'bg-emerald-500 text-black'
                          : 'bg-black/80 text-white hover:bg-black'
                      }`}
                    >
                      <LayoutGrid className="h-3 w-3" />
                      <span>
                        {multiViewStreams.some((m) => m.id === previewStream.id)
                          ? 'In Multi ✓'
                          : '+ Multi-View'}
                      </span>
                    </button>
                    <button
                      data-focusable="true"
                      onClick={() => launchFullscreenStream(previewStream)}
                      className="inline-flex items-center gap-1.5 rounded-full accent-bg px-3.5 py-1.5 text-xs font-bold shadow-pill"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      <span>Watch Fullscreen</span>
                    </button>
                  </div>
                )}
              </div>

            </div>

            {/* Matched Channels (Stremio Addons + BYO M3U + FTA Fallback) */}
            <div className="tv-panel flex-1 space-y-2 rounded-3xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
                  <Tv className="h-3.5 w-3.5" />
                  <span>Matched Channels</span>
                  {rankedMatched.approved.length > 0 && (
                    <span
                      title={
                        rankedMatched.totalApprovedCount > rankedMatched.approved.length
                          ? `Showing top ${rankedMatched.approved.length} of ${rankedMatched.totalApprovedCount} approved streams sorted by highest quality & lowest latency`
                          : 'Sorted by highest quality & lowest latency'
                      }
                      className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-zinc-200"
                    >
                      Top {rankedMatched.approved.length}
                    </span>
                  )}
                  {probingStreams && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      Checking…
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {verifiedStreamsCount > 0 && (
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => setVerifiedOnly((v) => !v)}
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
                        verifiedOnly
                          ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100'
                          : 'border-white/15 bg-white/5 text-zinc-300 hover:text-white'
                      }`}
                    >
                      Verified ({verifiedStreamsCount})
                    </button>
                  )}
                  {deadStreamsCount > 0 && !verifiedOnly && (
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => setHideDeadStreams((v) => !v)}
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
                        hideDeadStreams
                          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/15 bg-white/5 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {hideDeadStreams
                        ? `Hiding ${deadStreamsCount} invalid ${deadStreamsCount === 1 ? 'link' : 'links'}`
                        : `Show all (${matchedStreams.length})`}
                    </button>
                  )}
                  {matchedStreams.length > 0 && matchedStreams !== DEMO_SPORT_STREAMS && (
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={probingStreams}
                      onClick={() => void probeCandidateBatch(matchedStreams, true)}
                      title="Re-check stream health"
                      className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-zinc-300 hover:bg-white/15 hover:text-white disabled:opacity-50"
                    >
                      <RefreshCw className={`h-2.5 w-2.5 ${probingStreams ? 'animate-spin' : ''}`} />
                      <span>Check</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {visibleMatchedStreams.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400 space-y-2.5">
                    <p>
                      {activeMatch ? (
                        <>
                          No direct team match in scanned addons for{' '}
                          <strong>
                            {activeMatch.home.shortName} vs {activeMatch.away.shortName}
                          </strong>
                          . Many live addons list channels by network or event card instead of
                          ESPN team names.
                        </>
                      ) : (
                        'Select a matchup or browse the live sports channel catalog.'
                      )}
                    </p>
                    <button
                      data-focusable="true"
                      onClick={() => setViewMode('addons')}
                      className="inline-flex items-center gap-1.5 rounded-full accent-bg px-4 py-1.5 text-xs font-bold"
                    >
                      <Wifi className="h-3.5 w-3.5" />
                      <span>Browse All Sports Addon Channels</span>
                    </button>
                  </div>
                ) : (
                  visibleMatchedStreams.map((st) => {
                    const isPreviewing = previewStream?.id === st.id;
                    const inMultiView = multiViewStreams.some((m) => m.id === st.id);
                    const health = streamHealth[st.url];
                    return (
                      <div
                        key={st.id}
                        className={`flex w-full items-center gap-2 rounded-2xl border px-3.5 py-2.5 transition ${
                          isPreviewing
                            ? 'border-white bg-white/10'
                            : health?.status === 'dead' || health?.status === 'timeout'
                              ? 'border-rose-500/25 bg-zinc-950/40 opacity-65 hover:opacity-100'
                              : 'border-white/10 bg-zinc-950/60 hover:border-white/30'
                        }`}
                      >
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => setPreviewStream(st)}
                          onDoubleClick={() => launchFullscreenStream(st)}
                          className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {health?.status === 'ok' && (
                                <span
                                  title={`Verified live (${health.latencyMs ?? 0}ms)`}
                                  className="h-2 w-2 shrink-0 rounded-full bg-emerald-400"
                                />
                              )}
                              {(health?.status === 'dead' || health?.status === 'timeout') && (
                                <span
                                  title={health.reason || 'Stream offline'}
                                  className="h-2 w-2 shrink-0 rounded-full bg-rose-500"
                                />
                              )}
                              {health?.status === 'blocked' && (
                                <span
                                  title={health.reason || 'Blocked from server'}
                                  className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
                                />
                              )}
                              <div className="truncate text-xs font-semibold text-white">
                                {st.cleanTitle}
                              </div>
                            </div>
                            <div className="truncate text-[11px] text-zinc-400">
                              {st.subtitle ?? st.sourceName}
                              {health?.status === 'ok' && typeof health.latencyMs === 'number'
                                ? ` · ${health.latencyMs}ms`
                                : health?.status === 'dead' || health?.status === 'timeout'
                                  ? ` · ${health.reason || 'Invalid link'}`
                                  : health?.status === 'blocked'
                                    ? ` · ${health.reason || 'Blocked'}`
                                    : ''}
                              {(health?.height !== undefined && health.height < 720) ||
                              /^(?:sd|576p|540p|480p|360p|240p)$/i.test(health?.detectedResolution || st.badges.resolution || '')
                                ? ` · Below 720p (${health?.detectedResolution || st.badges.resolution || 'SD'})`
                                : ''}
                            </div>
                          </div>

                          <div className="shrink-0 text-right">
                            <div className="text-[10px] font-medium text-zinc-300">
                              {st.sourceName}
                            </div>
                            {(health?.detectedResolution || st.badges.resolution) && (
                              <span className="mt-0.5 inline-block rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                {health?.detectedResolution || st.badges.resolution}
                              </span>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => toggleMultiViewStream(st)}
                          disabled={!inMultiView && multiViewStreams.length >= 4}
                          title={inMultiView ? 'Remove from multi-window' : 'Add to multi-window (up to 4)'}
                          className={`shrink-0 rounded-lg border px-2 py-1 text-[10px] font-bold uppercase transition disabled:opacity-30 ${
                            inMultiView
                              ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                              : 'border-white/15 bg-white/5 text-zinc-300 hover:bg-white/15 hover:text-white'
                          }`}
                        >
                          Multi
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>
        </div>
        </div>
      )}

      {modalOpen && activeMatch && (
        <SportsMatchModal
          match={activeMatch}
          summary={activeMatchSummary}
          loadingSummary={loadingSummary}
          streams={visibleMatchedStreams}
          streamHealth={streamHealth}
          probingStreams={probingStreams}
          deadCount={deadStreamsCount}
          verifiedCount={verifiedStreamsCount}
          verifiedOnly={verifiedOnly}
          onToggleVerifiedOnly={() => setVerifiedOnly((v) => !v)}
          hideDeadStreams={hideDeadStreams}
          onToggleHideDead={() => setHideDeadStreams((v) => !v)}
          onRecheckHealth={() => void probeCandidateBatch(matchedStreams, true)}
          initialTab={modalInitialTab}
          onWatchStream={(st) => launchFullscreenStream(st)}
          onToggleMultiView={toggleMultiViewStream}
          multiViewStreamIds={multiViewStreams.map((s) => s.id)}
          multiViewCount={multiViewStreams.length}
          onOpenMultiView={() => setMultiViewOpen(true)}
          onClose={() => setModalOpen(false)}
        />
      )}

      {youtubeReplay && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/90 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={youtubeReplay.title}
        >
          <div className="flex w-full max-w-5xl flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-200">
                    Replay · YouTube
                  </span>
                </div>
                <h2 className="mt-1 truncate text-sm font-bold text-white">{youtubeReplay.title}</h2>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {youtubeReplay.externalUrl && (
                  <a
                    href={youtubeReplay.externalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
                  >
                    Open on YouTube
                  </a>
                )}
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setYoutubeReplay(null)}
                  className="rounded-full accent-bg px-4 py-1.5 text-xs font-bold"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="overflow-hidden rounded-3xl border border-white/10 bg-black shadow-2xl">
              <div className="relative aspect-video w-full">
                <iframe
                  title={youtubeReplay.title}
                  src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(
                    youtubeReplay.ytId,
                  )}?autoplay=1&rel=0&modestbranding=1&playsinline=1`}
                  className="absolute inset-0 h-full w-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
