import type { WatchHistoryEntry } from './types.js';

export const WATCH_HISTORY_CLEAR_ALL_KEY = '*';

export function watchEntryKey(mediaId: string, season?: number, episode?: number): string {
  return `${mediaId}:${season ?? 0}:${episode ?? 0}`;
}

export function episodeWatchedKeys(
  mediaId: string,
  imdbId: string | undefined,
  season: number,
  episode: number,
): string[] {
  const out: string[] = [];
  const base = canonicalMediaBaseId(mediaId);
  if (base) out.push(`${base}:${season}:${episode}`);
  const imdbBase = imdbId ? canonicalMediaBaseId(imdbId) : '';
  if (imdbBase && imdbBase !== base) out.push(`${imdbBase}:${season}:${episode}`);
  return out;
}

export function isEpisodeWatched(
  watchedIds: readonly string[],
  mediaId: string,
  imdbId: string | undefined,
  season: number,
  episode: number,
): boolean {
  if (!watchedIds || watchedIds.length === 0) return false;
  const set = new Set(watchedIds);
  const base = canonicalMediaBaseId(mediaId);
  const imdbBase = imdbId ? canonicalMediaBaseId(imdbId) : '';
  if (set.has(mediaId) || (base && set.has(base)) || (imdbId && set.has(imdbId)) || (imdbBase && set.has(imdbBase))) {
    return true;
  }
  return episodeWatchedKeys(mediaId, imdbId, season, episode).some((k) => set.has(k));
}

export function normalizeWatchTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function canonicalMediaBaseId(mediaId: string): string {
  const trimmed = mediaId.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().startsWith('tmdb:')) {
    const parts = trimmed.split(':');
    return parts.length >= 2 ? `tmdb:${parts[1].trim()}` : trimmed.toLowerCase();
  }
  return trimmed.split(':')[0]?.trim() || trimmed;
}

export function isSeriesMediaType(mediaType: string | undefined): boolean {
  const t = (mediaType ?? '').trim().toLowerCase();
  return t === 'series' || t === 'tv';
}

export function isSameWatchShow(a: WatchHistoryEntry, b: WatchHistoryEntry): boolean {
  const aSeries = isSeriesMediaType(a.mediaType);
  const bSeries = isSeriesMediaType(b.mediaType);
  if (aSeries !== bSeries) return false;
  const aBase = canonicalMediaBaseId(a.mediaId);
  const bBase = canonicalMediaBaseId(b.mediaId);
  if (aBase && bBase && aBase === bBase) return true;
  if (aSeries) {
    const aTitle = normalizeWatchTitle(a.title);
    const bTitle = normalizeWatchTitle(b.title);
    if (aTitle && bTitle && aTitle === bTitle) return true;
  }
  return false;
}

function hasSeasonAndEpisode(entry: WatchHistoryEntry): boolean {
  return entry.season !== undefined && entry.season !== null && entry.episode !== undefined && entry.episode !== null;
}

function compareWatchCandidates(a: WatchHistoryEntry, b: WatchHistoryEntry): number {
  const isSeries = isSeriesMediaType(a.mediaType) || isSeriesMediaType(b.mediaType);
  if (isSeries) {
    const aHasSE = hasSeasonAndEpisode(a);
    const bHasSE = hasSeasonAndEpisode(b);
    if (aHasSE !== bHasSE) return aHasSE ? -1 : 1;
  }
  const aTs = Date.parse(a.updatedAt) || 0;
  const bTs = Date.parse(b.updatedAt) || 0;
  if (aTs !== bTs) return bTs - aTs;
  if ((a.season ?? 0) !== (b.season ?? 0)) return (b.season ?? 0) - (a.season ?? 0);
  if ((a.episode ?? 0) !== (b.episode ?? 0)) return (b.episode ?? 0) - (a.episode ?? 0);
  return (b.positionSec ?? 0) - (a.positionSec ?? 0);
}

/**
 * Collapses duplicate Continue Watching entries for the same movie or TV series
 * (e.g. a bare `X-Men` entry alongside `X-Men S4E14`, or older episodes alongside newer ones),
 * keeping only the single winning entry per show/title.
 */
export function dedupeWatchHistory(entries: WatchHistoryEntry[]): {
  kept: WatchHistoryEntry[];
  superseded: WatchHistoryEntry[];
} {
  const groups: WatchHistoryEntry[][] = [];
  for (const entry of entries) {
    const existingGroup = groups.find((g) => isSameWatchShow(g[0], entry));
    if (existingGroup) {
      existingGroup.push(entry);
    } else {
      groups.push([entry]);
    }
  }
  const kept: WatchHistoryEntry[] = [];
  const superseded: WatchHistoryEntry[] = [];
  for (const group of groups) {
    const sorted = [...group].sort(compareWatchCandidates);
    kept.push(sorted[0]);
    for (let i = 1; i < sorted.length; i++) {
      superseded.push(sorted[i]);
    }
  }
  kept.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  return { kept, superseded };
}

export function pruneWatchTombstones(
  tombstones: Record<string, string> | undefined,
  maxEntries = 100,
): Record<string, string> {
  if (!tombstones || typeof tombstones !== 'object') return {};
  const entries = Object.entries(tombstones).filter(
    ([k, v]) => typeof k === 'string' && k.length > 0 && typeof v === 'string' && Number.isFinite(Date.parse(v)),
  );
  if (entries.length <= maxEntries) {
    return Object.fromEntries(entries);
  }
  const clearAll = entries.find(([k]) => k === WATCH_HISTORY_CLEAR_ALL_KEY);
  const rest = entries
    .filter(([k]) => k !== WATCH_HISTORY_CLEAR_ALL_KEY)
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]));
  const limit = clearAll ? Math.max(0, maxEntries - 1) : maxEntries;
  const kept = clearAll ? [clearAll, ...rest.slice(0, limit)] : rest.slice(0, limit);
  return Object.fromEntries(kept);
}

export interface WatchHistoryMergeResult {
  merged: WatchHistoryEntry[];
  uploadCandidates: WatchHistoryEntry[];
  remoteDeleteKeys: Array<{ mediaId: string; season?: number; episode?: number }>;
  mergedTombstones: Record<string, string>;
}

export function mergeWatchHistoryWithTombstones(
  localList: WatchHistoryEntry[],
  remoteList: WatchHistoryEntry[],
  localTombstones?: Record<string, string>,
  remoteTombstones?: Record<string, string>,
): WatchHistoryMergeResult {
  const combinedRaw: Record<string, string> = {};
  for (const source of [localTombstones ?? {}, remoteTombstones ?? {}]) {
    for (const [k, iso] of Object.entries(source)) {
      const ts = Date.parse(iso);
      if (!Number.isFinite(ts)) continue;
      const existingTs = combinedRaw[k] ? Date.parse(combinedRaw[k]) : -1;
      if (ts > existingTs) {
        combinedRaw[k] = iso;
      }
    }
  }
  const mergedTombstones = pruneWatchTombstones(combinedRaw);
  const clearAllTs = mergedTombstones[WATCH_HISTORY_CLEAR_ALL_KEY]
    ? Date.parse(mergedTombstones[WATCH_HISTORY_CLEAR_ALL_KEY])
    : -1;

  const isTombstoned = (entry: WatchHistoryEntry): boolean => {
    const entryTs = Date.parse(entry.updatedAt) || 0;
    const itemIso = mergedTombstones[watchEntryKey(entry.mediaId, entry.season, entry.episode)];
    const itemTs = itemIso ? Date.parse(itemIso) : -1;
    const deleteTs = Math.max(clearAllTs, itemTs);
    return deleteTs >= 0 && entryTs <= deleteTs;
  };

  const byKey = new Map<string, WatchHistoryEntry>();
  const remoteTimes = new Map<string, number>();
  const remoteDeleteKeys: Array<{ mediaId: string; season?: number; episode?: number }> = [];

  for (const r of remoteList) {
    if (isTombstoned(r)) {
      remoteDeleteKeys.push({ mediaId: r.mediaId, season: r.season, episode: r.episode });
      continue;
    }
    const key = watchEntryKey(r.mediaId, r.season, r.episode);
    remoteTimes.set(key, Date.parse(r.updatedAt) || 0);
    byKey.set(key, r);
  }

  const rawUploadCandidates: WatchHistoryEntry[] = [];
  for (const l of localList) {
    if (isTombstoned(l)) continue;
    const key = watchEntryKey(l.mediaId, l.season, l.episode);
    const lTime = Date.parse(l.updatedAt) || 0;
    const rTime = remoteTimes.get(key) ?? -1;
    if (lTime > rTime) {
      byKey.set(key, l);
      rawUploadCandidates.push(l);
    }
  }

  const { kept, superseded } = dedupeWatchHistory([...byKey.values()]);
  const keptKeySet = new Set(kept.map((e) => watchEntryKey(e.mediaId, e.season, e.episode)));
  const uploadCandidates = rawUploadCandidates.filter((e) =>
    keptKeySet.has(watchEntryKey(e.mediaId, e.season, e.episode)),
  );
  const existingDeleteSet = new Set(
    remoteDeleteKeys.map((k) => watchEntryKey(k.mediaId, k.season, k.episode)),
  );
  for (const old of superseded) {
    const k = watchEntryKey(old.mediaId, old.season, old.episode);
    if (remoteTimes.has(k) && !existingDeleteSet.has(k)) {
      existingDeleteSet.add(k);
      remoteDeleteKeys.push({ mediaId: old.mediaId, season: old.season, episode: old.episode });
    }
  }

  const merged = kept.slice(0, 80);

  return { merged, uploadCandidates, remoteDeleteKeys, mergedTombstones };
}
