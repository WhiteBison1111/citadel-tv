import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  isBrowserAudioSafe,
  type BrowserCodecCapabilities,
  type ResolvedStream,
} from '@normandy/shared';
import Hls from 'hls.js';
import {
  buildProxyStreamUrl,
  buildTransmuxStreamUrl,
  getDesktopBridgeInfo,
  normalizeTransmuxBase,
  startCitadelHlsSession,
  stopCitadelHlsSession,
  type CitadelHlsSessionResult,
} from './api';

let cachedBrowserCaps: BrowserCodecCapabilities | null = null;

export function getDeviceLocale(): string {
  if (typeof navigator !== 'undefined' && navigator.language) {
    return navigator.language;
  }
  return 'en-US';
}

export function detectBrowserAudioCapabilities(): BrowserCodecCapabilities {
  if (cachedBrowserCaps) return cachedBrowserCaps;
  if (typeof document === 'undefined') {
    return { eac3: false, ac3: false, aac: true, hevc: false };
  }
  const v = document.createElement('video');
  const test = (mime: string) => {
    const res = v.canPlayType(mime);
    return res === 'probably' || res === 'maybe';
  };
  cachedBrowserCaps = {
    eac3: test('audio/mp4; codecs="ec-3"') || test('video/mp4; codecs="avc1.64001F, ec-3"'),
    ac3: test('audio/mp4; codecs="ac-3"') || test('video/mp4; codecs="avc1.64001F, ac-3"'),
    aac: test('audio/mp4; codecs="mp4a.40.2"'),
    hevc: test('video/mp4; codecs="hvc1.1.6.L93.B0"') || test('video/mp4; codecs="hev1.1.6.L93.B0"'),
  };
  return cachedBrowserCaps;
}

export function isLikelyBrowserSilentCodec(
  stream: Pick<
    ResolvedStream,
    'rawTitle' | 'cleanTitle' | 'subtitle' | 'url' | 'webCompatible' | 'audioTag' | 'webAudioSafe'
  >,
): boolean {
  return !isBrowserAudioSafe(stream, detectBrowserAudioCapabilities());
}

export function checkVideoHasAudioDecoded(videoEl: HTMLVideoElement | null): 'ok' | 'silent' | 'unknown' {
  if (!videoEl || videoEl.readyState < 2 || videoEl.currentTime < 1.5) return 'unknown';
  const v = videoEl as HTMLVideoElement & {
    webkitAudioDecodedByteCount?: number;
    mozHasAudio?: boolean;
    audioTracks?: { length: number };
  };
  if (typeof v.mozHasAudio === 'boolean' && !v.mozHasAudio) return 'silent';
  if (v.audioTracks && typeof v.audioTracks.length === 'number' && v.audioTracks.length === 0) {
    return 'silent';
  }
  if (typeof v.webkitAudioDecodedByteCount === 'number') {
    if (v.webkitAudioDecodedByteCount > 0) return 'ok';
    if (videoEl.currentTime >= 2.5 && !videoEl.muted) return 'silent';
  }
  return 'unknown';
}

export interface ExoPlayerBridgePlugin {
  loadAndPlay(options: {
    url: string;
    title: string;
    positionSec?: number;
    isLive?: boolean;
    lowLatencyLive?: boolean;
    preferredAudioLang?: string;
    aspectMode?: 'contain' | 'cover' | 'fill';
    volume?: number;
    muted?: boolean;
    playbackRate?: number;
  }): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seekTo(options: { positionSec: number }): Promise<void>;
  syncLiveEdge(options?: { lowLatency?: boolean }): Promise<{
    jumpedSec: number;
    alreadyAtEdge: boolean;
    seekable: boolean;
    reconnected?: boolean;
  }>;
  seekLiveBy(options: { deltaSec: number; lowLatency?: boolean }): Promise<{
    ok: boolean;
    seekable: boolean;
    positionSec?: number;
    behindLiveSec?: number;
  }>;
  switchSource(options: {
    url: string;
    positionSec?: number;
    isLive?: boolean;
    lowLatencyLive?: boolean;
    preferredAudioLang?: string;
    aspectMode?: 'contain' | 'cover' | 'fill';
    volume?: number;
    muted?: boolean;
    playbackRate?: number;
  }): Promise<void>;
  setAspectMode(options: { mode: 'contain' | 'cover' | 'fill' }): Promise<void>;
  setVolume(options: { volume: number; muted: boolean }): Promise<void>;
  setSpeed(options: { rate: number }): Promise<void>;
  captureFrame(): Promise<{ base64: string }>;
  getTracks(): Promise<{
    audio: Array<{ id: string; label: string; lang?: string; enabled?: boolean }>;
    subtitles: Array<{ id: string; label: string; lang?: string; enabled?: boolean }>;
  }>;
  selectTrack(options: { kind: 'audio' | 'subtitle'; trackId: string }): Promise<void>;
  getPosition(): Promise<{
    positionSec: number;
    durationSec: number;
    isPlaying: boolean;
    isBuffering?: boolean;
    behindLiveSec?: number;
    liveSeekable?: boolean;
  }>;
  stop(): Promise<void>;
}

const ExoPlayerNative = registerPlugin<ExoPlayerBridgePlugin>('ExoPlayerPlugin');

export interface TransmuxPlayerOption {
  serverUrl: string;
  kind: 'citadel' | 'stremio';
  audioIdx?: number;
  durationSec?: number;
  isHevc?: boolean;
  vcodec?: 'copy' | 'h264';
  useHls?: boolean;
  explicitAudio?: boolean;
}

export interface TransmuxAudioTrackMeta {
  audioIdx: number;
  label: string;
  lang?: string;
}

interface ActiveTransmuxContext {
  serverUrl: string;
  rawUrl: string;
  baseOffsetSec: number;
  audioIdx: number;
  preferredAudioLang?: string;
  explicitAudio?: boolean;
  durationSec: number;
  title: string;
  volume?: number;
  muted?: boolean;
  playbackRate?: number;
  isHevc?: boolean;
  vcodec?: 'copy' | 'h264';
  useHls?: boolean;
  sessionId?: string;
  probedAudioTracks: TransmuxAudioTrackMeta[];
  onTransmuxSessionReady?: (session: CitadelHlsSessionResult) => void;
  onTransmuxError?: (error: string) => void;
  onAutoplayBlocked?: () => void;
}

// Strict single-instance controller for low-RAM devices (TiVo Stream 4K)
let activeHlsInstance: Hls | null = null;
let activeVideoEl: HTMLVideoElement | null = null;
let activeTransmuxCtx: ActiveTransmuxContext | null = null;

export function setTransmuxProbedInfo(
  durationSec: number | undefined,
  audioTracks: TransmuxAudioTrackMeta[],
): void {
  if (!activeTransmuxCtx) return;
  if (typeof durationSec === 'number' && durationSec > 0) {
    activeTransmuxCtx.durationSec = durationSec;
  }
  activeTransmuxCtx.probedAudioTracks = audioTracks;
}

export function isTransmuxActive(): boolean {
  return activeTransmuxCtx !== null;
}

function setNativeVideoActiveClass(active: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('native-video-active', active);
  document.body.classList.toggle('native-video-active', active);
}

export function isNativeAndroidTv(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function destroyActiveWebPlayer(): void {
  if (activeTransmuxCtx?.useHls) {
    stopCitadelHlsSession(activeTransmuxCtx.serverUrl);
  }
  activeTransmuxCtx = null;
  if (activeHlsInstance) {
    activeHlsInstance.destroy();
    activeHlsInstance = null;
  }
  if (activeVideoEl) {
    activeVideoEl.pause();
    activeVideoEl.removeAttribute('src');
    activeVideoEl.load();
    activeVideoEl = null;
  }
}

export async function mountSinglePlayer(
  videoEl: HTMLVideoElement | null,
  rawUrl: string,
  options: {
    title: string;
    positionSec?: number;
    isLive?: boolean;
    lowLatencyLive?: boolean;
    useCorsProxy?: boolean;
    volume?: number;
    muted?: boolean;
    playbackRate?: number;
    aspectMode?: 'contain' | 'cover' | 'fill';
    disableAnonymousCors?: boolean;
    forceCorsProxy?: boolean;
    forceHls?: boolean;
    triedDirectHlsFallback?: boolean;
    preferredAudioLang?: string;
    transmux?: TransmuxPlayerOption;
    onAutoplayBlocked?: () => void;
    onTransmuxSessionReady?: (session: CitadelHlsSessionResult) => void;
    onTransmuxError?: (error: string) => void;
  },
): Promise<void> {
  if (isNativeAndroidTv()) {
    setNativeVideoActiveClass(true);
    await ExoPlayerNative.loadAndPlay({
      url: rawUrl,
      title: options.title,
      positionSec: options.positionSec ?? 0,
      isLive: options.isLive ?? false,
      lowLatencyLive: Boolean(options.lowLatencyLive),
      preferredAudioLang: options.preferredAudioLang,
      aspectMode: options.aspectMode,
      volume: typeof options.volume === 'number' ? Math.max(0, Math.min(1, options.volume)) : 1,
      muted: Boolean(options.muted),
      playbackRate: typeof options.playbackRate === 'number' ? Math.max(0.25, Math.min(3, options.playbackRate)) : 1,
    });
    return;
  }

  if (!videoEl) return;

  const safePlay = (el: HTMLVideoElement) => {
    void el.play().catch((err: unknown) => {
      if (err && typeof err === 'object' && 'name' in err && err.name === 'NotAllowedError') {
        options.onAutoplayBlocked?.();
      }
    });
  };

  // Enforce strict singleton by destroying any prior HLS instance first
  if (activeHlsInstance) {
    activeHlsInstance.destroy();
    activeHlsInstance = null;
  }
  activeVideoEl = videoEl;
  videoEl.volume = typeof options.volume === 'number' ? Math.max(0, Math.min(1, options.volume)) : 1;
  videoEl.muted = Boolean(options.muted);
  if (typeof options.playbackRate === 'number' && options.playbackRate > 0) {
    videoEl.playbackRate = options.playbackRate;
  }

  const startSec = options.positionSec && options.positionSec > 2 && !options.isLive ? options.positionSec : 0;

  // Citadel Local Engine: prefer real Local HLS + hardware NVENC (/hls/start) over raw piped MP4
  if (options.transmux && options.transmux.kind === 'citadel' && !options.isLive) {
    const prevTracks = activeTransmuxCtx?.rawUrl === rawUrl ? activeTransmuxCtx.probedAudioTracks : [];
    const prevDuration = activeTransmuxCtx?.rawUrl === rawUrl ? activeTransmuxCtx.durationSec : 0;
    const audioIdx = options.transmux.audioIdx ?? 0;
    const tryHls = options.transmux.useHls !== false && Hls.isSupported();

    if (tryHls) {
      activeTransmuxCtx = {
        serverUrl: options.transmux.serverUrl,
        rawUrl,
        baseOffsetSec: startSec,
        audioIdx,
        preferredAudioLang: options.preferredAudioLang,
        explicitAudio: options.transmux.explicitAudio,
        durationSec: options.transmux.durationSec || prevDuration || 0,
        title: options.title,
        volume: options.volume,
        muted: options.muted,
        playbackRate: options.playbackRate,
        isHevc: options.transmux.isHevc,
        vcodec: options.transmux.vcodec,
        useHls: true,
        probedAudioTracks: prevTracks,
        onTransmuxSessionReady: options.onTransmuxSessionReady,
        onTransmuxError: options.onTransmuxError,
        onAutoplayBlocked: options.onAutoplayBlocked,
      };

      const session = await startCitadelHlsSession(options.transmux.serverUrl, rawUrl, {
        startSec,
        audioIdx,
        forceTranscode: options.transmux.vcodec === 'h264',
        preferredLang: options.preferredAudioLang,
        explicitAudio: options.transmux.explicitAudio,
      });

      if (activeVideoEl !== videoEl || activeTransmuxCtx?.rawUrl !== rawUrl) {
        return;
      }

      if (session.ok && session.playlistUrl) {
        const mappedAudio: TransmuxAudioTrackMeta[] = (session.audioTracks ?? []).map((t) => {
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

        activeTransmuxCtx.sessionId = session.sessionId;
        activeTransmuxCtx.baseOffsetSec = session.effectiveStartSec ?? startSec;
        activeTransmuxCtx.audioIdx = session.selectedAudioIdx ?? audioIdx;
        if (session.durationSec && session.durationSec > 0) {
          activeTransmuxCtx.durationSec = session.durationSec;
        }
        if (mappedAudio.length > 0) {
          activeTransmuxCtx.probedAudioTracks = mappedAudio;
        }

        options.onTransmuxSessionReady?.(session);

        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          startPosition: 0,
          maxBufferLength: 30,
          maxMaxBufferLength: 60,
          backBufferLength: 90,
        });
        activeHlsInstance = hls;
        videoEl.crossOrigin = 'anonymous';
        videoEl.preload = 'auto';
        videoEl.playsInline = true;
        videoEl.setAttribute('playsinline', 'true');
        videoEl.setAttribute('webkit-playsinline', 'true');
        hls.loadSource(session.playlistUrl);
        hls.attachMedia(videoEl);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (typeof options.playbackRate === 'number' && options.playbackRate > 0) {
            videoEl.playbackRate = options.playbackRate;
          }
          safePlay(videoEl);
        });
        let mediaRecoverAttempted = false;
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoverAttempted) {
            mediaRecoverAttempted = true;
            hls.recoverMediaError();
            return;
          }
          options.onTransmuxError?.(data.details || 'Local HLS playback failed');
        });
        return;
      }

      if (session.status === 409) {
        return;
      }

      if (session.status !== 404 && session.status !== 501) {
        options.onTransmuxError?.(session.error || 'Local HLS engine failed to open this stream');
        return;
      }
    }

    activeTransmuxCtx = {
      serverUrl: options.transmux.serverUrl,
      rawUrl,
      baseOffsetSec: startSec,
      audioIdx,
      durationSec: options.transmux.durationSec || prevDuration || 0,
      title: options.title,
      volume: options.volume,
      muted: options.muted,
      playbackRate: options.playbackRate,
      isHevc: options.transmux.isHevc,
      vcodec: options.transmux.vcodec,
      useHls: false,
      probedAudioTracks: prevTracks,
      onTransmuxSessionReady: options.onTransmuxSessionReady,
      onTransmuxError: options.onTransmuxError,
      onAutoplayBlocked: options.onAutoplayBlocked,
    };

    const transmuxUrl = buildTransmuxStreamUrl(options.transmux.serverUrl, 'citadel', rawUrl, {
      startSec,
      audioIdx,
      isHevc: options.transmux.isHevc,
      vcodec: options.transmux.vcodec,
    });
    videoEl.crossOrigin = 'anonymous';
    videoEl.preload = 'auto';
    videoEl.playsInline = true;
    videoEl.setAttribute('playsinline', 'true');
    videoEl.setAttribute('webkit-playsinline', 'true');
    videoEl.src = transmuxUrl;
    videoEl.load();
    safePlay(videoEl);
    return;
  }

  activeTransmuxCtx = null;

  // Stremio Streaming Server transmux (/hlsv2/.../master.m3u8)
  const effectiveRawUrl =
    options.transmux && options.transmux.kind === 'stremio' && !options.isLive
      ? buildTransmuxStreamUrl(options.transmux.serverUrl, 'stremio', rawUrl)
      : rawUrl;

  const isIos = isIosDevice();
  const isExternal =
    /^https?:\/\//i.test(effectiveRawUrl) && !effectiveRawUrl.startsWith(window.location.origin);
  const isInsecureOnHttps =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    /^http:\/\//i.test(effectiveRawUrl);
  const isHlsStream = Boolean(options.forceHls) || /\.m3u8(\?|$)/i.test(effectiveRawUrl);
  const desktopBridge = !options.transmux ? getDesktopBridgeInfo() : null;
  // Direct non-HLS MP4/MKV/Debrid files stream directly from CDN first instead of hopping through the Worker proxy.
  // HLS playlists require CORS for fetch(), and http:// streams on https:// pages trigger mixed-content / SSL errors,
  // so route both through the Worker proxy upfront when available.
  const shouldApplyProxyUpfront = Boolean(
    !options.transmux &&
      isExternal &&
      (options.forceCorsProxy ||
        isInsecureOnHttps ||
        (!isIos && options.useCorsProxy && isHlsStream)),
  );
  const usingDesktopDirect = Boolean(desktopBridge && !isHlsStream && options.disableAnonymousCors);
  const resolvedUrl =
    options.transmux
      ? effectiveRawUrl
      : shouldApplyProxyUpfront
        ? buildProxyStreamUrl(effectiveRawUrl)
        : usingDesktopDirect
          ? `${desktopBridge!.transmuxUrl}/direct?url=${encodeURIComponent(effectiveRawUrl)}`
          : effectiveRawUrl;

  if (!isIos && (shouldApplyProxyUpfront || options.transmux || usingDesktopDirect) && isExternal) {
    videoEl.crossOrigin = 'anonymous';
  } else {
    videoEl.removeAttribute('crossorigin');
  }

  if (isHlsStream && !isIos && Hls.isSupported()) {
    const lowLat = Boolean(options.lowLatencyLive);
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: Boolean(options.isLive),
      ...(options.isLive
        ? {
            liveSyncDurationCount: lowLat ? 1 : 2,
            liveMaxLatencyDurationCount: lowLat ? 2.5 : 4.5,
            maxLiveSyncPlaybackRate: lowLat ? 1.25 : 1.1,
            maxBufferLength: lowLat ? 6 : 14,
            maxMaxBufferLength: lowLat ? 12 : 24,
            backBufferLength: 60,
          }
        : {
            maxBufferLength: 24,
            maxMaxBufferLength: 40,
          }),
    });
    activeHlsInstance = hls;
    hls.loadSource(resolvedUrl);
    hls.attachMedia(videoEl);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (startSec > 0) {
        videoEl.currentTime = startSec;
      }
      if (typeof options.playbackRate === 'number' && options.playbackRate > 0) {
        videoEl.playbackRate = options.playbackRate;
      }
      safePlay(videoEl);
    });
    hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (!data.fatal || options.transmux || !isExternal) return;
      if (!shouldApplyProxyUpfront) {
        void mountSinglePlayer(videoEl, rawUrl, {
          ...options,
          useCorsProxy: true,
          forceCorsProxy: true,
          triedDirectHlsFallback: true,
        });
      } else if (!isInsecureOnHttps && !options.triedDirectHlsFallback) {
        // Reverse fallback for CDNs that block Cloudflare Worker IPs (403)
        void mountSinglePlayer(videoEl, rawUrl, {
          ...options,
          useCorsProxy: false,
          forceCorsProxy: false,
          triedDirectHlsFallback: true,
        });
      }
    });
    return;
  }

  videoEl.preload = 'auto';
  videoEl.playsInline = true;
  videoEl.setAttribute('playsinline', 'true');
  videoEl.setAttribute('webkit-playsinline', 'true');
  videoEl.setAttribute('x-webkit-airplay', 'allow');

  const onLoadedMeta = () => {
    delete videoEl.dataset.proxyRetryPending;
    if (startSec > 0) {
      videoEl.currentTime = startSec;
    }
    if (typeof options.playbackRate === 'number' && options.playbackRate > 0) {
      videoEl.playbackRate = options.playbackRate;
    }
    if (videoEl.paused) {
      safePlay(videoEl);
    }
  };
  const onNativeError = () => {
    if (!isExternal || options.transmux) {
      delete videoEl.dataset.proxyRetryPending;
      return;
    }
    if (isIos) {
      if (!shouldApplyProxyUpfront && !options.forceCorsProxy) {
        videoEl.dataset.proxyRetryPending = '1';
        void mountSinglePlayer(videoEl, rawUrl, { ...options, forceCorsProxy: true });
        return;
      }
      delete videoEl.dataset.proxyRetryPending;
      return;
    }
    if (!shouldApplyProxyUpfront && !options.disableAnonymousCors) {
      videoEl.dataset.proxyRetryPending = '1';
      void mountSinglePlayer(videoEl, rawUrl, { ...options, disableAnonymousCors: true });
    } else if (!shouldApplyProxyUpfront && !options.forceCorsProxy) {
      videoEl.dataset.proxyRetryPending = '1';
      void mountSinglePlayer(videoEl, rawUrl, { ...options, forceCorsProxy: true });
    } else if (!options.forceHls && Hls.isSupported()) {
      // Extensionless IPTV/sports endpoints (e.g. /play/token) often return HLS playlists
      videoEl.dataset.proxyRetryPending = '1';
      void mountSinglePlayer(videoEl, rawUrl, {
        ...options,
        forceCorsProxy: true,
        forceHls: true,
      });
    } else {
      delete videoEl.dataset.proxyRetryPending;
    }
  };

  if (options.forceCorsProxy || options.disableAnonymousCors || options.forceHls) {
    delete videoEl.dataset.proxyRetryPending;
  }
  videoEl.addEventListener('loadedmetadata', onLoadedMeta, { once: true });
  videoEl.addEventListener('error', onNativeError, { once: true });
  videoEl.src = resolvedUrl;
  videoEl.load();
  safePlay(videoEl);
}

export async function switchActiveSource(
  videoEl: HTMLVideoElement | null,
  rawUrl: string,
  options: {
    title: string;
    positionSec: number;
    isLive?: boolean;
    lowLatencyLive?: boolean;
    useCorsProxy?: boolean;
    forceCorsProxy?: boolean;
    volume?: number;
    muted?: boolean;
    playbackRate?: number;
    aspectMode?: 'contain' | 'cover' | 'fill';
    preferredAudioLang?: string;
    transmux?: TransmuxPlayerOption;
    onAutoplayBlocked?: () => void;
    onTransmuxSessionReady?: (session: CitadelHlsSessionResult) => void;
    onTransmuxError?: (error: string) => void;
  },
): Promise<void> {
  if (isNativeAndroidTv()) {
    await ExoPlayerNative.switchSource({
      url: rawUrl,
      positionSec: options.isLive ? 0 : options.positionSec,
      isLive: options.isLive ?? false,
      lowLatencyLive: Boolean(options.lowLatencyLive),
      preferredAudioLang: options.preferredAudioLang,
      aspectMode: options.aspectMode,
      volume: typeof options.volume === 'number' ? Math.max(0, Math.min(1, options.volume)) : 1,
      muted: Boolean(options.muted),
      playbackRate: typeof options.playbackRate === 'number' ? Math.max(0.25, Math.min(3, options.playbackRate)) : 1,
    });
    return;
  }
  await mountSinglePlayer(videoEl, rawUrl, options);
}

export function setActivePlayerSpeed(videoEl: HTMLVideoElement | null, rate: number): void {
  const safeRate = Math.max(0.25, Math.min(3, rate));
  if (isNativeAndroidTv()) {
    void ExoPlayerNative.setSpeed({ rate: safeRate }).catch(() => {});
    return;
  }
  if (!videoEl) return;
  videoEl.playbackRate = safeRate;
}

export function setActivePlayerAspectMode(mode: 'contain' | 'cover' | 'fill'): void {
  if (isNativeAndroidTv()) {
    void ExoPlayerNative.setAspectMode({ mode }).catch(() => {});
  }
}

export async function pauseActivePlayer(videoEl: HTMLVideoElement | null): Promise<void> {
  if (isNativeAndroidTv()) {
    await ExoPlayerNative.pause();
    return;
  }
  videoEl?.pause();
}

export async function resumeActivePlayer(videoEl: HTMLVideoElement | null): Promise<void> {
  if (isNativeAndroidTv()) {
    await ExoPlayerNative.resume();
    return;
  }
  if (videoEl) {
    await videoEl.play().catch(() => {});
  }
}

export async function seekActivePlayer(
  videoEl: HTMLVideoElement | null,
  positionSec: number,
): Promise<void> {
  const safePos = Math.max(0, positionSec);
  if (isNativeAndroidTv()) {
    await ExoPlayerNative.seekTo({ positionSec: safePos });
    return;
  }
  if (activeTransmuxCtx && videoEl) {
    const ctx = activeTransmuxCtx;
    if (ctx.useHls && safePos >= ctx.baseOffsetSec) {
      const targetLocalSec = safePos - ctx.baseOffsetSec;
      const bufferedEnd =
        videoEl.buffered.length > 0 ? videoEl.buffered.end(videoEl.buffered.length - 1) : 0;
      const dur = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
      const maxLocal = Math.max(bufferedEnd, dur);
      if (targetLocalSec <= maxLocal + 2) {
        videoEl.currentTime = Math.min(Math.max(0, maxLocal - 0.1), targetLocalSec);
        return;
      }
    }
    await mountSinglePlayer(videoEl, ctx.rawUrl, {
      title: ctx.title,
      positionSec: safePos,
      volume: ctx.volume,
      muted: ctx.muted,
      playbackRate: ctx.playbackRate,
      preferredAudioLang: ctx.preferredAudioLang,
      onAutoplayBlocked: ctx.onAutoplayBlocked,
      onTransmuxSessionReady: ctx.onTransmuxSessionReady,
      onTransmuxError: ctx.onTransmuxError,
      transmux: {
        serverUrl: ctx.serverUrl,
        kind: 'citadel',
        audioIdx: ctx.audioIdx,
        durationSec: ctx.durationSec,
        isHevc: ctx.isHevc,
        vcodec: ctx.vcodec,
        useHls: ctx.useHls,
        explicitAudio: ctx.explicitAudio,
      },
    });
    return;
  }
  if (videoEl) {
    videoEl.currentTime = Math.min(videoEl.duration || 99999, safePos);
  }
}

export function getActivePlayerPositionSync(videoEl: HTMLVideoElement | null): {
  positionSec: number;
  durationSec: number;
} {
  if (activeTransmuxCtx) {
    const elDur = videoEl?.duration && Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
    return {
      positionSec: activeTransmuxCtx.baseOffsetSec + (videoEl?.currentTime ?? 0),
      durationSec: activeTransmuxCtx.durationSec || elDur,
    };
  }
  const dur = videoEl?.duration && Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
  return {
    positionSec: videoEl?.currentTime ?? 0,
    durationSec: dur,
  };
}

export async function getActivePlayerPosition(
  videoEl: HTMLVideoElement | null,
): Promise<{
  positionSec: number;
  durationSec: number;
  isPlaying: boolean;
  isBuffering?: boolean;
  behindLiveSec?: number;
  liveSeekable?: boolean;
}> {
  if (isNativeAndroidTv()) {
    try {
      return await ExoPlayerNative.getPosition();
    } catch {
      return { positionSec: 0, durationSec: 0, isPlaying: false };
    }
  }
  if (activeTransmuxCtx) {
    const elDur = videoEl?.duration && Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
    return {
      positionSec: activeTransmuxCtx.baseOffsetSec + (videoEl?.currentTime ?? 0),
      durationSec: activeTransmuxCtx.durationSec || elDur,
      isPlaying: Boolean(videoEl && !videoEl.paused),
    };
  }
  return {
    positionSec: videoEl?.currentTime ?? 0,
    durationSec: videoEl?.duration || 0,
    isPlaying: Boolean(videoEl && !videoEl.paused),
  };
}

export function setActivePlayerVolume(
  videoEl: HTMLVideoElement | null,
  volume: number,
  muted: boolean,
): void {
  const safeVolume = Math.max(0, Math.min(1, volume));
  if (isNativeAndroidTv()) {
    void ExoPlayerNative.setVolume({ volume: safeVolume, muted }).catch(() => {});
    return;
  }
  if (!videoEl) return;
  videoEl.volume = safeVolume;
  videoEl.muted = muted;
}

interface NativeAudioTrackLike {
  id?: string;
  label?: string;
  language?: string;
  enabled?: boolean;
}

export async function getPlayerTracks(): Promise<{
  audio: Array<{ id: string; label: string; lang?: string; enabled?: boolean }>;
  subtitles: Array<{ id: string; label: string; lang?: string }>;
}> {
  if (isNativeAndroidTv()) {
    try {
      return await ExoPlayerNative.getTracks();
    } catch {
      return { audio: [], subtitles: [] };
    }
  }

  let audio: Array<{ id: string; label: string; lang?: string; enabled?: boolean }> = [];
  let subtitles: Array<{ id: string; label: string; lang?: string }> = [];

  if (activeTransmuxCtx && activeTransmuxCtx.probedAudioTracks.length > 0) {
    audio = activeTransmuxCtx.probedAudioTracks.map((t) => ({
      id: `transmux-${t.audioIdx}`,
      label: t.label,
      lang: t.lang,
      enabled: activeTransmuxCtx?.audioIdx === t.audioIdx,
    }));
  }

  if (activeHlsInstance) {
    if (audio.length === 0) {
      audio = (activeHlsInstance.audioTracks ?? []).map((t, idx) => {
        const name = t.name || `Audio ${idx + 1}`;
        const label =
          t.lang && !name.toLowerCase().includes(t.lang.toLowerCase()) ? `${name} (${t.lang})` : name;
        return {
          id: String(idx),
          label,
          lang: t.lang,
          enabled: activeHlsInstance?.audioTrack === idx,
        };
      });
    }
    subtitles = (activeHlsInstance.subtitleTracks ?? []).map((t, idx) => ({
      id: String(idx),
      label: t.name || t.lang || `Subtitle ${idx + 1}`,
      lang: t.lang,
    }));
  }

  // Fallback for browsers supporting HTML5 video.audioTracks (Safari, Edge, some Android WebViews)
  if (audio.length === 0 && activeVideoEl) {
    const nativeTracks = (activeVideoEl as HTMLVideoElement & {
      audioTracks?: ArrayLike<NativeAudioTrackLike>;
    }).audioTracks;
    if (nativeTracks && nativeTracks.length > 0) {
      for (let i = 0; i < nativeTracks.length; i++) {
        const t = nativeTracks[i];
        const base = t.label || t.language || `Audio ${i + 1}`;
        const label =
          t.language && t.label && !t.label.toLowerCase().includes(t.language.toLowerCase())
            ? `${base} (${t.language})`
            : base;
        audio.push({
          id: `native-${i}`,
          label,
          lang: t.language,
          enabled: t.enabled,
        });
      }
    }
  }

  return { audio, subtitles };
}

export async function selectPlayerTrack(
  kind: 'audio' | 'subtitle',
  trackId: string,
): Promise<void> {
  if (isNativeAndroidTv()) {
    await ExoPlayerNative.selectTrack({ kind, trackId });
    return;
  }
  if (kind === 'audio' && trackId.startsWith('transmux-') && activeTransmuxCtx && activeVideoEl) {
    const newAudioIdx = Number(trackId.replace('transmux-', ''));
    if (Number.isFinite(newAudioIdx)) {
      const ctx = activeTransmuxCtx;
      const pos = ctx.baseOffsetSec + (activeVideoEl.currentTime || 0);
      await mountSinglePlayer(activeVideoEl, ctx.rawUrl, {
        title: ctx.title,
        positionSec: pos,
        volume: ctx.volume,
        muted: ctx.muted,
        playbackRate: ctx.playbackRate,
        preferredAudioLang: ctx.preferredAudioLang,
        onAutoplayBlocked: ctx.onAutoplayBlocked,
        onTransmuxSessionReady: ctx.onTransmuxSessionReady,
        onTransmuxError: ctx.onTransmuxError,
        transmux: {
          serverUrl: ctx.serverUrl,
          kind: 'citadel',
          audioIdx: newAudioIdx,
          durationSec: ctx.durationSec,
          isHevc: ctx.isHevc,
          vcodec: ctx.vcodec,
          useHls: ctx.useHls,
          explicitAudio: true,
        },
      });
    }
    return;
  }
  if (kind === 'audio' && trackId.startsWith('native-') && activeVideoEl) {
    const targetIdx = Number(trackId.replace('native-', ''));
    const nativeTracks = (activeVideoEl as HTMLVideoElement & {
      audioTracks?: ArrayLike<NativeAudioTrackLike>;
    }).audioTracks;
    if (nativeTracks && Number.isFinite(targetIdx)) {
      for (let i = 0; i < nativeTracks.length; i++) {
        nativeTracks[i].enabled = i === targetIdx;
      }
    }
    return;
  }
  if (!activeHlsInstance) return;
  const idx = Number(trackId);
  if (!Number.isFinite(idx)) return;
  if (kind === 'audio') {
    activeHlsInstance.audioTrack = idx;
  } else {
    activeHlsInstance.subtitleTrack = idx;
  }
}

const LANG_ISO_CODES: Record<string, string[]> = {
  english: ['en', 'eng', 'english'],
  spanish: ['es', 'spa', 'esp', 'spanish', 'lat', 'latino'],
  french: ['fr', 'fra', 'fre', 'french', 'vff', 'vfq'],
  german: ['de', 'deu', 'ger', 'german', 'deutsch'],
  italian: ['it', 'ita', 'italian', 'italiano'],
  portuguese: ['pt', 'por', 'pob', 'portuguese'],
  japanese: ['ja', 'jpn', 'japanese'],
  korean: ['ko', 'kor', 'korean'],
  hindi: ['hi', 'hin', 'hindi'],
  russian: ['ru', 'rus', 'russian'],
  polish: ['pl', 'pol', 'polish'],
  dutch: ['nl', 'nld', 'dut', 'dutch'],
  turkish: ['tr', 'tur', 'turkish'],
  arabic: ['ar', 'ara', 'arabic'],
  chinese: ['zh', 'zho', 'chi', 'chinese', 'cmn'],
  ukrainian: ['uk', 'ukr', 'ukrainian'],
};

export async function autoSelectEmbeddedAudioByLang(targetLang: string): Promise<string | null> {
  const tracks = await getPlayerTracks();
  if (tracks.audio.length <= 1) {
    return tracks.audio[0]?.id ?? null;
  }
  const norm = targetLang.trim().toLowerCase();
  if (!norm || norm === 'original') {
    return tracks.audio.find((t) => t.enabled)?.id ?? tracks.audio[0]?.id ?? null;
  }
  const aliases = LANG_ISO_CODES[norm] ?? [norm];
  const hit = tracks.audio.find((t) => {
    const hay = `${t.label} ${t.lang ?? ''}`.toLowerCase();
    return aliases.some((a) => new RegExp(`\\b${a}\\b`, 'i').test(hay));
  });
  if (hit) {
    await selectPlayerTrack('audio', hit.id);
    return hit.id;
  }
  return tracks.audio.find((t) => t.enabled)?.id ?? tracks.audio[0]?.id ?? null;
}

export async function stopActivePlayer(): Promise<void> {
  if (isNativeAndroidTv()) {
    setNativeVideoActiveClass(false);
    await ExoPlayerNative.stop();
    return;
  }
  destroyActiveWebPlayer();
}

/**
 * Lightweight multi-window (multiview) playback: each tile gets its own <video> element
 * and its own hls.js instance, independent of the singleton `activeVideoEl` used by the
 * main fullscreen player. Returns a stop function that tears down the tile cleanly.
 */
export async function mountMultiviewPlayer(
  videoEl: HTMLVideoElement,
  rawUrl: string,
  options: {
    useCorsProxy?: boolean;
    muted?: boolean;
    isLive?: boolean;
  } = {},
): Promise<() => void> {
  const stopped = { value: false };

  if (isNativeAndroidTv()) {
    // Native ExoPlayer is a singleton; multiview tiles fall back to a muted preview.
    return () => {};
  }

  const isIos = isIosDevice();
  const isExternal =
    /^https?:\/\//i.test(rawUrl) && !rawUrl.startsWith(window.location.origin);
  const isHlsStream = /\.m3u8(\?|$)/i.test(rawUrl);
  const shouldProxy = Boolean(!isIos && options.useCorsProxy && isExternal && isHlsStream);
  const resolvedUrl = shouldProxy ? buildProxyStreamUrl(rawUrl) : rawUrl;

  videoEl.muted = options.muted !== false;
  videoEl.playsInline = true;
  videoEl.setAttribute('playsinline', 'true');
  videoEl.setAttribute('webkit-playsinline', 'true');
  videoEl.preload = 'auto';

  if (shouldProxy && isExternal) {
    videoEl.crossOrigin = 'anonymous';
  } else {
    videoEl.removeAttribute('crossorigin');
  }

  let hls: Hls | null = null;
  let fallbackAttempted = false;

  const safePlay = () => {
    if (stopped.value) return;
    void videoEl.play().catch(() => {});
  };

  const attachNative = (url: string) => {
    videoEl.src = url;
    videoEl.load();
    safePlay();
  };

  if (isHlsStream && !isIos && Hls.isSupported()) {
    hls = new Hls({
      enableWorker: true,
      lowLatencyMode: Boolean(options.isLive),
      maxBufferLength: 16,
      maxMaxBufferLength: 24,
    });
    hls.loadSource(resolvedUrl);
    hls.attachMedia(videoEl);
    hls.on(Hls.Events.MANIFEST_PARSED, () => safePlay());
    hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (!data.fatal || stopped.value) return;
      if (!shouldProxy && !fallbackAttempted && isExternal) {
        fallbackAttempted = true;
        const proxyUrl = buildProxyStreamUrl(rawUrl);
        hls?.loadSource(proxyUrl);
        return;
      }
      videoEl.pause();
    });
  } else {
    attachNative(resolvedUrl);
  }

  return () => {
    stopped.value = true;
    if (hls) {
      hls.destroy();
      hls = null;
    }
    try {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    } catch {
      // element already detached
    }
  };
}

export async function captureCurrentVideoFrame(
  videoEl: HTMLVideoElement | null,
  options?: { maxWidth?: number; quality?: number },
): Promise<{ base64?: string; tainted?: boolean }> {
  if (isNativeAndroidTv()) {
    try {
      const { base64 } = await ExoPlayerNative.captureFrame();
      return { base64, tainted: false };
    } catch {
      return { base64: undefined, tainted: false };
    }
  }

  if (!videoEl || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
    return { base64: undefined, tainted: false };
  }

  try {
    const canvas = document.createElement('canvas');
    const maxW = options?.maxWidth ?? 1024;
    const quality = options?.quality ?? 0.8;
    const targetWidth = Math.min(maxW, videoEl.videoWidth);
    const targetHeight = Math.round((videoEl.videoHeight / videoEl.videoWidth) * targetWidth);
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { base64: undefined, tainted: false };
    ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
    return { base64: canvas.toDataURL('image/jpeg', quality), tainted: false };
  } catch {
    return { base64: undefined, tainted: true };
  }
}

export function captureZoomCropFromVideo(
  videoEl: HTMLVideoElement | null,
  normX: number,
  normY: number,
): { base64?: string; tainted?: boolean } {
  if (!videoEl || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
    return { base64: undefined, tainted: false };
  }
  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
  const minDim = Math.min(vw, vh);
  const cropSize = Math.min(minDim, Math.max(120, Math.round(minDim * 0.34)));
  const cx = Math.max(0, Math.min(1, normX)) * vw;
  const cy = Math.max(0, Math.min(1, normY)) * vh;
  const sx = Math.max(0, Math.min(vw - cropSize, Math.round(cx - cropSize / 2)));
  const sy = Math.max(0, Math.min(vh - cropSize, Math.round(cy - cropSize / 2)));
  const outSize = Math.min(640, cropSize);

  try {
    const canvas = document.createElement('canvas');
    canvas.width = outSize;
    canvas.height = outSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { base64: undefined, tainted: false };
    ctx.drawImage(videoEl, sx, sy, cropSize, cropSize, 0, 0, outSize, outSize);
    return { base64: canvas.toDataURL('image/jpeg', 0.88), tainted: false };
  } catch {
    return { base64: undefined, tainted: true };
  }
}

export async function captureProxiedVideoFrame(
  rawUrl: string,
  timestampSec: number,
  timeoutMs = 9000,
  options?: { prevDeltaSec?: number; crop?: { x: number; y: number } },
): Promise<{ base64?: string; previousFrameBase64?: string; zoomCropBase64?: string }> {
  if (!rawUrl || isNativeAndroidTv() || typeof document === 'undefined') {
    return {};
  }
  // HLS streams require hls.js; direct proxying via <video src> applies to MP4/MKV/direct URLs
  if (/\.m3u8(\?|$)/i.test(rawUrl)) {
    return {};
  }

  const desktop = getDesktopBridgeInfo();
  // Legacy Electron exposes /direct. The Windows Rust shell's local server is a
  // thumbnail-only server (no /direct), so route captures through the Worker proxy.
  const hasElectronDirect = Boolean(
    desktop?.transmuxUrl && !desktop.mpv && !desktop.embeddedMpv,
  );
  const proxiedUrl = hasElectronDirect
    ? `${normalizeTransmuxBase(desktop!.transmuxUrl!)}/direct?url=${encodeURIComponent(rawUrl)}`
    : buildProxyStreamUrl(rawUrl);

  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.crossOrigin = 'anonymous';
    v.preload = 'auto';

    let settled = false;
    let mainBase64: string | undefined;
    let zoomBase64: string | undefined;
    let prevTimer: ReturnType<typeof setTimeout> | null = null;
    let phase: 'main' | 'prev' = 'main';

    const finish = (result: {
      base64?: string;
      previousFrameBase64?: string;
      zoomCropBase64?: string;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (prevTimer) clearTimeout(prevTimer);
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('loadeddata', onData);
      v.removeEventListener('seeked', onSeeked);
      v.removeEventListener('error', onErr);
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {
        // ignore cleanup error
      }
      resolve(result);
    };

    const drawCanvas = (maxWidth: number, quality: number): string | undefined => {
      if (v.videoWidth === 0 || v.videoHeight === 0) return undefined;
      const canvas = document.createElement('canvas');
      const targetWidth = Math.min(maxWidth, v.videoWidth);
      const targetHeight = Math.round((v.videoHeight / v.videoWidth) * targetWidth);
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(v, 0, 0, targetWidth, targetHeight);
      return canvas.toDataURL('image/jpeg', quality);
    };

    const handleMainReady = () => {
      if (settled) return;
      try {
        mainBase64 = drawCanvas(1024, 0.8);
        if (options?.crop && mainBase64) {
          zoomBase64 = captureZoomCropFromVideo(v, options.crop.x, options.crop.y).base64;
        }
        const prevDelta = options?.prevDeltaSec ?? 0;
        if (
          mainBase64 &&
          prevDelta > 0 &&
          timestampSec > 4 &&
          Number.isFinite(v.duration) &&
          v.duration > 5
        ) {
          phase = 'prev';
          const prevTarget = Math.max(0, timestampSec - prevDelta);
          prevTimer = setTimeout(() => {
            finish({ base64: mainBase64, zoomCropBase64: zoomBase64 });
          }, 2500);
          v.currentTime = prevTarget;
          return;
        }
        finish({ base64: mainBase64, zoomCropBase64: zoomBase64 });
      } catch {
        finish({});
      }
    };

    const handlePrevReady = () => {
      if (settled) return;
      let prevBase64: string | undefined;
      try {
        prevBase64 = drawCanvas(480, 0.68);
      } catch {
        prevBase64 = undefined;
      }
      finish({
        base64: mainBase64,
        zoomCropBase64: zoomBase64,
        previousFrameBase64: prevBase64,
      });
    };

    const onSeeked = () => {
      if (phase === 'prev') handlePrevReady();
      else handleMainReady();
    };

    const onErr = () => {
      if (phase === 'prev' && mainBase64) {
        finish({ base64: mainBase64, zoomCropBase64: zoomBase64 });
      } else {
        finish({});
      }
    };

    const onMeta = () => {
      if (timestampSec > 0.5 && Number.isFinite(v.duration) && v.duration > 1) {
        v.currentTime = Math.min(timestampSec, Math.max(0, v.duration - 0.5));
      }
    };

    const onData = () => {
      if (
        phase === 'main' &&
        (timestampSec <= 0.5 || !Number.isFinite(v.duration) || v.duration <= 1)
      ) {
        handleMainReady();
      }
    };

    const timer = setTimeout(() => {
      if (mainBase64) finish({ base64: mainBase64, zoomCropBase64: zoomBase64 });
      else finish({});
    }, timeoutMs);
    v.addEventListener('seeked', onSeeked);
    v.addEventListener('loadedmetadata', onMeta, { once: true });
    v.addEventListener('loadeddata', onData, { once: true });
    v.addEventListener('error', onErr);
    v.src = proxiedUrl;
    v.load();
  });
}

export interface LiveWindowInfo {
  seekableStart: number;
  seekableEnd: number;
  currentTime: number;
  behindLiveSec: number;
  isSeekable: boolean;
}

export function getLiveWindowInfo(videoEl: HTMLVideoElement | null): LiveWindowInfo {
  if (!videoEl || !videoEl.seekable || videoEl.seekable.length === 0) {
    return {
      seekableStart: 0,
      seekableEnd: 0,
      currentTime: videoEl?.currentTime ?? 0,
      behindLiveSec: 0,
      isSeekable: false,
    };
  }
  try {
    const start = videoEl.seekable.start(0);
    const end = videoEl.seekable.end(videoEl.seekable.length - 1);
    const cur = videoEl.currentTime || 0;
    const valid = Number.isFinite(start) && Number.isFinite(end) && end - start > 2;
    return {
      seekableStart: valid ? start : 0,
      seekableEnd: valid ? end : 0,
      currentTime: cur,
      behindLiveSec: valid ? Math.max(0, end - cur) : 0,
      isSeekable: valid,
    };
  } catch {
    return {
      seekableStart: 0,
      seekableEnd: 0,
      currentTime: videoEl.currentTime || 0,
      behindLiveSec: 0,
      isSeekable: false,
    };
  }
}

export async function seekLivePlayerBy(
  videoEl: HTMLVideoElement | null,
  deltaSec: number,
  options?: { lowLatency?: boolean },
): Promise<{ ok: boolean; seekable: boolean; positionSec?: number; behindLiveSec?: number }> {
  const lowLatency = Boolean(options?.lowLatency);
  if (isNativeAndroidTv()) {
    try {
      return await ExoPlayerNative.seekLiveBy({ deltaSec, lowLatency });
    } catch {
      return { ok: false, seekable: false };
    }
  }
  const win = getLiveWindowInfo(videoEl);
  if (!videoEl || !win.isSeekable) {
    return { ok: false, seekable: false };
  }
  const edgeMargin = lowLatency ? 0.5 : 1.5;
  const maxPos = Math.max(win.seekableStart, win.seekableEnd - edgeMargin);
  const target = Math.max(win.seekableStart, Math.min(maxPos, win.currentTime + deltaSec));
  try {
    videoEl.currentTime = target;
    return {
      ok: true,
      seekable: true,
      positionSec: target,
      behindLiveSec: Math.max(0, win.seekableEnd - target),
    };
  } catch {
    return { ok: false, seekable: false };
  }
}

export interface SyncLiveEdgeResult {
  ok: boolean;
  jumpedSec: number;
  alreadyAtEdge: boolean;
  reconnected?: boolean;
}

/**
 * Snap an active live stream forward to the true live edge without flushing
 * buffered data or jumping backward to HLS.js's conservative 3-segment offset.
 */
export async function syncActivePlayerToLiveEdge(
  videoEl: HTMLVideoElement | null,
  rawUrl?: string,
  useCorsProxy = true,
  lowLatency = false,
): Promise<SyncLiveEdgeResult> {
  if (isNativeAndroidTv()) {
    try {
      const res = await ExoPlayerNative.syncLiveEdge({ lowLatency });
      return {
        ok: true,
        jumpedSec: res.jumpedSec ?? 0,
        alreadyAtEdge: Boolean(res.alreadyAtEdge),
        reconnected: Boolean(res.reconnected),
      };
    } catch {
      return { ok: false, jumpedSec: 0, alreadyAtEdge: false };
    }
  }

  const edgeMargin = lowLatency ? 0.5 : 1.5;
  if (videoEl && videoEl.seekable && videoEl.seekable.length > 0) {
    try {
      const end = videoEl.seekable.end(videoEl.seekable.length - 1);
      if (Number.isFinite(end) && end > 0) {
        const cur = videoEl.currentTime || 0;
        const target = Math.max(0, end - edgeMargin);
        if (target > cur + 0.4) {
          videoEl.currentTime = target;
          void videoEl.play().catch(() => {});
          return { ok: true, jumpedSec: Math.max(0, target - cur), alreadyAtEdge: false };
        }
        if (videoEl.readyState >= 2) {
          void videoEl.play().catch(() => {});
          return { ok: true, jumpedSec: 0, alreadyAtEdge: true };
        }
      }
    } catch {
      // Fall through to reload / remount
    }
  }

  if (activeHlsInstance && videoEl) {
    try {
      activeHlsInstance.startLoad(-1);
      void videoEl.play().catch(() => {});
      return { ok: true, jumpedSec: 0, alreadyAtEdge: false, reconnected: true };
    } catch {
      // Fall through to remount
    }
  }

  if (videoEl && rawUrl) {
    await mountSinglePlayer(videoEl, rawUrl, {
      title: 'Live',
      isLive: true,
      lowLatencyLive: lowLatency,
      useCorsProxy,
    });
    return { ok: true, jumpedSec: 0, alreadyAtEdge: false, reconnected: true };
  }

  return { ok: false, jumpedSec: 0, alreadyAtEdge: false };
}
