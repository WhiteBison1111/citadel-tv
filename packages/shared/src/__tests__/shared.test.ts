import { describe, expect, it } from 'vitest';
import {
  CONTENT_GENRE_CATEGORIES,
  DEFAULT_ENABLED_GENRES,
  DEFAULT_TITLE_OPTIMIZER_CONFIG,
  buildExternalPlayerUrl,
  buildNormandyBackupJson,
  buildXtreamEpgUrl,
  buildXtreamM3uUrl,
  buildXtreamSeriesStreamUrl,
  buildXtreamVodStreamUrl,
  computeSeriesCreditsTiming,
  detectAudioTag,
  detectStreamLanguages,
  euclideanDistance,
  extractM3uHeaderEpgUrls,
  formatMediaTypeLabel,
  getAddonConfigureUrl,
  getGenreCategoryById,
  inheritMissingProfileAddons,
  isAnimeContent,
  isBlockedDrmOrDashStream,
  isBrowserAudioSafe,
  isMismatchedVodStreamTitle,
  matchFaceDescriptorsToCast,
  matchGenreCategories,
  matchStreamsForGame,
  optimizeTitle,
  orderExternalSubtitlesForAnime,
  parseM3U,
  parseNuvioLiveTvBackupJson,
  parseTransferPayload,
  parseXmltvEpg,
  parseXmltvTimestamp,
  resolvePreferredLanguage,
  scoreStreamForPlayback,
  type PlaybackSettings,
  type ResolvedStream,
  type SportMatch,
} from '../index.js';

describe('Title Optimizer', () => {
  it('strips clutter tags and wrapped country tags while preserving extracted badges', () => {
    const res = optimizeTitle('|EN| Channel A | 4K HDR | HEVC | UHD', DEFAULT_TITLE_OPTIMIZER_CONFIG);
    expect(res.cleanTitle).toBe('Channel A');
    expect(res.extractedBadges.resolution).toBe('4K');
    expect(res.extractedBadges.hdr).toBe('HDR');
    expect(res.extractedBadges.codec).toBe('HEVC');
    expect(res.extractedBadges.language).toBe('English');
  });

  it('strips wrapped (HD), [4K], emojis, and custom words case-insensitively', () => {
    const res = optimizeTitle('🔥 [US] Northbound (HD) [4k] x265 CAM', {
      enabled: true,
      removeWords: ['4K', 'HD', 'x265', 'CAM'],
      stripCountryTags: true,
      stripEmojis: true,
    });
    expect(res.cleanTitle).toBe('Northbound');
  });

  it('returns raw trimmed title when disabled', () => {
    const res = optimizeTitle('  [UK] Movie 4K HDR  ', {
      enabled: false,
      removeWords: ['4K', 'HDR'],
      stripCountryTags: true,
      stripEmojis: true,
    });
    expect(res.cleanTitle).toBe('[UK] Movie 4K HDR');
    expect(res.extractedBadges.resolution).toBe('4K');
  });
});

describe('M3U Parser & Xtream Builder', () => {
  it('parses EXTINF metadata and stream URLs with Title Optimizer', () => {
    const sample = `#EXTM3U
#EXTINF:-1 tvg-id="espn.us" tvg-logo="https://img.test/espn.png" group-title="Sports",|US| ESPN 4K UHD 60fps
https://stream.example.com/espn/index.m3u8
#EXTINF:-1 group-title="Sports",Sky Sports Premier League HD
https://stream.example.com/sky/live.m3u8`;

    const channels = parseM3U(sample, 'my-pl', 'byo');
    expect(channels).toHaveLength(2);
    expect(channels[0].cleanName).toBe('ESPN');
    expect(channels[0].badges.resolution).toBe('4K');
    expect(channels[0].badges.fps).toBe('60 fps');
    expect(channels[0].priority).toBe('byo');
    expect(channels[1].cleanName).toBe('Sky Sports Premier League');
  });

  it('drops ClearKey/DASH/player-locked entries from M3U playlists', () => {
    const sample = `#EXTM3U
#EXTINF:-1 group-title="Sports",Good Sports HD
https://stream.example.com/good/index.m3u8
#EXTINF:-1 group-title="Sports",ClearKey Sports DASH
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key=abc:def
https://stream.example.com/ck/index.m3u8
#EXTINF:-1 group-title="Sports",ERT Sports 1
https://stream.example.com/ert-sports.mpd
#EXTINF:-1 group-title="Sports",1080p ClearKey DASH Plays only in Nebula Player
https://stream.example.com/nebula/index.m3u8
#EXTINF:-1 group-title="Sports",Normal DASH-free Sports
https://stream.example.com/normal/index.m3u8`;

    const channels = parseM3U(sample, 'my-pl', 'byo');
    expect(channels.map((c) => c.cleanName)).toEqual(['Good Sports', 'Normal DASH-free Sports']);
    expect(isBlockedDrmOrDashStream({ url: 'https://x.test/a.mpd' })).toBe(true);
    expect(isBlockedDrmOrDashStream({ url: 'https://x.test/a.m3u8', title: '1080p ClearKey DASH' })).toBe(true);
    expect(isBlockedDrmOrDashStream({ url: 'https://x.test/a.m3u8', title: 'SD Sports' })).toBe(false);
  });

  it('builds valid Xtream Codes M3U URL', () => {
    const url = buildXtreamM3uUrl('http://provider.test:8080/', 'alice', 'secret');
    expect(url).toBe(
      'http://provider.test:8080/get.php?username=alice&password=secret&type=m3u_plus&output=m3u8',
    );
  });
});

describe('Sports Stream Matcher', () => {
  it('prioritizes BYO M3U and Stremio addons ahead of fallback FTA channels', () => {
    const match: SportMatch = {
      id: 'm1',
      sport: 'soccer',
      leagueId: 'eng.1',
      leagueName: 'Premier League',
      status: 'live',
      statusText: "40'",
      startTime: new Date().toISOString(),
      home: { id: 'manutd', name: 'Manchester United', shortName: 'Man Utd', abbreviation: 'MUN' },
      away: { id: 'arsenal', name: 'Arsenal', shortName: 'Arsenal', abbreviation: 'ARS' },
    };

    const channels = [
      {
        id: 'fta-1',
        sourceId: 'fta',
        priority: 'fallback' as const,
        name: 'Premier League Sport HD',
        cleanName: 'Premier League Sport',
        url: 'https://fta.test/pl.m3u8',
        badges: { resolution: 'HD' },
      },
      {
        id: 'byo-1',
        sourceId: 'byo',
        priority: 'byo' as const,
        name: 'Man Utd vs Arsenal 4K',
        cleanName: 'Man Utd vs Arsenal',
        url: 'https://byo.test/mu-ars.m3u8',
        badges: { resolution: '4K' },
      },
    ];

    const matched = matchStreamsForGame(match, [], channels);
    expect(matched).toHaveLength(2);
    expect(matched[0].sourceKind).toBe('byo-m3u');
    expect(matched[1].sourceKind).toBe('fallback-fta');
  });

  it('rejects unrelated public FTA Sports channels (cornhole, golf, soccer, college) on NFL games', () => {
    const match: SportMatch = {
      id: '401873139',
      sport: 'football',
      leagueId: 'nfl',
      leagueName: 'NFL',
      status: 'scheduled',
      statusText: 'Sun 1:00 PM',
      startTime: new Date().toISOString(),
      home: { id: 'kc', name: 'Kansas City Chiefs', shortName: 'Chiefs', abbreviation: 'KC' },
      away: { id: 'ne', name: 'New England Patriots', shortName: 'Patriots', abbreviation: 'NE' },
    };

    const channels = [
      {
        id: 'fta-cornhole',
        sourceId: 'fta',
        priority: 'fallback' as const,
        name: 'ACL Cornhole TV (1080p)',
        cleanName: 'ACL Cornhole TV',
        groupTitle: 'Sports',
        url: 'https://fta.test/cornhole.m3u8',
        badges: { resolution: '1080p' },
      },
      {
        id: 'fta-golf',
        sourceId: 'fta',
        priority: 'fallback' as const,
        name: '30A Golf Kingdom (720p)',
        cleanName: '30A Golf Kingdom',
        groupTitle: 'Sports',
        url: 'https://fta.test/golf.m3u8',
        badges: { resolution: '720p' },
      },
      {
        id: 'fta-alkass',
        sourceId: 'fta',
        priority: 'fallback' as const,
        name: 'Alkass One (1080p)',
        cleanName: 'Alkass One',
        groupTitle: 'Sports',
        url: 'https://fta.test/alkass1.m3u8',
        badges: { resolution: '1080p' },
      },
      {
        id: 'fta-arena',
        sourceId: 'fta',
        priority: 'fallback' as const,
        name: 'Arena Sport 1 Premium',
        cleanName: 'Arena Sport 1 Premium',
        groupTitle: 'Sports',
        url: 'http://fta.test/arena1',
        badges: {},
      },
      {
        id: 'fta-acc',
        sourceId: 'fta',
        priority: 'fallback' as const,
        name: 'ACC Digital Network (1080p)',
        cleanName: 'ACC Digital Network',
        groupTitle: 'Sports',
        url: 'https://fta.test/acc.m3u8',
        badges: { resolution: '1080p' },
      },
      {
        id: 'fta-foxnews',
        sourceId: 'fta',
        priority: 'fallback' as const,
        name: 'FOX News (1080p)',
        cleanName: 'FOX News',
        groupTitle: 'News',
        url: 'https://fta.test/foxnews.m3u8',
        badges: { resolution: '1080p' },
      },
      {
        id: 'fta-nfl',
        sourceId: 'fta',
        priority: 'fallback' as const,
        name: 'NFL Channel (1080p)',
        cleanName: 'NFL Channel',
        groupTitle: 'Sports',
        url: 'https://fta.test/nfl.m3u8',
        badges: { resolution: '1080p' },
      },
      {
        id: 'fta-golazo',
        sourceId: 'fta',
        priority: 'fallback' as const,
        name: 'CBS Sports Golazo (720p)',
        cleanName: 'CBS Sports Golazo',
        groupTitle: 'Sports',
        url: 'https://fta.test/golazo.m3u8',
        badges: { resolution: '720p' },
      },
      {
        id: 'fta-cbs',
        sourceId: 'fta',
        priority: 'fallback' as const,
        name: 'CBS Network (1080p)',
        cleanName: 'CBS Network',
        groupTitle: 'General',
        url: 'https://fta.test/cbs.m3u8',
        badges: { resolution: '1080p' },
      },
    ];

    const matched = matchStreamsForGame(match, [], channels);
    expect(matched.map((m) => m.cleanTitle)).toEqual(['NFL Channel', 'CBS Network']);
    expect(matched[0].subtitle).toBe('NFL channel');
    expect(matched[1].subtitle).toContain('Possible broadcaster (CBS)');
  });
});

describe('Stremio & Nuvio Addon Transfer Parser', () => {
  it('parses Stremio addonCollectionGet JSON and deduplicates URLs', () => {
    const stremioPayload = JSON.stringify({
      result: {
        addons: [
          {
            transportUrl: 'https://v3-cinemeta.strem.io/manifest.json',
            manifest: { id: 'cinemeta', name: 'Cinemeta', description: 'Catalog' },
          },
          {
            transportUrl: 'stremio://aiostreams.elfhosted.com/manifest.json/',
            manifest: { id: 'aiostreams', name: 'AIOStreams' },
          },
          {
            transportUrl: 'https://v3-cinemeta.strem.io/manifest.json',
            manifest: { id: 'cinemeta-dup', name: 'Cinemeta Dup' },
          },
        ],
      },
    });

    const parsed = parseTransferPayload(stremioPayload);
    expect(parsed.candidates).toHaveLength(2);
    expect(parsed.candidates[0].name).toBe('Cinemeta');
    expect(parsed.candidates[1].manifestUrl).toBe('https://aiostreams.elfhosted.com/manifest.json');
  });

  it('parses Nuvio plugin JSON and plain manifest URL lists', () => {
    const nuvioPayload = JSON.stringify({
      plugins: [
        { name: 'PlavioHD', url: 'https://plavio.example.com/manifest.json' },
      ],
    });
    const nuvioRes = parseTransferPayload(nuvioPayload);
    expect(nuvioRes.candidates).toHaveLength(1);
    expect(nuvioRes.candidates[0].kind).toBe('nuvio');

    const urlListRes = parseTransferPayload(
      'https://addon1.test/manifest.json\nstremio://addon2.test/manifest.json',
    );
    expect(urlListRes.candidates).toHaveLength(2);
    expect(urlListRes.candidates[1].manifestUrl).toBe('https://addon2.test/manifest.json');
  });

  it('round-trips Normandy backup JSON without exposing secrets', () => {
    const backup = buildNormandyBackupJson({
      addons: [
        {
          id: 'a1',
          name: 'Cinemeta',
          manifestUrl: 'https://v3-cinemeta.strem.io/manifest.json',
          enabled: true,
          kind: 'stremio',
        },
      ],
      titleOptimizer: DEFAULT_TITLE_OPTIMIZER_CONFIG,
      appearance: {
        heroStyle: 'compact',
        posterDensity: 'comfortable',
        accentTheme: 'gold',
        showRatings: true,
        showReleaseYear: true,
        clockFormat: '24h',
        showClock: true,
        rowOrder: ['Continue Watching', 'Movies & Series'],
      },
      playback: {
        maxQuality: '4k',
        preferredAudioLang: 'English',
        autoPlayNextEpisode: true,
        preferCachedDebrid: true,
        xrayAutoOnPause: true,
        hardwareAcceleration: true,
      },
      subtitleStyle: {
        language: 'English',
        fontSize: 'lg',
        textColor: '#fde047',
        backgroundOpacity: 'semi',
      },
    });

    const parsed = parseTransferPayload(backup);
    expect(parsed.candidates).toHaveLength(1);
    expect(parsed.appearance?.accentTheme).toBe('gold');
    expect(parsed.subtitleStyle?.fontSize).toBe('lg');
  });

  it('parses nested Nuvio backup JSON with addons, watch progress, catalogs, and debrid token', () => {
    const nestedNuvio = JSON.stringify({
      backup: {
        profile: {
          settings: {
            realDebridApiKey: 'RD_TEST_TOKEN_123',
          },
          installedAddons: [
            { name: 'AIOStreams', manifestUrl: 'https://aiostreams.elfhosted.com/manifest.json' },
            { name: 'AIOMetadata', url: 'https://aiometadata.elfhosted.com/manifest.json' },
          ],
          catalogSettings: [
            { id: 'top', type: 'movie', name: 'Popular Movies', enabled: true },
          ],
        },
        watchProgress: [
          {
            imdbId: 'tt0944947',
            type: 'series',
            title: 'Northbound',
            season: 1,
            episode: 4,
            currentTime: 612,
            duration: 3100,
          },
        ],
      },
    });

    const parsed = parseTransferPayload(nestedNuvio);
    expect(parsed.candidates).toHaveLength(2);
    expect(parsed.detectedDebrid?.provider).toBe('real-debrid');
    expect(parsed.detectedDebrid?.apiKey).toBe('RD_TEST_TOKEN_123');
    expect(parsed.catalogPrefs).toHaveLength(1);
    expect(parsed.watchHistory).toHaveLength(1);
    expect(parsed.watchHistory?.[0].positionSec).toBe(612);
  });

  it('parses NuvioPlusIPTV Live TV backup envelope with M3U, Xtream, and followed teams', () => {
    const liveTvBackup = JSON.stringify({
      format: 1,
      savedAt: 1797619200000,
      deviceId: 'phone-1',
      device: 'Pixel 9 Pro',
      data: {
        playlists: {
          t: 'str',
          v: JSON.stringify([
            {
              id: 'pl-m3u',
              name: 'Home Sports M3U',
              url: 'https://iptv.example.com/sports.m3u',
              enabled: true,
            },
            {
              id: 'pl-xtream',
              name: 'Provider Xtream',
              sourceType: 'xtream',
              xtreamServer: 'http://provider.test:8080/',
              xtreamUsername: 'alice',
              xtreamPassword: 'secret',
              enabled: true,
            },
            {
              id: 'pl-m3u-dup',
              name: 'Duplicate Sports M3U',
              url: 'https://iptv.example.com/sports.m3u',
              enabled: true,
            },
          ]),
        },
        sports_mine: {
          t: 'str',
          v: JSON.stringify({
            teams: [
              { l: 'nba', id: '13', n: 'Los Angeles Lakers', a: 'LAL' },
              { l: 'nfl', id: '25', n: 'Buffalo Bills', a: 'BUF' },
            ],
          }),
        },
        sports_mine_p2: {
          t: 'str',
          v: JSON.stringify({
            teams: [
              { l: 'nba', id: '13', n: 'los angeles lakers', a: 'LAL' },
              { l: 'eng.1', id: '359', n: 'Arsenal', a: 'ARS' },
            ],
          }),
        },
        epg_sources: {
          t: 'str',
          v: JSON.stringify([
            { id: 'epg-1', name: 'Main Guide', url: 'https://epg.example.com/guide.xml.gz', enabled: true },
          ]),
        },
        favorites: { t: 's', v: ['espn.us', 'sky.sports'] },
        favorite_groups: { t: 's', v: ['Sports'] },
        hidden_groups: { t: 's', v: ['Adult'] },
      },
    });

    const parsed = parseNuvioLiveTvBackupJson(liveTvBackup);
    expect(parsed.device).toBe('Pixel 9 Pro');
    expect(parsed.savedAtMs).toBe(1797619200000);
    expect(parsed.playlists).toHaveLength(2);
    expect(parsed.playlists[0]).toMatchObject({
      id: 'pl-m3u',
      name: 'Home Sports M3U',
      kind: 'm3u',
      url: 'https://iptv.example.com/sports.m3u',
      priority: 'byo',
    });
    expect(parsed.playlists[1]).toMatchObject({
      id: 'pl-xtream',
      name: 'Provider Xtream',
      kind: 'xtream',
      url: 'http://provider.test:8080/get.php?username=alice&password=secret&type=m3u_plus&output=m3u8',
      xtreamServer: 'http://provider.test:8080/',
      xtreamUsername: 'alice',
      xtreamPassword: 'secret',
      priority: 'byo',
    });
    expect(parsed.epgSources).toEqual([
      {
        id: 'epg-1',
        name: 'Main Guide',
        url: 'https://epg.example.com/guide.xml.gz',
        enabled: true,
        shiftMinutes: undefined,
      },
    ]);
    expect(parsed.favoriteChannels).toEqual(['espn.us', 'sky.sports']);
    expect(parsed.favoriteGroups).toEqual(['Sports']);
    expect(parsed.hiddenGroups).toEqual(['Adult']);
    expect(parsed.followedTeams).toEqual(['Los Angeles Lakers', 'Buffalo Bills', 'Arsenal']);
  });
});

describe('XMLTV EPG Parser & Xtream VOD Builders', () => {
  it('extracts url-tvg and x-tvg-url from M3U headers and builds Xtream URLs', () => {
    const m3u = `#EXTM3U url-tvg="https://epg1.test/a.xml.gz,https://epg2.test/b.xml" x-tvg-url="https://epg1.test/a.xml.gz"\n#EXTINF:-1 tvg-chno="12" catchup-days="3",ESPN\nhttps://s.test/espn.m3u8`;
    expect(extractM3uHeaderEpgUrls(m3u)).toEqual([
      'https://epg1.test/a.xml.gz',
      'https://epg2.test/b.xml',
    ]);
    const ch = parseM3U(m3u, 'src', 'byo');
    expect(ch[0].channelNumber).toBe(12);
    expect(ch[0].catchupDays).toBe(3);

    expect(buildXtreamEpgUrl('http://xt.test:8080/', 'u', 'p')).toBe(
      'http://xt.test:8080/xmltv.php?username=u&password=p',
    );
    expect(buildXtreamVodStreamUrl('http://xt.test:8080/', 'u', 'p', '42', '.mkv')).toBe(
      'http://xt.test:8080/movie/u/p/42.mkv',
    );
    expect(buildXtreamSeriesStreamUrl('http://xt.test:8080/', 'u', 'p', '99', 'mp4')).toBe(
      'http://xt.test:8080/series/u/p/99.mp4',
    );
  });

  it('parses XMLTV timestamps, entities, display names, and filters by window', () => {
    const ts = parseXmltvTimestamp('20261218200000 -0500');
    expect(ts).toBe(Date.UTC(2026, 11, 19, 1, 0, 0));

    const now = Date.now();
    const fmt = (ms: number) => {
      const d = new Date(ms);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00 +0000`;
    };

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="espn.us">
    <display-name>ESPN HD</display-name>
  </channel>
  <programme start="${fmt(now - 30 * 60_000)}" stop="${fmt(now + 30 * 60_000)}" channel="espn.us">
    <title>SportsCenter &amp; Highlights</title>
    <desc>Top plays &amp; analysis</desc>
    <category>Sports</category>
  </programme>
  <programme start="${fmt(now - 10 * 3_600_000)}" stop="${fmt(now - 9 * 3_600_000)}" channel="espn.us">
    <title>Old Show</title>
  </programme>
</tv>`;

    const parsed = parseXmltvEpg(xml, {
      windowStartMs: now - 3_600_000,
      windowEndMs: now + 3_600_000,
    });
    expect(parsed.channelDisplayNames['espn hd']).toBe('espn.us');
    expect(parsed.totalPrograms).toBe(1);
    expect(parsed.programsByChannel['espn.us'][0].title).toBe('SportsCenter & Highlights');
    expect(parsed.programsByChannel['espn.us'][0].category).toBe('Sports');
  });
});

describe('Local Face-Embedding Matcher', () => {
  const vec = (a: number, b: number) => [a, b, 0, 0];

  it('computes Euclidean distance accurately', () => {
    expect(euclideanDistance([0, 0], [3, 4])).toBe(5);
    expect(euclideanDistance([1, 2], [1, 2])).toBe(0);
    expect(euclideanDistance([], [])).toBe(Number.POSITIVE_INFINITY);
  });

  it('matches close descriptor to exact actor, rejects ambiguous/distant faces, and deduplicates', () => {
    const castEmbeddings = [
      {
        cast: { id: 25072, name: 'Oscar Isaac', character: 'Duke Leto Atreides', order: 2 },
        descriptor: vec(0.1, 0.0),
      },
      {
        cast: { id: 117642, name: 'Jason Momoa', character: 'Duncan Idaho', order: 6 },
        descriptor: vec(0.9, 0.0),
      },
    ];

    // Clear match to Oscar Isaac (dist = 0.05) + duplicate detection + distant unknown face (dist = 0.80 from Momoa)
    const matched = matchFaceDescriptorsToCast(
      [vec(0.15, 0.0), vec(0.12, 0.0), vec(1.7, 0.0)],
      castEmbeddings,
    );
    expect(matched).toHaveLength(1);
    expect(matched[0].name).toBe('Oscar Isaac');
    expect(matched[0].id).toBe(25072);
    expect(matched[0].visibility).toBe('face');
    expect(matched[0].confidence).toBeGreaterThanOrEqual(0.9);

    // Ambiguous mid-point face between two actors (dist = 0.58 to A, 0.60 to B, margin = 0.02 < 0.045)
    const ambiguous = matchFaceDescriptorsToCast([vec(0.58, 0.0)], [
      { cast: { id: 1, name: 'Actor A', character: 'Role A', order: 0 }, descriptor: vec(0.0, 0.0) },
      { cast: { id: 2, name: 'Actor B', character: 'Role B', order: 1 }, descriptor: vec(1.18, 0.0) },
    ]);
    expect(ambiguous).toEqual([]);
  });
});

describe('Smart Stream Selector & Browser Audio Safety', () => {
  const basePlayback: PlaybackSettings = {
    maxQuality: 'auto',
    preferredAudioLang: 'English',
    autoPlayNextEpisode: true,
    preferCachedDebrid: true,
    xrayAutoOnPause: true,
    hardwareAcceleration: true,
    preferWebSafeAudio: true,
  };

  it('detects audio codec tags accurately', () => {
    expect(detectAudioTag('Movie 2160p WEB-DL DDP5.1 Atmos')).toBe('Atmos');
    expect(detectAudioTag('Show S01E02 1080p EAC3 x265')).toBe('EAC3');
    expect(detectAudioTag('Movie 1080p WEB-DL H264 AAC')).toBe('AAC');
    expect(detectAudioTag('Movie BluRay DTS-HD MA 7.1')).toBe('DTS-HD');
  });

  it('flags MKV/DTS/EAC3 as unsafe for default browser audio and passes AAC MP4', () => {
    const mkvEac3: ResolvedStream = {
      id: 's1',
      addonId: 'aio',
      addonName: 'AIOStreams',
      rawTitle: 'Movie.2024.2160p.WEB-DL.EAC3.5.1.mkv',
      cleanTitle: 'Movie 4K',
      url: 'https://debrid.test/movie.mkv',
      badges: { resolution: '4K' },
      webCompatible: true,
    };
    const mp4Aac: ResolvedStream = {
      id: 's2',
      addonId: 'aio',
      addonName: 'AIOStreams',
      rawTitle: 'Movie.2024.1080p.WEB-DL.H264.AAC.mp4',
      cleanTitle: 'Movie 1080p',
      url: 'https://debrid.test/movie.mp4',
      badges: { resolution: '1080p' },
      webCompatible: true,
    };

    expect(isBrowserAudioSafe(mkvEac3, { eac3: false, ac3: false })).toBe(false);
    expect(isBrowserAudioSafe(mp4Aac, { eac3: false, ac3: false })).toBe(true);

    const scoreMkv = scoreStreamForPlayback(mkvEac3, {
      onWeb: true,
      caps: { eac3: false, ac3: false },
      playback: basePlayback,
    });
    const scoreMp4 = scoreStreamForPlayback(mp4Aac, {
      onWeb: true,
      caps: { eac3: false, ac3: false },
      playback: basePlayback,
    });
    expect(scoreMp4).toBeGreaterThan(scoreMkv);
  });

  it('respects maxQuality cap and preferredBingeGroup on episode autoplay', () => {
    const streamA: ResolvedStream = {
      id: 'a',
      addonId: 'aio',
      addonName: 'AIO',
      rawTitle: 'Show S01E02 1080p AAC',
      cleanTitle: 'Show S01E02',
      url: 'https://debrid.test/e2-1080.mp4',
      badges: { resolution: '1080p' },
      bingeGroup: 'group-alpha',
      webCompatible: true,
    };
    const streamB: ResolvedStream = {
      id: 'b',
      addonId: 'aio',
      addonName: 'AIO',
      rawTitle: 'Show S01E02 4K AAC',
      cleanTitle: 'Show S01E02',
      url: 'https://debrid.test/e2-4k.mp4',
      badges: { resolution: '4K' },
      bingeGroup: 'group-beta',
      webCompatible: true,
    };

    const sA = scoreStreamForPlayback(streamA, {
      onWeb: true,
      playback: { ...basePlayback, maxQuality: '1080p' },
      preferredBingeGroup: 'group-alpha',
    });
    const sB = scoreStreamForPlayback(streamB, {
      onWeb: true,
      playback: { ...basePlayback, maxQuality: '1080p' },
      preferredBingeGroup: 'group-alpha',
    });
    expect(sA).toBeGreaterThan(sB);
  });

  it('builds external player URIs', () => {
    expect(buildExternalPlayerUrl('vlc', 'https://cdn.test/video.mkv')).toBe('vlc://https://cdn.test/video.mkv');
    expect(buildExternalPlayerUrl('infuse', 'https://cdn.test/v.mkv')).toBe(
      'infuse://x-callback-url/play?url=https%3A%2F%2Fcdn.test%2Fv.mkv',
    );
  });

  it('detects flag emojis and multilingual tags without false positives and ranks preferred language first', () => {
    expect(detectStreamLanguages('🇬🇧 Northbound 1080p WEB-DL')).toContain('English');
    expect(detectStreamLanguages('🇷🇺 Northbound DUB 1080p MP4 AAC')).toEqual(['Russian']);
    expect(detectStreamLanguages('🇫🇷 TRUEFRENCH VOSTFR 1080p')).toEqual(['French']);
    expect(detectStreamLanguages('🇪🇸 🇲🇽 LATINO MULTI Dual Audio')).toEqual(
      expect.arrayContaining(['Multi', 'Spanish']),
    );
    // Guard against matching "lat" inside "latest"
    expect(detectStreamLanguages('Latest Movie 1080p')).toEqual([]);

    expect(resolvePreferredLanguage('device', 'en-US')).toBe('English');
    expect(resolvePreferredLanguage('device', 'es-MX')).toBe('Spanish');
    expect(formatMediaTypeLabel('movie')).toBe('Movie');
    expect(formatMediaTypeLabel('series')).toBe('TV Series');
    expect(formatMediaTypeLabel('tv')).toBe('TV');

    const foreignAacMp4: ResolvedStream = {
      id: 'ru-aac',
      addonId: 'aio',
      addonName: 'AIOStreams',
      rawTitle: '🇷🇺 Show S01E01 1080p H264 AAC.mp4',
      cleanTitle: 'Show S01E01',
      url: 'https://cdn.test/ru.mp4',
      badges: { resolution: '1080p', language: 'Russian' },
      languages: ['Russian'],
      webCompatible: true,
      audioTag: 'AAC',
      originalIndex: 0,
    };
    const englishMkv: ResolvedStream = {
      id: 'en-eac3',
      addonId: 'aio',
      addonName: 'AIOStreams',
      rawTitle: '🇺🇸 Show S01E01 1080p WEB-DL EAC3.mkv',
      cleanTitle: 'Show S01E01',
      url: 'https://cdn.test/en.mkv',
      badges: { resolution: '1080p', language: 'English' },
      languages: ['English'],
      webCompatible: false,
      audioTag: 'EAC3',
      originalIndex: 1,
    };
    const unmarkedEnglishOrder: ResolvedStream = {
      id: 'unmarked-en',
      addonId: 'aio',
      addonName: 'AIOStreams',
      rawTitle: 'Show S01E01 1080p WEB-DL EAC3.mkv',
      cleanTitle: 'Show S01E01',
      url: 'https://cdn.test/unmarked.mkv',
      badges: { resolution: '1080p' },
      webCompatible: false,
      audioTag: 'EAC3',
      originalIndex: 0,
    };

    const opts = {
      onWeb: true,
      caps: { eac3: false, ac3: false },
      playback: { ...basePlayback, preferredAudioLang: 'device', preferWebSafeAudio: false },
      deviceLocale: 'en-US',
    };

    expect(scoreStreamForPlayback(englishMkv, opts)).toBeGreaterThan(
      scoreStreamForPlayback(foreignAacMp4, opts),
    );
    expect(scoreStreamForPlayback(unmarkedEnglishOrder, opts)).toBeGreaterThan(
      scoreStreamForPlayback(foreignAacMp4, opts),
    );
  });

  it('sorts streams strictly by Cached -> Language -> Highest Resolution -> Quality/Size', () => {
    const mk = (
      id: string,
      rawTitle: string,
      opts: Partial<ResolvedStream>,
    ): ResolvedStream => ({
      id,
      addonId: 'aio',
      addonName: 'AIOStreams',
      rawTitle,
      cleanTitle: rawTitle,
      url: opts.url ?? `https://cdn.test/${id}.mkv`,
      badges: opts.badges ?? {},
      webCompatible: false,
      ...opts,
    });

    const cachedEn4kRemux = mk('c-en-4k-remux', '[RD+] 🇺🇸 Movie 2160p Remux DV TrueHD 45 GB', {
      isDebridCached: true,
      badges: { resolution: '4K', hdr: 'DV', language: 'English' },
      languages: ['English'],
      sizeText: '45 GB',
      audioTag: 'TrueHD',
    });
    const cachedEn4kWeb = mk('c-en-4k-web', '[RD+] 🇺🇸 Movie 2160p WEB-DL EAC3 12 GB', {
      isDebridCached: true,
      badges: { resolution: '4K', language: 'English' },
      languages: ['English'],
      sizeText: '12 GB',
      audioTag: 'EAC3',
    });
    const cachedEn1080Aac = mk('c-en-1080-aac', '[RD+] 🇺🇸 Movie 1080p WEB-DL AAC 2 GB', {
      isDebridCached: true,
      badges: { resolution: '1080p', language: 'English' },
      languages: ['English'],
      sizeText: '2 GB',
      audioTag: 'AAC',
      webCompatible: true,
    });
    const cachedRu4kRemux = mk('c-ru-4k-remux', '[RD+] 🇷🇺 Movie 2160p Remux 50 GB', {
      isDebridCached: true,
      badges: { resolution: '4K', language: 'Russian' },
      languages: ['Russian'],
      sizeText: '50 GB',
    });
    const uncachedEn4kRemux = mk('u-en-4k-remux', '⏳ 🇺🇸 Movie 2160p Remux 60 GB', {
      isDebridCached: false,
      url: undefined,
      infoHash: 'abc123',
      badges: { resolution: '4K', language: 'English' },
      languages: ['English'],
      sizeText: '60 GB',
    });

    const sortOpts = {
      onWeb: true,
      caps: { eac3: false, ac3: false },
      playback: { ...basePlayback, preferredAudioLang: 'device', preferWebSafeAudio: false },
      deviceLocale: 'en-US',
    };

    const sorted = [
      uncachedEn4kRemux,
      cachedRu4kRemux,
      cachedEn1080Aac,
      cachedEn4kWeb,
      cachedEn4kRemux,
    ].sort((a, b) => scoreStreamForPlayback(b, sortOpts) - scoreStreamForPlayback(a, sortOpts));

    expect(sorted.map((s) => s.id)).toEqual([
      'c-en-4k-remux',
      'c-en-4k-web',
      'c-en-1080-aac',
      'c-ru-4k-remux',
      'u-en-4k-remux',
    ]);
  });

  it('ranks Safari-native MP4 above 4K MKV remux on iOS and formats outplayer deep links', () => {
    const basePlayback = {
      maxQuality: 'auto' as const,
      preferredAudioLang: 'English',
      autoPlayNextEpisode: true,
      preferCachedDebrid: true,
      xrayAutoOnPause: true,
      hardwareAcceleration: true,
      preferWebSafeAudio: false,
    };
    const mkv4k = {
      id: 'mkv-4k',
      addonId: 'test',
      addonName: 'Test',
      rawTitle: '[RD+] Movie 2160p Remux EAC3 40 GB movie.mkv',
      cleanTitle: 'Movie',
      url: 'https://cdn.example.com/movie.mkv',
      badges: { resolution: '4K', language: 'English' },
      languages: ['English'],
      isDebridCached: true,
      webCompatible: false,
      audioTag: 'EAC3',
    };
    const mp41080 = {
      id: 'mp4-1080',
      addonId: 'test',
      addonName: 'Test',
      rawTitle: '[RD+] Movie 1080p WEB-DL AAC 3 GB movie.mp4',
      cleanTitle: 'Movie',
      url: 'https://cdn.example.com/movie.mp4',
      badges: { resolution: '1080p', language: 'English' },
      languages: ['English'],
      isDebridCached: true,
      webCompatible: true,
      audioTag: 'AAC',
    };

    const sorted = [mkv4k, mp41080].sort(
      (a, b) =>
        scoreStreamForPlayback(b, { onWeb: true, isIos: true, playback: basePlayback }) -
        scoreStreamForPlayback(a, { onWeb: true, isIos: true, playback: basePlayback }),
    );
    expect(sorted[0].id).toBe('mp4-1080');
    expect(buildExternalPlayerUrl('outplayer', 'https://cdn.example.com/movie.mkv')).toBe(
      'outplayer://https://cdn.example.com/movie.mkv',
    );
    expect(buildExternalPlayerUrl('vidhub', 'https://cdn.example.com/movie.mkv')).toBe(
      'open-vidhub://x-callback-url/open?url=https%3A%2F%2Fcdn.example.com%2Fmovie.mkv',
    );
  });

  it('prefers H.264 MP4 over HEVC Dolby Vision MP4 on iOS to prevent black video', () => {
    const basePlayback = {
      maxQuality: 'auto' as const,
      preferredAudioLang: 'English',
      autoPlayNextEpisode: true,
      preferCachedDebrid: true,
      xrayAutoOnPause: true,
      hardwareAcceleration: true,
      preferWebSafeAudio: false,
    };
    const dvHevcMp4 = {
      id: 'dv-hevc-mp4',
      addonId: 'test',
      addonName: 'Test',
      rawTitle: '[RD+] Movie 2160p WEB-DL HEVC DV EAC3 14 GB movie.mp4',
      cleanTitle: 'Movie',
      url: 'https://cdn.example.com/movie-dv.mp4',
      badges: { resolution: '4K', codec: 'HEVC', hdr: 'DV', language: 'English' },
      languages: ['English'],
      isDebridCached: true,
      webCompatible: true,
      audioTag: 'EAC3',
    };
    const h264Mp4 = {
      id: 'h264-mp4',
      addonId: 'test',
      addonName: 'Test',
      rawTitle: '[RD+] Movie 1080p WEB-DL x264 AAC 2.5 GB movie.mp4',
      cleanTitle: 'Movie',
      url: 'https://cdn.example.com/movie-h264.mp4',
      badges: { resolution: '1080p', codec: 'H.264', language: 'English' },
      languages: ['English'],
      isDebridCached: true,
      webCompatible: true,
      audioTag: 'AAC',
    };

    const sortedBuiltin = [dvHevcMp4, h264Mp4].sort(
      (a, b) =>
        scoreStreamForPlayback(b, {
          onWeb: true,
          isIos: true,
          playback: { ...basePlayback, externalPlayer: 'builtin' },
        }) -
        scoreStreamForPlayback(a, {
          onWeb: true,
          isIos: true,
          playback: { ...basePlayback, externalPlayer: 'builtin' },
        }),
    );
    expect(sortedBuiltin[0].id).toBe('h264-mp4');

    const dvMkv = {
      ...dvHevcMp4,
      id: 'dv-hevc-mkv',
      rawTitle: '[RD+] Movie 2160p WEB-DL HEVC DV Atmos 18 GB movie.mkv',
      url: 'https://cdn.example.com/movie-dv.mkv',
    };
    const sortedExternal = [h264Mp4, dvMkv].sort(
      (a, b) =>
        scoreStreamForPlayback(b, {
          onWeb: true,
          isIos: true,
          playback: { ...basePlayback, externalPlayer: 'outplayer' },
        }) -
        scoreStreamForPlayback(a, {
          onWeb: true,
          isIos: true,
          playback: { ...basePlayback, externalPlayer: 'outplayer' },
        }),
    );
    expect(sortedExternal[0].id).toBe('dv-hevc-mkv');
  });
});

describe('Content Genre Categories', () => {
  it('provides Comedy, Stand-Up Comedy, Action, Drama and default enabled presets', () => {
    expect(CONTENT_GENRE_CATEGORIES.length).toBeGreaterThanOrEqual(16);
    const standup = getGenreCategoryById('standup');
    expect(standup?.label).toBe('Stand-Up Comedy');
    expect(standup?.tmdbKeywordId).toBe(9716);
    expect(DEFAULT_ENABLED_GENRES).toContain('comedy');
    expect(DEFAULT_ENABLED_GENRES).toContain('standup');
    expect(DEFAULT_ENABLED_GENRES).toContain('action');
    expect(DEFAULT_ENABLED_GENRES).toContain('drama');
  });

  it('matches genre categories from search queries', () => {
    const standupMatches = matchGenreCategories('standup');
    expect(standupMatches.some((g) => g.id === 'standup')).toBe(true);

    const comedyMatches = matchGenreCategories('Comedy');
    expect(comedyMatches.some((g) => g.id === 'comedy')).toBe(true);
    expect(comedyMatches.some((g) => g.id === 'standup')).toBe(true);

    expect(matchGenreCategories('   ')).toEqual([]);
  });
});

describe('getAddonConfigureUrl', () => {
  it('builds /configure URLs preserving existing addon config path segments', () => {
    expect(
      getAddonConfigureUrl({
        manifestUrl: 'https://torrentio.strem.fun/qualityfilter=480p/manifest.json',
      }),
    ).toBe('https://torrentio.strem.fun/qualityfilter=480p/configure');

    expect(
      getAddonConfigureUrl({
        manifestUrl: 'https://aiostreams.example.com/stremio/abc123/xyz/manifest.json?foo=bar',
      }),
    ).toBe('https://aiostreams.example.com/stremio/abc123/xyz/configure');

    expect(
      getAddonConfigureUrl({
        manifestUrl: 'https://nuviosports.xyz/eyJhbc/manifest.json',
      }),
    ).toBe('https://nuviosports.xyz/eyJhbc/configure');
  });

  it('normalizes stremio:// scheme to https://', () => {
    expect(
      getAddonConfigureUrl({
        manifestUrl: 'stremio://subsense.example.com/token123/manifest.json',
      }),
    ).toBe('https://subsense.example.com/token123/configure');
  });

  it('honors behaviorHints.configurable and skips bare Cinemeta', () => {
    expect(
      getAddonConfigureUrl({
        manifestUrl: 'https://v3-cinemeta.strem.io/manifest.json',
      }),
    ).toBeNull();

    expect(
      getAddonConfigureUrl({
        manifestUrl: 'https://my-addon.example.com/manifest.json',
        manifest: {
          id: 'my-addon',
          version: '1.0.0',
          name: 'My Addon',
          resources: ['stream'],
          types: ['movie'],
          catalogs: [],
          behaviorHints: { configurable: true },
        },
      }),
    ).toBe('https://my-addon.example.com/configure');

    expect(
      getAddonConfigureUrl({
        manifestUrl: 'https://static-addon.example.com/cfg/manifest.json',
        manifest: {
          id: 'static-addon',
          version: '1.0.0',
          name: 'Static Addon',
          resources: ['stream'],
          types: ['movie'],
          catalogs: [],
          behaviorHints: { configurable: false },
        },
      }),
    ).toBeNull();
  });
});

describe('isMismatchedVodStreamTitle', () => {
  it('rejects reversed-word mockbusters like Doomsday Avengers for Avengers: Doomsday', () => {
    expect(
      isMismatchedVodStreamTitle(
        '[1080p] PlavioHD · 🎬 Doomsday Avengers (2026) 🎥 WEB-DL 🎞️ AVC 🎧 DD+ 🌐 English',
        'Avengers: Doomsday',
        '2026',
      ),
    ).toBe(true);
  });

  it('keeps genuine Avengers-Doomsday releases and tolerates punctuation differences', () => {
    expect(
      isMismatchedVodStreamTitle(
        '[1080p] PlavioHD · 🎬 Avengers-Doomsday (2026) 🎥 TC 🎞️ AVC 🌐 English',
        'Avengers: Doomsday',
        '2026',
      ),
    ).toBe(false);
    expect(
      isMismatchedVodStreamTitle(
        '[1080p] PlavioHD · 🎬 Avengers Doomsday (2026) 🎥 TC 🎞️ HEVC 🌐 English',
        'Avengers: Doomsday',
        2026,
      ),
    ).toBe(false);
  });

  it('rejects bonus featurettes, trailers, and wrong-year releases', () => {
    expect(
      isMismatchedVodStreamTitle(
        '[1080p] Torrentio ⚡ · 🎬 Avengers: Doomsday - A Special Look (2026)',
        'Avengers: Doomsday',
        '2026',
      ),
    ).toBe(true);
    expect(
      isMismatchedVodStreamTitle(
        '[1080p] Torrentio ⚡ · 🎬 The Avengers (2012) BluRay',
        'Avengers: Doomsday',
        '2026',
      ),
    ).toBe(true);
    expect(
      isMismatchedVodStreamTitle(
        '[TB+] Torrentio 1080p · Avengers.Doomsday.2026.1080p.WEB.h264-GRACE readme/readme.mkv',
        'Avengers: Doomsday',
        '2026',
      ),
    ).toBe(true);
  });

  it('keeps valid alternate-prefix titles, unlabeled streams, and TV series without year check', () => {
    expect(
      isMismatchedVodStreamTitle(
        '[1080p] Meteor ⚡ · 🎬 Marvels The Avengers (2012) 🎥 BluRay REMUX',
        'The Avengers',
        '2012',
      ),
    ).toBe(false);
    expect(
      isMismatchedVodStreamTitle(
        '[1080p] Direct · 1080p WEB-DL x264 AAC',
        'Avengers: Doomsday',
        '2026',
      ),
    ).toBe(false);
    expect(
      isMismatchedVodStreamTitle(
        'Reacher.S03E01.2025.1080p.WEB-DL.DDP5.1.H264',
        'Reacher',
      ),
    ).toBe(false);
    // Possessive apostrophe titles like "Howl's Moving Castle" must match "Howls.Moving.Castle" & "Howl.s"
    expect(
      isMismatchedVodStreamTitle(
        'Howls.Moving.Castle.2004.1080p.BluRay.x265-RARBG.mkv',
        "Howl's Moving Castle",
        '2004',
      ),
    ).toBe(false);
    expect(
      isMismatchedVodStreamTitle(
        'Howl.s.Moving.Castle.2004.1080p.BluRay.mkv',
        "Howl's Moving Castle",
        '2004',
      ),
    ).toBe(false);
  });

  it('inherits enabled VOD stream and subtitle addons for Kids profiles with catalog-only defaults', () => {
    const kidsDefaults = [
      { id: 'cinemeta', name: 'Cinemeta', manifestUrl: 'https://v3-cinemeta.strem.io/manifest.json', enabled: true, kind: 'stremio' },
      { id: 'aio-default', name: 'AIOStreams', manifestUrl: 'https://aiostreams.elfhosted.com/manifest.json', enabled: false, kind: 'stremio' },
      { id: 'plavio-placeholder', name: 'PlavioHD', manifestUrl: 'https://plavio.example.com/manifest.json', enabled: false, kind: 'nuvio' },
    ];
    const homeAddons = [
      { id: 'cinemeta', name: 'Cinemeta', manifestUrl: 'https://v3-cinemeta.strem.io/manifest.json', enabled: true, kind: 'stremio' },
      { id: 'sports', name: 'Nebula Sports', manifestUrl: 'https://sports.example.net/manifest.json', enabled: true, kind: 'sports' },
      {
        id: 'aio-live',
        name: 'AIOStreams',
        manifestUrl: 'https://aio.example.net/cfg/manifest.json',
        enabled: true,
        kind: 'nuvio',
        manifest: { resources: ['stream', 'subtitles', 'catalog'] },
      },
      {
        id: 'subsense',
        name: 'SubSense',
        manifestUrl: 'https://subsense.nepiraw.com/cfg/manifest.json',
        enabled: true,
        kind: 'nuvio',
        manifest: { resources: ['subtitles'] },
      },
    ];

    const resolved = inheritMissingProfileAddons(kidsDefaults, homeAddons);
    expect(resolved.some((a) => a.id === 'aio-live')).toBe(true);
    expect(resolved.some((a) => a.id === 'subsense')).toBe(true);
    expect(resolved.some((a) => a.id === 'sports')).toBe(false);

    // Profile that already has its own enabled stream & subtitle addons is untouched
    const customKids = [
      ...kidsDefaults,
      {
        id: 'custom-stream',
        name: 'Custom Stream',
        manifestUrl: 'https://custom.example.net/manifest.json',
        enabled: true,
        kind: 'nuvio',
        manifest: { resources: ['stream', 'subtitles'] },
      },
    ];
    const untouched = inheritMissingProfileAddons(customKids, homeAddons);
    expect(untouched.some((a) => a.id === 'aio-live')).toBe(false);
  });

  it('detects anime content without flagging Western animation and prioritizes preferred anime subtitle source', () => {
    expect(isAnimeContent({ originalLanguage: 'ja', genres: ['Animation', 'Fantasy'] })).toBe(true);
    expect(isAnimeContent({ originalLanguage: 'en', genres: ['Anime', 'Action'] })).toBe(true);
    expect(isAnimeContent({ mediaId: 'kitsu:1234', originalLanguage: 'en', genres: [] })).toBe(true);
    expect(isAnimeContent({ originalLanguage: 'en', genres: ['Animation', 'Action'] })).toBe(false);
    expect(isAnimeContent({ originalLanguage: 'ja', genres: ['Drama', 'Thriller'] })).toBe(false);

    const tracks = [
      { id: 'os', label: 'English · OpenSubtitles · [SRT] · Howl.srt', addonName: 'SubSense', syncScore: 60, isForced: false },
      { id: 'at-signs', label: 'English · AnimeTosho · [SRT] · Howl.mkv · Signs/Songs', addonName: 'SubSense', syncScore: 95, isForced: true },
      { id: 'subdl', label: 'English · SubDL · [SRT] · Howl.srt', addonName: 'SubSense', syncScore: 70, isForced: false },
      { id: 'at-full', label: 'English · AnimeTosho · [SRT] · Howl.mkv · Full', addonName: 'SubSense', syncScore: 80, isForced: false },
    ];
    expect(orderExternalSubtitlesForAnime(tracks, 'animetosho').map((t) => t.id)).toEqual([
      'at-full',
      'subdl',
      'os',
      'at-signs',
    ]);
    expect(orderExternalSubtitlesForAnime(tracks, 'subdl')[0]?.id).toBe('subdl');
  });

  it('buffers single-submission bulk IntroDB outros and aligns rip-cut drift so X-Men credits trigger on time', () => {
    // X-Men S5E4: 1246s stream, bulk 40s single-submission outro (1207.21..1247.21) on ~30s credits
    const s5e4 = computeSeriesCreditsTiming({
      durationSec: 1246,
      outro: { startSec: 1207.21, endSec: 1247.21, confidence: 1, submissionCount: 1 },
    });
    expect(s5e4.validOutro).toBe(true);
    expect(Math.round(1246 - s5e4.triggerSec)).toBe(31);

    // X-Men S5E5: 1246s stream, IntroDB outro from 1257s cut (1217.22..1257.22)
    const s5e5 = computeSeriesCreditsTiming({
      durationSec: 1246,
      outro: { startSec: 1217.22, endSec: 1257.22, confidence: 1, submissionCount: 1 },
    });
    expect(s5e5.validOutro).toBe(true);
    expect(Math.round(1246 - s5e5.triggerSec)).toBe(32);

    // X-Men S5E6: no IntroDB outro, sibling learned 40s -> conservative 32s before end
    const s5e6 = computeSeriesCreditsTiming({
      durationSec: 1246,
      outro: null,
      estimatedOutroDurationSec: 40,
    });
    expect(s5e6.validOutro).toBe(false);
    expect(Math.round(1246 - s5e6.triggerSec)).toBe(32);

    // Corroborated drama outro (submissionCount >= 2): gentle +3s cut-in buffer
    const drama = computeSeriesCreditsTiming({
      durationSec: 2700,
      outro: { startSec: 2610, endSec: 2700, confidence: 1, submissionCount: 5 },
    });
    expect(drama.triggerSec).toBe(2613);
  });
});
