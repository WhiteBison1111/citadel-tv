import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Baby,
  Bell,
  BellOff,
  Clock,
  ExternalLink,
  Gauge,
  History,
  LayoutGrid,
  List,
  ListVideo,
  Loader2,
  LogIn,
  LogOut,
  Maximize,
  Minimize,
  Play,
  PlaySquare,
  Plus,
  Repeat,
  Search,
  ShieldCheck,
  SkipForward,
  Sparkles,
  ThumbsUp,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import type {
  SponsorBlockSegment,
  WeTubeCardScale,
  WeTubePlaylistRef,
  WeTubeStreamResponse,
  WeTubeVideo,
} from '@normandy/shared';
import { useAppStore } from '../store/useAppStore';
import { isTvPlatform } from '../lib/platform';
import {
  fetchWeTubeChannel,
  fetchWeTubePlaylist,
  fetchWeTubeStream,
  fetchWeTubeTrending,
  getDesktopBridgeInfo,
  searchWeTube,
} from '../lib/api';
import {
  extractYouTubePlaylistId,
  fetchMyYouTubeLikedVideos,
  fetchMyYouTubePlaylists,
  fetchMyYouTubeProfile,
  fetchMyYouTubeSubscriptions,
  fetchYouTubePlaylistItemsOAuth,
  parseTakeoutSubscriptionsCsv,
  parseTakeoutWatchHistoryJson,
  requestYouTubeOAuthToken,
} from '../lib/youtubeAuth';

type WeTubeSubTab = 'explore' | 'foryou' | 'subscriptions' | 'liked' | 'playlists' | 'history';

const CATEGORIES = [
  { id: 'all', label: 'Trending' },
  { id: 'sports', label: 'Sports' },
  { id: 'tech', label: 'Tech' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'music', label: 'Music' },
  { id: 'news', label: 'News' },
  { id: 'podcasts', label: 'Podcasts' },
  { id: 'trailers', label: 'Trailers' },
];

const KIDS_CATEGORIES = [
  { id: 'all', label: 'Kids Picks' },
  { id: 'cartoons', label: 'Cartoons' },
  { id: 'educational', label: 'Learning' },
  { id: 'science', label: 'Science' },
  { id: 'animals', label: 'Animals' },
  { id: 'music', label: 'Kids Music' },
  { id: 'crafts', label: 'Art & Crafts' },
  { id: 'gaming', label: 'Family Gaming' },
];

const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const GRID_SCALE_CLASSES: Record<WeTubeCardScale, string> = {
  sm: 'grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5',
  md: 'grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
  lg: 'grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3',
  xl: 'grid-cols-1 gap-5 sm:grid-cols-2',
};

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (VIDEO_ID_RE.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return VIDEO_ID_RE.test(id) ? id : null;
    }
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      const v = u.searchParams.get('v');
      if (v && VIDEO_ID_RE.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      const markerIdx = parts.findIndex((p) => p === 'embed' || p === 'shorts' || p === 'live' || p === 'v');
      if (markerIdx >= 0 && parts[markerIdx + 1] && VIDEO_ID_RE.test(parts[markerIdx + 1])) {
        return parts[markerIdx + 1];
      }
    }
  } catch {
    // not a URL
  }
  return null;
}

function formatSegTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

interface YTPlayerInstance {
  destroy?: () => void;
  setPlaybackRate?: (rate: number) => void;
  getCurrentTime?: () => number;
  seekTo?: (seconds: number, allowSeekAhead?: boolean) => void;
  playVideo?: () => void;
  loadVideoById?: (videoId: string) => void;
}

interface YTGlobal {
  Player: new (
    element: HTMLElement,
    options: {
      host?: string;
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (ev: { target: YTPlayerInstance }) => void;
        onStateChange?: (ev: { data: number; target: YTPlayerInstance }) => void;
      };
    },
  ) => YTPlayerInstance;
  PlayerState?: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
  };
}

let ytApiPromise: Promise<YTGlobal | null> | null = null;

function loadYouTubeIframeApi(): Promise<YTGlobal | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  const win = window as Window & {
    YT?: YTGlobal;
    onYouTubeIframeAPIReady?: () => void;
  };
  if (win.YT?.Player) return Promise.resolve(win.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTGlobal | null>((resolve) => {
    const existing = document.getElementById('citadel-yt-iframe-api');
    const prevReady = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => {
      try {
        prevReady?.();
      } catch {
        // ignore
      }
      resolve(win.YT ?? null);
    };
    if (!existing) {
      const script = document.createElement('script');
      script.id = 'citadel-yt-iframe-api';
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    }
    window.setTimeout(() => {
      resolve(win.YT?.Player ? win.YT : null);
    }, 6000);
  });
  return ytApiPromise;
}

export const WeTubePage: React.FC = () => {
  const {
    profiles,
    activeProfileId,
    kidsModeOverride,
    wetubeSubscriptions,
    toggleWetubeSubscription,
    mergeWetubeSubscriptions,
    wetubePlaylists,
    addWetubePlaylist,
    removeWetubePlaylist,
    wetubeHistory,
    recordWetubeHistory,
    importWetubeHistory,
    clearWetubeHistory,
    youtubeAccount,
    setYoutubeAccount,
    byok,
    setByok,
    wetubeSponsorBlock,
    setWetubeSponsorBlock,
    wetubeKidsMode,
    setWetubeKidsMode,
    wetubeAutoplayNext,
    setWetubeAutoplayNext,
    wetubeCardScale,
    setWetubeCardScale,
    wetubeLayout,
    setWetubeLayout,
    startPlayback,
  } = useAppStore();

  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const isKidsProfile = activeProfile?.type === 'kids';
  const effectiveKidsMode = isKidsProfile || kidsModeOverride || wetubeKidsMode;
  const activeCategories = effectiveKidsMode ? KIDS_CATEGORIES : CATEGORIES;

  const [subTab, setSubTab] = useState<WeTubeSubTab>('explore');
  const isTv = isTvPlatform();
  const [category, setCategory] = useState<string>('all');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState<string | null>(null);

  const [videos, setVideos] = useState<WeTubeVideo[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // YouTube Account Connect / Playlists / Takeout modal state
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [googleClientIdInput, setGoogleClientIdInput] = useState(
    byok.googleClientId || (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '',
  );
  const [connectBusy, setConnectBusy] = useState(false);
  const [connectMsg, setConnectMsg] = useState<string | null>(null);
  const [connectErr, setConnectErr] = useState<string | null>(null);
  const [playlistUrlInput, setPlaylistUrlInput] = useState('');
  const [activePlaylist, setActivePlaylist] = useState<WeTubePlaylistRef | null>(null);
  const hasValidYtToken = Boolean(
    youtubeAccount?.accessToken && youtubeAccount.expiresAt > Date.now() + 60_000,
  );

  // Channel view drawer
  const [activeChannel, setActiveChannel] = useState<{
    channelId: string;
    name: string;
    videos: WeTubeVideo[];
    loading: boolean;
  } | null>(null);

  // Stream resolution / Theater modal state
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [theaterStream, setTheaterStream] = useState<WeTubeStreamResponse | null>(null);
  const [isTheaterFullscreen, setIsTheaterFullscreen] = useState(false);
  const [theaterControlsVisible, setTheaterControlsVisible] = useState(true);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [loopVideo, setLoopVideo] = useState(false);
  const [ytApiFallback, setYtApiFallback] = useState(false);
  const [sponsorToast, setSponsorToast] = useState<string | null>(null);
  const [upNextCountdown, setUpNextCountdown] = useState<number | null>(null);

  const ytMountRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const skippedSponsorRef = useRef<Set<string>>(new Set());
  const hideBarTimerRef = useRef<number | null>(null);
  const loopVideoRef = useRef(loopVideo);
  const autoplayRef = useRef(wetubeAutoplayNext);
  const speedRef = useRef(playbackSpeed);
  const sponsorBlockRef = useRef(wetubeSponsorBlock);

  useEffect(() => {
    loopVideoRef.current = loopVideo;
  }, [loopVideo]);
  useEffect(() => {
    autoplayRef.current = wetubeAutoplayNext;
  }, [wetubeAutoplayNext]);
  useEffect(() => {
    speedRef.current = playbackSpeed;
  }, [playbackSpeed]);
  useEffect(() => {
    sponsorBlockRef.current = wetubeSponsorBlock;
  }, [wetubeSponsorBlock]);

  // Reset invalid category when switching kids mode on/off
  useEffect(() => {
    if (!activeCategories.some((c) => c.id === category)) {
      setCategory('all');
    }
  }, [activeCategories, category]);

  const loadExplore = useCallback(
    async (cat: string, query: string | null, kids: boolean) => {
      setLoading(true);
      setError(null);
      try {
        if (query && query.trim()) {
          const res = await searchWeTube(query.trim(), kids);
          setVideos(res.videos);
          setSourceLabel(res.source);
          if (res.videos.length === 0) setError('No videos found for that search.');
        } else {
          const res = await fetchWeTubeTrending(cat, kids);
          setVideos(res.videos);
          setSourceLabel(res.source);
          if (res.videos.length === 0) setError('Could not load trending feed right now.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load WeTube feed');
        setVideos([]);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const loadSubscriptionsFeed = useCallback(async () => {
    if (wetubeSubscriptions.length === 0) {
      setVideos([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const results = await Promise.allSettled(
        wetubeSubscriptions.slice(0, 8).map((ch) => fetchWeTubeChannel(ch.channelId)),
      );
      const merged: WeTubeVideo[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled') {
          merged.push(...r.value.videos.slice(0, 6));
        }
      }
      merged.sort((a, b) => (b.publishedText ?? '').localeCompare(a.publishedText ?? ''));
      setVideos(merged);
      setSourceLabel('rss');
    } catch {
      setError('Could not load subscription feeds.');
    } finally {
      setLoading(false);
    }
  }, [wetubeSubscriptions]);

  const loadForYouFeed = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Build personalized recommendations from real subscriptions + recent history
      const merged: WeTubeVideo[] = [];
      const seen = new Set<string>();
      const pushUnique = (v: WeTubeVideo) => {
        if (seen.has(v.videoId)) return;
        seen.add(v.videoId);
        merged.push(v);
      };

      const subTasks = wetubeSubscriptions.slice(0, 5).map((ch) => fetchWeTubeChannel(ch.channelId));
      const historyTopics = Array.from(
        new Set(
          wetubeHistory
            .slice(0, 5)
            .map((h) => h.author)
            .filter((a) => a && a !== 'YouTube'),
        ),
      ).slice(0, 2);
      const searchTasks = historyTopics.map((topic) => searchWeTube(topic, effectiveKidsMode));

      const [subResults, topicResults] = await Promise.all([
        Promise.allSettled(subTasks),
        Promise.allSettled(searchTasks),
      ]);

      for (const r of subResults) {
        if (r.status === 'fulfilled') r.value.videos.slice(0, 4).forEach(pushUnique);
      }
      for (const r of topicResults) {
        if (r.status === 'fulfilled') r.value.videos.slice(0, 6).forEach(pushUnique);
      }
      if (merged.length === 0) {
        const trend = await fetchWeTubeTrending('all', effectiveKidsMode);
        trend.videos.forEach(pushUnique);
      }
      setVideos(merged.slice(0, 32));
      setSourceLabel('for-you');
    } catch {
      setError('Could not build For You recommendations right now.');
    } finally {
      setLoading(false);
    }
  }, [wetubeSubscriptions, wetubeHistory, effectiveKidsMode]);

  const loadLikedFeed = useCallback(async () => {
    if (!hasValidYtToken || !youtubeAccount) {
      setVideos([]);
      setError('Connect your YouTube account to view your Liked Videos.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const liked = await fetchMyYouTubeLikedVideos(youtubeAccount.accessToken);
      setVideos(liked);
      setSourceLabel('youtube-api');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load liked videos.');
    } finally {
      setLoading(false);
    }
  }, [hasValidYtToken, youtubeAccount]);

  const loadPlaylistVideos = useCallback(
    async (pl: WeTubePlaylistRef) => {
      setActivePlaylist(pl);
      setLoading(true);
      setError(null);
      try {
        if (hasValidYtToken && youtubeAccount && pl.source === 'oauth') {
          const items = await fetchYouTubePlaylistItemsOAuth(youtubeAccount.accessToken, pl.playlistId);
          setVideos(items);
          setSourceLabel('youtube-api');
        } else {
          const res = await fetchWeTubePlaylist(pl.playlistId);
          setVideos(res.videos);
          setSourceLabel('playlist-rss');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load playlist videos.');
        setVideos([]);
      } finally {
        setLoading(false);
      }
    },
    [hasValidYtToken, youtubeAccount],
  );

  const handleConnectYouTubeOAuth = async () => {
    setConnectBusy(true);
    setConnectErr(null);
    setConnectMsg(null);
    try {
      const cid = googleClientIdInput.trim();
      if (cid) setByok({ ...byok, googleClientId: cid });
      const { accessToken, expiresAt } = await requestYouTubeOAuthToken(cid);
      const profile = await fetchMyYouTubeProfile(accessToken);
      setYoutubeAccount({
        accessToken,
        expiresAt,
        channelId: profile.channelId,
        channelName: profile.channelName,
        channelAvatar: profile.channelAvatar,
      });

      const [subsRes, plsRes] = await Promise.allSettled([
        fetchMyYouTubeSubscriptions(accessToken),
        fetchMyYouTubePlaylists(accessToken),
      ]);
      const addedSubs =
        subsRes.status === 'fulfilled' ? mergeWetubeSubscriptions(subsRes.value) : 0;
      const addedPls = plsRes.status === 'fulfilled' ? plsRes.value.length : 0;
      if (plsRes.status === 'fulfilled') {
        plsRes.value.forEach((pl) => addWetubePlaylist(pl));
      }
      setConnectMsg(
        `Connected as ${profile.channelName}! Synced ${addedSubs} new subscription(s) & ${addedPls} playlist(s).`,
      );
      setSubTab('foryou');
    } catch (err) {
      setConnectErr(err instanceof Error ? err.message : 'YouTube sign-in failed.');
    } finally {
      setConnectBusy(false);
    }
  };

  const handleAddPlaylistUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnectErr(null);
    setConnectMsg(null);
    const id = extractYouTubePlaylistId(playlistUrlInput);
    if (!id) {
      setConnectErr('Paste a valid YouTube playlist URL (e.g. youtube.com/playlist?list=PL...).');
      return;
    }
    setConnectBusy(true);
    try {
      const res = await fetchWeTubePlaylist(id);
      const pl: WeTubePlaylistRef = {
        playlistId: id,
        title: res.title || `Playlist ${id.slice(0, 8)}`,
        thumbnail: res.videos[0]?.thumbnail,
        itemCount: res.videos.length,
        source: 'url',
      };
      addWetubePlaylist(pl);
      setPlaylistUrlInput('');
      setConnectMsg(`Saved playlist "${pl.title}" (${res.videos.length} videos).`);
    } catch (err) {
      setConnectErr(err instanceof Error ? err.message : 'Could not fetch playlist feed.');
    } finally {
      setConnectBusy(false);
    }
  };

  const handleTakeoutFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setConnectErr(null);
    setConnectMsg(null);
    try {
      const text = await file.text();
      if (/\.json$/i.test(file.name)) {
        const vids = parseTakeoutWatchHistoryJson(text);
        const added = importWetubeHistory(vids);
        setConnectMsg(`Imported ${added} video(s) from watch-history.json into History & For You!`);
      } else {
        const subs = parseTakeoutSubscriptionsCsv(text);
        const added = mergeWetubeSubscriptions(subs);
        setConnectMsg(`Imported ${added} channel(s) from subscriptions.csv!`);
      }
    } catch {
      setConnectErr('Could not parse that file. Drop YouTube Takeout subscriptions.csv or watch-history.json.');
    } finally {
      e.target.value = '';
    }
  };

  useEffect(() => {
    if (subTab === 'explore') {
      void loadExplore(category, activeQuery, effectiveKidsMode);
    } else if (subTab === 'foryou') {
      void loadForYouFeed();
    } else if (subTab === 'subscriptions') {
      void loadSubscriptionsFeed();
    } else if (subTab === 'liked') {
      void loadLikedFeed();
    } else if (subTab === 'playlists') {
      const target = activePlaylist ?? wetubePlaylists[0];
      if (target) void loadPlaylistVideos(target);
      else setVideos([]);
    }
  }, [
    subTab,
    category,
    activeQuery,
    effectiveKidsMode,
    loadExplore,
    loadForYouFeed,
    loadSubscriptionsFeed,
    loadLikedFeed,
  ]);

  const openChannel = async (channelId: string, name: string) => {
    if (!channelId) return;
    setActiveChannel({ channelId, name, videos: [], loading: true });
    try {
      const res = await fetchWeTubeChannel(channelId);
      setActiveChannel({
        channelId,
        name: res.channelName || name,
        videos: res.videos,
        loading: false,
      });
    } catch {
      setActiveChannel((prev) => (prev ? { ...prev, loading: false } : null));
    }
  };

  const exitOsFullscreenIfActive = useCallback(async () => {
    const bridgeWin = getDesktopBridgeInfo()?.window;
    if (bridgeWin?.isFullscreen && bridgeWin?.toggleFullscreen) {
      const isFs = await bridgeWin.isFullscreen().catch(() => false);
      if (isFs) await bridgeWin.toggleFullscreen().catch(() => {});
      return;
    }
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    }
  }, []);

  const toggleTheaterFullscreen = useCallback(async () => {
    const next = !isTheaterFullscreen;
    setIsTheaterFullscreen(next);
    setTheaterControlsVisible(true);
    const bridgeWin = getDesktopBridgeInfo()?.window;
    if (bridgeWin?.toggleFullscreen && bridgeWin?.isFullscreen) {
      const current = await bridgeWin.isFullscreen().catch(() => false);
      if (current !== next) {
        await bridgeWin.toggleFullscreen().catch(() => {});
      }
      return;
    }
    try {
      if (next && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else if (!next && document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Viewport fullscreen mode still works even if OS fullscreen is denied
    }
  }, [isTheaterFullscreen]);

  const closeTheater = useCallback(() => {
    setTheaterStream(null);
    setUpNextCountdown(null);
    setShowSpeedMenu(false);
    setSponsorToast(null);
    if (isTheaterFullscreen) {
      setIsTheaterFullscreen(false);
      void exitOsFullscreenIfActive();
    }
  }, [isTheaterFullscreen, exitOsFullscreenIfActive]);

  const launchDirectPlayback = (res: WeTubeStreamResponse) => {
    if (res.streams.length === 0) return;
    closeTheater();
    startPlayback({
      mediaId: `wetube-${res.videoId}`,
      mediaType: 'wetube',
      title: res.title,
      poster: res.thumbnail,
      backdrop: res.thumbnail,
      currentStream: res.streams[0],
      versions: res.streams,
      cast: [],
      initialPositionSec: 0,
      isLive: false,
      sponsorSegments: wetubeSponsorBlock ? res.sponsorSegments : [],
    });
  };

  const playVideo = useCallback(
    async (video: WeTubeVideo, preferTheater = false) => {
      setResolvingId(video.videoId);
      setUpNextCountdown(null);
      setError(null);
      try {
        recordWetubeHistory(video);
        const res = await fetchWeTubeStream(video.videoId, effectiveKidsMode);
        const enriched: WeTubeStreamResponse = {
          ...res,
          title:
            res.title && !res.title.startsWith('Video ') ? res.title : video.title,
          author:
            res.author && res.author !== 'YouTube' ? res.author : video.author,
          authorId: res.authorId ?? video.authorId,
        };
        if (enriched.mode === 'direct' && enriched.streams.length > 0 && !preferTheater) {
          launchDirectPlayback(enriched);
        } else {
          setTheaterStream(enriched);
        }
      } catch (err) {
        const embedUrl = `https://www.youtube-nocookie.com/embed/${video.videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1&enablejsapi=1`;
        setTheaterStream({
          videoId: video.videoId,
          title: video.title,
          author: video.author,
          authorId: video.authorId,
          description: video.description,
          durationSec: video.durationSec,
          thumbnail: video.thumbnail,
          streams: [],
          sponsorSegments: [],
          related: [],
          embedUrl,
          mode: 'embed',
          note: err instanceof Error ? err.message : 'Playing via privacy-enhanced embed.',
        });
      } finally {
        setResolvingId(null);
      }
    },
    [effectiveKidsMode, recordWetubeHistory],
  );

  const displayedVideos = subTab === 'history' ? wetubeHistory : videos;

  // Next video candidate for Autoplay Next & Skip Next button
  const nextVideoCandidate = useMemo<WeTubeVideo | null>(() => {
    if (!theaterStream) return null;
    if (theaterStream.related.length > 0) {
      const hit = theaterStream.related.find((r) => r.videoId !== theaterStream.videoId);
      if (hit) return hit;
    }
    const idx = displayedVideos.findIndex((v) => v.videoId === theaterStream.videoId);
    if (idx >= 0 && idx + 1 < displayedVideos.length) {
      return displayedVideos[idx + 1];
    }
    return displayedVideos.find((v) => v.videoId !== theaterStream.videoId) ?? null;
  }, [theaterStream, displayedVideos]);

  // Mount YouTube IFrame JS API Player inside Theater modal
  useEffect(() => {
    if (!theaterStream || !ytMountRef.current) return;
    let cancelled = false;
    setYtApiFallback(false);
    setUpNextCountdown(null);
    skippedSponsorRef.current.clear();

    const mountEl = document.createElement('div');
    mountEl.style.width = '100%';
    mountEl.style.height = '100%';
    ytMountRef.current.innerHTML = '';
    ytMountRef.current.appendChild(mountEl);

    void loadYouTubeIframeApi().then((YT) => {
      if (cancelled) return;
      if (!YT?.Player) {
        setYtApiFallback(true);
        return;
      }
      try {
        ytPlayerRef.current = new YT.Player(mountEl, {
          host: 'https://www.youtube-nocookie.com',
          videoId: theaterStream.videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            enablejsapi: 1,
            fs: 1,
            iv_load_policy: 3,
          },
          events: {
            onReady: (ev) => {
              if (speedRef.current !== 1) {
                try {
                  ev.target.setPlaybackRate?.(speedRef.current);
                } catch {
                  // ignore
                }
              }
            },
            onStateChange: (ev) => {
              if (ev.data === 0) {
                // ENDED
                if (loopVideoRef.current) {
                  ev.target.seekTo?.(0, true);
                  ev.target.playVideo?.();
                } else if (autoplayRef.current) {
                  setUpNextCountdown(5);
                }
              } else if (ev.data === 1) {
                // PLAYING
                setUpNextCountdown(null);
              }
            },
          },
        });
      } catch {
        setYtApiFallback(true);
      }
    });

    return () => {
      cancelled = true;
      try {
        ytPlayerRef.current?.destroy?.();
      } catch {
        // ignore
      }
      ytPlayerRef.current = null;
    };
  }, [theaterStream?.videoId]);

  // Apply playback speed live when user picks a speed
  const applyPlaybackSpeed = (rate: number) => {
    setPlaybackSpeed(rate);
    setShowSpeedMenu(false);
    try {
      ytPlayerRef.current?.setPlaybackRate?.(rate);
    } catch {
      // ignore
    }
  };

  // SponsorBlock live polling inside Theater mode
  useEffect(() => {
    if (!theaterStream || theaterStream.sponsorSegments.length === 0) return;
    const id = window.setInterval(() => {
      if (!sponsorBlockRef.current) return;
      const t = ytPlayerRef.current?.getCurrentTime?.();
      if (typeof t !== 'number' || !Number.isFinite(t)) return;
      const hit = theaterStream.sponsorSegments.find(
        (seg) => t >= seg.startSec && t < seg.endSec - 1,
      );
      if (!hit) return;
      const key = `${hit.category}:${Math.round(hit.startSec)}:${Math.round(hit.endSec)}`;
      if (skippedSponsorRef.current.has(key)) return;
      skippedSponsorRef.current.add(key);
      try {
        ytPlayerRef.current?.seekTo?.(hit.endSec, true);
      } catch {
        return;
      }
      const label =
        hit.category === 'selfpromo'
          ? 'Self-Promo'
          : hit.category === 'interaction'
            ? 'Reminder'
            : hit.category.charAt(0).toUpperCase() + hit.category.slice(1);
      setSponsorToast(`Skipped ${label}`);
      window.setTimeout(() => setSponsorToast(null), 2600);
    }, 500);
    return () => window.clearInterval(id);
  }, [theaterStream]);

  // Autoplay next countdown ticker
  useEffect(() => {
    if (upNextCountdown === null) return;
    if (!nextVideoCandidate) {
      setUpNextCountdown(null);
      return;
    }
    if (upNextCountdown <= 0) {
      setUpNextCountdown(null);
      void playVideo(nextVideoCandidate, true);
      return;
    }
    const id = window.setTimeout(() => {
      setUpNextCountdown((c) => (c === null ? null : c - 1));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [upNextCountdown, nextVideoCandidate, playVideo]);

  // Keyboard shortcuts (F for fullscreen, Esc to exit fullscreen / close Theater)
  useEffect(() => {
    if (!theaterStream) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void toggleTheaterFullscreen();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (isTheaterFullscreen) {
          void toggleTheaterFullscreen();
        } else {
          closeTheater();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [theaterStream, isTheaterFullscreen, toggleTheaterFullscreen, closeTheater]);

  const handleTheaterMouseMove = () => {
    setTheaterControlsVisible(true);
    if (hideBarTimerRef.current) window.clearTimeout(hideBarTimerRef.current);
    if (isTheaterFullscreen) {
      hideBarTimerRef.current = window.setTimeout(() => {
        setTheaterControlsVisible(false);
        setShowSpeedMenu(false);
      }, 2800);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = searchInput.trim();
    if (!raw) {
      setActiveQuery(null);
      setSubTab('explore');
      return;
    }
    const directId = extractYouTubeVideoId(raw);
    if (directId) {
      void playVideo({
        videoId: directId,
        title: `YouTube Video (${directId})`,
        author: 'YouTube',
        thumbnail: `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`,
      });
      return;
    }
    setActiveQuery(raw);
    setSubTab('explore');
  };

  const isSubscribed = (channelId?: string) =>
    Boolean(channelId && wetubeSubscriptions.some((s) => s.channelId === channelId));

  return (
    <div className="mx-auto max-w-[1680px] space-y-5 px-4 pb-16 pt-2 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight text-white">
            <PlaySquare className="h-6 w-6 accent-text" />
            <span>WeTube</span>
            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              Ad-Free
            </span>
            {activeProfile?.name && (
              <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-200">
                Profile: {activeProfile.name}
              </span>
            )}
            {effectiveKidsMode && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-300">
                <Baby className="h-3 w-3" />
                Kids
              </span>
            )}
          </h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            {effectiveKidsMode
              ? 'Safe kid-friendly feed · SponsorBlock auto-skip & True Fullscreen controls'
              : 'Watch YouTube without ads · True Fullscreen, Speed, Loop, Autoplay Next & SponsorBlock'}
            {sourceLabel ? ` · feed: ${sourceLabel}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleSearchSubmit} className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={
                effectiveKidsMode
                  ? 'Search kid-friendly videos...'
                  : 'Search videos or paste YouTube URL...'
              }
              className="w-56 rounded-full border border-white/15 bg-zinc-950/80 py-1.5 pl-8 pr-8 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none sm:w-72"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setActiveQuery(null);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          {/* WeTube Kids Mode Toggle */}
          {isKidsProfile || kidsModeOverride ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-200">
              <Baby className="h-3.5 w-3.5" />
              Kids Mode Active
            </span>
          ) : (
            <button
              type="button"
              data-focusable="true"
              onClick={() => setWetubeKidsMode(!wetubeKidsMode)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                wetubeKidsMode
                  ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                  : 'border-white/15 bg-zinc-900 text-zinc-300 hover:text-white'
              }`}
            >
              <Baby className="h-3.5 w-3.5" />
              <span>Kids: {wetubeKidsMode ? 'On' : 'Off'}</span>
            </button>
          )}

          <button
            type="button"
            data-focusable="true"
            onClick={() => setWetubeSponsorBlock(!wetubeSponsorBlock)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
              wetubeSponsorBlock
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                : 'border-white/15 bg-zinc-900 text-zinc-400'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">SponsorBlock:</span>
            <span>{wetubeSponsorBlock ? 'On' : 'Off'}</span>
          </button>

          {!effectiveKidsMode && (
            hasValidYtToken && youtubeAccount ? (
              <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-zinc-900/90 py-1 pl-1.5 pr-2.5 text-xs">
                {youtubeAccount.channelAvatar ? (
                  <img
                    src={youtubeAccount.channelAvatar}
                    alt=""
                    className="h-5 w-5 rounded-full object-cover"
                  />
                ) : (
                  <LogIn className="h-3.5 w-3.5 text-emerald-300" />
                )}
                <span className="max-w-[110px] truncate font-semibold text-white">
                  {youtubeAccount.channelName}
                </span>
                <button
                  type="button"
                  title="Disconnect YouTube account"
                  onClick={() => setYoutubeAccount(null)}
                  className="text-zinc-400 hover:text-rose-300"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-focusable="true"
                onClick={() => {
                  setConnectErr(null);
                  setConnectMsg(null);
                  setShowConnectModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Connect YouTube</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Sub-tabs + View Mode & Thumbnail Scale Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-0.5 rounded-full border border-white/15 bg-zinc-950/70 p-1">
          {(
            [
              { id: 'explore', label: effectiveKidsMode ? 'Kids Explore' : 'Explore', icon: <Sparkles className="h-3.5 w-3.5" /> },
              { id: 'foryou', label: 'For You', icon: <Play className="h-3 w-3" /> },
              {
                id: 'subscriptions',
                label: `Subs (${wetubeSubscriptions.length})`,
                icon: <Bell className="h-3.5 w-3.5" />,
              },
              ...(hasValidYtToken
                ? [{ id: 'liked' as const, label: 'Liked', icon: <ThumbsUp className="h-3.5 w-3.5" /> }]
                : []),
              {
                id: 'playlists',
                label: `Playlists (${wetubePlaylists.length})`,
                icon: <ListVideo className="h-3.5 w-3.5" />,
              },
              {
                id: 'history',
                label: `History (${wetubeHistory.length})`,
                icon: <History className="h-3.5 w-3.5" />,
              },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              data-focusable="true"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                subTab === t.id ? 'accent-bg' : 'text-zinc-300 hover:text-white'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Thumbnail Size Scale (when in Grid mode) */}
          {wetubeLayout === 'grid' && (
            <div className="flex items-center gap-0.5 rounded-full border border-white/15 bg-zinc-950/70 p-1 text-[10px] font-bold">
              {(['sm', 'md', 'lg', 'xl'] as WeTubeCardScale[]).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  data-focusable="true"
                  title={`Thumbnail size ${sz.toUpperCase()}`}
                  onClick={() => setWetubeCardScale(sz)}
                  className={`rounded-full px-2.5 py-1 uppercase transition ${
                    wetubeCardScale === sz
                      ? 'bg-white text-black'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          )}

          {/* Grid / List View Switcher */}
          <div className="flex items-center rounded-full border border-white/15 bg-zinc-950/70 p-1">
            <button
              type="button"
              data-focusable="true"
              title="Grid View"
              onClick={() => setWetubeLayout('grid')}
              className={`rounded-full p-1.5 transition ${
                wetubeLayout === 'grid' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-focusable="true"
              title="Compact List View"
              onClick={() => setWetubeLayout('list')}
              className={`rounded-full p-1.5 transition ${
                wetubeLayout === 'list' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>

          {subTab === 'history' && wetubeHistory.length > 0 && (
            <button
              type="button"
              data-focusable="true"
              onClick={clearWetubeHistory}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-rose-500/20 hover:text-rose-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Category Pills */}
      {subTab === 'explore' && (
        <div className="flex flex-wrap items-center gap-1.5">
          {activeCategories.map((cat) => {
            const active = !activeQuery && category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                data-focusable="true"
                onClick={() => {
                  setActiveQuery(null);
                  setCategory(cat.id);
                }}
                className={`rounded-full border px-3.5 py-1 text-xs font-semibold transition ${
                  active
                    ? 'border-white/60 bg-white text-black'
                    : 'border-white/10 bg-zinc-900/70 text-zinc-300 hover:border-white/30 hover:text-white'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
          {activeQuery && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/15 px-3 py-1 text-xs font-semibold text-sky-200">
              Search: “{activeQuery}”
              <button
                type="button"
                onClick={() => {
                  setActiveQuery(null);
                  setSearchInput('');
                }}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
        </div>
      )}

      {subTab === 'playlists' && (
        <div className="flex flex-wrap items-center gap-1.5">
          {wetubePlaylists.map((pl) => {
            const active = (activePlaylist?.playlistId ?? wetubePlaylists[0]?.playlistId) === pl.playlistId;
            return (
              <div key={pl.playlistId} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => void loadPlaylistVideos(pl)}
                  className={`rounded-full border px-3.5 py-1 text-xs font-semibold transition ${
                    active
                      ? 'border-white/60 bg-white text-black'
                      : 'border-white/10 bg-zinc-900/70 text-zinc-300 hover:border-white/30 hover:text-white'
                  }`}
                >
                  {pl.title}
                </button>
                <button
                  type="button"
                  title="Remove playlist"
                  onClick={() => removeWetubePlaylist(pl.playlistId)}
                  className="rounded-full p-1 text-zinc-500 hover:bg-white/10 hover:text-rose-300"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            data-focusable="true"
            onClick={() => setShowConnectModal(true)}
            className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold text-zinc-200 hover:bg-white/15"
          >
            <Plus className="h-3 w-3" />
            Add Playlist / Connect
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          {error}
        </div>
      )}

      {/* Channel Drawer Banner */}
      {activeChannel && (
        <div className="tv-panel space-y-3 rounded-3xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-white">{activeChannel.name}</div>
              <div className="text-[11px] text-zinc-400">Latest uploads via YouTube RSS</div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-focusable="true"
                onClick={() =>
                  toggleWetubeSubscription({
                    channelId: activeChannel.channelId,
                    name: activeChannel.name,
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                  isSubscribed(activeChannel.channelId)
                    ? 'border border-white/20 bg-white/10 text-white'
                    : 'accent-bg'
                }`}
              >
                {isSubscribed(activeChannel.channelId) ? (
                  <>
                    <BellOff className="h-3.5 w-3.5" /> Subscribed
                  </>
                ) : (
                  <>
                    <Bell className="h-3.5 w-3.5" /> Subscribe
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveChannel(null)}
                className="rounded-full bg-white/10 p-1.5 text-zinc-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {activeChannel.loading ? (
            <div className="flex items-center gap-2 py-4 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading channel videos...
            </div>
          ) : (
            <div data-tv-row="true" className="flex gap-3 overflow-x-auto pb-2">
              {activeChannel.videos.map((v) => (
                <button
                  key={v.videoId}
                  type="button"
                  data-focusable="true"
                  onClick={() => void playVideo(v)}
                  className="w-56 shrink-0 space-y-1.5 rounded-2xl border border-white/10 bg-zinc-950/70 p-2 text-left transition hover:border-white/40"
                >
                  <div className="relative aspect-video overflow-hidden rounded-xl bg-black">
                    <img src={v.thumbnail} alt="" className="h-full w-full object-cover" />
                  </div>
                  <div className="line-clamp-2 text-xs font-semibold text-white">{v.title}</div>
                  <div className="text-[10px] text-zinc-400">
                    {v.viewsText ?? ''} {v.publishedText ? `· ${v.publishedText}` : ''}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Video Grid or Compact List */}
      {loading ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-white/10 bg-zinc-950/50 py-20 text-zinc-400">
          <Loader2 className="h-7 w-7 animate-spin" />
          <p className="mt-2 text-xs">Loading {effectiveKidsMode ? 'WeTube Kids' : 'WeTube'} feed...</p>
        </div>
      ) : displayedVideos.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-white/15 bg-zinc-950/50 px-6 py-16 text-center">
          <PlaySquare className="mb-3 h-10 w-10 text-zinc-500" />
          <div className="text-base font-bold text-white">
            {subTab === 'subscriptions'
              ? 'No subscriptions yet'
              : subTab === 'history'
                ? 'Your WeTube history is empty'
                : 'No videos loaded'}
          </div>
          <p className="mt-1 max-w-md text-xs text-zinc-400">
            {subTab === 'subscriptions'
              ? 'Click any channel name on a video card to browse uploads and subscribe (synced across your devices).'
              : 'Search for a video, pick a category, or paste any YouTube URL above.'}
          </p>
        </div>
      ) : wetubeLayout === 'list' ? (
        <div className="space-y-2.5">
          {displayedVideos.map((v) => {
            const isResolving = resolvingId === v.videoId;
            return (
              <div
                key={v.videoId}
                className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-2.5 transition hover:border-white/30 hover:bg-zinc-900 sm:gap-4"
              >
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => void playVideo(v)}
                  className="relative aspect-video w-36 shrink-0 overflow-hidden rounded-xl bg-black sm:w-48"
                >
                  <img
                    src={v.thumbnail}
                    alt={v.title}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                  {v.durationText && (
                    <span
                      className={`absolute bottom-1.5 right-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        v.isLive ? 'bg-rose-600 text-white' : 'bg-black/80 text-zinc-100'
                      }`}
                    >
                      {v.durationText}
                    </span>
                  )}
                </button>

                <div className="min-w-0 flex-1 space-y-1">
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => void playVideo(v)}
                    className="line-clamp-2 text-left text-sm font-semibold text-white hover:underline"
                  >
                    {v.title}
                  </button>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-400">
                    <button
                      type="button"
                      onClick={() =>
                        v.authorId
                          ? void openChannel(v.authorId, v.author)
                          : setActiveQuery(v.author)
                      }
                      className="font-medium text-zinc-300 hover:text-white hover:underline"
                    >
                      {v.author}
                    </button>
                    {v.viewsText && <span>· {v.viewsText}</span>}
                    {v.publishedText && <span>· {v.publishedText}</span>}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 pr-1">
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => void playVideo(v)}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full accent-bg shadow"
                    title="Play"
                  >
                    {isResolving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="ml-0.5 h-4 w-4 fill-current" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Open in Theater"
                    onClick={() => void playVideo(v, true)}
                    className="hidden h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/5 text-zinc-300 hover:bg-white/15 hover:text-white sm:inline-flex"
                  >
                    <Tv className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className={`grid ${GRID_SCALE_CLASSES[wetubeCardScale]}`}>
          {displayedVideos.map((v) => {
            const isResolving = resolvingId === v.videoId;
            return (
              <div
                key={v.videoId}
                className="tv-card-shell group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70 transition hover:border-white/30 hover:bg-zinc-900"
              >
                <button
                  type="button"
                  data-focusable="true"
                  data-tv-card="true"
                  onClick={() => void playVideo(v)}
                  className="relative aspect-video w-full overflow-hidden bg-black text-left"
                >
                  <img
                    src={v.thumbnail}
                    alt={v.title}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                  {v.durationText && (
                    <span
                      className={`absolute bottom-2 right-2 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        v.isLive
                          ? 'bg-rose-600 text-white'
                          : 'bg-black/80 text-zinc-100'
                      }`}
                    >
                      {v.durationText}
                    </span>
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition group-hover:bg-black/35">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-black opacity-0 shadow-lg transition group-hover:opacity-100">
                      {isResolving ? (
                        <Loader2 className="h-5 w-5 animate-spin" />
                      ) : (
                        <Play className="ml-0.5 h-5 w-5 fill-current" />
                      )}
                    </div>
                  </div>
                </button>

                <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                  <button
                    type="button"
                    data-focusable={isTv ? undefined : 'true'}
                    data-tv-skip={isTv ? 'true' : undefined}
                    onClick={() => void playVideo(v)}
                    className="line-clamp-2 text-left text-sm font-semibold leading-snug text-white hover:underline"
                  >
                    {v.title}
                  </button>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <button
                      type="button"
                      onClick={() =>
                        v.authorId
                          ? void openChannel(v.authorId, v.author)
                          : setActiveQuery(v.author)
                      }
                      className="truncate font-medium text-zinc-300 hover:text-white hover:underline"
                    >
                      {v.author}
                    </button>
                    <button
                      type="button"
                      data-focusable={isTv ? undefined : 'true'}
                      data-tv-skip={isTv ? 'true' : undefined}
                      title="Open in Theater / Embed"
                      onClick={() => void playVideo(v, true)}
                      className={
                        isTv
                          ? 'hidden'
                          : 'shrink-0 rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white'
                      }
                    >
                      <Tv className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {(v.viewsText || v.publishedText) && (
                    <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                      <Clock className="h-2.5 w-2.5" />
                      <span className="truncate">
                        {[v.viewsText, v.publishedText].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* WeTube Pro Theater / True Fullscreen Modal */}
      {theaterStream && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={theaterStream.title}
          onMouseMove={handleTheaterMouseMove}
          className={`fixed inset-0 z-50 flex items-center justify-center bg-black ${
            isTheaterFullscreen ? 'p-0' : 'bg-black/85 p-3 backdrop-blur-md sm:p-6'
          }`}
        >
          <div
            className={`relative flex flex-col overflow-hidden ${
              isTheaterFullscreen
                ? 'h-screen w-screen max-w-none rounded-none bg-black'
                : 'tv-glass max-h-[92vh] w-full max-w-5xl rounded-3xl shadow-glass'
            }`}
          >
            {/* Header Bar (auto-hides in true fullscreen) */}
            <div
              className={`z-20 flex items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5 transition-opacity duration-200 ${
                isTheaterFullscreen
                  ? `absolute inset-x-0 top-0 bg-gradient-to-b from-black/85 via-black/45 to-transparent border-b-0 ${
                      theaterControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
                    }`
                  : ''
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <PlaySquare className="h-4 w-4 shrink-0 accent-text" />
                <span className="truncate text-sm font-bold text-white">
                  {theaterStream.title}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {theaterStream.streams.length > 0 && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => launchDirectPlayback(theaterStream)}
                    className="inline-flex items-center gap-1.5 rounded-full accent-bg px-3 py-1 text-xs font-bold"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    <span className="hidden sm:inline">Native Player</span>
                  </button>
                )}

                {/* Speed Control */}
                <div className="relative">
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setShowSpeedMenu((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-[11px] font-bold text-zinc-100 hover:bg-white/15"
                    title="Playback Speed"
                  >
                    <Gauge className="h-3.5 w-3.5" />
                    <span>{playbackSpeed}x</span>
                  </button>
                  {showSpeedMenu && (
                    <div className="absolute right-0 top-9 z-40 flex flex-col overflow-hidden rounded-xl border border-white/15 bg-zinc-950/95 shadow-glass">
                      {PLAYBACK_SPEEDS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => applyPlaybackSpeed(r)}
                          className={`px-3.5 py-1.5 text-left text-xs font-semibold hover:bg-white/15 ${
                            playbackSpeed === r ? 'accent-text bg-white/10' : 'text-zinc-200'
                          }`}
                        >
                          {r === 1 ? '1x (Normal)' : `${r}x`}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Loop Video */}
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setLoopVideo((v) => !v)}
                  title={loopVideo ? 'Loop On' : 'Loop Off'}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    loopVideo
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                      : 'border-white/15 bg-black/60 text-zinc-300 hover:text-white'
                  }`}
                >
                  <Repeat className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Loop</span>
                </button>

                {/* Autoplay Next */}
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setWetubeAutoplayNext(!wetubeAutoplayNext)}
                  title={wetubeAutoplayNext ? 'Autoplay Next On' : 'Autoplay Next Off'}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    wetubeAutoplayNext
                      ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                      : 'border-white/15 bg-black/60 text-zinc-300 hover:text-white'
                  }`}
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Autoplay</span>
                </button>

                {/* Next Video Button */}
                {nextVideoCandidate && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => void playVideo(nextVideoCandidate, true)}
                    title={`Next: ${nextVideoCandidate.title}`}
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/15"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    <span className="hidden lg:inline">Next</span>
                  </button>
                )}

                {/* True Fullscreen Toggle */}
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => void toggleTheaterFullscreen()}
                  title={isTheaterFullscreen ? 'Exit Fullscreen (F)' : 'True Fullscreen (F)'}
                  className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/60 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-white hover:text-black"
                >
                  {isTheaterFullscreen ? (
                    <Minimize className="h-3.5 w-3.5" />
                  ) : (
                    <Maximize className="h-3.5 w-3.5" />
                  )}
                  <span className="hidden sm:inline">
                    {isTheaterFullscreen ? 'Exit Full' : 'Fullscreen'}
                  </span>
                </button>

                {!effectiveKidsMode && (
                  <a
                    href={`https://www.youtube.com/watch?v=${theaterStream.videoId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="hidden items-center gap-1 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/15 sm:inline-flex"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}

                <button
                  type="button"
                  data-focusable="true"
                  onClick={closeTheater}
                  aria-label="Close player"
                  className="rounded-full bg-white/15 p-1.5 text-white hover:bg-white hover:text-black"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Video Container */}
            <div
              className={
                isTheaterFullscreen
                  ? 'relative h-full w-full flex-1 bg-black'
                  : 'overflow-y-auto p-4 space-y-4'
              }
            >
              <div
                className={
                  isTheaterFullscreen
                    ? 'relative h-full w-full bg-black'
                    : 'relative aspect-video w-full overflow-hidden rounded-2xl bg-black'
                }
              >
                {ytApiFallback ? (
                  <iframe
                    src={theaterStream.embedUrl}
                    title={theaterStream.title}
                    allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                    allowFullScreen
                    className="h-full w-full border-0"
                  />
                ) : (
                  <div ref={ytMountRef} className="h-full w-full" />
                )}

                {/* Live SponsorBlock Skip Toast */}
                {sponsorToast && (
                  <div className="pointer-events-none absolute left-1/2 top-14 z-30 -translate-x-1/2 rounded-full border border-emerald-400/40 bg-emerald-950/90 px-4 py-1.5 text-xs font-bold text-emerald-200 shadow-lg backdrop-blur-md">
                    ✓ {sponsorToast}
                  </div>
                )}

                {/* Autoplay Next Countdown Overlay */}
                {upNextCountdown !== null && nextVideoCandidate && (
                  <div className="tv-glass absolute bottom-16 right-4 z-30 w-72 rounded-2xl p-3.5 shadow-glass">
                    <div className="text-[10px] font-bold uppercase tracking-widest accent-text">
                      Up Next in {upNextCountdown}s
                    </div>
                    <div className="mt-1 line-clamp-2 text-xs font-bold text-white">
                      {nextVideoCandidate.title}
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-zinc-400">
                      {nextVideoCandidate.author}
                    </div>
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setUpNextCountdown(null);
                          void playVideo(nextVideoCandidate, true);
                        }}
                        className="flex-1 rounded-full accent-bg px-3 py-1 text-[11px] font-bold"
                      >
                        Play Now
                      </button>
                      <button
                        type="button"
                        onClick={() => setUpNextCountdown(null)}
                        className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/20"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Metadata & Up Next (hidden when in True Fullscreen) */}
              {!isTheaterFullscreen && (
                <>
                  {theaterStream.note && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-[11px] text-amber-200">
                      {theaterStream.note}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-bold text-white">{theaterStream.author}</div>
                      {theaterStream.sponsorSegments.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                            SponsorBlock:
                          </span>
                          {theaterStream.sponsorSegments.map((seg: SponsorBlockSegment, i: number) => (
                            <span
                              key={i}
                              className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-200"
                            >
                              {seg.category} {formatSegTime(seg.startSec)}–{formatSegTime(seg.endSec)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {theaterStream.authorId && (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() =>
                          toggleWetubeSubscription({
                            channelId: theaterStream.authorId!,
                            name: theaterStream.author,
                          })
                        }
                        className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold ${
                          isSubscribed(theaterStream.authorId)
                            ? 'border border-white/20 bg-white/10 text-white'
                            : 'accent-bg'
                        }`}
                      >
                        {isSubscribed(theaterStream.authorId) ? (
                          <>
                            <BellOff className="h-3.5 w-3.5" /> Subscribed
                          </>
                        ) : (
                          <>
                            <Bell className="h-3.5 w-3.5" /> Subscribe
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {theaterStream.description && (
                    <p className="whitespace-pre-line rounded-2xl border border-white/10 bg-zinc-950/60 p-3.5 text-xs text-zinc-300">
                      {theaterStream.description}
                    </p>
                  )}

                  {theaterStream.related.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-zinc-300">Up Next</div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {theaterStream.related.slice(0, 6).map((rel) => (
                          <button
                            key={rel.videoId}
                            type="button"
                            data-focusable="true"
                            onClick={() => void playVideo(rel, true)}
                            className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-zinc-950/60 p-2 text-left hover:border-white/30"
                          >
                            <img
                              src={rel.thumbnail}
                              alt=""
                              className="h-14 w-24 shrink-0 rounded-lg object-cover"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="line-clamp-2 text-xs font-semibold text-white">
                                {rel.title}
                              </div>
                              <div className="truncate text-[10px] text-zinc-400">{rel.author}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Connect YouTube Account / Playlists / Takeout Modal */}
      {showConnectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
          <div className="tv-glass relative w-full max-w-lg space-y-5 rounded-3xl p-6 shadow-glass">
            <button
              type="button"
              onClick={() => setShowConnectModal(false)}
              className="absolute right-4 top-4 rounded-full bg-white/10 p-1.5 text-zinc-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>

            <div>
              <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                <PlaySquare className="h-5 w-5 accent-text" />
                Connect Your YouTube
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Pull your subscriptions, liked videos, saved playlists, and watch history into WeTube.
              </p>
            </div>

            {connectMsg && (
              <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3.5 py-2 text-xs text-emerald-200">
                {connectMsg}
              </div>
            )}
            {connectErr && (
              <div className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3.5 py-2 text-xs text-rose-200">
                {connectErr}
              </div>
            )}

            {/* Option 1: Official Google OAuth */}
            <div className="space-y-2 rounded-2xl border border-white/10 bg-zinc-950/60 p-4">
              <div className="text-xs font-bold text-white">1. Sign In with Google (Official YouTube API)</div>
              <p className="text-[11px] text-zinc-400">
                Syncs your real Subscriptions, Liked Videos &amp; Playlists. Uses a free Google Cloud OAuth 2.0 Web Client ID (origin:{' '}
                <code className="rounded bg-white/10 px-1 py-0.5 text-[10px] text-zinc-200">
                  {typeof window !== 'undefined' ? window.location.origin : 'https://your-citadel-tv.pages.dev'}
                </code>
                ).
              </p>
              <input
                type="text"
                value={googleClientIdInput}
                onChange={(e) => setGoogleClientIdInput(e.target.value)}
                placeholder="xxxxx.apps.googleusercontent.com"
                className="w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none"
              />
              <button
                type="button"
                disabled={connectBusy}
                onClick={() => void handleConnectYouTubeOAuth()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl accent-bg px-4 py-2 text-xs font-bold disabled:opacity-50"
              >
                {connectBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
                <span>Sign In with Google &amp; Sync YouTube</span>
              </button>
            </div>

            {/* Option 2: Zero-login Playlist URL */}
            <form
              onSubmit={(e) => void handleAddPlaylistUrl(e)}
              className="space-y-2 rounded-2xl border border-white/10 bg-zinc-950/60 p-4"
            >
              <div className="text-xs font-bold text-white">2. Save Any YouTube Playlist (No Login)</div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={playlistUrlInput}
                  onChange={(e) => setPlaylistUrlInput(e.target.value)}
                  placeholder="https://www.youtube.com/playlist?list=PL..."
                  className="min-w-0 flex-1 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={connectBusy}
                  className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-black hover:bg-zinc-200 disabled:opacity-50"
                >
                  Save
                </button>
              </div>
            </form>

            {/* Option 3: Google Takeout Import */}
            <div className="space-y-2 rounded-2xl border border-white/10 bg-zinc-950/60 p-4">
              <div className="text-xs font-bold text-white">3. Import Google Takeout (Watch History / Subs)</div>
              <p className="text-[11px] text-zinc-400">
                Google does not allow third-party apps to read Watch History via API, so dropping{' '}
                <code className="rounded bg-white/10 px-1 py-0.5 text-[10px]">watch-history.json</code> or{' '}
                <code className="rounded bg-white/10 px-1 py-0.5 text-[10px]">subscriptions.csv</code> imports it cleanly!
              </p>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20">
                <Upload className="h-3.5 w-3.5" />
                <span>Choose Takeout File (.json / .csv)</span>
                <input
                  type="file"
                  accept=".json,.csv,application/json,text/csv"
                  onChange={(e) => void handleTakeoutFile(e)}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
