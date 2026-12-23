import { describe, expect, it } from 'vitest';
import {
  WATCH_HISTORY_CLEAR_ALL_KEY,
  mergeWatchHistoryWithTombstones,
  pruneWatchTombstones,
  watchEntryKey,
} from '../watchHistorySync.js';
import type { WatchHistoryEntry } from '../types.js';

function makeEntry(
  mediaId: string,
  updatedAt: string,
  season?: number,
  episode?: number,
): WatchHistoryEntry {
  return {
    mediaId,
    mediaType: season !== undefined ? 'series' : 'movie',
    title: `Title ${mediaId}`,
    season,
    episode,
    positionSec: 120,
    durationSec: 1800,
    updatedAt,
  };
}

describe('watchHistorySync', () => {
  it('propagates single-item deletion across devices without resurrection', () => {
    const key = watchEntryKey('tt111', 1, 2);
    const local = [makeEntry('tt111', '2026-12-23T10:00:00.000Z', 1, 2)];
    const remote = [
      makeEntry('tt111', '2026-12-23T10:05:00.000Z', 1, 2),
      makeEntry('tt222', '2026-12-23T10:05:00.000Z'),
    ];
    const remoteTombstones = { [key]: '2026-12-23T11:00:00.000Z' };

    const res = mergeWatchHistoryWithTombstones(local, remote, {}, remoteTombstones);
    expect(res.merged.map((e) => e.mediaId)).toEqual(['tt222']);
    expect(res.uploadCandidates).toEqual([]);
    expect(res.remoteDeleteKeys).toEqual([{ mediaId: 'tt111', season: 1, episode: 2 }]);
  });

  it('propagates Clear All tombstone and drops older entries on both sides', () => {
    const local = [makeEntry('tt1', '2026-12-23T09:00:00.000Z')];
    const remote = [makeEntry('tt2', '2026-12-23T10:00:00.000Z')];
    const localTombstones = { [WATCH_HISTORY_CLEAR_ALL_KEY]: '2026-12-23T12:00:00.000Z' };

    const res = mergeWatchHistoryWithTombstones(local, remote, localTombstones, {});
    expect(res.merged).toEqual([]);
    expect(res.uploadCandidates).toEqual([]);
    expect(res.remoteDeleteKeys).toEqual([{ mediaId: 'tt2', season: undefined, episode: undefined }]);
    expect(res.mergedTombstones[WATCH_HISTORY_CLEAR_ALL_KEY]).toBe('2026-12-23T12:00:00.000Z');
  });

  it('allows re-watching a previously cleared title after the tombstone timestamp', () => {
    const key = watchEntryKey('tt555');
    const local = [makeEntry('tt555', '2026-12-23T13:00:00.000Z')];
    const tombstones = { [key]: '2026-12-23T11:00:00.000Z' };

    const res = mergeWatchHistoryWithTombstones(local, [], tombstones, {});
    expect(res.merged.map((e) => e.mediaId)).toEqual(['tt555']);
    expect(res.uploadCandidates.map((e) => e.mediaId)).toEqual(['tt555']);
  });

  it('always preserves the Clear All key when pruning tombstones', () => {
    const raw: Record<string, string> = {
      [WATCH_HISTORY_CLEAR_ALL_KEY]: '2026-12-01T00:00:00.000Z',
    };
    for (let i = 0; i < 12; i++) {
      raw[`tt${i}:0:0`] = new Date(Date.parse('2026-12-10T00:00:00.000Z') + i * 1000).toISOString();
    }
    const pruned = pruneWatchTombstones(raw, 5);
    expect(Object.keys(pruned)).toHaveLength(5);
    expect(pruned[WATCH_HISTORY_CLEAR_ALL_KEY]).toBe('2026-12-01T00:00:00.000Z');
    expect(pruned['tt11:0:0']).toBeDefined();
    expect(pruned['tt0:0:0']).toBeUndefined();
  });
});
