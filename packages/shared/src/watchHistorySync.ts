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

/**
 * True when a movie has been watched to completion (>= 90% or within the last 3 minutes of credits).
 * TV shows are NEVER auto-removed by this helper alone — active/returning shows stay on Continue Watching.
 */
export function isFinishedMovieEntry(entry: Pick<WatchHistoryEntry, 'mediaType' | 'positionSec' | 'durationSec'>): boolean {
  if (isSeriesMediaType(entry.mediaType)) return false;
  if (!Number.isFinite(entry.durationSec) || entry.durationSec < 300) return false;
  if (!Number.isFinite(entry.positionSec) || entry.positionSec <= 0) return false;
  const ratio = entry.positionSec / entry.durationSec;
  const remaining = entry.durationSec - entry.positionSec;
  return ratio >= 0.9 || remaining <= 180;
}

/**
 * True ONLY when a TV series is explicitly Ended or Canceled/Cancelled on TMDB.
 * Active/ongoing statuses ("Returning Series", "In Production", "Planned", or unknown) return false.
 */
export function isEndedOrCanceledSeriesStatus(status: string | null | undefined): boolean {
  const norm = (status ?? '').trim().toLowerCase();
  return norm === 'ended' || norm === 'canceled' || norm === 'cancelled';
}

/**
 * True when a TV series should be auto-removed from Continue Watching:
 * ONLY if the show is Ended/Canceled AND the viewer finished the series finale (>= 90%).
 * Active/returning shows ALWAYS stay on Continue Watching.
 */
export function shouldRemoveFinishedSeries(opts: {
  showStatus?: string | null;
  isSeriesFinale?: boolean;
  positionSec: number;
  durationSec: number;
}): boolean {
  if (!opts.isSeriesFinale || !isEndedOrCanceledSeriesStatus(opts.showStatus)) return false;
  if (!Number.isFinite(opts.durationSec) || opts.durationSec < 120) return false;
  return opts.positionSec / opts.durationSec >= 0.9;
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
    if (isTombstoned(r) || isFinishedMovieEntry(r)) {
      remoteDeleteKeys.push({ mediaId: r.mediaId, season: r.season, episode: r.episode });
      if (isFinishedMovieEntry(r)) {
        const key = watchEntryKey(r.mediaId, r.season, r.episode);
        mergedTombstones[key] = r.updatedAt || new Date().toISOString();
      }
      continue;
    }
    const key = watchEntryKey(r.mediaId, r.season, r.episode);
    remoteTimes.set(key, Date.parse(r.updatedAt) || 0);
    byKey.set(key, r);
  }

  const rawUploadCandidates: WatchHistoryEntry[] = [];
  for (const l of localList) {
    if (isTombstoned(l) || isFinishedMovieEntry(l)) continue;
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

export interface WatchlistItemLike {
  id: string;
  poster?: string;
  background?: string;
  description?: string;
}

export interface WatchlistMergeResult<T extends WatchlistItemLike> {
  merged: T[];
  mergedAddedAt: Record<string, string>;
  mergedTombstones: Record<string, string>;
  localDirty: boolean;
  remoteDirty: boolean;
}

function pruneTimestampMap(
  raw: Record<string, string> | undefined,
  maxEntries = 200,
): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const entries = Object.entries(raw).filter(
    ([k, v]) => typeof k === 'string' && k.length > 0 && typeof v === 'string' && Number.isFinite(Date.parse(v)),
  );
  if (entries.length <= maxEntries) return Object.fromEntries(entries);
  entries.sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]));
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function pickRicherWatchlistItem<T extends WatchlistItemLike>(a: T, b: T): T {
  const score = (x: T) =>
    (x.poster ? 1 : 0) + (x.background ? 1 : 0) + (x.description ? 1 : 0);
  return score(b) > score(a) ? b : a;
}

function mergeTimestampMaps(
  remoteMap: Record<string, string> | undefined,
  localMap: Record<string, string> | undefined,
  maxEntries = 200,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const src of [remoteMap ?? {}, localMap ?? {}]) {
    for (const [k, iso] of Object.entries(src)) {
      const ts = Date.parse(iso);
      if (!Number.isFinite(ts)) continue;
      const prevTs = out[k] ? Date.parse(out[k]) : -1;
      if (ts > prevTs) out[k] = iso;
    }
  }
  return pruneTimestampMap(out, maxEntries);
}

/**
 * Two-way merge of Watchlist arrays using per-item addedAt & tombstone timestamps.
 * Items with no timestamp and no tombstone (e.g. legacy local TV saves) are preserved and uploaded.
 */
export function mergeWatchlistWithTombstones<T extends WatchlistItemLike>(
  localList: T[],
  remoteList: T[],
  localAddedAt?: Record<string, string>,
  remoteAddedAt?: Record<string, string>,
  localTombstones?: Record<string, string>,
  remoteTombstones?: Record<string, string>,
): WatchlistMergeResult<T> {
  const mergedAddedAt = mergeTimestampMaps(remoteAddedAt, localAddedAt, 250);
  const mergedTombstones = mergeTimestampMaps(remoteTombstones, localTombstones, 200);

  const isTombstoned = (id: string): boolean => {
    const tombIso = mergedTombstones[id];
    if (!tombIso) return false;
    const tombTs = Date.parse(tombIso);
    if (!Number.isFinite(tombTs)) return false;
    const addedIso = mergedAddedAt[id];
    const addedTs = addedIso ? Date.parse(addedIso) : 0;
    return addedTs <= tombTs;
  };

  const byId = new Map<string, T>();
  const orderIndex = new Map<string, number>();
  let idx = 0;

  for (const item of [...localList, ...remoteList]) {
    if (!item?.id || isTombstoned(item.id)) continue;
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
      orderIndex.set(item.id, idx++);
    } else {
      byId.set(item.id, pickRicherWatchlistItem(existing, item));
    }
  }

  const merged = [...byId.values()]
    .sort((a, b) => {
      const aTs = mergedAddedAt[a.id] ? Date.parse(mergedAddedAt[a.id]) : 0;
      const bTs = mergedAddedAt[b.id] ? Date.parse(mergedAddedAt[b.id]) : 0;
      if (aTs !== bTs) return bTs - aTs;
      return (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0);
    })
    .slice(0, 250);

  const mergedIds = merged.map((x) => x.id).join('|');
  const localIds = localList.map((x) => x.id).join('|');
  const remoteIds = remoteList.map((x) => x.id).join('|');

  const sameMap = (a: Record<string, string>, b?: Record<string, string>) => {
    const bNorm = pruneTimestampMap(b, 250);
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(bNorm);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((k) => bNorm[k] === a[k]);
  };

  const localDirty =
    mergedIds !== localIds ||
    !sameMap(mergedAddedAt, localAddedAt) ||
    !sameMap(mergedTombstones, localTombstones);
  const remoteDirty =
    mergedIds !== remoteIds ||
    !sameMap(mergedAddedAt, remoteAddedAt) ||
    !sameMap(mergedTombstones, remoteTombstones);

  return { merged, mergedAddedAt, mergedTombstones, localDirty, remoteDirty };
}
