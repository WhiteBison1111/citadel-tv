import type { WatchHistoryEntry } from './types.js';

export const WATCH_HISTORY_CLEAR_ALL_KEY = '*';

export function watchEntryKey(mediaId: string, season?: number, episode?: number): string {
  return `${mediaId}:${season ?? 0}:${episode ?? 0}`;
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

  const uploadCandidates: WatchHistoryEntry[] = [];
  for (const l of localList) {
    if (isTombstoned(l)) continue;
    const key = watchEntryKey(l.mediaId, l.season, l.episode);
    const lTime = Date.parse(l.updatedAt) || 0;
    const rTime = remoteTimes.get(key) ?? -1;
    if (lTime > rTime) {
      byKey.set(key, l);
      uploadCandidates.push(l);
    }
  }

  const merged = [...byKey.values()]
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
    .slice(0, 80);

  return { merged, uploadCandidates, remoteDeleteKeys, mergedTombstones };
}
