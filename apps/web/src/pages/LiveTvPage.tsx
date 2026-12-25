import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Film,
  Globe,
  Grid,
  History,
  Play,
  RefreshCw,
  Search,
  Settings,
  Star,
  Tv,
  X,
} from 'lucide-react';
import {
  KIDS_LIVE_CHANNEL_BLOCK_RE,
  KIDS_LIVE_CHANNEL_RE,
  PUBLIC_IPTV_PRESETS,
  buildXtreamEpgUrl,
  isBlockedDrmOrDashStream,
  normalizeEpgChannelId,
  normalizeEpgChannelName,
  type EpgProgram,
  type M3UChannel,
  type PublicIptvPreset,
  type ResolvedStream,
  type StremioVideoEpisode,
  type XtreamSeriesSeason,
  type XtreamVodCategory,
  type XtreamVodItem,
} from '@normandy/shared';
import { useAppStore } from '../store/useAppStore';
import {
  fetchLiveTvEpg,
  fetchPublicLiveTvChannels,
  fetchPublicLiveTvPresets,
  fetchXtreamCatalog,
  fetchXtreamSeriesInfo,
  parseM3uPlaylistWithMeta,
} from '../lib/api';
import { LiveChannelHoverPreview } from '../components/LiveChannelHoverPreview';
import { isTvPlatform } from '../lib/platform';

type LiveTvView = 'guide' | 'channels' | 'ondemand';
type LiveSourceFilter = 'all' | 'byo' | 'public';

const TIMELINE_HOURS = 5;
const TIMELINE_MS = TIMELINE_HOURS * 3_600_000;
const PIXELS_PER_HOUR = 260;
const TIMELINE_WIDTH_PX = TIMELINE_HOURS * PIXELS_PER_HOUR;
const PAGE_SIZE_CHANNELS_DEFAULT = 60;
const PAGE_SIZE_CHANNELS_TV = 40;
const PAGE_SIZE_VOD = 40;

const SPECIAL_FAV = '__favorites__';
const SPECIAL_RECENT = '__recent__';
const SPECIAL_ALL = '__all__';

// Module-level EPG cache so tab switches are instantaneous
let cachedEpgData: {
  signature: string;
  fetchedAt: number;
  programsByChannel: Record<string, EpgProgram[]>;
  channelDisplayNames: Record<string, string>;
  totalPrograms: number;
} | null = null;

// Module-level cache for public free M3U channels
let cachedPublicChannels: {
  signature: string;
  fetchedAt: number;
  channels: M3UChannel[];
  epgUrls?: string[];
  nowPlayingByChannel?: Record<string, { now?: EpgProgram; next?: EpgProgram }>;
} | null = null;

function channelKey(ch: M3UChannel): string {
  return (ch.tvgId || ch.cleanName || ch.name).trim().toLowerCase();
}

function formatClockTime(ms: number, use24h: boolean): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    hour12: !use24h,
  });
}

function getTimelineStartMs(nowMs: number): number {
  const halfHour = 30 * 60_000;
  return Math.floor(nowMs / halfHour) * halfHour;
}

function channelToStream(ch: M3UChannel): ResolvedStream {
  return {
    id: ch.id,
    addonId: ch.sourceId,
    addonName: ch.groupTitle || 'Live TV',
    rawTitle: ch.name,
    cleanTitle: ch.cleanName || ch.name,
    subtitle: ch.groupTitle,
    url: ch.url,
    badges: ch.badges ?? {},
    webCompatible: /\.(m3u8|mp4)(\?|$)/i.test(ch.url) || /hls/i.test(ch.url),
  };
}

export const LiveTvPage: React.FC = () => {
  const {
    profiles,
    activeProfileId,
    kidsModeOverride,
    playlists,
    byoChannels,
    setByoChannels,
    epgSources,
    setEpgSources,
    favoriteChannels,
    toggleFavoriteChannel,
    favoriteLiveGroups,
    toggleFavoriteLiveGroup,
    hiddenLiveGroups,
    toggleHiddenLiveGroup,
    recentChannels,
    recordRecentChannel,
    includePublicLiveTv,
    setIncludePublicLiveTv,
    enabledPublicLivePresets,
    togglePublicLivePreset,
    titleOptimizer,
    appearance,
    autoProxyWebStreams,
    startPlayback,
    setActiveTab,
  } = useAppStore();

  const isTv = isTvPlatform();
  const channelPageSize = isTv ? PAGE_SIZE_CHANNELS_TV : PAGE_SIZE_CHANNELS_DEFAULT;
  const use24h = appearance.clockFormat === '24h';
  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const isKidsMode = activeProfile?.type === 'kids' || kidsModeOverride;

  const [view, setView] = useState<LiveTvView>('guide');
  const [sourceFilter, setSourceFilter] = useState<LiveSourceFilter>('all');
  const [publicChannels, setPublicChannels] = useState<M3UChannel[]>(
    cachedPublicChannels?.channels ?? [],
  );
  const [publicEpgUrls, setPublicEpgUrls] = useState<string[]>(
    cachedPublicChannels?.epgUrls ?? [],
  );
  const [publicNowNext, setPublicNowNext] = useState<
    Record<string, { now?: EpgProgram; next?: EpgProgram }>
  >(cachedPublicChannels?.nowPlayingByChannel ?? {});
  const [hoverPreviewChannelId, setHoverPreviewChannelId] = useState<string | null>(null);
  const [publicLoading, setPublicLoading] = useState(false);
  const [publicError, setPublicError] = useState<string | null>(null);
  const [publicPresets, setPublicPresets] = useState<PublicIptvPreset[]>(PUBLIC_IPTV_PRESETS);
  const [search, setSearch] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<string>(SPECIAL_ALL);
  const [showHiddenGroups, setShowHiddenGroups] = useState(false);
  const [visibleChannelCount, setVisibleChannelCount] = useState(
    () => (isTvPlatform() ? PAGE_SIZE_CHANNELS_TV : PAGE_SIZE_CHANNELS_DEFAULT),
  );
  const [selectedProgram, setSelectedProgram] = useState<{
    channel: M3UChannel;
    program: EpgProgram | null;
  } | null>(null);

  const [playlistLoading, setPlaylistLoading] = useState(false);
  const [playlistError, setPlaylistError] = useState<string | null>(null);

  const [epgPrograms, setEpgPrograms] = useState<Record<string, EpgProgram[]>>(
    cachedEpgData?.programsByChannel ?? {},
  );
  const [epgDisplayNames, setEpgDisplayNames] = useState<Record<string, string>>(
    cachedEpgData?.channelDisplayNames ?? {},
  );
  const [epgLoading, setEpgLoading] = useState(false);
  const [epgStatus, setEpgStatus] = useState<string | null>(
    cachedEpgData ? `${cachedEpgData.totalPrograms} guide entries loaded` : null,
  );

  // Live "Now" marker ticker (every 30s)
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const enabledPlaylists = useMemo(() => playlists.filter((p) => p.enabled), [playlists]);
  const xtreamPlaylists = useMemo(
    () =>
      enabledPlaylists.filter(
        (p) => p.kind === 'xtream' && p.xtreamServer && p.xtreamUsername && p.xtreamPassword,
      ),
    [enabledPlaylists],
  );

  // On-Demand (Xtream VOD) state
  const [vodPlaylistId, setVodPlaylistId] = useState<string>('');
  const [vodKind, setVodKind] = useState<'movie' | 'series'>('movie');
  const [vodCategories, setVodCategories] = useState<XtreamVodCategory[]>([]);
  const [vodCategoryId, setVodCategoryId] = useState<string>('all');
  const [vodItems, setVodItems] = useState<XtreamVodItem[]>([]);
  const [vodTotal, setVodTotal] = useState(0);
  const [vodVisibleCount, setVodVisibleCount] = useState(PAGE_SIZE_VOD);
  const [vodLoading, setVodLoading] = useState(false);
  const [vodError, setVodError] = useState<string | null>(null);

  // Series detail modal state
  const [activeSeries, setActiveSeries] = useState<XtreamVodItem | null>(null);
  const [seriesSeasons, setSeriesSeasons] = useState<XtreamSeriesSeason[]>([]);
  const [seriesPlot, setSeriesPlot] = useState<string | undefined>();
  const [seriesBackdrop, setSeriesBackdrop] = useState<string | undefined>();
  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number>(1);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);

  const autoHydratedRef = useRef(false);
  const autoEpgRef = useRef(false);

  const activeVodPlaylist = useMemo(() => {
    return (
      xtreamPlaylists.find((p) => p.id === vodPlaylistId) ??
      xtreamPlaylists[0] ??
      null
    );
  }, [xtreamPlaylists, vodPlaylistId]);

  useEffect(() => {
    if (!vodPlaylistId && xtreamPlaylists[0]) {
      setVodPlaylistId(xtreamPlaylists[0].id);
    }
  }, [vodPlaylistId, xtreamPlaylists]);

  const refreshAllPlaylists = useCallback(async () => {
    if (enabledPlaylists.length === 0) {
      setByoChannels([]);
      return;
    }
    setPlaylistLoading(true);
    setPlaylistError(null);
    const merged: M3UChannel[] = [];
    const discoveredEpgs: string[] = [];
    let failed = 0;

    await Promise.allSettled(
      enabledPlaylists.map(async (pl) => {
        try {
          const { channels, embeddedEpgUrls } = await parseM3uPlaylistWithMeta(pl, titleOptimizer);
          merged.push(...channels);
          discoveredEpgs.push(...embeddedEpgUrls);
        } catch {
          failed++;
        }
      }),
    );

    if (merged.length > 0) {
      setByoChannels(merged);
    } else if (failed > 0) {
      setPlaylistError(`Could not load ${failed} playlist(s). Check URL/credentials or Worker proxy.`);
    }

    if (discoveredEpgs.length > 0) {
      const existing = new Set(epgSources.map((s) => s.url.trim().toLowerCase()));
      const next = [...epgSources];
      let added = 0;
      for (const u of discoveredEpgs) {
        const key = u.trim().toLowerCase();
        if (existing.has(key)) continue;
        existing.add(key);
        next.push({
          id: `epg-auto-${Date.now()}-${added}`,
          name: 'Playlist EPG',
          url: u,
          enabled: true,
        });
        added++;
      }
      if (added > 0) setEpgSources(next);
    }

    setPlaylistLoading(false);
  }, [enabledPlaylists, titleOptimizer, setByoChannels, epgSources, setEpgSources]);

  // Load the Worker-served public IPTV preset list so playlist presets can be
  // updated server-side without rebuilding the app. Falls back to built-in defaults.
  useEffect(() => {
    let cancelled = false;
    void fetchPublicLiveTvPresets()
      .then((res) => {
        if (!cancelled && Array.isArray(res.presets) && res.presets.length > 0) {
          setPublicPresets(res.presets);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshPublicChannels = useCallback(
    async (force = false) => {
      if (!includePublicLiveTv || enabledPublicLivePresets.length === 0) {
        setPublicChannels([]);
        setPublicError(null);
        return;
      }
      const sig = [...enabledPublicLivePresets].sort().join(',');
      if (
        !force &&
        cachedPublicChannels &&
        cachedPublicChannels.signature === sig &&
        Date.now() - cachedPublicChannels.fetchedAt < 10 * 60_000
      ) {
        setPublicChannels(cachedPublicChannels.channels);
        setPublicEpgUrls(cachedPublicChannels.epgUrls ?? []);
        setPublicNowNext(cachedPublicChannels.nowPlayingByChannel ?? {});
        return;
      }
      setPublicLoading(true);
      setPublicError(null);
      try {
        const res = await fetchPublicLiveTvChannels(enabledPublicLivePresets);
        setPublicChannels(res.channels);
        setPublicEpgUrls(res.epgUrls ?? []);
        setPublicNowNext(res.nowPlayingByChannel ?? {});
        cachedPublicChannels = {
          signature: sig,
          fetchedAt: Date.now(),
          channels: res.channels,
          epgUrls: res.epgUrls,
          nowPlayingByChannel: res.nowPlayingByChannel,
        };
        if (res.channels.length === 0 && res.errors.length > 0) {
          setPublicError(res.errors[0]);
        }
      } catch (err) {
        setPublicError(
          err instanceof Error ? err.message : 'Could not load public IPTV playlists',
        );
      } finally {
        setPublicLoading(false);
      }
    },
    [includePublicLiveTv, enabledPublicLivePresets],
  );

  useEffect(() => {
    void refreshPublicChannels(false);
  }, [refreshPublicChannels]);

  // Combined channel list honoring source filter (BYO prioritized ahead of public FTA)
  const allChannels = useMemo(() => {
    let base: M3UChannel[];
    if (sourceFilter === 'byo') {
      base = byoChannels;
    } else if (sourceFilter === 'public') {
      base = publicChannels;
    } else {
      const seen = new Set<string>();
      const merged: M3UChannel[] = [];
      for (const ch of byoChannels) {
        const key = ch.url.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(ch);
      }
      if (includePublicLiveTv) {
        for (const ch of publicChannels) {
          const key = ch.url.trim().toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push(ch);
        }
      }
      base = merged;
    }

    // Drop DASH-only / ClearKey-DRM / player-locked streams from all sources (including
    // previously stored channels parsed before this filter existed).
    base = base.filter(
      (ch) =>
        !isBlockedDrmOrDashStream({
          url: ch.url,
          name: ch.name,
          title: ch.cleanName,
          description: ch.groupTitle,
        }),
    );

    if (isKidsMode) {
      return base.filter((ch) => {
        const label = `${ch.name} ${ch.cleanName} ${ch.groupTitle ?? ''}`;
        if (!KIDS_LIVE_CHANNEL_RE.test(label)) return false;
        // Reject channels whose names indicate news/sports/adult/crime content even when
        // the group carries a "family" style word.
        return !KIDS_LIVE_CHANNEL_BLOCK_RE.test(`${ch.name} ${ch.cleanName}`);
      });
    }
    return base;
  }, [byoChannels, publicChannels, includePublicLiveTv, sourceFilter, isKidsMode]);

  const effectiveEpgUrls = useMemo(() => {
    const out: Array<{ url: string; shiftMinutes?: number }> = [];
    const seen = new Set<string>();
    for (const src of epgSources) {
      if (!src.enabled || !/^https?:\/\//i.test(src.url.trim())) continue;
      const key = src.url.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ url: src.url.trim(), shiftMinutes: src.shiftMinutes ?? 0 });
    }
    for (const pl of xtreamPlaylists) {
      const url = buildXtreamEpgUrl(pl.xtreamServer!, pl.xtreamUsername!, pl.xtreamPassword!);
      const key = url.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ url, shiftMinutes: 0 });
    }
    for (const url of publicEpgUrls) {
      const trimmed = url.trim();
      if (!trimmed || !/^https?:\/\//i.test(trimmed)) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ url: trimmed, shiftMinutes: 0 });
    }
    // Preset-declared guides (e.g. iptv-org's US guide) always apply to public channels,
    // even if the channel list came from an older cache entry without epgUrls.
    if (includePublicLiveTv) {
      for (const preset of publicPresets) {
        if (!enabledPublicLivePresets.includes(preset.id)) continue;
        const trimmed = (preset.epgUrl ?? '').trim();
        if (!trimmed || !/^https?:\/\//i.test(trimmed)) continue;
        const key = trimmed.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ url: trimmed, shiftMinutes: 0 });
      }
    }
    return out.slice(0, 6);
  }, [
    epgSources,
    xtreamPlaylists,
    publicEpgUrls,
    includePublicLiveTv,
    publicPresets,
    enabledPublicLivePresets,
  ]);

  const refreshEpg = useCallback(
    async (force = false) => {
      if (effectiveEpgUrls.length === 0) {
        setEpgStatus('No EPG sources configured');
        return;
      }
      const sig = JSON.stringify(effectiveEpgUrls.map((u) => u.url));
      if (!force && cachedEpgData && cachedEpgData.signature === sig && Date.now() - cachedEpgData.fetchedAt < 10 * 60_000) {
        setEpgPrograms(cachedEpgData.programsByChannel);
        setEpgDisplayNames(cachedEpgData.channelDisplayNames);
        setEpgStatus(`${cachedEpgData.totalPrograms} guide entries (cached)`);
        return;
      }

      setEpgLoading(true);
      setEpgStatus('Loading XMLTV guide...');
      try {
        const channelIds = Array.from(
          new Set(
            allChannels
              .map((c) => c.tvgId?.trim())
              .filter((id): id is string => Boolean(id)),
          ),
        ).slice(0, 600);
        const channelNames = Array.from(
          new Set(allChannels.slice(0, 600).map((c) => (c.cleanName || c.name).trim())),
        ).filter(Boolean);

        const res = await fetchLiveTvEpg({
          epgUrls: effectiveEpgUrls,
          channelIds,
          channelNames,
          windowHours: 18,
          compact: true,
        });
        setEpgPrograms(res.programsByChannel);
        setEpgDisplayNames(res.channelDisplayNames);
        cachedEpgData = {
          signature: sig,
          fetchedAt: Date.now(),
          programsByChannel: res.programsByChannel,
          channelDisplayNames: res.channelDisplayNames,
          totalPrograms: res.totalPrograms,
        };
        const matchedChannels = Object.keys(res.programsByChannel).length;
        setEpgStatus(
          res.totalPrograms > 0
            ? `${matchedChannels} channels · ${res.totalPrograms} programs from ${res.sourcesLoaded} guide(s)`
            : res.errors.length > 0
              ? `Guide error: ${res.errors[0]}`
              : 'No matching guide entries found',
        );
      } catch (err) {
        setEpgStatus(err instanceof Error ? err.message : 'Failed to load EPG guide');
      } finally {
        setEpgLoading(false);
      }
    },
    [effectiveEpgUrls, allChannels],
  );

  // Auto-hydrate playlists once if configured but channels not loaded yet
  useEffect(() => {
    if (autoHydratedRef.current) return;
    if (enabledPlaylists.length > 0 && byoChannels.length === 0) {
      autoHydratedRef.current = true;
      void refreshAllPlaylists();
    }
  }, [enabledPlaylists.length, byoChannels.length, refreshAllPlaylists]);

  // Auto-load EPG once channels or sources are present
  useEffect(() => {
    if (autoEpgRef.current) return;
    if (effectiveEpgUrls.length > 0 && allChannels.length > 0) {
      autoEpgRef.current = true;
      void refreshEpg(false);
    }
  }, [effectiveEpgUrls.length, allChannels.length, refreshEpg]);

  // If the guide source list changes after the first EPG pass (e.g. public guides
  // arrive with the playlist), re-fetch so public channels get guide data too.
  const epgSigRef = useRef<string>('');
  useEffect(() => {
    const sig = effectiveEpgUrls.map((u) => u.url).join('|');
    if (!sig || sig === epgSigRef.current) return;
    epgSigRef.current = sig;
    if (autoEpgRef.current) {
      void refreshEpg(false);
    }
  }, [effectiveEpgUrls, refreshEpg]);

  // O(1) normalized EPG index supporting exact IDs, base IDs (no @SD/@HD), and cleaned display names.
  const epgIndex = useMemo(() => {
    const exactId = new Map<string, EpgProgram[]>();
    const baseId = new Map<string, EpgProgram[]>();
    for (const [k, progs] of Object.entries(epgPrograms)) {
      const lower = k.toLowerCase();
      if (!exactId.has(lower)) exactId.set(lower, progs);
      const base = normalizeEpgChannelId(lower);
      if (base && !baseId.has(base)) baseId.set(base, progs);
    }
    const displayMap = new Map<string, string>();
    for (const [k, v] of Object.entries(epgDisplayNames)) {
      const lower = k.toLowerCase();
      if (!displayMap.has(lower)) displayMap.set(lower, v);
      const norm = normalizeEpgChannelName(k);
      if (norm && !displayMap.has(norm)) displayMap.set(norm, v);
    }
    return { exactId, baseId, displayMap };
  }, [epgPrograms, epgDisplayNames]);

  // Lookup EPG programs for a channel by exact/normalized tvgId, cleanName, or raw name
  const programsForChannel = useCallback(
    (ch: M3UChannel): EpgProgram[] => {
      if (ch.tvgId) {
        const lower = ch.tvgId.trim().toLowerCase();
        const direct = epgIndex.exactId.get(lower);
        if (direct) return direct;
        const base = normalizeEpgChannelId(lower);
        const byBase = base ? epgIndex.baseId.get(base) : undefined;
        if (byBase) return byBase;
      }
      for (const rawName of [ch.cleanName, ch.name]) {
        if (!rawName) continue;
        const lower = rawName.trim().toLowerCase();
        const mapped =
          epgIndex.displayMap.get(lower) ??
          epgIndex.displayMap.get(normalizeEpgChannelName(rawName));
        if (mapped) {
          const mLower = mapped.toLowerCase();
          const hit =
            epgIndex.exactId.get(mLower) ??
            epgIndex.baseId.get(normalizeEpgChannelId(mLower));
          if (hit) return hit;
        }
      }
      // Fallback: Worker-attached now/next for public channels (no full guide loaded).
      const pub = publicNowNext[ch.id];
      if (pub) {
        const list: EpgProgram[] = [];
        if (pub.now) list.push(pub.now);
        if (pub.next) list.push(pub.next);
        if (list.length > 0) return list;
      }
      return [];
    },
    [epgIndex, publicNowNext],
  );

  // Case-insensitive sets for favorites/hidden matching
  const favChannelSet = useMemo(
    () => new Set(favoriteChannels.map((k) => k.toLowerCase())),
    [favoriteChannels],
  );
  const favGroupSet = useMemo(
    () => new Set(favoriteLiveGroups.map((g) => g.toLowerCase())),
    [favoriteLiveGroups],
  );
  const hiddenGroupSet = useMemo(
    () => new Set(hiddenLiveGroups.map((g) => g.toLowerCase())),
    [hiddenLiveGroups],
  );

  // Build ordered group list with counts
  const groupsSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ch of allChannels) {
      const grp = (ch.groupTitle || 'Ungrouped').trim();
      counts.set(grp, (counts.get(grp) ?? 0) + 1);
    }
    const all = Array.from(counts.entries()).map(([name, count]) => ({
      name,
      count,
      isFav: favGroupSet.has(name.toLowerCase()),
      isHidden: hiddenGroupSet.has(name.toLowerCase()),
    }));
    all.sort((a, b) => {
      if (a.isFav !== b.isFav) return a.isFav ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return all;
  }, [allChannels, favGroupSet, hiddenGroupSet]);

  const favChannelCount = useMemo(
    () => allChannels.filter((ch) => favChannelSet.has(channelKey(ch))).length,
    [allChannels, favChannelSet],
  );

  // Favorites that currently have a guide entry (what's on right now / up next).
  const nowOnFavorites = useMemo(() => {
    return allChannels
      .filter((ch) => favChannelSet.has(channelKey(ch)))
      .map((ch) => {
        const progs = programsForChannel(ch);
        const nowProg = progs.find((p) => p.startMs <= nowMs && p.endMs > nowMs);
        const nextProg = progs.find((p) => p.startMs > nowMs);
        return { ch, nowProg, nextProg };
      })
      .filter((entry) => Boolean(entry.nowProg || entry.nextProg))
      .slice(0, 25);
  }, [allChannels, favChannelSet, programsForChannel, nowMs]);

  const recentChannelCount = useMemo(() => {
    const set = new Set(recentChannels.map((k) => k.toLowerCase()));
    return allChannels.filter((ch) => set.has(channelKey(ch))).length;
  }, [allChannels, recentChannels]);

  const filteredChannels = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = allChannels;

    if (selectedGroup === SPECIAL_FAV) {
      list = list.filter((ch) => favChannelSet.has(channelKey(ch)));
    } else if (selectedGroup === SPECIAL_RECENT) {
      const order = new Map(recentChannels.map((k, idx) => [k.toLowerCase(), idx]));
      list = list
        .filter((ch) => order.has(channelKey(ch)))
        .sort((a, b) => (order.get(channelKey(a)) ?? 999) - (order.get(channelKey(b)) ?? 999));
    } else if (selectedGroup === SPECIAL_ALL) {
      if (!showHiddenGroups) {
        list = list.filter(
          (ch) => !hiddenGroupSet.has(((ch.groupTitle || 'Ungrouped').trim()).toLowerCase()),
        );
      }
    } else {
      list = list.filter(
        (ch) => (ch.groupTitle || 'Ungrouped').trim() === selectedGroup,
      );
    }

    if (q) {
      list = list.filter((ch) => {
        if (
          (ch.cleanName || '').toLowerCase().includes(q) ||
          (ch.name || '').toLowerCase().includes(q) ||
          (ch.groupTitle || '').toLowerCase().includes(q)
        ) {
          return true;
        }
        // Also match what's playing/up next so you can search by programme title.
        return programsForChannel(ch).some(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            (p.description ?? '').toLowerCase().includes(q),
        );
      });
    }

    return list;
  }, [
    allChannels,
    selectedGroup,
    search,
    favChannelSet,
    recentChannels,
    showHiddenGroups,
    hiddenGroupSet,
    programsForChannel,
  ]);

  useEffect(() => {
    setVisibleChannelCount(channelPageSize);
  }, [selectedGroup, search, view, channelPageSize]);

  const playChannel = useCallback(
    (ch: M3UChannel) => {
      const key = channelKey(ch);
      recordRecentChannel(key);
      const primary = channelToStream(ch);
      const normName = (ch.cleanName || ch.name).trim().toLowerCase();
      const backupStreams = allChannels
        .filter(
          (other) =>
            other.id !== ch.id && (other.cleanName || other.name).trim().toLowerCase() === normName,
        )
        .slice(0, 8)
        .map(channelToStream);

      startPlayback({
        mediaId: `live-${key}`,
        mediaType: 'channel',
        title: ch.cleanName || ch.name,
        poster: ch.logo,
        currentStream: primary,
        versions: [primary, ...backupStreams],
        cast: [],
        initialPositionSec: 0,
        isLive: true,
      });
    },
    [allChannels, recordRecentChannel, startPlayback],
  );

  // Load Xtream On-Demand catalog when switching into On Demand view or changing filters
  const loadVodCatalog = useCallback(async () => {
    if (!activeVodPlaylist) return;
    setVodLoading(true);
    setVodError(null);
    try {
      const res = await fetchXtreamCatalog({
        server: activeVodPlaylist.xtreamServer!,
        username: activeVodPlaylist.xtreamUsername!,
        password: activeVodPlaylist.xtreamPassword!,
        kind: vodKind,
        categoryId: vodCategoryId,
        optimizerConfig: titleOptimizer,
      });
      setVodCategories(res.categories);
      setVodItems(res.items);
      setVodTotal(res.total);
      setVodVisibleCount(PAGE_SIZE_VOD);
    } catch (err) {
      setVodError(err instanceof Error ? err.message : 'Failed to load Xtream On-Demand catalog');
      setVodItems([]);
    } finally {
      setVodLoading(false);
    }
  }, [activeVodPlaylist, vodKind, vodCategoryId, titleOptimizer]);

  useEffect(() => {
    if (view !== 'ondemand' || !activeVodPlaylist) return;
    void loadVodCatalog();
  }, [view, activeVodPlaylist, vodKind, vodCategoryId, loadVodCatalog]);

  const filteredVodItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vodItems;
    return vodItems.filter(
      (item) =>
        item.cleanName.toLowerCase().includes(q) || item.name.toLowerCase().includes(q),
    );
  }, [vodItems, search]);

  const openVodItem = async (item: XtreamVodItem) => {
    if (item.kind === 'movie' && item.streamUrl) {
      const stream: ResolvedStream = {
        id: `xtream-vod-${item.id}`,
        addonId: activeVodPlaylist?.id ?? 'xtream',
        addonName: activeVodPlaylist?.name ?? 'Xtream VOD',
        rawTitle: item.name,
        cleanTitle: item.cleanName,
        url: item.streamUrl,
        badges: {},
        webCompatible: /\.(mp4|m3u8)(\?|$)/i.test(item.streamUrl),
      };
      startPlayback({
        mediaId: `xtream-movie-${item.id}`,
        mediaType: 'movie',
        title: item.cleanName,
        releaseYear: item.year,
        poster: item.poster,
        currentStream: stream,
        versions: [stream],
        cast: [],
        initialPositionSec: 0,
        isLive: false,
      });
      return;
    }

    if (item.kind === 'series' && activeVodPlaylist) {
      setActiveSeries(item);
      setSeriesSeasons([]);
      setSeriesPlot(item.plot);
      setSeriesBackdrop(item.poster);
      setSeriesError(null);
      setSeriesLoading(true);
      try {
        const info = await fetchXtreamSeriesInfo({
          server: activeVodPlaylist.xtreamServer!,
          username: activeVodPlaylist.xtreamUsername!,
          password: activeVodPlaylist.xtreamPassword!,
          seriesId: item.id,
        });
        setSeriesSeasons(info.seasons);
        if (info.plot) setSeriesPlot(info.plot);
        if (info.backdrop) setSeriesBackdrop(info.backdrop);
        if (info.seasons[0]) setSelectedSeasonNum(info.seasons[0].season);
      } catch (err) {
        setSeriesError(err instanceof Error ? err.message : 'Failed to load episodes');
      } finally {
        setSeriesLoading(false);
      }
    }
  };

  const playSeriesEpisode = (seasonNum: number, epIndex: number) => {
    if (!activeSeries) return;
    const season = seriesSeasons.find((s) => s.season === seasonNum);
    if (!season) return;
    const ep = season.episodes[epIndex];
    if (!ep) return;

    const episodesList: StremioVideoEpisode[] = season.episodes.map((e) => ({
      id: `xtream-ep-${e.id}`,
      title: e.title,
      season: e.season,
      episode: e.episode,
      thumbnail: e.thumbnail ?? activeSeries.poster,
      overview: e.overview,
    }));

    const stream: ResolvedStream = {
      id: `xtream-ep-${ep.id}`,
      addonId: activeVodPlaylist?.id ?? 'xtream',
      addonName: activeVodPlaylist?.name ?? 'Xtream Series',
      rawTitle: `${activeSeries.cleanName} S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')} ${ep.title}`,
      cleanTitle: `${activeSeries.cleanName} - ${ep.title}`,
      url: ep.streamUrl,
      badges: {},
      webCompatible: /\.(mp4|m3u8)(\?|$)/i.test(ep.streamUrl),
    };

    setActiveSeries(null);
    startPlayback({
      mediaId: `xtream-series-${activeSeries.id}`,
      mediaType: 'series',
      title: activeSeries.cleanName,
      releaseYear: activeSeries.year,
      poster: activeSeries.poster,
      backdrop: seriesBackdrop ?? activeSeries.poster,
      season: ep.season,
      episode: ep.episode,
      episodeTitle: ep.title,
      currentStream: stream,
      versions: [stream],
      cast: [],
      initialPositionSec: 0,
      isLive: false,
      episodesList,
      currentEpisodeIndex: epIndex,
    });
  };

  // Timeline geometry
  const timelineStartMs = getTimelineStartMs(nowMs);
  const timelineEndMs = timelineStartMs + TIMELINE_MS;
  const timeTicks = useMemo(() => {
    const arr: number[] = [];
    for (let t = timelineStartMs; t < timelineEndMs; t += 30 * 60_000) {
      arr.push(t);
    }
    return arr;
  }, [timelineStartMs, timelineEndMs]);
  const nowOffsetPx = Math.max(
    0,
    Math.min(TIMELINE_WIDTH_PX, ((nowMs - timelineStartMs) / 3_600_000) * PIXELS_PER_HOUR),
  );

  const visibleChannels = filteredChannels.slice(0, visibleChannelCount);
  const activeSeason = seriesSeasons.find((s) => s.season === selectedSeasonNum) ?? seriesSeasons[0];

  const renderGroupRail = () => (
    <aside
      data-tv-col="true"
      className={`shrink-0 space-y-1 rounded-2xl border border-white/10 bg-zinc-950/60 p-2.5 ${
        isTv
          ? 'w-52 max-h-[76vh] overflow-y-auto'
          : 'w-full md:w-52 md:max-h-[72vh] md:overflow-y-auto lg:w-56'
      }`}
    >
      <button
        type="button"
        data-focusable="true"
        onClick={() => setSelectedGroup(SPECIAL_FAV)}
        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold transition ${
          selectedGroup === SPECIAL_FAV ? 'accent-bg' : 'text-zinc-200 hover:bg-white/10'
        }`}
      >
        <span className="flex items-center gap-2">
          <Star className="h-3.5 w-3.5" />
          Favorites
        </span>
        <span className="text-[11px] opacity-75">{favChannelCount}</span>
      </button>
      <button
        type="button"
        data-focusable="true"
        onClick={() => setSelectedGroup(SPECIAL_RECENT)}
        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold transition ${
          selectedGroup === SPECIAL_RECENT ? 'accent-bg' : 'text-zinc-200 hover:bg-white/10'
        }`}
      >
        <span className="flex items-center gap-2">
          <History className="h-3.5 w-3.5" />
          Recent
        </span>
        <span className="text-[11px] opacity-75">{recentChannelCount}</span>
      </button>
      <button
        type="button"
        data-focusable="true"
        onClick={() => setSelectedGroup(SPECIAL_ALL)}
        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold transition ${
          selectedGroup === SPECIAL_ALL ? 'accent-bg' : 'text-zinc-200 hover:bg-white/10'
        }`}
      >
        <span className="flex items-center gap-2">
          <Tv className="h-3.5 w-3.5" />
          All Channels
        </span>
        <span className="text-[11px] opacity-75">{allChannels.length}</span>
      </button>

      {groupsSummary.length > 0 && <div className="my-2 border-t border-white/10" />}

      <div className={isTv ? 'flex flex-col gap-1' : 'flex max-h-40 gap-1 overflow-x-auto pb-1 md:max-h-none md:flex-col md:overflow-x-visible'}>
        {groupsSummary
          .filter((g) => showHiddenGroups || !g.isHidden)
          .map((g) => (
            <div
              key={g.name}
              className={`group flex shrink-0 items-center gap-1 rounded-xl px-2 py-1.5 text-xs transition ${
                selectedGroup === g.name
                  ? 'accent-bg font-semibold'
                  : g.isHidden
                    ? 'text-zinc-500 hover:bg-white/5'
                    : 'text-zinc-300 hover:bg-white/10'
              }`}
            >
              <button
                type="button"
                data-focusable="true"
                onClick={() => setSelectedGroup(g.name)}
                className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
              >
                <span className="truncate">{g.name}</span>
                <span className="text-[10px] opacity-70">{g.count}</span>
              </button>
              {!isTv && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFavoriteLiveGroup(g.name);
                    }}
                    title={g.isFav ? 'Unstar group' : 'Pin favorite group'}
                    className={`hidden rounded p-0.5 lg:inline-flex ${
                      g.isFav ? 'text-amber-300' : 'text-zinc-500 opacity-0 group-hover:opacity-100 hover:text-amber-200'
                    }`}
                  >
                    <Star className={`h-3 w-3 ${g.isFav ? 'fill-amber-300' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleHiddenLiveGroup(g.name);
                    }}
                    title={g.isHidden ? 'Unhide group' : 'Hide group'}
                    className={`hidden rounded p-0.5 lg:inline-flex ${
                      g.isHidden ? 'text-rose-300' : 'text-zinc-500 opacity-0 group-hover:opacity-100 hover:text-white'
                    }`}
                  >
                    {g.isHidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </button>
                </>
              )}
            </div>
          ))}
      </div>

      {hiddenLiveGroups.length > 0 && (
        <button
          type="button"
          data-focusable="true"
          onClick={() => setShowHiddenGroups((v) => !v)}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-2 py-1.5 text-[11px] text-zinc-400 hover:text-white"
        >
          {showHiddenGroups ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
          <span>
            {showHiddenGroups ? 'Hide' : 'Show'} {hiddenLiveGroups.length} hidden
          </span>
        </button>
      )}
    </aside>
  );

  return (
    <div className="mx-auto max-w-[1680px] space-y-5 px-4 pb-16 pt-2 sm:px-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-white">
            <Tv className="h-6 w-6 accent-text" />
            <span>Live TV</span>
          </h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            {allChannels.length} channels ({byoChannels.length} private · {publicChannels.length} public FTA)
            {epgStatus ? ` · ${epgStatus}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View Mode Pills */}
          <div data-tv-row="true" className="flex items-center rounded-full border border-white/15 bg-zinc-950/70 p-1">
            {(
              [
                { id: 'guide', label: 'TV Guide', icon: <CalendarClock className="h-3.5 w-3.5" /> },
                { id: 'channels', label: 'Channels', icon: <Grid className="h-3.5 w-3.5" /> },
                { id: 'ondemand', label: 'On Demand', icon: <Film className="h-3.5 w-3.5" /> },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-focusable="true"
                onClick={() => setView(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  view === tab.id ? 'accent-bg' : 'text-zinc-300 hover:text-white'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                view === 'ondemand'
                  ? 'Search movies & series...'
                  : 'Search channels or what’s playing...'
              }
              className="w-44 rounded-full border border-white/15 bg-zinc-950/80 py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none sm:w-56"
            />
          </div>

          {view !== 'ondemand' && (
            <>
              <button
                type="button"
                data-focusable="true"
                onClick={() => void refreshAllPlaylists()}
                disabled={playlistLoading}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${playlistLoading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Playlists</span>
              </button>
              <button
                type="button"
                data-focusable="true"
                onClick={() => void refreshEpg(true)}
                disabled={epgLoading}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-50"
              >
                <CalendarClock className={`h-3.5 w-3.5 ${epgLoading ? 'animate-pulse' : ''}`} />
                <span className="hidden sm:inline">Refresh EPG</span>
              </button>
            </>
          )}
        </div>
      </div>

      {(playlistError || publicError) && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          {playlistError || publicError}
        </div>
      )}

      {isKidsMode && (
        <div className="rounded-xl border border-sky-400/30 bg-sky-500/10 px-4 py-2 text-xs font-medium text-sky-200">
          Kids Mode is active — showing family & kids channels only. Enable the <strong>Kids</strong> free public preset below for more cartoons.
        </div>
      )}

      {/* Free Public M3U Playlists Bar */}
      {view !== 'ondemand' && (
        <div className="rounded-2xl border border-white/10 bg-zinc-950/60 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${byoChannels.length + (includePublicLiveTv ? publicChannels.length : 0)})` },
                  { id: 'byo', label: `My Playlists (${byoChannels.length})` },
                  { id: 'public', label: `Free Public TV (${publicChannels.length})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    setSourceFilter(f.id);
                    setSelectedGroup(SPECIAL_ALL);
                  }}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                    sourceFilter === f.id
                      ? 'accent-bg'
                      : 'border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-focusable="true"
                onClick={() => setIncludePublicLiveTv(!includePublicLiveTv)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  includePublicLiveTv
                    ? 'border border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                    : 'border border-white/10 bg-zinc-900 text-zinc-400'
                }`}
              >
                <Globe className="h-3 w-3" />
                <span>Public Free TV: {includePublicLiveTv ? 'On' : 'Off'}</span>
              </button>
              {includePublicLiveTv && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => void refreshPublicChannels(true)}
                  disabled={publicLoading}
                  title="Refresh public IPTV lists"
                  className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/15 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${publicLoading ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">{publicLoading ? 'Loading…' : 'Reload'}</span>
                </button>
              )}
            </div>
          </div>

          {includePublicLiveTv && (
            <div data-tv-row="true" className="flex flex-wrap items-center gap-1.5">
              {publicPresets.map((preset) => {
                const active = enabledPublicLivePresets.includes(preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-focusable="true"
                    title={preset.description}
                    onClick={() => togglePublicLivePreset(preset.id)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                      active
                        ? 'border-white/50 bg-white/15 text-white'
                        : 'border-white/10 bg-zinc-900/60 text-zinc-400 hover:border-white/25 hover:text-zinc-200'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {preset.shortName}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Selected Program Quick Preview Banner */}
      {selectedProgram && view === 'guide' && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/15 bg-zinc-900/90 px-4 py-3 backdrop-blur-md">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-white">
                {selectedProgram.program?.title || `${selectedProgram.channel.cleanName} Live`}
              </span>
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-300">
                {selectedProgram.channel.cleanName}
              </span>
              {selectedProgram.program && (
                <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                  <Clock className="h-3 w-3" />
                  {formatClockTime(selectedProgram.program.startMs, use24h)} –{' '}
                  {formatClockTime(selectedProgram.program.endMs, use24h)}
                </span>
              )}
              {selectedProgram.program?.category && (
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-zinc-300">
                  {selectedProgram.program.category}
                </span>
              )}
            </div>
            {selectedProgram.program?.description && (
              <p className="line-clamp-2 text-[11px] text-zinc-400">
                {selectedProgram.program.description}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-focusable="true"
              onClick={() => playChannel(selectedProgram.channel)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-bold text-black hover:bg-zinc-200"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Watch Live
            </button>
            <button
              type="button"
              onClick={() => setSelectedProgram(null)}
              className="rounded-full bg-white/10 p-1.5 text-zinc-300 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Empty State when no Live TV channels are loaded (for Guide & Channels views) */}
      {view !== 'ondemand' && allChannels.length === 0 && !playlistLoading && !publicLoading && (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-white/15 bg-zinc-950/50 px-6 py-16 text-center">
          <Tv className="mb-3 h-10 w-10 text-zinc-500" />
          <h2 className="text-lg font-bold text-white">No Live TV channels loaded yet</h2>
          <p className="mt-1.5 max-w-md text-xs text-zinc-400">
            Add an M3U playlist or Xtream Codes login under <strong>Settings → Playlists</strong>,
            or import your <code className="rounded bg-white/10 px-1 py-0.5 text-[10px]">Nuvio Live TV backup.json</code>{' '}
            under <strong>Settings → Transfer</strong> to bring over playlists, EPG guides, and favorites.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              data-focusable="true"
              onClick={() => setActiveTab('settings')}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-xs font-bold text-black hover:bg-zinc-200"
            >
              <Settings className="h-3.5 w-3.5" />
              Open Settings
            </button>
            {enabledPlaylists.length > 0 && (
              <button
                type="button"
                data-focusable="true"
                onClick={() => void refreshAllPlaylists()}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Load {enabledPlaylists.length} Saved Playlist(s)
              </button>
            )}
          </div>
        </div>
      )}

      {/* NOW ON MY FAVORITES */}
      {view === 'guide' && allChannels.length > 0 && nowOnFavorites.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-white/10 bg-zinc-950/60 p-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Now on your favorites
            </h2>
            <span className="text-[10px] text-zinc-500">{nowOnFavorites.length} channels</span>
          </div>
          <div data-tv-row="true" className="flex gap-2 overflow-x-auto pb-1">
            {nowOnFavorites.map(({ ch, nowProg, nextProg }) => (
              <button
                key={`fav-now-${ch.id}`}
                type="button"
                data-focusable="true"
                data-tv-card="true"
                onClick={() => playChannel(ch)}
                className="flex w-60 shrink-0 flex-col gap-1 rounded-xl border border-white/10 bg-white/5 p-2.5 text-left transition hover:border-white/30 hover:bg-white/10"
              >
                <div className="flex items-center gap-2">
                  {ch.logo ? (
                    <img
                      src={ch.logo}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-7 w-7 shrink-0 rounded-lg bg-zinc-950 object-contain p-0.5"
                    />
                  ) : (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-[9px] font-bold text-zinc-300">
                      {(ch.cleanName || ch.name).slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <span className="truncate text-xs font-semibold text-white">
                    {ch.cleanName || ch.name}
                  </span>
                </div>
                <div className="truncate text-[11px] text-zinc-200">
                  {nowProg ? nowProg.title : 'Live stream'}
                </div>
                <div className="truncate text-[10px] text-zinc-500">
                  {nowProg
                    ? `${formatClockTime(nowProg.startMs, use24h)} – ${formatClockTime(nowProg.endMs, use24h)}`
                    : 'No guide data'}
                  {nextProg ? ` · Next: ${nextProg.title}` : ''}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* VIEW 1: EPG TV GUIDE GRID */}
      {view === 'guide' && allChannels.length > 0 && (
        <div className={isTv ? 'flex flex-row gap-4' : 'flex flex-col gap-4 md:flex-row'}>
          {renderGroupRail()}

          <div className="min-w-0 flex-1 space-y-3">
            <div className="overflow-x-auto rounded-2xl border border-white/10 bg-zinc-950/70">
              <div style={{ width: `${220 + TIMELINE_WIDTH_PX}px` }} className="relative">
                {/* Timeline Header */}
                <div className="sticky top-0 z-20 flex border-b border-white/10 bg-zinc-950/95 backdrop-blur">
                  <div className="sticky left-0 z-30 flex w-[220px] shrink-0 items-center justify-between border-r border-white/10 bg-zinc-950 px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    <span>Channel</span>
                    <span>{filteredChannels.length}</span>
                  </div>
                  <div className="relative flex" style={{ width: `${TIMELINE_WIDTH_PX}px` }}>
                    {timeTicks.map((t) => (
                      <div
                        key={t}
                        style={{ width: `${PIXELS_PER_HOUR / 2}px` }}
                        className="shrink-0 border-r border-white/5 px-2.5 py-2.5 text-[11px] font-semibold text-zinc-300"
                      >
                        {formatClockTime(t, use24h)}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Live "Now" Vertical Indicator */}
                <div
                  className="pointer-events-none absolute bottom-0 top-9 z-10 w-[2px] bg-rose-500/80 shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                  style={{ left: `${220 + nowOffsetPx}px` }}
                />

                {/* Channel Rows */}
                {visibleChannels.length === 0 ? (
                  <div className="px-6 py-12 text-center text-xs text-zinc-400">
                    No channels match your current filter.
                  </div>
                ) : (
                  visibleChannels.map((ch) => {
                    const key = channelKey(ch);
                    const isFav = favChannelSet.has(key);
                    const progs = programsForChannel(ch).filter(
                      (p) => p.endMs > timelineStartMs && p.startMs < timelineEndMs,
                    );

                    return (
                      <div
                        key={ch.id}
                        className="flex border-b border-white/5 hover:bg-white/[0.03]"
                      >
                        {/* Sticky Channel Header */}
                        <div className="sticky left-0 z-20 flex w-[220px] shrink-0 items-center gap-2 border-r border-white/10 bg-zinc-950/95 px-2.5 py-2">
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => playChannel(ch)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            {ch.logo ? (
                              <img
                                src={ch.logo}
                                alt=""
                                loading="lazy"
                      decoding="async"
                                className="h-8 w-8 shrink-0 rounded-lg bg-zinc-900 object-contain p-0.5"
                              />
                            ) : (
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-[10px] font-bold text-zinc-300">
                                {(ch.cleanName || ch.name).slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1">
                                {ch.channelNumber && (
                                  <span className="text-[10px] font-bold text-zinc-500">
                                    {ch.channelNumber}
                                  </span>
                                )}
                                <span className="truncate text-xs font-semibold text-white">
                                  {ch.cleanName || ch.name}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                                {ch.badges?.resolution && (
                                  <span className="rounded bg-white/10 px-1 text-[9px] font-bold text-zinc-200">
                                    {ch.badges.resolution}
                                  </span>
                                )}
                                <span className="truncate">{ch.groupTitle || 'Live'}</span>
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleFavoriteChannel(key)}
                            title={isFav ? 'Remove favorite' : 'Favorite channel'}
                            className="shrink-0 rounded p-1 text-zinc-500 hover:text-amber-300"
                          >
                            <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
                          </button>
                        </div>

                        {/* Program Timeline Row */}
                        <div className="relative h-14 shrink-0" style={{ width: `${TIMELINE_WIDTH_PX}px` }}>
                          {progs.length === 0 ? (
                            <button
                              type="button"
                              onClick={() => playChannel(ch)}
                              className="absolute inset-y-1.5 left-1 right-1 flex items-center justify-between rounded-lg border border-white/5 bg-white/[0.03] px-3 text-left text-[11px] text-zinc-400 hover:border-white/20 hover:bg-white/10 hover:text-white"
                            >
                              <span className="truncate">Live Broadcast — Click to watch</span>
                              <Play className="h-3 w-3 shrink-0 opacity-60" />
                            </button>
                          ) : (
                            progs.map((p, idx) => {
                              const clippedStart = Math.max(p.startMs, timelineStartMs);
                              const clippedEnd = Math.min(p.endMs, timelineEndMs);
                              const leftPx =
                                ((clippedStart - timelineStartMs) / 3_600_000) * PIXELS_PER_HOUR;
                              const widthPx = Math.max(
                                46,
                                ((clippedEnd - clippedStart) / 3_600_000) * PIXELS_PER_HOUR - 3,
                              );
                              const isLiveNow = p.startMs <= nowMs && p.endMs > nowMs;
                              const progressPct = isLiveNow
                                ? Math.min(100, Math.max(0, ((nowMs - p.startMs) / (p.endMs - p.startMs)) * 100))
                                : 0;

                              return (
                                <button
                                  key={`${ch.id}-${p.startMs}-${idx}`}
                                  type="button"
                                  onClick={() => setSelectedProgram({ channel: ch, program: p })}
                                  onDoubleClick={() => playChannel(ch)}
                                  style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                                  className={`absolute inset-y-1.5 overflow-hidden rounded-lg border px-2.5 py-1 text-left transition ${
                                    isLiveNow
                                      ? 'border-[var(--accent)]/60 bg-white/12 text-white hover:bg-white/20'
                                      : 'border-white/10 bg-zinc-900/90 text-zinc-300 hover:border-white/30 hover:bg-zinc-800/90'
                                  }`}
                                >
                                  {isLiveNow && (
                                    <div
                                      className="pointer-events-none absolute inset-y-0 left-0 bg-[var(--accent)]/15"
                                      style={{ width: `${progressPct}%` }}
                                    />
                                  )}
                                  <div className="relative truncate text-[11px] font-semibold">
                                    {p.title}
                                  </div>
                                  <div className="relative truncate text-[10px] text-zinc-400">
                                    {formatClockTime(p.startMs, use24h)} – {formatClockTime(p.endMs, use24h)}
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {filteredChannels.length > visibleChannelCount && (
              <div className="flex justify-center">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setVisibleChannelCount((c) => c + channelPageSize)}
                  className="rounded-full border border-white/15 bg-white/10 px-5 py-2 text-xs font-semibold text-white hover:bg-white/20"
                >
                  Show more channels ({filteredChannels.length - visibleChannelCount} remaining)
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: CHANNELS FAST GRID */}
      {view === 'channels' && allChannels.length > 0 && (
        <div className={isTv ? 'flex flex-row gap-4' : 'flex flex-col gap-4 md:flex-row'}>
          {renderGroupRail()}

          <div className="min-w-0 flex-1 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
              {visibleChannels.map((ch) => {
                const key = channelKey(ch);
                const isFav = favChannelSet.has(key);
                const channelProgs = programsForChannel(ch);
                const nowProg = channelProgs.find(
                  (p) => p.startMs <= nowMs && p.endMs > nowMs,
                );
                const nextProg = channelProgs.find((p) => p.startMs > nowMs);
                const pct = nowProg
                  ? Math.min(
                      100,
                      Math.max(0, ((nowMs - nowProg.startMs) / (nowProg.endMs - nowProg.startMs)) * 100),
                    )
                  : 0;

                return (
                  <div
                    key={ch.id}
                    onMouseEnter={() => {
                      if (!isTv) setHoverPreviewChannelId(ch.id);
                    }}
                    onMouseLeave={() => {
                      if (!isTv) setHoverPreviewChannelId((prev) => (prev === ch.id ? null : prev));
                    }}
                    className="group relative flex flex-col justify-between gap-2.5 rounded-2xl border border-white/10 bg-zinc-900/70 p-3.5 transition hover:border-white/30 hover:bg-zinc-900"
                  >
                    {!isTv && hoverPreviewChannelId === ch.id && (
                      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 rounded-t-2xl border border-white/15 bg-black/95 p-1.5 shadow-2xl">
                        <LiveChannelHoverPreview
                          channel={ch}
                          useCorsProxy={autoProxyWebStreams}
                        />
                      </div>
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        data-focusable="true"
                        data-tv-card="true"
                        onClick={() => playChannel(ch)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        {ch.logo ? (
                          <img
                            src={ch.logo}
                            alt=""
                            loading="lazy"
                      decoding="async"
                            className="h-11 w-11 shrink-0 rounded-xl bg-zinc-950 object-contain p-1"
                          />
                        ) : (
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-xs font-bold text-zinc-200">
                            {(ch.cleanName || ch.name).slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-bold text-white">
                              {ch.cleanName || ch.name}
                            </span>
                            {ch.priority === 'fallback' && (
                              <span className="shrink-0 rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-sky-300">
                                FTA
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1 text-[10px] text-zinc-400">
                            {ch.badges?.resolution && (
                              <span className="rounded bg-white/10 px-1 font-bold text-zinc-200">
                                {ch.badges.resolution}
                              </span>
                            )}
                            {ch.badges?.fps && (
                              <span className="rounded bg-white/10 px-1 text-zinc-300">
                                {ch.badges.fps}
                              </span>
                            )}
                            <span className="truncate">{ch.groupTitle || 'Live'}</span>
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleFavoriteChannel(key)}
                        className="rounded-lg p-1 text-zinc-500 hover:text-amber-300"
                        title={isFav ? 'Remove favorite' : 'Favorite channel'}
                      >
                        <Star className={`h-4 w-4 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
                      </button>
                    </div>

                    {nowProg ? (
                      <div className="space-y-1">
                        <div className="truncate text-xs font-medium text-zinc-200">
                          {nowProg.title}
                        </div>
                        <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
                          <div className="h-full accent-bg" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="text-[10px] text-zinc-500">
                          {formatClockTime(nowProg.startMs, use24h)} – {formatClockTime(nowProg.endMs, use24h)}
                        </div>
                        {nextProg && (
                          <div className="truncate text-[10px] text-zinc-500">
                            Next: <span className="text-zinc-400">{nextProg.title}</span> ·{' '}
                            {formatClockTime(nextProg.startMs, use24h)}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-[11px] text-zinc-500">Live stream</div>
                    )}

                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => playChannel(ch)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-white/10 py-1.5 text-xs font-semibold text-white transition hover:bg-white hover:text-black"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Watch Live
                    </button>
                  </div>
                );
              })}
            </div>

            {filteredChannels.length > visibleChannelCount && (
              <div className="flex justify-center">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setVisibleChannelCount((c) => c + channelPageSize)}
                  className="rounded-full border border-white/15 bg-white/10 px-5 py-2 text-xs font-semibold text-white hover:bg-white/20"
                >
                  Load more ({filteredChannels.length - visibleChannelCount} remaining)
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: ON DEMAND (XTREAM MOVIES & SERIES) */}
      {view === 'ondemand' && (
        <div className="space-y-4">
          {xtreamPlaylists.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-white/15 bg-zinc-950/50 px-6 py-16 text-center">
              <Film className="mb-3 h-10 w-10 text-zinc-500" />
              <h2 className="text-lg font-bold text-white">No Xtream Codes provider connected</h2>
              <p className="mt-1.5 max-w-md text-xs text-zinc-400">
                Add an Xtream Codes login in <strong>Settings → Playlists</strong> or import your{' '}
                <code className="rounded bg-white/10 px-1 py-0.5 text-[10px]">Nuvio Live TV backup.json</code>{' '}
                in <strong>Settings → Transfer</strong> to browse On-Demand movies and series with X-Ray support.
              </p>
              <button
                type="button"
                data-focusable="true"
                onClick={() => setActiveTab('settings')}
                className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-xs font-bold text-black hover:bg-zinc-200"
              >
                <Settings className="h-3.5 w-3.5" />
                Open Settings
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {xtreamPlaylists.length > 1 && (
                    <select
                      value={activeVodPlaylist?.id ?? ''}
                      onChange={(e) => {
                        setVodPlaylistId(e.target.value);
                        setVodCategoryId('all');
                      }}
                      className="rounded-full border border-white/15 bg-zinc-950 px-3 py-1.5 text-xs text-white"
                    >
                      {xtreamPlaylists.map((pl) => (
                        <option key={pl.id} value={pl.id}>
                          {pl.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="flex items-center rounded-full border border-white/15 bg-zinc-950/70 p-0.5">
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        setVodKind('movie');
                        setVodCategoryId('all');
                      }}
                      className={`rounded-full px-3.5 py-1 text-xs font-semibold ${
                        vodKind === 'movie' ? 'accent-bg' : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      Movies
                    </button>
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        setVodKind('series');
                        setVodCategoryId('all');
                      }}
                      className={`rounded-full px-3.5 py-1 text-xs font-semibold ${
                        vodKind === 'series' ? 'accent-bg' : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      Series
                    </button>
                  </div>
                </div>
                <div className="text-xs text-zinc-400">
                  {vodLoading ? 'Loading catalog...' : `${filteredVodItems.length} of ${vodTotal} titles`}
                </div>
              </div>

              {/* Category Chips */}
              {vodCategories.length > 0 && (
                <div data-tv-row="true" className="flex gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setVodCategoryId('all')}
                    className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                      vodCategoryId === 'all'
                        ? 'border-white bg-white text-black'
                        : 'border-white/10 bg-zinc-900/70 text-zinc-300 hover:text-white'
                    }`}
                  >
                    All Categories
                  </button>
                  {vodCategories.map((cat) => (
                    <button
                      key={cat.categoryId}
                      type="button"
                      data-focusable="true"
                      onClick={() => setVodCategoryId(cat.categoryId)}
                      className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                        vodCategoryId === cat.categoryId
                          ? 'border-white bg-white text-black'
                          : 'border-white/10 bg-zinc-900/70 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              )}

              {vodError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
                  {vodError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {filteredVodItems.slice(0, vodVisibleCount).map((item) => (
                  <button
                    key={`${item.kind}-${item.id}`}
                    type="button"
                    data-focusable="true"
                    onClick={() => void openVodItem(item)}
                    className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70 text-left transition hover:scale-[1.02] hover:border-white/30"
                  >
                    <div className="relative aspect-[2/3] w-full bg-zinc-950">
                      {item.poster ? (
                        <img
                          src={item.poster}
                          alt={item.cleanName}
                          loading="lazy"
                      decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center p-3 text-center text-xs font-semibold text-zinc-500">
                          {item.cleanName}
                        </div>
                      )}
                      {item.rating && (
                        <span className="absolute right-2 top-2 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-bold text-amber-300 backdrop-blur">
                          ★ {item.rating}
                        </span>
                      )}
                      <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition group-hover:opacity-100">
                        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-black shadow-lg">
                          <Play className="h-5 w-5 fill-current" />
                        </span>
                      </div>
                    </div>
                    <div className="p-2.5">
                      <div className="truncate text-xs font-semibold text-white">
                        {item.cleanName}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[10px] text-zinc-400">
                        <span>{item.year || (item.kind === 'series' ? 'Series' : 'Movie')}</span>
                        {item.kind === 'series' && <ChevronRight className="h-3 w-3" />}
                      </div>
                    </div>
                  </button>
                ))}
              </div>

              {filteredVodItems.length > vodVisibleCount && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setVodVisibleCount((c) => c + PAGE_SIZE_VOD)}
                    className="rounded-full border border-white/15 bg-white/10 px-5 py-2 text-xs font-semibold text-white hover:bg-white/20"
                  >
                    Load more ({filteredVodItems.length - vodVisibleCount} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Xtream Series Episode Selector Modal */}
      {activeSeries && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setActiveSeries(null)}
        >
          <div
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-white/15 bg-zinc-950 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                {activeSeries.poster && (
                  <img
                    src={activeSeries.poster}
                    alt=""
                    className="h-24 w-16 shrink-0 rounded-xl object-cover"
                  />
                )}
                <div>
                  <h2 className="text-lg font-bold text-white">{activeSeries.cleanName}</h2>
                  {activeSeries.year && (
                    <div className="text-xs text-zinc-400">{activeSeries.year}</div>
                  )}
                  {seriesPlot && (
                    <p className="mt-1.5 line-clamp-3 text-xs text-zinc-300">{seriesPlot}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveSeries(null)}
                className="rounded-full bg-white/10 p-1.5 text-zinc-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {seriesLoading ? (
              <div className="py-12 text-center text-xs text-zinc-400">Loading episodes...</div>
            ) : seriesError ? (
              <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
                {seriesError}
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                {seriesSeasons.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {seriesSeasons.map((s) => (
                      <button
                        key={s.season}
                        type="button"
                        onClick={() => setSelectedSeasonNum(s.season)}
                        className={`rounded-full px-3 py-1 text-xs font-semibold ${
                          (activeSeason?.season ?? selectedSeasonNum) === s.season
                            ? 'accent-bg'
                            : 'bg-white/10 text-zinc-300 hover:text-white'
                        }`}
                      >
                        Season {s.season}
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  {(activeSeason?.episodes ?? []).map((ep, idx) => (
                    <button
                      key={ep.id}
                      type="button"
                      data-focusable="true"
                      onClick={() => playSeriesEpisode(activeSeason!.season, idx)}
                      className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-2.5 text-left transition hover:border-white/30 hover:bg-zinc-900"
                    >
                      {ep.thumbnail ? (
                        <img
                          src={ep.thumbnail}
                          alt=""
                          loading="lazy"
                      decoding="async"
                          className="h-14 w-24 shrink-0 rounded-xl object-cover"
                        />
                      ) : (
                        <div className="flex h-14 w-24 shrink-0 items-center justify-center rounded-xl bg-white/10 text-xs font-bold text-zinc-400">
                          E{ep.episode}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-bold text-white">
                          {ep.episode}. {ep.title}
                        </div>
                        {ep.overview && (
                          <div className="mt-0.5 line-clamp-2 text-[11px] text-zinc-400">
                            {ep.overview}
                          </div>
                        )}
                      </div>
                      <Play className="h-4 w-4 shrink-0 text-white/80" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
