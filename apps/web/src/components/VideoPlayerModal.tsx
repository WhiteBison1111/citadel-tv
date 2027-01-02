import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FastForward,
  Gauge,
  Layers,
  ListVideo,
  Maximize,
  Maximize2,
  Minimize,
  Moon,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SkipForward,
  Sparkles,
  Subtitles,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  SUBTITLE_BG_COLOR_PRESETS,
  buildExternalPlayerUrl,
  computeSeriesCreditsTiming,
  defaultOpacityPctForStyle,
  episodeWatchedKeys,
  formatPlaybackEndTime,
  getStreamLanguages,
  isAnimeContent,
  orderExternalSubtitlesForAnime,
  resolvePreferredLanguage,
  resolveSubtitleBgCss,
  resolveSubtitleBgOpacityPct,
  scoreStreamForPlayback,
  type CastMember,
  type ExternalSubtitleTrack,
  type MediaSegments,
  type ResolvedStream,
  type XRayResponse,
} from '@normandy/shared';
import { useAppStore } from '../store/useAppStore';
import {
  autoSelectEmbeddedAudioByLang,
  captureCurrentVideoFrame,
  captureProxiedVideoFrame,
  captureZoomCropFromVideo,
  checkVideoHasAudioDecoded,
  destroyActiveWebPlayer,
  detectBrowserAudioCapabilities,
  getActivePlayerPosition,
  getActivePlayerPositionSync,
  getDeviceLocale,
  getLiveWindowInfo,
  getPlayerTracks,
  isIosDevice,
  isLikelyBrowserSilentCodec,
  isNativeAndroidTv,
  isTransmuxActive,
  mountSinglePlayer,
  pauseActivePlayer,
  resumeActivePlayer,
  seekActivePlayer,
  seekLivePlayerBy,
  selectPlayerTrack,
  setActivePlayerAspectMode,
  setActivePlayerSpeed,
  setActivePlayerVolume,
  setTransmuxProbedInfo,
  stopActivePlayer,
  switchActiveSource,
  syncActivePlayerToLiveEdge,
  type TransmuxPlayerOption,
} from '../lib/playerBridge';
import { extractDialogueWindow, parseVttCues, type VttCue } from '../lib/vttDialogue';
import { buildCastContactSheet, type CastContactSheetResult } from '../lib/castContactSheet';
import {
  cleanTrackLabel,
  getLanguageMeta,
  getTrackQualities,
  groupTracksByLanguage,
  matchesPreferredLanguages,
} from '../lib/trackLabels';
import {
  analyzeXRayFrame,
  autoDetectTransmuxServer,
  buildVttSubtitleProxyUrl,
  fetchMediaSegments,
  fetchStreamsForTitle,
  fetchSubtitlesWithMeta,
  fetchTitleCredits,
  type SubtitleSourceDiagnostic,
  getDesktopBridgeInfo,
  isEmbeddedMpvShell,
  probeTransmuxStream,
  resolveDebridStream,
  resolveStreamUrlForWeb,
  testTransmuxServer,
} from '../lib/api';
import {
  captureMoviFrame,
  destroyMoviPlayer,
  isMoviWebCodecsSupported,
  mountMoviPlayer,
  pauseMoviPlayer,
  resumeMoviPlayer,
  seekMoviPlayer,
  selectMoviAudioTrack,
  selectMoviSubtitleTrack,
  setMoviFitMode,
  setMoviSpeed,
  setMoviSubtitleDelay,
  setMoviVolume,
} from '../lib/moviBridge';
import { XRayOverlay } from './XRayOverlay';
import { OtherVersionsDrawer } from './OtherVersionsDrawer';
import { SeekPreviewCard } from './SeekPreviewCard';

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback);
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

function downscaleFrameBase64(
  dataUrl: string,
  maxWidth = 960,
  quality = 0.78,
): Promise<string> {
  if (!dataUrl || dataUrl.length < 90_000 || typeof Image === 'undefined') {
    return Promise.resolve(dataUrl);
  }
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h || w <= maxWidth) {
          resolve(dataUrl);
          return;
        }
        const scale = maxWidth / w;
        const targetW = Math.round(w * scale);
        const targetH = Math.round(h * scale);
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const out = canvas.toDataURL('image/jpeg', quality);
        resolve(out && out.length < dataUrl.length ? out : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
const LIVE_SPEEDS = [1, 1.1, 1.25] as const;
const ASPECT_CYCLE: Array<'contain' | 'cover' | 'fill'> = ['contain', 'cover', 'fill'];
const ASPECT_LABELS: Record<'contain' | 'cover' | 'fill', string> = {
  contain: 'Fit',
  cover: 'Zoom',
  fill: 'Stretch',
};

const LANG_SHORT_CODES: Record<string, string> = {
  English: 'en',
  Spanish: 'es',
  French: 'fr',
  German: 'de',
  Italian: 'it',
  Portuguese: 'pt',
  Japanese: 'ja',
  Korean: 'ko',
  Hindi: 'hi',
  Russian: 'ru',
  Polish: 'pl',
  Dutch: 'nl',
  Turkish: 'tr',
  Arabic: 'ar',
  Chinese: 'zh',
  Ukrainian: 'uk',
};

export const VideoPlayerModal: React.FC = () => {
  const {
    activePlayback,
    selectedTitle,
    startPlayback,
    closePlayback,
    switchPlaybackVersion,
    openActorProfile,
    recordWatchProgress,
    markWatched,
    autoProxyWebStreams,
    setAutoProxyWebStreams,
    debrid,
    playback,
    setPlayback,
    byok,
    addons,
    titleOptimizer,
    subtitleStyle,
    setSubtitleStyle,
    appearance,
    playerVolume,
    playerMuted,
    setPlayerAudio,
  } = useAppStore();

  const nativeAndroid = isNativeAndroidTv();
  const embeddedMpv = isEmbeddedMpvShell();
  const isIos = isIosDevice();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const moviCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const posRef = useRef({ currentTime: 0, duration: 0 });
  const triedStreamIdsRef = useRef<Set<string>>(new Set());
  const autoSkipCountRef = useRef(0);
  const activePlayableUrlRef = useRef<string>('');
  const xrayRunSeqRef = useRef(0);
  const xrayAbortRef = useRef<AbortController | null>(null);
  const xrayCacheRef = useRef<Map<string, XRayResponse>>(new Map());
  useEffect(() => () => {
    xrayAbortRef.current?.abort();
  }, []);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const skipPreviewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const preloadedNextRef = useRef<{
    episodeIdx: number;
    stream: ResolvedStream;
    versions: ResolvedStream[];
    playableUrl: string;
  } | null>(null);
  const preloadingNextRef = useRef<number | null>(null);
  const preloadVideoRef = useRef<HTMLVideoElement | null>(null);
  const lastUiTimeUpdateRef = useRef(0);
  const seekDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSeekTargetRef = useRef<number | null>(null);
  const seekHoldUntilRef = useRef(0);
  const isScrubbingRef = useRef(false);
  const scrubSecRef = useRef<number | null>(null);
  const transmuxKindCacheRef = useRef<Map<string, 'citadel' | 'stremio'>>(new Map());
  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vttCuesCacheRef = useRef<{ cacheKey: string; cues: VttCue[] } | null>(null);
  const creditsCacheRef = useRef<Map<string, CastMember[]>>(new Map());
  const castSheetCacheRef = useRef<Map<string, CastContactSheetResult>>(new Map());
  const mpvLoadedSubKeyRef = useRef<string | null>(null);
  const h264FallbackTriedRef = useRef(false);
  const iosFallbackCountRef = useRef(0);
  const resumePosOverrideRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const audioSourceConnectedRef = useRef(false);
  const audioBoostDb = playback.audioBoostDb ?? 10;

  const [isPaused, setIsPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [playbackError, setPlaybackError] = useState<{
    message: string;
    isIosMkv?: boolean;
  } | null>(null);
  const [droppedFramesBanner, setDroppedFramesBanner] = useState(false);
  const [nativeMpvActive, setNativeMpvActive] = useState(false);
  const [mpvBuffering, setMpvBuffering] = useState(false);
  const [moviActive, setMoviActive] = useState(false);
  const [moviBuffering, setMoviBuffering] = useState(false);
  const [moviAudioBlocked, setMoviAudioBlocked] = useState(false);
  const [moviSubtitleCue, setMoviSubtitleCue] = useState('');
  const [moviExtSubCues, setMoviExtSubCues] = useState<VttCue[]>([]);
  const [moviSoftwareDecode, setMoviSoftwareDecode] = useState<{
    software: boolean;
    reason: string | null;
  } | null>(null);
  const [swDecodeBannerDismissed, setSwDecodeBannerDismissed] = useState(false);
  const [iosExternalLaunched, setIosExternalLaunched] = useState<{
    appName: string;
    deepLink: string;
    rawUrl: string;
  } | null>(null);
  const [iosBypassExternalOnce, setIosBypassExternalOnce] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now());
  const [showVersions, setShowVersions] = useState(false);
  const [showSubtitlesDrawer, setShowSubtitlesDrawer] = useState(false);
  const [trackDrawerTab, setTrackDrawerTab] = useState<'subtitles' | 'audio' | 'style'>('subtitles');
  const [showEpisodesDrawer, setShowEpisodesDrawer] = useState(false);
  const [showXRay, setShowXRay] = useState(false);
  const [xrayLoading, setXrayLoading] = useState(false);
  const [xrayData, setXrayData] = useState<XRayResponse | null>(null);
  const [frameTainted, setFrameTainted] = useState(false);
  const [zoomPickMode, setZoomPickMode] = useState(false);
  const [zoomReticle, setZoomReticle] = useState<{ xPct: number; yPct: number } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [codecWarningDismissed, setCodecWarningDismissed] = useState(false);
  const [runtimeAudioSilent, setRuntimeAudioSilent] = useState(false);
  const [transmuxBridgeActive, setTransmuxBridgeActive] = useState(false);
  const [activeTransmuxServerUrl, setActiveTransmuxServerUrl] = useState('');
  const [activeEncoderLabel, setActiveEncoderLabel] = useState('');

  const resetWebAudioBoost = useCallback(() => {
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    gainNodeRef.current = null;
    audioSourceConnectedRef.current = false;
    if (ctx) {
      void ctx.close().catch(() => {});
    }
  }, []);

  const syncWebAudioBoost = useCallback(
    (vid: HTMLVideoElement | null) => {
      if (isIos || nativeAndroid || embeddedMpv || moviActive || !vid) {
        return;
      }
      if (audioBoostDb <= 0) {
        if (gainNodeRef.current) {
          gainNodeRef.current.gain.value = 1;
        }
        return;
      }
      const src = vid.currentSrc || vid.src || '';
      const isCorsSafeSrc =
        Boolean(src) &&
        (src.startsWith(window.location.origin) ||
          src.includes('/api/proxy') ||
          transmuxBridgeActive);
      if (!audioSourceConnectedRef.current) {
        if (vid.crossOrigin !== 'anonymous' || !isCorsSafeSrc) {
          return;
        }
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext;
          if (!AudioCtx) return;
          const ctx = new AudioCtx({ latencyHint: 'interactive' });
          const source = ctx.createMediaElementSource(vid);
          const gain = ctx.createGain();
          gain.gain.value = Math.min(4.0, Math.pow(10, audioBoostDb / 20));
          // Zero-latency soft-knee WaveShaper limiter (avoids lookahead DynamicsCompressorNode lag)
          const shaper = ctx.createWaveShaper();
          const curve = new Float32Array(1025);
          for (let i = 0; i <= 1024; i++) {
            const x = (i * 2) / 1024 - 1;
            const ax = Math.abs(x);
            if (ax <= 0.72) {
              curve[i] = x;
            } else {
              const c = 0.72 + 0.275 * Math.tanh((ax - 0.72) / 0.28);
              curve[i] = x >= 0 ? c : -c;
            }
          }
          shaper.curve = curve;
          shaper.oversample = 'none';
          source.connect(gain);
          gain.connect(shaper);
          shaper.connect(ctx.destination);
          audioCtxRef.current = ctx;
          gainNodeRef.current = gain;
          audioSourceConnectedRef.current = true;
        } catch {
          // Leave native <video> audio intact if Web Audio cannot attach
        }
      } else if (gainNodeRef.current) {
        gainNodeRef.current.gain.value = Math.min(4.0, Math.pow(10, audioBoostDb / 20));
      }
      if (audioCtxRef.current?.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
    },
    [audioBoostDb, isIos, nativeAndroid, embeddedMpv, moviActive, transmuxBridgeActive],
  );

  // Clean up Web Audio graph on unmount
  useEffect(() => () => resetWebAudioBoost(), [resetWebAudioBoost]);

  // Adjust live gain node immediately when user changes audioBoostDb while already attached
  useEffect(() => {
    if (audioSourceConnectedRef.current && gainNodeRef.current) {
      gainNodeRef.current.gain.value =
        audioBoostDb > 0 ? Math.min(4.0, Math.pow(10, audioBoostDb / 20)) : 1;
      if (audioCtxRef.current?.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
    }
  }, [audioBoostDb]);

  // Reset Web Audio graph whenever the underlying <video> stream switches
  useEffect(() => {
    resetWebAudioBoost();
  }, [activePlayback?.mediaId, activePlayback?.season, activePlayback?.episode, activePlayback?.currentStream?.id, resetWebAudioBoost]);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [playableStreamUrl, setPlayableStreamUrl] = useState('');
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubSec, setScrubSec] = useState<number | null>(null);
  const [skipPreview, setSkipPreview] = useState<{ sec: number; delta: number } | null>(null);
  const [segments, setSegments] = useState<MediaSegments | null>(null);
  const [hiddenFloatingSkipKeys, setHiddenFloatingSkipKeys] = useState<string[]>([]);
  const [sponsorToast, setSponsorToast] = useState<string | null>(null);
  const skippedSponsorKeysRef = useRef<Set<string>>(new Set());
  const [nextEpisodePreloaded, setNextEpisodePreloaded] = useState(false);

  // Nuvio + Mtivi player controls state
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(playback.defaultPlaybackSpeed ?? 1);
  const [aspectMode, setAspectMode] = useState<'contain' | 'cover' | 'fill'>(
    playback.defaultAspectRatio ?? 'contain',
  );
  const [sleepMinutes, setSleepMinutes] = useState<number | null>(null);
  const [subtitleOffsetSec, setSubtitleOffsetSec] = useState<number>(0);

  // Autoplay Up Next overlay (pops up at credits, auto-hides after 12s into the playback controls row)
  const [upNextTriggered, setUpNextTriggered] = useState(false);
  const [upNextFloatingVisible, setUpNextFloatingVisible] = useState(false);
  const [upNextAutoHidden, setUpNextAutoHidden] = useState(false);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [loadingNextEp, setLoadingNextEp] = useState(false);

  // Subtitles & Audio tracks state
  const [externalSubs, setExternalSubs] = useState<ExternalSubtitleTrack[]>([]);
  const [externalSubSources, setExternalSubSources] = useState<SubtitleSourceDiagnostic[]>([]);
  const [loadingExternalSubs, setLoadingExternalSubs] = useState(false);
  const [syncingLiveEdge, setSyncingLiveEdge] = useState(false);
  const [liveLowLatency, setLiveLowLatency] = useState(false);
  const [liveBehindSec, setLiveBehindSec] = useState(0);
  const [liveSeekable, setLiveSeekable] = useState(false);
  const [embeddedTracks, setEmbeddedTracks] = useState<{
    audio: Array<{ id: string; label: string; lang?: string }>;
    subtitles: Array<{ id: string; label: string; lang?: string }>;
  }>({ audio: [], subtitles: [] });
  const [activeExternalSubId, setActiveExternalSubId] = useState<string | null>(null);
  const [activeEmbeddedSubId, setActiveEmbeddedSubId] = useState<string | null>(null);
  const userManualSubChoiceRef = useRef(false);
  const [activeAudioTrackId, setActiveAudioTrackId] = useState<string | null>(null);
  const [showAllSubsOverride, setShowAllSubsOverride] = useState(false);
  const [showAllAudioOverride, setShowAllAudioOverride] = useState(false);

  const preferredSubLangs = useMemo(() => {
    if (subtitleStyle.preferredLanguages && subtitleStyle.preferredLanguages.length > 0) {
      return subtitleStyle.preferredLanguages;
    }
    return subtitleStyle.language && subtitleStyle.language !== 'Off'
      ? [subtitleStyle.language]
      : [];
  }, [subtitleStyle.preferredLanguages, subtitleStyle.language]);

  const preferredAudioLangs = useMemo(() => {
    const base =
      playback.preferredAudioLanguages && playback.preferredAudioLanguages.length > 0
        ? playback.preferredAudioLanguages
        : [resolvePreferredLanguage(playback.preferredAudioLang, getDeviceLocale())];
    const out = [...base];
    if (playback.includeOriginalAudio !== false && activePlayback?.originalLanguage) {
      const orig = activePlayback.originalLanguage.trim();
      if (orig && !out.some((x) => x.toLowerCase() === orig.toLowerCase())) {
        out.push(orig);
      }
    }
    return out;
  }, [playback.preferredAudioLanguages, playback.preferredAudioLang, playback.includeOriginalAudio, activePlayback?.originalLanguage]);

  const filterSubsActive =
    Boolean(subtitleStyle.onlyShowPreferredLanguages) &&
    preferredSubLangs.length > 0 &&
    !showAllSubsOverride;

  const filterAudioActive =
    Boolean(playback.onlyShowPreferredAudioLanguages) &&
    preferredAudioLangs.length > 0 &&
    !showAllAudioOverride;

  const visibleEmbeddedSubs = useMemo(() => {
    if (!filterSubsActive) return embeddedTracks.subtitles;
    return embeddedTracks.subtitles.filter(
      (t) => t.id === activeEmbeddedSubId || matchesPreferredLanguages(t.lang, t.label, preferredSubLangs, false),
    );
  }, [embeddedTracks.subtitles, filterSubsActive, activeEmbeddedSubId, preferredSubLangs]);

  const visibleExternalSubs = useMemo(() => {
    if (!filterSubsActive) return externalSubs;
    return externalSubs.filter(
      (s) => s.id === activeExternalSubId || matchesPreferredLanguages(s.lang, s.label, preferredSubLangs, false),
    );
  }, [externalSubs, filterSubsActive, activeExternalSubId, preferredSubLangs]);

  const hiddenSubCount = Math.max(
    0,
    embeddedTracks.subtitles.length + externalSubs.length - (visibleEmbeddedSubs.length + visibleExternalSubs.length),
  );

  const visibleEmbeddedAudio = useMemo(() => {
    if (!filterAudioActive) return embeddedTracks.audio;
    return embeddedTracks.audio.filter(
      (a) => a.id === activeAudioTrackId || matchesPreferredLanguages(a.lang, a.label, preferredAudioLangs, true),
    );
  }, [embeddedTracks.audio, filterAudioActive, activeAudioTrackId, preferredAudioLangs]);

  const hiddenAudioCount = Math.max(0, embeddedTracks.audio.length - visibleEmbeddedAudio.length);

  useEffect(() => {
    setShowAllSubsOverride(false);
    setShowAllAudioOverride(false);
    userManualSubChoiceRef.current = false;
  }, [activePlayback?.mediaId, activePlayback?.season, activePlayback?.episode, activePlayback?.currentStream?.id]);

  const isAnimePlayback = useMemo(
    () =>
      Boolean(
        activePlayback?.isAnime ||
          isAnimeContent({
            originalLanguage: activePlayback?.originalLanguage,
            genres: activePlayback?.genres,
            mediaId: activePlayback?.mediaId,
            streamText: `${activePlayback?.currentStream?.rawTitle ?? ''} ${activePlayback?.currentStream?.filename ?? ''}`,
          }),
      ),
    [
      activePlayback?.isAnime,
      activePlayback?.originalLanguage,
      activePlayback?.genres,
      activePlayback?.mediaId,
      activePlayback?.currentStream?.rawTitle,
      activePlayback?.currentStream?.filename,
    ],
  );
  const animeSubSource = subtitleStyle.animeSubtitleSource ?? 'animetosho';
  const preferExternalForAnime = isAnimePlayback && animeSubSource !== 'embedded';

  // Prefer muxed embedded subtitle (100% frame-synced) ONLY when it matches preferred language.
  // Never default to a wrong-language embedded track (e.g. Spanish when English is selected) —
  // and on anime content with an external animeSubtitleSource configured (default: AnimeTosho),
  // hold off on embedded subs so external anime subs auto-select first (embedded stays fallback only).
  useEffect(() => {
    if (
      userManualSubChoiceRef.current ||
      subtitleStyle.autoEnable === false ||
      subtitleStyle.language === 'Off' ||
      preferredSubLangs.length === 0 ||
      embeddedTracks.subtitles.length === 0
    ) {
      return;
    }
    const matchingExternalExists = externalSubs.some((s) =>
      matchesPreferredLanguages(s.lang, s.label, preferredSubLangs, false),
    );
    if (preferExternalForAnime && (loadingExternalSubs || matchingExternalExists || activeExternalSubId)) {
      if (activeEmbeddedSubId) {
        setActiveEmbeddedSubId(null);
      }
      if (moviActive) {
        void selectMoviSubtitleTrack(null);
      } else if (embeddedMpv && nativeMpvActive) {
        void getDesktopBridgeInfo()?.mpv?.setSubtitleTrack?.('no');
      } else {
        void selectPlayerTrack('subtitle', '-1');
      }
      return;
    }
    const matchingEmbedded = embeddedTracks.subtitles.filter((t) =>
      matchesPreferredLanguages(t.lang, t.label, preferredSubLangs, false),
    );
    const best =
      matchingEmbedded.find((t) => !/\b(forced|signs\s*(?:&|and|\/)?\s*songs|signs|songs)\b/i.test(t.label)) ??
      matchingEmbedded[0];
    if (!best) {
      if (activeEmbeddedSubId) {
        setActiveEmbeddedSubId(null);
      }
      if (moviActive) {
        void selectMoviSubtitleTrack(null);
      } else if (embeddedMpv && nativeMpvActive) {
        void getDesktopBridgeInfo()?.mpv?.setSubtitleTrack?.('no');
      } else {
        void selectPlayerTrack('subtitle', '-1');
      }
      return;
    }
    if (activeEmbeddedSubId === best.id) return;
    setActiveExternalSubId(null);
    setActiveEmbeddedSubId(best.id);
    if (moviActive) {
      void selectMoviSubtitleTrack(best.id);
    } else if (embeddedMpv && nativeMpvActive) {
      void getDesktopBridgeInfo()?.mpv?.setSubtitleTrack?.(best.id);
    } else {
      void selectPlayerTrack('subtitle', best.id);
    }
  }, [
    embeddedTracks.subtitles,
    externalSubs,
    loadingExternalSubs,
    preferExternalForAnime,
    preferredSubLangs,
    subtitleStyle.autoEnable,
    subtitleStyle.language,
    activeEmbeddedSubId,
    activeExternalSubId,
    moviActive,
    embeddedMpv,
    nativeMpvActive,
  ]);

  // Auto-select matching external subtitle when no preferred embedded track exists,
  // OR on anime titles when an external animeSubtitleSource (e.g. AnimeTosho) is configured.
  useEffect(() => {
    if (
      userManualSubChoiceRef.current ||
      activeExternalSubId ||
      subtitleStyle.autoEnable === false ||
      subtitleStyle.language === 'Off' ||
      preferredSubLangs.length === 0 ||
      externalSubs.length === 0
    ) {
      return;
    }
    const hasMatchingEmbedded = embeddedTracks.subtitles.some((t) =>
      matchesPreferredLanguages(t.lang, t.label, preferredSubLangs, false),
    );
    if (!preferExternalForAnime && (activeEmbeddedSubId || hasMatchingEmbedded)) return;
    const bitmapRe = /\[(?:pgs|sup|vobsub|dvdsub|dvb|bitmap)\]|\.(?:sup|idx)(?:\.(?:xz|gz))?(?:\?|$)/i;
    const matching = externalSubs.filter(
      (s) =>
        matchesPreferredLanguages(s.lang, s.label, preferredSubLangs, false) &&
        !bitmapRe.test(`${s.label} ${s.url}`),
    );
    if (matching.length === 0) return;
    const ordered = preferExternalForAnime
      ? orderExternalSubtitlesForAnime(matching, animeSubSource)
      : matching;
    const preferredMatch = preferExternalForAnime
      ? ordered[0]
      : ordered.find((s) => !s.isForced && s.matchedRelease) ??
        ordered.find((s) => !s.isForced) ??
        ordered[0];
    if (preferredMatch) {
      if (activeEmbeddedSubId) {
        setActiveEmbeddedSubId(null);
      }
      if (moviActive) {
        void selectMoviSubtitleTrack(null);
      } else if (embeddedMpv && nativeMpvActive) {
        void getDesktopBridgeInfo()?.mpv?.setSubtitleTrack?.('no');
      } else {
        void selectPlayerTrack('subtitle', '-1');
      }
      setActiveExternalSubId(preferredMatch.id);
    }
  }, [
    externalSubs,
    embeddedTracks.subtitles,
    preferExternalForAnime,
    animeSubSource,
    preferredSubLangs,
    subtitleStyle.autoEnable,
    subtitleStyle.language,
    activeEmbeddedSubId,
    activeExternalSubId,
    moviActive,
    embeddedMpv,
    nativeMpvActive,
  ]);

  const supportsXRay = Boolean(
    activePlayback &&
      activePlayback.mediaType !== 'sports' &&
      activePlayback.mediaType !== 'channel' &&
      activePlayback.mediaType !== 'wetube' &&
      !activePlayback.isLive,
  );

  const clearXRayState = useCallback(() => {
    xrayRunSeqRef.current++;
    xrayAbortRef.current?.abort();
    xrayAbortRef.current = null;
    setShowXRay(false);
    setXrayLoading(false);
    setXrayData(null);
    setZoomPickMode(false);
    setZoomReticle(null);
  }, []);

  // Automatically clear stale actor results whenever playback resumes so the next
  // pause starts clean instead of flashing the previous scene's actor.
  useEffect(() => {
    if (!isPaused) {
      clearXRayState();
    }
  }, [isPaused, clearXRayState]);

  // Pre-fetch & cache full TMDB credits + Face ID embeddings (or contact sheet for Vision LLM)
  // on title open so pausing for X-Ray hits 0ms cache.
  useEffect(() => {
    if (!activePlayback || !supportsXRay) return;
    const key = `${activePlayback.mediaType}:${activePlayback.mediaId}`;
    const prefEngine = playback.xrayEngine ?? 'hybrid_face_id';
    const isAnimated = Boolean(selectedTitle?.genres?.some((g) => /animation|anime/i.test(g)));
    const preloadFaceId = prefEngine !== 'vision_llm' && !(prefEngine === 'hybrid_face_id' && isAnimated);
    let cancelled = false;
    const warmCastModels = (list: CastMember[]) => {
      if (list.length === 0) return;
      if (preloadFaceId) {
        void import('../lib/faceXRay')
          .then(({ prepareCastFaceEmbeddings }) => prepareCastFaceEmbeddings(list, 24))
          .catch(() => {});
      } else if (!castSheetCacheRef.current.has(key)) {
        void buildCastContactSheet(list, 16)
          .then((sheet) => {
            if (!cancelled && sheet) {
              castSheetCacheRef.current.set(key, sheet);
            }
          })
          .catch(() => {});
      }
    };

    const existing = creditsCacheRef.current.get(key);
    if (existing) {
      warmCastModels(existing);
      return;
    }

    if (activePlayback.cast.length > 0) {
      warmCastModels(activePlayback.cast);
    }

    void fetchTitleCredits(activePlayback.mediaType, activePlayback.mediaId)
      .then((list) => {
        if (!cancelled && list.length > 0) {
          creditsCacheRef.current.set(key, list);
          castSheetCacheRef.current.delete(key);
          warmCastModels(list);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activePlayback?.mediaId, activePlayback?.mediaType, supportsXRay, playback.xrayEngine, selectedTitle?.genres]);

  const episodesList = activePlayback?.episodesList ?? [];
  const currentEpisodeIndex = activePlayback?.currentEpisodeIndex ?? -1;
  const nextEpisode = useMemo(() => {
    if (!activePlayback || activePlayback.isLive || episodesList.length === 0) return null;
    if (currentEpisodeIndex >= 0 && currentEpisodeIndex + 1 < episodesList.length) {
      return { ep: episodesList[currentEpisodeIndex + 1], idx: currentEpisodeIndex + 1 };
    }
    return null;
  }, [activePlayback, episodesList, currentEpisodeIndex]);

  const getDialogueContext = useCallback(
    async (timestampSec: number): Promise<string | undefined> => {
      const selected = externalSubs.find((s) => s.id === activeExternalSubId) ?? null;
      const preferredTrack =
        selected ??
        (preferredSubLangs.length > 0
          ? externalSubs.find((s) => matchesPreferredLanguages(s.lang, s.label, preferredSubLangs, false))
          : undefined) ??
        externalSubs.find((s) => /^(en|eng|english)$/i.test(s.lang.trim())) ??
        externalSubs[0] ??
        null;

      if (preferredTrack) {
        const key = `${preferredTrack.id}:${subtitleOffsetSec}`;
        let cues: VttCue[] | null =
          vttCuesCacheRef.current?.cacheKey === key ? vttCuesCacheRef.current.cues : null;
        if (!cues) {
          try {
            const res = await fetch(buildVttSubtitleProxyUrl(preferredTrack.url, subtitleOffsetSec), {
              signal: AbortSignal.timeout(3000),
            });
            if (res.ok) {
              const vtt = await res.text();
              cues = parseVttCues(vtt);
              vttCuesCacheRef.current = { cacheKey: key, cues };
            }
          } catch {
            // Fall through to native textTracks
          }
        }
        if (cues && cues.length > 0) {
          const snippet = extractDialogueWindow(cues, timestampSec);
          if (snippet) return snippet;
        }
      }

      const v = videoRef.current;
      if (v && v.textTracks && v.textTracks.length > 0) {
        const minSec = Math.max(0, timestampSec - 45);
        const maxSec = timestampSec + 15;
        const collected: string[] = [];
        for (let i = 0; i < v.textTracks.length; i++) {
          const tt = v.textTracks[i];
          if (!tt.cues || tt.cues.length === 0) continue;
          for (let j = 0; j < tt.cues.length; j++) {
            const cue = tt.cues[j] as VTTCue;
            if (cue.endTime < minSec || cue.startTime > maxSec) continue;
            const txt = String(cue.text ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
            if (txt) {
              const safe = Math.max(0, Math.floor(cue.startTime));
              collected.push(
                `[${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}] ${txt}`,
              );
            }
          }
          if (collected.length > 0) break;
        }
        if (collected.length > 0) {
          return collected.join('\n').slice(-1000);
        }
      }

      return undefined;
    },
    [externalSubs, activeExternalSubId, subtitleOffsetSec, preferredSubLangs],
  );

  const runXRayAnalysis = useCallback(
    async (
      timestampSec: number,
      options?: {
        crop?: { x: number; y: number };
        forceRescan?: boolean;
        forceEngine?: 'face_id' | 'vision_llm';
      },
    ) => {
      if (!activePlayback) return;
      if (
        activePlayback.mediaType === 'sports' ||
        activePlayback.mediaType === 'channel' ||
        activePlayback.mediaType === 'wetube' ||
        activePlayback.isLive
      ) {
        return;
      }

      const mySeq = ++xrayRunSeqRef.current;
      xrayAbortRef.current?.abort();
      const controller = new AbortController();
      xrayAbortRef.current = controller;
      const isStale = () => mySeq !== xrayRunSeqRef.current;

      const prefEngine = playback.xrayEngine ?? 'hybrid_face_id';
      const isAnimatedTitle = Boolean(
        selectedTitle?.genres?.some((g) => /animation|anime/i.test(g)),
      );
      const useFaceIdEngine =
        options?.forceEngine === 'face_id' ||
        (options?.forceEngine !== 'vision_llm' &&
          prefEngine !== 'vision_llm' &&
          !(prefEngine === 'hybrid_face_id' && isAnimatedTitle));
      const engineTag = useFaceIdEngine ? 'face' : 'llm';

      const bucketSec = Math.floor(Math.max(0, timestampSec) / 2) * 2;
      const cropKey = options?.crop
        ? `:crop:${Math.round(options.crop.x * 100)}:${Math.round(options.crop.y * 100)}`
        : '';
      const cacheKey = `xray:v9:${engineTag}:${activePlayback.mediaId}:${activePlayback.season ?? 0}:${activePlayback.episode ?? 0}:${bucketSec}${cropKey}`;
      const canUseCache = !options?.forceRescan && !options?.crop;

      setShowXRay(true);
      if (canUseCache) {
        const cached = xrayCacheRef.current.get(cacheKey);
        if (cached) {
          setXrayData(cached);
          setXrayLoading(false);
          setZoomReticle(null);
          if (xrayAbortRef.current === controller) xrayAbortRef.current = null;
          return;
        }
      }
      // Clear any previous scene's actor immediately so the overlay never looks stuck on an old person.
      setXrayData(null);
      setXrayLoading(true);
      setFrameTainted(false);
      try {
        const prevUrl = activePlayableUrlRef.current;
        const desktopBridge = getDesktopBridgeInfo();
        // Only the legacy Electron shell exposes a fast /direct stream endpoint.
        // The Windows Rust shell hosts a thumbnail-only server and embedded MPV
        // captures directly, so skip the wasted offscreen previous-frame capture there.
        const canGrabLocalPrevFrame =
          !nativeAndroid &&
          !embeddedMpv &&
          timestampSec > 4 &&
          Boolean(desktopBridge?.transmuxUrl) &&
          !desktopBridge?.mpv &&
          Boolean(prevUrl) &&
          !/\.m3u8(\?|$)/i.test(prevUrl);

        const capturePromise: Promise<{ base64?: string; tainted?: boolean }> = moviActive
          ? Promise.resolve(captureMoviFrame())
          : nativeMpvActive && getDesktopBridgeInfo()?.mpv
            ? getDesktopBridgeInfo()!
                .mpv!.captureFrame()
                .then((r) =>
                  r.ok && r.base64
                    ? { base64: r.base64, tainted: false }
                    : { base64: undefined, tainted: false },
                )
                .catch(() => ({ base64: undefined, tainted: false }))
            : captureCurrentVideoFrame(videoRef.current);

        // Reuse pre-fetched full TMDB credits from cache (0ms on pause) instead of re-fetching every pause.
        const creditsKey = `${activePlayback.mediaType}:${activePlayback.mediaId}`;
        const cachedCredits = creditsCacheRef.current.get(creditsKey);
        const castPromise = cachedCredits
          ? Promise.resolve(cachedCredits)
          : fetchTitleCredits(activePlayback.mediaType, activePlayback.mediaId)
              .then((list) => {
                if (list.length > 0) creditsCacheRef.current.set(creditsKey, list);
                return list;
              })
              .catch(() => activePlayback.cast);

        const [captureRes, castList, dialogueContext, localPrev] = await Promise.all([
          capturePromise,
          withTimeout(castPromise, 1800, cachedCredits ?? activePlayback.cast),
          withTimeout<string | undefined>(
            getDialogueContext(timestampSec).catch(() => undefined),
            450,
            undefined,
          ),
          canGrabLocalPrevFrame
            ? withTimeout(
                captureProxiedVideoFrame(prevUrl, Math.max(0, timestampSec - 3.5), 1600).catch(
                  () => ({}) as { base64?: string },
                ),
                1800,
                {} as { base64?: string },
              )
            : Promise.resolve({} as { base64?: string }),
        ]);
        if (isStale()) return;

        let base64 = captureRes.base64 ? await downscaleFrameBase64(captureRes.base64, 960, 0.78) : undefined;
        const tainted = Boolean(captureRes.tainted);

        let previousFrameBase64: string | undefined = !tainted ? localPrev.base64 : undefined;
        let previousFrameDeltaSec: number | undefined = previousFrameBase64 ? 3.5 : undefined;

        let zoomCropBase64: string | undefined;
        if (options?.crop && !tainted && !nativeAndroid) {
          zoomCropBase64 = captureZoomCropFromVideo(
            videoRef.current,
            options.crop.x,
            options.crop.y,
          ).base64;
        }

        // Automatic zero-interruption fallback: if direct CDN canvas was tainted by upstream CORS headers,
        // grab the paused frame (+ optional zoom crop and previous frame) offscreen via passthrough or Worker /api/proxy.
        if (
          (!base64 || (options?.crop && !zoomCropBase64)) &&
          tainted &&
          !nativeAndroid &&
          activePlayableUrlRef.current
        ) {
          const proxied = await captureProxiedVideoFrame(
            activePlayableUrlRef.current,
            timestampSec,
            5500,
            {
              prevDeltaSec: previousFrameBase64 ? undefined : 3.5,
              crop: options?.crop,
            },
          );
          if (isStale()) return;
          if (proxied.base64) {
            base64 = proxied.base64;
          }
          if (proxied.previousFrameBase64 && !previousFrameBase64) {
            previousFrameBase64 = proxied.previousFrameBase64;
            previousFrameDeltaSec = 3.5;
          }
          if (proxied.zoomCropBase64 && !zoomCropBase64) {
            zoomCropBase64 = proxied.zoomCropBase64;
          }
        }

        if (isStale()) return;
        if (!base64 && tainted) {
          setFrameTainted(true);
        } else {
          setFrameTainted(false);
        }

        // Primary path: 100% on-device 128-D face-embedding recognition (fast, deterministic,
        // zero hallucinated cast guesses). Falls back to Vision LLM only for Animation or on click.
        if (useFaceIdEngine && base64 && castList.length > 0) {
          const { scanFrameWithFaceId } = await import('../lib/faceXRay');
          if (isStale()) return;
          const faceRes = await scanFrameWithFaceId({
            mediaId: activePlayback.mediaId,
            title: activePlayback.title,
            timestampSec,
            frameBase64: base64,
            zoomCropBase64,
            cast: castList,
          });
          if (isStale()) return;
          if (xrayCacheRef.current.size >= 24) {
            const oldest = xrayCacheRef.current.keys().next().value;
            if (oldest) xrayCacheRef.current.delete(oldest);
          }
          xrayCacheRef.current.set(cacheKey, faceRes);
          setXrayData(faceRes);
          return;
        }

        let castSheet = castSheetCacheRef.current.get(creditsKey) ?? null;
        if (!castSheet && castList.length >= 2) {
          castSheet = await withTimeout(
            buildCastContactSheet(castList, 16).catch(() => null),
            900,
            null,
          );
          if (castSheet) {
            castSheetCacheRef.current.set(creditsKey, castSheet);
          }
        }
        if (isStale()) return;

        const res = await analyzeXRayFrame(
          {
            mediaId: activePlayback.mediaId,
            title: activePlayback.title,
            releaseYear: activePlayback.releaseYear,
            mediaType: activePlayback.mediaType,
            season: activePlayback.season,
            episode: activePlayback.episode,
            timestampSec,
            frameBase64: base64,
            previousFrameBase64,
            previousFrameDeltaSec,
            zoomCropBase64,
            castSheetBase64: castSheet?.dataUrl,
            castSheetCount: castSheet?.count,
            dialogueContext,
            forceRescan: Boolean(options?.forceRescan || options?.crop),
            cast: castList,
          },
          { signal: controller.signal, timeoutMs: 35000 },
        );
        if (isStale()) return;
        if (res.provider !== 'cast-fallback' || res.frameCaptured !== false) {
          if (xrayCacheRef.current.size >= 24) {
            const oldest = xrayCacheRef.current.keys().next().value;
            if (oldest) xrayCacheRef.current.delete(oldest);
          }
          xrayCacheRef.current.set(cacheKey, res);
        }
        setXrayData(res);
      } catch (err) {
        if (isStale()) return;
        if (err instanceof Error && err.name === 'AbortError') return;
        setXrayData({
          mediaId: activePlayback.mediaId,
          timestampSec,
          provider: 'cast-fallback',
          frameCaptured: false,
          note: 'Could not reach Vision X-Ray worker. Showing cast list.',
          actors: activePlayback.cast.map((c) => ({
            id: c.id,
            name: c.name,
            character: c.character,
            profilePath: c.profilePath,
            roleKind: c.roleKind ?? 'live_action',
            confidence: 0.85,
            bio: `${c.name} portrays ${c.character} in ${activePlayback.title}.`,
          })),
        });
      } finally {
        if (!isStale()) {
          setXrayLoading(false);
          setZoomReticle(null);
        }
        if (xrayAbortRef.current === controller) {
          xrayAbortRef.current = null;
        }
      }
    },
    [activePlayback, embeddedMpv, getDialogueContext, nativeAndroid, nativeMpvActive, moviActive, playback.xrayEngine, selectedTitle?.genres],
  );

  // Keep WebView2 / HTML root transparent whenever embedded Win32 MPV renders underneath
  useEffect(() => {
    if (!embeddedMpv) return;
    document.documentElement.classList.add('native-video-active');
    document.body.classList.add('native-video-active');
    return () => {
      document.documentElement.classList.remove('native-video-active');
      document.body.classList.remove('native-video-active');
    };
  }, [embeddedMpv]);

  // Sync volume/mute onto <video>, Movi WebCodecs, or embedded MPV
  useEffect(() => {
    setActivePlayerVolume(videoRef.current, playerVolume, playerMuted);
    if (moviActive) {
      setMoviVolume(playerVolume, playerMuted);
    }
    if (embeddedMpv && nativeMpvActive) {
      const mpv = getDesktopBridgeInfo()?.mpv;
      void mpv?.setVolume?.(playerVolume);
      void mpv?.setMuted?.(playerMuted);
    }
  }, [playerVolume, playerMuted, embeddedMpv, nativeMpvActive, moviActive]);

  // Sync speed onto <video>, Movi WebCodecs, or embedded MPV
  useEffect(() => {
    setActivePlayerSpeed(videoRef.current, playbackSpeed);
    if (moviActive) {
      setMoviSpeed(playbackSpeed);
    }
    if (embeddedMpv && nativeMpvActive) {
      void getDesktopBridgeInfo()?.mpv?.setSpeed?.(playbackSpeed);
    }
  }, [playbackSpeed, embeddedMpv, nativeMpvActive, moviActive]);

  // Sync aspect mode onto Native Android ExoPlayer, Movi WebCodecs, or embedded MPV
  useEffect(() => {
    if (nativeAndroid) {
      setActivePlayerAspectMode(aspectMode);
    }
    if (moviActive) {
      setMoviFitMode(aspectMode);
    }
    if (embeddedMpv && nativeMpvActive) {
      void getDesktopBridgeInfo()?.mpv?.setAspectMode?.(aspectMode);
    }
  }, [aspectMode, nativeAndroid, embeddedMpv, nativeMpvActive, moviActive]);

  const destroyPreloadVideo = useCallback(() => {
    const v = preloadVideoRef.current;
    if (!v) return;
    preloadVideoRef.current = null;
    try {
      v.pause();
      v.removeAttribute('src');
      v.load();
    } catch {
      // ignore cleanup error
    }
  }, []);

  // Reset per-title tracking when media changes
  useEffect(() => {
    triedStreamIdsRef.current.clear();
    autoSkipCountRef.current = 0;
    setUpNextTriggered(false);
    setUpNextFloatingVisible(false);
    setUpNextAutoHidden(false);
    setUpNextDismissed(false);
    setHoverSec(null);
    setIsScrubbing(false);
    isScrubbingRef.current = false;
    setScrubSec(null);
    scrubSecRef.current = null;
    setSkipPreview(null);
    setSegments(null);
    setHiddenFloatingSkipKeys([]);
    preloadedNextRef.current = null;
    preloadingNextRef.current = null;
    setNextEpisodePreloaded(false);
    destroyPreloadVideo();
    lastUiTimeUpdateRef.current = 0;
    pendingSeekTargetRef.current = null;
    seekHoldUntilRef.current = 0;
    vttCuesCacheRef.current = null;
    h264FallbackTriedRef.current = false;
    iosFallbackCountRef.current = 0;
    setPlaybackError(null);
    setDroppedFramesBanner(false);
    setNativeMpvActive(false);
    destroyMoviPlayer();
    setMoviActive(false);
    setMoviBuffering(false);
    setMoviAudioBlocked(false);
    setMoviSubtitleCue('');
    setMoviSoftwareDecode(null);
    setSwDecodeBannerDismissed(false);
    setIosExternalLaunched(null);
    setIosBypassExternalOnce(false);
    setActiveTransmuxServerUrl('');
    setActiveEncoderLabel('');
    setExternalSubs([]);
    setExternalSubSources([]);
    setEmbeddedTracks({ audio: [], subtitles: [] });
    setActiveExternalSubId(null);
    setActiveEmbeddedSubId(null);
    setActiveAudioTrackId(null);
    userManualSubChoiceRef.current = false;
    setControlsVisible(true);
    setZoomPickMode(false);
    setZoomReticle(null);
    if (seekDebounceTimerRef.current) {
      clearTimeout(seekDebounceTimerRef.current);
      seekDebounceTimerRef.current = null;
    }
  }, [activePlayback?.mediaId, activePlayback?.season, activePlayback?.episode, destroyPreloadVideo]);

  useEffect(() => {
    const syncFs = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      setIsFullscreen(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
    };
  }, []);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    hideControlsTimerRef.current = setTimeout(() => {
      setControlsVisible(false);
    }, 3000);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const bridgeWin = getDesktopBridgeInfo()?.window;
    if (embeddedMpv && bridgeWin?.toggleFullscreen) {
      void bridgeWin.toggleFullscreen().then((res) => {
        if (typeof res?.fullscreen === 'boolean') {
          setIsFullscreen(res.fullscreen);
        }
      });
      return;
    }
    if (typeof document === 'undefined') return;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      if (doc.exitFullscreen) void doc.exitFullscreen().catch(() => {});
      else if (doc.webkitExitFullscreen) void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
      return;
    }
    const el = containerRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    const vid = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    if (el?.requestFullscreen) {
      void el.requestFullscreen().catch(() => {
        vid?.webkitEnterFullscreen?.();
      });
    } else if (el?.webkitRequestFullscreen) {
      void Promise.resolve(el.webkitRequestFullscreen()).catch(() => {
        vid?.webkitEnterFullscreen?.();
      });
    } else {
      vid?.webkitEnterFullscreen?.();
    }
  }, [embeddedMpv]);

  useEffect(() => {
    return () => {
      if (skipPreviewTimerRef.current) clearTimeout(skipPreviewTimerRef.current);
      if (seekDebounceTimerRef.current) clearTimeout(seekDebounceTimerRef.current);
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
      destroyPreloadVideo();
    };
  }, [destroyPreloadVideo]);

  // Mount single player instance & load subtitles on playback start
  useEffect(() => {
    if (!activePlayback) return;
    let cancelled = false;
    setCodecWarningDismissed(false);
    setRuntimeAudioSilent(false);
    setPlaybackError(null);
    setDroppedFramesBanner(false);
    h264FallbackTriedRef.current = false;
    triedStreamIdsRef.current.add(activePlayback.currentStream.id);

    const resolveTransmuxForStream = async (
      stream: ResolvedStream,
    ): Promise<TransmuxPlayerOption | undefined> => {
      if (nativeAndroid || activePlayback.isLive || isIos) return undefined;
      const configuredUrl = byok.transmuxServerUrl?.trim();
      const mode = playback.transmuxMode ?? 'auto';
      if (mode === 'off') return undefined;
      const needsBridge =
        mode === 'always' ||
        isLikelyBrowserSilentCodec(stream) ||
        /\.mkv(\?|$)/i.test(stream.url ?? '') ||
        /\bmkv\b/i.test(stream.rawTitle);

      const isHevc = /\b(hevc|h\.?265|x265)\b/i.test(
        `${stream.rawTitle} ${stream.badges.codec ?? ''}`,
      );
      if (!configuredUrl) {
        const auto = await autoDetectTransmuxServer();
        if (!auto) return undefined;
        // Prefer Citadel Local HLS Engine for all non-live streams when available (handles 0-CPU H.264 copy + NVENC HEVC/10-bit + instant HLS seek)
        if (auto.kind === 'citadel' && auto.hls) {
          return { serverUrl: auto.serverUrl, kind: 'citadel', audioIdx: 0, isHevc, useHls: true };
        }
        return needsBridge
          ? { serverUrl: auto.serverUrl, kind: auto.kind, audioIdx: 0, isHevc, useHls: Boolean(auto.hls) }
          : undefined;
      }
      const serverUrl = configuredUrl;

      let kind = transmuxKindCacheRef.current.get(serverUrl);
      let supportsHls = false;
      const probe = await testTransmuxServer(serverUrl);
      if (probe.ok && probe.kind) {
        kind = probe.kind;
        supportsHls = Boolean(probe.hls);
        transmuxKindCacheRef.current.set(serverUrl, kind);
      }
      if (!kind) return undefined;
      if (kind === 'citadel' && supportsHls) {
        return { serverUrl, kind, audioIdx: 0, isHevc, useHls: true };
      }
      return needsBridge ? { serverUrl, kind, audioIdx: 0, isHevc, useHls: supportsHls } : undefined;
    };

    const init = async () => {
      let playableUrl = activePlayback.currentStream.url ?? '';
      if (!playableUrl && activePlayback.currentStream.infoHash && debrid.enabled && debrid.apiKey) {
        setStatusMessage(`Resolving via ${debrid.provider}...`);
        try {
          playableUrl = (await resolveDebridStream(debrid, activePlayback.currentStream)) ?? '';
        } catch {
          setStatusMessage('Debrid resolution failed. Check your API key in Settings.');
        }
      }

      if (cancelled) return;
      if (!playableUrl) {
        setStatusMessage(null);
        setPlaybackError({
          message:
            'No playable stream URL could be resolved for this source (check your Real-Debrid/TorBox key or choose another version).',
        });
        return;
      }
      activePlayableUrlRef.current = playableUrl;
      setPlayableStreamUrl(playableUrl);
      setStatusMessage(null);
      setIsPaused(false);
      setShowXRay(false);

      const resolvedLangName = resolvePreferredLanguage(
        playback.preferredAudioLang,
        getDeviceLocale(),
      );
      const preferredIsoLang =
        resolvedLangName !== 'Original' ? LANG_SHORT_CODES[resolvedLangName] : undefined;

      const requestedStartSec =
        resumePosOverrideRef.current !== null
          ? resumePosOverrideRef.current
          : activePlayback.initialPositionSec;
      resumePosOverrideRef.current = null;

      // Mode 1 (Stremio v5 / Nuvio Desktop architecture): Play inside Embedded MPV Engine (or standalone Electron MPV)
      const desktopBridge = getDesktopBridgeInfo();
      const shouldUseEmbeddedMpv = embeddedMpv && Boolean(desktopBridge?.mpv?.available);
      const shouldUseStandaloneMpv =
        !embeddedMpv &&
        !nativeAndroid &&
        !isIos &&
        !activePlayback.isLive &&
        Boolean(desktopBridge?.mpv?.available) &&
        playback.desktopPlayerEngine === 'native_mpv';

      if (shouldUseEmbeddedMpv || shouldUseStandaloneMpv) {
        destroyActiveWebPlayer();
        if (embeddedMpv) {
          document.documentElement.classList.add('native-video-active');
          document.body.classList.add('native-video-active');
        }
        setTransmuxBridgeActive(false);
        setActiveTransmuxServerUrl(desktopBridge?.transmuxUrl ?? '');
        const epTitle = activePlayback.episodeTitle
          ? `${activePlayback.title} - S${String(activePlayback.season ?? 1).padStart(2, '0')}E${String(activePlayback.episode ?? 1).padStart(2, '0')} - ${activePlayback.episodeTitle}`
          : activePlayback.title;
        const mpvRes = await desktopBridge!.mpv!.play({
          url: playableUrl,
          title: epTitle,
          startSec: activePlayback.isLive ? 0 : requestedStartSec,
          audioLang: preferredIsoLang,
          volume: playerVolume,
          muted: playerMuted,
          speed: playbackSpeed,
          aspectMode,
        });
        if (!cancelled) {
          if (mpvRes.ok) {
            setNativeMpvActive(true);
            setIsPaused(false);
            setPlaybackError(null);
          } else {
            setPlaybackError({ message: mpvRes.error || 'Native MPV failed to launch.' });
          }
        }
        return;
      }

      // Mode 2 (Stremio Web architecture): Direct iOS External Player launch card with synchronous tap
      if (
        isIos &&
        !activePlayback.isLive &&
        !iosBypassExternalOnce &&
        playback.externalPlayer &&
        playback.externalPlayer !== 'builtin'
      ) {
        const deepLink = buildExternalPlayerUrl(playback.externalPlayer, playableUrl);
        setIosExternalLaunched({
          appName: playback.externalPlayer.toUpperCase(),
          deepLink,
          rawUrl: playableUrl,
        });
        return;
      }

      const transmuxOpt = await resolveTransmuxForStream(activePlayback.currentStream);
      if (cancelled) return;
      setTransmuxBridgeActive(Boolean(transmuxOpt));
      setActiveTransmuxServerUrl(
        transmuxOpt?.kind === 'citadel'
          ? transmuxOpt.serverUrl
          : getDesktopBridgeInfo()?.transmuxUrl ?? '',
      );

      // Mode 3 (Nuvio Web architecture): WebCodecs + FFmpeg WASM in-app canvas engine
      // Probe extensionless / non-HLS VOD URLs ONCE on Web & iOS so real MP4/MOV/HLS URLs skip WASM
      // and extensionless MKVs (PlavioHD R2 `application/octet-stream`, PenguPlay `video/matroska`)
      // always route through MoviPlayer using the CORS+Range-verified proxy URL.
      let confirmedNativeSafari = false;
      let confirmedMkv = false;
      let probedStream: Awaited<ReturnType<typeof resolveStreamUrlForWeb>> | null = null;
      const shouldProbeContainer =
        !nativeAndroid &&
        !embeddedMpv &&
        !activePlayback.isLive &&
        !transmuxOpt &&
        !/\.m3u8(\?|$)/i.test(playableUrl);

      if (shouldProbeContainer) {
        const hasExplicitMkvExt = /\.(mkv|avi)(\?|$)/i.test(playableUrl);
        const hasExplicitMp4Ext = /\.(mp4|m4v|mov)(\?|$)/i.test(playableUrl);
        if (hasExplicitMkvExt) {
          confirmedMkv = true;
        } else if (isIos || !hasExplicitMp4Ext) {
          const probe = await resolveStreamUrlForWeb(playableUrl);
          if (cancelled) return;
          probedStream = probe;
          const ct = (probe.contentType ?? '').toLowerCase();
          if (
            ct.includes('mpegurl') ||
            ct.includes('video/mp4') ||
            ct.includes('video/quicktime') ||
            /\.(m3u8|mp4|m4v|mov)(\?|$)/i.test(probe.resolvedUrl)
          ) {
            confirmedNativeSafari = true;
            if (/^http:\/\//i.test(probe.resolvedUrl) && window.location.protocol === 'https:') {
              playableUrl = probe.playableUrl;
            } else {
              playableUrl = probe.resolvedUrl;
            }
            activePlayableUrlRef.current = playableUrl;
            setPlayableStreamUrl(playableUrl);
          } else if (
            ct.includes('matroska') ||
            ct.includes('webm') ||
            ct.includes('x-msvideo') ||
            /\.(mkv|avi)(\?|$)/i.test(probe.resolvedUrl)
          ) {
            confirmedMkv = true;
            playableUrl = probe.playableUrl;
            activePlayableUrlRef.current = playableUrl;
            setPlayableStreamUrl(playableUrl);
          } else if (hasExplicitMp4Ext) {
            confirmedNativeSafari = true;
          }
        }
      }

      const streamNeedsWebCodecs =
        !confirmedNativeSafari &&
        (confirmedMkv ||
          /\.mkv(\?|$)/i.test(playableUrl) ||
          /\bmkv\b/i.test(activePlayback.currentStream.rawTitle) ||
          isLikelyBrowserSilentCodec(activePlayback.currentStream) ||
          (/\b(hevc|h\.?265|x265)\b/i.test(
            `${activePlayback.currentStream.rawTitle} ${activePlayback.currentStream.badges.codec ?? ''}`,
          ) &&
            !detectBrowserAudioCapabilities().hevc));

      const canTryMovi =
        !nativeAndroid &&
        !embeddedMpv &&
        !activePlayback.isLive &&
        !/\.m3u8(\?|$)/i.test(playableUrl) &&
        streamNeedsWebCodecs &&
        isMoviWebCodecsSupported() &&
        !transmuxOpt &&
        (!isIos ||
          !playback.externalPlayer ||
          playback.externalPlayer === 'builtin' ||
          iosBypassExternalOnce);

      let moviStarted = false;
      if (canTryMovi && moviCanvasRef.current) {
        setStatusMessage('Preparing WebCodecs stream...');
        const resolved = probedStream ?? (await resolveStreamUrlForWeb(playableUrl));
        if (cancelled) return;
        setStatusMessage(null);
        void stopActivePlayer();
        setMoviActive(true);
        setMoviBuffering(true);
        setMoviAudioBlocked(false);
        // Wait one animation frame so <canvas> is visible and non-zero before Movi measures it
        await new Promise<void>((resolveRaf) => requestAnimationFrame(() => resolveRaf()));
        if (cancelled || !moviCanvasRef.current) return;

        let moviLoaded = false;
        const ok = await mountMoviPlayer(moviCanvasRef.current, resolved.playableUrl, {
          startSec: requestedStartSec,
          volume: playerVolume,
          muted: playerMuted,
          playbackRate: playbackSpeed,
          fitMode: aspectMode,
          preferredAudioLang: preferredIsoLang,
          isMobile: isIos,
          loadTimeoutMs: 15_000,
          onDecodeMode: (info) => {
            if (!cancelled) setMoviSoftwareDecode(info);
          },
          onTimeUpdate: (pos, dur) => {
            if (cancelled) return;
            if (dur > 0) posRef.current.duration = dur;
            if (isScrubbingRef.current || pendingSeekTargetRef.current !== null) return;
            if (Date.now() < seekHoldUntilRef.current && Math.abs(pos - posRef.current.currentTime) > 3) {
              return;
            }
            posRef.current.currentTime = pos;
            const now = Date.now();
            if (now - lastUiTimeUpdateRef.current >= 500) {
              lastUiTimeUpdateRef.current = now;
              setCurrentTime(pos);
              if (dur > 0) setDuration(dur);
            }
          },
          onStateChange: (st) => {
            if (cancelled) return;
            setIsPaused(st.paused);
            setMoviBuffering(st.buffering);
            if (!st.paused && !st.buffering) {
              setPlaybackError(null);
            }
          },
          onTracksReady: (tracks) => {
            if (!cancelled) {
              setEmbeddedTracks({
                audio: tracks.audio.map((t) => ({ id: t.id, label: t.label, lang: t.lang })),
                subtitles: tracks.subtitles.map((t) => ({ id: t.id, label: t.label, lang: t.lang })),
              });
              const selAud = tracks.audio.find((t) => t.selected);
              if (selAud) setActiveAudioTrackId(selAud.id);
            }
          },
          onSubtitleCue: (txt) => {
            if (!cancelled) setMoviSubtitleCue(txt);
          },
          onAutoplayBlocked: () => {
            if (!cancelled) {
              setMoviAudioBlocked(true);
              setIsPaused(true);
              setControlsVisible(true);
            }
          },
          onError: (errMsg) => {
            if (cancelled) return;
            destroyMoviPlayer();
            setMoviActive(false);
            setMoviBuffering(false);
            setMoviAudioBlocked(false);
            // During initial load, let the `if (!moviStarted)` fallback below mount <video> ONCE
            // instead of double-mounting or immediately blocking iOS native MP4/HLS fallback.
            if (!moviLoaded) return;
            if (isIos) {
              if (confirmedMkv || /\.mkv(\?|$)/i.test(playableUrl) || /\bmkv\b/i.test(activePlayback.currentStream.rawTitle)) {
                setPlaybackError({
                  isIosMkv: true,
                  message: `In-app WebCodecs could not decode this MKV stream (${errMsg}). Tap Outplayer, VLC, Infuse, or VidHub below to open it natively.`,
                });
              } else if (videoRef.current) {
                void handleVideoElementError(videoRef.current);
              }
            } else {
              setStatusMessage('Falling back to standard browser player...');
              setTimeout(() => setStatusMessage(null), 3000);
              void mountSinglePlayer(videoRef.current, playableUrl, {
                title: activePlayback.title,
                positionSec: posRef.current.currentTime || activePlayback.initialPositionSec,
                isLive: activePlayback.isLive,
                lowLatencyLive: liveLowLatency,
                useCorsProxy: autoProxyWebStreams,
                volume: playerVolume,
                muted: playerMuted,
                playbackRate: playbackSpeed,
                preferredAudioLang: preferredIsoLang,
                onAutoplayBlocked: () => {
                  setIsPaused(true);
                  setControlsVisible(true);
                },
              });
            }
          },
        });
        if (cancelled) {
          destroyMoviPlayer();
          return;
        }
        moviLoaded = ok;
        moviStarted = ok;
      }

      let sessionAudioHandled = false;

      if (!moviStarted) {
        setMoviActive(false);
        setMoviBuffering(false);
        if (isIos && confirmedMkv) {
          const fallbackIos = findNextUntriedIosStream();
          if (fallbackIos && iosFallbackCountRef.current < 3) {
            iosFallbackCountRef.current += 1;
            triedStreamIdsRef.current.add(fallbackIos.id);
            setStatusMessage('Switching to iOS Safari compatible MP4/HLS version...');
            setTimeout(() => setStatusMessage(null), 4000);
            await handleSelectVersion(fallbackIos);
            return;
          }
          setPlaybackError({
            isIosMkv: true,
            message:
              'iOS Safari cannot play MKV / non-MP4 streams directly. Tap Infuse, Outplayer, VidHub, or VLC below to play immediately, or pick an MP4/HLS version.',
          });
          return;
        }
        await mountSinglePlayer(videoRef.current, playableUrl, {
        title: activePlayback.title,
        positionSec: requestedStartSec,
        isLive: activePlayback.isLive,
        lowLatencyLive: liveLowLatency,
        useCorsProxy: autoProxyWebStreams,
        volume: playerVolume,
        muted: playerMuted,
        playbackRate: playbackSpeed,
        aspectMode,
        preferredAudioLang: preferredIsoLang,
        transmux: transmuxOpt,
        onAutoplayBlocked: () => {
          setIsPaused(true);
          setControlsVisible(true);
        },
        onTransmuxError: (errMsg) => {
          if (cancelled || /superseded/i.test(errMsg)) return;
          if (!h264FallbackTriedRef.current && !isIos) {
            void triggerCompatibilityH264Transcode();
            return;
          }
          setPlaybackError({ message: errMsg });
        },
        onTransmuxSessionReady: async (session) => {
          if (cancelled) return;
          sessionAudioHandled = true;
          if (session.durationSec && session.durationSec > 0) {
            posRef.current.duration = session.durationSec;
            setDuration(session.durationSec);
          }
          if (typeof session.effectiveStartSec === 'number') {
            posRef.current.currentTime = session.effectiveStartSec;
            setCurrentTime(session.effectiveStartSec);
          }
          if (session.encoder) {
            setActiveEncoderLabel(session.encoder);
          }
          const updated = await getPlayerTracks();
          if (cancelled) return;
          setEmbeddedTracks(updated);
          const chosenId = `transmux-${session.selectedAudioIdx ?? 0}`;
          setActiveAudioTrackId(chosenId);
        },
        });
      }

      // Fallback probe for external / non-HLS Citadel Transmux servers
      if (transmuxOpt?.kind === 'citadel' && !sessionAudioHandled && !transmuxOpt.useHls) {
        void probeTransmuxStream(transmuxOpt.serverUrl, playableUrl).then(async (info) => {
          if (cancelled || !info.ok || sessionAudioHandled) return;
          if (info.durationSec && info.durationSec > 0) {
            posRef.current.duration = info.durationSec;
            setDuration(info.durationSec);
          }
          const probedTracks = (info.audioTracks ?? []).map((t) => {
            const nameParts = [
              t.title || (t.language ? t.language.toUpperCase() : `Track ${t.audioIdx + 1}`),
              t.codec ? t.codec.toUpperCase() : null,
              t.channels ? `${t.channels}ch` : null,
            ].filter(Boolean);
            return {
              audioIdx: t.audioIdx,
              label: nameParts.join(' · '),
              lang: t.language,
            };
          });
          setTransmuxProbedInfo(info.durationSec, probedTracks);
          const updated = await getPlayerTracks();
          if (cancelled) return;
          setEmbeddedTracks(updated);
          const targetIdx = probedTracks.find((t) =>
            preferredIsoLang
              ? new RegExp(`\\b(${preferredIsoLang}|${resolvedLangName})\\b`, 'i').test(
                  `${t.label} ${t.lang ?? ''}`,
                )
              : false,
          );
          if (targetIdx && targetIdx.audioIdx !== 0) {
            setActiveAudioTrackId(`transmux-${targetIdx.audioIdx}`);
            await selectPlayerTrack('audio', `transmux-${targetIdx.audioIdx}`);
          } else if (updated.audio[0]) {
            setActiveAudioTrackId(updated.audio[0].id);
          }
        });
      }

      // Fetch community IntroDB segment timestamps (Intro / Recap / Outro / Post-Credits) in parallel
      if (!activePlayback.isLive) {
        void fetchMediaSegments({
          id: activePlayback.imdbId || activePlayback.mediaId,
          type: activePlayback.mediaType === 'series' ? 'series' : 'movie',
          season: activePlayback.season,
          episode: activePlayback.episode,
        }).then((seg) => {
          if (!cancelled && seg) {
            setSegments(seg);
          }
        });
      } else {
        setSegments(null);
      }

      // Fetch external subtitles (unless live channel/sports).
      // Prefer IMDb ID (`tt...`) so SubSense / SubDL / SubSource always resolve matches cleanly.
      if (!activePlayback.isLive) {
        const baseSubId = activePlayback.imdbId || activePlayback.mediaId;
        const subId =
          activePlayback.mediaType === 'series' &&
          activePlayback.season !== undefined &&
          activePlayback.episode !== undefined &&
          !baseSubId.includes(':')
            ? `${baseSubId}:${activePlayback.season}:${activePlayback.episode}`
            : baseSubId;

        setLoadingExternalSubs(true);
        void fetchSubtitlesWithMeta(
          addons,
          activePlayback.mediaType === 'series' ? 'series' : 'movie',
          subId,
          {
            filename: activePlayback.currentStream.rawTitle,
            title: activePlayback.title,
            releaseYear: activePlayback.releaseYear,
            season: activePlayback.season,
            episode: activePlayback.episode,
            preferredLanguages: preferredSubLangs,
          },
        )
          .then(({ subtitles: subs, sources }) => {
            if (cancelled) return;
            setExternalSubs(subs);
            setExternalSubSources(sources);
            if (
              preferredSubLangs.length > 0 &&
              subtitleStyle.autoEnable !== false &&
              subtitleStyle.language !== 'Off' &&
              !userManualSubChoiceRef.current
            ) {
              // Keep embedded track if already active on non-anime content (100% muxed/frame-synced).
              // On anime titles with an external animeSubtitleSource (default: AnimeTosho), prefer the external source.
              setActiveExternalSubId((prev) => {
                if (activeEmbeddedSubId && !preferExternalForAnime) return null;
                const matching = subs.filter((s) =>
                  matchesPreferredLanguages(s.lang, s.label, preferredSubLangs, false),
                );
                const ordered = preferExternalForAnime
                  ? orderExternalSubtitlesForAnime(matching, animeSubSource)
                  : matching;
                const preferredMatch = preferExternalForAnime
                  ? ordered[0]
                  : ordered.find((s) => !s.isForced && s.matchedRelease) ??
                    ordered.find((s) => !s.isForced) ??
                    ordered[0];
                return preferredMatch?.id ?? prev ?? null;
              });
            } else if (subtitleStyle.language === 'Off') {
              setActiveExternalSubId(null);
            }
          })
          .finally(() => {
            if (!cancelled) setLoadingExternalSubs(false);
          });
      } else {
        setExternalSubs([]);
        setExternalSubSources([]);
        setActiveExternalSubId(null);
      }

      // Refresh embedded tracks briefly after manifest settles & auto-select preferred audio language
      setTimeout(() => {
        if (!cancelled && !embeddedMpv && !nativeMpvActive && !moviStarted && !isTransmuxActive()) {
          void getPlayerTracks().then(async (tracks) => {
            if (cancelled || isTransmuxActive()) return;
            setEmbeddedTracks(tracks);
            const targetLang = resolvePreferredLanguage(
              playback.preferredAudioLang,
              getDeviceLocale(),
            );
            const chosenTrackId = await autoSelectEmbeddedAudioByLang(targetLang);
            if (!cancelled && chosenTrackId) {
              setActiveAudioTrackId(chosenTrackId);
            }
          });
        }
      }, 2200);
    };

    void init();
    return () => {
      cancelled = true;
      activePlayableUrlRef.current = '';
      setPlayableStreamUrl('');
      setActiveTransmuxServerUrl('');
      setActiveEncoderLabel('');
      setNativeMpvActive(false);
      destroyMoviPlayer();
      setMoviActive(false);
      setMoviBuffering(false);
      setMoviSubtitleCue('');
      setMoviExtSubCues([]);
      mpvLoadedSubKeyRef.current = null;
      setMoviSoftwareDecode(null);
      setSwDecodeBannerDismissed(false);
      setIosExternalLaunched(null);
      if (getDesktopBridgeInfo()?.mpv?.available) {
        void getDesktopBridgeInfo()!.mpv!.stop();
      }
      destroyPreloadVideo();
      void stopActivePlayer();
    };
  }, [
    activePlayback?.mediaId,
    activePlayback?.season,
    activePlayback?.episode,
    activePlayback?.currentStream.id,
    iosBypassExternalOnce,
  ]);

  // Browser Runtime Audio Watchdog: detects silent Dolby/MKV streams and auto-switches or offers VLC/Versions
  useEffect(() => {
    if (
      !activePlayback ||
      nativeAndroid ||
      embeddedMpv ||
      nativeMpvActive ||
      moviActive ||
      iosExternalLaunched ||
      playerMuted
    ) {
      return;
    }
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const inspectAudio = async () => {
      if (cancelled || !videoRef.current) return;
      const status = checkVideoHasAudioDecoded(videoRef.current);
      if (status === 'silent') {
        if (
          playback.autoSkipSilentWebStreams !== false &&
          autoSkipCountRef.current < 3
        ) {
          const caps = detectBrowserAudioCapabilities();
          const locale = getDeviceLocale();
          const untried = activePlayback.versions
            .filter((v) => !triedStreamIdsRef.current.has(v.id))
            .sort(
              (a, b) =>
                scoreStreamForPlayback(b, {
                  onWeb: true,
                  isIos,
                  caps,
                  playback,
                  deviceLocale: locale,
                }) -
                scoreStreamForPlayback(a, {
                  onWeb: true,
                  isIos,
                  caps,
                  playback,
                  deviceLocale: locale,
                }),
            );
          const nextSafe =
            untried.find((v) => !isLikelyBrowserSilentCodec(v)) ?? untried[0];
          if (nextSafe) {
            autoSkipCountRef.current += 1;
            triedStreamIdsRef.current.add(nextSafe.id);
            const posSec = videoRef.current.currentTime || 0;
            let url = nextSafe.url ?? '';
            if (!url && nextSafe.infoHash && debrid.enabled && debrid.apiKey) {
              url = (await resolveDebridStream(debrid, nextSafe).catch(() => '')) ?? '';
            }
            if (!cancelled && url) {
              activePlayableUrlRef.current = url;
              setPlayableStreamUrl(url);
              setStatusMessage(
                `No browser audio on previous source — switched to ${nextSafe.audioTag || 'Web Audio'} version.`,
              );
              setTimeout(() => setStatusMessage(null), 4500);
              switchPlaybackVersion(nextSafe);
              await switchActiveSource(videoRef.current, url, {
                title: activePlayback.title,
                positionSec: posSec,
                isLive: Boolean(activePlayback.isLive),
                useCorsProxy: autoProxyWebStreams,
                volume: playerVolume,
                muted: playerMuted,
                playbackRate: playbackSpeed,
                onAutoplayBlocked: () => {
                  setIsPaused(true);
                  setControlsVisible(true);
                },
              });
              return;
            }
          }
        }
        if (!cancelled) setRuntimeAudioSilent(true);
      }
    };

    timerId = setTimeout(() => {
      void inspectAudio();
    }, 3200);

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [activePlayback?.currentStream.id, nativeAndroid, playerMuted]);

  // Sync playback clock from native Media3 ExoPlayer on Android TV/Mobile (web uses throttled <video onTimeUpdate>)
  useEffect(() => {
    if (!activePlayback || !nativeAndroid) return;
    const id = setInterval(() => {
      void getActivePlayerPosition(null).then((pos) => {
        if (pos.durationSec > 0) {
          posRef.current.duration = pos.durationSec;
          setDuration(pos.durationSec);
        }
        const seekingActive =
          isScrubbingRef.current || pendingSeekTargetRef.current !== null;
        const holdingSeek = Date.now() < seekHoldUntilRef.current;
        if (!seekingActive) {
          const caughtUp =
            !holdingSeek || Math.abs(pos.positionSec - posRef.current.currentTime) <= 3;
          if (caughtUp) {
            if (holdingSeek) seekHoldUntilRef.current = 0;
            posRef.current.currentTime = pos.positionSec;
            setCurrentTime(pos.positionSec);
          }
        }
        if (activePlayback.isLive) {
          setLiveSeekable(Boolean(pos.liveSeekable));
          setLiveBehindSec(Math.max(0, Math.round(pos.behindLiveSec ?? 0)));
        }
        if (!seekingActive && !holdingSeek && !pos.isBuffering) {
          setIsPaused(!pos.isPlaying);
        }
      });
    }, 1000);
    return () => clearInterval(id);
  }, [activePlayback, nativeAndroid]);

  // Poll Native MPV Engine IPC status (450ms for embedded Win32 MPV, 2500ms for external window)
  useEffect(() => {
    if (!nativeMpvActive || !activePlayback) return;
    const mpv = getDesktopBridgeInfo()?.mpv;
    if (!mpv?.available) return;
    const pollMs = embeddedMpv ? 450 : 2500;
    const id = setInterval(() => {
      void mpv.getStatus().then((st) => {
        if (st.durationSec > 0) {
          posRef.current.duration = st.durationSec;
          setDuration(st.durationSec);
        }
        if (st.positionSec >= 0) {
          posRef.current.currentTime = st.positionSec;
          setCurrentTime(st.positionSec);
        }
        if (activePlayback.isLive) {
          if (st.durationSec > 2 && st.positionSec >= 0) {
            setLiveSeekable(true);
            setLiveBehindSec(Math.max(0, Math.round(st.durationSec - st.positionSec)));
          } else {
            setLiveSeekable(false);
            setLiveBehindSec(0);
          }
        }
        setIsPaused(st.paused);
        setMpvBuffering(Boolean(st.buffering));
        if (Array.isArray(st.audioTracks) || Array.isArray(st.subtitleTracks)) {
          const audList = (st.audioTracks ?? []).map((t) => ({
            id: t.id,
            label: t.label,
            lang: t.lang,
          }));
          const subList = (st.subtitleTracks ?? []).map((t) => ({
            id: t.id,
            label: t.label,
            lang: t.lang,
          }));
          setEmbeddedTracks({ audio: audList, subtitles: subList });
          const selAud = (st.audioTracks ?? []).find((t) => t.selected);
          if (selAud) setActiveAudioTrackId(selAud.id);
          const selSub = (st.subtitleTracks ?? []).find((t) => t.selected);
          if (selSub) {
            const holdEmbeddedForAnime =
              preferExternalForAnime &&
              !userManualSubChoiceRef.current &&
              (Boolean(activeExternalSubId) || loadingExternalSubs || externalSubs.length > 0);
            const subMatchesPref =
              userManualSubChoiceRef.current ||
              (!holdEmbeddedForAnime &&
                (preferredSubLangs.length === 0 ||
                  matchesPreferredLanguages(selSub.lang, selSub.label, preferredSubLangs, false)));
            if (subMatchesPref) {
              setActiveEmbeddedSubId(selSub.id);
            } else if (!activeExternalSubId) {
              void getDesktopBridgeInfo()?.mpv?.setSubtitleTrack?.('no');
            }
          }
        }
      });
    }, pollMs);
    return () => clearInterval(id);
  }, [
    nativeMpvActive,
    activePlayback,
    embeddedMpv,
    preferredSubLangs,
    activeExternalSubId,
    preferExternalForAnime,
    loadingExternalSubs,
    externalSubs.length,
  ]);

  // Dropped-frame watchdog: detects GPU/codec frame drops via VideoPlaybackQuality API
  useEffect(() => {
    if (
      !activePlayback ||
      nativeAndroid ||
      embeddedMpv ||
      nativeMpvActive ||
      moviActive ||
      iosExternalLaunched ||
      activePlayback.isLive ||
      isPaused ||
      playbackError
    ) {
      return;
    }
    let lastTotal = 0;
    let lastDropped = 0;
    let consecutiveBad = 0;

    const id = setInterval(() => {
      const v = videoRef.current as
        | (HTMLVideoElement & {
            getVideoPlaybackQuality?: () => { droppedVideoFrames: number; totalVideoFrames: number };
          })
        | null;
      if (!v || v.paused || typeof v.getVideoPlaybackQuality !== 'function') return;
      const q = v.getVideoPlaybackQuality();
      const total = q.totalVideoFrames ?? 0;
      const dropped = q.droppedVideoFrames ?? 0;
      if (lastTotal > 0 && total > lastTotal) {
        const deltaTotal = total - lastTotal;
        const deltaDropped = Math.max(0, dropped - lastDropped);
        if (deltaTotal >= 40 && deltaDropped / deltaTotal > 0.18) {
          consecutiveBad += 1;
          if (consecutiveBad >= 2) {
            setDroppedFramesBanner(true);
          }
        } else {
          consecutiveBad = 0;
        }
      }
      lastTotal = total;
      lastDropped = dropped;
    }, 4000);

    return () => clearInterval(id);
  }, [activePlayback, nativeAndroid, isPaused, playbackError]);

  // iOS Black-Video (Audio-Only) Watchdog: detects when Safari plays HEVC/DV audio with zero video pixels
  useEffect(() => {
    if (
      !isIos ||
      !activePlayback ||
      nativeAndroid ||
      moviActive ||
      iosExternalLaunched ||
      activePlayback.isLive ||
      isPaused ||
      playbackError
    ) {
      return;
    }
    let badVideoChecks = 0;
    const id = setInterval(() => {
      const v = videoRef.current;
      if (!v || v.paused) return;
      if (v.currentTime > 1.8 && v.videoWidth === 0) {
        badVideoChecks += 1;
        if (badVideoChecks >= 2) {
          if (iosFallbackCountRef.current < 2) {
            void handleVideoElementError(v);
          } else {
            setPlaybackError({
              isIosMkv: true,
              message:
                'Audio is playing without video (this MP4 uses HEVC/Dolby Vision which iOS Safari often renders black). Tap Infuse, Outplayer, or VLC below, or choose an H.264 version.',
            });
          }
        }
      } else if (v.videoWidth > 0) {
        badVideoChecks = 0;
      }
    }, 2000);
    return () => clearInterval(id);
  }, [isIos, activePlayback, nativeAndroid, isPaused, playbackError]);

  // Periodically save watch history (including poster & episode backdrop thumbnails)
  useEffect(() => {
    if (!activePlayback || activePlayback.isLive || activePlayback.mediaType === 'wetube') return;
    const savedMediaType = activePlayback.mediaType;
    const id = setInterval(() => {
      const posSec = posRef.current.currentTime || (videoRef.current?.currentTime ?? 0);
      const durSec = posRef.current.duration || (videoRef.current?.duration || 0);
      if (posSec < 3) return;
      recordWatchProgress(
        {
          mediaId: activePlayback.mediaId,
          mediaType: savedMediaType,
          title: activePlayback.title,
          poster: activePlayback.poster,
          backdrop: activePlayback.backdrop,
          season: activePlayback.season,
          episode: activePlayback.episode,
          episodeTitle: activePlayback.episodeTitle,
          positionSec: posSec,
          durationSec: durSec,
          updatedAt: new Date().toISOString(),
        },
        { showStatus: activePlayback.showStatus, isSeriesFinale: activePlayback.isSeriesFinale },
      );
    }, 10_000);
    return () => clearInterval(id);
  }, [activePlayback, nativeAndroid, recordWatchProgress]);

  // Sleep timer
  useEffect(() => {
    if (sleepMinutes === null) return;
    const ms = sleepMinutes * 60_000;
    const timer = setTimeout(() => {
      setSleepMinutes(null);
      void stopActivePlayer();
      closePlayback();
    }, ms);
    return () => clearTimeout(timer);
  }, [sleepMinutes, closePlayback]);

  // Pre-load next episode streams & metadata with 3–5 minutes remaining (or before credits)
  useEffect(() => {
    if (!activePlayback || activePlayback.isLive || !nextEpisode || duration <= 90) {
      return;
    }
    const prefetchLeadSec =
      duration >= 1200
        ? Math.min(300, Math.max(240, Math.round(duration * 0.12))) // 4–5 min remaining on 20m+ episodes
        : Math.max(120, Math.round(duration * 0.25)); // 2–3 min remaining on shorter episodes
    const nearEnd = duration - currentTime <= prefetchLeadSec;
    const nearOutro =
      segments?.outro != null &&
      currentTime >= Math.max(30, segments.outro.startSec - prefetchLeadSec);
    if (!nearEnd && !nearOutro) return;

    if (
      preloadedNextRef.current?.episodeIdx === nextEpisode.idx ||
      preloadingNextRef.current === nextEpisode.idx
    ) {
      return;
    }

    let cancelled = false;
    preloadingNextRef.current = nextEpisode.idx;
    const targetEp = nextEpisode.ep;

    const preload = async () => {
      try {
        const epNum = targetEp.episode ?? nextEpisode.idx + 1;
        const seasonNum = targetEp.season ?? activePlayback.season ?? 1;
        const baseSeriesId =
          activePlayback.mediaId.startsWith('tt') || !segments?.imdbId
            ? activePlayback.mediaId
            : segments.imdbId;
        const primaryLookup =
          targetEp.id && !targetEp.id.startsWith('tmdb:')
            ? targetEp.id
            : `${baseSeriesId}:${seasonNum}:${epNum}`;

        let raw = await fetchStreamsForTitle(addons, 'series', primaryLookup, titleOptimizer, {
          title: activePlayback.title,
        }).catch(
          () => [] as ResolvedStream[],
        );
        if (raw.length === 0) {
          const fallbackLookup = `${baseSeriesId}:${seasonNum}:${epNum}`;
          if (fallbackLookup !== primaryLookup) {
            raw = await fetchStreamsForTitle(
              addons,
              'series',
              fallbackLookup,
              titleOptimizer,
              { title: activePlayback.title },
            ).catch(() => [] as ResolvedStream[]);
          }
        }
        const candidates = raw.length > 0 ? raw : activePlayback.versions;
        const onWeb = !nativeAndroid;
        const caps = detectBrowserAudioCapabilities();
        const locale = getDeviceLocale();
        const sorted = [...candidates].sort(
          (a, b) =>
            scoreStreamForPlayback(b, {
              onWeb,
              isIos,
              caps,
              playback,
              preferredBingeGroup: activePlayback.currentStream.bingeGroup,
              deviceLocale: locale,
            }) -
            scoreStreamForPlayback(a, {
              onWeb,
              isIos,
              caps,
              playback,
              preferredBingeGroup: activePlayback.currentStream.bingeGroup,
              deviceLocale: locale,
            }),
        );
        const top = sorted[0];
        if (!top || cancelled) return;

        let resolvedUrl = top.url ?? '';
        if (!resolvedUrl && top.infoHash && debrid.enabled && debrid.apiKey) {
          resolvedUrl = (await resolveDebridStream(debrid, top).catch(() => '')) ?? '';
        }
        if (cancelled || !resolvedUrl) return;

        const preloadedStream: ResolvedStream = top.url ? top : { ...top, url: resolvedUrl };
        const preloadedVersions = sorted.map((v) =>
          v.id === preloadedStream.id ? preloadedStream : v,
        );

        preloadedNextRef.current = {
          episodeIdx: nextEpisode.idx,
          stream: preloadedStream,
          versions: preloadedVersions,
          playableUrl: resolvedUrl,
        };
        setNextEpisodePreloaded(true);

        if (!nativeAndroid && typeof document !== 'undefined' && !/\.m3u8(\?|$)/i.test(resolvedUrl)) {
          destroyPreloadVideo();
          const pv = document.createElement('video');
          pv.muted = true;
          pv.playsInline = true;
          pv.preload = 'metadata';
          pv.src = resolvedUrl;
          preloadVideoRef.current = pv;
        }
      } finally {
        if (preloadingNextRef.current === nextEpisode.idx) {
          preloadingNextRef.current = null;
        }
      }
    };

    void preload();
    return () => {
      cancelled = true;
    };
  }, [
    activePlayback,
    nextEpisode,
    duration,
    currentTime,
    segments?.outro,
    segments?.imdbId,
    addons,
    titleOptimizer,
    playback,
    debrid,
    nativeAndroid,
    destroyPreloadVideo,
  ]);

  // Up Next trigger at credits start (end-anchored when stream cut differs from IntroDB's file length,
  // with single-submission grace buffer, sibling-learned duration, or refined duration fallback).
  // Never trigger before post-credits finishes.
  useEffect(() => {
    if (!activePlayback || !nextEpisode || duration <= 120) {
      return;
    }
    const postCreditsSeg = segments?.postCredits;
    const timing = computeSeriesCreditsTiming({
      durationSec: duration,
      outro: segments?.outro,
      hasPostCredits: Boolean(postCreditsSeg),
      estimatedOutroDurationSec: segments?.estimatedOutroDurationSec,
    });
    const { validOutro, triggerSec: creditsTriggerSec, fallbackWindowSec } = timing;

    if (
      (upNextTriggered || upNextFloatingVisible) &&
      currentTime < creditsTriggerSec - 10 &&
      (!postCreditsSeg || currentTime < postCreditsSeg.endSec - 10)
    ) {
      setUpNextTriggered(false);
      setUpNextFloatingVisible(false);
      setUpNextAutoHidden(false);
      setUpNextDismissed(false);
      return;
    }

    const waitingForPostCredits = postCreditsSeg != null && currentTime < postCreditsSeg.endSec - 1;
    const inCreditsOutro =
      !waitingForPostCredits &&
      validOutro &&
      currentTime >= creditsTriggerSec &&
      currentTime < duration - 1;
    const afterPostCredits =
      postCreditsSeg != null &&
      currentTime >= postCreditsSeg.endSec - 1 &&
      currentTime < duration - 1;
    const nearEndFallback =
      !waitingForPostCredits &&
      !validOutro &&
      currentTime > 30 &&
      duration - currentTime <= fallbackWindowSec;
    if (inCreditsOutro || afterPostCredits || nearEndFallback) {
      if (!upNextTriggered) setUpNextTriggered(true);
      if (
        playback.autoPlayNextEpisode !== false &&
        !upNextDismissed &&
        !upNextAutoHidden &&
        !upNextFloatingVisible
      ) {
        setUpNextFloatingVisible(true);
      }
    }
  }, [
    activePlayback,
    nextEpisode,
    playback.autoPlayNextEpisode,
    segments?.outro,
    segments?.postCredits,
    segments?.estimatedOutroDurationSec,
    duration,
    currentTime,
    upNextTriggered,
    upNextDismissed,
    upNextAutoHidden,
    upNextFloatingVisible,
  ]);

  const markedWatchedRef = useRef<string | null>(null);
  const markCurrentEpisodeWatched = useCallback(() => {
    if (
      !activePlayback ||
      activePlayback.isLive ||
      activePlayback.mediaType !== 'series' ||
      activePlayback.season === undefined ||
      activePlayback.episode === undefined
    ) {
      return;
    }
    const token = `${activePlayback.mediaId}:${activePlayback.season}:${activePlayback.episode}`;
    if (markedWatchedRef.current === token) return;
    markedWatchedRef.current = token;
    markWatched(
      episodeWatchedKeys(
        activePlayback.mediaId,
        activePlayback.imdbId,
        activePlayback.season,
        activePlayback.episode,
      ),
    );
  }, [activePlayback, markWatched]);

  useEffect(() => {
    if (!activePlayback || activePlayback.isLive || activePlayback.mediaType !== 'series') return;
    if (duration > 60 && currentTime / duration >= 0.85) {
      markCurrentEpisodeWatched();
    }
  }, [activePlayback, duration, currentTime, markCurrentEpisodeWatched]);

  const handlePlayEpisode = useCallback(
    async (episodeIdx: number) => {
      if (!activePlayback || episodeIdx < 0 || episodeIdx >= episodesList.length) return;
      if (
        duration > 60 &&
        (currentTime / duration >= 0.6 ||
          (segments?.outro != null && currentTime >= segments.outro.startSec))
      ) {
        markCurrentEpisodeWatched();
      }
      const targetEp = episodesList[episodeIdx];
      setLoadingNextEp(true);
      setUpNextTriggered(false);
      setUpNextFloatingVisible(false);
      setUpNextAutoHidden(false);
      setUpNextDismissed(false);

      if (preloadedNextRef.current?.episodeIdx === episodeIdx) {
        const pre = preloadedNextRef.current;
        preloadedNextRef.current = null;
        destroyPreloadVideo();
        if (activePlayback.mediaType !== 'wetube') {
          recordWatchProgress({
            mediaId: activePlayback.mediaId,
            mediaType: 'series',
            title: activePlayback.title,
            poster: activePlayback.poster,
            backdrop: targetEp.thumbnail || activePlayback.backdrop,
            season: targetEp.season ?? activePlayback.season ?? 1,
            episode: targetEp.episode ?? episodeIdx + 1,
            episodeTitle: targetEp.title,
            positionSec: 1,
            durationSec: 0,
            updatedAt: new Date().toISOString(),
          });
        }
        startPlayback({
          ...activePlayback,
          season: targetEp.season,
          episode: targetEp.episode,
          episodeTitle: targetEp.title,
          backdrop: targetEp.thumbnail || activePlayback.backdrop,
          currentStream: pre.stream,
          versions: pre.versions,
          initialPositionSec: 0,
          episodesList,
          currentEpisodeIndex: episodeIdx,
        });
        setLoadingNextEp(false);
        setShowEpisodesDrawer(false);
        return;
      }

      try {
        const baseSeriesId =
          activePlayback.mediaId.startsWith('tt') || !segments?.imdbId
            ? activePlayback.mediaId
            : segments.imdbId;
        const lookupId =
          targetEp.id && !targetEp.id.startsWith('tmdb:')
            ? targetEp.id
            : `${baseSeriesId}:${targetEp.season ?? 1}:${targetEp.episode ?? episodeIdx + 1}`;
        let raw = await fetchStreamsForTitle(addons, 'series', lookupId, titleOptimizer, {
          title: activePlayback.title,
        }).catch(() => []);
        if (raw.length === 0) {
          const fallbackLookup = `${baseSeriesId}:${targetEp.season ?? 1}:${targetEp.episode ?? episodeIdx + 1}`;
          if (fallbackLookup !== lookupId) {
            raw = await fetchStreamsForTitle(
              addons,
              'series',
              fallbackLookup,
              titleOptimizer,
              { title: activePlayback.title },
            ).catch(() => []);
          }
        }
        const candidates = raw.length > 0 ? raw : activePlayback.versions;
        const onWeb = !isNativeAndroidTv();
        const caps = detectBrowserAudioCapabilities();
        const locale = getDeviceLocale();
        const sorted = [...candidates].sort(
          (a, b) =>
            scoreStreamForPlayback(b, {
              onWeb,
              isIos,
              caps,
              playback,
              preferredBingeGroup: activePlayback.currentStream.bingeGroup,
              deviceLocale: locale,
            }) -
            scoreStreamForPlayback(a, {
              onWeb,
              isIos,
              caps,
              playback,
              preferredBingeGroup: activePlayback.currentStream.bingeGroup,
              deviceLocale: locale,
            }),
        );
        const chosen = sorted[0];
        if (!chosen) return;

        destroyPreloadVideo();
        if (activePlayback.mediaType !== 'wetube') {
          recordWatchProgress({
            mediaId: activePlayback.mediaId,
            mediaType: 'series',
            title: activePlayback.title,
            poster: activePlayback.poster,
            backdrop: targetEp.thumbnail || activePlayback.backdrop,
            season: targetEp.season ?? activePlayback.season ?? 1,
            episode: targetEp.episode ?? episodeIdx + 1,
            episodeTitle: targetEp.title,
            positionSec: 1,
            durationSec: 0,
            updatedAt: new Date().toISOString(),
          });
        }
        startPlayback({
          ...activePlayback,
          season: targetEp.season,
          episode: targetEp.episode,
          episodeTitle: targetEp.title,
          backdrop: targetEp.thumbnail || activePlayback.backdrop,
          currentStream: chosen,
          versions: sorted,
          initialPositionSec: 0,
          episodesList,
          currentEpisodeIndex: episodeIdx,
        });
      } finally {
        setLoadingNextEp(false);
        setShowEpisodesDrawer(false);
      }
    },
    [
      activePlayback,
      episodesList,
      addons,
      titleOptimizer,
      playback,
      recordWatchProgress,
      startPlayback,
      segments?.imdbId,
      destroyPreloadVideo,
    ],
  );

  // MPV / Movi end-of-episode autoplay fallback (since canvas/IPC engines don't fire <video> onEnded)
  useEffect(() => {
    if (
      (!nativeMpvActive && !moviActive) ||
      !activePlayback ||
      activePlayback.isLive ||
      !nextEpisode ||
      playback.autoPlayNextEpisode === false ||
      upNextDismissed ||
      loadingNextEp
    ) {
      return;
    }
    if (duration > 30 && currentTime >= duration - 1.5) {
      void handlePlayEpisode(nextEpisode.idx);
    }
  }, [
    nativeMpvActive,
    moviActive,
    activePlayback,
    nextEpisode,
    playback.autoPlayNextEpisode,
    upNextDismissed,
    loadingNextEp,
    duration,
    currentTime,
    handlePlayEpisode,
  ]);

  // Auto-hide floating Up Next card after 12s if not clicked — stays accessible in the playback controls row,
  // while actual end-of-episode autoplay still triggers cleanly when the episode finishes.
  useEffect(() => {
    if (!upNextFloatingVisible || !nextEpisode) return;
    const id = setTimeout(() => {
      setUpNextFloatingVisible(false);
      setUpNextAutoHidden(true);
    }, 12_000);
    return () => clearTimeout(id);
  }, [upNextFloatingVisible, nextEpisode]);

  // Eligible IntroDB skip action (Recap / Intro / Credits / Post-Credits), shared between the
  // auto-hiding floating pill and the playback controls row so it remains clickable later.
  const eligibleSkipAction = useMemo(() => {
    if (!activePlayback || activePlayback.isLive) return null;
    const jumpTo = (sec: number) => {
      posRef.current.currentTime = sec;
      setCurrentTime(sec);
      if (moviActive) {
        void seekMoviPlayer(sec);
      } else if (embeddedMpv && nativeMpvActive) {
        void getDesktopBridgeInfo()?.mpv?.seek?.(sec);
      } else {
        void seekActivePlayer(videoRef.current, sec);
      }
    };

    const isSeries = activePlayback.mediaType === 'series';
    const isSafeIntro = (seg?: { startSec: number; endSec: number; confidence?: number } | null) => {
      if (!seg) return false;
      const segDur = seg.endSec - seg.startSec;
      if (segDur < 5 || segDur > 210 || seg.startSec > 900) return false;
      if (seg.confidence !== undefined && seg.confidence < 0.6) return false;
      if (duration > 0 && (seg.startSec >= duration * 0.38 || seg.endSec >= duration * 0.5)) return false;
      return true;
    };
    const maxSeriesOutro = duration > 0 && duration <= 32 * 60 ? 150 : 240;
    const minSeriesFrac = duration > 0 && duration <= 32 * 60 ? 0.82 : 0.8;
    const isSafeOutro = (seg?: { startSec: number; endSec: number; confidence?: number } | null) => {
      if (!seg) return false;
      const segDur = seg.endSec - seg.startSec;
      const maxOutro = isSeries ? maxSeriesOutro : 900;
      const minFrac = isSeries ? minSeriesFrac : 0.65;
      if (segDur < 5 || segDur > maxOutro) return false;
      if (seg.confidence !== undefined && seg.confidence < 0.6) return false;
      if (duration > 0 && seg.startSec < duration * minFrac) return false;
      return true;
    };
    const isSafeRecap = (seg?: { startSec: number; endSec: number; confidence?: number } | null) => {
      if (!seg) return false;
      const segDur = seg.endSec - seg.startSec;
      if (segDur < 5 || segDur > 240 || seg.startSec > 600) return false;
      if (seg.confidence !== undefined && seg.confidence < 0.6) return false;
      if (duration > 0 && seg.endSec >= duration * 0.4) return false;
      return true;
    };

    const hasSafeOutro = isSafeOutro(segments?.outro);
    const seriesTiming = isSeries
      ? computeSeriesCreditsTiming({
          durationSec: duration,
          outro: segments?.outro,
          hasPostCredits: Boolean(segments?.postCredits),
          estimatedOutroDurationSec: segments?.estimatedOutroDurationSec,
        })
      : null;
    const effectiveSeriesOutroStart = seriesTiming?.triggerSec ?? segments?.outro?.startSec ?? duration;
    const effectiveSeriesOutroEnd = seriesTiming?.outroEndSec ?? segments?.outro?.endSec ?? duration;
    const fallbackCreditsWindowSec =
      seriesTiming?.fallbackWindowSec ?? (duration <= 32 * 60 ? 30 : duration <= 55 * 60 ? 42 : 55);

    if (
      isSafeRecap(segments?.recap) &&
      currentTime >= segments!.recap!.startSec &&
      currentTime < segments!.recap!.endSec - 1
    ) {
      const endSec = Math.min(segments!.recap!.endSec, duration > 0 ? duration - 1 : segments!.recap!.endSec);
      return {
        key: 'recap',
        label: `Skip Recap → ${formatTime(endSec)}`,
        shortLabel: 'Skip Recap',
        onAction: () => {
          setHiddenFloatingSkipKeys((prev) => (prev.includes('recap') ? prev : [...prev, 'recap']));
          jumpTo(endSec);
        },
      };
    }
    if (
      isSafeIntro(segments?.intro) &&
      currentTime >= segments!.intro!.startSec &&
      currentTime < segments!.intro!.endSec - 1
    ) {
      const endSec = Math.min(segments!.intro!.endSec, duration > 0 ? duration - 1 : segments!.intro!.endSec);
      return {
        key: 'intro',
        label: `Skip Intro → ${formatTime(endSec)}`,
        shortLabel: 'Skip Intro',
        onAction: () => {
          setHiddenFloatingSkipKeys((prev) => (prev.includes('intro') ? prev : [...prev, 'intro']));
          jumpTo(endSec);
        },
      };
    }
    if (
      segments?.postCredits &&
      currentTime < segments.postCredits.startSec - 2 &&
      ((hasSafeOutro && currentTime >= segments.outro!.startSec) ||
        (!hasSafeOutro &&
          duration > 0 &&
          currentTime >= Math.max(segments.postCredits.startSec - 480, duration * 0.8)))
    ) {
      const pcStart = segments.postCredits.startSec;
      return {
        key: 'post-credits',
        label: `Skip to Post-Credits → ${formatTime(pcStart)}`,
        shortLabel: 'Skip to Post-Credits',
        onAction: () => {
          setHiddenFloatingSkipKeys((prev) =>
            prev.includes('post-credits') ? prev : [...prev, 'post-credits'],
          );
          jumpTo(pcStart);
        },
      };
    }
    if (
      !isSeries &&
      hasSafeOutro &&
      currentTime >= segments!.outro!.startSec &&
      currentTime < segments!.outro!.endSec - 2 &&
      duration > 0 &&
      segments!.outro!.endSec < duration - 25
    ) {
      const outroEnd = segments!.outro!.endSec;
      const segKey =
        segments?.postCredits && currentTime >= segments.postCredits.endSec
          ? 'post-credits-2'
          : 'post-credits-outro';
      return {
        key: segKey,
        label: `Skip to Post-Credits → ${formatTime(outroEnd)}`,
        shortLabel: 'Skip to Post-Credits',
        onAction: () => {
          setHiddenFloatingSkipKeys((prev) => (prev.includes(segKey) ? prev : [...prev, segKey]));
          jumpTo(outroEnd);
        },
      };
    }
    if (
      isSeries &&
      hasSafeOutro &&
      currentTime >= effectiveSeriesOutroStart &&
      currentTime < effectiveSeriesOutroEnd - 1
    ) {
      if (duration > 0 && effectiveSeriesOutroEnd < duration - 15) {
        const outroEnd = Math.min(effectiveSeriesOutroEnd, duration - 1);
        return {
          key: 'outro',
          label: `Skip Credits → ${formatTime(outroEnd)}`,
          shortLabel: 'Skip Credits',
          onAction: () => {
            setHiddenFloatingSkipKeys((prev) => (prev.includes('outro') ? prev : [...prev, 'outro']));
            jumpTo(outroEnd);
          },
        };
      }
      if (nextEpisode) {
        return {
          key: 'outro-next',
          label: 'Skip Credits · Next Episode',
          shortLabel: 'Skip Credits · Next Ep',
          onAction: () => {
            setHiddenFloatingSkipKeys((prev) =>
              prev.includes('outro-next') ? prev : [...prev, 'outro-next'],
            );
            void handlePlayEpisode(nextEpisode.idx);
          },
        };
      }
    }
    if (
      isSeries &&
      !hasSafeOutro &&
      nextEpisode &&
      playback.autoPlayNextEpisode === false &&
      duration > 120 &&
      currentTime > 30 &&
      duration - currentTime <= fallbackCreditsWindowSec
    ) {
      return {
        key: 'outro-next',
        label: 'Skip Credits · Next Episode',
        shortLabel: 'Skip Credits · Next Ep',
        onAction: () => {
          setHiddenFloatingSkipKeys((prev) =>
            prev.includes('outro-next') ? prev : [...prev, 'outro-next'],
          );
          void handlePlayEpisode(nextEpisode.idx);
        },
      };
    }
    return null;
  }, [
    activePlayback,
    segments,
    currentTime,
    duration,
    nextEpisode,
    playback.autoPlayNextEpisode,
    moviActive,
    embeddedMpv,
    nativeMpvActive,
    handlePlayEpisode,
  ]);

  const suppressOutroNextBecauseUpNext =
    upNextTriggered && eligibleSkipAction?.key === 'outro-next';
  const floatingSkipVisible =
    Boolean(eligibleSkipAction) &&
    !suppressOutroNextBecauseUpNext &&
    !showXRay &&
    !upNextFloatingVisible &&
    !hiddenFloatingSkipKeys.includes(eligibleSkipAction!.key);

  // Auto-hide floating skip pill after 12s if not clicked — remains available in the playback controls row.
  useEffect(() => {
    if (!floatingSkipVisible || !eligibleSkipAction) return;
    const key = eligibleSkipAction.key;
    const id = setTimeout(() => {
      setHiddenFloatingSkipKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
    }, 12_000);
    return () => clearTimeout(id);
  }, [floatingSkipVisible, eligibleSkipAction?.key]);

  const togglePlayPause = useCallback(() => {
    if (!activePlayback) return;
    const flushPauseProgress = (posSec: number) => {
      if (activePlayback.isLive || activePlayback.mediaType === 'wetube' || posSec <= 3) return;
      const durSec = posRef.current.duration || (videoRef.current?.duration || 0);
      recordWatchProgress(
        {
          mediaId: activePlayback.mediaId,
          mediaType: activePlayback.mediaType,
          title: activePlayback.title,
          poster: activePlayback.poster,
          backdrop: activePlayback.backdrop,
          season: activePlayback.season,
          episode: activePlayback.episode,
          episodeTitle: activePlayback.episodeTitle,
          positionSec: Math.round(posSec),
          durationSec: Math.round(durSec),
          updatedAt: new Date().toISOString(),
        },
        { showStatus: activePlayback.showStatus, isSeriesFinale: activePlayback.isSeriesFinale },
      );
    };
    if (moviActive) {
      const posSec = posRef.current.currentTime;
      if (isPaused) {
        clearXRayState();
        setIsPaused(false);
        void resumeMoviPlayer();
      } else {
        pauseMoviPlayer();
        setIsPaused(true);
        flushPauseProgress(posSec);
        if (supportsXRay && playback.xrayAutoOnPause) {
          void runXRayAnalysis(posSec);
        }
      }
      return;
    }
    if (embeddedMpv && nativeMpvActive) {
      const mpv = getDesktopBridgeInfo()?.mpv;
      const posSec = posRef.current.currentTime;
      if (isPaused) {
        clearXRayState();
        setIsPaused(false);
        void mpv?.resume?.();
      } else {
        void mpv?.pause?.();
        setIsPaused(true);
        flushPauseProgress(posSec);
        if (supportsXRay && playback.xrayAutoOnPause) {
          void runXRayAnalysis(posSec);
        }
      }
      return;
    }
    const currentlyPaused = nativeAndroid ? isPaused : Boolean(videoRef.current?.paused);
    const posSec = nativeAndroid
      ? posRef.current.currentTime
      : getActivePlayerPositionSync(videoRef.current).positionSec;
    if (currentlyPaused) {
      clearXRayState();
      setIsPaused(false);
      void resumeActivePlayer(videoRef.current);
    } else {
      void pauseActivePlayer(videoRef.current);
      setIsPaused(true);
      flushPauseProgress(posSec);
      if (supportsXRay && playback.xrayAutoOnPause) {
        void runXRayAnalysis(posSec);
      }
    }
  }, [activePlayback, nativeAndroid, embeddedMpv, nativeMpvActive, moviActive, isPaused, supportsXRay, playback.xrayAutoOnPause, runXRayAnalysis, clearXRayState, recordWatchProgress]);

  const seekBy = useCallback(
    (delta: number) => {
      if (activePlayback?.isLive) {
        if (embeddedMpv && nativeMpvActive) {
          const dur = posRef.current.duration;
          if (dur > 2) {
            const edgeMargin = liveLowLatency ? 0.6 : 1.5;
            const maxPos = Math.max(0, dur - edgeMargin);
            const target = Math.max(0, Math.min(maxPos, posRef.current.currentTime + delta));
            const behind = Math.max(0, Math.round(dur - target));
            posRef.current.currentTime = target;
            setCurrentTime(target);
            setLiveBehindSec(behind);
            setLiveSeekable(true);
            void getDesktopBridgeInfo()?.mpv?.seek?.(target);
            setSponsorToast(
              behind <= 2
                ? `${delta >= 0 ? '+' : ''}${delta}s · Live Edge`
                : `${delta >= 0 ? '+' : ''}${delta}s · -${behind}s behind`,
            );
          } else {
            setSponsorToast('Live stream has no seek window — try 1.1x or Low Latency');
          }
          window.setTimeout(() => setSponsorToast(null), 2200);
          return;
        }
        void seekLivePlayerBy(videoRef.current, delta, { lowLatency: liveLowLatency }).then((res) => {
          if (res.ok && res.seekable) {
            const behind = Math.max(0, Math.round(res.behindLiveSec ?? 0));
            setLiveSeekable(true);
            setLiveBehindSec(behind);
            if (typeof res.positionSec === 'number') {
              posRef.current.currentTime = res.positionSec;
              setCurrentTime(res.positionSec);
            }
            setSponsorToast(
              behind <= 2
                ? `${delta >= 0 ? '+' : ''}${delta}s · Live Edge`
                : `${delta >= 0 ? '+' : ''}${delta}s · -${behind}s behind`,
            );
          } else {
            setSponsorToast('Live stream has no seek window — try 1.1x or Low Latency');
          }
          window.setTimeout(() => setSponsorToast(null), 2200);
        });
        return;
      }

      const usingNativePos = nativeAndroid || moviActive || (embeddedMpv && nativeMpvActive);
      const syncPos = getActivePlayerPositionSync(videoRef.current);
      const currentPos = usingNativePos ? posRef.current.currentTime : syncPos.positionSec;
      const baseSec = pendingSeekTargetRef.current ?? currentPos;
      const knownDur = usingNativePos
        ? posRef.current.duration || duration
        : syncPos.durationSec || posRef.current.duration || duration;
      const maxSec = knownDur > 0 ? knownDur : 99999;
      const target = Math.max(0, Math.min(maxSec, baseSec + delta));

      pendingSeekTargetRef.current = target;
      seekHoldUntilRef.current = Date.now() + 2200;
      posRef.current.currentTime = target;
      lastUiTimeUpdateRef.current = Date.now();
      setCurrentTime(target);

      setSkipPreview({ sec: target, delta });
      if (skipPreviewTimerRef.current) clearTimeout(skipPreviewTimerRef.current);
      skipPreviewTimerRef.current = setTimeout(() => {
        setSkipPreview(null);
      }, 1600);

      if (seekDebounceTimerRef.current) clearTimeout(seekDebounceTimerRef.current);
      seekDebounceTimerRef.current = setTimeout(() => {
        const finalTarget = pendingSeekTargetRef.current ?? target;
        seekHoldUntilRef.current = Date.now() + 2200;
        pendingSeekTargetRef.current = null;
        seekDebounceTimerRef.current = null;
        if (moviActive) {
          void seekMoviPlayer(finalTarget);
        } else if (embeddedMpv && nativeMpvActive) {
          void getDesktopBridgeInfo()?.mpv?.seek?.(finalTarget);
        } else {
          void seekActivePlayer(videoRef.current, finalTarget);
        }
      }, 120);
    },
    [activePlayback?.isLive, liveLowLatency, nativeAndroid, embeddedMpv, nativeMpvActive, moviActive, duration],
  );

  const readCurrentPosAndDur = useCallback((): { posSec: number; durSec: number } => {
    if (nativeAndroid || nativeMpvActive || moviActive) {
      return {
        posSec: posRef.current.currentTime,
        durSec: posRef.current.duration,
      };
    }
    const sync = getActivePlayerPositionSync(videoRef.current);
    return {
      posSec: sync.positionSec || posRef.current.currentTime,
      durSec: sync.durationSec || posRef.current.duration,
    };
  }, [nativeAndroid, nativeMpvActive, moviActive]);

  // Reset skipped SponsorBlock markers & live latency state when switching videos
  useEffect(() => {
    skippedSponsorKeysRef.current.clear();
    setSponsorToast(null);
    setLiveLowLatency(false);
    setLiveBehindSec(0);
    setLiveSeekable(false);
  }, [activePlayback?.mediaId]);

  // SponsorBlock auto-skip for WeTube direct playback
  useEffect(() => {
    const sponsorSegments = activePlayback?.sponsorSegments;
    if (!sponsorSegments || sponsorSegments.length === 0 || isPaused) return;
    const hit = sponsorSegments.find(
      (seg) => currentTime >= seg.startSec && currentTime < seg.endSec - 1,
    );
    if (!hit) return;
    const key = `${hit.category}:${Math.round(hit.startSec)}:${Math.round(hit.endSec)}`;
    if (skippedSponsorKeysRef.current.has(key)) return;
    skippedSponsorKeysRef.current.add(key);

    posRef.current.currentTime = hit.endSec;
    setCurrentTime(hit.endSec);
    if (moviActive) {
      void seekMoviPlayer(hit.endSec);
    } else if (embeddedMpv && nativeMpvActive) {
      void getDesktopBridgeInfo()?.mpv?.seek?.(hit.endSec);
    } else {
      void seekActivePlayer(videoRef.current, hit.endSec);
    }

    const label =
      hit.category === 'selfpromo'
        ? 'Self-Promo'
        : hit.category === 'interaction'
          ? 'Reminder'
          : hit.category.charAt(0).toUpperCase() + hit.category.slice(1);
    setSponsorToast(`Skipped ${label}`);
    const timer = setTimeout(() => setSponsorToast(null), 2600);
    return () => clearTimeout(timer);
  }, [activePlayback?.sponsorSegments, currentTime, isPaused, moviActive, embeddedMpv, nativeMpvActive]);

  const handleSyncToLiveEdge = useCallback(async () => {
    const liveUrl = activePlayback?.currentStream.url;
    if (!activePlayback?.isLive || !liveUrl) return;
    setSyncingLiveEdge(true);
    try {
      if (embeddedMpv && nativeMpvActive) {
        const mpv = getDesktopBridgeInfo()?.mpv;
        const dur = posRef.current.duration;
        const cur = posRef.current.currentTime;
        const edgeMargin = liveLowLatency ? 0.6 : 1.5;
        if (dur > 2) {
          const target = Math.max(0, dur - edgeMargin);
          if (target > cur + 0.8) {
            const jumped = Math.max(1, Math.round(target - cur));
            await mpv?.seek?.(target);
            posRef.current.currentTime = target;
            setCurrentTime(target);
            setLiveBehindSec(Math.max(0, Math.round(dur - target)));
            setSponsorToast(`Pushed +${jumped}s to live edge`);
          } else {
            setSponsorToast(
              liveLowLatency
                ? 'At live edge (Low Latency)'
                : 'At live edge · try Low Latency to push closer',
            );
          }
        } else {
          await mpv?.play({ url: liveUrl, title: activePlayback.title, startSec: 0 });
          setSponsorToast('Reconnected to live edge');
        }
      } else {
        const res = await syncActivePlayerToLiveEdge(
          videoRef.current,
          liveUrl,
          autoProxyWebStreams,
          liveLowLatency,
        );
        if (res.jumpedSec >= 1) {
          setSponsorToast(`Pushed +${Math.round(res.jumpedSec)}s to live edge`);
        } else if (res.alreadyAtEdge) {
          setSponsorToast(
            liveLowLatency
              ? 'At live edge (Low Latency)'
              : 'At live edge · try Low Latency to push closer',
          );
        } else {
          setSponsorToast('Reconnected to live edge');
        }
      }
      window.setTimeout(() => setSponsorToast(null), 2400);
    } finally {
      window.setTimeout(() => setSyncingLiveEdge(false), 500);
    }
  }, [activePlayback, embeddedMpv, nativeMpvActive, autoProxyWebStreams, liveLowLatency]);

  const handleToggleLiveLowLatency = useCallback(async () => {
    const liveUrl = activePlayback?.currentStream.url;
    if (!activePlayback?.isLive || !liveUrl) return;
    const next = !liveLowLatency;
    setLiveLowLatency(next);
    setSponsorToast(
      next
        ? 'Low Latency ON — closer to live (may buffer more)'
        : 'Low Latency OFF — smoother buffer',
    );
    window.setTimeout(() => setSponsorToast(null), 2800);
    if (embeddedMpv && nativeMpvActive) {
      return;
    }
    const resolvedLangName = resolvePreferredLanguage(
      playback.preferredAudioLang,
      getDeviceLocale(),
    );
    const preferredIsoLang =
      resolvedLangName !== 'Original' ? LANG_SHORT_CODES[resolvedLangName] : undefined;
    await switchActiveSource(videoRef.current, liveUrl, {
      title: activePlayback.title,
      positionSec: 0,
      isLive: true,
      lowLatencyLive: next,
      useCorsProxy: autoProxyWebStreams,
      aspectMode,
      volume: playerVolume,
      muted: playerMuted,
      playbackRate: playbackSpeed,
      preferredAudioLang: preferredIsoLang,
    });
  }, [
    activePlayback,
    liveLowLatency,
    embeddedMpv,
    nativeMpvActive,
    playback.preferredAudioLang,
    autoProxyWebStreams,
    aspectMode,
    playerVolume,
    playerMuted,
    playbackSpeed,
  ]);

  const handleRefreshSubtitles = useCallback(async () => {
    if (!activePlayback || activePlayback.isLive) return;
    setLoadingExternalSubs(true);
    try {
      const baseSubId = activePlayback.imdbId || activePlayback.mediaId;
      const subId =
        activePlayback.mediaType === 'series' &&
        activePlayback.season !== undefined &&
        activePlayback.episode !== undefined &&
        !baseSubId.includes(':')
          ? `${baseSubId}:${activePlayback.season}:${activePlayback.episode}`
          : baseSubId;
      const { subtitles: subs, sources } = await fetchSubtitlesWithMeta(
        addons,
        activePlayback.mediaType === 'series' ? 'series' : 'movie',
        subId,
        {
          filename: activePlayback.currentStream.rawTitle,
          preferredLanguages: preferredSubLangs,
        },
      );
      setExternalSubs(subs);
      setExternalSubSources(sources);
    } finally {
      setLoadingExternalSubs(false);
    }
  }, [activePlayback, addons, preferredSubLangs]);

  const handleClose = useCallback(() => {
    if (!activePlayback) return;
    const { posSec, durSec } = readCurrentPosAndDur();
    if (!activePlayback.isLive && activePlayback.mediaType !== 'wetube' && posSec > 2) {
      recordWatchProgress(
        {
          mediaId: activePlayback.mediaId,
          mediaType: activePlayback.mediaType,
          title: activePlayback.title,
          poster: activePlayback.poster,
          backdrop: activePlayback.backdrop,
          season: activePlayback.season,
          episode: activePlayback.episode,
          episodeTitle: activePlayback.episodeTitle,
          positionSec: posSec,
          durationSec: durSec,
          updatedAt: new Date().toISOString(),
        },
        { showStatus: activePlayback.showStatus, isSeriesFinale: activePlayback.isSeriesFinale },
      );
    }
    destroyPreloadVideo();
    if (moviActive) {
      destroyMoviPlayer();
      setMoviActive(false);
    }
    if (nativeMpvActive && getDesktopBridgeInfo()?.mpv?.available) {
      void getDesktopBridgeInfo()!.mpv!.stop();
      setNativeMpvActive(false);
    }
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    void stopActivePlayer();
    closePlayback();
  }, [
    activePlayback,
    nativeAndroid,
    nativeMpvActive,
    moviActive,
    recordWatchProgress,
    closePlayback,
    destroyPreloadVideo,
    readCurrentPosAndDur,
  ]);

  // Open an actor's TMDB profile while remembering the current film/player state so
  // pressing Back in the profile returns to the paused film at the same timestamp.
  const handleOpenActorProfileFromXRay = useCallback(
    (actorId: number, actorName?: string) => {
      if (!activePlayback || !Number.isFinite(actorId) || actorId <= 0) return;
      const { posSec, durSec } = readCurrentPosAndDur();
      const resumeSec = posSec > 1 ? posSec : activePlayback.initialPositionSec;
      // Pause the active engine without tearing down the player modal.
      if (moviActive) {
        pauseMoviPlayer();
      } else if (embeddedMpv && nativeMpvActive) {
        void getDesktopBridgeInfo()?.mpv?.pause?.();
      } else if (nativeAndroid) {
        void pauseActivePlayer(videoRef.current);
      } else if (videoRef.current && !videoRef.current.paused) {
        void pauseActivePlayer(videoRef.current);
      }
      setIsPaused(true);
      setControlsVisible(true);
      if (!activePlayback.isLive && activePlayback.mediaType !== 'wetube' && resumeSec > 2) {
        recordWatchProgress({
          mediaId: activePlayback.mediaId,
          mediaType: activePlayback.mediaType,
          title: activePlayback.title,
          poster: activePlayback.poster,
          backdrop: activePlayback.backdrop,
          season: activePlayback.season,
          episode: activePlayback.episode,
          episodeTitle: activePlayback.episodeTitle,
          positionSec: resumeSec,
          durationSec: durSec,
          updatedAt: new Date().toISOString(),
        });
      }
      startPlayback({
        ...activePlayback,
        initialPositionSec: resumeSec,
      });
      setShowXRay(false);
      setZoomPickMode(false);
      setZoomReticle(null);
      openActorProfile(actorId, actorName);
    },
    [
      activePlayback,
      embeddedMpv,
      nativeMpvActive,
      nativeAndroid,
      moviActive,
      openActorProfile,
      readCurrentPosAndDur,
      recordWatchProgress,
      startPlayback,
    ],
  );

  // Keyboard shortcuts (Space/K play/pause, Arrows seek/volume, M mute, F fullscreen, C captions, V versions, X x-ray, N next)
  useEffect(() => {
    if (!activePlayback) return;
    const step = playback.skipStepSec ?? 10;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      switch (e.key) {
        case ' ':
        case 'k':
        case 'K':
          e.preventDefault();
          togglePlayPause();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          seekBy(-step);
          break;
        case 'ArrowRight':
          e.preventDefault();
          seekBy(step);
          break;
        case 'ArrowUp':
          e.preventDefault();
          setPlayerAudio(Math.min(1, playerVolume + 0.1), false);
          break;
        case 'ArrowDown':
          e.preventDefault();
          setPlayerAudio(Math.max(0, playerVolume - 0.1), playerVolume - 0.1 <= 0);
          break;
        case 'm':
        case 'M':
          setPlayerAudio(playerVolume, !playerMuted);
          break;
        case 'f':
        case 'F':
          toggleFullscreen();
          break;
        case 'c':
        case 'C':
          setShowSubtitlesDrawer((v) => !v);
          setShowVersions(false);
          setShowEpisodesDrawer(false);
          break;
        case 'v':
        case 'V':
          setShowVersions((v) => !v);
          setShowSubtitlesDrawer(false);
          setShowEpisodesDrawer(false);
          break;
        case 'x':
        case 'X':
          if (supportsXRay) {
            if (showXRay) setShowXRay(false);
            else void runXRayAnalysis(posRef.current.currentTime);
          }
          break;
        case 'n':
        case 'N':
          if (nextEpisode) void handlePlayEpisode(nextEpisode.idx);
          break;
        case 'Escape':
          if (zoomPickMode) {
            setZoomPickMode(false);
          } else if (showXRay) {
            setShowXRay(false);
          } else if (showVersions || showSubtitlesDrawer || showEpisodesDrawer) {
            setShowVersions(false);
            setShowSubtitlesDrawer(false);
            setShowEpisodesDrawer(false);
          } else if (upNextFloatingVisible) {
            setUpNextFloatingVisible(false);
            setUpNextAutoHidden(true);
          } else if (controlsVisible && !isPaused && !playbackError) {
            setControlsVisible(false);
          } else {
            handleClose();
          }
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activePlayback,
    playback.skipStepSec,
    togglePlayPause,
    toggleFullscreen,
    seekBy,
    setPlayerAudio,
    playerVolume,
    playerMuted,
    supportsXRay,
    showXRay,
    runXRayAnalysis,
    nextEpisode,
    handlePlayEpisode,
    showVersions,
    showSubtitlesDrawer,
    showEpisodesDrawer,
    showXRay,
    upNextFloatingVisible,
    controlsVisible,
    isPaused,
    playbackError,
    zoomPickMode,
    handleClose,
  ]);

  const endTimeVisible =
    controlsVisible ||
    isPaused ||
    isScrubbing ||
    hoverSec !== null ||
    showVersions ||
    showSubtitlesDrawer ||
    showEpisodesDrawer ||
    showXRay ||
    skipPreview !== null ||
    upNextFloatingVisible ||
    (nativeMpvActive && !embeddedMpv);

  useEffect(() => {
    if (!activePlayback || activePlayback.isLive || duration <= 0 || !endTimeVisible) return;
    setClockNowMs(Date.now());
    const id = window.setInterval(() => setClockNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activePlayback, duration, endTimeVisible]);

  const activeExternalTrack = externalSubs.find((s) => s.id === activeExternalSubId) ?? null;

  // Auto-load the selected external subtitle (e.g. SubSense) into Embedded MPV via Worker proxy
  // so gzipped/redirected SRT URLs load reliably without requiring a manual click.
  useEffect(() => {
    if (!activePlayback || !embeddedMpv || !nativeMpvActive || !activeExternalTrack || activeEmbeddedSubId) {
      return;
    }
    const loadKey = `${activePlayback.mediaId ?? ''}:${activeExternalTrack.id}:${activeExternalTrack.url}`;
    if (mpvLoadedSubKeyRef.current === loadKey) return;
    mpvLoadedSubKeyRef.current = loadKey;
    const mpv = getDesktopBridgeInfo()?.mpv;
    const proxiedUrl = buildVttSubtitleProxyUrl(activeExternalTrack.url, 0);
    void mpv?.addExternalSubtitle?.(proxiedUrl);
    if (subtitleOffsetSec !== 0) {
      void mpv?.setSubtitleDelay?.(subtitleOffsetSec);
    }
  }, [
    embeddedMpv,
    nativeMpvActive,
    activeExternalTrack,
    activeEmbeddedSubId,
    activePlayback?.mediaId,
    subtitleOffsetSec,
  ]);

  // Fetch & parse external subtitle cues for Movi WebCodecs (iOS Safari PWA & Web MKV playback)
  useEffect(() => {
    if (!activePlayback || !moviActive || !activeExternalTrack || activeEmbeddedSubId) {
      setMoviExtSubCues([]);
      return;
    }
    let cancelled = false;
    void fetch(buildVttSubtitleProxyUrl(activeExternalTrack.url, subtitleOffsetSec), {
      signal: AbortSignal.timeout(10_000),
    })
      .then((res) => (res.ok ? res.text() : ''))
      .then((vtt) => {
        if (cancelled) return;
        setMoviExtSubCues(vtt ? parseVttCues(vtt) : []);
      })
      .catch(() => {
        if (!cancelled) setMoviExtSubCues([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activePlayback, moviActive, activeExternalTrack, activeEmbeddedSubId, subtitleOffsetSec]);

  const activeMoviExtCue = useMemo(() => {
    if (!moviActive || activeEmbeddedSubId || moviExtSubCues.length === 0) return '';
    const cue = moviExtSubCues.find(
      (c) => c.startSec <= currentTime && c.endSec >= currentTime,
    );
    return cue?.text ?? '';
  }, [moviActive, activeEmbeddedSubId, moviExtSubCues, currentTime]);

  if (!activePlayback) return null;

  const handleSelectVersion = async (
    stream: ResolvedStream,
    opts?: { forceH264?: boolean; preservePosition?: boolean },
  ) => {
    const currentSec =
      nativeAndroid || moviActive || (embeddedMpv && nativeMpvActive)
        ? posRef.current.currentTime
        : getActivePlayerPositionSync(videoRef.current).positionSec;
    const isSameStream = stream.id === activePlayback.currentStream.id;
    let url = stream.url ?? '';
    if (!url && stream.infoHash && debrid.enabled && debrid.apiKey) {
      url = (await resolveDebridStream(debrid, stream)) ?? '';
    }
    if (!isSameStream && !opts?.forceH264) {
      resumePosOverrideRef.current = opts?.preservePosition === false ? 0 : currentSec;
    }
    switchPlaybackVersion(url && !stream.url ? { ...stream, url } : stream);
    setShowVersions(false);
    setCodecWarningDismissed(false);
    setRuntimeAudioSilent(false);
    setPlaybackError(null);
    setDroppedFramesBanner(false);
    if (!opts?.forceH264) {
      h264FallbackTriedRef.current = false;
    }
    if (!isSameStream && !opts?.forceH264) {
      return;
    }
    if (url) {
      activePlayableUrlRef.current = url;
      setPlayableStreamUrl(url);
      const resolvedLangName = resolvePreferredLanguage(
        playback.preferredAudioLang,
        getDeviceLocale(),
      );
      const preferredIsoLang =
        resolvedLangName !== 'Original' ? LANG_SHORT_CODES[resolvedLangName] : undefined;
      const desktopBridge = getDesktopBridgeInfo();
      if (embeddedMpv && desktopBridge?.mpv?.available) {
        const epTitle = activePlayback.episodeTitle
          ? `${activePlayback.title} - S${String(activePlayback.season ?? 1).padStart(2, '0')}E${String(activePlayback.episode ?? 1).padStart(2, '0')} - ${activePlayback.episodeTitle}`
          : activePlayback.title;
        setActiveTransmuxServerUrl(desktopBridge.transmuxUrl ?? '');
        const mpvRes = await desktopBridge.mpv.play({
          url,
          title: epTitle,
          startSec: opts?.preservePosition === false || activePlayback.isLive ? 0 : currentSec,
          audioLang: preferredIsoLang,
          volume: playerVolume,
          muted: playerMuted,
          speed: playbackSpeed,
          aspectMode,
        });
        if (mpvRes.ok) {
          setNativeMpvActive(true);
          setIsPaused(false);
        } else {
          setPlaybackError({ message: mpvRes.error || 'Native MPV failed to switch stream.' });
        }
        return;
      }
      if (isIos && !activePlayback.isLive && !iosBypassExternalOnce) {
        const chosenPlayer =
          playback.externalPlayer && playback.externalPlayer !== 'builtin'
            ? playback.externalPlayer
            : 'builtin';
        setIosExternalLaunched({
          appName: chosenPlayer !== 'builtin' ? chosenPlayer.toUpperCase() : '',
          deepLink: buildExternalPlayerUrl(
            chosenPlayer !== 'builtin' ? chosenPlayer : 'outplayer',
            url,
          ),
          rawUrl: url,
        });
        return;
      }
      let transmuxOpt: TransmuxPlayerOption | undefined;
      const configuredUrl = byok.transmuxServerUrl?.trim();
      const mode = playback.transmuxMode ?? 'auto';
      const needsBridge =
        Boolean(opts?.forceH264) ||
        mode === 'always' ||
        isLikelyBrowserSilentCodec(stream) ||
        /\.mkv(\?|$)/i.test(url) ||
        /\bmkv\b/i.test(stream.rawTitle);
      if (!nativeAndroid && !isIos && !activePlayback.isLive && mode !== 'off') {
        let serverUrl = configuredUrl;
        let kind = serverUrl ? transmuxKindCacheRef.current.get(serverUrl) : undefined;
        let supportsHls = false;
        if (!serverUrl) {
          const auto = await autoDetectTransmuxServer();
          if (auto) {
            serverUrl = auto.serverUrl;
            kind = auto.kind;
            supportsHls = Boolean(auto.hls);
            transmuxKindCacheRef.current.set(serverUrl, kind);
          }
        } else {
          const probe = await testTransmuxServer(serverUrl);
          if (probe.ok && probe.kind) {
            kind = probe.kind;
            supportsHls = Boolean(probe.hls);
            transmuxKindCacheRef.current.set(serverUrl, kind);
          }
        }
        if (serverUrl && kind && ((kind === 'citadel' && supportsHls) || needsBridge)) {
          const isHevc = /\b(hevc|h\.?265|x265)\b/i.test(
            `${stream.rawTitle} ${stream.badges.codec ?? ''}`,
          );
          transmuxOpt = {
            serverUrl,
            kind,
            audioIdx: 0,
            isHevc,
            vcodec: opts?.forceH264 ? 'h264' : 'copy',
            useHls: kind === 'citadel' ? supportsHls : false,
          };
        }
      }
      setTransmuxBridgeActive(Boolean(transmuxOpt));
      setActiveTransmuxServerUrl(
        transmuxOpt?.kind === 'citadel'
          ? transmuxOpt.serverUrl
          : getDesktopBridgeInfo()?.transmuxUrl ?? '',
      );
      await switchActiveSource(videoRef.current, url, {
        title: activePlayback.title,
        positionSec: opts?.preservePosition === false ? 0 : currentSec,
        isLive: Boolean(activePlayback.isLive),
        useCorsProxy: autoProxyWebStreams,
        volume: playerVolume,
        muted: playerMuted,
        playbackRate: playbackSpeed,
        aspectMode,
        preferredAudioLang: preferredIsoLang,
        transmux: transmuxOpt,
        onAutoplayBlocked: () => {
          setIsPaused(true);
          setControlsVisible(true);
        },
        onTransmuxError: (errMsg) => {
          if (/superseded/i.test(errMsg)) return;
          if (!h264FallbackTriedRef.current && !isIos) {
            void triggerCompatibilityH264Transcode();
            return;
          }
          setPlaybackError({ message: errMsg });
        },
        onTransmuxSessionReady: async (session) => {
          if (session.durationSec && session.durationSec > 0) {
            posRef.current.duration = session.durationSec;
            setDuration(session.durationSec);
          }
          if (session.encoder) {
            setActiveEncoderLabel(session.encoder);
          }
          const updated = await getPlayerTracks();
          setEmbeddedTracks(updated);
        },
      });
    }
  };

  const triggerCompatibilityH264Transcode = async () => {
    const url = activePlayableUrlRef.current || activePlayback.currentStream.url;
    if (!url || nativeAndroid || isIos) return;
    h264FallbackTriedRef.current = true;
    const auto = byok.transmuxServerUrl?.trim()
      ? { serverUrl: byok.transmuxServerUrl.trim(), kind: 'citadel' as const, hls: true }
      : await autoDetectTransmuxServer();
    if (!auto || auto.kind !== 'citadel') return;
    setPlaybackError(null);
    setDroppedFramesBanner(false);
    setStatusMessage('Switching to hardware H.264 compatibility mode...');
    setTimeout(() => setStatusMessage(null), 4000);
    const pos = getActivePlayerPositionSync(videoRef.current).positionSec;
    setTransmuxBridgeActive(true);
    setActiveTransmuxServerUrl(auto.serverUrl);
    await switchActiveSource(videoRef.current, url, {
      title: activePlayback.title,
      positionSec: pos,
      isLive: Boolean(activePlayback.isLive),
      useCorsProxy: false,
      volume: playerVolume,
      muted: playerMuted,
      playbackRate: playbackSpeed,
      transmux: {
        serverUrl: auto.serverUrl,
        kind: 'citadel',
        audioIdx: 0,
        vcodec: 'h264',
        useHls: auto.hls !== false,
      },
      onAutoplayBlocked: () => {
        setIsPaused(true);
        setControlsVisible(true);
      },
      onTransmuxError: (errMsg) => {
        if (/superseded/i.test(errMsg)) return;
        setPlaybackError({ message: errMsg });
      },
      onTransmuxSessionReady: async (session) => {
        if (session.durationSec && session.durationSec > 0) {
          posRef.current.duration = session.durationSec;
          setDuration(session.durationSec);
        }
        if (session.encoder) {
          setActiveEncoderLabel(session.encoder);
        }
        const updated = await getPlayerTracks();
        setEmbeddedTracks(updated);
      },
    });
  };

  const findNextUntriedIosStream = (): ResolvedStream | undefined => {
    if (!activePlayback) return undefined;
    const caps = detectBrowserAudioCapabilities();
    const deviceLocale = getDeviceLocale();
    const candidates = activePlayback.versions.filter((v) => {
      if (triedStreamIdsRef.current.has(v.id)) return false;
      const hay = `${v.url ?? ''} ${v.rawTitle} ${v.subtitle ?? ''}`;
      if (/\.(mkv|avi)(\?|$)/i.test(hay)) return false;
      if (/\b(dts|dts-?hd|truehd)\b/i.test(hay)) return false;
      return true;
    });
    candidates.sort(
      (a, b) =>
        scoreStreamForPlayback(b, { onWeb: true, isIos: true, caps, playback, deviceLocale }) -
        scoreStreamForPlayback(a, { onWeb: true, isIos: true, caps, playback, deviceLocale }),
    );
    return candidates[0];
  };

  const handleVideoElementError = async (el: HTMLVideoElement) => {
    if (nativeAndroid || !activePlayback) return;
    if (el.dataset.proxyRetryPending === '1') return;
    const srcNow = el.currentSrc || el.src || '';

    if (isIos) {
      if (iosFallbackCountRef.current < 3) {
        const nextIos = findNextUntriedIosStream();
        if (nextIos) {
          iosFallbackCountRef.current += 1;
          triedStreamIdsRef.current.add(nextIos.id);
          setStatusMessage('Switching to iOS Safari compatible MP4/HLS version...');
          setTimeout(() => setStatusMessage(null), 4000);
          await handleSelectVersion(nextIos);
          return;
        }
      }
      setPlaybackError({
        isIosMkv: true,
        message:
          'iOS Safari cannot play MKV / non-MP4 streams directly. Tap Infuse, Outplayer, or VLC below to play immediately, or pick an MP4/HLS version.',
      });
      return;
    }

    // On Desktop / local Transmux bridge, let playerBridge's /direct fallback run once first before escalating
    const bridge = getDesktopBridgeInfo();
    if ((transmuxBridgeActive || bridge) && !srcNow.includes('vcodec=h264')) {
      if (!transmuxBridgeActive && bridge && !srcNow.includes('/direct?url=')) {
        return;
      }
      if (!h264FallbackTriedRef.current) {
        await triggerCompatibilityH264Transcode();
        return;
      }
    }

    setPlaybackError({
      message:
        'This video stream failed to start in this player (unsupported codec or dead source URL). Try another version or open in VLC.',
    });
  };

  const handleEnableProxyAndRetryXRay = async () => {
    setAutoProxyWebStreams(true);
    const url = activePlayableUrlRef.current || activePlayback.currentStream.url;
    const pos = nativeAndroid ? posRef.current.currentTime : (videoRef.current?.currentTime ?? 0);
    if (url && !nativeAndroid) {
      setStatusMessage('Reloading stream via CORS proxy to scan paused frame...');
      const videoEl = videoRef.current;
      let resumed = false;
      const finishRetry = () => {
        if (resumed) return;
        resumed = true;
        if (videoEl) {
          videoEl.removeEventListener('seeked', finishRetry);
          videoEl.removeEventListener('loadeddata', finishRetry);
        }
        clearTimeout(fallbackTimer);
        setStatusMessage(null);
        void pauseActivePlayer(videoRef.current);
        void runXRayAnalysis(pos);
      };
      if (videoEl) {
        if (pos > 2) {
          videoEl.addEventListener('seeked', finishRetry, { once: true });
        } else {
          videoEl.addEventListener('loadeddata', finishRetry, { once: true });
        }
      }
      const fallbackTimer = setTimeout(finishRetry, 4000);
      await switchActiveSource(videoEl, url, {
        title: activePlayback.title,
        positionSec: pos,
        isLive: Boolean(activePlayback.isLive),
        useCorsProxy: true,
        forceCorsProxy: true,
        volume: playerVolume,
        muted: playerMuted,
        playbackRate: playbackSpeed,
      });
    }
  };

  const activeMoviOverlayCue = activeEmbeddedSubId ? moviSubtitleCue : activeMoviExtCue;
  const showBrowserAudioWarning =
    !nativeAndroid &&
    !embeddedMpv &&
    !nativeMpvActive &&
    !moviActive &&
    !moviBuffering &&
    !playbackError &&
    !iosExternalLaunched &&
    !transmuxBridgeActive &&
    !codecWarningDismissed &&
    playback.hideBrowserAudioWarning !== true &&
    !showXRay &&
    (runtimeAudioSilent || isLikelyBrowserSilentCodec(activePlayback.currentStream));

  const targetExternal =
    playback.externalPlayer && playback.externalPlayer !== 'builtin'
      ? playback.externalPlayer
      : 'vlc';
  const stepSec = playback.skipStepSec ?? 10;

  const cueFontSize =
    subtitleStyle.fontSize === 'xs'
      ? '0.82rem'
      : subtitleStyle.fontSize === 'sm'
        ? '0.95rem'
        : subtitleStyle.fontSize === 'lg'
          ? '1.35rem'
          : subtitleStyle.fontSize === 'xl'
            ? '1.65rem'
            : subtitleStyle.fontSize === 'xxl'
              ? '1.95rem'
              : '1.12rem';
  const cueFontFamily =
    subtitleStyle.fontFamily === 'rounded'
      ? 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif'
      : subtitleStyle.fontFamily === 'serif'
        ? 'Georgia, "Times New Roman", serif'
        : subtitleStyle.fontFamily === 'condensed'
          ? '"Arial Narrow", Impact, sans-serif'
          : subtitleStyle.fontFamily === 'mono'
            ? 'ui-monospace, SFMono-Regular, monospace'
            : 'system-ui, -apple-system, sans-serif';
  const cueBg = resolveSubtitleBgCss(subtitleStyle);
  const cueShadow =
    subtitleStyle.edgeStyle === 'none'
      ? 'none'
      : subtitleStyle.edgeStyle === 'outline'
        ? '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000'
        : '0 2px 6px rgba(0, 0, 0, 0.92)';

  const displayTitle = activePlayback.episodeTitle
    ? `${activePlayback.title} - S${String(activePlayback.season ?? 1).padStart(2, '0')}E${String(activePlayback.episode ?? 1).padStart(2, '0')} - ${activePlayback.episodeTitle}`
    : activePlayback.title;

  const objectFitClass =
    aspectMode === 'cover'
      ? 'object-cover'
      : aspectMode === 'fill'
        ? 'object-fill'
        : 'object-contain';

  const shouldShowHud =
    controlsVisible ||
    isPaused ||
    (nativeMpvActive && !embeddedMpv) ||
    Boolean(iosExternalLaunched) ||
    Boolean(playbackError) ||
    droppedFramesBanner ||
    showXRay ||
    showVersions ||
    showSubtitlesDrawer ||
    showEpisodesDrawer ||
    isScrubbing ||
    hoverSec !== null ||
    upNextFloatingVisible ||
    skipPreview !== null;

  return (
    <div
      ref={containerRef}
      onMouseMove={revealControls}
      onTouchStart={revealControls}
      className={`normandy-player fixed inset-0 z-50 flex flex-col ${nativeAndroid || embeddedMpv ? 'bg-transparent' : 'bg-black'} ${
        !shouldShowHud && !nativeAndroid && !embeddedMpv ? 'cursor-none' : ''
      }`}
    >
      <style>{`
        .normandy-player video::cue {
          color: ${subtitleStyle.textColor};
          font-size: ${cueFontSize};
          font-family: ${cueFontFamily};
          background-color: ${cueBg};
          text-shadow: ${cueShadow};
          line-height: 1.3;
          padding: 2px 8px;
        }
      `}</style>

      {/* Single Active Video Surface (fresh element per stream so Web Audio never silences a non-CORS source) */}
      <video
        key={`${activePlayback.mediaId}:${activePlayback.season ?? 0}:${activePlayback.episode ?? 0}:${activePlayback.currentStream.id}`}
        ref={videoRef}
        playsInline
        style={{ transform: 'translateZ(0)' }}
        onTimeUpdate={(e) => {
          const { positionSec, durationSec } = getActivePlayerPositionSync(e.currentTarget);
          if (Number.isFinite(durationSec) && durationSec > 0) {
            posRef.current.duration = durationSec;
          }
          if (isScrubbingRef.current || pendingSeekTargetRef.current !== null) return;
          if (
            Date.now() < seekHoldUntilRef.current &&
            Math.abs(positionSec - posRef.current.currentTime) > 3
          ) {
            return;
          }
          if (Date.now() < seekHoldUntilRef.current) {
            seekHoldUntilRef.current = 0;
          }
          posRef.current.currentTime = positionSec;
          const now = Date.now();
          if (now - lastUiTimeUpdateRef.current >= 500) {
            lastUiTimeUpdateRef.current = now;
            setCurrentTime(positionSec);
            if (Number.isFinite(durationSec) && durationSec > 0 && durationSec !== duration) {
              setDuration(durationSec);
            }
            if (activePlayback.isLive) {
              const win = getLiveWindowInfo(e.currentTarget);
              setLiveSeekable(win.isSeekable);
              setLiveBehindSec(win.isSeekable ? Math.round(win.behindLiveSec) : 0);
            }
          }
        }}
        onLoadedMetadata={(e) => {
          const { durationSec } = getActivePlayerPositionSync(e.currentTarget);
          const effectiveDur =
            Number.isFinite(durationSec) && durationSec > 0
              ? durationSec
              : Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0
                ? e.currentTarget.duration
                : 0;
          if (effectiveDur > 0) {
            posRef.current.duration = effectiveDur;
            setDuration(effectiveDur);
          }
          setPlaybackError(null);
        }}
        onPause={() => setIsPaused(true)}
        onPlay={(e) => {
          setIsPaused(false);
          setPlaybackError(null);
          setShowXRay(false);
          setZoomPickMode(false);
          setZoomReticle(null);
          syncWebAudioBoost(e.currentTarget);
        }}
        onError={(e) => {
          if (e.currentTarget.dataset.proxyRetryPending === '1') return;
          void handleVideoElementError(e.currentTarget);
        }}
        onEnded={() => {
          markCurrentEpisodeWatched();
          if (
            !activePlayback.isLive &&
            nextEpisode &&
            playback.autoPlayNextEpisode !== false &&
            !upNextDismissed
          ) {
            void handlePlayEpisode(nextEpisode.idx);
          }
        }}
        onClick={() => {
          revealControls();
          if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
          clickTimerRef.current = setTimeout(() => {
            clickTimerRef.current = null;
            togglePlayPause();
          }, 180);
        }}
        onDoubleClick={(e) => {
          e.preventDefault();
          if (clickTimerRef.current) {
            clearTimeout(clickTimerRef.current);
            clickTimerRef.current = null;
          }
          toggleFullscreen();
        }}
        className={
          nativeAndroid || nativeMpvActive || embeddedMpv || moviActive || iosExternalLaunched
            ? 'hidden'
            : `h-full w-full ${shouldShowHud ? 'cursor-pointer' : 'cursor-none'} ${objectFitClass}`
        }
      >
        {activeExternalTrack && (
          <track
            key={`${activeExternalTrack.id}:${subtitleOffsetSec}`}
            kind="subtitles"
            src={buildVttSubtitleProxyUrl(activeExternalTrack.url, subtitleOffsetSec)}
            label={activeExternalTrack.label}
            default
          />
        )}
      </video>

      {/* Movi WebCodecs + FFmpeg WASM Canvas Surface (Nuvio Web Engine for iOS PWA & Desktop Browsers) */}
      <canvas
        ref={moviCanvasRef}
        onClick={() => {
          revealControls();
          if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
          clickTimerRef.current = setTimeout(() => {
            clickTimerRef.current = null;
            togglePlayPause();
          }, 180);
        }}
        onDoubleClick={(e) => {
          e.preventDefault();
          if (clickTimerRef.current) {
            clearTimeout(clickTimerRef.current);
            clickTimerRef.current = null;
          }
          toggleFullscreen();
        }}
        className={
          moviActive && !iosExternalLaunched && !playbackError
            ? `h-full w-full ${shouldShowHud ? 'cursor-pointer' : 'cursor-none'} ${objectFitClass}`
            : 'hidden'
        }
      />

      {moviActive && activeMoviOverlayCue && (
        <div
          className={`pointer-events-none absolute bottom-28 left-1/2 z-20 max-w-[88vw] -translate-x-1/2 px-3 py-1 text-center font-semibold leading-snug ${
            subtitleStyle.backgroundOpacity === 'pill' ? 'rounded-full px-4' : 'rounded-lg'
          }`}
          style={{
            color: subtitleStyle.textColor,
            fontSize: cueFontSize,
            fontFamily: cueFontFamily,
            backgroundColor: cueBg,
            textShadow: cueShadow,
          }}
        >
          {activeMoviOverlayCue}
        </div>
      )}

      {(nativeAndroid || (embeddedMpv && !iosExternalLaunched && !playbackError)) && (
        <div
          onClick={() => {
            revealControls();
            if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
            clickTimerRef.current = setTimeout(() => {
              clickTimerRef.current = null;
              togglePlayPause();
            }, 180);
          }}
          onDoubleClick={(e) => {
            e.preventDefault();
            if (clickTimerRef.current) {
              clearTimeout(clickTimerRef.current);
              clickTimerRef.current = null;
            }
            if (embeddedMpv) toggleFullscreen();
          }}
          className={`flex-1 bg-transparent ${shouldShowHud || nativeAndroid ? 'cursor-pointer' : 'cursor-none'}`}
          aria-label="Toggle playback"
        />
      )}

      {((embeddedMpv && mpvBuffering) || (moviActive && moviBuffering)) && !isPaused && !playbackError && (
        <div className="pointer-events-none absolute left-1/2 top-20 z-30 -translate-x-1/2 rounded-full border border-white/15 bg-zinc-950/85 px-4 py-1.5 text-xs font-medium text-zinc-200 shadow-glass backdrop-blur-md">
          {moviActive ? 'Buffering WebCodecs stream...' : 'Buffering hardware stream...'}
        </div>
      )}

      {statusMessage && (
        <div className="absolute left-1/2 top-20 z-30 -translate-x-1/2 rounded-full bg-zinc-900/95 border border-white/15 px-4 py-2 text-xs text-zinc-100 shadow-glass">
          {statusMessage}
        </div>
      )}

      {/* Center Tap-to-Play / Unmute Overlay (unlocks iOS Safari playback gestures or resumes when paused) */}
      {(isPaused || (moviActive && moviAudioBlocked)) && !showXRay && !playbackError && !iosExternalLaunched && (!nativeMpvActive || embeddedMpv) && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3">
          <button
            type="button"
            data-focusable="true"
            onClick={(e) => {
              e.stopPropagation();
              revealControls();
              if (moviActive) {
                setMoviAudioBlocked(false);
                void resumeMoviPlayer({ muted: playerMuted });
              } else if (embeddedMpv && nativeMpvActive) {
                void getDesktopBridgeInfo()?.mpv?.resume?.();
              } else if (videoRef.current && !nativeAndroid) {
                void videoRef.current.play().catch(() => {});
              } else {
                void resumeActivePlayer(videoRef.current);
              }
              setIsPaused(false);
            }}
            aria-label={moviActive && moviAudioBlocked ? 'Tap to play with audio' : 'Play video'}
            className="pointer-events-auto flex h-20 w-20 items-center justify-center rounded-full border border-white/30 bg-black/75 text-white shadow-glass backdrop-blur-md transition hover:scale-105 hover:bg-white hover:text-black"
          >
            <Play className="ml-1 h-9 w-9 fill-current" />
          </button>
          {moviActive && moviAudioBlocked && (
            <span className="rounded-full border border-white/20 bg-black/80 px-3.5 py-1 text-xs font-semibold text-white shadow-glass">
              Tap to unmute &amp; play
            </span>
          )}
        </div>
      )}

      {/* Stremio Web Style Direct iOS External Player Launch Card (Synchronous Tap — Never Blocked by WebKit) */}
      {iosExternalLaunched && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/90 px-5 backdrop-blur-md">
          <div className="tv-glass w-full max-w-md rounded-3xl p-6 text-center shadow-glass">
            <div className="text-[11px] font-bold uppercase tracking-widest accent-text">
              iOS Native Playback (Stremio Web Flow)
            </div>
            <h3 className="mt-1.5 text-lg font-bold text-white">
              {iosExternalLaunched.appName
                ? `Tap to Play in ${iosExternalLaunched.appName}`
                : 'Choose Your iOS Player'}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-300">
              Apple WebKit blocks 4K MKV, HEVC Dolby Vision, and AC3/EAC3/Atmos inside Safari &amp; PWAs.
              Install free <span className="font-semibold text-white">Outplayer</span> or{' '}
              <span className="font-semibold text-white">VLC</span> from the App Store and tap below:
            </p>

            {iosExternalLaunched.appName ? (
              <div className="mt-5 space-y-3">
                <a
                  href={iosExternalLaunched.deepLink}
                  className="flex w-full items-center justify-center gap-2 rounded-full accent-bg px-5 py-3 text-sm font-bold shadow-pill"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Play in {iosExternalLaunched.appName}</span>
                </a>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {(
                    [
                      { id: 'outplayer', label: 'Outplayer (Free)' },
                      { id: 'vlc', label: 'VLC (Free)' },
                      { id: 'infuse', label: 'Infuse' },
                      { id: 'vidhub', label: 'VidHub' },
                    ] as const
                  ).map((p) => (
                    <a
                      key={p.id}
                      href={buildExternalPlayerUrl(p.id, iosExternalLaunched.rawUrl)}
                      onClick={() => setPlayback({ ...playback, externalPlayer: p.id })}
                      className="rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/20"
                    >
                      {p.label}
                    </a>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {(
                  [
                    { id: 'outplayer', label: 'Outplayer (Free)', primary: true },
                    { id: 'vlc', label: 'VLC (Free)', primary: false },
                    { id: 'infuse', label: 'Infuse', primary: false },
                    { id: 'vidhub', label: 'VidHub', primary: false },
                  ] as const
                ).map((p) => (
                  <a
                    key={p.id}
                    href={buildExternalPlayerUrl(p.id, iosExternalLaunched.rawUrl)}
                    onClick={() => setPlayback({ ...playback, externalPlayer: p.id })}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-bold transition ${
                      p.primary
                        ? 'accent-bg shadow-pill sm:col-span-2'
                        : 'bg-white/15 text-white hover:bg-white/25'
                    }`}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>{p.label}</span>
                  </a>
                ))}
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2 border-t border-white/10 pt-3">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(iosExternalLaunched.rawUrl);
                  setCopiedUrl(true);
                  setTimeout(() => setCopiedUrl(false), 1800);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/20"
              >
                <Copy className="h-3 w-3" />
                <span>{copiedUrl ? 'Copied' : 'Copy Stream URL'}</span>
              </button>
              {activePlayback.versions.length > 1 && (
                <button
                  type="button"
                  onClick={() => setShowVersions(true)}
                  className="rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/20"
                >
                  Switch Version
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setIosExternalLaunched(null);
                  setIosBypassExternalOnce(true);
                }}
                className="rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-zinc-300 hover:bg-white/20"
              >
                {isMoviWebCodecsSupported()
                  ? 'Play In-App (Movi WebCodecs)'
                  : 'Try Safari Built-In (MP4 Only)'}
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-zinc-300 hover:bg-white/20"
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Standalone Two-Window Native MPV Status Card (legacy Electron bridge only) */}
      {nativeMpvActive && !embeddedMpv && !showXRay && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-gradient-to-b from-black/80 via-zinc-950/85 to-black/90 px-6">
          <div className="tv-glass w-full max-w-lg rounded-3xl p-6 text-center shadow-glass">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Native MPV Hardware Engine · GPU 4K HDR/DV</span>
            </div>
            <h3 className="mt-3 text-lg font-bold text-white">{displayTitle}</h3>
            <p className="mt-1 font-mono text-xs text-zinc-400">
              {formatTime(currentTime)} / {duration > 0 ? formatTime(duration) : '--:--'}
              {isPaused ? ' · Paused' : ' · Playing'}
              {!activePlayback.isLive &&
                duration > 0 &&
                (() => {
                  const mpvEndsAt = formatPlaybackEndTime(
                    currentTime,
                    duration,
                    playbackSpeed,
                    clockNowMs,
                    appearance.clockFormat === '24h' ? '24h' : '12h',
                  );
                  return mpvEndsAt ? ` · Ends at ${mpvEndsAt}` : '';
                })()}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {supportsXRay && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => void runXRayAnalysis(posRef.current.currentTime)}
                  className="inline-flex items-center gap-1.5 rounded-full accent-bg px-4 py-2 text-xs font-bold shadow-pill"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>X-Ray Scan MPV Frame</span>
                </button>
              )}
              {activePlayback.versions.length > 1 && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setShowVersions(true)}
                  className="rounded-full bg-white/15 px-4 py-2 text-xs font-semibold text-white hover:bg-white/25"
                >
                  Switch Version
                </button>
              )}
              <button
                type="button"
                data-focusable="true"
                onClick={handleClose}
                className="rounded-full bg-rose-500/20 border border-rose-400/30 px-4 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/30"
              >
                Stop &amp; Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dropped-Frame Watchdog Banner */}
      {droppedFramesBanner && !playbackError && !showXRay && (
        <div className="absolute left-1/2 top-20 z-30 flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center gap-2.5 rounded-2xl border border-amber-400/35 bg-zinc-950/95 px-4 py-2.5 text-xs text-amber-200 shadow-glass backdrop-blur-md">
          <span>Frames are dropping on this stream. Switch to a smoother MP4/1080p version?</span>
          {(getDesktopBridgeInfo() || byok.transmuxServerUrl?.trim()) && !h264FallbackTriedRef.current && (
            <button
              type="button"
              data-focusable="true"
              onClick={() => void triggerCompatibilityH264Transcode()}
              className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold text-white hover:bg-white/25"
            >
              Try H.264 Bridge
            </button>
          )}
          {activePlayback.versions.length > 1 && (
            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                setShowVersions(true);
                setShowSubtitlesDrawer(false);
                setShowEpisodesDrawer(false);
              }}
              className="rounded-full accent-bg px-3 py-1 text-[11px] font-bold"
            >
              Switch Version
            </button>
          )}
          <button
            type="button"
            onClick={() => setDroppedFramesBanner(false)}
            className="text-zinc-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Playback Error / iOS MKV External Player Recovery Card */}
      {playbackError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 px-6 backdrop-blur-sm">
          <div className="tv-glass w-full max-w-lg rounded-3xl p-6 text-center shadow-glass">
            <h3 className="text-lg font-bold text-white">
              {playbackError.isIosMkv ? 'Open in iOS Video Player' : 'Playback Could Not Start'}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-300">{playbackError.message}</p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {isIos && (playableStreamUrl || activePlayback.currentStream.url) && (
                <>
                  <a
                    href={buildExternalPlayerUrl(
                      'infuse',
                      playableStreamUrl || activePlayback.currentStream.url!,
                    )}
                    className="inline-flex items-center gap-1.5 rounded-full accent-bg px-4 py-2 text-xs font-bold shadow-pill"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open in Infuse</span>
                  </a>
                  <a
                    href={buildExternalPlayerUrl(
                      'outplayer',
                      playableStreamUrl || activePlayback.currentStream.url!,
                    )}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-xs font-bold text-white hover:bg-white/25"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open in Outplayer</span>
                  </a>
                  <a
                    href={buildExternalPlayerUrl(
                      'vidhub',
                      playableStreamUrl || activePlayback.currentStream.url!,
                    )}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-xs font-bold text-white hover:bg-white/25"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open in VidHub</span>
                  </a>
                </>
              )}
              {(playableStreamUrl || activePlayback.currentStream.url) && (
                <a
                  href={buildExternalPlayerUrl(
                    'vlc',
                    playableStreamUrl || activePlayback.currentStream.url!,
                  )}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-xs font-bold text-white hover:bg-white/25"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open in VLC</span>
                </a>
              )}
              {isIos && (playableStreamUrl || activePlayback.currentStream.url) && (
                <div className="w-full pt-2 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const rawUrl = playableStreamUrl || activePlayback.currentStream.url!;
                      setPlayback({ ...playback, externalPlayer: 'outplayer' });
                      window.location.href = buildExternalPlayerUrl('outplayer', rawUrl);
                    }}
                    className="rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/20"
                  >
                    Always Open iOS Streams in Outplayer (Free)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const rawUrl = playableStreamUrl || activePlayback.currentStream.url!;
                      setPlayback({ ...playback, externalPlayer: 'infuse' });
                      window.location.href = buildExternalPlayerUrl('infuse', rawUrl);
                    }}
                    className="rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/20"
                  >
                    Always Open iOS Streams in Infuse
                  </button>
                </div>
              )}
              {!isIos &&
                (getDesktopBridgeInfo() || byok.transmuxServerUrl?.trim()) &&
                !h264FallbackTriedRef.current && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => void triggerCompatibilityH264Transcode()}
                    className="rounded-full accent-bg px-4 py-2 text-xs font-bold shadow-pill"
                  >
                    Try Compatibility Transcode
                  </button>
                )}
              {activePlayback.versions.length > 1 && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    setShowVersions(true);
                    setShowSubtitlesDrawer(false);
                    setShowEpisodesDrawer(false);
                  }}
                  className="rounded-full bg-white/15 px-4 py-2 text-xs font-bold text-white hover:bg-white/25"
                >
                  Switch Version
                </button>
              )}
              {(playableStreamUrl || activePlayback.currentStream.url) && (
                <button
                  type="button"
                  onClick={() => {
                    const url = playableStreamUrl || activePlayback.currentStream.url!;
                    void navigator.clipboard?.writeText(url);
                    setCopiedUrl(true);
                    setTimeout(() => setCopiedUrl(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/20"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{copiedUrl ? 'Copied' : 'Copy URL'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showBrowserAudioWarning && (
        <div className="absolute left-1/2 top-20 z-30 flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center gap-2.5 rounded-2xl border border-amber-400/35 bg-zinc-950/95 px-4 py-2.5 text-xs text-amber-200 shadow-glass backdrop-blur-md">
          <span>
            {runtimeAudioSilent
              ? 'No browser audio decoded for this file (likely Dolby AC3/EAC3/DTS).'
              : 'MKV / Dolby (AC3/EAC3/DTS) audio is often silent in web browsers.'}
          </span>
          {activePlayback.versions.length > 1 && (
            <button
              data-focusable="true"
              onClick={() => {
                setShowVersions(true);
                setShowSubtitlesDrawer(false);
                setShowEpisodesDrawer(false);
              }}
              className="rounded-full accent-bg px-3 py-1 text-[11px] font-bold"
            >
              Switch Version
            </button>
          )}
          {activePlayback.currentStream.url && (
            <>
              <a
                href={buildExternalPlayerUrl(targetExternal, activePlayback.currentStream.url)}
                className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold text-white hover:bg-white/25"
              >
                <ExternalLink className="h-3 w-3" />
                <span>Open in {targetExternal.toUpperCase()}</span>
              </a>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(activePlayback.currentStream.url!);
                  setCopiedUrl(true);
                  setTimeout(() => setCopiedUrl(false), 1800);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/20"
              >
                <Copy className="h-3 w-3" />
                <span>{copiedUrl ? 'Copied' : 'Copy URL'}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setPlayback({ ...playback, hideBrowserAudioWarning: true });
              setCodecWarningDismissed(true);
            }}
            className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/20 hover:text-white"
          >
            Don&apos;t show again
          </button>
          <button
            onClick={() => setCodecWarningDismissed(true)}
            className="text-zinc-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Movi Software-Decode FPS Warning Banner on Desktop Web */}
      {moviActive &&
        moviSoftwareDecode?.software &&
        !isIos &&
        !swDecodeBannerDismissed &&
        !playbackError &&
        !showXRay && (
          <div className="absolute left-1/2 top-20 z-30 flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center gap-2.5 rounded-2xl border border-amber-400/35 bg-zinc-950/95 px-4 py-2.5 text-xs text-amber-200 shadow-glass backdrop-blur-md">
            <span>
              Browser fell back to CPU software decode for this stream (can drop frames at 4K). Use{' '}
              <span className="font-semibold text-white">Citadel TV Desktop (MPV D3D11)</span> or switch
              to an H.264/1080p stream for smooth 60fps.
            </span>
            {activePlayback.versions.length > 1 &&
              (() => {
                const caps = detectBrowserAudioCapabilities();
                const locale = getDeviceLocale();
                const smoothH264 = activePlayback.versions
                  .filter((v) => {
                    if (v.id === activePlayback.currentStream.id) return false;
                    const txt = `${v.rawTitle} ${v.cleanTitle} ${v.badges.codec ?? ''} ${v.badges.resolution ?? ''}`;
                    const isH264 = /\b(x264|h\.?264|avc)\b/i.test(txt);
                    const is4k = /4k|2160/i.test(v.badges.resolution ?? txt);
                    const isHevc = /\b(x265|h\.?265|hevc|dv|dovi|av1)\b/i.test(txt);
                    return (isH264 || !isHevc) && !is4k;
                  })
                  .sort(
                    (a, b) =>
                      scoreStreamForPlayback(b, {
                        onWeb: true,
                        caps,
                        playback: { ...playback, maxQuality: '1080p' },
                        deviceLocale: locale,
                      }) -
                      scoreStreamForPlayback(a, {
                        onWeb: true,
                        caps,
                        playback: { ...playback, maxQuality: '1080p' },
                        deviceLocale: locale,
                      }),
                  )[0];
                if (!smoothH264) return null;
                return (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => void handleSelectVersion(smoothH264)}
                    className="rounded-full accent-bg px-3 py-1 text-[11px] font-bold"
                  >
                    Switch to Smooth H.264/1080p
                  </button>
                );
              })()}
            {activePlayback.versions.length > 1 && (
              <button
                type="button"
                data-focusable="true"
                onClick={() => {
                  setShowVersions(true);
                  setShowSubtitlesDrawer(false);
                  setShowEpisodesDrawer(false);
                }}
                className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold text-white hover:bg-white/25"
              >
                Versions ({activePlayback.versions.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setSwDecodeBannerDismissed(true)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

      {/* Interactive Click-to-Zoom Person Target Layer */}
      {supportsXRay && showXRay && zoomPickMode && !nativeAndroid && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            const v = videoRef.current;
            if (!v || v.videoWidth === 0 || v.videoHeight === 0) return;
            const rect = v.getBoundingClientRect();
            const clientX = e.clientX - rect.left;
            const clientY = e.clientY - rect.top;
            let normX = clientX / Math.max(1, rect.width);
            let normY = clientY / Math.max(1, rect.height);
            if (aspectMode === 'contain' || aspectMode === 'cover') {
              const videoRatio = v.videoWidth / v.videoHeight;
              const boxRatio = rect.width / Math.max(1, rect.height);
              let drawW = rect.width;
              let drawH = rect.height;
              if (aspectMode === 'contain' ? boxRatio > videoRatio : boxRatio < videoRatio) {
                drawW = rect.height * videoRatio;
              } else {
                drawH = rect.width / videoRatio;
              }
              const offsetX = (rect.width - drawW) / 2;
              const offsetY = (rect.height - drawH) / 2;
              normX = (clientX - offsetX) / Math.max(1, drawW);
              normY = (clientY - offsetY) / Math.max(1, drawH);
            }
            normX = Math.max(0, Math.min(1, normX));
            normY = Math.max(0, Math.min(1, normY));
            const xPct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
            const yPct = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
            setZoomReticle({ xPct, yPct });
            setZoomPickMode(false);
            const scanSec = posRef.current.currentTime || getActivePlayerPositionSync(v).positionSec;
            void runXRayAnalysis(scanSec, {
              crop: { x: normX, y: normY },
              forceRescan: true,
            });
          }}
          className="absolute inset-0 z-[15] cursor-crosshair bg-black/15"
          aria-label="Click person to zoom and scan"
        />
      )}

      {zoomReticle && xrayLoading && (
        <div
          style={{ left: `${zoomReticle.xPct}%`, top: `${zoomReticle.yPct}%` }}
          className="pointer-events-none absolute z-[18] h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/90 bg-white/10 shadow-glass animate-pulse"
        />
      )}

      {/* Local Face ID / Vision LLM X-Ray Pause Overlay (NEVER mounted for Sports / Live TV) */}
      {supportsXRay && showXRay && (
        <XRayOverlay
          title={displayTitle}
          badges={activePlayback.currentStream.badges}
          xrayData={xrayData}
          loading={xrayLoading}
          frameTainted={frameTainted}
          zoomPickMode={zoomPickMode}
          canZoomPick={!nativeAndroid}
          castList={
            creditsCacheRef.current.get(`${activePlayback.mediaType}:${activePlayback.mediaId}`) ??
            activePlayback.cast
          }
          canTryVisionAi={
            (playback.xrayEngine ?? 'hybrid_face_id') !== 'face_id_only' &&
            xrayData?.provider === 'face-id'
          }
          onTryVisionAi={() =>
            void runXRayAnalysis(posRef.current.currentTime, {
              forceRescan: true,
              forceEngine: 'vision_llm',
            })
          }
          onToggleZoomPick={() => setZoomPickMode((z) => !z)}
          onEnableProxyAndRetry={handleEnableProxyAndRetryXRay}
          onOpenActorProfile={handleOpenActorProfileFromXRay}
        />
      )}

      {/* SponsorBlock Auto-Skip Toast */}
      {sponsorToast && (
        <div className="pointer-events-none absolute left-1/2 top-20 z-30 -translate-x-1/2 rounded-full border border-emerald-400/40 bg-emerald-950/90 px-4 py-1.5 text-xs font-bold text-emerald-200 shadow-lg backdrop-blur-md">
          ✓ {sponsorToast}
        </div>
      )}

      {/* Accurate IntroDB Floating Skip Pill (auto-hides after 12s & stays in playback controls row) */}
      {floatingSkipVisible && eligibleSkipAction && (
        <div className="tv-glass absolute bottom-28 right-6 z-30 flex items-center gap-1.5 rounded-full border border-white/25 bg-zinc-950/90 p-1.5 shadow-glass backdrop-blur-md">
          <button
            data-focusable="true"
            onClick={eligibleSkipAction.onAction}
            className="inline-flex items-center gap-1.5 rounded-full accent-bg px-4 py-2 text-xs font-bold shadow-pill transition hover:scale-[1.02]"
          >
            <FastForward className="h-3.5 w-3.5" />
            <span>{eligibleSkipAction.label}</span>
          </button>
          <button
            type="button"
            data-focusable="true"
            onClick={() =>
              setHiddenFloatingSkipKeys((prev) =>
                prev.includes(eligibleSkipAction.key) ? prev : [...prev, eligibleSkipAction.key],
              )
            }
            aria-label="Hide skip prompt"
            className="rounded-full p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Up Next Floating Card (pops up at credits, auto-hides after 12s into the playback controls row) */}
      {upNextFloatingVisible && nextEpisode && (
        <div className="tv-glass absolute bottom-28 right-6 z-30 w-80 rounded-2xl p-4 shadow-glass">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-widest accent-text">
              Up Next
            </span>
            {nextEpisodePreloaded && (
              <span className="rounded-full border border-emerald-400/30 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                Ready · Preloaded
              </span>
            )}
          </div>
          <div className="mt-1 text-sm font-bold text-white truncate">
            S{String(nextEpisode.ep.season ?? 1).padStart(2, '0')}E
            {String(nextEpisode.ep.episode ?? nextEpisode.idx + 1).padStart(2, '0')} ·{' '}
            {nextEpisode.ep.title}
          </div>
          {nextEpisode.ep.overview && (
            <p className="mt-1 line-clamp-2 text-[11px] text-zinc-400">
              {nextEpisode.ep.overview}
            </p>
          )}
          <div className="mt-3 flex items-center gap-2">
            <button
              data-focusable="true"
              disabled={loadingNextEp}
              onClick={() => void handlePlayEpisode(nextEpisode.idx)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl accent-bg py-2 text-xs font-bold"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>
                {loadingNextEp
                  ? 'Loading...'
                  : segments?.outro && currentTime >= segments.outro.startSec
                    ? 'Skip Credits · Play Next'
                    : 'Play Next Now'}
              </span>
            </button>
            <button
              data-focusable="true"
              onClick={() => {
                setUpNextFloatingVisible(false);
                setUpNextAutoHidden(true);
              }}
              className="rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/20"
            >
              Hide
            </button>
          </div>
        </div>
      )}

      {/* Right-Side "Other Versions" Drawer */}
      <OtherVersionsDrawer
        open={showVersions}
        versions={activePlayback.versions}
        currentStreamId={activePlayback.currentStream.id}
        externalPlayer={playback.externalPlayer}
        preferredLanguages={preferredAudioLangs}
        onlyShowPreferredLanguages={Boolean(playback.onlyShowPreferredAudioLanguages)}
        onSelectVersion={handleSelectVersion}
        onClose={() => setShowVersions(false)}
      />

      {/* Right-Side In-Player Episodes Drawer */}
      {showEpisodesDrawer && episodesList.length > 0 && (
        <div className="tv-glass absolute bottom-24 right-4 top-20 z-30 flex w-80 max-w-[90vw] flex-col rounded-3xl p-4 shadow-glass sm:right-6">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <ListVideo className="h-4 w-4 accent-text" />
              <span>Episodes ({episodesList.length})</span>
            </div>
            <button
              data-focusable="true"
              onClick={() => setShowEpisodesDrawer(false)}
              className="rounded-full bg-white/10 p-1.5 text-zinc-300 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex-1 space-y-2 overflow-y-auto pr-1 text-xs">
            {episodesList.map((ep, idx) => {
              const isCurrent = idx === currentEpisodeIndex;
              return (
                <button
                  key={ep.id || idx}
                  data-focusable="true"
                  onClick={() => void handlePlayEpisode(idx)}
                  className={`flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition ${
                    isCurrent
                      ? 'border-white bg-white/15'
                      : 'border-white/10 bg-zinc-900/60 hover:bg-white/10'
                  }`}
                >
                  {ep.thumbnail ? (
                    <img
                      src={ep.thumbnail}
                      alt={ep.title}
                      className="h-11 w-18 shrink-0 rounded-lg object-cover bg-zinc-800"
                    />
                  ) : (
                    <div className="flex h-11 w-16 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-[10px] font-bold text-zinc-400">
                      S{String(ep.season ?? 1).padStart(2, '0')}E{String(ep.episode ?? idx + 1).padStart(2, '0')}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-semibold text-zinc-400">
                      S{String(ep.season ?? 1).padStart(2, '0')}E{String(ep.episode ?? idx + 1).padStart(2, '0')}
                    </div>
                    <div className="truncate font-semibold text-white">{ep.title}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Right-Side Subtitles & Audio Tracks Drawer */}
      {showSubtitlesDrawer && (
        <div className="tv-glass absolute bottom-24 right-4 top-20 z-30 flex w-80 max-w-[90vw] flex-col rounded-3xl p-4 shadow-glass sm:right-6">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Subtitles className="h-4 w-4 accent-text" />
              <span>Audio &amp; Subtitles</span>
            </div>
            <button
              data-focusable="true"
              onClick={() => setShowSubtitlesDrawer(false)}
              className="rounded-full bg-white/10 p-1.5 text-zinc-300 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Tabs keep the drawer short: one job per pane instead of one long scroll. */}
          <div className="mb-3 grid grid-cols-3 gap-1 rounded-xl bg-black/50 p-1">
            {(
              [
                {
                  id: 'subtitles' as const,
                  label: 'Subtitles',
                  count: visibleExternalSubs.length + visibleEmbeddedSubs.length,
                },
                { id: 'audio' as const, label: 'Audio', count: visibleEmbeddedAudio.length },
                { id: 'style' as const, label: 'Style', count: null },
              ]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-focusable="true"
                onClick={() => setTrackDrawerTab(tab.id)}
                className={`rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                  trackDrawerTab === tab.id
                    ? 'bg-white text-black'
                    : 'text-zinc-400 hover:bg-white/10 hover:text-white'
                }`}
              >
                {tab.label}
                {tab.count !== null && (
                  <span
                    className={`ml-1 rounded-full px-1 text-[9px] ${
                      trackDrawerTab === tab.id ? 'bg-black/15' : 'bg-white/10'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto pr-1 text-xs">
            {trackDrawerTab === 'style' && (
            <div className="rounded-2xl border border-white/10 bg-black/40 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Auto-Enable Subs
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSubtitleStyle({ ...subtitleStyle, autoEnable: subtitleStyle.autoEnable === false })
                  }
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                    subtitleStyle.autoEnable !== false ? 'accent-bg' : 'bg-white/10 text-zinc-400'
                  }`}
                >
                  {subtitleStyle.autoEnable !== false ? 'ON' : 'OFF'}
                </button>
              </div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Subtitle Size
              </div>
              <div className="flex gap-1.5">
                {(['xs', 'sm', 'md', 'lg', 'xl', 'xxl'] as const).map((sz) => (
                  <button
                    key={sz}
                    onClick={() => setSubtitleStyle({ ...subtitleStyle, fontSize: sz })}
                    className={`flex-1 rounded-lg py-1 font-bold uppercase ${
                      subtitleStyle.fontSize === sz
                        ? 'accent-bg'
                        : 'bg-white/10 text-zinc-300'
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1 pt-0.5">
                {(['sans', 'rounded', 'serif', 'condensed', 'mono'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setSubtitleStyle({ ...subtitleStyle, fontFamily: f })}
                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold capitalize ${
                      (subtitleStyle.fontFamily ?? 'sans') === f
                        ? 'accent-bg'
                        : 'bg-white/10 text-zinc-300'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Sync Offset
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSubtitleOffsetSec((v) => {
                        const next = Math.max(-5, Math.round((v - 0.25) * 100) / 100);
                        if (moviActive) {
                          setMoviSubtitleDelay(next);
                        } else if (embeddedMpv && nativeMpvActive) {
                          void getDesktopBridgeInfo()?.mpv?.setSubtitleDelay?.(next);
                        }
                        return next;
                      })
                    }
                    className="rounded-md bg-white/10 px-2 py-0.5 font-bold text-white hover:bg-white/20"
                  >
                    -0.25s
                  </button>
                  <span className="w-12 text-center font-mono text-[11px] text-white">
                    {subtitleOffsetSec > 0 ? `+${subtitleOffsetSec}s` : `${subtitleOffsetSec}s`}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSubtitleOffsetSec((v) => {
                        const next = Math.min(5, Math.round((v + 0.25) * 100) / 100);
                        if (moviActive) {
                          setMoviSubtitleDelay(next);
                        } else if (embeddedMpv && nativeMpvActive) {
                          void getDesktopBridgeInfo()?.mpv?.setSubtitleDelay?.(next);
                        }
                        return next;
                      })
                    }
                    className="rounded-md bg-white/10 px-2 py-0.5 font-bold text-white hover:bg-white/20"
                  >
                    +0.25s
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-white/10 pt-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Text Color
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { value: '#ffffff' as const, label: 'White', swatch: 'bg-white' },
                      { value: '#fde047' as const, label: 'Yellow', swatch: 'bg-yellow-300' },
                      { value: '#fbbf24' as const, label: 'Amber', swatch: 'bg-amber-400' },
                      { value: '#67e8f9' as const, label: 'Cyan', swatch: 'bg-cyan-300' },
                      { value: '#86efac' as const, label: 'Mint', swatch: 'bg-green-300' },
                      { value: '#f9a8d4' as const, label: 'Rose', swatch: 'bg-pink-300' },
                      { value: '#d4d4d8' as const, label: 'Silver', swatch: 'bg-zinc-300' },
                    ]
                  ).map((color) => (
                    <button
                      key={color.value}
                      type="button"
                      title={color.label}
                      onClick={() =>
                        setSubtitleStyle({ ...subtitleStyle, textColor: color.value })
                      }
                      className={`h-6 w-6 rounded-full ${color.swatch} ${
                        subtitleStyle.textColor === color.value
                          ? 'ring-2 ring-white ring-offset-1 ring-offset-black'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Background
                </span>
                <div className="flex gap-1">
                  {(['none', 'semi', 'pill', 'solid'] as const).map((bg) => (
                    <button
                      key={bg}
                      type="button"
                      onClick={() =>
                        setSubtitleStyle({
                          ...subtitleStyle,
                          backgroundOpacity: bg,
                          backgroundOpacityPct: defaultOpacityPctForStyle(bg),
                        })
                      }
                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                        subtitleStyle.backgroundOpacity === bg
                          ? 'accent-bg'
                          : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {bg}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5 border-t border-white/10 pt-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold uppercase tracking-wider text-zinc-400">
                    Bg Opacity
                  </span>
                  <span className="font-mono font-bold text-white">
                    {resolveSubtitleBgOpacityPct(subtitleStyle)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={resolveSubtitleBgOpacityPct(subtitleStyle)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setSubtitleStyle({
                      ...subtitleStyle,
                      backgroundOpacityPct: val,
                      backgroundOpacity:
                        val === 0
                          ? 'none'
                          : subtitleStyle.backgroundOpacity === 'none'
                            ? 'semi'
                            : subtitleStyle.backgroundOpacity,
                    });
                  }}
                  aria-label="Subtitle background opacity"
                  className="h-1.5 w-full cursor-pointer accent-white"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Bg Color
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {SUBTITLE_BG_COLOR_PRESETS.map((bgc) => {
                    const active = (subtitleStyle.backgroundColor ?? '#000000').toLowerCase() === bgc.hex.toLowerCase();
                    return (
                      <button
                        key={bgc.hex}
                        type="button"
                        title={bgc.label}
                        aria-label={`Subtitle background ${bgc.label}`}
                        onClick={() =>
                          setSubtitleStyle({
                            ...subtitleStyle,
                            backgroundColor: bgc.hex,
                            ...(resolveSubtitleBgOpacityPct(subtitleStyle) === 0
                              ? { backgroundOpacity: 'semi', backgroundOpacityPct: 62 }
                              : {}),
                          })
                        }
                        style={{ backgroundColor: bgc.hex }}
                        className={`h-5 w-5 rounded-full border border-white/25 ${
                          active ? 'ring-2 ring-white ring-offset-1 ring-offset-black' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  <label
                    title="Custom background color"
                    className="inline-flex h-5 cursor-pointer items-center gap-1 rounded-full border border-white/20 bg-white/10 px-1.5 text-[9px] font-bold text-zinc-200 hover:bg-white/20"
                  >
                    <span>Custom</span>
                    <input
                      type="color"
                      value={/^#[0-9a-fA-F]{6}$/.test(subtitleStyle.backgroundColor ?? '') ? subtitleStyle.backgroundColor! : '#000000'}
                      onChange={(e) =>
                        setSubtitleStyle({
                          ...subtitleStyle,
                          backgroundColor: e.target.value,
                          ...(resolveSubtitleBgOpacityPct(subtitleStyle) === 0
                            ? { backgroundOpacity: 'semi', backgroundOpacityPct: 62 }
                            : {}),
                        })
                      }
                      aria-label="Custom subtitle background color"
                      className="h-3.5 w-3.5 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                  </label>
                </div>
              </div>
            </div>
            )}

            {trackDrawerTab === 'subtitles' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <span>Subtitles</span>
                <div className="flex items-center gap-2">
                  <span className="font-normal normal-case tracking-normal text-zinc-500">
                    {visibleExternalSubs.length} external · {visibleEmbeddedSubs.length} embedded
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRefreshSubtitles()}
                    disabled={loadingExternalSubs}
                    className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold normal-case text-zinc-200 hover:bg-white/20 disabled:opacity-50"
                    title="Re-fetch subtitles from installed addons (SubSense, OpenSubtitles, etc.)"
                  >
                    <RefreshCw className={`h-2.5 w-2.5 ${loadingExternalSubs ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>
              {externalSubSources.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 text-[10px]">
                  {externalSubSources.map((src) => (
                    <span
                      key={src.name}
                      title={src.error || `${src.count} track(s) loaded`}
                      className={`rounded-full px-2 py-0.5 font-medium ${
                        src.count > 0
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {src.name}: {src.count > 0 ? src.count : src.error ? `0 (${src.error})` : '0'}
                    </span>
                  ))}
                </div>
              )}
              {subtitleStyle.onlyShowPreferredLanguages && preferredSubLangs.length > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-[10px] text-zinc-300">
                  <span className="truncate">
                    {showAllSubsOverride
                      ? 'Showing all languages'
                      : `Filtered: ${preferredSubLangs.join(', ')}${hiddenSubCount > 0 ? ` (${hiddenSubCount} hidden)` : ''}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllSubsOverride((v) => !v)}
                    className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 font-semibold text-white hover:bg-white/25"
                  >
                    {showAllSubsOverride ? 'Preferred only' : 'Show all'}
                  </button>
                </div>
              )}
              <button
                data-focusable="true"
                onClick={() => {
                  userManualSubChoiceRef.current = true;
                  setActiveExternalSubId(null);
                  setActiveEmbeddedSubId(null);
                  setMoviSubtitleCue('');
                  if (moviActive) {
                    void selectMoviSubtitleTrack(null);
                  } else if (embeddedMpv && nativeMpvActive) {
                    void getDesktopBridgeInfo()?.mpv?.setSubtitleTrack?.('no');
                  } else {
                    void selectPlayerTrack('subtitle', '-1');
                  }
                }}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left ${
                  !activeExternalSubId && !activeEmbeddedSubId
                    ? 'accent-soft text-white'
                    : 'border-white/10 bg-zinc-900/60 text-zinc-300 hover:bg-white/10'
                }`}
              >
                <span>Off</span>
                {!activeExternalSubId && !activeEmbeddedSubId && <Check className="h-3.5 w-3.5" />}
              </button>

              {groupTracksByLanguage(
                visibleEmbeddedSubs,
                (t) => t.lang,
                (t) => t.label,
              ).map((group) => (
                <div key={`emb-sub-group-${group.language.code}`} className="space-y-1">
                  <div className="flex items-center gap-1.5 px-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    <span>{group.language.emoji}</span>
                    <span className="text-zinc-300">{group.language.name}</span>
                    <span className="rounded bg-white/10 px-1 text-[9px] text-zinc-400">
                      {group.language.code}
                    </span>
                    <span className="ml-auto font-normal normal-case tracking-normal text-zinc-500">
                      Embedded
                    </span>
                  </div>
                  {group.tracks.map((t) => {
                    const qualities = getTrackQualities(t.label);
                    const detail = cleanTrackLabel(t.label);
                    const active = activeEmbeddedSubId === t.id;
                    return (
                      <button
                        key={`emb-sub-${t.id}`}
                        data-focusable="true"
                        onClick={() => {
                          userManualSubChoiceRef.current = true;
                          setActiveExternalSubId(null);
                          setActiveEmbeddedSubId(t.id);
                          setMoviSubtitleCue('');
                          if (moviActive) {
                            void selectMoviSubtitleTrack(t.id);
                          } else if (embeddedMpv && nativeMpvActive) {
                            void getDesktopBridgeInfo()?.mpv?.setSubtitleTrack?.(t.id);
                          } else {
                            void selectPlayerTrack('subtitle', t.id);
                          }
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left ${
                          active
                            ? 'accent-soft text-white'
                            : 'border-white/10 bg-zinc-900/60 text-zinc-300 hover:bg-white/10'
                        }`}
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate">{detail || group.language.name}</span>
                          {qualities.length > 0 && (
                            <span className="mt-0.5 flex flex-wrap gap-1">
                              {qualities.map((q) => (
                                <span
                                  key={q}
                                  className="rounded bg-white/10 px-1 py-px text-[9px] font-semibold uppercase text-zinc-300"
                                >
                                  {q}
                                </span>
                              ))}
                            </span>
                          )}
                        </span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ))}

              {groupTracksByLanguage(
                visibleExternalSubs,
                (s) => s.lang,
                (s) => s.label,
              ).map((group) => (
                <div key={`ext-sub-group-${group.language.code}`} className="space-y-1">
                  <div className="flex items-center gap-1.5 px-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    <span>{group.language.emoji}</span>
                    <span className="text-zinc-300">{group.language.name}</span>
                    <span className="rounded bg-white/10 px-1 text-[9px] text-zinc-400">
                      {group.language.code}
                    </span>
                    <span className="ml-auto font-normal normal-case tracking-normal text-zinc-500">
                      External
                    </span>
                  </div>
                  {group.tracks.map((sub) => {
                    const qualities = getTrackQualities(sub.label);
                    const detail = cleanTrackLabel(sub.label);
                    const active = activeExternalSubId === sub.id;
                    return (
                      <button
                        key={sub.id}
                        data-focusable="true"
                        onClick={() => {
                          userManualSubChoiceRef.current = true;
                          setActiveEmbeddedSubId(null);
                          setActiveExternalSubId(sub.id);
                          if (embeddedMpv && nativeMpvActive) {
                            const mpv = getDesktopBridgeInfo()?.mpv;
                            const proxied = buildVttSubtitleProxyUrl(sub.url, 0);
                            mpvLoadedSubKeyRef.current = `${activePlayback?.mediaId ?? ''}:${sub.id}:${sub.url}`;
                            void mpv?.addExternalSubtitle?.(proxied);
                            if (subtitleOffsetSec !== 0) {
                              void mpv?.setSubtitleDelay?.(subtitleOffsetSec);
                            }
                          }
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left ${
                          active
                            ? 'accent-soft text-white'
                            : 'border-white/10 bg-zinc-900/60 text-zinc-300 hover:bg-white/10'
                        }`}
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate">{detail || group.language.name}</span>
                          <span className="mt-0.5 flex items-center gap-1 text-[9px] text-zinc-500">
                            <span className="truncate">{sub.addonName}</span>
                            {sub.matchedRelease && (
                              <span className="rounded bg-emerald-500/20 px-1 py-px font-bold uppercase text-emerald-300">
                                Synced
                              </span>
                            )}
                            {qualities.map((q) => (
                              <span
                                key={q}
                                className="rounded bg-white/10 px-1 py-px font-semibold uppercase text-zinc-300"
                              >
                                {q}
                              </span>
                            ))}
                          </span>
                        </span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ))}

              {visibleExternalSubs.length === 0 && visibleEmbeddedSubs.length === 0 && (
                <div className="rounded-xl border border-white/10 bg-black/30 p-3 text-[11px] text-zinc-400">
                  {filterSubsActive && (externalSubs.length > 0 || embeddedTracks.subtitles.length > 0)
                    ? `No subtitles match ${preferredSubLangs.join(', ')}. Tap "Show all" above to view all ${externalSubs.length + embeddedTracks.subtitles.length} tracks.`
                    : 'No subtitle tracks reported for this title ID. Ensure OpenSubtitles or an addon providing subtitles is enabled.'}
                </div>
              )}
            </div>
            )}

            {/* Audio Language & Embedded Audio Tracks */}
            {trackDrawerTab === 'audio' && (
            <div className="space-y-2 rounded-2xl border border-white/10 bg-black/40 p-3">
              <div className="flex items-center justify-between">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Now Playing
                </div>
                <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-zinc-200">
                  {activePlayback.currentStream.badges.language ||
                    getStreamLanguages(activePlayback.currentStream).join(' / ') ||
                    'Default'}
                  {activePlayback.currentStream.audioTag
                    ? ` · ${activePlayback.currentStream.audioTag}`
                    : ''}
                </span>
              </div>

              {playback.onlyShowPreferredAudioLanguages && preferredAudioLangs.length > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-[10px] text-zinc-300">
                  <span className="truncate">
                    {showAllAudioOverride
                      ? 'Showing all languages'
                      : `Filtered: ${preferredAudioLangs.join(', ')}${hiddenAudioCount > 0 ? ` (${hiddenAudioCount} hidden)` : ''}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllAudioOverride((v) => !v)}
                    className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 font-semibold text-white hover:bg-white/25"
                  >
                    {showAllAudioOverride ? 'Preferred only' : 'Show all'}
                  </button>
                </div>
              )}

              {visibleEmbeddedAudio.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-medium text-zinc-400">
                    Audio Tracks ({visibleEmbeddedAudio.length}) · pick language
                  </div>
                  {groupTracksByLanguage(
                    visibleEmbeddedAudio,
                    (a) => a.lang,
                    (a) => a.label,
                  ).map((group) => (
                    <div key={`aud-group-${group.language.code}`} className="space-y-1">
                      <div className="flex items-center gap-1.5 px-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                        <span>{group.language.emoji}</span>
                        <span className="text-zinc-300">{group.language.name}</span>
                        <span className="rounded bg-white/10 px-1 text-[9px] text-zinc-400">
                          {group.language.code}
                        </span>
                        {group.language.nativeName !== group.language.name && (
                          <span className="font-normal normal-case text-zinc-500">
                            {group.language.nativeName}
                          </span>
                        )}
                      </div>
                      {group.tracks.map((aud) => {
                        const active = activeAudioTrackId === aud.id;
                        const qualities = getTrackQualities(aud.label);
                        const detail = cleanTrackLabel(aud.label);
                        return (
                          <button
                            key={`aud-${aud.id}`}
                            data-focusable="true"
                            onClick={() => {
                              setActiveAudioTrackId(aud.id);
                              if (moviActive) {
                                selectMoviAudioTrack(aud.id);
                              } else if (embeddedMpv && nativeMpvActive) {
                                void getDesktopBridgeInfo()?.mpv?.setAudioTrack?.(aud.id);
                              } else {
                                void selectPlayerTrack('audio', aud.id);
                              }
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-left ${
                              active
                                ? 'accent-soft text-white'
                                : 'border-white/10 bg-zinc-900/60 text-zinc-300 hover:bg-white/10'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate">{detail || group.language.name}</span>
                              {qualities.map((q) => (
                                <span
                                  key={q}
                                  className="shrink-0 rounded bg-white/10 px-1 py-px text-[9px] font-semibold uppercase text-zinc-300"
                                >
                                  {q}
                                </span>
                              ))}
                            </span>
                            {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}

              {(() => {
                const caps = detectBrowserAudioCapabilities();
                const locale = getDeviceLocale();
                const currentLangs = getStreamLanguages(activePlayback.currentStream);
                const langBuckets = new Map<string, ResolvedStream[]>();
                for (const v of activePlayback.versions) {
                  for (const lang of getStreamLanguages(v)) {
                    const arr = langBuckets.get(lang) ?? [];
                    arr.push(v);
                    langBuckets.set(lang, arr);
                  }
                }
                const entries = [...langBuckets.entries()].filter(
                  ([lang]) =>
                    !filterAudioActive ||
                    currentLangs.includes(lang) ||
                    matchesPreferredLanguages(lang, lang, preferredAudioLangs, false),
                );
                if (entries.length === 0) {
                  return (
                    <div className="text-[11px] text-zinc-400">
                      Preferred language:{' '}
                      <span className="text-zinc-200 font-semibold">
                        {resolvePreferredLanguage(playback.preferredAudioLang, locale)}
                      </span>
                      . Use Versions to pick another release if needed.
                    </div>
                  );
                }
                return (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-medium text-zinc-400">
                      Switch Stream Language
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {entries.map(([lang, list]) => {
                        const active = currentLangs.includes(lang);
                        return (
                          <button
                            key={lang}
                            type="button"
                            data-focusable="true"
                            onClick={() => {
                              const best = [...list].sort(
                                (a, b) =>
                                  scoreStreamForPlayback(b, {
                                    onWeb: !nativeAndroid,
                                    isIos,
                                    caps,
                                    playback: { ...playback, preferredAudioLang: lang },
                                    deviceLocale: locale,
                                  }) -
                                  scoreStreamForPlayback(a, {
                                    onWeb: !nativeAndroid,
                                    isIos,
                                    caps,
                                    playback: { ...playback, preferredAudioLang: lang },
                                    deviceLocale: locale,
                                  }),
                              )[0];
                              if (best) {
                                void handleSelectVersion(best);
                                setShowSubtitlesDrawer(false);
                              }
                            }}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                              active
                                ? 'accent-bg'
                                : 'bg-white/10 text-zinc-200 hover:bg-white/20'
                            }`}
                          >
                            {getLanguageMeta(lang).emoji} {lang} ({list.length})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
            )}
          </div>
        </div>
      )}

      {/* Top Close Button when X-Ray is hidden */}
      {(!supportsXRay || !showXRay) && (
        <div
          className={`absolute left-0 right-0 top-0 z-20 flex items-start justify-between bg-gradient-to-b from-black/80 via-black/35 to-transparent px-4 pb-6 pt-[max(0.75rem,env(safe-area-inset-top))] transition-opacity duration-300 sm:px-5 ${
            shouldShowHud ? 'opacity-100' : 'hidden'
          }`}
        >
          <div className="min-w-0 pr-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-white/90">Citadel TV</span>
              <span className="h-1 w-1 rounded-full accent-dot" />
              {activePlayback.currentStream.badges.resolution && (
                <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  {activePlayback.currentStream.badges.resolution}
                </span>
              )}
              {moviActive && (
                <span className="rounded-full bg-emerald-500/20 border border-emerald-400/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                  {moviSoftwareDecode?.software ? 'WebCodecs · CPU' : 'WebCodecs · GPU'}
                </span>
              )}
              {embeddedMpv && nativeMpvActive && (
                <span className="rounded-full bg-emerald-500/20 border border-emerald-400/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                  MPV D3D11
                </span>
              )}
              {transmuxBridgeActive && (
                <span className="rounded-full bg-emerald-500/20 border border-emerald-400/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                  {activeEncoderLabel ? `Local HLS · ${activeEncoderLabel}` : 'Audio Bridge'}
                </span>
              )}
              {isIos &&
                playback.externalPlayer &&
                playback.externalPlayer !== 'builtin' &&
                (playableStreamUrl || activePlayback.currentStream.url) && (
                  <a
                    href={buildExternalPlayerUrl(
                      targetExternal,
                      playableStreamUrl || activePlayback.currentStream.url!,
                    )}
                    className="inline-flex items-center gap-1 rounded-full accent-bg px-2 py-0.5 text-[10px] font-bold shadow-pill"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Open in {targetExternal.toUpperCase()}</span>
                  </a>
                )}
              {activePlayback.isLive && (
                <>
                  {liveLowLatency && (
                    <span className="rounded-full bg-emerald-600/90 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                      LOW LATENCY
                    </span>
                  )}
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase text-white ${
                      liveSeekable && liveBehindSec > 4 ? 'bg-amber-600/90' : 'bg-rose-500/85'
                    }`}
                  >
                    {liveSeekable && liveBehindSec > 4 ? `LIVE · -${liveBehindSec}s` : 'LIVE'}
                  </span>
                </>
              )}
            </div>
            <div className="mt-0.5 line-clamp-1 text-xs font-medium text-zinc-200 sm:text-sm">{displayTitle}</div>
          </div>

          <button
            data-focusable="true"
            onClick={handleClose}
            title="Close Player (Esc)"
            aria-label="Close Player"
            className="shrink-0 rounded-full border border-white/15 bg-zinc-900/80 p-2 text-white transition hover:bg-white hover:text-black"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Bottom Transport Bar */}
      <div
        className={`absolute bottom-0 left-0 right-0 z-30 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3.5 pb-[max(0.85rem,env(safe-area-inset-bottom))] pt-7 transition-opacity duration-300 sm:px-5 ${
          shouldShowHud ? 'opacity-100' : 'hidden'
        }`}
      >
        {!activePlayback.isLive && (() => {
          const maxDur = duration > 0 ? duration : 100;
          const displaySec = scrubSec !== null ? scrubSec : currentTime;
          const progressPct = Math.max(0, Math.min(100, (displaySec / maxDur) * 100));
          const previewTargetSec =
            scrubSec !== null
              ? scrubSec
              : hoverSec !== null
                ? hoverSec
                : skipPreview !== null
                  ? skipPreview.sec
                  : null;
          const previewPct =
            previewTargetSec !== null
              ? Math.max(0, Math.min(100, (previewTargetSec / maxDur) * 100))
              : 0;
          const activeDeltaLabel =
            skipPreview && scrubSec === null && hoverSec === null
              ? `${skipPreview.delta > 0 ? '+' : ''}${skipPreview.delta}s`
              : undefined;
          const endsAtLabel =
            duration > 0
              ? formatPlaybackEndTime(
                  displaySec,
                  duration,
                  playbackSpeed,
                  clockNowMs,
                  appearance.clockFormat === '24h' ? '24h' : '12h',
                )
              : null;

          const getSecFromPointer = (clientX: number): number => {
            const el = trackRef.current;
            if (!el) return displaySec;
            const rect = el.getBoundingClientRect();
            const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
            return ratio * maxDur;
          };

          const commitScrub = (clientX?: number) => {
            if (!isScrubbingRef.current) return;
            const fallbackSec =
              typeof clientX === 'number' ? getSecFromPointer(clientX) : posRef.current.currentTime;
            const finalSec = scrubSecRef.current ?? fallbackSec;
            isScrubbingRef.current = false;
            scrubSecRef.current = null;
            setIsScrubbing(false);
            setScrubSec(null);
            setHoverSec(null);
            if (seekDebounceTimerRef.current) {
              clearTimeout(seekDebounceTimerRef.current);
              seekDebounceTimerRef.current = null;
            }
            pendingSeekTargetRef.current = null;
            seekHoldUntilRef.current = Date.now() + 2200;
            posRef.current.currentTime = finalSec;
            lastUiTimeUpdateRef.current = Date.now();
            setCurrentTime(finalSec);
            if (moviActive) {
              void seekMoviPlayer(finalSec);
            } else if (embeddedMpv && nativeMpvActive) {
              void getDesktopBridgeInfo()?.mpv?.seek?.(finalSec);
            } else {
              void seekActivePlayer(videoRef.current, finalSec);
            }
          };

          return (
            <div className="mb-2 flex items-center gap-2.5">
              <span className="w-11 font-mono text-[11px] text-zinc-300">{formatTime(displaySec)}</span>
              <div
                ref={trackRef}
                role="slider"
                tabIndex={0}
                data-focusable="true"
                aria-label="Seek timeline"
                aria-valuemin={0}
                aria-valuemax={Math.round(maxDur)}
                aria-valuenow={Math.round(displaySec)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    e.stopPropagation();
                    seekBy(-stepSec);
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    e.stopPropagation();
                    seekBy(stepSec);
                  }
                }}
                onTouchStart={(e) => {
                  e.stopPropagation();
                  revealControls();
                }}
                onPointerEnter={(e) => {
                  if (e.pointerType === 'touch') return;
                  setHoverSec(getSecFromPointer(e.clientX));
                }}
                onPointerMove={(e) => {
                  const sec = getSecFromPointer(e.clientX);
                  if (e.pointerType !== 'touch') {
                    setHoverSec(sec);
                  }
                  if (isScrubbingRef.current) {
                    if (e.cancelable) e.preventDefault();
                    scrubSecRef.current = sec;
                    setScrubSec(sec);
                  }
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType === 'touch') return;
                  if (!isScrubbingRef.current) setHoverSec(null);
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  revealControls();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore if unsupported
                  }
                  const sec = getSecFromPointer(e.clientX);
                  isScrubbingRef.current = true;
                  scrubSecRef.current = sec;
                  setIsScrubbing(true);
                  setScrubSec(sec);
                  if (e.pointerType !== 'touch') {
                    setHoverSec(sec);
                  }
                  setSkipPreview(null);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  commitScrub(e.clientX);
                }}
                onPointerCancel={(e) => {
                  e.stopPropagation();
                  commitScrub(e.clientX);
                }}
                className="group relative flex h-9 flex-1 cursor-pointer touch-none items-center select-none focus:outline-none sm:h-6"
              >
                {playback.showSeekPreview !== false ? (
                  <SeekPreviewCard
                    visible={previewTargetSec !== null}
                    targetSec={previewTargetSec ?? displaySec}
                    durationSec={maxDur}
                    percent={previewPct}
                    playableUrl={playableStreamUrl}
                    thumbServerUrl={
                      activeTransmuxServerUrl ||
                      (!nativeAndroid && !isIos ? getDesktopBridgeInfo()?.transmuxUrl : undefined)
                    }
                    fallbackBackdrop={activePlayback.backdrop || activePlayback.poster}
                    deltaLabel={activeDeltaLabel}
                    playbackSec={currentTime}
                    pauseVideoDecoder={skipPreview !== null && hoverSec === null && scrubSec === null}
                    disableVideoDecoder={
                      nativeAndroid ||
                      embeddedMpv ||
                      Boolean(activePlayback.isLive) ||
                      (!activeTransmuxServerUrl &&
                        (transmuxBridgeActive || /\.m3u8(\?|$)/i.test(playableStreamUrl)))
                    }
                  />
                ) : (
                  previewTargetSec !== null && (
                    <div
                      className="pointer-events-none absolute bottom-full mb-2.5 z-40 rounded-full bg-black/90 border border-white/20 px-2.5 py-1 font-mono text-[11px] font-bold text-white shadow-lg"
                      style={{
                        left: `${Math.max(6, Math.min(94, previewPct))}%`,
                        transform: 'translateX(-50%)',
                      }}
                    >
                      {activeDeltaLabel ? `${activeDeltaLabel} · ` : ''}
                      {formatTime(previewTargetSec)}
                    </div>
                  )
                )}

                <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/25 transition-all group-hover:h-2">
                  {duration > 0 &&
                    segments?.intro &&
                    segments.intro.endSec - segments.intro.startSec >= 5 &&
                    segments.intro.endSec - segments.intro.startSec <= 210 &&
                    segments.intro.startSec <= 900 &&
                    (segments.intro.confidence === undefined || segments.intro.confidence >= 0.7) &&
                    segments.intro.startSec < duration * 0.38 &&
                    segments.intro.endSec < duration * 0.5 && (
                    <div
                      className="pointer-events-none absolute inset-y-0 bg-sky-400/50"
                      style={{
                        left: `${Math.max(0, Math.min(100, (segments.intro.startSec / maxDur) * 100))}%`,
                        width: `${Math.max(
                          0.5,
                          Math.min(
                            100,
                            ((segments.intro.endSec - segments.intro.startSec) / maxDur) * 100,
                          ),
                        )}%`,
                      }}
                    />
                  )}
                  {duration > 0 &&
                    segments?.outro &&
                    segments.outro.endSec - segments.outro.startSec >= 5 &&
                    segments.outro.endSec - segments.outro.startSec <= (activePlayback.mediaType === 'series' ? 360 : 900) &&
                    (segments.outro.confidence === undefined || segments.outro.confidence >= 0.7) &&
                    segments.outro.startSec >= duration * (activePlayback.mediaType === 'series' ? 0.72 : 0.65) && (
                    <div
                      className="pointer-events-none absolute inset-y-0 bg-amber-400/55"
                      style={{
                        left: `${Math.max(0, Math.min(100, (segments.outro.startSec / maxDur) * 100))}%`,
                        width: `${Math.max(
                          0.5,
                          Math.min(
                            100,
                            ((segments.outro.endSec - segments.outro.startSec) / maxDur) * 100,
                          ),
                        )}%`,
                      }}
                    />
                  )}
                  {hoverSec !== null && (
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-white/30"
                      style={{ width: `${Math.max(0, Math.min(100, (hoverSec / maxDur) * 100))}%` }}
                    />
                  )}
                  <div
                    className="relative h-full rounded-full accent-bg"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>

                <div
                  className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full accent-bg shadow-pill ring-2 ring-black/40 transition-transform ${
                    isScrubbing ? 'h-4 w-4 scale-110' : 'h-3 w-3 group-hover:scale-110'
                  }`}
                  style={{ left: `${progressPct}%` }}
                />
              </div>
              <span className="shrink-0 whitespace-nowrap text-right font-mono text-[11px] text-zinc-400">
                {formatTime(duration)}
                {endsAtLabel && (
                  <span className="ml-1.5 font-sans text-[11px] font-medium text-zinc-300">
                    · <span className="hidden sm:inline">Ends at </span>
                    <span className="sm:hidden">Ends </span>
                    {endsAtLabel}
                  </span>
                )}
              </span>
            </div>
          );
        })()}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-focusable="true"
              onClick={(e) => {
                e.stopPropagation();
                revealControls();
                seekBy(-stepSec);
              }}
              className="rounded-full bg-white/10 p-2.5 text-white transition hover:bg-white/20 active:scale-95"
              title={`Back ${stepSec}s`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-focusable="true"
              onClick={togglePlayPause}
              className="flex h-9 w-9 items-center justify-center rounded-full accent-bg shadow-pill transition hover:brightness-110"
              aria-label={isPaused ? 'Play' : 'Pause'}
            >
              {isPaused ? (
                <Play className="h-4 w-4 fill-current" />
              ) : (
                <Pause className="h-4 w-4 fill-current" />
              )}
            </button>
            <button
              type="button"
              data-focusable="true"
              onClick={(e) => {
                e.stopPropagation();
                revealControls();
                seekBy(stepSec);
              }}
              className="rounded-full bg-white/10 p-2.5 text-white transition hover:bg-white/20 active:scale-95"
              title={`Forward ${stepSec}s`}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>

            {!nativeAndroid && (
              <div className="ml-0.5 flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900/75 px-2.5 py-1">
                <button
                  data-focusable="true"
                  onClick={() => setPlayerAudio(playerVolume, !playerMuted)}
                  className="text-zinc-200 hover:text-white"
                  title={playerMuted ? 'Unmute' : 'Mute'}
                >
                  {playerMuted || playerVolume === 0 ? (
                    <VolumeX className="h-3.5 w-3.5 text-rose-300" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={playerMuted ? 0 : playerVolume}
                  onChange={(e) => {
                    const vol = Number(e.target.value);
                    setPlayerAudio(vol, vol === 0);
                  }}
                  aria-label="Volume"
                  className="h-1 w-16 cursor-pointer"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Speed Cycle (VOD full speeds, Live catch-up 1x / 1.1x / 1.25x) */}
            {!nativeAndroid && (
              <button
                data-focusable="true"
                onClick={() => {
                  const list = activePlayback.isLive ? LIVE_SPEEDS : SPEEDS;
                  const idx = (list as readonly number[]).indexOf(playbackSpeed);
                  const nextSpeed = list[(idx + 1) % list.length];
                  setPlaybackSpeed(nextSpeed);
                  if (activePlayback.isLive) {
                    setSponsorToast(
                      nextSpeed > 1 ? `Catch-up speed ${nextSpeed}x` : 'Normal speed 1x',
                    );
                    window.setTimeout(() => setSponsorToast(null), 1800);
                  }
                }}
                className="flex items-center gap-1 rounded-full border border-white/15 bg-zinc-900/80 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-200 transition hover:bg-white/15"
                title={activePlayback.isLive ? 'Live Catch-Up Speed' : 'Playback Speed'}
              >
                <Gauge className="h-3.5 w-3.5" />
                <span>{playbackSpeed}x</span>
              </button>
            )}

            {/* Aspect Ratio Cycle */}
            {!nativeAndroid && (
              <button
                data-focusable="true"
                onClick={() => {
                  const idx = ASPECT_CYCLE.indexOf(aspectMode);
                  setAspectMode(ASPECT_CYCLE[(idx + 1) % ASPECT_CYCLE.length]);
                }}
                className="flex items-center gap-1 rounded-full border border-white/15 bg-zinc-900/80 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-200 transition hover:bg-white/15"
                title="Video Fit / Aspect"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>{ASPECT_LABELS[aspectMode]}</span>
              </button>
            )}

            {/* Sleep Timer Cycle */}
            <button
              data-focusable="true"
              onClick={() => {
                const cycle = [null, 15, 30, 45, 60];
                const idx = cycle.indexOf(sleepMinutes);
                setSleepMinutes(cycle[(idx + 1) % cycle.length]);
              }}
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                sleepMinutes !== null
                  ? 'accent-bg border-transparent'
                  : 'border-white/15 bg-zinc-900/80 text-zinc-200 hover:bg-white/15'
              }`}
              title="Sleep Timer"
            >
              <Moon className="h-3.5 w-3.5" />
              <span>{sleepMinutes !== null ? `${sleepMinutes}m` : 'Sleep'}</span>
            </button>

            <span className="mx-0.5 hidden h-4 w-px bg-white/15 sm:inline-block" />

            {/* One-Click Native MPV Launcher inside legacy Electron Desktop App */}
            {!nativeAndroid &&
              !embeddedMpv &&
              !isIos &&
              !nativeMpvActive &&
              !activePlayback.isLive &&
              getDesktopBridgeInfo()?.mpv?.available &&
              (playableStreamUrl || activePlayback.currentStream.url) && (
                <button
                  data-focusable="true"
                  onClick={async () => {
                    const url = playableStreamUrl || activePlayback.currentStream.url!;
                    const pos = getActivePlayerPositionSync(videoRef.current).positionSec;
                    void stopActivePlayer();
                    setPlaybackError(null);
                    setDroppedFramesBanner(false);
                    const mpvRes = await getDesktopBridgeInfo()!.mpv!.play({
                      url,
                      title: displayTitle,
                      startSec: pos,
                      audioLang:
                        LANG_SHORT_CODES[
                          resolvePreferredLanguage(playback.preferredAudioLang, getDeviceLocale())
                        ],
                    });
                    if (mpvRes.ok) {
                      setNativeMpvActive(true);
                    } else {
                      setPlaybackError({ message: mpvRes.error || 'Native MPV failed to start.' });
                    }
                  }}
                  className="rounded-full border border-emerald-400/35 bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-bold text-emerald-200 transition hover:bg-emerald-500/30"
                  title="Launch this stream in built-in GPU Native MPV player"
                >
                  Native MPV
                </button>
              )}

            {eligibleSkipAction && !suppressOutroNextBecauseUpNext && (
              <button
                data-focusable="true"
                onClick={eligibleSkipAction.onAction}
                className="flex items-center gap-1.5 rounded-full accent-bg px-3 py-1.5 text-[11px] font-bold shadow-pill transition hover:scale-[1.02]"
              >
                <FastForward className="h-3.5 w-3.5" />
                <span>{eligibleSkipAction.shortLabel}</span>
              </button>
            )}

            {nextEpisode && (
              <button
                data-focusable="true"
                disabled={loadingNextEp}
                onClick={() => void handlePlayEpisode(nextEpisode.idx)}
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-bold transition ${
                  upNextTriggered
                    ? 'accent-bg ring-2 ring-white/30 shadow-pill'
                    : 'accent-bg'
                }`}
              >
                <SkipForward className="h-3.5 w-3.5" />
                <span>{upNextTriggered ? 'Play Next Ep' : 'Next Ep'}</span>
              </button>
            )}

            {episodesList.length > 0 && (
              <button
                data-focusable="true"
                onClick={() => {
                  setShowEpisodesDrawer((v) => !v);
                  setShowVersions(false);
                  setShowSubtitlesDrawer(false);
                }}
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  showEpisodesDrawer
                    ? 'accent-bg'
                    : 'border border-white/15 bg-zinc-900/80 text-zinc-200 hover:bg-white/15'
                }`}
              >
                <ListVideo className="h-3.5 w-3.5" />
                <span>Episodes</span>
              </button>
            )}

            {supportsXRay && (
              <button
                data-focusable="true"
                onClick={() => {
                  if (showXRay) setShowXRay(false);
                  else {
                    setShowVersions(false);
                    setShowSubtitlesDrawer(false);
                    setShowEpisodesDrawer(false);
                    void runXRayAnalysis(
                      nativeAndroid
                        ? posRef.current.currentTime
                        : (videoRef.current?.currentTime ?? 0),
                    );
                  }
                }}
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  showXRay
                    ? 'accent-bg'
                    : 'border border-white/15 bg-zinc-900/80 text-zinc-200 hover:bg-white/15'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>X-Ray</span>
              </button>
            )}

            {(!activePlayback.isLive || embeddedTracks.audio.length > 0 || activePlayback.versions.length > 1) && (
              <button
                data-focusable="true"
                onClick={() => {
                  setShowSubtitlesDrawer((v) => !v);
                  setShowVersions(false);
                  setShowEpisodesDrawer(false);
                }}
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  showSubtitlesDrawer
                    ? 'accent-bg'
                    : 'border border-white/15 bg-zinc-900/80 text-zinc-200 hover:bg-white/15'
                }`}
              >
                <Subtitles className="h-3.5 w-3.5" />
                <span>Audio &amp; Subs</span>
              </button>
            )}

            {activePlayback.isLive && (
              <>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => void handleSyncToLiveEdge()}
                  disabled={syncingLiveEdge}
                  title="Jump forward to the true live edge without flushing buffer"
                  className="flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingLiveEdge ? 'animate-spin' : ''}`} />
                  <span>Live Edge</span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => void handleToggleLiveLowLatency()}
                  title="Push closer to live edge (may buffer more)"
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    liveLowLatency
                      ? 'border-emerald-400 bg-emerald-500 text-black'
                      : 'border-white/15 bg-zinc-900/80 text-zinc-200 hover:bg-white/15'
                  }`}
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span>Low Latency</span>
                </button>
              </>
            )}

            <button
              data-focusable="true"
              onClick={() => {
                setShowVersions((v) => !v);
                setShowSubtitlesDrawer(false);
                setShowEpisodesDrawer(false);
              }}
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition ${
                showVersions
                  ? 'accent-bg'
                  : 'border border-white/15 bg-zinc-900/80 text-zinc-200 hover:bg-white/15'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Sources ({activePlayback.versions.length})</span>
            </button>

            {/* PiP Button */}
            {!nativeAndroid &&
              !embeddedMpv &&
              !moviActive &&
              typeof document !== 'undefined' &&
              document.pictureInPictureEnabled && (
              <button
                data-focusable="true"
                onClick={() => {
                  if (document.pictureInPictureElement) {
                    void document.exitPictureInPicture().catch(() => {});
                  } else {
                    void videoRef.current?.requestPictureInPicture().catch(() => {});
                  }
                }}
                className="rounded-full border border-white/15 bg-zinc-900/80 p-1.5 text-zinc-200 transition hover:bg-white/15"
                title="Picture-in-Picture"
                aria-label="Picture-in-Picture"
              >
                <PictureInPicture2 className="h-3.5 w-3.5" />
              </button>
            )}

            {/* Fullscreen Button */}
            {!nativeAndroid && (
              <button
                data-focusable="true"
                onClick={toggleFullscreen}
                className="rounded-full border border-white/15 bg-zinc-900/80 p-1.5 text-zinc-200 transition hover:bg-white/15"
                title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              >
                {isFullscreen ? (
                  <Minimize className="h-3.5 w-3.5" />
                ) : (
                  <Maximize className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
