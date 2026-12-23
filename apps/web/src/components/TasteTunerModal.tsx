import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Film,
  Loader2,
  Search,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import type {
  ProfileTasteState,
  StremioMetaPreview,
  TasteSeedTitle,
} from '@normandy/shared';
import { searchTasteSeeds } from '../lib/api';

interface TasteTunerModalProps {
  open: boolean;
  onClose: () => void;
  profileName: string;
  isKidsProfile: boolean;
  tasteProfile: ProfileTasteState;
  suggestedStarters: StremioMetaPreview[];
  enableAiRows: boolean;
  onToggleAiRows: (enabled: boolean) => void;
  onToggleSeed: (item: TasteSeedTitle) => void;
  onClearRating: (id: string) => void;
  onApplyAndRefresh: () => void;
}

function normalizeKey(rawId: string): string {
  const trimmed = String(rawId || '').trim();
  if (trimmed.startsWith('tmdb:')) {
    const core = trimmed.slice(5).split(':')[0]?.trim() || '';
    return core ? `tmdb:${core}` : '';
  }
  return trimmed.split(':')[0]?.trim() || trimmed;
}

export const TasteTunerModal: React.FC<TasteTunerModalProps> = ({
  open,
  onClose,
  profileName,
  isKidsProfile,
  tasteProfile,
  suggestedStarters,
  enableAiRows,
  onToggleAiRows,
  onToggleSeed,
  onClearRating,
  onApplyAndRefresh,
}) => {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<TasteSeedTitle[]>([]);
  const [configured, setConfigured] = useState(true);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults([]);
      return;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const clean = query.trim();
    if (clean.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchTasteSeeds(clean, isKidsProfile)
        .then((res) => {
          if (cancelled) return;
          setConfigured(res.configured);
          setResults(res.items ?? []);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, isKidsProfile]);

  const selectedKeys = useMemo(
    () => new Set(tasteProfile.seedFavorites.map((s) => normalizeKey(s.id))),
    [tasteProfile.seedFavorites],
  );

  const starterCards: TasteSeedTitle[] = useMemo(() => {
    const seen = new Set<string>();
    const out: TasteSeedTitle[] = [];
    for (const item of suggestedStarters) {
      const key = normalizeKey(item.id);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: key,
        mediaType: item.type === 'series' ? 'series' : 'movie',
        title: item.name,
        poster: item.poster,
        releaseInfo: item.releaseInfo,
        genres: item.genres,
      });
      if (out.length >= 18) break;
    }
    return out;
  }, [suggestedStarters]);

  const likedTitles = tasteProfile.likedTitles ?? [];
  const dislikedIds = useMemo(
    () =>
      Object.entries(tasteProfile.ratings)
        .filter(([, v]) => v === 'dislike')
        .map(([k]) => k),
    [tasteProfile.ratings],
  );

  const titleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of tasteProfile.seedFavorites) map.set(normalizeKey(s.id), s.title);
    for (const l of likedTitles) map.set(normalizeKey(l.id), l.title);
    for (const p of suggestedStarters) map.set(normalizeKey(p.id), p.name);
    return map;
  }, [tasteProfile.seedFavorites, likedTitles, suggestedStarters]);

  if (!open) return null;

  const gridItems = query.trim().length >= 2 ? results : starterCards;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Tune Taste for ${profileName || 'You'}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="tv-panel flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0e0e11] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 accent-text" />
              <h2 className="text-lg font-bold text-white">
                Tune Taste for {profileName || 'You'}
              </h2>
              {isKidsProfile && (
                <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-bold text-sky-200">
                  Kids Safe
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Pick favorite movies or TV shows to shape your personalized For You shelves immediately.
            </p>
          </div>
          <button
            type="button"
            data-focusable="true"
            data-modal-close="true"
            aria-label="Close taste tuner"
            onClick={onClose}
            className="rounded-full border border-white/10 bg-white/5 p-2 text-zinc-300 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* AI Toggle Card */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <Sparkles className="h-3.5 w-3.5 accent-text" />
                <span>AI-Curated Theme Rows</span>
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                Adds Netflix-style micro-genre rows using your synced Gemini, Groq, Custom AI, or Workers AI — verified against TMDB and cached per profile.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onToggleAiRows(!enableAiRows)}
              className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-bold transition ${
                enableAiRows ? 'accent-bg' : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700'
              }`}
            >
              {enableAiRows ? 'On' : 'Off'}
            </button>
          </div>

          {/* Selected Favorites Chips */}
          {tasteProfile.seedFavorites.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-200">
                  Selected Favorites ({tasteProfile.seedFavorites.length}/15)
                </span>
                <span className="text-[11px] text-zinc-500">Click to remove</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {tasteProfile.seedFavorites.map((seed) => (
                  <button
                    key={`seed-chip-${seed.id}`}
                    type="button"
                    onClick={() => onToggleSeed(seed)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-xs font-semibold text-white transition hover:border-rose-400/50 hover:bg-rose-500/20"
                  >
                    <span>{seed.title}</span>
                    {seed.releaseInfo && (
                      <span className="text-[10px] text-zinc-400">({seed.releaseInfo})</span>
                    )}
                    <X className="h-3 w-3 text-zinc-400" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Liked & Dismissed Feedback Pills */}
          {(likedTitles.length > 0 || dislikedIds.length > 0) && (
            <div className="grid gap-3 sm:grid-cols-2">
              {likedTitles.length > 0 && (
                <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-emerald-300">
                    <ThumbsUp className="h-3.5 w-3.5" />
                    <span>Liked Titles ({likedTitles.length})</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {likedTitles.slice(0, 12).map((item) => (
                      <button
                        key={`liked-${item.id}`}
                        type="button"
                        onClick={() => onClearRating(item.id)}
                        title="Remove like"
                        className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-100 hover:bg-emerald-500/30"
                      >
                        <span className="max-w-[140px] truncate">{item.title}</span>
                        <X className="h-2.5 w-2.5" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {dislikedIds.length > 0 && (
                <div className="rounded-2xl border border-rose-500/20 bg-rose-500/5 p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-rose-300">
                    <ThumbsDown className="h-3.5 w-3.5" />
                    <span>Hidden / Not for me ({dislikedIds.length})</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {dislikedIds.slice(0, 12).map((id) => (
                      <button
                        key={`disliked-${id}`}
                        type="button"
                        onClick={() => onClearRating(id)}
                        title="Restore this title"
                        className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-100 hover:bg-rose-500/30"
                      >
                        <span className="max-w-[140px] truncate">
                          {titleById.get(id) ?? id}
                        </span>
                        <X className="h-2.5 w-2.5" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Search TMDB for Favorite Seeds */}
          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search any movie or TV series to add as a favorite..."
                className="w-full rounded-full border border-white/15 bg-zinc-950 py-2.5 pl-10 pr-10 text-sm text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none"
              />
              {searching && (
                <Loader2 className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-zinc-400" />
              )}
              {!searching && query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-zinc-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {!configured && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                Add your TMDB API key in Settings → API Keys &amp; Backend to search all titles.
              </div>
            )}

            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              {query.trim().length >= 2
                ? `Search Results (${gridItems.length})`
                : 'Quick-Pick Starters'}
            </div>

            {gridItems.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-6 text-center text-xs text-zinc-400">
                {searching
                  ? 'Searching TMDB...'
                  : query.trim().length >= 2
                    ? `No matches found for "${query.trim()}".`
                    : 'Search above to pick 3–5 favorite titles.'}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-6">
                {gridItems.map((item) => {
                  const key = normalizeKey(item.id);
                  const selected = selectedKeys.has(key);
                  return (
                    <button
                      key={`picker-${key}`}
                      type="button"
                      onClick={() => onToggleSeed(item)}
                      className={`group relative flex flex-col overflow-hidden rounded-xl border text-left transition ${
                        selected
                          ? 'border-white ring-2 ring-white/50 bg-white/10'
                          : 'border-white/10 bg-zinc-900/60 hover:border-white/35'
                      }`}
                    >
                      <div className="relative aspect-[2/3] w-full overflow-hidden bg-zinc-950">
                        {item.poster ? (
                          <img
                            src={item.poster}
                            alt={item.title}
                            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center text-zinc-600">
                            <Film className="h-6 w-6" />
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                        <span
                          className={`absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full border shadow ${
                            selected
                              ? 'border-transparent accent-bg'
                              : 'border-white/30 bg-black/60 text-transparent group-hover:text-white/70'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      </div>
                      <div className="p-2">
                        <div className="truncate text-[11px] font-semibold text-white">
                          {item.title}
                        </div>
                        <div className="truncate text-[10px] text-zinc-400">
                          {item.releaseInfo ? `${item.releaseInfo} · ` : ''}
                          {item.mediaType === 'series' ? 'TV' : 'Movie'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-black/40 px-6 py-4">
          <span className="text-xs text-zinc-400">
            {tasteProfile.seedFavorites.length} favorite{tasteProfile.seedFavorites.length === 1 ? '' : 's'} ·{' '}
            {likedTitles.length} liked · {dislikedIds.length} hidden
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                onApplyAndRefresh();
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-full accent-bg px-5 py-2 text-xs font-bold shadow"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Save &amp; Refresh For You</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
