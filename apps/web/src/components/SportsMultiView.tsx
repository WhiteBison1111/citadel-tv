import React, { useEffect, useRef, useState } from 'react';
import { LayoutGrid, Maximize2, Minimize2, Volume2, VolumeX, X } from 'lucide-react';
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
  isAudioActive,
  expanded,
  onSelectAudio,
  onRemove,
  onOpenFullscreen,
}: {
  stream: MatchedSportStream;
  useCorsProxy?: boolean;
  isAudioActive: boolean;
  expanded: boolean;
  onSelectAudio: () => void;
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
      muted: !isAudioActive,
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
    // Mount once per stream URL; audio mute state is toggled dynamically below without restarting playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream.url, stream.id, useCorsProxy]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !isAudioActive;
    if (isAudioActive) {
      el.volume = 1;
      void el.play().catch(() => {});
    }
  }, [isAudioActive]);

  return (
    <div
      onClick={onSelectAudio}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelectAudio();
        }
      }}
      className={`group relative cursor-pointer overflow-hidden rounded-xl border-2 bg-black transition ${
        isAudioActive
          ? 'border-emerald-400 shadow-[0_0_20px_rgba(52,211,153,0.22)]'
          : 'border-white/10 hover:border-white/35'
      } ${expanded ? 'h-full min-h-0' : ''}`}
    >
      <video
        ref={videoRef}
        className={expanded ? 'h-full w-full bg-black object-contain' : 'aspect-video w-full bg-black object-contain'}
        playsInline
        muted={!isAudioActive}
      />

      {/* Audio Focus Indicator */}
      <div className="absolute left-2 top-2 flex items-center gap-1.5">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelectAudio();
          }}
          title={isAudioActive ? 'Mute this tile' : 'Listen to this game'}
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide backdrop-blur-md transition ${
            isAudioActive
              ? 'bg-emerald-500 text-black shadow'
              : 'bg-black/70 text-zinc-200 hover:bg-black/90'
          }`}
        >
          {isAudioActive ? (
            <>
              <Volume2 className="h-3 w-3" />
              <span>Audio ON</span>
            </>
          ) : (
            <>
              <VolumeX className="h-3 w-3" />
              <span>Tap for Audio</span>
            </>
          )}
        </button>
      </div>

      {/* Bottom Title Gradient */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-3 pb-2.5 pt-8">
        <div className="min-w-0">
          <div className="truncate text-xs font-bold text-white">{stream.cleanTitle}</div>
          <div className="truncate text-[10px] text-zinc-300">
            {stream.subtitle ?? stream.sourceName}
          </div>
        </div>
      </div>

      {/* Top-Right Controls (always accessible on touch & hover) */}
      <div className="absolute right-2 top-2 flex items-center gap-1.5 opacity-90 transition sm:opacity-75 sm:group-hover:opacity-100">
        {onOpenFullscreen && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenFullscreen();
            }}
            title="Watch this game fullscreen"
            className="rounded-lg bg-black/75 p-1.5 text-white backdrop-blur-md hover:bg-white hover:text-black"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          title="Remove from Multi-View"
          className="rounded-lg bg-black/75 p-1.5 text-white backdrop-blur-md hover:bg-rose-600"
        >
          <X className="h-3.5 w-3.5" />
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
  const [activeAudioId, setActiveAudioId] = useState<string | null>(streams[0]?.id ?? null);
  const [expanded, setExpanded] = useState(false);

  // Keep activeAudioId pointing at a valid stream (or first stream when new streams are added).
  useEffect(() => {
    if (streams.length === 0) {
      setActiveAudioId(null);
      setExpanded(false);
      return;
    }
    if (activeAudioId && !streams.some((s) => s.id === activeAudioId)) {
      setActiveAudioId(streams[0].id);
    }
  }, [streams, activeAudioId]);

  if (streams.length === 0) return null;

  const gridCols =
    streams.length <= 1
      ? 'grid-cols-1'
      : 'grid-cols-1 sm:grid-cols-2';

  const gridRows = expanded && streams.length >= 3 ? 'sm:grid-rows-2' : '';

  const containerClass = expanded
    ? 'fixed inset-0 z-50 flex flex-col bg-black p-3 sm:p-4'
    : 'rounded-3xl border border-white/15 bg-zinc-950/90 p-3.5 shadow-2xl';

  return (
    <div className={containerClass} data-multiview="true">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full accent-bg px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide">
            <LayoutGrid className="h-3 w-3" />
            <span>Sports Multi-View</span>
          </span>
          <span className="text-xs font-medium text-zinc-300">
            {streams.length} / 4 live · Tap any game to switch audio
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {activeAudioId && (
            <button
              type="button"
              data-focusable="true"
              onClick={() => setActiveAudioId(null)}
              className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
            >
              <VolumeX className="h-3 w-3" />
              <span>Mute All</span>
            </button>
          )}
          <button
            type="button"
            data-focusable="true"
            onClick={() => setExpanded((e) => !e)}
            className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold text-white hover:bg-white/20"
          >
            {expanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
            <span>{expanded ? 'Exit Fullscreen Grid' : 'Fullscreen Grid'}</span>
          </button>
          {onAddMore && streams.length < 4 && (
            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                setExpanded(false);
                onAddMore();
              }}
              className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
            >
              + Add Game
            </button>
          )}
          <button
            type="button"
            data-focusable="true"
            onClick={() => {
              setExpanded(false);
              onClose();
            }}
            className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-rose-500/20 hover:text-rose-200"
          >
            Hide
          </button>
        </div>
      </div>
      <div className={`grid gap-2.5 ${gridCols} ${gridRows} ${expanded ? 'min-h-0 flex-1' : ''}`}>
        {streams.map((stream) => (
          <MultiViewTile
            key={stream.id}
            stream={stream}
            useCorsProxy={useCorsProxy}
            isAudioActive={activeAudioId === stream.id}
            expanded={expanded}
            onSelectAudio={() =>
              setActiveAudioId((cur) => (cur === stream.id ? null : stream.id))
            }
            onRemove={() => onRemove(stream.id)}
            onOpenFullscreen={
              onOpenFullscreen
                ? () => {
                    setExpanded(false);
                    onOpenFullscreen(stream);
                  }
                : undefined
            }
          />
        ))}
      </div>
    </div>
  );
}
