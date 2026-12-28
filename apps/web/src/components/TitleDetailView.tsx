import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  ListVideo,
  Play,
  Search,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Tv,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  buildExternalPlayerUrl,
  episodeWatchedKeys,
  formatMediaTypeLabel,
  getStreamLanguages,
  isEpisodeWatched,
  optimizeTitle,
  resolvePreferredLanguage,
  scoreStreamForPlayback,
  type CastMember,
  type InstalledAddon,
  type PlaybackSettings,
  type ResolvedStream,
  type StremioMeta,
  type StremioMetaPreview,
  type StremioVideoEpisode,
  type TasteRatingValue,
  type TitleOptimizerConfig,
  type TmdbEpisodeInfo,
  type TmdbGuestStar,
  type TmdbSeasonDetails,
  type TmdbTitleDetails,
  type WatchHistoryEntry,
} from '@normandy/shared';
import {
  fetchAddonMeta,
  fetchSeasonDetails,
  fetchStreamsForTitle,
  fetchTitleCredits,
  fetchTitleDetails,
} from '../lib/api';
import {
  detectBrowserAudioCapabilities,
  getDeviceLocale,
  isIosDevice,
  isLikelyBrowserSilentCodec,
  isNativeAndroidTv,
} from '../lib/playerBridge';
import { matchesPreferredLanguages } from '../lib/trackLabels';
import { DEMO_CAST_BY_TITLE, DEMO_SAMPLE_STREAMS } from '../lib/mockData';
import { useAppStore } from '../store/useAppStore';

interface TitleDetailViewProps {
  selectedTitle: StremioMeta;
  addons: InstalledAddon[];
  titleOptimizer: TitleOptimizerConfig;
  playback: PlaybackSettings;
  profileHistory: WatchHistoryEntry[];
  watchlist: StremioMetaPreview[];
  watchedIds: string[];
  onBack: () => void;
  onOpenTitle: (meta: StremioMeta) => void;
  onUpdateTitleMeta: (meta: StremioMeta) => void;
  onOpenActor: (actorId: number, actorName?: string) => void;
  onToggleWatchlist: (item: StremioMetaPreview) => void;
  onToggleWatched: (id: string | string[]) => void;
  tasteRating?: TasteRatingValue | null;
  onRateTitle?: (item: StremioMetaPreview, value: TasteRatingValue | null) => void;
  onPlayTitle: (
    meta: StremioMeta,
    stream?: ResolvedStream,
    episodeIdx?: number,
    resumeEntry?: WatchHistoryEntry,
    imdbOverride?: string,
  ) => Promise<void>;
}

function addonHasResource(
  addon: { manifest?: { resources?: Array<string | { name: string }> } },
  resource: string,
): boolean {
  const res = addon.manifest?.resources;
  if (!res) return false;
  return res.some((r) => (typeof r === 'string' ? r === resource : r.name === resource));
}

function formatRuntime(mins?: number): string | null {
  if (!mins || mins <= 0) return null;
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatMoney(amount?: number): string | null {
  if (!amount || amount <= 0) return null;
  if (amount >= 1_000_000_000) return `$${(amount / 1_000_000_000).toFixed(2)}B`;
  if (amount >= 1_000_000) return `$${Math.round(amount / 1_000_000)}M`;
  return `$${amount.toLocaleString()}`;
}

export const TitleDetailView: React.FC<TitleDetailViewProps> = ({
  selectedTitle,
  addons,
  titleOptimizer,
  playback,
  profileHistory,
  watchlist,
  watchedIds,
  onBack,
  onOpenTitle,
  onUpdateTitleMeta,
  onOpenActor,
  onToggleWatchlist,
  onToggleWatched,
  tasteRating,
  onRateTitle,
  onPlayTitle,
}) => {
  const appearance = useAppStore((s) => s.appearance);
  const [revealedEpisodes, setRevealedEpisodes] = useState<Record<string, boolean>>({});
  const [tmdbDetails, setTmdbDetails] = useState<TmdbTitleDetails | null>(null);
  const [seasonDetails, setSeasonDetails] = useState<TmdbSeasonDetails | null>(null);
  const [loadingSeason, setLoadingSeason] = useState(false);
  const [detailCast, setDetailCast] = useState<CastMember[]>([]);
  const [detailStreams, setDetailStreams] = useState<ResolvedStream[]>([]);
  const [loadingStreams, setLoadingStreams] = useState(false);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [activeStreamEp, setActiveStreamEp] = useState<{ season: number; episode: number } | null>(null);
  const [expandedEpisodes, setExpandedEpisodes] = useState<Record<number, boolean>>({});
  const [episodeCastTarget, setEpisodeCastTarget] = useState<{
    season: number;
    episode: number;
    title: string;
    director?: string;
    writer?: string;
    guestStars: TmdbGuestStar[];
    onPlay: () => void;
    onChooseSources: () => void;
  } | null>(null);
  const epHoldTimerRef = useRef<number | null>(null);
  const epHoldTriggeredRef = useRef(false);
  const [episodeSearch, setEpisodeSearch] = useState('');
  const [streamFilter, setStreamFilter] = useState<'all' | 'web_audio' | '4k' | '1080p' | 'cached'>('all');
  const [selectedStreamLang, setSelectedStreamLang] = useState<string>('all');
  const [showAllSourcesLangOverride, setShowAllSourcesLangOverride] = useState(false);
  const [copiedStreamId, setCopiedStreamId] = useState<string | null>(null);
  const sourcesRef = useRef<HTMLElement | null>(null);
  const episodesRailRef = useRef<HTMLDivElement | null>(null);
  const collectionRailRef = useRef<HTMLDivElement | null>(null);
  const relatedRailRef = useRef<HTMLDivElement | null>(null);
  const recsRailRef = useRef<HTMLDivElement | null>(null);

  const isSeries = selectedTitle.type === 'series';

  // Always open at the top of the page (show description hero) instead of preserving a lower scroll offset
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    setRevealedEpisodes({});
  }, [selectedTitle.id]);

  const latestResumeForTitle = useMemo(() => {
    return profileHistory.find(
      (h) =>
        h.mediaId === selectedTitle.id ||
        (tmdbDetails?.imdbId && h.mediaId === tmdbDetails.imdbId),
    );
  }, [profileHistory, selectedTitle.id, tmdbDetails?.imdbId]);

  // Fetch full TMDB title details + addon videos + movie or resumed episode streams
  useEffect(() => {
    let cancelled = false;
    setTmdbDetails(null);
    setSeasonDetails(null);
    setDetailCast([]);
    setDetailStreams([]);
    setExpandedEpisodes({});
    setEpisodeSearch('');
    setStreamFilter('all');
    setSelectedStreamLang('all');
    setShowAllSourcesLangOverride(false);
    episodesRailRef.current?.scrollTo({ left: 0, behavior: 'auto' });

    const resumeSeason = latestResumeForTitle?.season;
    const initialSeasons = selectedTitle.videos?.length
      ? [...new Set(selectedTitle.videos.map((v) => v.season ?? 1))].sort((a, b) => a - b)
      : [];
    const defaultSeason = resumeSeason ?? initialSeasons.find((s) => s > 0) ?? initialSeasons[0] ?? 1;
    setSelectedSeason(defaultSeason);

    const loadAll = async () => {
      setLoadingStreams(true);
      try {
        const enabledAddons = addons.filter((a) => a.enabled);
        const metaAddon =
          enabledAddons.find((a) => addonHasResource(a, 'meta')) ?? enabledAddons[0];

        const [detailsRes, addonMetaRes] = await Promise.all([
          fetchTitleDetails(selectedTitle.type, selectedTitle.id).catch(() => null),
          metaAddon && !selectedTitle.videos?.length
            ? fetchAddonMeta(metaAddon.manifestUrl, selectedTitle.type, selectedTitle.id).catch(() => null)
            : Promise.resolve(null),
        ]);

        if (cancelled) return;

        if (detailsRes) {
          setTmdbDetails(detailsRes);
          if (detailsRes.cast.length > 0) {
            setDetailCast(detailsRes.cast);
          }
          if (
            isSeries &&
            !resumeSeason &&
            detailsRes.seasons &&
            detailsRes.seasons.length > 0
          ) {
            const firstRegular =
              detailsRes.seasons.find((s) => s.seasonNumber > 0)?.seasonNumber ??
              detailsRes.seasons[0].seasonNumber;
            setSelectedSeason(firstRegular);
          }
        } else {
          const fallbackCredits = await fetchTitleCredits(selectedTitle.type, selectedTitle.id).catch(() => []);
          if (!cancelled) {
            const isDemoId = selectedTitle.id.startsWith('tt-');
            setDetailCast(
              fallbackCredits.length > 0
                ? fallbackCredits
                : isDemoId
                  ? DEMO_CAST_BY_TITLE[selectedTitle.id] ?? DEMO_CAST_BY_TITLE['tt-northbound'] ?? []
                  : [],
            );
          }
        }

        const imdbId = detailsRes?.imdbId || selectedTitle.imdbId || (selectedTitle.id.startsWith('tt') ? selectedTitle.id : undefined);
        const mergedTitle: StremioMeta = {
          ...selectedTitle,
          ...(addonMetaRes ?? {}),
          imdbId: imdbId || selectedTitle.imdbId,
          tmdbId: detailsRes?.tmdbId ?? selectedTitle.tmdbId,
        };
        if (addonMetaRes || detailsRes) {
          onUpdateTitleMeta(mergedTitle);
        }

        const lookupBaseId = imdbId || selectedTitle.id;
        let streamTargetId = lookupBaseId;
        if (isSeries) {
          const epS = latestResumeForTitle?.season ?? defaultSeason;
          const epE = latestResumeForTitle?.episode ?? 1;
          const matchedVideo = mergedTitle.videos?.find(
            (v) => (v.season ?? 1) === epS && (v.episode ?? 1) === epE,
          );
          streamTargetId = matchedVideo?.id || `${lookupBaseId}:${epS}:${epE}`;
          if (!cancelled) setActiveStreamEp({ season: epS, episode: epE });
        } else if (!cancelled) {
          setActiveStreamEp(null);
        }

        const streams = await fetchStreamsForTitle(
          addons,
          selectedTitle.type,
          streamTargetId,
          titleOptimizer,
          {
            title: detailsRes?.title || mergedTitle.name,
            releaseYear:
              selectedTitle.type === 'movie'
                ? detailsRes?.releaseYear || mergedTitle.releaseInfo
                : undefined,
          },
        ).catch(() => []);

        if (cancelled) return;
        const isDemoId = selectedTitle.id.startsWith('tt-');
        setDetailStreams(
          streams.length > 0
            ? streams
            : isDemoId
              ? DEMO_SAMPLE_STREAMS[selectedTitle.id] ?? DEMO_SAMPLE_STREAMS['tt-northbound'] ?? []
              : [],
        );
      } finally {
        if (!cancelled) setLoadingStreams(false);
      }
    };

    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [selectedTitle.id, selectedTitle.type]);

  // Hydrate TMDB Season & Episode details whenever selectedSeason changes on a series
  useEffect(() => {
    if (!isSeries) return;
    setEpisodeSearch('');
    episodesRailRef.current?.scrollTo({ left: 0, behavior: 'auto' });
    let cancelled = false;
    setLoadingSeason(true);
    const idForTmdb = tmdbDetails?.tmdbId ? `tmdb:${tmdbDetails.tmdbId}` : selectedTitle.id;

    void fetchSeasonDetails(idForTmdb, selectedSeason)
      .then((res) => {
        if (!cancelled) setSeasonDetails(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingSeason(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isSeries, selectedTitle.id, selectedSeason, tmdbDetails?.tmdbId]);

  const seasonTabs = useMemo(() => {
    const map = new Map<number, { seasonNumber: number; name: string; episodeCount?: number }>();
    for (const s of tmdbDetails?.seasons ?? []) {
      map.set(s.seasonNumber, {
        seasonNumber: s.seasonNumber,
        name: s.seasonNumber === 0 ? 'Specials' : s.name || `Season ${s.seasonNumber}`,
        episodeCount: s.episodeCount,
      });
    }
    for (const v of selectedTitle.videos ?? []) {
      const sn = v.season ?? 1;
      if (!map.has(sn)) {
        map.set(sn, {
          seasonNumber: sn,
          name: sn === 0 ? 'Specials' : `Season ${sn}`,
        });
      }
    }
    return [...map.values()].sort((a, b) => {
      if (a.seasonNumber === 0) return 1;
      if (b.seasonNumber === 0) return -1;
      return a.seasonNumber - b.seasonNumber;
    });
  }, [tmdbDetails?.seasons, selectedTitle.videos]);

  // Merge Stremio videos + TMDB episode metadata cleanly
  const seasonEpisodes = useMemo(() => {
    const baseLookupId = tmdbDetails?.imdbId || selectedTitle.imdbId || selectedTitle.id;
    const addonEps = (selectedTitle.videos ?? []).filter(
      (v) => (v.season ?? 1) === selectedSeason,
    );
    const tmdbEps = seasonDetails?.seasonNumber === selectedSeason ? seasonDetails.episodes : [];

    const byEpNum = new Map<
      number,
      { stremio?: StremioVideoEpisode; tmdb?: TmdbEpisodeInfo }
    >();

    addonEps.forEach((v, idx) => {
      const epNum = v.episode ?? idx + 1;
      byEpNum.set(epNum, { stremio: v });
    });
    tmdbEps.forEach((t) => {
      const prev = byEpNum.get(t.episodeNumber) ?? {};
      byEpNum.set(t.episodeNumber, { ...prev, tmdb: t });
    });

    return [...byEpNum.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([epNum, pair]) => {
        const videoObj: StremioVideoEpisode = {
          id: pair.stremio?.id || `${baseLookupId}:${selectedSeason}:${epNum}`,
          title: pair.tmdb?.name || pair.stremio?.title || `Episode ${epNum}`,
          season: selectedSeason,
          episode: epNum,
          released: pair.tmdb?.airDate || pair.stremio?.released,
          thumbnail: pair.tmdb?.stillPath || pair.stremio?.thumbnail,
          overview: pair.tmdb?.overview || pair.stremio?.overview,
        };
        return {
          episodeNumber: epNum,
          video: videoObj,
          tmdb: pair.tmdb,
        };
      });
  }, [selectedTitle.videos, selectedTitle.id, selectedTitle.imdbId, selectedSeason, seasonDetails, tmdbDetails?.imdbId]);

  const filteredSeasonEpisodes = useMemo(() => {
    const q = episodeSearch.trim().toLowerCase();
    if (!q) return seasonEpisodes;
    return seasonEpisodes.filter(({ episodeNumber, video, tmdb }) => {
      const epCode = `e${String(episodeNumber).padStart(2, '0')}`;
      const fullCode = `s${String(selectedSeason).padStart(2, '0')}${epCode}`;
      const guestNames = (tmdb?.guestStars ?? []).map((g) => g.name).join(' ');
      const haystack = `${episodeNumber} ${epCode} ${fullCode} ${video.title} ${video.overview ?? ''} ${tmdb?.director ?? ''} ${guestNames}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [seasonEpisodes, episodeSearch, selectedSeason]);

  const effectiveVideosList = useMemo((): StremioVideoEpisode[] => {
    if (selectedTitle.videos && selectedTitle.videos.length > 0) {
      return selectedTitle.videos.map((v) => {
        const tmdbEp =
          seasonDetails?.seasonNumber === (v.season ?? 1)
            ? seasonDetails.episodes.find((te) => te.episodeNumber === (v.episode ?? 1))
            : undefined;
        return {
          ...v,
          title: tmdbEp?.name || v.title,
          thumbnail: tmdbEp?.stillPath || v.thumbnail,
          overview: tmdbEp?.overview || v.overview,
        };
      });
    }
    return seasonEpisodes.map((se) => se.video);
  }, [selectedTitle.videos, seasonDetails, seasonEpisodes]);

  const enrichedMeta: StremioMeta = useMemo(
    () => ({
      ...selectedTitle,
      name: tmdbDetails?.title || selectedTitle.name,
      poster: tmdbDetails?.poster || selectedTitle.poster,
      background: tmdbDetails?.backdrop || selectedTitle.background,
      description: tmdbDetails?.overview || selectedTitle.description,
      releaseInfo: tmdbDetails?.releaseYear || selectedTitle.releaseInfo,
      imdbRating: tmdbDetails?.voteAverage
        ? String(tmdbDetails.voteAverage)
        : selectedTitle.imdbRating,
      certification: tmdbDetails?.certification || selectedTitle.certification,
      genres: tmdbDetails?.genres?.length ? tmdbDetails.genres : selectedTitle.genres,
      imdbId: tmdbDetails?.imdbId || selectedTitle.imdbId,
      tmdbId: tmdbDetails?.tmdbId || selectedTitle.tmdbId,
      videos: effectiveVideosList.length > 0 ? effectiveVideosList : selectedTitle.videos,
    }),
    [selectedTitle, tmdbDetails, effectiveVideosList],
  );

  const loadEpisodeSources = async (ep: StremioVideoEpisode) => {
    setActiveStreamEp({ season: ep.season ?? selectedSeason, episode: ep.episode ?? 1 });
    setLoadingStreams(true);
    sourcesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const epNum = ep.episode ?? 1;
      const seasonNum = ep.season ?? selectedSeason;
      const imdbBase = tmdbDetails?.imdbId || selectedTitle.imdbId;
      const targetId =
        ep.id && !ep.id.startsWith('tmdb:')
          ? ep.id
          : imdbBase
            ? `${imdbBase}:${seasonNum}:${epNum}`
            : ep.id || `${selectedTitle.id}:${seasonNum}:${epNum}`;
      const streams = await fetchStreamsForTitle(
        addons,
        selectedTitle.type,
        targetId,
        titleOptimizer,
        {
          title: enrichedMeta.name,
          releaseYear: selectedTitle.type === 'movie' ? enrichedMeta.releaseInfo : undefined,
        },
      );
      setDetailStreams(streams);
    } catch {
      setDetailStreams([]);
    } finally {
      setLoadingStreams(false);
    }
  };

  const inWatchlist = watchlist.some(
    (w) => w.id === selectedTitle.id || (tmdbDetails?.imdbId && w.id === tmdbDetails.imdbId),
  );
  const isWatched = watchedIds.includes(selectedTitle.id);

  const onWeb = !isNativeAndroidTv();
  const isIos = isIosDevice();
  const sortedDetailStreams = useMemo(
    () =>
      [...detailStreams].sort(
        (a, b) =>
          scoreStreamForPlayback(b, {
            onWeb,
            isIos,
            caps: detectBrowserAudioCapabilities(),
            playback,
            deviceLocale: getDeviceLocale(),
          }) -
          scoreStreamForPlayback(a, {
            onWeb,
            isIos,
            caps: detectBrowserAudioCapabilities(),
            playback,
            deviceLocale: getDeviceLocale(),
          }),
      ),
    [detailStreams, onWeb, isIos, playback],
  );

  const preferredAudioLangs = useMemo(() => {
    if (playback.preferredAudioLanguages && playback.preferredAudioLanguages.length > 0) {
      return playback.preferredAudioLanguages;
    }
    return [resolvePreferredLanguage(playback.preferredAudioLang, getDeviceLocale())];
  }, [playback.preferredAudioLanguages, playback.preferredAudioLang]);

  const filterSourcesByPref =
    Boolean(playback.onlyShowPreferredAudioLanguages) &&
    preferredAudioLangs.length > 0 &&
    !showAllSourcesLangOverride;

  const prefFilteredStreams = useMemo(() => {
    if (!filterSourcesByPref) return sortedDetailStreams;
    return sortedDetailStreams.filter((st) => {
      const langs = getStreamLanguages(st);
      if (langs.length === 0) return true;
      return langs.some((l) => matchesPreferredLanguages(l, l, preferredAudioLangs, true));
    });
  }, [sortedDetailStreams, filterSourcesByPref, preferredAudioLangs]);

  const hiddenSourcesCount = Math.max(0, sortedDetailStreams.length - prefFilteredStreams.length);

  const availableLanguages = useMemo(
    () => [...new Set(prefFilteredStreams.flatMap((st) => getStreamLanguages(st)))],
    [prefFilteredStreams],
  );

  const filteredDetailStreams = useMemo(
    () =>
      prefFilteredStreams.filter((st) => {
        if (selectedStreamLang !== 'all' && !getStreamLanguages(st).includes(selectedStreamLang)) {
          return false;
        }
        if (streamFilter === 'web_audio') return !isLikelyBrowserSilentCodec(st);
        if (streamFilter === '4k') return /4k|2160/i.test(st.badges.resolution ?? '');
        if (streamFilter === '1080p') return /1080/i.test(st.badges.resolution ?? '');
        if (streamFilter === 'cached') return Boolean(st.isDebridCached);
        return true;
      }),
    [prefFilteredStreams, selectedStreamLang, streamFilter],
  );

  const targetExternal =
    playback.externalPlayer && playback.externalPlayer !== 'builtin'
      ? playback.externalPlayer
      : 'vlc';

  const heroTitle = optimizeTitle(enrichedMeta.name, titleOptimizer).cleanTitle;
  const runtimeLabel = formatRuntime(tmdbDetails?.runtimeMin) || selectedTitle.runtime;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pb-16 pt-0 sm:px-6">
      <div>
        <button
          data-focusable="true"
          onClick={onBack}
          className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-zinc-900/80 px-4 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white hover:text-black"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Library</span>
        </button>

        {/* Rich TMDB Hero Banner */}
        <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-zinc-950 shadow-glass">
        {(enrichedMeta.background || enrichedMeta.poster) && (
          <img
            src={enrichedMeta.background || enrichedMeta.poster}
            alt={heroTitle}
            className="h-80 w-full object-cover opacity-45 sm:h-96"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#09090b] via-[#09090b]/70 to-transparent" />
        <div className="relative -mt-48 flex flex-col gap-6 p-6 sm:-mt-56 sm:p-8 md:flex-row md:items-end">
          {enrichedMeta.poster && (
            <img
              src={enrichedMeta.poster}
              alt={heroTitle}
              className="h-52 w-36 shrink-0 rounded-2xl object-cover shadow-2xl ring-1 ring-white/15"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
              <span className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2.5 py-0.5 font-semibold">
                {isSeries ? <Tv className="h-3 w-3" /> : <Film className="h-3 w-3" />}
                {formatMediaTypeLabel(selectedTitle.type)}
              </span>
              {enrichedMeta.releaseInfo && <span>{enrichedMeta.releaseInfo}</span>}
              {runtimeLabel && (
                <span className="inline-flex items-center gap-1">
                  · <Clock className="h-3 w-3 text-zinc-400" />
                  {isSeries ? `${runtimeLabel}/ep` : runtimeLabel}
                </span>
              )}
              {enrichedMeta.imdbRating && (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                  · <Star className="h-3 w-3 fill-current" />
                  {enrichedMeta.imdbRating}
                  {tmdbDetails?.voteCount ? (
                    <span className="text-[11px] font-normal text-zinc-400">
                      ({tmdbDetails.voteCount.toLocaleString()})
                    </span>
                  ) : null}
                </span>
              )}
              {enrichedMeta.certification && (
                <span className="rounded border border-white/20 px-1.5 py-0.5 text-[10px] font-semibold">
                  {enrichedMeta.certification}
                </span>
              )}
              {tmdbDetails?.status && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  {tmdbDetails.status}
                </span>
              )}
              {isSeries && tmdbDetails?.numberOfSeasons && (
                <span className="text-zinc-400">
                  · {tmdbDetails.numberOfSeasons} Season{tmdbDetails.numberOfSeasons > 1 ? 's' : ''}
                  {tmdbDetails.numberOfEpisodes ? ` · ${tmdbDetails.numberOfEpisodes} Episodes` : ''}
                </span>
              )}
            </div>

            <h1 className="mt-2 text-3xl font-bold tracking-tight text-white sm:text-4xl">
              {heroTitle}
            </h1>
            {tmdbDetails?.tagline && (
              <p className="mt-1 text-xs italic text-zinc-400">&ldquo;{tmdbDetails.tagline}&rdquo;</p>
            )}
            <p className="mt-2.5 max-w-3xl text-sm leading-relaxed text-zinc-300">
              {enrichedMeta.description || 'No synopsis available.'}
            </p>

            {enrichedMeta.genres && enrichedMeta.genres.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {enrichedMeta.genres.map((g) => (
                  <span
                    key={g}
                    className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] text-zinc-300"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                data-focusable="true"
                onClick={() => {
                  const epIdx = latestResumeForTitle
                    ? Math.max(
                        0,
                        effectiveVideosList.findIndex(
                          (v) =>
                            v.season === latestResumeForTitle.season &&
                            v.episode === latestResumeForTitle.episode,
                        ),
                      )
                    : 0;
                  void onPlayTitle(
                    enrichedMeta,
                    undefined,
                    epIdx,
                    latestResumeForTitle,
                    tmdbDetails?.imdbId,
                  );
                }}
                className="inline-flex items-center gap-2 rounded-full accent-bg px-6 py-2.5 text-sm font-bold shadow"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>
                  {latestResumeForTitle
                    ? latestResumeForTitle.season !== undefined
                      ? `Resume S${String(latestResumeForTitle.season).padStart(2, '0')}E${String(latestResumeForTitle.episode ?? 1).padStart(2, '0')}`
                      : 'Resume'
                    : isSeries && effectiveVideosList[0]
                      ? `Play S${String(effectiveVideosList[0].season ?? 1).padStart(2, '0')}E${String(effectiveVideosList[0].episode ?? 1).padStart(2, '0')}`
                      : 'Play'}
                </span>
              </button>

              <button
                data-focusable="true"
                onClick={() => onToggleWatchlist(enrichedMeta)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition ${
                  inWatchlist
                    ? 'accent-soft border-white/40 text-white'
                    : 'border-white/15 bg-white/10 text-zinc-200 hover:bg-white/15'
                }`}
              >
                <Bookmark className={`h-3.5 w-3.5 ${inWatchlist ? 'fill-current' : ''}`} />
                <span>{inWatchlist ? 'In Watchlist' : 'Watchlist'}</span>
              </button>

              <button
                data-focusable="true"
                onClick={() => onToggleWatched(selectedTitle.id)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition ${
                  isWatched
                    ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
                    : 'border-white/15 bg-white/10 text-zinc-200 hover:bg-white/15'
                }`}
              >
                <Check className="h-3.5 w-3.5" />
                <span>{isWatched ? 'Watched' : 'Mark Watched'}</span>
              </button>

              {onRateTitle && (
                <>
                  <button
                    type="button"
                    data-focusable="true"
                    title={tasteRating === 'like' ? 'Remove Like' : 'More like this'}
                    onClick={() =>
                      onRateTitle(enrichedMeta, tasteRating === 'like' ? null : 'like')
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition ${
                      tasteRating === 'like'
                        ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                        : 'border-white/15 bg-white/10 text-zinc-200 hover:bg-white/15'
                    }`}
                  >
                    <ThumbsUp className={`h-3.5 w-3.5 ${tasteRating === 'like' ? 'fill-current' : ''}`} />
                    <span>{tasteRating === 'like' ? 'Liked' : 'Like'}</span>
                  </button>
                  <button
                    type="button"
                    data-focusable="true"
                    title={tasteRating === 'dislike' ? 'Undo Not for me' : 'Less like this / Hide from For You'}
                    onClick={() =>
                      onRateTitle(enrichedMeta, tasteRating === 'dislike' ? null : 'dislike')
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition ${
                      tasteRating === 'dislike'
                        ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                        : 'border-white/15 bg-white/10 text-zinc-200 hover:bg-white/15'
                    }`}
                  >
                    <ThumbsDown className={`h-3.5 w-3.5 ${tasteRating === 'dislike' ? 'fill-current' : ''}`} />
                    <span>{tasteRating === 'dislike' ? 'Not for me' : 'Dislike'}</span>
                  </button>
                </>
              )}

              {tmdbDetails?.trailerUrl && (
                <a
                  href={tmdbDetails.trailerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/20"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Trailer</span>
                </a>
              )}

              <button
                data-focusable="true"
                onClick={() => sourcesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-white/15"
              >
                <ListVideo className="h-3.5 w-3.5" />
                <span>Sources ({detailStreams.length})</span>
              </button>
            </div>
          </div>
        </div>

        {/* Full TMDB Production & Release Facts */}
        {tmdbDetails && (
          <div className="relative z-10 grid grid-cols-2 gap-4 border-t border-white/10 bg-[#09090b]/85 px-6 py-4 text-xs backdrop-blur-sm sm:grid-cols-3 md:grid-cols-5 sm:px-8">
            {(tmdbDetails.directors.length > 0 || tmdbDetails.creators.length > 0) && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  {isSeries && tmdbDetails.creators.length > 0 ? 'Created By' : 'Director'}
                </div>
                <div className="mt-0.5 text-zinc-100">
                  {(isSeries && tmdbDetails.creators.length > 0
                    ? tmdbDetails.creators
                    : tmdbDetails.directors
                  ).join(', ')}
                </div>
              </div>
            )}
            {tmdbDetails.writers.length > 0 && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  Writers
                </div>
                <div className="mt-0.5 text-zinc-100">{tmdbDetails.writers.join(', ')}</div>
              </div>
            )}
            {(tmdbDetails.networks.length > 0 || tmdbDetails.studios.length > 0) && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  {tmdbDetails.networks.length > 0 ? 'Network' : 'Studio'}
                </div>
                <div className="mt-0.5 text-zinc-100">
                  {(tmdbDetails.networks.length > 0
                    ? tmdbDetails.networks
                    : tmdbDetails.studios
                  ).join(', ')}
                </div>
              </div>
            )}
            {(tmdbDetails.releaseDate || tmdbDetails.firstAirDate) && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  {isSeries ? 'First Aired' : 'Release Date'}
                </div>
                <div className="mt-0.5 text-zinc-100">
                  {tmdbDetails.releaseDate || tmdbDetails.firstAirDate}
                  {tmdbDetails.lastAirDate && isSeries ? ` – ${tmdbDetails.lastAirDate}` : ''}
                </div>
              </div>
            )}
            {tmdbDetails.spokenLanguages.length > 0 && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  Audio Languages
                </div>
                <div className="mt-0.5 text-zinc-100">{tmdbDetails.spokenLanguages.join(', ')}</div>
              </div>
            )}
            {!isSeries && (tmdbDetails.budget || tmdbDetails.revenue) && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  Box Office
                </div>
                <div className="mt-0.5 text-zinc-100">
                  {formatMoney(tmdbDetails.revenue) ?? formatMoney(tmdbDetails.budget)}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      </div>

      {/* Cast & Performers Strip (directly under Show Description) */}
      {detailCast.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-zinc-400">
            Cast &amp; Performers
          </h2>
          <div data-tv-row="true" className="flex gap-3 overflow-x-auto pb-2">
            {detailCast.map((member) => (
              <button
                key={member.id}
                data-focusable="true"
                onClick={() => onOpenActor(member.id, member.name)}
                className="tv-panel flex w-36 shrink-0 flex-col items-center rounded-2xl p-3 text-center hover:border-white/40 hover:bg-white/5 sm:w-40"
              >
                {member.profilePath ? (
                  <img
                    src={member.profilePath}
                    alt={member.name}
                    loading="lazy"
                    decoding="async"
                    className="h-16 w-16 rounded-full object-cover ring-1 ring-white/15"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-zinc-800 text-lg font-bold text-white">
                    {member.name.charAt(0)}
                  </div>
                )}
                <div className="mt-2 w-full truncate text-xs font-semibold text-white">
                  {member.name}
                </div>
                <div className="w-full truncate text-[11px] text-zinc-400">
                  {member.character}
                </div>
                {member.episodeCount && member.episodeCount > 0 ? (
                  <div className="mt-1 rounded-full bg-white/5 px-2 py-0.5 text-[9.5px] font-medium text-zinc-400">
                    {member.episodeCount} ep{member.episodeCount === 1 ? '' : 's'}
                  </div>
                ) : null}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Clean Horizontal & Searchable TV Episodes View with Season Tabs */}
      {isSeries && (seasonTabs.length > 0 || seasonEpisodes.length > 0) && (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
                Episodes
              </h2>
              {loadingSeason && (
                <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                  <Sparkles className="h-3 w-3 animate-pulse" />
                  Syncing TMDB season metadata...
                </span>
              )}
              {seasonTabs.length > 0 && (
                <div data-tv-row="true" className="flex max-w-full gap-1.5 overflow-x-auto pb-0.5">
                  {seasonTabs.map((st) => (
                    <button
                      key={st.seasonNumber}
                      data-focusable="true"
                      onClick={() => setSelectedSeason(st.seasonNumber)}
                      className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                        selectedSeason === st.seasonNumber
                          ? 'accent-bg'
                          : 'border border-white/10 bg-zinc-900/70 text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {st.name}
                      {st.episodeCount ? (
                        <span className="ml-1.5 opacity-70">({st.episodeCount})</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-56 sm:flex-none">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={episodeSearch}
                  onChange={(e) => setEpisodeSearch(e.target.value)}
                  placeholder="Search episode, # or keyword..."
                  aria-label="Search episodes"
                  className="w-full rounded-full border border-white/15 bg-zinc-900/80 py-1.5 pl-8 pr-7 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none"
                />
                {episodeSearch && (
                  <button
                    type="button"
                    aria-label="Clear episode search"
                    onClick={() => setEpisodeSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="hidden items-center gap-1 sm:flex">
                <button
                  type="button"
                  data-focusable="true"
                  aria-label="Scroll episodes left"
                  onClick={() => episodesRailRef.current?.scrollBy({ left: -680, behavior: 'smooth' })}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-zinc-900/80 text-zinc-200 hover:bg-white/15 hover:text-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  aria-label="Scroll episodes right"
                  onClick={() => episodesRailRef.current?.scrollBy({ left: 680, behavior: 'smooth' })}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-zinc-900/80 text-zinc-200 hover:bg-white/15 hover:text-white"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {seasonDetails?.seasonNumber === selectedSeason &&
            (seasonDetails.overview || seasonDetails.airDate || seasonDetails.voteAverage) && (
              <div className="tv-panel rounded-2xl px-4 py-3 text-xs text-zinc-300">
                <div className="flex flex-wrap items-center gap-2 font-semibold text-white">
                  <span>{seasonDetails.name}</span>
                  {seasonDetails.airDate && (
                    <span className="text-zinc-400">· {seasonDetails.airDate.slice(0, 4)}</span>
                  )}
                  <span className="text-zinc-400">· {seasonEpisodes.length} Episodes</span>
                  {seasonDetails.voteAverage ? (
                    <span className="inline-flex items-center gap-1 text-amber-300">
                      · <Star className="h-3 w-3 fill-current" />
                      {seasonDetails.voteAverage}
                    </span>
                  ) : null}
                </div>
                {seasonDetails.overview && (
                  <p className="mt-1.5 line-clamp-2 text-zinc-400">{seasonDetails.overview}</p>
                )}
              </div>
            )}

          {filteredSeasonEpisodes.length === 0 ? (
            <div className="tv-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-5 text-xs text-zinc-400">
              <span>No episodes match &ldquo;{episodeSearch}&rdquo; in this season.</span>
              <button
                type="button"
                onClick={() => setEpisodeSearch('')}
                className="rounded-full bg-white/10 px-3 py-1 font-semibold text-white hover:bg-white/20"
              >
                Clear search
              </button>
            </div>
          ) : (
            <div
              ref={episodesRailRef}
              data-tv-row="true"
              className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-3"
            >
              {filteredSeasonEpisodes.map(({ episodeNumber, video, tmdb }) => {
                const epProgress = profileHistory.find(
                  (h) =>
                    (h.mediaId === selectedTitle.id ||
                      (tmdbDetails?.imdbId && h.mediaId === tmdbDetails.imdbId)) &&
                    h.season === video.season &&
                    h.episode === video.episode,
                );
                const epPct =
                  epProgress && epProgress.durationSec > 0
                    ? Math.min(100, Math.round((epProgress.positionSec / epProgress.durationSec) * 100))
                    : 0;
                const isExpanded = Boolean(expandedEpisodes[episodeNumber]);
                const overview = video.overview || '';
                const isLongOverview = overview.length > 110;
                const epRuntime = formatRuntime(tmdb?.runtimeMin);
                const epKey = `${selectedTitle.id}:${video.season}:${video.episode}`;
                const epSeasonNum = video.season ?? selectedSeason;
                const epNumVal = video.episode ?? episodeNumber;
                const epWatchedKeys = episodeWatchedKeys(
                  selectedTitle.id,
                  tmdbDetails?.imdbId,
                  epSeasonNum,
                  epNumVal,
                );
                const isEpWatched =
                  epPct >= 85 ||
                  isEpisodeWatched(
                    watchedIds,
                    selectedTitle.id,
                    tmdbDetails?.imdbId,
                    epSeasonNum,
                    epNumVal,
                  );
                const isRevealed = Boolean(revealedEpisodes[epKey]);
                const blurThumb = Boolean(appearance.blurUnwatchedEpisodes) && !isEpWatched && !isRevealed;
                const blurDesc = Boolean(appearance.hideUnwatchedDescriptions) && !isEpWatched && !isRevealed;

                const handlePlayEpisode = () => {
                  const idxInList = Math.max(
                    0,
                    effectiveVideosList.findIndex(
                      (ev) => ev.season === video.season && ev.episode === video.episode,
                    ),
                  );
                  void onPlayTitle(
                    enrichedMeta,
                    undefined,
                    idxInList,
                    epProgress,
                    tmdbDetails?.imdbId,
                  );
                };

                const openEpisodeOptions = () => {
                  setEpisodeCastTarget({
                    season: epSeasonNum,
                    episode: epNumVal,
                    title: video.title,
                    director: tmdb?.director,
                    writer: tmdb?.writer,
                    guestStars: tmdb?.guestStars ?? [],
                    onPlay: handlePlayEpisode,
                    onChooseSources: () => void loadEpisodeSources(video),
                  });
                };

                const clearEpHold = () => {
                  if (epHoldTimerRef.current !== null) {
                    window.clearTimeout(epHoldTimerRef.current);
                    epHoldTimerRef.current = null;
                  }
                };

                return (
                  <div
                    key={`${selectedSeason}-${episodeNumber}`}
                    className="tv-panel group flex w-72 shrink-0 snap-start flex-col rounded-2xl p-3 transition hover:border-white/35 sm:w-80"
                  >
                    {/* Widescreen 16:9 Still Thumbnail */}
                    <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-xl bg-zinc-900">
                      <button
                        type="button"
                        data-focusable="true"
                        onPointerDown={() => {
                          epHoldTriggeredRef.current = false;
                          clearEpHold();
                          epHoldTimerRef.current = window.setTimeout(() => {
                            epHoldTriggeredRef.current = true;
                            openEpisodeOptions();
                          }, 480);
                        }}
                        onPointerUp={clearEpHold}
                        onPointerLeave={clearEpHold}
                        onPointerCancel={clearEpHold}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          clearEpHold();
                          openEpisodeOptions();
                        }}
                        onClick={() => {
                          if (epHoldTriggeredRef.current) {
                            epHoldTriggeredRef.current = false;
                            return;
                          }
                          handlePlayEpisode();
                        }}
                        className="relative h-full w-full"
                      >
                        {video.thumbnail ? (
                          <img
                            src={video.thumbnail}
                            alt={video.title}
                            loading="lazy"
                            decoding="async"
                            className={`h-full w-full object-cover transition duration-300 ${
                              blurThumb
                                ? 'scale-110 blur-xl brightness-75'
                                : 'group-hover:scale-105'
                            }`}
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-950 text-xs font-bold text-zinc-500">
                            S{String(selectedSeason).padStart(2, '0')}E
                            {String(episodeNumber).padStart(2, '0')}
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                        {blurThumb && (
                          <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-100 backdrop-blur-md">
                              <EyeOff className="h-3 w-3" />
                              Unwatched
                            </span>
                          </span>
                        )}
                        <span className="absolute left-2 top-2 rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-bold text-white">
                          E{String(episodeNumber).padStart(2, '0')}
                        </span>
                        {tmdb?.voteAverage && tmdb.voteAverage > 0 ? (
                          <span className="absolute bottom-2 left-2 inline-flex items-center gap-0.5 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 backdrop-blur-sm">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            {tmdb.voteAverage.toFixed(1)}
                          </span>
                        ) : null}
                        <span className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full accent-bg opacity-95 shadow transition group-hover:scale-110">
                          <Play className="h-3.5 w-3.5 fill-current" />
                        </span>
                        {epPct > 0 && epPct < 85 && (
                          <div className="absolute bottom-0 left-0 right-0 h-1 bg-zinc-800">
                            <div
                              style={{ width: `${epPct}%`, backgroundColor: 'var(--accent)' }}
                              className="h-full"
                            />
                          </div>
                        )}
                      </button>
                      {isEpWatched ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleWatched(epWatchedKeys);
                          }}
                          title="Mark episode unwatched"
                          aria-label={`Mark episode ${episodeNumber} unwatched`}
                          className="absolute right-2 top-2 z-10 inline-flex items-center gap-0.5 rounded-md bg-emerald-500/90 px-1.5 py-0.5 text-[10px] font-bold text-black shadow transition hover:bg-emerald-400"
                        >
                          <Check className="h-2.5 w-2.5 stroke-[3]" /> Watched
                        </button>
                      ) : !blurThumb && !blurDesc ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleWatched(epWatchedKeys);
                          }}
                          title="Mark episode watched"
                          aria-label={`Mark episode ${episodeNumber} watched`}
                          className="absolute right-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-white/25 bg-black/60 text-zinc-200 opacity-75 backdrop-blur-sm transition hover:border-emerald-400 hover:bg-emerald-500 hover:text-black hover:opacity-100"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                      ) : null}
                      {(blurThumb || blurDesc) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRevealedEpisodes((prev) => ({ ...prev, [epKey]: true }));
                          }}
                          title="Reveal spoiler for this episode"
                          aria-label={`Reveal spoiler for episode ${episodeNumber}`}
                          className="absolute right-2 top-2 z-10 inline-flex items-center gap-1 rounded-md border border-white/20 bg-black/75 px-2 py-0.5 text-[10px] font-bold text-zinc-100 backdrop-blur-sm transition hover:bg-black hover:text-white"
                        >
                          <Eye className="h-3 w-3" />
                          <span>Reveal</span>
                        </button>
                      )}
                    </div>

                    {/* Compact Episode Metadata */}
                    <div className="mt-2 flex flex-1 flex-col">
                      <button
                        type="button"
                        onClick={handlePlayEpisode}
                        className="text-left"
                      >
                        <div className="line-clamp-1 text-[13px] font-bold text-white group-hover:accent-text">
                          {episodeNumber}. {video.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-zinc-400">
                          {epRuntime && <span>{epRuntime}</span>}
                          {tmdb?.voteAverage ? (
                            <span className="inline-flex items-center gap-1 text-amber-300">
                              · <Star className="h-3 w-3 fill-current" />
                              {tmdb.voteAverage}
                            </span>
                          ) : null}
                          {video.released && <span>· {video.released.slice(0, 10)}</span>}
                        </div>
                      </button>

                      {overview && (
                        <div className="mt-1.5">
                          {blurDesc ? (
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedEpisodes((prev) => ({ ...prev, [epKey]: true }))
                              }
                              className="inline-flex w-full items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-left text-[11px] font-medium text-zinc-400 transition hover:bg-white/10 hover:text-zinc-200"
                            >
                              <EyeOff className="h-3.5 w-3.5 shrink-0" />
                              <span>Spoiler hidden &mdash; tap to reveal</span>
                            </button>
                          ) : (
                            <>
                              <p
                                className={`text-[11px] leading-[1.38] text-zinc-300/95 ${
                                  isExpanded ? '' : 'line-clamp-3'
                                }`}
                              >
                                {overview}
                              </p>
                              {isLongOverview && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedEpisodes((prev) => ({
                                      ...prev,
                                      [episodeNumber]: !isExpanded,
                                    }))
                                  }
                                  className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-semibold text-zinc-400 hover:text-white"
                                >
                                  {isExpanded ? (
                                    <>
                                      Less <ChevronUp className="h-3 w-3" />
                                    </>
                                  ) : (
                                    <>
                                      More <ChevronDown className="h-3 w-3" />
                                    </>
                                  )}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      {tmdb?.guestStars && tmdb.guestStars.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px] text-zinc-400">
                          {tmdb.guestStars.slice(0, 2).map((gs) => (
                            <button
                              key={gs.id}
                              type="button"
                              onClick={() => onOpenActor(gs.id, gs.name)}
                              className="rounded-full bg-white/5 px-2 py-0.5 text-zinc-300 hover:bg-white/15 hover:text-white"
                            >
                              {gs.name}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="mt-auto flex items-center justify-between gap-2 pt-3">
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={handlePlayEpisode}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white/10 py-1.5 text-[11px] font-semibold text-white hover:bg-white hover:text-black"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          <span>{epPct > 0 && epPct < 85 ? 'Resume' : 'Play'}</span>
                        </button>
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEpisodeOptions();
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white hover:text-black"
                          title="View episode cast"
                        >
                          <Users className="h-3 w-3" />
                          <span>Cast{tmdb?.guestStars?.length ? ` (${tmdb.guestStars.length})` : ''}</span>
                        </button>
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => void loadEpisodeSources(video)}
                          className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white hover:text-black"
                        >
                          Sources
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Collection / Franchise, Spin-Offs & Recommendations (above Available Sources) */}
      {(() => {
        const renderRecommendationRail = (
          title: string,
          badge: string,
          items: StremioMetaPreview[],
          railRef: React.RefObject<HTMLDivElement | null>,
          options?: { highlightCurrent?: boolean },
        ) => (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
                  {title}
                </h2>
                <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[10px] font-medium text-zinc-300">
                  {badge}
                </span>
              </div>
              <div className="hidden items-center gap-1 sm:flex">
                <button
                  type="button"
                  data-focusable="true"
                  aria-label={`Scroll ${title} left`}
                  onClick={() => railRef.current?.scrollBy({ left: -640, behavior: 'smooth' })}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-zinc-900/80 text-zinc-200 hover:bg-white/15 hover:text-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  aria-label={`Scroll ${title} right`}
                  onClick={() => railRef.current?.scrollBy({ left: 640, behavior: 'smooth' })}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-zinc-900/80 text-zinc-200 hover:bg-white/15 hover:text-white"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div ref={railRef} data-tv-row="true" className="flex gap-4 overflow-x-auto pb-2">
              {items.map((rec) => {
                const isCurrent = Boolean(
                  options?.highlightCurrent &&
                    tmdbDetails?.tmdbId &&
                    rec.tmdbId === tmdbDetails.tmdbId &&
                    rec.type === tmdbDetails.mediaType,
                );
                return (
                  <button
                    key={`${rec.type}-${rec.id}`}
                    data-focusable="true"
                    disabled={isCurrent}
                    onClick={() => {
                      if (!isCurrent) onOpenTitle(rec);
                    }}
                    className={`tv-panel group w-36 shrink-0 overflow-hidden rounded-2xl text-left transition sm:w-40 ${
                      isCurrent
                        ? 'cursor-default border-white/60 ring-2 ring-white/40'
                        : 'hover:-translate-y-0.5 hover:border-white/40'
                    }`}
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden bg-zinc-900">
                      {rec.poster ? (
                        <img
                          src={rec.poster}
                          alt={rec.name}
                          loading="lazy"
                          decoding="async"
                          className={`h-full w-full object-cover transition duration-300 ${
                            isCurrent ? '' : 'group-hover:scale-105'
                          }`}
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-zinc-600">
                          <Film className="h-7 w-7" />
                        </div>
                      )}
                      {isCurrent && (
                        <span className="absolute left-2 top-2 rounded-md accent-bg px-1.5 py-0.5 text-[10px] font-bold">
                          Current
                        </span>
                      )}
                      {rec.imdbRating && (
                        <span className="absolute right-2 top-2 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-bold accent-text">
                          ★ {rec.imdbRating}
                        </span>
                      )}
                    </div>
                    <div className="p-2.5">
                      <div className="truncate text-xs font-semibold text-white">{rec.name}</div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">
                        {rec.releaseInfo ?? '—'} · {formatMediaTypeLabel(rec.type)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        );

        return (
          <>
            {tmdbDetails?.collection && tmdbDetails.collection.parts.length > 1 &&
              renderRecommendationRail(
                tmdbDetails.collection.name,
                `${tmdbDetails.collection.parts.length} Movies`,
                tmdbDetails.collection.parts,
                collectionRailRef,
                { highlightCurrent: true },
              )}
            {tmdbDetails?.relatedFranchise && tmdbDetails.relatedFranchise.length > 0 &&
              renderRecommendationRail(
                'Spin-Offs',
                `${tmdbDetails.relatedFranchise.length} ${tmdbDetails.relatedFranchise.length === 1 ? 'title' : 'titles'}`,
                tmdbDetails.relatedFranchise,
                relatedRailRef,
              )}
            {tmdbDetails?.recommendations && tmdbDetails.recommendations.length > 0 &&
              renderRecommendationRail(
                'Recommended & More Like This',
                `${tmdbDetails.recommendations.length} titles`,
                tmdbDetails.recommendations,
                recsRailRef,
              )}
          </>
        );
      })()}

      {/* Available Sources */}
      <section ref={sourcesRef}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
            Available Sources{' '}
            {activeStreamEp
              ? `· S${String(activeStreamEp.season).padStart(2, '0')}E${String(activeStreamEp.episode).padStart(2, '0')} `
              : ''}
            ({loadingStreams ? 'Scanning addons...' : filteredDetailStreams.length})
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {playback.onlyShowPreferredAudioLanguages && preferredAudioLangs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowAllSourcesLangOverride((v) => !v);
                  setSelectedStreamLang('all');
                }}
                className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/15"
              >
                {showAllSourcesLangOverride
                  ? 'Preferred only'
                  : hiddenSourcesCount > 0
                    ? `Show all (${hiddenSourcesCount} hidden)`
                    : `Filtered: ${preferredAudioLangs.join(', ')}`}
              </button>
            )}
            {availableLanguages.length > 0 && (
              <select
                value={selectedStreamLang}
                onChange={(e) => setSelectedStreamLang(e.target.value)}
                className="rounded-full border border-white/15 bg-zinc-900 px-3 py-1 text-[11px] font-semibold text-zinc-200 focus:outline-none"
                aria-label="Filter sources by audio language"
              >
                <option value="all">All Languages</option>
                {availableLanguages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            )}
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'web_audio', label: 'Web Audio ✓' },
                { id: '4k', label: '4K' },
                { id: '1080p', label: '1080p' },
                { id: 'cached', label: 'Cached ⚡' },
              ] as const
            ).map((chip) => (
              <button
                key={chip.id}
                data-focusable="true"
                onClick={() => setStreamFilter(chip.id)}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  streamFilter === chip.id
                    ? 'accent-bg'
                    : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          {!loadingStreams && filteredDetailStreams.length === 0 && (
            <div className="rounded-2xl border border-white/10 bg-zinc-900/50 p-5 text-xs text-zinc-400">
              No matching streams found from your enabled addons yet. Try switching filters or check
              your Real-Debrid / TorBox &amp; AIOStreams setup in Settings.
            </div>
          )}
          {filteredDetailStreams.map((stream) => {
            const mayBeSilent = onWeb && isLikelyBrowserSilentCodec(stream);
            const streamLang = stream.badges.language || getStreamLanguages(stream).join(' / ');
            const matchedEpIdx = activeStreamEp
              ? Math.max(
                  0,
                  effectiveVideosList.findIndex(
                    (ev) =>
                      ev.season === activeStreamEp.season &&
                      ev.episode === activeStreamEp.episode,
                  ),
                )
              : 0;
            return (
              <div
                key={stream.id}
                className="tv-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 hover:border-white/40 hover:bg-white/5"
              >
                <button
                  data-focusable="true"
                  onClick={() =>
                    void onPlayTitle(
                      enrichedMeta,
                      stream,
                      matchedEpIdx,
                      undefined,
                      tmdbDetails?.imdbId,
                    )
                  }
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="truncate text-sm font-semibold text-white">{stream.cleanTitle}</div>
                  <div className="mt-0.5 truncate text-xs text-zinc-400">
                    {stream.addonName} {stream.subtitle ? `· ${stream.subtitle}` : ''}
                  </div>
                </button>
                <div className="flex flex-wrap items-center gap-1.5">
                  {streamLang && (
                    <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-semibold text-sky-200">
                      {streamLang}
                    </span>
                  )}
                  {onWeb && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        mayBeSilent
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {mayBeSilent ? (
                        <VolumeX className="h-2.5 w-2.5" />
                      ) : (
                        <Volume2 className="h-2.5 w-2.5" />
                      )}
                      {mayBeSilent ? 'Dolby/MKV' : 'Web Audio'}
                    </span>
                  )}
                  {stream.audioTag && (
                    <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-zinc-200">
                      {stream.audioTag}
                    </span>
                  )}
                  {stream.sizeText && (
                    <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-zinc-300">
                      {stream.sizeText}
                    </span>
                  )}
                  {stream.badges.resolution && (
                    <span className="rounded bg-white/15 px-2 py-0.5 text-[11px] font-bold text-white">
                      {stream.badges.resolution}
                    </span>
                  )}
                  {stream.badges.hdr && (
                    <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                      {stream.badges.hdr}
                    </span>
                  )}
                  {stream.url && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(stream.url!);
                          setCopiedStreamId(stream.id);
                          setTimeout(() => setCopiedStreamId(null), 1800);
                        }}
                        className="rounded-md bg-white/10 p-1.5 text-zinc-300 hover:bg-white/20 hover:text-white"
                        title="Copy Stream URL"
                      >
                        {copiedStreamId === stream.id ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                      <a
                        href={buildExternalPlayerUrl(targetExternal, stream.url)}
                        className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[10px] font-bold uppercase text-zinc-200 hover:bg-white/20"
                        title={`Open in ${targetExternal}`}
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>{targetExternal}</span>
                      </a>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {episodeCastTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setEpisodeCastTarget(null)}
        >
          <div
            className="tv-panel max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-white/15 bg-[#0e0e14] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  S{String(episodeCastTarget.season).padStart(2, '0')}E
                  {String(episodeCastTarget.episode).padStart(2, '0')} · Episode Cast
                </div>
                <h3 className="mt-1 truncate text-xl font-bold text-white">
                  {episodeCastTarget.title}
                </h3>
                {(episodeCastTarget.director || episodeCastTarget.writer) && (
                  <p className="mt-1 text-xs text-zinc-400">
                    {[
                      episodeCastTarget.director ? `Directed by ${episodeCastTarget.director}` : null,
                      episodeCastTarget.writer ? `Written by ${episodeCastTarget.writer}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    const choose = episodeCastTarget.onChooseSources;
                    setEpisodeCastTarget(null);
                    choose();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white hover:text-black"
                >
                  <ListVideo className="h-3.5 w-3.5" />
                  <span>Choose Source</span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    const play = episodeCastTarget.onPlay;
                    setEpisodeCastTarget(null);
                    play();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full accent-bg px-4 py-1.5 text-xs font-bold"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Play Episode</span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  aria-label="Close episode cast"
                  onClick={() => setEpisodeCastTarget(null)}
                  className="rounded-full border border-white/15 bg-white/10 p-1.5 text-zinc-200 hover:bg-white hover:text-black"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {episodeCastTarget.guestStars.length > 0 && (
              <div className="mt-5">
                <div className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Episode Guest Stars ({episodeCastTarget.guestStars.length})
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
                  {episodeCastTarget.guestStars.map((gs) => (
                    <button
                      key={`gs-${gs.id}`}
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        setEpisodeCastTarget(null);
                        onOpenActor(gs.id, gs.name);
                      }}
                      className="flex flex-col items-center rounded-2xl border border-white/10 bg-white/5 p-3 text-center transition hover:border-white/35 hover:bg-white/10"
                    >
                      {gs.profilePath ? (
                        <img
                          src={gs.profilePath}
                          alt={gs.name}
                          className="h-14 w-14 rounded-full object-cover ring-1 ring-white/15"
                        />
                      ) : (
                        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-zinc-800 text-base font-bold text-white">
                          {gs.name.charAt(0)}
                        </div>
                      )}
                      <div className="mt-2 w-full truncate text-xs font-semibold text-white">
                        {gs.name}
                      </div>
                      <div className="w-full truncate text-[10.5px] text-zinc-400">
                        {gs.character || 'Guest'}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {detailCast.length > 0 && (
              <div className="mt-6">
                <div className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Series Regulars &amp; Recurring Cast
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
                  {detailCast.map((member) => (
                    <button
                      key={`reg-${member.id}`}
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        setEpisodeCastTarget(null);
                        onOpenActor(member.id, member.name);
                      }}
                      className="flex flex-col items-center rounded-2xl border border-white/10 bg-white/5 p-3 text-center transition hover:border-white/35 hover:bg-white/10"
                    >
                      {member.profilePath ? (
                        <img
                          src={member.profilePath}
                          alt={member.name}
                          className="h-14 w-14 rounded-full object-cover ring-1 ring-white/15"
                        />
                      ) : (
                        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-zinc-800 text-base font-bold text-white">
                          {member.name.charAt(0)}
                        </div>
                      )}
                      <div className="mt-2 w-full truncate text-xs font-semibold text-white">
                        {member.name}
                      </div>
                      <div className="w-full truncate text-[10.5px] text-zinc-400">
                        {member.character}
                      </div>
                      {member.episodeCount && member.episodeCount > 0 ? (
                        <div className="mt-1 text-[9.5px] text-zinc-500">
                          {member.episodeCount} ep{member.episodeCount === 1 ? '' : 's'}
                        </div>
                      ) : null}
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
