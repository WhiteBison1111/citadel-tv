import { Hono } from 'hono';
import {
  DEFAULT_TITLE_OPTIMIZER_CONFIG,
  SPORT_LEAGUES,
  buildXtreamM3uUrl,
  extractM3uHeaderEpgUrls,
  isBelow720pStream,
  isBlockedDrmOrDashStream,
  isHlsSlateUrl,
  isSportsPlaceholderOrNonStream,
  matchStreamsForGame,
  optimizeTitle,
  parseEspnMatchSummary,
  parseM3U,
  type InstalledAddon,
  type M3UChannel,
  type M3UPlaylistConfig,
  type MatchedSportStream,
  type ScannedSportsAddonSummary,
  type SportKey,
  type SportLeague,
  type SportMatch,
  type SportsAddonCatalogGroup,
  type StreamProbeResult,
  type StremioCatalogRef,
  type StremioManifest,
  type StremioMetaPreview,
  type StremioStream,
  type TitleOptimizerConfig,
} from '@normandy/shared';
import { getCachedJson, setCachedJson, type WorkerEnv } from '../env.js';
import { addonResourceUrl } from './addons.js';
import { fetchSafeExternal, isSafeExternalUrl } from './proxy.js';
import { resolveYouTubeStreamUrls } from './wetube.js';

export const sportsRoutes = new Hono<{ Bindings: WorkerEnv }>();

const ESPN_LEAGUES: Record<SportKey, Array<{ slug: string; name: string }>> = SPORT_LEAGUES;

function espnSportSegment(sport: SportKey): string {
  switch (sport) {
    case 'soccer':
      return 'soccer';
    case 'basketball':
      return 'basketball';
    case 'football':
      return 'football';
    case 'baseball':
      return 'baseball';
    case 'hockey':
      return 'hockey';
    case 'mma':
      return 'mma';
    case 'tennis':
      return 'tennis';
    case 'golf':
      return 'golf';
    case 'racing':
      return 'racing';
  }
}

async function resolveAddonManifest(
  env: WorkerEnv,
  addon: InstalledAddon,
): Promise<StremioManifest | null> {
  if (addon.manifest && Array.isArray(addon.manifest.catalogs)) {
    return addon.manifest;
  }
  const cacheKey = `addon:manifest:${addon.manifestUrl}`;
  const failKey = `sports:manifest:fail:${addon.manifestUrl}`;
  const cached = await getCachedJson<StremioManifest>(env, cacheKey);
  if (cached) return cached;
  const cachedFail = await getCachedJson<{ failed: true }>(env, failKey);
  if (cachedFail) return null;

  try {
    const res = await fetch(addon.manifestUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      await setCachedJson(env, failKey, { failed: true }, 60);
      return null;
    }
    const manifest = (await res.json()) as StremioManifest;
    if (manifest && manifest.id) {
      await setCachedJson(env, cacheKey, manifest, 600);
      return manifest;
    }
  } catch {
    await setCachedJson(env, failKey, { failed: true }, 60);
  }
  return null;
}

const SPORTS_TYPES = new Set([
  'tv',
  'channel',
  'channels',
  'sports',
  'sport',
  'live',
  'events',
  'other',
]);

const SPORTS_CATALOG_REGEX =
  /sport|live|tv|ppv|nfl|nba|mlb|nhl|ufc|mma|soccer|football|f1|racing|espn|dazn|sky|fox|bein|daddy|usa|stream|channel|event|box|golf|tennis|cricket/i;

function isReplayCatalogText(text: string): boolean {
  return /\b(?:replay|replays|re-?watch|watch[\s._-]?again|highlights?|full[\s._-]?match|full[\s._-]?game|match[\s._-]?replay|race[\s._-]?replay)\b/i.test(
    text,
  );
}

const REPLAY_CATALOG_REGEX =
  /replay|re-?watch|watch[\s._-]?again|highlight|full[\s._-]?(?:match|game|race)|classic[\s._-]?(?:match|game)|past[\s._-]?(?:match|game)/i;

const VOD_CATALOG_WORDS = [
  'replay',
  'recap',
  'highlight',
  'catchup',
  'catch up',
  'catch-up',
  'rewatch',
  're-watch',
];

function isReplayCatalog(cat: StremioCatalogRef): boolean {
  const text = `${cat.id} ${cat.name ?? ''}`.toLowerCase();
  return VOD_CATALOG_WORDS.some((word) => text.includes(word)) || REPLAY_CATALOG_REGEX.test(text);
}

function isSportsOrLiveCatalog(addon: InstalledAddon, cat: StremioCatalogRef): boolean {
  const typeLower = cat.type.toLowerCase();
  const text = `${cat.id} ${cat.name ?? ''} ${addon.name}`;
  if (isReplayCatalogText(text)) return true;
  if (SPORTS_TYPES.has(typeLower)) return true;
  if (addon.kind === 'sports') return true;
  return SPORTS_CATALOG_REGEX.test(text) || REPLAY_CATALOG_REGEX.test(text);
}

function catalogUsableForScan(cat: StremioCatalogRef): boolean {
  const extras = cat.extra ?? [];
  // Catalogs that require a free-text search can't be listed without a query.
  if (extras.some((e) => e.name.toLowerCase() === 'search' && e.isRequired)) return false;
  // A required extra with neither default options nor a known default can't be satisfied.
  const hasUnsatisfiableRequired = extras.some(
    (e) =>
      e.isRequired &&
      e.name.toLowerCase() !== 'search' &&
      e.name.toLowerCase() !== 'skip' &&
      e.name.toLowerCase() !== 'genre' &&
      !(e.options && e.options.length > 0),
  );
  return !hasUnsatisfiableRequired;
}

function pickExtraDefault(
  extra: { name: string; isRequired?: boolean; options?: string[] },
  preferGenre?: string,
): string {
  const name = extra.name.toLowerCase();
  const options = extra.options ?? [];
  if (preferGenre) {
    const wanted = options.find((o) => o.trim().toLowerCase() === preferGenre.trim().toLowerCase());
    if (wanted) return wanted;
  }
  if (name === 'skip') {
    return options.find((o) => o.trim() === '0') ?? options[0] ?? '0';
  }
  if (name === 'genre') {
    return options.find((o) => /^all$/i.test(o.trim())) ?? options[0] ?? '';
  }
  return options.find((o) => /^all$/i.test(o.trim())) ?? options[0] ?? '';
}

function buildCatalogExtra(
  cat: StremioCatalogRef,
  opts?: { search?: string; preferGenre?: string },
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const extra of cat.extra ?? []) {
    const name = extra.name.toLowerCase();
    if (name === 'search') {
      if (opts?.search?.trim()) out[extra.name] = opts.search.trim();
      continue;
    }
    if (extra.isRequired) {
      const value = pickExtraDefault(extra, opts?.preferGenre);
      if (value) out[extra.name] = value;
    } else if (name === 'genre' && opts?.preferGenre) {
      const value = pickExtraDefault(extra, opts.preferGenre);
      if (value) out[extra.name] = value;
    }
  }
  return out;
}

function isCollectionMeta(
  meta: StremioMetaPreview,
  catalogType: string,
  groupIsReplay: boolean,
): boolean {
  const defaultVideoId = meta.behaviorHints?.defaultVideoId;
  // Nuvio-style addons set defaultVideoId to the item id on normal entries, and to a
  // child video id (e.g. "container:1:1") on container entries whose videos live in /meta.
  if (typeof defaultVideoId === 'string' && defaultVideoId.length > 0 && defaultVideoId !== meta.id) {
    return true;
  }
  if (groupIsReplay && meta.type && meta.type !== catalogType) {
    if (meta.type === 'series' || meta.type === 'movie') return true;
  }
  return false;
}

async function fetchAddonCatalogWithStatus(
  env: WorkerEnv,
  manifestUrl: string,
  type: string,
  catalogId: string,
  extra?: Record<string, string>,
): Promise<{ metas: StremioMetaPreview[]; failed: boolean }> {
  const url = addonResourceUrl(
    manifestUrl,
    'catalog',
    type,
    catalogId,
    extra && Object.keys(extra).length > 0 ? extra : undefined,
  );
  const cacheKey = `sports:cat:${url}`;
  const failKey = `sports:cat:fail:${url}`;
  const cached = await getCachedJson<StremioMetaPreview[]>(env, cacheKey);
  if (cached) return { metas: cached, failed: false };
  const cachedFail = await getCachedJson<{ failed: true }>(env, failKey);
  if (cachedFail) return { metas: [], failed: true };

  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(3800),
    });
    if (!res.ok) {
      await setCachedJson(env, failKey, { failed: true }, 90);
      return { metas: [], failed: true };
    }
    const data = (await res.json()) as { metas?: StremioMetaPreview[] };
    const metas = Array.isArray(data.metas) ? data.metas : [];
    if (metas.length > 0) {
      const compactMetas = metas.slice(0, 1200).map((m) => ({
        id: m.id,
        type: m.type,
        name: m.name,
        poster: m.poster,
        description: m.description ? m.description.slice(0, 180) : undefined,
        genres: m.genres ? m.genres.slice(0, 4) : undefined,
        behaviorHints: m.behaviorHints,
      }));
      await setCachedJson(env, cacheKey, compactMetas, 300);
    }
    return { metas, failed: false };
  } catch {
    await setCachedJson(env, failKey, { failed: true }, 90);
    return { metas: [], failed: true };
  }
}

async function fetchAddonCatalogCached(
  env: WorkerEnv,
  manifestUrl: string,
  type: string,
  catalogId: string,
  extra?: Record<string, string>,
): Promise<StremioMetaPreview[]> {
  const res = await fetchAddonCatalogWithStatus(env, manifestUrl, type, catalogId, extra);
  return res.metas;
}

const NETWORK_SPORTS_KEYWORDS: Record<SportKey, string[]> = {
  soccer: ['soccer', 'premier', 'champions', 'la liga', 'serie a', 'bundesliga', 'ligue 1', 'mls', 'bein', 'usa', 'peacock', 'tnt', 'sky'],
  basketball: ['nba', 'wnba', 'ncaa', 'college basketball', 'espn', 'tnt', 'abc', 'basket'],
  football: ['nfl', 'cfl', 'ncaa', 'college football', 'redzone', 'fox', 'cbs', 'nbc', 'espn'],
  baseball: ['mlb', 'ncaa', 'college baseball', 'espn', 'fox', 'tbs', 'fs1'],
  hockey: ['nhl', 'espn', 'tnt', 'hockey'],
  mma: ['ufc', 'ppv', 'mma', 'fight', 'espn', 'dazn'],
  tennis: ['tennis', 'atp', 'wta', 'tennis channel', 'espn'],
  golf: ['golf', 'pga', 'lpga', 'golf channel', 'espn'],
  racing: ['f1', 'formula 1', 'nascar', 'racing', 'motor', 'espn'],
};

sportsRoutes.get('/scoreboard', async (c) => {
  const rawSportParam = c.req.query('sport') || 'soccer';
  const rawLeagueParam = c.req.query('league') || 'all';
  const mappedRedZoneSport = rawSportParam === 'redzone';
  const sport: SportKey = mappedRedZoneSport
    ? 'football'
    : Object.prototype.hasOwnProperty.call(ESPN_LEAGUES, rawSportParam)
      ? (rawSportParam as SportKey)
      : 'soccer';
  const leagueFilter =
    mappedRedZoneSport && rawLeagueParam === 'all' ? 'nfl-redzone' : rawLeagueParam;
  const cacheKey = `sports:scoreboard:v2:${sport}:${leagueFilter}`;

  const cached = await getCachedJson<{ leagues: SportLeague[]; matches: SportMatch[] }>(
    c.env,
    cacheKey,
  );
  if (cached) return c.json(cached);

  const leaguesConfig = ESPN_LEAGUES[sport] ?? ESPN_LEAGUES.soccer;
  const targetLeagues =
    leagueFilter === 'all'
      ? leaguesConfig
      : leaguesConfig.filter((l) => l.slug === leagueFilter);

  const leagues: SportLeague[] = [];
  const matches: SportMatch[] = [];

  interface EspnCompetitor {
    id?: string;
    homeAway?: 'home' | 'away';
    score?: string;
    team?: {
      id?: string;
      displayName?: string;
      shortDisplayName?: string;
      abbreviation?: string;
      logo?: string;
    };
    athlete?: {
      id?: string;
      displayName?: string;
      shortName?: string;
      fullName?: string;
      abbreviation?: string;
      flag?: { href?: string };
    };
  }

  interface EspnCompetition {
    id?: string;
    date?: string;
    venue?: { fullName?: string };
    status?: {
      type?: { state?: string; shortDetail?: string; description?: string };
      displayClock?: string;
    };
    competitors?: EspnCompetitor[];
  }

  interface EspnEvent {
    id: string;
    date: string;
    name: string;
    venue?: { fullName?: string };
    status?: { type?: { state?: string; shortDetail?: string; description?: string } };
    competitions?: EspnCompetition[];
    groupings?: Array<{ competitions?: EspnCompetition[] }>;
  }

  const toTeam = (comp: EspnCompetitor, fallback: 'home' | 'away'): SportMatch['home'] => {
    const athlete = comp.athlete;
    const team = comp.team;
    const name =
      team?.displayName ??
      athlete?.displayName ??
      athlete?.fullName ??
      (fallback === 'home' ? 'Home' : 'Away');
    const derivedAbbr = name
      .split(/\s+/)
      .map((part) => part[0])
      .join('')
      .slice(0, 3)
      .toUpperCase();
    const abbr =
      team?.abbreviation ??
      athlete?.abbreviation ??
      derivedAbbr ??
      (fallback === 'home' ? 'HOM' : 'AWY');
    const numericScore =
      comp.score !== undefined && comp.score !== null && comp.score !== ''
        ? Number(comp.score)
        : undefined;
    return {
      id: team?.id ?? athlete?.id ?? comp.id ?? fallback,
      name,
      shortName: team?.shortDisplayName ?? athlete?.shortName ?? name,
      abbreviation: abbr || (fallback === 'home' ? 'HOM' : 'AWY'),
      logo: team?.logo ?? athlete?.flag?.href,
      score: Number.isFinite(numericScore) ? numericScore : undefined,
    };
  };

  const parseMatch = (
    ev: EspnEvent,
    comp: EspnCompetition,
    lg: { slug: string; name: string },
    id: string,
  ): SportMatch | null => {
    const competitors = comp.competitors ?? [];
    const homeComp =
      competitors.find((x) => x.homeAway === 'home') ?? competitors[0];
    const awayComp =
      competitors.find((x) => x.homeAway === 'away') ?? competitors[1];
    if (!homeComp || !awayComp) return null;

    const statusInfo = comp.status ?? ev.status;
    const state = statusInfo?.type?.state;
    const status: SportMatch['status'] =
      state === 'in' ? 'live' : state === 'post' ? 'final' : 'scheduled';

    return {
      id,
      sport,
      leagueId: lg.slug,
      leagueName: lg.name,
      status,
      statusText:
        statusInfo?.type?.shortDetail ?? statusInfo?.type?.description ?? 'Scheduled',
      minute:
        status === 'live'
          ? comp.status?.displayClock || statusInfo?.type?.shortDetail
          : undefined,
      startTime: comp.date ?? ev.date,
      venue: comp.venue?.fullName ?? ev.venue?.fullName,
      home: toTeam(homeComp, 'home'),
      away: toTeam(awayComp, 'away'),
    };
  };

  await Promise.allSettled(
    targetLeagues
      .filter((lg) => lg.slug !== 'nfl-redzone')
      .map(async (lg) => {
        const url = `https://site.api.espn.com/apis/site/v2/sports/${espnSportSegment(sport)}/${lg.slug}/scoreboard`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return;
      const data = (await res.json()) as { events?: EspnEvent[] };

      let liveCount = 0;
      let eventMatchCount = 0;
      const events = data.events ?? [];
      for (const ev of events) {
        let parsed: SportMatch[] = [];

        if (sport === 'tennis') {
          const comps = (ev.groupings ?? []).flatMap((g) => g.competitions ?? []);
          parsed = comps
            .map((comp, idx) =>
              parseMatch(ev, comp, lg, `${ev.id}-${comp.id ?? idx}`),
            )
            .filter((m): m is SportMatch => Boolean(m));
        } else {
          // Golf/racing expose a single leaderboard competition with athlete competitors.
          // Team sports (NFL, CFL, NBA, soccer, etc.) expose one competition per game.
          const primary = ev.competitions?.[0];
          if (primary) {
            const m = parseMatch(ev, primary, lg, ev.id);
            if (m) parsed = [m];
          }
        }

        for (const m of parsed) {
          if (m.status === 'live') liveCount++;
          eventMatchCount++;
          matches.push(m);
        }
      }

      leagues.push({
        id: lg.slug,
        sport,
        name: lg.name,
        slug: lg.slug,
        liveCount,
        totalCount: eventMatchCount,
      });
    }),
  );

  // Add virtual NFL RedZone & NFL Network cards inside Football -> NFL RedZone league
  if (sport === 'football' && (leagueFilter === 'all' || leagueFilter === 'nfl-redzone')) {
    let liveNflCount = matches.filter((m) => m.leagueId === 'nfl' && m.status === 'live').length;
    if (leagueFilter === 'nfl-redzone') {
      try {
        const nflRes = await fetch(
          'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard',
          { signal: AbortSignal.timeout(5000) },
        );
        if (nflRes.ok) {
          const nflData = (await nflRes.json()) as {
            events?: Array<{ status?: { type?: { state?: string } } }>;
          };
          liveNflCount = (nflData.events ?? []).filter(
            (ev) => ev.status?.type?.state === 'in',
          ).length;
        }
      } catch {
        // Non-fatal
      }
    }
    const now = new Date();
    const isSundayRedZoneWindow =
      now.getUTCDay() === 0 && now.getUTCHours() >= 17 && now.getUTCHours() <= 23;
    const redzoneIsLive = liveNflCount > 0 || isSundayRedZoneWindow;
    const nflLogo = 'https://a.espncdn.com/i/teamlogos/leagues/500/nfl.png';

    const rzCards: SportMatch[] = [
      {
        id: 'nfl-redzone',
        sport: 'football',
        leagueId: 'nfl-redzone',
        leagueName: 'NFL RedZone',
        status: redzoneIsLive ? 'live' : 'scheduled',
        statusText:
          liveNflCount > 0
            ? `${liveNflCount} NFL Games Live · Whip-Around`
            : 'NFL RedZone · Whip-Around',
        minute: liveNflCount > 0 ? `${liveNflCount} LIVE` : undefined,
        startTime: now.toISOString(),
        venue:
          liveNflCount > 0
            ? `Whip-around coverage across ${liveNflCount} live NFL games`
            : 'Sundays 1 PM – 8 PM ET · Live & 24/7 RedZone feeds',
        home: {
          id: 'nfl-redzone',
          name: 'NFL RedZone',
          shortName: 'RedZone',
          abbreviation: 'RZ',
          logo: nflLogo,
        },
        away: {
          id: 'nfl-whiparound',
          name: 'Every Touchdown Live',
          shortName: 'Whip-Around',
          abbreviation: 'NFL',
          logo: nflLogo,
        },
      },
      {
        id: 'nfl-network',
        sport: 'football',
        leagueId: 'nfl-redzone',
        leagueName: 'NFL RedZone · Network',
        status: 'live',
        statusText: '24/7 Live · NFL Network & Sky Sports NFL',
        minute: '24/7',
        startTime: now.toISOString(),
        venue: 'NFL Network & Sky Sports NFL 24/7 feeds',
        home: {
          id: 'nfl-network',
          name: 'NFL Network',
          shortName: 'NFL Network',
          abbreviation: 'NFLN',
          logo: nflLogo,
        },
        away: {
          id: 'nfl-live-studio',
          name: '24/7 Live Coverage',
          shortName: '24/7 Live',
          abbreviation: 'LIVE',
          logo: nflLogo,
        },
      },
    ];
    matches.push(...rzCards);
    leagues.push({
      id: 'nfl-redzone',
      sport: 'football',
      name: 'NFL RedZone',
      slug: 'nfl-redzone',
      liveCount: rzCards.filter((m) => m.status === 'live').length,
      totalCount: rzCards.length,
    });
  }

  const leagueOrder = new Map(leaguesConfig.map((lg, idx) => [lg.slug, idx]));
  leagues.sort((a, b) => (leagueOrder.get(a.slug) ?? 99) - (leagueOrder.get(b.slug) ?? 99));

  const payload = { leagues, matches };
  // Cache off-season/empty days too, so sport switching stays instant.
  await setCachedJson(c.env, cacheKey, payload, matches.length > 0 ? 120 : 60);
  return c.json(payload);
});

sportsRoutes.get('/match/:sport/:league/:eventId', async (c) => {
  const rawSport = c.req.param('sport') as SportKey;
  const sport: SportKey = Object.prototype.hasOwnProperty.call(ESPN_LEAGUES, rawSport)
    ? rawSport
    : 'soccer';
  const league = c.req.param('league');
  const eventId = c.req.param('eventId');
  if (league === 'nfl-redzone' || eventId === 'nfl-redzone' || eventId === 'nfl-network') {
    return c.json({ parsed: null, hasData: false });
  }
  const cacheKey = `sports:match:v3:${sport}:${league}:${eventId}`;

  const cached = await getCachedJson<{ parsed: ReturnType<typeof parseEspnMatchSummary>; hasData: boolean }>(
    c.env,
    cacheKey,
  );
  if (cached) return c.json(cached);

  const url = `https://site.api.espn.com/apis/site/v2/sports/${espnSportSegment(sport)}/${encodeURIComponent(league)}/summary?event=${encodeURIComponent(eventId)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) return c.json({ parsed: null, hasData: false }, 404);
    const summary = await res.json();
    const parsed = parseEspnMatchSummary(sport, summary);
    const hasData = Boolean(
      parsed.teamStats.length > 0 ||
        parsed.periodScores.length > 0 ||
        parsed.leaders.length > 0 ||
        parsed.events.length > 0 ||
        parsed.commentary.length > 0 ||
        parsed.roster,
    );
    const payload = { parsed, hasData };
    await setCachedJson(c.env, cacheKey, payload, hasData ? 60 : 120);
    return c.json(payload);
  } catch {
    return c.json({ parsed: null, hasData: false }, 502);
  }
});

sportsRoutes.post('/m3u/parse', async (c) => {
  const body = await c.req.json<{
    playlist: M3UPlaylistConfig;
    optimizerConfig?: TitleOptimizerConfig;
  }>();

  const pl = body.playlist;
  const targetUrl =
    pl.kind === 'xtream' && pl.xtreamServer && pl.xtreamUsername && pl.xtreamPassword
      ? buildXtreamM3uUrl(pl.xtreamServer, pl.xtreamUsername, pl.xtreamPassword)
      : pl.url;

  if (!targetUrl || !isSafeExternalUrl(targetUrl)) {
    return c.json({ error: 'Invalid playlist URL' }, 400);
  }

  try {
    const res = await fetch(targetUrl, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return c.json({ error: `Playlist fetch returned HTTP ${res.status}` }, 502);
    const text = await res.text();
    const channels = parseM3U(
      text,
      pl.id,
      pl.priority,
      body.optimizerConfig ?? DEFAULT_TITLE_OPTIMIZER_CONFIG,
    );
    return c.json({
      channels: channels.slice(0, 1500),
      total: channels.length,
      embeddedEpgUrls: extractM3uHeaderEpgUrls(text),
    });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Failed to parse M3U' }, 502);
  }
});

sportsRoutes.post('/addon-catalogs', async (c) => {
  const body = await c.req.json<{
    addons?: InstalledAddon[];
    optimizerConfig?: TitleOptimizerConfig;
  }>();

  const optConfig = body.optimizerConfig ?? DEFAULT_TITLE_OPTIMIZER_CONFIG;
  const enabledAddons = (body.addons ?? []).filter(
    (a) => a.enabled && isSafeExternalUrl(a.manifestUrl),
  );

  const groups: SportsAddonCatalogGroup[] = [];
  const scannedAddons: ScannedSportsAddonSummary[] = [];
  const failedAddonIds: string[] = [];

  await Promise.allSettled(
    enabledAddons.map(async (addon) => {
      const manifest = await resolveAddonManifest(c.env, addon);
      if (!manifest) {
        failedAddonIds.push(addon.id);
        return;
      }
      const catalogs = (manifest.catalogs ?? []).filter(
        (cat) => isSportsOrLiveCatalog(addon, cat) && catalogUsableForScan(cat),
      );
      if (catalogs.length === 0) return;

      const replayCatalogs = catalogs.filter((cat) => isReplayCatalog(cat));
      const liveCatalogs = catalogs.filter((cat) => !isReplayCatalog(cat));

      // Keep the first live catalogs and prioritize replay/highlight catalogs so replay
      // feeds from large addons (e.g. Nuvio Live Sports has 45+ catalogs) are included.
      const selected: StremioCatalogRef[] = [];
      const seenCatalogKeys = new Set<string>();
      const addCatalog = (cat: StremioCatalogRef) => {
        const key = `${cat.type}:${cat.id}`;
        if (seenCatalogKeys.has(key) || selected.length >= 14) return;
        seenCatalogKeys.add(key);
        selected.push(cat);
      };
      liveCatalogs.slice(0, 4).forEach(addCatalog);
      replayCatalogs.slice(0, 10).forEach(addCatalog);
      [...replayCatalogs.slice(10), ...liveCatalogs.slice(4)].forEach(addCatalog);

      let catalogsScanned = 0;
      let catalogsFailed = 0;
      let itemsFound = 0;

      const fetched = await Promise.all(
        selected.map(async (cat) => {
          const extra = buildCatalogExtra(cat);
          const { metas: rawMetas, failed } = await fetchAddonCatalogWithStatus(
            c.env,
            addon.manifestUrl,
            cat.type,
            cat.id,
            Object.keys(extra).length > 0 ? extra : undefined,
          );
          return { cat, rawMetas, failed };
        }),
      );

      for (const { cat, rawMetas, failed } of fetched) {
        catalogsScanned++;
        if (failed) catalogsFailed++;
        if (rawMetas.length === 0) continue;
        const groupIsReplay = isReplayCatalog(cat);
        const cleaned = rawMetas.slice(0, 40).map((m) => {
          const groupText = `${m.id} ${m.name} ${m.description ?? ''} ${(m.genres ?? []).join(' ')}`;
          const itemIsReplay = groupIsReplay || isReplayCatalogText(groupText);
          const itemIsCollection = isCollectionMeta(m, cat.type, groupIsReplay);
          return {
            ...m,
            type: (m.type || cat.type || 'tv') as StremioMetaPreview['type'],
            name: optimizeTitle(m.name, optConfig).cleanTitle || m.name,
            isReplay: itemIsReplay || undefined,
            isCollection: itemIsCollection || undefined,
          };
        });
        itemsFound += cleaned.length;
        const genres = Array.from(
          new Set(cleaned.flatMap((m) => m.genres ?? []).filter((g) => g.trim().length > 0)),
        ).slice(0, 12);
        groups.push({
          addonId: addon.id,
          addonName: manifest.name || addon.name,
          manifestUrl: addon.manifestUrl,
          catalogId: cat.id,
          catalogName: cat.name || cat.id,
          type: cat.type,
          isReplay: groupIsReplay || undefined,
          genres: genres.length > 0 ? genres : undefined,
          items: cleaned,
        });
      }

      if (itemsFound === 0 && catalogsFailed > 0 && catalogsFailed >= selected.length) {
        failedAddonIds.push(addon.id);
      }

      if (catalogsScanned > 0) {
        scannedAddons.push({
          id: addon.id,
          name: manifest.name || addon.name,
          catalogsScanned,
          matchesFound: itemsFound,
        });
      }
    }),
  );

  return c.json({ groups, scannedAddons, failedAddonIds });
});

const ADDON_NOT_A_STREAM_RE = /support us|donat|ko-fi|kofi|patreon|buy me a coffee/i;
const ADDON_REPLAY_TEXT_RE =
  /replay|highlight|full[\s._-]?(?:match|game|race|event)|condensed|recap|re-?watch/i;
// Treat these as replays too even though the stream title may be a league name like "Bundesliga".
const ADDON_REPLAY_PARENT_RE = /replay|highlight|recap|catch[\s._-]?up/i;

function extractYouTubeIdFromUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const match = url.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/,
  );
  return match?.[1];
}

sportsRoutes.post('/addon-stream', async (c) => {
  const body = await c.req.json<{
    manifestUrl: string;
    type: string;
    id: string;
    addonId?: string;
    addonName?: string;
    itemName?: string;
    poster?: string;
    isReplay?: boolean;
    optimizerConfig?: TitleOptimizerConfig;
  }>();

  if (!body.manifestUrl || !isSafeExternalUrl(body.manifestUrl)) {
    return c.json({ streams: [], diagnostics: { attempted: [], reason: 'Invalid addon URL' } }, 400);
  }

  const optConfig = body.optimizerConfig ?? DEFAULT_TITLE_OPTIMIZER_CONFIG;
  const requestedType = (body.type || 'tv').trim();
  const typeCandidates = Array.from(
    new Set(
      [requestedType, 'tv', 'series', 'movie', 'channel', 'sport', 'sports', 'events', 'live', 'other'].filter(
        (t): t is string => typeof t === 'string' && t.length > 0,
      ),
    ),
  ).slice(0, 5);

  interface StreamFetchResult {
    type: string;
    url: string;
    status: number | null;
    streams: StremioStream[];
    error?: string;
  }

  const attempted: string[] = [];
  const fetchStreamType = async (candidateType: string): Promise<StreamFetchResult> => {
    const url = addonResourceUrl(body.manifestUrl, 'stream', candidateType, body.id);
    attempted.push(url);
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) {
        return { type: candidateType, url, status: res.status, streams: [] };
      }
      const payload = (await res.json()) as { streams?: StremioStream[] };
      return {
        type: candidateType,
        url,
        status: res.status,
        streams: Array.isArray(payload.streams) ? payload.streams : [],
      };
    } catch (err) {
      return {
        type: candidateType,
        url,
        status: null,
        streams: [],
        error: err instanceof Error ? err.message : 'fetch failed',
      };
    }
  };

  // Fast path: the catalog item's own type first. Only probe alternative types when it's empty.
  const results: StreamFetchResult[] = [await fetchStreamType(typeCandidates[0])];
  if (results[0].streams.length === 0 && typeCandidates.length > 1) {
    results.push(...(await Promise.all(typeCandidates.slice(1).map(fetchStreamType))));
  }
  const chosen = results.find((r) => r.streams.length > 0) ?? results[0];

  const sourceName = body.addonName || 'Sports Addon';
  const itemName = body.itemName || 'Sports Stream';
  const parentIsReplay =
    Boolean(body.isReplay) ||
    ADDON_REPLAY_PARENT_RE.test(itemName) ||
    /replay|highlight|recap|catch[\s._-]?up/i.test(body.id);

  const streams: MatchedSportStream[] = [];
  const seenUrls = new Set<string>();
  let skippedNonPlayable = 0;
  const ytCandidates: Array<{
    ytId: string;
    stream: StremioStream;
    title: string;
    rawInfo: string;
    idx: number;
  }> = [];

  const pushMappedStream = (
    url: string,
    stream: StremioStream,
    title: string,
    rawInfo: string,
    idx: number,
    opts?: { ytId?: string; youtubeQuality?: string; youtubeCleanTitle?: string },
  ) => {
    if (!/^https?:\/\//i.test(url) || seenUrls.has(url)) return;
    seenUrls.add(url);
    const optimized = optimizeTitle(title, optConfig);
    const isReplay =
      parentIsReplay ||
      Boolean((stream as StremioStream & { _livetvReplay?: boolean })._livetvReplay) ||
      ADDON_REPLAY_TEXT_RE.test(`${rawInfo} ${itemName}`);
    streams.push({
      id: opts?.ytId
        ? `addon-yt-${opts.ytId}-${idx}-${streams.length}`
        : `addon-direct-${body.id}-${chosen.type}-${idx}`,
      sourceKind: 'stremio-addon',
      sourceName: opts?.ytId ? `${sourceName} · YouTube` : sourceName,
      channelName: title,
      cleanTitle:
        opts?.youtubeCleanTitle
          ? `${optimized.cleanTitle || itemName} · ${opts.youtubeCleanTitle}`.trim()
          : optimized.cleanTitle || itemName || title,
      subtitle: stream.description || body.itemName || sourceName,
      logo: body.poster,
      url,
      ytId: opts?.ytId || stream.ytId,
      externalUrl: stream.externalUrl,
      isReplay: isReplay || undefined,
      badges: {
        ...optimized.extractedBadges,
        ...(opts?.youtubeQuality ? { resolution: opts.youtubeQuality } : {}),
      },
      score: 120 - streams.length,
      webCompatible: true,
    });
  };

  for (const [idx, s] of chosen.streams.entries()) {
    if (!s || typeof s !== 'object') continue;
    const rawInfo = [s.name, s.title, s.description].filter(Boolean).join(' · ');
    const title = s.title || s.name || itemName;
    const isSupportOnly = ADDON_NOT_A_STREAM_RE.test(rawInfo) && !s.url && !s.ytId;
    if (isSupportOnly) {
      skippedNonPlayable++;
      continue;
    }
    if (isBlockedDrmOrDashStream(s)) {
      skippedNonPlayable++;
      continue;
    }

    const directUrl =
      typeof s.url === 'string' && /^https?:\/\//i.test(s.url)
        ? s.url
        : typeof s.externalUrl === 'string' && /\.(?:m3u8|mp4|webm)(?:\?|$)/i.test(s.externalUrl)
          ? s.externalUrl
          : undefined;

    if (directUrl) {
      pushMappedStream(directUrl, s, title, rawInfo, idx);
      continue;
    }

    const ytId = s.ytId || extractYouTubeIdFromUrl(s.externalUrl) || extractYouTubeIdFromUrl(s.url);
    if (ytId) {
      ytCandidates.push({ ytId, stream: s, title, rawInfo, idx });
      continue;
    }

    if (typeof s.externalUrl === 'string' && /^https?:\/\//i.test(s.externalUrl)) {
      // Donation / watch-page links aren't directly playable.
      skippedNonPlayable++;
    }
  }

  if (ytCandidates.length > 0) {
    const resolvedYt = await Promise.all(
      ytCandidates.slice(0, 3).map(async (cand) => ({
        cand,
        urls: await resolveYouTubeStreamUrls(cand.ytId).catch(() => []),
      })),
    );
    for (const { cand, urls } of resolvedYt) {
      if (urls.length === 0) {
        // Direct extraction can be blocked for some videos; expose a YouTube watch entry so
        // the web app can still play it in the embedded YouTube player.
        pushMappedStream(
          `https://www.youtube.com/watch?v=${cand.ytId}`,
          cand.stream,
          cand.title,
          cand.rawInfo,
          cand.idx,
          { ytId: cand.ytId, youtubeCleanTitle: 'YouTube' },
        );
        continue;
      }
      for (const resolved of urls) {
        pushMappedStream(resolved.url, cand.stream, cand.title, cand.rawInfo, cand.idx, {
          ytId: cand.ytId,
          youtubeQuality: resolved.quality,
          youtubeCleanTitle: resolved.cleanTitle,
        });
      }
    }
  }

  let reason: string | undefined;
  if (streams.length === 0) {
    const okResults = results.filter((r) => r.status !== null && r.status >= 200 && r.status < 300);
    const firstStatus = results.find((r) => r.status !== null)?.status;
    if (okResults.length === 0) {
      reason =
        firstStatus !== undefined
          ? `Addon stream endpoint returned HTTP ${firstStatus}.`
          : 'Could not reach the addon stream endpoint.';
    } else if (skippedNonPlayable > 0) {
      reason = 'Addon returned only external/donation links with no directly playable video stream.';
    } else {
      reason = 'Addon returned no stream links for this item.';
    }
  }

  return c.json({
    streams,
    diagnostics: {
      attempted,
      reason,
    },
  });
});

sportsRoutes.post('/streams', async (c) => {
  const body = await c.req.json<{
    match: SportMatch;
    addons?: InstalledAddon[];
    byoChannels?: M3UChannel[];
    includeFallback?: boolean;
    optimizerConfig?: TitleOptimizerConfig;
  }>();

  const optConfig = body.optimizerConfig ?? DEFAULT_TITLE_OPTIMIZER_CONFIG;
  const addonStreams: MatchedSportStream[] = [];
  const scannedAddons: ScannedSportsAddonSummary[] = [];
  const failedAddonIds: string[] = [];

  const homeTokens = [
    body.match.home.shortName,
    body.match.home.name,
    body.match.home.abbreviation,
  ]
    .map((t) => t.toLowerCase())
    .filter((t) => t.length >= 3);
  const awayTokens = [
    body.match.away.shortName,
    body.match.away.name,
    body.match.away.abbreviation,
  ]
    .map((t) => t.toLowerCase())
    .filter((t) => t.length >= 3);
  const leagueLower = body.match.leagueName.toLowerCase();
  const netKeywords = NETWORK_SPORTS_KEYWORDS[body.match.sport] ?? ['sport'];
  const isRedZoneMatch =
    body.match.leagueId === 'nfl-redzone' ||
    body.match.id === 'nfl-redzone' ||
    body.match.id === 'nfl-network';
  const wantsNetworkPrimary = body.match.id === 'nfl-network';
  const REDZONE_RE = /\bred\s*zone\b|\bredzone\b|\bnfl\s*konferenz\b|\bscott\s*hanson\b/i;
  const NFL_NET_RE = /\bnfl\s*network\b|\bsky\s*sports\s*nfl\b|\bnfl\s*tv\b/i;

  // Adapter 1: Manifest-driven Stremio / Nuvio Sports & Live TV Addons
  const candidateAddons = (body.addons ?? []).filter(
    (a) => a.enabled && isSafeExternalUrl(a.manifestUrl),
  );

  await Promise.allSettled(
    candidateAddons.map(async (addon) => {
      const manifest = await resolveAddonManifest(c.env, addon);
      if (!manifest) {
        failedAddonIds.push(addon.id);
        return;
      }
      const allCats = manifest.catalogs ?? [];

      const relevantCats = allCats.filter(
        (cat) =>
          isSportsOrLiveCatalog(addon, cat) &&
          !isReplayCatalog(cat) &&
          catalogUsableForScan(cat),
      );
      if (relevantCats.length === 0 && addon.kind === 'sports') {
        relevantCats.push({ type: 'tv', id: 'live', name: 'Live TV' });
      }
      if (relevantCats.length === 0) return;

      const hasWholeToken = (haystack: string, rawTerm: string): boolean => {
        const clean = rawTerm.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!clean || !haystack) return false;
        const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(haystack);
      };

      const normMatchText = (raw: string): string =>
        raw.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

      const catPriorityScore = (cat: StremioCatalogRef): number => {
        const label = `${cat.id} ${cat.name ?? ''}`.toLowerCase();
        let score = 0;
        if (isRedZoneMatch) {
          if (/red\s*zone|redzone|\bnfl\b|american[\s._-]*football/.test(label)) score += 14;
          if (/networks?|channels?|dlhd|clown|\btv\b/.test(label)) score += 10;
          if (/\blive\b|\btoday\b|\ball\b|schedule/.test(label)) score += 6;
          if (
            (/soccer|cricket|tennis|golf|rugby|baseball|hockey|basketball|f1|motor/.test(label) ||
              (/\bfootball\b/.test(label) && !/american/.test(label))) &&
            !/\ball\b|live|networks?|channels?/.test(label)
          ) {
            score -= 6;
          }
          return score;
        }
        if (/\blive\b|\btoday\b/.test(label)) score += 3;
        if (body.match.sport === 'football') {
          if (/american[\s._-]*football|\bnfl\b|\bcfl\b|\bncaa\b/.test(label)) score += 10;
          // Penalize soccer catalogs named "football" on NFL/CFB matchups
          else if (/\bfootball\b/.test(label) && !/american/.test(label)) score -= 5;
        } else if (body.match.sport === 'soccer') {
          if (/\bsoccer\b|\bfootball\b/.test(label) && !/american/.test(label)) score += 10;
        } else if (label.includes(body.match.sport)) {
          score += 10;
        }
        if (leagueLower && label.includes(leagueLower)) score += 8;
        return score;
      };

      // Prioritize live catalogs that genuinely match the active sport & league
      const sortedCats = [...relevantCats].sort(
        (a, b) => catPriorityScore(b) - catPriorityScore(a),
      );

      const discoveredMetas: Array<{
        meta: StremioMetaPreview;
        fallbackType: string;
        matchScore: number;
        hitBothTeams: boolean;
      }> = [];
      let catalogsScanned = 0;
      let catalogsFailed = 0;
      const isLiveOrScheduled = body.match.status !== 'final';

      for (const cat of sortedCats.slice(0, isRedZoneMatch ? 8 : 6)) {
        const supportsSearch = cat.extra?.some((e) => e.name === 'search');
        const requiresSearch = cat.extra?.some((e) => e.name === 'search' && e.isRequired);
        if (requiresSearch && !supportsSearch) continue;

        catalogsScanned++;
        const query = requiresSearch ? body.match.home.shortName : undefined;
        const extra = buildCatalogExtra(cat, { search: query });
        const { metas, failed } = await fetchAddonCatalogWithStatus(
          c.env,
          addon.manifestUrl,
          cat.type,
          cat.id,
          Object.keys(extra).length > 0 ? extra : undefined,
        );
        if (failed) catalogsFailed++;

        for (const meta of metas) {
          const rawMetaText = `${meta.name} ${meta.description ?? ''} ${(meta.genres ?? []).join(' ')}`;
          const isReplayMeta =
            ADDON_REPLAY_TEXT_RE.test(rawMetaText) ||
            isReplayCatalogText(rawMetaText) ||
            /\bnflvideo\b|\bcondensed\s+game\b/i.test(rawMetaText);
          if (isReplayMeta) continue;

          const normText = normMatchText(rawMetaText);
          const looksLikeSpecificMatchup = /\b(?:vs\.?|versus|at|v\.?)\b|@/i.test(meta.name);

          if (isRedZoneMatch) {
            const hitRedZone = REDZONE_RE.test(rawMetaText);
            const hitNflNet = NFL_NET_RE.test(rawMetaText);
            if (!hitRedZone && !hitNflNet) continue;
            if (looksLikeSpecificMatchup && !hitRedZone) continue;
            const rzScore = hitRedZone
              ? wantsNetworkPrimary ? 130 : 220
              : wantsNetworkPrimary ? 220 : 135;
            discoveredMetas.push({
              meta,
              fallbackType: cat.type,
              matchScore: rzScore,
              hitBothTeams: hitRedZone,
            });
            continue;
          }

          const hitHome = homeTokens.some((t) => hasWholeToken(normText, t));
          const hitAway = awayTokens.some((t) => hasWholeToken(normText, t));
          const hitLeague = leagueLower.length >= 3 && hasWholeToken(normText, leagueLower);
          const hitNetwork = netKeywords.some((k) => hasWholeToken(normText, k));

          // Guard against wrong-game leaks (e.g. "Chargers at Broncos" matching Chiefs vs Patriots via "NFL")
          if (looksLikeSpecificMatchup && !(hitHome && hitAway)) {
            continue;
          }

          let score = 0;
          if (hitHome && hitAway) score += 160;
          else if (hitHome || hitAway) score += 110;
          else if (!isLiveOrScheduled && hitLeague) score += 80;
          else if (hitLeague && hitNetwork) score += 70;
          else if (hitNetwork && addon.kind === 'sports' && /\blive\b/i.test(meta.name)) score += 55;

          if (score > 0) {
            discoveredMetas.push({
              meta,
              fallbackType: cat.type,
              matchScore: score,
              hitBothTeams: hitHome && hitAway,
            });
          }
        }
      }

      if (catalogsScanned > 0 && catalogsFailed >= catalogsScanned && discoveredMetas.length === 0) {
        failedAddonIds.push(addon.id);
      }

      discoveredMetas.sort((a, b) => b.matchScore - a.matchScore);
      const topMetas = discoveredMetas.slice(0, isRedZoneMatch ? 10 : 6);
      let addonMatchesCount = 0;
      const seenStreamKeys = new Set<string>();

      await Promise.allSettled(
        topMetas.map(async ({ meta, fallbackType, matchScore, hitBothTeams }) => {
          const streamType = meta.type || fallbackType || 'tv';
          // Avoid sending a browser User-Agent here: some Stremio sports addons (e.g. Nebula Sports)
          // strip real stream URLs and return a web/install banner when User-Agent starts with "Mozilla/5.0".
          const streamRes = await fetch(
            addonResourceUrl(addon.manifestUrl, 'stream', streamType, meta.id),
            {
              headers: { Accept: 'application/json' },
              signal: AbortSignal.timeout(7000),
            },
          );
          if (!streamRes.ok) return;
          const streamPayload = (await streamRes.json()) as { streams?: StremioStream[] };
          for (const [idx, s] of (streamPayload.streams ?? []).entries()) {
            if (!s?.url || !/^https?:\/\//i.test(s.url)) continue;
            if (isBlockedDrmOrDashStream(s)) continue;
            const rawInfo = [s.name, s.title, s.description].filter(Boolean).join(' · ');
            if (ADDON_NOT_A_STREAM_RE.test(rawInfo)) continue;
            if (
              isSportsPlaceholderOrNonStream({
                url: s.url,
                name: s.name,
                title: s.title,
                description: s.description,
                matchStatus: body.match.status,
                sport: body.match.sport,
              })
            ) {
              continue;
            }
            // Never mix replays, condensed games, highlights, or NFLVideo archives into live match channels
            if (
              ADDON_REPLAY_TEXT_RE.test(rawInfo) ||
              /\bnflvideo\b|\bcondensed\s+game\b/i.test(rawInfo)
            ) {
              continue;
            }
            const combinedLabel =
              s.name && s.title && !s.title.toLowerCase().includes(s.name.toLowerCase())
                ? `${s.name} · ${s.title}`
                : s.title || s.name || meta.name;
            const optimized = optimizeTitle(combinedLabel, optConfig);
            if (isBelow720pStream(combinedLabel, optimized.extractedBadges.resolution)) {
              continue;
            }
            const cleanTitle = optimized.cleanTitle || meta.name;
            const dedupeKey = `${cleanTitle.toLowerCase()}|${optimized.extractedBadges.resolution ?? ''}|${s.url}`;
            if (seenStreamKeys.has(dedupeKey)) continue;
            seenStreamKeys.add(dedupeKey);

            // Demote streams requiring unforwarded custom proxy headers below clean direct streams
            const needsCustomHeaders = Boolean(
              (s.behaviorHints as { proxyHeaders?: { request?: Record<string, string> } } | undefined)
                ?.proxyHeaders?.request,
            );
            const qualText = `${optimized.extractedBadges.resolution ?? ''} ${combinedLabel}`.toLowerCase();
            let qualityBonus = 0;
            if (/\b(?:4k|2160p|uhd)\b/.test(qualText)) qualityBonus = 14;
            else if (/\b(?:1080p?|fhd)\b/.test(qualText)) qualityBonus = 10;
            else if (/\b(?:720p?|hd)\b/.test(qualText)) qualityBonus = 5;
            if (/\b(?:50|60)\s?fps\b|\b1080p?(?:50|60)\b|\b720p?(?:50|60)\b/.test(qualText)) {
              qualityBonus += 3;
            }
            let redzoneBonus = 0;
            if (isRedZoneMatch) {
              const streamText = `${combinedLabel} ${meta.name}`;
              const sHitRz = REDZONE_RE.test(streamText);
              const sHitNfl = NFL_NET_RE.test(streamText);
              if (!sHitRz && !sHitNfl) continue;
              if (sHitRz && !wantsNetworkPrimary) redzoneBonus = 25;
              else if (sHitNfl && wantsNetworkPrimary) redzoneBonus = 25;
            }
            const subtitle = isRedZoneMatch
              ? REDZONE_RE.test(`${combinedLabel} ${meta.name}`)
                ? 'NFL RedZone'
                : 'NFL Network'
              : hitBothTeams
                ? `${body.match.home.shortName} vs ${body.match.away.shortName}`
                : optimizeTitle(meta.name, optConfig).cleanTitle || meta.name;

            addonMatchesCount++;
            addonStreams.push({
              id: `addon-${addon.id}-${meta.id}-${idx}`,
              sourceKind: 'stremio-addon',
              sourceName: manifest?.name || addon.name,
              channelName: meta.name,
              cleanTitle,
              subtitle,
              logo: meta.poster,
              url: s.url,
              badges: optimized.extractedBadges,
              score: (needsCustomHeaders ? matchScore - 30 : matchScore) + qualityBonus + redzoneBonus,
              webCompatible: s.url.includes('.m3u8') || s.url.includes('.mp4') || s.url.includes('hls'),
            });
          }
        }),
      );

      scannedAddons.push({
        id: addon.id,
        name: manifest?.name || addon.name,
        catalogsScanned,
        matchesFound: addonMatchesCount,
      });
    }),
  );

  // Adapter 2: BYO M3U/Xtream channels + Health-checked Public FTA Fallback channels from D1
  const channels: M3UChannel[] = (body.byoChannels ?? []).filter(
    (ch) =>
      !isBlockedDrmOrDashStream({
        url: ch.url,
        name: ch.name,
        title: ch.cleanName,
        description: ch.groupTitle,
      }) &&
      !isBelow720pStream(`${ch.name} ${ch.cleanName}`, ch.badges?.resolution),
  );

  if (body.includeFallback !== false && c.env.DB) {
    // Build targeted LIKE filters so we scan relevant channels across the ENTIRE D1 table
    // instead of stopping at the first 500 alphabetically (which only returned A* channels).
    const terms = new Set<string>();
    for (const rawTerm of [
      body.match.home.shortName,
      body.match.away.shortName,
      body.match.home.abbreviation,
      body.match.away.abbreviation,
      body.match.leagueName,
      ...(isRedZoneMatch
        ? ['redzone', 'red zone', 'nfl network', 'sky sports nfl']
        : body.match.leagueId === 'nfl'
          ? ['nfl', 'redzone', 'cbs', 'fox', 'nbc', 'espn']
          : netKeywords),
    ]) {
      const cleaned = (rawTerm ?? '').trim().toLowerCase();
      if (cleaned.length >= 3) terms.add(cleaned);
    }
    const termList = [...terms].slice(0, 12);
    const whereClause =
      termList.length > 0
        ? `is_healthy = 1 AND (${termList.map(() => '(LOWER(name) LIKE ? OR LOWER(clean_name) LIKE ?)').join(' OR ')})`
        : 'is_healthy = 1';
    const bindParams = termList.flatMap((t) => [`%${t}%`, `%${t}%`]);

    const stmt = c.env.DB.prepare(
      `SELECT id, source_id, priority, name, clean_name, logo, group_title, tvg_id, url, badges_json, is_healthy, latency_ms FROM m3u_channels WHERE ${whereClause} LIMIT 500`,
    );
    const rows = await (bindParams.length > 0 ? stmt.bind(...bindParams) : stmt).all<{
      id: string;
      source_id: string;
      priority: 'byo' | 'fallback';
      name: string;
      clean_name: string;
      logo: string | null;
      group_title: string | null;
      tvg_id: string | null;
      url: string;
      badges_json: string | null;
      is_healthy: number;
      latency_ms: number | null;
    }>();

    for (const r of rows.results ?? []) {
      if (
        isBlockedDrmOrDashStream({
          url: r.url,
          name: r.name,
          title: r.clean_name,
          description: r.group_title ?? undefined,
        })
      ) {
        continue;
      }
      channels.push({
        id: r.id,
        sourceId: r.source_id,
        priority: r.priority,
        name: r.name,
        cleanName: r.clean_name,
        logo: r.logo ?? undefined,
        groupTitle: r.group_title ?? undefined,
        tvgId: r.tvg_id ?? undefined,
        url: r.url,
        badges: r.badges_json ? JSON.parse(r.badges_json) : {},
        isHealthy: r.is_healthy === 1,
        latencyMs: r.latency_ms ?? undefined,
      });
    }
  }

  const matched = matchStreamsForGame(body.match, addonStreams, channels);
  return c.json({ streams: matched, scannedAddons, failedAddonIds });
});

function pickFirstPlaylistUri(text: string, baseUrl: string): string | null {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    try {
      return new URL(line, baseUrl).toString();
    } catch {
      return null;
    }
  }
  return null;
}

function isHtmlBody(text: string, contentType: string): boolean {
  if (contentType.toLowerCase().includes('text/html')) return true;
  const lead = text.trimStart().slice(0, 120).toLowerCase();
  return lead.startsWith('<!doctype') || lead.startsWith('<html') || lead.startsWith('<script');
}

function extractMaxHlsHeight(masterPlaylistText: string): number | undefined {
  let maxHeight: number | undefined;
  const re = /RESOLUTION\s*=\s*\d+\s*x\s*(\d+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masterPlaylistText)) !== null) {
    const h = Number.parseInt(m[1], 10);
    if (Number.isFinite(h) && h >= 180 && h <= 4320) {
      if (maxHeight === undefined || h > maxHeight) maxHeight = h;
    }
  }
  return maxHeight;
}

function extractMaxHlsBandwidth(masterPlaylistText: string): number | undefined {
  let maxBw: number | undefined;
  const re = /BANDWIDTH\s*=\s*(\d+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masterPlaylistText)) !== null) {
    const bw = Number.parseInt(m[1], 10);
    if (Number.isFinite(bw) && bw > 0) {
      if (maxBw === undefined || bw > maxBw) maxBw = bw;
    }
  }
  return maxBw;
}

function pickHighestVariantUri(masterPlaylistText: string, baseUrl: string): string | null {
  const lines = masterPlaylistText.split(/\r?\n/);
  let bestUri: string | null = null;
  let bestHeight = -1;
  let bestBw = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!/^#EXT-X-STREAM-INF:/i.test(line)) continue;
    const resMatch = line.match(/RESOLUTION\s*=\s*\d+\s*x\s*(\d+)/i);
    const bwMatch = line.match(/BANDWIDTH\s*=\s*(\d+)/i);
    const height = resMatch ? Number.parseInt(resMatch[1], 10) : 0;
    const bw = bwMatch ? Number.parseInt(bwMatch[1], 10) : 0;

    let nextUri: string | null = null;
    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j].trim();
      if (!candidate || candidate.startsWith('#')) continue;
      nextUri = candidate;
      break;
    }
    if (!nextUri) continue;
    if (height > bestHeight || (height === bestHeight && bw > bestBw)) {
      try {
        bestUri = new URL(nextUri, baseUrl).toString();
        bestHeight = height;
        bestBw = bw;
      } catch {
        // ignore malformed URI
      }
    }
  }

  return bestUri ?? pickFirstPlaylistUri(masterPlaylistText, baseUrl);
}

function hasVodEndlistSlate(playlistText: string): boolean {
  return /#EXT-X-ENDLIST\b/i.test(playlistText) || /#EXT-X-PLAYLIST-TYPE\s*:\s*VOD\b/i.test(playlistText);
}

function extractFirstExtinfSeconds(mediaPlaylistText: string): number | undefined {
  const m = mediaPlaylistText.match(/#EXTINF\s*:\s*(\d+(?:\.\d+)?)/i);
  if (!m) return undefined;
  const val = Number.parseFloat(m[1]);
  return Number.isFinite(val) && val > 0 ? val : undefined;
}

function parseTotalSegmentBytes(res: Response): number | undefined {
  const contentRange = res.headers.get('content-range');
  if (contentRange) {
    const m = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
    if (m) {
      const total = Number.parseInt(m[1], 10);
      if (Number.isFinite(total) && total > 0) return total;
    }
  }
  if (res.status === 200) {
    const contentLength = res.headers.get('content-length');
    if (contentLength) {
      const total = Number.parseInt(contentLength, 10);
      if (Number.isFinite(total) && total > 0) return total;
    }
  }
  return undefined;
}

function hasSlateSegmentUri(mediaPlaylistText: string, baseUrl: string): boolean {
  let checked = 0;
  for (const rawLine of mediaPlaylistText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    checked++;
    let abs = line;
    try {
      abs = new URL(line, baseUrl).toString();
    } catch {
      // keep raw
    }
    if (isHlsSlateUrl(abs)) return true;
    if (checked >= 3) break;
  }
  return false;
}

function formatHeightLabel(height: number): string {
  if (height >= 2160) return '4K';
  if (height >= 1440) return '1440p';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  return `${height}p`;
}

async function probeSingleStreamUrl(
  env: WorkerEnv,
  rawUrl: string,
  force: boolean,
): Promise<StreamProbeResult> {
  if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
    return { url: rawUrl, status: 'blocked', reason: 'Unsafe URL' };
  }
  if (isHlsSlateUrl(rawUrl)) {
    return { url: rawUrl, status: 'dead', reason: 'Stream starting soon (slate)' };
  }

  const cacheKey = `sports:probe:v4:${rawUrl}`;
  if (!force) {
    const cached = await getCachedJson<StreamProbeResult>(env, cacheKey);
    if (cached) return cached;
  }

  let detectedHeight: number | undefined;
  let detectedResolution: string | undefined;

  const start = Date.now();
  const finish = async (result: StreamProbeResult): Promise<StreamProbeResult> => {
    const withRes: StreamProbeResult =
      detectedHeight !== undefined && result.height === undefined
        ? { ...result, height: detectedHeight, detectedResolution }
        : result;
    await setCachedJson(env, cacheKey, withRes, withRes.status === 'ok' ? 60 : 45);
    return withRes;
  };

  try {
    const { response: res, finalUrl } = await fetchSafeExternal(rawUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, video/*, */*',
        Range: 'bytes=0-16383',
      },
      signal: AbortSignal.timeout(6000),
    });
    const latencyMs = Date.now() - start;
    const contentType = res.headers.get('content-type') || '';

    if (res.status === 403) {
      await res.body?.cancel().catch(() => {});
      return finish({ url: rawUrl, status: 'blocked', httpCode: 403, latencyMs, reason: 'HTTP 403' });
    }
    if (!res.ok && res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      return finish({
        url: rawUrl,
        status: 'dead',
        httpCode: res.status,
        latencyMs,
        reason: `HTTP ${res.status}`,
      });
    }

    if (contentType.toLowerCase().includes('application/json')) {
      await res.body?.cancel().catch(() => {});
      return finish({ url: rawUrl, status: 'dead', httpCode: res.status, latencyMs, reason: 'Notice / non-stream' });
    }

    const looksLikeHls =
      /\.m3u8(\?|$)/i.test(finalUrl) ||
      /mpegurl/i.test(contentType);

    if (looksLikeHls || contentType.toLowerCase().includes('text/')) {
      const bodyText = (await res.text()).slice(0, 32768);
      if (!bodyText.trim()) {
        return finish({ url: rawUrl, status: 'dead', httpCode: res.status, latencyMs, reason: 'Empty playlist' });
      }
      if (isHtmlBody(bodyText, contentType)) {
        return finish({ url: rawUrl, status: 'dead', httpCode: res.status, latencyMs, reason: 'HTML page' });
      }
      const trimmedStart = bodyText.trimStart();
      if (trimmedStart.startsWith('{') || trimmedStart.startsWith('[')) {
        return finish({ url: rawUrl, status: 'dead', httpCode: res.status, latencyMs, reason: 'Notice / non-stream' });
      }

      if (bodyText.trimStart().startsWith('#EXTM3U')) {
        if (isHlsSlateUrl(finalUrl)) {
          return finish({
            url: rawUrl,
            status: 'dead',
            httpCode: res.status,
            latencyMs,
            reason: 'Stream starting soon (slate)',
          });
        }

        const isMaster = /#EXT-X-STREAM-INF/i.test(bodyText);
        const firstUri = isMaster
          ? pickHighestVariantUri(bodyText, finalUrl)
          : pickFirstPlaylistUri(bodyText, finalUrl);
        if (!firstUri) {
          return finish({ url: rawUrl, status: 'dead', httpCode: res.status, latencyMs, reason: 'Empty HLS' });
        }
        if (!isSafeExternalUrl(firstUri)) {
          return finish({ url: rawUrl, status: 'blocked', latencyMs, reason: 'Unsafe child URL' });
        }

        if (isMaster) {
          detectedHeight = extractMaxHlsHeight(bodyText);
          if (detectedHeight !== undefined) {
            detectedResolution = formatHeightLabel(detectedHeight);
            if (detectedHeight < 720) {
              return finish({
                url: rawUrl,
                status: 'dead',
                httpCode: res.status,
                latencyMs,
                reason: `Below 720p (${detectedResolution})`,
              });
            }
          }
          const maxBw = extractMaxHlsBandwidth(bodyText);
          if (maxBw !== undefined && maxBw < 650_000) {
            return finish({
              url: rawUrl,
              status: 'dead',
              httpCode: res.status,
              latencyMs,
              reason: 'Low-bitrate slate',
            });
          }
          if (isHlsSlateUrl(firstUri)) {
            return finish({
              url: rawUrl,
              status: 'dead',
              httpCode: res.status,
              latencyMs,
              reason: 'Stream starting soon (slate)',
            });
          }
          // Hop 2: fetch highest-resolution child media playlist (catches fake-200 -> 400/404 feeds)
          const child = await fetchSafeExternal(firstUri, {
            method: 'GET',
            headers: { Accept: 'application/vnd.apple.mpegurl, */*' },
            signal: AbortSignal.timeout(5500),
          });
          const childCt = child.response.headers.get('content-type') || '';
          if (child.response.status === 403) {
            await child.response.body?.cancel().catch(() => {});
            return finish({
              url: rawUrl,
              status: 'blocked',
              httpCode: 403,
              latencyMs: Date.now() - start,
              reason: 'Child HTTP 403',
            });
          }
          if (!child.response.ok && child.response.status !== 206) {
            await child.response.body?.cancel().catch(() => {});
            return finish({
              url: rawUrl,
              status: 'dead',
              httpCode: child.response.status,
              latencyMs: Date.now() - start,
              reason: `Child HTTP ${child.response.status}`,
            });
          }
          const childText = (await child.response.text()).slice(0, 16384);
          if (!childText.trim() || isHtmlBody(childText, childCt)) {
            return finish({
              url: rawUrl,
              status: 'dead',
              httpCode: child.response.status,
              latencyMs: Date.now() - start,
              reason: 'Invalid child playlist',
            });
          }
          if (isHlsSlateUrl(child.finalUrl) || hasSlateSegmentUri(childText, child.finalUrl)) {
            return finish({
              url: rawUrl,
              status: 'dead',
              httpCode: child.response.status,
              latencyMs: Date.now() - start,
              reason: 'Stream starting soon (slate)',
            });
          }
          if (hasVodEndlistSlate(childText)) {
            return finish({
              url: rawUrl,
              status: 'dead',
              httpCode: child.response.status,
              latencyMs: Date.now() - start,
              reason: 'Placeholder slate (VOD)',
            });
          }
          const firstSeg = pickFirstPlaylistUri(childText, child.finalUrl);
          if (firstSeg && isSafeExternalUrl(firstSeg)) {
            if (isHlsSlateUrl(firstSeg)) {
              return finish({
                url: rawUrl,
                status: 'dead',
                httpCode: child.response.status,
                latencyMs: Date.now() - start,
                reason: 'Stream starting soon (slate)',
              });
            }
            try {
              const seg = await fetchSafeExternal(firstSeg, {
                method: 'GET',
                signal: AbortSignal.timeout(4500),
              });
              const totalBytes = parseTotalSegmentBytes(seg.response);
              await seg.response.body?.cancel().catch(() => {});
              if (!seg.response.ok && seg.response.status !== 206) {
                return finish({
                  url: rawUrl,
                  status: seg.response.status === 403 ? 'blocked' : 'dead',
                  httpCode: seg.response.status,
                  latencyMs: Date.now() - start,
                  reason: `Segment HTTP ${seg.response.status}`,
                });
              }
              const extinf = extractFirstExtinfSeconds(childText);
              if (extinf !== undefined && extinf >= 2 && totalBytes !== undefined && totalBytes > 0) {
                const kbps = Math.round((totalBytes * 8) / (extinf * 1000));
                if (kbps < 350) {
                  return finish({
                    url: rawUrl,
                    status: 'dead',
                    httpCode: seg.response.status,
                    latencyMs: Date.now() - start,
                    reason: `Static slate (~${kbps} kbps)`,
                  });
                }
              }
            } catch {
              return finish({
                url: rawUrl,
                status: 'timeout',
                latencyMs: Date.now() - start,
                reason: 'Segment timeout',
              });
            }
          }
        } else if (/#EXTINF/i.test(bodyText)) {
          if (hasSlateSegmentUri(bodyText, finalUrl)) {
            return finish({
              url: rawUrl,
              status: 'dead',
              httpCode: res.status,
              latencyMs: Date.now() - start,
              reason: 'Stream starting soon (slate)',
            });
          }
          if (hasVodEndlistSlate(bodyText)) {
            return finish({
              url: rawUrl,
              status: 'dead',
              httpCode: res.status,
              latencyMs: Date.now() - start,
              reason: 'Placeholder slate (VOD)',
            });
          }
          // Single-level media playlist: verify the first segment responds
          try {
            const seg = await fetchSafeExternal(firstUri, {
              method: 'GET',
              signal: AbortSignal.timeout(4500),
            });
            const totalBytes = parseTotalSegmentBytes(seg.response);
            await seg.response.body?.cancel().catch(() => {});
            if (!seg.response.ok && seg.response.status !== 206) {
              return finish({
                url: rawUrl,
                status: seg.response.status === 403 ? 'blocked' : 'dead',
                httpCode: seg.response.status,
                latencyMs: Date.now() - start,
                reason: `Segment HTTP ${seg.response.status}`,
              });
            }
            const extinf = extractFirstExtinfSeconds(bodyText);
            if (extinf !== undefined && extinf >= 2 && totalBytes !== undefined && totalBytes > 0) {
              const kbps = Math.round((totalBytes * 8) / (extinf * 1000));
              if (kbps < 350) {
                return finish({
                  url: rawUrl,
                  status: 'dead',
                  httpCode: seg.response.status,
                  latencyMs: Date.now() - start,
                  reason: `Static slate (~${kbps} kbps)`,
                });
              }
            }
          } catch {
            return finish({
              url: rawUrl,
              status: 'timeout',
              latencyMs: Date.now() - start,
              reason: 'Segment timeout',
            });
          }
        }
      }
    } else {
      await res.body?.cancel().catch(() => {});
    }

    return finish({
      url: rawUrl,
      status: 'ok',
      httpCode: res.status,
      latencyMs: Date.now() - start,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Probe failed';
    const isTimeout = /timeout|abort/i.test(message);
    return finish({
      url: rawUrl,
      status: isTimeout ? 'timeout' : 'dead',
      latencyMs: Date.now() - start,
      reason: isTimeout ? 'Timeout' : 'Unreachable',
    });
  }
}

sportsRoutes.post('/probe-streams', async (c) => {
  const body = await c.req.json<{ urls?: string[]; force?: boolean }>();
  const uniqueUrls = Array.from(
    new Set(
      (Array.isArray(body.urls) ? body.urls : [])
        .map((u) => (typeof u === 'string' ? u.trim() : ''))
        .filter((u) => /^https?:\/\//i.test(u)),
    ),
  ).slice(0, 24);

  if (uniqueUrls.length === 0) {
    return c.json({ results: [] });
  }

  const force = Boolean(body.force);
  const results = await Promise.all(
    uniqueUrls.map((url) => probeSingleStreamUrl(c.env, url, force)),
  );
  return c.json({ results });
});
