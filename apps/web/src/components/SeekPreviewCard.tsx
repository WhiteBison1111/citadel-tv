import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { buildTransmuxThumbUrl, triggerThumbPrewarm } from '../lib/api';

interface SeekPreviewCardProps {
  visible: boolean;
  targetSec: number;
  durationSec: number;
  percent: number;
  playableUrl: string;
  thumbServerUrl?: string;
  fallbackBackdrop?: string;
  deltaLabel?: string;
  playbackSec?: number;
  disableVideoDecoder: boolean;
  pauseVideoDecoder?: boolean;
}

function formatPreviewTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const SeekPreviewCard: React.FC<SeekPreviewCardProps> = ({
  visible,
  targetSec,
  durationSec,
  percent,
  playableUrl,
  thumbServerUrl,
  fallbackBackdrop,
  deltaLabel,
  playbackSec = 0,
  disableVideoDecoder,
  pauseVideoDecoder = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cacheRef = useRef<Map<number, string>>(new Map());
  const activeSeekTargetRef = useRef<number>(0);
  const prewarmedKeyRef = useRef<string>('');
  const prewarmedOnceRef = useRef(false);
  const lastPrewarmAtRef = useRef(0);
  const lastPrewarmFocusRef = useRef(-999);
  const reqSeqRef = useRef<number>(0);

  const [hasMountedDecoder, setHasMountedDecoder] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [isSeeking, setIsSeeking] = useState(false);
  const [videoFrameReady, setVideoFrameReady] = useState(false);
  const [cachedDataUrl, setCachedDataUrl] = useState<string | null>(null);
  const [thumbImgSrc, setThumbImgSrc] = useState<string | null>(null);
  const [thumbLoading, setThumbLoading] = useState(false);

  const clampedTarget = Math.max(0, Math.min(durationSec || targetSec, targetSec));
  const useServerThumbs = Boolean(thumbServerUrl && playableUrl);
  const bucketSize = useServerThumbs ? 5 : 4;
  const bucketSec = Math.max(0, Math.round(clampedTarget / bucketSize) * bucketSize);
  const clampedPct = Math.max(8, Math.min(92, percent));

  // Reset decoder and LRU cache whenever the active stream URL changes
  useEffect(() => {
    cacheRef.current.clear();
    prewarmedKeyRef.current = '';
    prewarmedOnceRef.current = false;
    lastPrewarmAtRef.current = 0;
    lastPrewarmFocusRef.current = -999;
    reqSeqRef.current += 1;
    setHasMountedDecoder(false);
    setVideoFailed(false);
    setIsSeeking(false);
    setVideoFrameReady(false);
    setCachedDataUrl(null);
    setThumbImgSrc(null);
    setThumbLoading(false);
  }, [playableUrl]);

  // Focus-aware background storyboard pre-warming. Refocuses the server around
  // the current playback position every ~60s instead of only once at t=0.
  useEffect(() => {
    if (
      !useServerThumbs ||
      !thumbServerUrl ||
      !playableUrl ||
      !Number.isFinite(durationSec) ||
      durationSec < 30
    ) {
      return;
    }
    const focus = Math.max(0, Math.min(durationSec, playbackSec || 0));
    const focusBucket = Math.floor(focus / 60);
    const key = `${thumbServerUrl}|${playableUrl}|${focusBucket}`;
    if (prewarmedKeyRef.current === key) return;
    const now = Date.now();
    if (prewarmedOnceRef.current) {
      if (now - lastPrewarmAtRef.current < 8000) return;
      if (Math.abs(focus - lastPrewarmFocusRef.current) < 25) return;
    }
    prewarmedKeyRef.current = key;
    prewarmedOnceRef.current = true;
    lastPrewarmAtRef.current = now;
    lastPrewarmFocusRef.current = focus;
    triggerThumbPrewarm(thumbServerUrl, playableUrl, durationSec, focus);
  }, [useServerThumbs, thumbServerUrl, playableUrl, durationSec, playbackSec]);

  // Mode A: Fast server-side FFmpeg JPEG thumbnails (/thumb) with instant nearest-frame fallback
  useEffect(() => {
    if (!visible || !useServerThumbs || !thumbServerUrl || !playableUrl) return;
    const mySeq = ++reqSeqRef.current;
    const hit = cacheRef.current.get(bucketSec);
    if (hit) {
      setThumbImgSrc(hit);
      setThumbLoading(false);
      return;
    }

    // 1) Immediately show closest already-cached client frame within +-90s if available
    let bestNear: { diff: number; src: string } | null = null;
    for (const [kSec, src] of cacheRef.current.entries()) {
      const diff = Math.abs(kSec - bucketSec);
      if (diff <= 90 && (!bestNear || diff < bestNear.diff)) {
        bestNear = { diff, src };
      }
    }
    if (bestNear) {
      setThumbImgSrc(bestNear.src);
    } else {
      // Check Rust pre-warmed cache immediately for a nearby keyframe (0ms ffmpeg cost)
      const nearImg = new Image();
      const nearUrl = buildTransmuxThumbUrl(thumbServerUrl, playableUrl, bucketSec, {
        nearest: true,
      });
      nearImg.onload = () => {
        if (reqSeqRef.current === mySeq) {
          setThumbImgSrc(nearUrl);
        }
      };
      nearImg.src = nearUrl;
    }

    // 2) Short 35ms-debounced exact keyframe fetch
    const timer = setTimeout(() => {
      const nextUrl = buildTransmuxThumbUrl(thumbServerUrl, playableUrl, bucketSec);
      setThumbLoading(true);
      const img = new Image();
      img.onload = () => {
        if (cacheRef.current.size >= 240) {
          const oldest = cacheRef.current.keys().next().value;
          if (oldest !== undefined) cacheRef.current.delete(oldest);
        }
        cacheRef.current.set(bucketSec, nextUrl);
        if (reqSeqRef.current === mySeq) {
          setThumbImgSrc(nextUrl);
          setThumbLoading(false);
        }
      };
      img.onerror = () => {
        if (reqSeqRef.current === mySeq) {
          setThumbLoading(false);
        }
      };
      img.src = nextUrl;
    }, 35);

    return () => clearTimeout(timer);
  }, [visible, useServerThumbs, thumbServerUrl, playableUrl, bucketSec]);

  // Mode B (Standalone Browser fallback): Lazily mount hidden preview <video> decoder
  useEffect(() => {
    if (
      !useServerThumbs &&
      visible &&
      !pauseVideoDecoder &&
      !disableVideoDecoder &&
      !videoFailed &&
      playableUrl &&
      !hasMountedDecoder
    ) {
      setHasMountedDecoder(true);
    }
  }, [
    useServerThumbs,
    visible,
    pauseVideoDecoder,
    disableVideoDecoder,
    videoFailed,
    playableUrl,
    hasMountedDecoder,
  ]);

  // Auto-unmount fallback <video> decoder 18s after hover/scrub ends so it stays warm while scrubbing without leaking memory
  useEffect(() => {
    if (useServerThumbs || visible || !hasMountedDecoder) return;
    const timer = setTimeout(() => {
      const v = videoRef.current;
      if (v) {
        try {
          v.pause();
          v.removeAttribute('src');
          v.load();
        } catch {
          // ignore cleanup error
        }
      }
      setHasMountedDecoder(false);
      setVideoFrameReady(false);
      setIsSeeking(false);
    }, 18000);
    return () => clearTimeout(timer);
  }, [useServerThumbs, visible, hasMountedDecoder]);

  // Debounced seek for fallback <video> decoder (only after readyState >= 1)
  useEffect(() => {
    if (useServerThumbs || !visible) return;
    if (disableVideoDecoder || pauseVideoDecoder || videoFailed || !playableUrl) {
      setCachedDataUrl(null);
      setIsSeeking(false);
      return;
    }

    const hit = cacheRef.current.get(bucketSec);
    if (hit) {
      setCachedDataUrl(hit);
      setIsSeeking(false);
      return;
    }
    setCachedDataUrl(null);

    const timer = setTimeout(() => {
      const v = videoRef.current;
      if (!v) return;
      const safeMax = Number.isFinite(v.duration) && v.duration > 1 ? v.duration : durationSec;
      const seekTarget =
        safeMax > 1 ? Math.min(clampedTarget, Math.max(0, safeMax - 0.5)) : clampedTarget;
      activeSeekTargetRef.current = bucketSec;
      setIsSeeking(true);
      if (v.readyState >= 1) {
        try {
          v.currentTime = seekTarget;
        } catch {
          setIsSeeking(false);
        }
      } else {
        const onMeta = () => {
          try {
            v.currentTime = seekTarget;
          } catch {
            setIsSeeking(false);
          }
        };
        v.addEventListener('loadedmetadata', onMeta, { once: true });
      }
    }, 160);

    return () => clearTimeout(timer);
  }, [
    useServerThumbs,
    visible,
    clampedTarget,
    bucketSec,
    durationSec,
    playableUrl,
    disableVideoDecoder,
    pauseVideoDecoder,
    videoFailed,
  ]);

  const handlePreviewSeeked = () => {
    const v = videoRef.current;
    setIsSeeking(false);
    if (!v || v.videoWidth === 0 || v.videoHeight === 0) return;
    setVideoFrameReady(true);

    // Opportunistically cache a compact 240x135 JPEG when CDN permits canvas readback
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 135;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(v, 0, 0, 240, 135);
        const url = canvas.toDataURL('image/jpeg', 0.65);
        const key = activeSeekTargetRef.current;
        if (cacheRef.current.size >= 48) {
          const oldest = cacheRef.current.keys().next().value;
          if (oldest !== undefined) cacheRef.current.delete(oldest);
        }
        cacheRef.current.set(key, url);
        setCachedDataUrl(url);
      }
    } catch {
      // Cross-origin canvas without CORS — the live muted <video> frame still renders cleanly
    }
  };

  if (!visible && !hasMountedDecoder) return null;

  const canRenderVideo =
    !useServerThumbs &&
    hasMountedDecoder &&
    !disableVideoDecoder &&
    !videoFailed &&
    Boolean(playableUrl);

  return (
    <div
      className={`pointer-events-none absolute bottom-full mb-3 z-40 w-44 sm:w-52 overflow-hidden rounded-xl border border-white/20 bg-zinc-950 shadow-2xl transition-opacity duration-150 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      style={{ left: `${clampedPct}%`, transform: 'translateX(-50%)' }}
    >
      <div className="relative aspect-video w-full bg-zinc-900">
        {fallbackBackdrop && (
          <img
            src={fallbackBackdrop}
            alt=""
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
        )}

        {canRenderVideo && (
          <video
            ref={videoRef}
            src={playableUrl}
            muted
            playsInline
            preload="metadata"
            onSeeked={handlePreviewSeeked}
            onLoadedData={() => {
              if (videoRef.current && videoRef.current.videoWidth > 0) {
                setVideoFrameReady(true);
              }
            }}
            onError={() => {
              setVideoFailed(true);
              setIsSeeking(false);
            }}
            className={`relative h-full w-full object-cover transition-opacity duration-150 ${
              !cachedDataUrl && videoFrameReady ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        {!useServerThumbs && cachedDataUrl && (
          <img
            src={cachedDataUrl}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}

        {useServerThumbs && thumbImgSrc && (
          <img
            src={thumbImgSrc}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25" />

        {deltaLabel && (
          <span className="absolute right-2 top-2 rounded-full bg-black/75 border border-white/15 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur">
            {deltaLabel}
          </span>
        )}

        {(useServerThumbs
          ? thumbLoading && !thumbImgSrc
          : isSeeking && !cachedDataUrl && canRenderVideo) && (
          <div className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] text-zinc-200 backdrop-blur">
            <Loader2 className="h-3 w-3 animate-spin" />
          </div>
        )}

        <div className="absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded-full bg-black/80 border border-white/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-white">
          {formatPreviewTime(clampedTarget)}
        </div>
      </div>
    </div>
  );
};
