import { describe, expect, it } from 'vitest';
import { computePlaybackEndTimeMs, formatPlaybackEndTime } from '../playbackTime.js';

function localTimeMs(year: number, monthIndex: number, day: number, hour: number, minute: number): number {
  return new Date(year, monthIndex, day, hour, minute, 0, 0).getTime();
}

describe('playbackTime', () => {
  it('computes finish time for start time + 30 minute duration', () => {
    const start = localTimeMs(2026, 11, 26, 13, 32); // 1:32 PM
    expect(formatPlaybackEndTime(0, 1800, 1, start, '12h')).toBe('2:02 PM');
    expect(formatPlaybackEndTime(0, 1800, 1, start, '24h')).toBe('14:02');
  });

  it('pushes finish time forward when paused', () => {
    const start = localTimeMs(2026, 11, 26, 13, 32); // 1:32 PM
    const afterPause = start + 5 * 60 * 1000; // 5 min later, still at positionSec = 0
    expect(formatPlaybackEndTime(0, 1800, 1, afterPause, '12h')).toBe('2:07 PM');
  });

  it('accounts for playback speed', () => {
    const start = localTimeMs(2026, 11, 26, 13, 32); // 1:32 PM
    expect(formatPlaybackEndTime(0, 1800, 1.5, start, '12h')).toBe('1:52 PM');
    expect(formatPlaybackEndTime(0, 1800, 2, start, '12h')).toBe('1:47 PM');
  });

  it('reduces finish time when seeking forward', () => {
    const start = localTimeMs(2026, 11, 26, 13, 32); // 1:32 PM
    expect(formatPlaybackEndTime(600, 1800, 1, start, '12h')).toBe('1:52 PM'); // 20 min left
  });

  it('wraps cleanly across midnight', () => {
    const lateNight = localTimeMs(2026, 11, 26, 23, 45); // 11:45 PM
    expect(formatPlaybackEndTime(0, 1800, 1, lateNight, '12h')).toBe('12:15 AM');
    expect(formatPlaybackEndTime(0, 1800, 1, lateNight, '24h')).toBe('00:15');
  });

  it('returns null for invalid or non-positive duration', () => {
    const now = localTimeMs(2026, 11, 26, 13, 32);
    expect(computePlaybackEndTimeMs(0, 0, 1, now)).toBeNull();
    expect(formatPlaybackEndTime(0, 0, 1, now)).toBeNull();
    expect(formatPlaybackEndTime(0, -10, 1, now)).toBeNull();
    expect(formatPlaybackEndTime(-5, 1800, 1, now)).toBeNull();
    expect(formatPlaybackEndTime(0, Number.NaN, 1, now)).toBeNull();
  });

  it('clamps position past duration to current time', () => {
    const now = localTimeMs(2026, 11, 26, 13, 32);
    expect(computePlaybackEndTimeMs(2000, 1800, 1, now)).toBe(now);
    expect(formatPlaybackEndTime(2000, 1800, 1, now, '12h')).toBe('1:32 PM');
  });
});
