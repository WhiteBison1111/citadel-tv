import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, ChevronLeft, ChevronRight, Play } from 'lucide-react';
import {
  formatMediaTypeLabel,
  optimizeTitle,
  type StremioMeta,
  type TitleOptimizerConfig,
} from '@normandy/shared';

interface HeroBannerProps {
  items: StremioMeta[];
  isTv: boolean;
  heroMinHeightClass: string;
  heroCycleSec: number;
  paused: boolean;
  titleOptimizer: TitleOptimizerConfig;
  watchlistIds: Set<string>;
  onOpenDetail: (item: StremioMeta) => void;
  onPlay: (item: StremioMeta) => void;
  onToggleWatchlist: (item: StremioMeta) => void;
}

export const HeroBanner: React.FC<HeroBannerProps> = React.memo(({
  items,
  isTv,
  heroMinHeightClass,
  heroCycleSec,
  paused,
  titleOptimizer,
  watchlistIds,
  onOpenDetail,
  onPlay,
  onToggleWatchlist,
}) => {
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroHovered, setHeroHovered] = useState(false);
  const [failedLogoId, setFailedLogoId] = useState<string | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const goPrev = () => {
    if (items.length <= 1) return;
    setHeroIndex((idx) => (idx - 1 + items.length) % items.length);
  };
  const goNext = () => {
    if (items.length <= 1) return;
    setHeroIndex((idx) => (idx + 1) % items.length);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || items.length <= 1) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) goNext();
      else goPrev();
    }
  };

  useEffect(() => {
    if (heroIndex >= items.length) {
      setHeroIndex(0);
    }
  }, [items.length, heroIndex]);

  useEffect(() => {
    if (paused || heroHovered || heroCycleSec <= 0 || items.length <= 1) {
      return;
    }
    const timer = window.setInterval(() => {
      setHeroIndex((idx) => (idx + 1) % items.length);
    }, heroCycleSec * 1000);
    return () => window.clearInterval(timer);
  }, [paused, heroHovered, heroCycleSec, items.length]);

  const featured = items[heroIndex % Math.max(1, items.length)];
  if (!featured) return null;

  const featuredSaved = watchlistIds.has(featured.id);
  const featuredCleanTitle = optimizeTitle(featured.name, titleOptimizer).cleanTitle;
  const featuredMetaParts = [
    formatMediaTypeLabel(featured.type),
    ...(featured.genres?.slice(0, 1) ?? []),
    featured.runtime,
    featured.releaseInfo,
  ].filter((p): p is string => Boolean(p && p.trim()));

  return (
    <section
      key="hero"
      onMouseEnter={() => setHeroHovered(true)}
      onMouseLeave={() => setHeroHovered(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className={`relative w-full overflow-hidden bg-[#09090b] touch-pan-y ${heroMinHeightClass}`}
    >
      {(featured.background || featured.poster) && (
        <img
          src={featured.background || featured.poster}
          alt={featuredCleanTitle}
          loading="eager"
          decoding="async"
          fetchPriority="high"
          className="absolute inset-0 h-full w-full object-cover object-center sm:object-[65%_20%] opacity-100 brightness-[1.12] contrast-[1.03] saturate-[1.06] transition-all duration-700"
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#09090b]/80 via-[#09090b]/32 via-40% to-transparent" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#09090b] via-[#09090b]/8 to-transparent" />

      <div
        className={`relative z-10 flex ${heroMinHeightClass} flex-col justify-end ${
          isTv
            ? 'pb-7 pl-[80px] pr-8 pt-10'
            : 'px-5 pb-10 pt-[calc(env(safe-area-inset-top,0px)+5.5rem)] sm:px-10 md:pl-24 md:pr-14'
        }`}
      >
        <div className="max-w-xl">
          {featured.logo && failedLogoId !== featured.id ? (
            <img
              src={featured.logo}
              alt={featuredCleanTitle}
              decoding="async"
              onError={() => setFailedLogoId(featured.id)}
              className="mb-3 max-h-20 w-auto max-w-[min(420px,78vw)] object-contain object-left drop-shadow-[0_6px_24px_rgba(0,0,0,0.85)] sm:max-h-24"
            />
          ) : (
            <h1 className="text-4xl font-black tracking-tight text-white drop-shadow-[0_4px_20px_rgba(0,0,0,0.85)] sm:text-5xl lg:text-6xl">
              {featuredCleanTitle}
            </h1>
          )}

          {featuredMetaParts.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-semibold text-zinc-100">
              {featuredMetaParts.map((part, i) => (
                <React.Fragment key={`${part}-${i}`}>
                  {i > 0 && <span className="text-zinc-400">&bull;</span>}
                  <span>{part}</span>
                </React.Fragment>
              ))}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <span className="rounded-md border border-white/25 bg-black/35 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-zinc-100 backdrop-blur-sm">
              {featured.certification || formatMediaTypeLabel(featured.type).toUpperCase()}
            </span>
            {featured.imdbRating && (
              <>
                <span className="text-zinc-400">&bull;</span>
                <div className="inline-flex items-center gap-1.5">
                  <span className="rounded bg-[#f5c518] px-1.5 py-0.5 text-[10px] font-black tracking-tight text-black">
                    IMDb
                  </span>
                  <span className="text-sm font-bold text-[#f5c518]">
                    {featured.imdbRating}
                  </span>
                </div>
              </>
            )}
          </div>

          {featured.description && (
            <p className="mt-3.5 line-clamp-3 max-w-lg text-sm leading-relaxed text-zinc-200/95 drop-shadow sm:text-[15px]">
              {featured.description}
            </p>
          )}

          <div data-tv-row="true" className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              data-focusable="true"
              onClick={() => onOpenDetail(featured)}
              className="inline-flex items-center justify-center rounded-full bg-white px-7 py-3 text-sm font-bold text-zinc-950 shadow-xl transition hover:bg-zinc-200"
            >
              View Details
            </button>
            <button
              type="button"
              data-focusable="true"
              onClick={() => onPlay(featured)}
              className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/12 px-5 py-3 text-sm font-bold text-white backdrop-blur-md transition hover:bg-white/20"
            >
              <Play className="h-4 w-4 fill-current" />
              <span>Play Now</span>
            </button>
            <button
              type="button"
              data-focusable="true"
              title={featuredSaved ? 'Remove from Watchlist' : 'Add to Watchlist'}
              aria-label={featuredSaved ? 'Remove from Watchlist' : 'Add to Watchlist'}
              onClick={() => onToggleWatchlist(featured)}
              className={`flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur-md transition ${
                featuredSaved
                  ? 'accent-bg border-transparent shadow-lg'
                  : 'border-white/20 bg-black/40 text-white hover:bg-white/20'
              }`}
            >
              <Bookmark className={`h-4 w-4 ${featuredSaved ? 'fill-current' : ''}`} />
            </button>
          </div>
        </div>

        {items.length > 1 && (
          <div className="mt-6 flex items-center justify-between gap-2 sm:absolute sm:bottom-9 sm:right-10 sm:mt-0 sm:justify-end">
            <div className="flex items-center gap-1.5">
              {items.map((hItem, idx) => (
                <button
                  key={hItem.id}
                  type="button"
                  data-tv-skip={isTv ? 'true' : undefined}
                  aria-label={`Show featured slide ${idx + 1}`}
                  onClick={() => setHeroIndex(idx)}
                  className={`h-2 rounded-full transition-all ${
                    idx === heroIndex
                      ? 'w-7 bg-white shadow'
                      : 'w-2 bg-white/40 hover:bg-white/75'
                  }`}
                />
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-focusable="true"
                data-tv-skip={isTv ? 'true' : undefined}
                aria-label="Previous featured title"
                onClick={goPrev}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/55 text-zinc-100 backdrop-blur-md transition hover:bg-white/20 active:scale-95"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                data-focusable="true"
                data-tv-skip={isTv ? 'true' : undefined}
                aria-label="Next featured title"
                onClick={goNext}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/55 text-zinc-100 backdrop-blur-md transition hover:bg-white/20 active:scale-95"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
});

HeroBanner.displayName = 'HeroBanner';
