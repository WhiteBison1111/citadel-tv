import React, { useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import type { M3UChannel } from '@normandy/shared';
import { mountMultiviewPlayer } from '../lib/playerBridge';

interface LiveChannelHoverPreviewProps {
  channel: M3UChannel | null;
  useCorsProxy?: boolean;
}

/**
 * Small muted live-preview box that appears while hovering a Live TV channel card,
 * mirroring the Sports tab's inline preview player. Mounts its own <video> + hls.js
 * so it never disturbs the main playback player.
 */
export function LiveChannelHoverPreview({
  channel,
  useCorsProxy,
}: LiveChannelHoverPreviewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = React.useState<'loading' | 'playing' | 'error'>('loading');

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !channel?.url) return;
    let cancelled = false;
    let stop: (() => void) | null = null;
    setStatus('loading');

    const onPlaying = () => setStatus('playing');
    const onError = () => setStatus('error');
    el.addEventListener('playing', onPlaying);
    el.addEventListener('error', onError);

    void mountMultiviewPlayer(el, channel.url, {
      useCorsProxy,
      muted: true,
      isLive: true,
    }).then((stopFn) => {
      if (cancelled) stopFn();
      else stop = stopFn;
    });

    return () => {
      cancelled = true;
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('error', onError);
      stop?.();
    };
  }, [channel?.id, channel?.url, useCorsProxy]);

  if (!channel) return null;

  return (
    <div className="pointer-events-none relative aspect-video w-full overflow-hidden rounded-xl bg-black">
      <video
        ref={videoRef}
        className="h-full w-full object-cover"
        playsInline
        muted
        autoPlay
      />
      {status === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60">
          <Loader2 className="h-5 w-5 animate-spin text-white/80" />
        </div>
      )}
      {status === 'error' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 text-[11px] font-semibold text-zinc-300">
          Preview unavailable
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 to-transparent px-2 py-1.5">
        <span className="truncate text-[11px] font-semibold text-white">
          {channel.cleanName || channel.name}
        </span>
        <span className="shrink-0 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-300">
          Live
        </span>
      </div>
    </div>
  );
}
