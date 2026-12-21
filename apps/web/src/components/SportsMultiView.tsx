import React, { useEffect, useRef } from 'react';
import { Maximize2, X } from 'lucide-react';
import type { MatchedSportStream } from '@normandy/shared';
import { mountMultiviewPlayer } from '../lib/playerBridge';

interface SportsMultiViewProps {
  streams: MatchedSportStream[];
  useCorsProxy?: boolean;
  onRemove: (streamId: string) => void;
  onOpenFullscreen?: (stream: MatchedSportStream) => void;
  onClose: () => void;
  onAddMore?: () => void;
}

function MultiViewTile({
  stream,
  useCorsProxy,
  onRemove,
  onOpenFullscreen,
}: {
  stream: MatchedSportStream;
  useCorsProxy?: boolean;
  onRemove: () => void;
  onOpenFullscreen?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !stream.url) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void mountMultiviewPlayer(el, stream.url, {
      useCorsProxy,
      muted: true,
      isLive: true,
    }).then((stopFn) => {
      if (cancelled) {
        stopFn();
      } else {
        stop = stopFn;
      }
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [stream.url, stream.id, useCorsProxy]);

  return (
    <div className="group relative overflow-hidden rounded-xl border border-white/10 bg-black">
      <video
        ref={videoRef}
        className="aspect-video w-full bg-black object-contain"
        playsInline
        muted
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/80 to-transparent p-2">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-semibold text-white">{stream.cleanTitle}</div>
          <div className="truncate text-[10px] text-zinc-300">
            {stream.subtitle ?? stream.sourceName}
          </div>
        </div>
      </div>
      <div className="absolute right-1.5 top-1.5 flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
        {onOpenFullscreen && (
          <button
            type="button"
            onClick={onOpenFullscreen}
            title="Open fullscreen"
            className="rounded-lg bg-black/70 p-1.5 text-white hover:bg-black"
          >
            <Maximize2 className="h-3 w-3" />
          </button>
        )}
        <button
          type="button"
          onClick={onRemove}
          title="Remove window"
          className="rounded-lg bg-black/70 p-1.5 text-white hover:bg-rose-600"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

export function SportsMultiView({
  streams,
  useCorsProxy,
  onRemove,
  onOpenFullscreen,
  onClose,
  onAddMore,
}: SportsMultiViewProps) {
  if (streams.length === 0) return null;
  const gridCols =
    streams.length <= 1
      ? 'grid-cols-1'
      : streams.length <= 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : 'grid-cols-2';

  return (
    <div
      className="rounded-2xl border border-white/10 bg-zinc-950/80 p-3"
      data-multiview="true"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-300">
            Multi-Window
          </span>
          <span className="text-[11px] text-zinc-400">
            {streams.length} / 4 streams · muted
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {onAddMore && (
            <button
              type="button"
              data-focusable="true"
              onClick={onAddMore}
              className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
            >
              Add stream
            </button>
          )}
          <button
            type="button"
            data-focusable="true"
            onClick={onClose}
            className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            Close
          </button>
        </div>
      </div>
      <div className={`grid gap-2 ${gridCols}`}>
        {streams.map((stream) => (
          <MultiViewTile
            key={stream.id}
            stream={stream}
            useCorsProxy={useCorsProxy}
            onRemove={() => onRemove(stream.id)}
            onOpenFullscreen={onOpenFullscreen ? () => onOpenFullscreen(stream) : undefined}
          />
        ))}
      </div>
    </div>
  );
}
