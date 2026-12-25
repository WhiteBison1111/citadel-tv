import { describe, expect, it } from 'vitest';
import {
  MAX_APPROVED_SPORTS_STREAMS,
  getSportsStreamQualityScore,
  isBelow720pStream,
  rankAndTrimSportsStreams,
  type MatchedSportStream,
  type StreamProbeResult,
} from '../index.js';

function makeStream(id: string, title: string, resolution?: string, score = 100): MatchedSportStream {
  return {
    id,
    sourceKind: 'stremio-addon',
    sourceName: 'Test Addon',
    channelName: title,
    cleanTitle: title,
    url: `https://example.com/${id}.m3u8`,
    badges: resolution ? { resolution } : {},
    score,
    webCompatible: true,
  };
}

describe('sportsMatcher ranking, 720p minimum & top-25 trim', () => {
  it('detects below-720p labels, dimensions, CAM rips, low bitrate, and probed heights', () => {
    expect(isBelow720pStream('ESPN SD', 'SD')).toBe(true);
    expect(isBelow720pStream('ESPN 540p')).toBe(true);
    expect(isBelow720pStream('ESPN 576p')).toBe(true);
    expect(isBelow720pStream('ESPN 480p')).toBe(true);
    expect(isBelow720pStream('ESPN 360p')).toBe(true);
    expect(isBelow720pStream('Feed 960x540')).toBe(true);
    expect(isBelow720pStream('Feed 854x480')).toBe(true);
    expect(isBelow720pStream('Movie HDCAM')).toBe(true);
    expect(isBelow720pStream('Movie HDTS')).toBe(true);
    expect(isBelow720pStream('Feed ~0.9 Mbps')).toBe(true);
    expect(isBelow720pStream('ESPN Live', undefined, 480)).toBe(true);

    expect(isBelow720pStream('ESPN 720p', '720p')).toBe(false);
    expect(isBelow720pStream('ESPN 1080p', '1080p')).toBe(false);
    expect(isBelow720pStream('Feed 1920x1080')).toBe(false);
    expect(isBelow720pStream('ESPN 4K', '4K')).toBe(false);
    expect(isBelow720pStream('ESPN Live', undefined, 1080)).toBe(false);
  });

  it('excludes sub-720p and probed height < 720 streams, preferring 1080p and lowest latency', () => {
    const streams = [
      makeStream('sd', 'ESPN SD 480p', '480p'),
      makeStream('probed-low', 'Mystery Feed', undefined),
      makeStream('dim-low', 'Feed 960x540', undefined),
      makeStream('hd', 'ESPN 720p', '720p'),
      makeStream('fhd-slow', 'ESPN 1080p', '1080p'),
      makeStream('fhd-fast', 'ESPN 1080p', '1080p'),
      makeStream('fhd-60', 'ESPN 1080p 60fps', '1080p'),
      makeStream('unprobed-4k', 'ESPN 4K', '4K'),
    ];
    const health: Record<string, StreamProbeResult> = {
      'https://example.com/sd.m3u8': { url: 'https://example.com/sd.m3u8', status: 'ok', latencyMs: 90 },
      'https://example.com/probed-low.m3u8': {
        url: 'https://example.com/probed-low.m3u8',
        status: 'ok',
        latencyMs: 80,
        height: 480,
        detectedResolution: '480p',
      },
      'https://example.com/dim-low.m3u8': { url: 'https://example.com/dim-low.m3u8', status: 'ok', latencyMs: 70 },
      'https://example.com/hd.m3u8': { url: 'https://example.com/hd.m3u8', status: 'ok', latencyMs: 150 },
      'https://example.com/fhd-slow.m3u8': { url: 'https://example.com/fhd-slow.m3u8', status: 'ok', latencyMs: 950 },
      'https://example.com/fhd-fast.m3u8': { url: 'https://example.com/fhd-fast.m3u8', status: 'ok', latencyMs: 180 },
      'https://example.com/fhd-60.m3u8': { url: 'https://example.com/fhd-60.m3u8', status: 'ok', latencyMs: 220 },
    };

    const ranked = rankAndTrimSportsStreams(streams, health);
    expect(ranked.approved.map((s) => s.id)).toEqual([
      'fhd-60',
      'fhd-fast',
      'fhd-slow',
      'hd',
      'unprobed-4k',
    ]);
    expect(ranked.lowQualityCount).toBe(3);
    expect(ranked.invalid.map((s) => s.id)).toContain('sd');
    expect(ranked.invalid.map((s) => s.id)).toContain('probed-low');
    expect(ranked.invalid.map((s) => s.id)).toContain('dim-low');
  });

  it('penalizes sluggish streams (>2500ms) below snappy 1080p feeds', () => {
    const streams = [
      makeStream('uhd-sluggish', 'Game 4K', '4K'),
      makeStream('fhd-snappy', 'Game 1080p', '1080p'),
    ];
    const health: Record<string, StreamProbeResult> = {
      'https://example.com/uhd-sluggish.m3u8': { url: 'https://example.com/uhd-sluggish.m3u8', status: 'ok', latencyMs: 3200 },
      'https://example.com/fhd-snappy.m3u8': { url: 'https://example.com/fhd-snappy.m3u8', status: 'ok', latencyMs: 200 },
    };

    expect(getSportsStreamQualityScore(streams[0], health[streams[0].url])).toBe(29);
    expect(getSportsStreamQualityScore(streams[1], health[streams[1].url])).toBe(40);
    const ranked = rankAndTrimSportsStreams(streams, health);
    expect(ranked.approved.map((s) => s.id)).toEqual(['fhd-snappy', 'uhd-sluggish']);
  });

  it('trims 60 approved candidates to top 25 while routing dead/blocked/timeout to invalid', () => {
    const streams: MatchedSportStream[] = [];
    const health: Record<string, StreamProbeResult> = {};
    for (let i = 0; i < 60; i++) {
      const s = makeStream(`ok-${i}`, `Stream ${i} 1080p`, '1080p', 100);
      streams.push(s);
      health[s.url] = { url: s.url, status: 'ok', latencyMs: 100 + i * 10 };
    }
    const dead = makeStream('dead-1', 'Dead 1080p', '1080p');
    const blocked = makeStream('blocked-1', 'Blocked 1080p', '1080p');
    const timeout = makeStream('timeout-1', 'Timeout 1080p', '1080p');
    streams.push(dead, blocked, timeout);
    health[dead.url] = { url: dead.url, status: 'dead', reason: 'HTTP 404' };
    health[blocked.url] = { url: blocked.url, status: 'blocked', reason: 'HTTP 403' };
    health[timeout.url] = { url: timeout.url, status: 'timeout', reason: 'Timeout' };

    const ranked = rankAndTrimSportsStreams(streams, health);
    expect(MAX_APPROVED_SPORTS_STREAMS).toBe(25);
    expect(ranked.approved.length).toBe(25);
    expect(ranked.totalApprovedCount).toBe(60);
    expect(ranked.verifiedCount).toBe(25);
    expect(ranked.approved[0].id).toBe('ok-0');
    expect(ranked.approved[24].id).toBe('ok-24');
    expect(ranked.invalidCount).toBe(3);
    expect(ranked.invalid.map((s) => s.id)).toEqual(['blocked-1', 'timeout-1', 'dead-1']);
  });
});
