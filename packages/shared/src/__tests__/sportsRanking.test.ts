import { describe, expect, it } from 'vitest';
import {
  MAX_APPROVED_SPORTS_STREAMS,
  SPORT_CATEGORIES,
  SPORT_LEAGUES,
  detectStreamHeight,
  getSportsStreamQualityScore,
  isBelow720pStream,
  isHlsSlateUrl,
  isSportsPlaceholderOrNonStream,
  matchStreamsForGame,
  rankAndTrimSportsStreams,
  type M3UChannel,
  type MatchedSportStream,
  type SportMatch,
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

  it('penalizes very sluggish streams (>4500ms) below snappy 1080p feeds and prioritizes provider reliability', () => {
    const streams = [
      makeStream('uhd-sluggish', 'Game 4K', '4K'),
      makeStream('fhd-snappy', 'Game 1080p', '1080p'),
    ];
    const health: Record<string, StreamProbeResult> = {
      'https://example.com/uhd-sluggish.m3u8': { url: 'https://example.com/uhd-sluggish.m3u8', status: 'ok', latencyMs: 5200 },
      'https://example.com/fhd-snappy.m3u8': { url: 'https://example.com/fhd-snappy.m3u8', status: 'ok', latencyMs: 200 },
    };

    expect(getSportsStreamQualityScore(streams[0], health[streams[0].url])).toBe(40); // 44 + 4 (addon) - 8 (slow)
    expect(getSportsStreamQualityScore(streams[1], health[streams[1].url])).toBe(44); // 40 + 4 (addon)
    const ranked = rankAndTrimSportsStreams(streams, health);
    expect(ranked.approved.map((s) => s.id)).toEqual(['fhd-snappy', 'uhd-sluggish']);

    const providerStreams: MatchedSportStream[] = [
      { ...makeStream('nuvio', 'NFL 1080p', '1080p'), sourceName: '🏆 Nuvio Live Sports' },
      { ...makeStream('ss', 'NFL 1080p', '1080p'), sourceName: 'Sports Streams' },
      { ...makeStream('nebula', 'NFL 1080p', '1080p'), sourceName: 'Nebula Sports' },
    ];
    const pHealth: Record<string, StreamProbeResult> = {
      [providerStreams[0].url]: { url: providerStreams[0].url, status: 'ok', latencyMs: 180 },
      [providerStreams[1].url]: { url: providerStreams[1].url, status: 'ok', latencyMs: 220 },
      [providerStreams[2].url]: { url: providerStreams[2].url, status: 'ok', latencyMs: 250 },
    };
    const pRanked = rankAndTrimSportsStreams(providerStreams, pHealth);
    expect(pRanked.approved.map((s) => s.id)).toEqual(['nebula', 'ss', 'nuvio']);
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

  it('catches 270p, Unicode × dimensions, and static slate bitrates even when labelled 720p', () => {
    expect(detectStreamHeight('Feed 270p')).toBe(270);
    expect(detectStreamHeight('Feed 480×270')).toBe(270);
    expect(detectStreamHeight('Feed 960×540')).toBe(540);
    expect(detectStreamHeight('Feed 1920×1080')).toBe(1080);
    expect(isBelow720pStream('Feed 270p')).toBe(true);
    expect(isBelow720pStream('Feed 480×270')).toBe(true);
    expect(isBelow720pStream('Feed 640p')).toBe(true);
    expect(isBelow720pStream('Soccer PPV 10 · 720p 30fps · ~171 kbps TS')).toBe(true);
    expect(isBelow720pStream('Feed 720p · ~0.5 Mbps')).toBe(true);
    expect(isBelow720pStream('Feed 1920×1080 · ~3.7 Mbps TS')).toBe(false);
  });

  it('detects HLS slate URLs and sports placeholder/future/wrong-sport slots', () => {
    expect(isHlsSlateUrl('https://b2.papacito.cfd/_slate/A1/s_038.ts')).toBe(true);
    expect(isHlsSlateUrl('https://cdn.example.com/live/starting_soon/index.m3u8')).toBe(true);
    expect(isHlsSlateUrl('https://cdn.example.com/offline.m3u8')).toBe(true);
    expect(isHlsSlateUrl('https://east.papacito.cfd/leaf/23332ca-tsn-1/1798095814/seg_23970.ts')).toBe(false);
    expect(
      isSportsPlaceholderOrNonStream({
        title: 'Channels may be down before the event. They will usually go live near kickoff.',
      }),
    ).toBe(true);
    expect(
      isSportsPlaceholderOrNonStream({
        title: 'If streams are not working, try using an external player',
      }),
    ).toBe(true);

    const nowMs = Date.parse('2026-12-25T23:00:00Z');
    expect(
      isSportsPlaceholderOrNonStream({
        url: 'https://www.google.com',
        name: 'CDN (Premium)',
        title: '🔒 Upgrade to watch',
      }),
    ).toBe(true);
    expect(
      isSportsPlaceholderOrNonStream({
        url: 'https://sports.highfly.to/health',
        name: 'Tip: Use an external player',
      }),
    ).toBe(true);
    expect(
      isSportsPlaceholderOrNonStream({
        url: 'https://stream.example.com/live.m3u8',
        name: 'Direct Stream · Kaizu | Soccer PPV 7 · CA · Next · Feed 2',
        matchStatus: 'live',
        sport: 'football',
        nowMs,
      }),
    ).toBe(true);
    expect(
      isSportsPlaceholderOrNonStream({
        url: 'https://stream.example.com/live.m3u8',
        name: 'Direct Stream · Kaizu | DAZN PPV 12 · CA · Next · Feed 1',
        matchStatus: 'live',
        sport: 'football',
        nowMs,
      }),
    ).toBe(true);
    expect(
      isSportsPlaceholderOrNonStream({
        url: 'https://stream.example.com/live.m3u8',
        name: 'US (ESPN+ 031) | NFL Football: Bills vs. Broncos (2026-12-26 03:00:00) · Feed 1',
        matchStatus: 'live',
        sport: 'football',
        nowMs,
      }),
    ).toBe(true);
    expect(
      isSportsPlaceholderOrNonStream({
        url: 'https://stream.example.com/live.m3u8',
        name: 'Stream will be starting soon',
        matchStatus: 'live',
        sport: 'football',
        nowMs,
      }),
    ).toBe(true);
    expect(
      isSportsPlaceholderOrNonStream({
        url: 'https://papacito.cfd/m3u/23332ca-tsn-1/live.m3u8',
        name: 'Leaf (Strong) · CA : TSN 1',
        title: '1920x1080 · Stereo · ~6.6 Mbps · small delay',
        matchStatus: 'live',
        sport: 'football',
        nowMs,
      }),
    ).toBe(false);
  });

  it('includes NFL RedZone as a Football league and prioritizes RedZone channels over NFL Network', () => {
    expect(SPORT_CATEGORIES.some((c) => (c.key as string) === 'redzone')).toBe(false);
    expect(SPORT_LEAGUES.football.some((l) => l.slug === 'nfl-redzone')).toBe(true);

    const rzMatch: SportMatch = {
      id: 'nfl-redzone',
      sport: 'football',
      leagueId: 'nfl-redzone',
      leagueName: 'NFL RedZone',
      status: 'live',
      statusText: 'NFL RedZone · Whip-Around',
      startTime: '2026-12-27T18:00:00Z',
      home: { id: 'nfl-redzone', name: 'NFL RedZone', shortName: 'RedZone', abbreviation: 'RZ' },
      away: { id: 'nfl-whiparound', name: 'Every Touchdown Live', shortName: 'Whip-Around', abbreviation: 'NFL' },
    };
    const channels: M3UChannel[] = [
      {
        id: 'nfln',
        sourceId: 'src',
        priority: 'fallback',
        name: 'NFL Network HD',
        cleanName: 'NFL Network HD',
        url: 'https://example.com/nfln.m3u8',
        badges: { resolution: '1080p' },
        isHealthy: true,
      },
      {
        id: 'rz',
        sourceId: 'src',
        priority: 'fallback',
        name: 'NFL RedZone HD',
        cleanName: 'NFL RedZone HD',
        url: 'https://example.com/rz.m3u8',
        badges: { resolution: '1080p' },
        isHealthy: true,
      },
      {
        id: 'soccer',
        sourceId: 'src',
        priority: 'fallback',
        name: 'Sky Sports Premier League',
        cleanName: 'Sky Sports Premier League',
        url: 'https://example.com/epl.m3u8',
        badges: { resolution: '1080p' },
        isHealthy: true,
      },
    ];
    const matched = matchStreamsForGame(rzMatch, [], channels);
    expect(matched.map((s) => s.url)).toEqual([
      'https://example.com/rz.m3u8',
      'https://example.com/nfln.m3u8',
    ]);
  });
});
