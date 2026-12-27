import type {
  AudioTrack,
  MoviPlayer,
  PlayerState,
  SubtitleCue,
  SubtitleTrack,
} from 'movi-player/player';

export interface MoviTrackSummary {
  id: string;
  label: string;
  lang?: string;
  selected?: boolean;
}

export interface MoviMountOptions {
  startSec?: number;
  volume?: number;
  muted?: boolean;
  playbackRate?: number;
  fitMode?: 'contain' | 'cover' | 'fill';
  preferredAudioLang?: string;
  isMobile?: boolean;
  loadTimeoutMs?: number;
  onTimeUpdate?: (posSec: number, durSec: number) => void;
  onStateChange?: (state: {
    playing: boolean;
    paused: boolean;
    buffering: boolean;
    ended: boolean;
  }) => void;
  onTracksReady?: (tracks: {
    audio: MoviTrackSummary[];
    subtitles: MoviTrackSummary[];
  }) => void;
  onSubtitleCue?: (text: string) => void;
  onAutoplayBlocked?: () => void;
  onDecodeMode?: (info: { software: boolean; reason: string | null }) => void;
  onError?: (message: string) => void;
}

let activeMovi: MoviPlayer | null = null;
let activeMoviCanvas: HTMLCanvasElement | null = null;
let activeMoviResizeObserver: ResizeObserver | null = null;
let activeMoviGeneration = 0;
let activeSelectedAudioId: number | null = null;
let activeSelectedSubId: number | null = null;

export function isMoviWebCodecsSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof (window as unknown as { VideoDecoder?: unknown }).VideoDecoder === 'function';
}

export function isMoviActive(): boolean {
  return activeMovi !== null;
}

export function destroyMoviPlayer(): void {
  activeMoviGeneration += 1;
  if (activeMoviResizeObserver) {
    try {
      activeMoviResizeObserver.disconnect();
    } catch {
      // ignore disconnect error
    }
    activeMoviResizeObserver = null;
  }
  const inst = activeMovi;
  activeMovi = null;
  activeMoviCanvas = null;
  activeSelectedAudioId = null;
  activeSelectedSubId = null;
  if (inst) {
    try {
      inst.pause();
    } catch {
      // ignore pause error on teardown
    }
    try {
      inst.destroy();
    } catch {
      // ignore destroy error
    }
  }
}

function buildAudioLabel(t: AudioTrack, idx: number): string {
  const parts = [
    t.label || (t.language ? t.language.toUpperCase() : `Track ${idx + 1}`),
    t.codec ? t.codec.toUpperCase() : null,
    t.channels ? `${t.channels}ch` : null,
  ].filter(Boolean);
  return parts.join(' · ');
}

function buildSubtitleLabel(t: SubtitleTrack, idx: number): string {
  const parts = [
    t.label || (t.language ? t.language.toUpperCase() : `Subtitle ${idx + 1}`),
    t.codec ? t.codec.toUpperCase() : null,
  ].filter(Boolean);
  return parts.join(' · ');
}

function pickPreferredAudioTrack(
  tracks: AudioTrack[],
  preferredIsoLang?: string,
): AudioTrack | undefined {
  if (!preferredIsoLang || tracks.length <= 1) return tracks[0];
  const code = preferredIsoLang.trim().toLowerCase();
  const aliases =
    {
      en: ['en', 'eng', 'english'],
      es: ['es', 'spa', 'esp', 'spanish', 'lat', 'latino'],
      fr: ['fr', 'fra', 'fre', 'french', 'vff', 'vfq'],
      de: ['de', 'deu', 'ger', 'german', 'deutsch'],
      it: ['it', 'ita', 'italian'],
      pt: ['pt', 'por', 'pob', 'portuguese'],
      ja: ['ja', 'jpn', 'japanese'],
      ko: ['ko', 'kor', 'korean'],
      hi: ['hi', 'hin', 'hindi'],
      ru: ['ru', 'rus', 'russian'],
      pl: ['pl', 'pol', 'polish'],
      nl: ['nl', 'nld', 'dut', 'dutch'],
      tr: ['tr', 'tur', 'turkish'],
      ar: ['ar', 'ara', 'arabic'],
      zh: ['zh', 'zho', 'chi', 'chinese', 'cmn'],
      uk: ['uk', 'ukr', 'ukrainian'],
    }[code] ?? [code];
  const found = tracks.find((t) => {
    const hay = `${t.language ?? ''} ${t.label ?? ''}`.toLowerCase();
    return aliases.some((a) => new RegExp(`\\b${a}\\b`, 'i').test(hay));
  });
  return found ?? tracks[0];
}

function extractTracks(player: MoviPlayer): {
  audio: MoviTrackSummary[];
  subtitles: MoviTrackSummary[];
} {
  const rawAudio = player.getAudioTracks();
  const rawSubs = player.getSubtitleTracks();
  const audio: MoviTrackSummary[] = rawAudio.map((t, idx) => ({
    id: String(t.id),
    label: buildAudioLabel(t, idx),
    lang: t.language,
    selected: activeSelectedAudioId === t.id,
  }));
  const subtitles: MoviTrackSummary[] = rawSubs.map((t, idx) => ({
    id: String(t.id),
    label: buildSubtitleLabel(t, idx),
    lang: t.language,
    selected: activeSelectedSubId === t.id,
  }));
  return { audio, subtitles };
}

export async function mountMoviPlayer(
  canvas: HTMLCanvasElement,
  url: string,
  opts: MoviMountOptions = {},
): Promise<boolean> {
  destroyMoviPlayer();
  const myGen = activeMoviGeneration;

  try {
    const { MoviPlayer: MoviPlayerCtor } = await import('movi-player/player');
    if (myGen !== activeMoviGeneration) return false;
    const player = new MoviPlayerCtor({
      source: { type: 'url', url },
      renderer: 'canvas',
      decoder: 'auto',
      canvas,
      cache: { type: 'lru', maxSizeMB: opts.isMobile ? 16 : 160 },
      enablePreviews: false,
    });
    activeMovi = player;
    activeMoviCanvas = canvas;

    if (typeof ResizeObserver !== 'undefined') {
      activeMoviResizeObserver = new ResizeObserver(() => {
        if (myGen !== activeMoviGeneration || activeMovi !== player) return;
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          try {
            player.resizeCanvas(Math.max(1, Math.round(rect.width)), Math.max(1, Math.round(rect.height)));
          } catch {
            // ignore resize before ready
          }
        }
      });
      activeMoviResizeObserver.observe(canvas);
    }

    player.on('timeUpdate', (timeSec: number) => {
      if (myGen !== activeMoviGeneration) return;
      opts.onTimeUpdate?.(timeSec, player.getDuration() || 0);
    });

    player.on('durationChange', (durSec: number) => {
      if (myGen !== activeMoviGeneration) return;
      opts.onTimeUpdate?.(player.getCurrentTime() || 0, durSec || 0);
    });

    player.on('stateChange', (st: PlayerState) => {
      if (myGen !== activeMoviGeneration) return;
      const intended = player.isPlaybackIntended();
      opts.onStateChange?.({
        playing: st === 'playing' || (intended && st !== 'paused' && st !== 'ended' && st !== 'error'),
        paused: st === 'paused' || (!intended && st === 'ready'),
        buffering: st === 'buffering' || st === 'loading' || st === 'seeking',
        ended: st === 'ended',
      });
    });

    player.on('tracksChange', () => {
      if (myGen !== activeMoviGeneration) return;
      opts.onTracksReady?.(extractTracks(player));
    });

    player.on('subtitle', (cue: SubtitleCue) => {
      if (myGen !== activeMoviGeneration) return;
      opts.onSubtitleCue?.(cue.text ?? '');
    });

    player.on('ended', () => {
      if (myGen !== activeMoviGeneration) return;
      opts.onStateChange?.({ playing: false, paused: true, buffering: false, ended: true });
    });

    player.on('autoplaymuted', () => {
      if (myGen !== activeMoviGeneration) return;
      opts.onAutoplayBlocked?.();
    });

    player.on('error', (err: Error) => {
      if (myGen !== activeMoviGeneration) return;
      opts.onError?.(err?.message || 'MoviPlayer failed to decode this stream.');
    });

    const loadTimeoutMs = opts.loadTimeoutMs ?? (opts.isMobile ? 10_000 : 12_000);
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        player.load(),
        new Promise<never>((_resolve, reject) => {
          timeoutId = setTimeout(() => {
            reject(new Error(`MoviPlayer load timed out after ${loadTimeoutMs}ms`));
          }, loadTimeoutMs);
        }),
      ]);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
    if (myGen !== activeMoviGeneration) {
      try {
        player.destroy();
      } catch {
        // ignore stale destroy
      }
      return false;
    }

    const dur = player.getDuration() || 0;
    const audioTracks = player.getAudioTracks();
    const chosenAudio = pickPreferredAudioTrack(audioTracks, opts.preferredAudioLang);
    if (chosenAudio) {
      activeSelectedAudioId = chosenAudio.id;
      player.selectAudioTrack(chosenAudio.id);
    }

    if (typeof opts.volume === 'number') {
      player.setVolume(Math.max(0, Math.min(1, opts.volume)));
    }
    if (typeof opts.muted === 'boolean') {
      player.setMuted(opts.muted);
    }
    if (typeof opts.playbackRate === 'number' && opts.playbackRate > 0) {
      player.setPlaybackRate(opts.playbackRate);
    }
    if (opts.fitMode) {
      player.setFitMode(opts.fitMode);
    }

    opts.onTracksReady?.(extractTracks(player));
    opts.onTimeUpdate?.(0, dur);

    if (opts.startSec && opts.startSec > 2 && (dur === 0 || opts.startSec < dur - 2)) {
      await player.seek(opts.startSec);
      if (myGen !== activeMoviGeneration) return false;
    }

    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      try {
        player.resizeCanvas(Math.max(1, Math.round(rect.width)), Math.max(1, Math.round(rect.height)));
      } catch {
        // ignore resize error
      }
    }

    try {
      await player.play();
      if (player.isAudioBlockedSuspended()) {
        opts.onAutoplayBlocked?.();
      }
    } catch {
      opts.onAutoplayBlocked?.();
    }

    const reportDecode = () => {
      if (myGen !== activeMoviGeneration || activeMovi !== player) return;
      try {
        opts.onDecodeMode?.({
          software: player.isSoftwareDecoding(),
          reason: player.softwareDecodeReason(),
        });
      } catch {
        // ignore before decoder configures
      }
    };
    reportDecode();
    setTimeout(reportDecode, 1500);

    return true;
  } catch (err) {
    if (myGen === activeMoviGeneration) {
      destroyMoviPlayer();
      opts.onError?.(
        err instanceof Error ? err.message : 'Movi WebCodecs player could not open this source.',
      );
    }
    return false;
  }
}

export function pauseMoviPlayer(): void {
  try {
    activeMovi?.pause();
  } catch {
    // ignore
  }
}

export async function resumeMoviPlayer(options?: { muted?: boolean }): Promise<void> {
  if (!activeMovi) return;
  try {
    if (options?.muted === false && activeMovi.isAudioBlockedSuspended()) {
      activeMovi.setMuted(false);
    }
    await activeMovi.play();
  } catch {
    // ignore autoplay errors
  }
}

export async function seekMoviPlayer(sec: number): Promise<void> {
  if (!activeMovi) return;
  const dur = activeMovi.getDuration() || 0;
  const target = Math.max(0, dur > 0 ? Math.min(dur - 0.5, sec) : sec);
  await activeMovi.seek(target);
}

export function setMoviVolume(volume: number, muted: boolean): void {
  if (!activeMovi) return;
  activeMovi.setVolume(Math.max(0, Math.min(1, volume)));
  activeMovi.setMuted(muted);
}

export function setMoviSpeed(rate: number): void {
  if (!activeMovi) return;
  activeMovi.setPlaybackRate(Math.max(0.25, Math.min(3, rate)));
}

export function setMoviFitMode(mode: 'contain' | 'cover' | 'fill'): void {
  if (!activeMovi) return;
  activeMovi.setFitMode(mode);
}

export function selectMoviAudioTrack(trackId: string): void {
  if (!activeMovi) return;
  const parsed = Number(trackId);
  if (!Number.isFinite(parsed)) return;
  activeSelectedAudioId = parsed;
  activeMovi.selectAudioTrack(parsed);
}

export async function selectMoviSubtitleTrack(trackId: string | null): Promise<void> {
  if (!activeMovi) return;
  if (!trackId || trackId === '-1' || trackId === 'off' || trackId === 'no') {
    activeSelectedSubId = null;
    await activeMovi.selectSubtitleTrack(null);
    return;
  }
  const parsed = Number(trackId);
  if (!Number.isFinite(parsed)) return;
  activeSelectedSubId = parsed;
  await activeMovi.selectSubtitleTrack(parsed);
}

export function setMoviSubtitleDelay(sec: number): void {
  if (!activeMovi) return;
  activeMovi.setSubtitleDelay(sec);
}

export function captureMoviFrame(): { base64?: string; tainted?: boolean } {
  if (!activeMovi && !activeMoviCanvas) return { tainted: false };
  try {
    const frameSource = activeMovi?.getCurrentVideoFrame() ?? activeMoviCanvas;
    if (!frameSource) return { tainted: false };

    let srcW = 1280;
    let srcH = 720;
    if (frameSource instanceof HTMLCanvasElement || frameSource instanceof HTMLVideoElement) {
      srcW =
        frameSource instanceof HTMLVideoElement
          ? frameSource.videoWidth || 1280
          : frameSource.width || 1280;
      srcH =
        frameSource instanceof HTMLVideoElement
          ? frameSource.videoHeight || 720
          : frameSource.height || 720;
    } else if ('displayWidth' in frameSource) {
      srcW = (frameSource as VideoFrame).displayWidth || 1280;
      srcH = (frameSource as VideoFrame).displayHeight || 720;
    }

    const scale = Math.min(1, 1024 / Math.max(1, srcW));
    const outW = Math.max(64, Math.round(srcW * scale));
    const outH = Math.max(64, Math.round(srcH * scale));
    const offscreen = document.createElement('canvas');
    offscreen.width = outW;
    offscreen.height = outH;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return { tainted: false };
    ctx.drawImage(frameSource as CanvasImageSource, 0, 0, outW, outH);
    const base64 = offscreen.toDataURL('image/jpeg', 0.85);
    return { base64, tainted: false };
  } catch {
    return { tainted: false };
  }
}
