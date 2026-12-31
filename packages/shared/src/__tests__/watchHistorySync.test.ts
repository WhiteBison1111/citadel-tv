import { describe, expect, it } from 'vitest';
import {
  WATCH_HISTORY_CLEAR_ALL_KEY,
  dedupeWatchHistory,
  episodeWatchedKeys,
  isEndedOrCanceledSeriesStatus,
  isEpisodeWatched,
  isFinishedMovieEntry,
  mergeWatchHistoryWithTombstones,
  mergeWatchlistWithTombstones,
  pruneWatchTombstones,
  shouldRemoveFinishedSeries,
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

  it('collapses bare series entry and episode entry across tmdb/imdb IDs to the latest episode', () => {
    const bareRemote: WatchHistoryEntry = {
      mediaId: 'tmdb:4574',
      mediaType: 'series',
      title: 'X-Men',
      positionSec: 400,
      durationSec: 1320,
      updatedAt: '2026-12-24T18:00:00.000Z',
    };
    const epLocal: WatchHistoryEntry = {
      mediaId: 'tt0103584',
      mediaType: 'series',
      title: 'X-Men',
      season: 4,
      episode: 14,
      positionSec: 180,
      durationSec: 1320,
      updatedAt: '2026-12-24T17:00:00.000Z',
    };

    const deduped = dedupeWatchHistory([bareRemote, epLocal]);
    expect(deduped.kept).toHaveLength(1);
    expect(deduped.kept[0].mediaId).toBe('tt0103584');
    expect(deduped.kept[0].season).toBe(4);
    expect(deduped.kept[0].episode).toBe(14);
    expect(deduped.superseded).toEqual([bareRemote]);

    const merged = mergeWatchHistoryWithTombstones([epLocal], [bareRemote], {}, {});
    expect(merged.merged).toHaveLength(1);
    expect(merged.merged[0].season).toBe(4);
    expect(merged.merged[0].episode).toBe(14);
    expect(merged.remoteDeleteKeys).toEqual([
      { mediaId: 'tmdb:4574', season: undefined, episode: undefined },
    ]);
  });

  it('keeps only the latest watched episode for a series and schedules older remote episodes for deletion', () => {
    const oldEp: WatchHistoryEntry = {
      mediaId: 'tt0103584',
      mediaType: 'series',
      title: 'X-Men',
      season: 4,
      episode: 14,
      positionSec: 1200,
      durationSec: 1320,
      updatedAt: '2026-12-24T16:00:00.000Z',
    };
    const newEp: WatchHistoryEntry = {
      mediaId: 'tt0103584',
      mediaType: 'series',
      title: 'X-Men',
      season: 4,
      episode: 15,
      positionSec: 60,
      durationSec: 1320,
      updatedAt: '2026-12-24T17:00:00.000Z',
    };
    const res = mergeWatchHistoryWithTombstones([newEp], [oldEp], {}, {});
    expect(res.merged).toHaveLength(1);
    expect(res.merged[0].episode).toBe(15);
    expect(res.remoteDeleteKeys).toEqual([{ mediaId: 'tt0103584', season: 4, episode: 14 }]);
    expect(res.uploadCandidates.map((e) => e.episode)).toEqual([15]);
  });

  it('does not collapse distinct shows or distinct movies', () => {
    const showA: WatchHistoryEntry = {
      mediaId: 'tt0103584',
      mediaType: 'series',
      title: 'X-Men',
      season: 4,
      episode: 14,
      positionSec: 120,
      durationSec: 1320,
      updatedAt: '2026-12-24T17:00:00.000Z',
    };
    const showB: WatchHistoryEntry = {
      mediaId: 'tt0999999',
      mediaType: 'series',
      title: 'X-Men 97',
      season: 1,
      episode: 3,
      positionSec: 90,
      durationSec: 1800,
      updatedAt: '2026-12-24T18:00:00.000Z',
    };
    const movie: WatchHistoryEntry = {
      mediaId: 'tt0120903',
      mediaType: 'movie',
      title: 'X-Men',
      positionSec: 500,
      durationSec: 6200,
      updatedAt: '2026-12-24T15:00:00.000Z',
    };
    const { kept, superseded } = dedupeWatchHistory([showA, showB, movie]);
    expect(kept).toHaveLength(3);
    expect(superseded).toHaveLength(0);
  });

  it('tracks watched episodes across tmdb/imdb IDs and whole-series watched IDs', () => {
    const keys = episodeWatchedKeys('tmdb:4574', 'tt0103584', 4, 14);
    expect(keys).toEqual(['tmdb:4574:4:14', 'tt0103584:4:14']);

    expect(isEpisodeWatched(['tt0103584:4:14'], 'tmdb:4574', 'tt0103584', 4, 14)).toBe(true);
    expect(isEpisodeWatched(['tmdb:4574:4:14'], 'tt0103584', undefined, 4, 14)).toBe(false);
    expect(isEpisodeWatched(['tmdb:4574'], 'tmdb:4574', 'tt0103584', 1, 1)).toBe(true);
    expect(isEpisodeWatched(['tt0103584:4:13'], 'tmdb:4574', 'tt0103584', 4, 14)).toBe(false);
  });

  it('merges TV-local and Web-remote watchlist items without losing either side', () => {
    const local = [{ id: 'tmdb:100', poster: 'p1' }];
    const remote = [{ id: 'tmdb:200', poster: 'p2', background: 'b2' }];
    const res = mergeWatchlistWithTombstones(local, remote, {}, {});
    expect(res.merged.map((x) => x.id)).toEqual(['tmdb:100', 'tmdb:200']);
    expect(res.localDirty).toBe(true);
    expect(res.remoteDirty).toBe(true);
  });

  it('respects watchlist tombstones and allows re-adding with a newer addedAt timestamp', () => {
    const local = [{ id: 'tmdb:100' }, { id: 'tmdb:300' }];
    const remote = [{ id: 'tmdb:100' }, { id: 'tmdb:200' }];
    const res1 = mergeWatchlistWithTombstones(
      local,
      remote,
      { 'tmdb:100': '2026-12-20T10:00:00.000Z' },
      { 'tmdb:100': '2026-12-20T10:00:00.000Z' },
      {},
      { 'tmdb:100': '2026-12-21T10:00:00.000Z' },
    );
    expect(res1.merged.map((x) => x.id)).toEqual(['tmdb:300', 'tmdb:200']);
    expect(res1.remoteDirty).toBe(true);

    const res2 = mergeWatchlistWithTombstones(
      local,
      remote,
      { 'tmdb:100': '2026-12-22T10:00:00.000Z' },
      { 'tmdb:100': '2026-12-20T10:00:00.000Z' },
      {},
      { 'tmdb:100': '2026-12-21T10:00:00.000Z' },
    );
    expect(res2.merged.map((x) => x.id)).toContain('tmdb:100');
  });

  it('auto-removes finished movies from Continue Watching while keeping active TV shows', () => {
    const finishedMovie: WatchHistoryEntry = {
      mediaId: 'tt0347149',
      mediaType: 'movie',
      title: "Howl's Moving Castle",
      positionSec: 7119,
      durationSec: 7149,
      updatedAt: '2026-12-31T17:11:57.000Z',
    };
    const inProgressMovie: WatchHistoryEntry = {
      mediaId: 'tmdb:129',
      mediaType: 'movie',
      title: 'Spirited Away',
      positionSec: 2231,
      durationSec: 7472,
      updatedAt: '2026-12-31T18:13:45.000Z',
    };
    const activeShow: WatchHistoryEntry = {
      mediaId: 'tmdb:224377',
      mediaType: 'series',
      title: 'Harry Potter',
      season: 1,
      episode: 2,
      positionSec: 3628,
      durationSec: 3765,
      updatedAt: '2026-12-26T21:08:55.000Z',
    };

    expect(isFinishedMovieEntry(finishedMovie)).toBe(true);
    expect(isFinishedMovieEntry(inProgressMovie)).toBe(false);
    expect(isFinishedMovieEntry(activeShow)).toBe(false);

    expect(isEndedOrCanceledSeriesStatus('Returning Series')).toBe(false);
    expect(isEndedOrCanceledSeriesStatus('In Production')).toBe(false);
    expect(isEndedOrCanceledSeriesStatus('Ended')).toBe(true);
    expect(isEndedOrCanceledSeriesStatus('Canceled')).toBe(true);

    expect(
      shouldRemoveFinishedSeries({
        showStatus: 'Returning Series',
        isSeriesFinale: true,
        positionSec: 2650,
        durationSec: 2700,
      }),
    ).toBe(false);
    expect(
      shouldRemoveFinishedSeries({
        showStatus: 'Ended',
        isSeriesFinale: false,
        positionSec: 1240,
        durationSec: 1246,
      }),
    ).toBe(false);
    expect(
      shouldRemoveFinishedSeries({
        showStatus: 'Ended',
        isSeriesFinale: true,
        positionSec: 1240,
        durationSec: 1246,
      }),
    ).toBe(true);

    const merged = mergeWatchHistoryWithTombstones([], [finishedMovie, inProgressMovie, activeShow]);
    expect(merged.merged.map((e) => e.mediaId)).toEqual(['tmdb:129', 'tmdb:224377']);
    expect(merged.remoteDeleteKeys.map((k) => k.mediaId)).toContain('tt0347149');
  });
});
