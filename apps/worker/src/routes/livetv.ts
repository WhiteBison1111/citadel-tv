import { Hono } from 'hono';
import {
  BUNDLE_PUBLIC_IPTV_PRESET_IDS,
  DEFAULT_PUBLIC_EPG_URLS,
  DEFAULT_TITLE_OPTIMIZER_CONFIG,
  buildXtreamPlayerApiUrl,
  buildXtreamSeriesStreamUrl,
  buildXtreamVodStreamUrl,
  isBlockedDrmOrDashStream,
  normalizeEpgChannelId,
  normalizeEpgChannelName,
  optimizeTitle,
  parseM3U,
  parseXmltvEpg,
  type EpgProgram,
  type M3UChannel,
  type PublicIptvPreset,
  type TitleOptimizerConfig,
  type XtreamSeriesEpisode,
  type XtreamSeriesSeason,
  type XtreamVodCategory,
  type XtreamVodItem,
} from '@normandy/shared';
import { getCachedJson, setCachedJson, type WorkerEnv } from '../env.js';
import { loadPublicIptvPresets } from '../remoteConfig.js';
import { fetchSafeExternal, isSafeExternalUrl } from './proxy.js';

export const liveTvRoutes = new Hono<{ Bindings: WorkerEnv }>();

const MAX_COMPRESSED_BYTES = 24 * 1024 * 1024;
// Public iptv-org guides decompress to ~39 MB of XML, so allow a full read.
const MAX_TEXT_BYTES = 48 * 1024 * 1024;

function quickHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

async function fetchTextMaybeGzip(url: string, timeoutMs = 15000): Promise<string> {
  if (!isSafeExternalUrl(url)) {
    throw new Error('Blocked unsafe URL');
  }
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'CitadelTV/1.0 (+EPG)',
      Accept: 'application/xml, text/xml, application/gzip, */*',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader) {
    const parsedLen = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(parsedLen) && parsedLen > MAX_TEXT_BYTES) {
      throw new Error('EPG feed exceeds 24 MB safety limit');
    }
  }

  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_TEXT_BYTES) {
    throw new Error('EPG feed exceeds 24 MB safety limit');
  }

  const bytes = new Uint8Array(buf);
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

  if (isGzip) {
    if (bytes.byteLength > MAX_COMPRESSED_BYTES) {
      throw new Error('Compressed EPG feed exceeds 16 MB safety limit');
    }
    const stream = new Response(bytes).body?.pipeThrough(new DecompressionStream('gzip'));
    if (!stream) {
      throw new Error('Gzip decompression unavailable');
    }
    const text = await new Response(stream).text();
    if (text.length > MAX_TEXT_BYTES) {
      return text.slice(0, MAX_TEXT_BYTES);
    }
    return text;
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

liveTvRoutes.post('/epg', async (c) => {
  const body = await c.req
    .json<{
      epgUrls?: Array<{ url: string; shiftMinutes?: number }>;
      channelIds?: string[];
      channelNames?: string[];
      windowHours?: number;
    }>()
    .catch(() => null);

  const rawSources = Array.isArray(body?.epgUrls) ? body!.epgUrls : [];
  const sources = rawSources
    .filter((s) => s && typeof s.url === 'string' && isSafeExternalUrl(s.url.trim()))
    .slice(0, 6)
    .map((s) => ({
      url: s.url.trim(),
      shiftMinutes:
        typeof s.shiftMinutes === 'number' && Number.isFinite(s.shiftMinutes) ? s.shiftMinutes : 0,
    }));

  if (sources.length === 0) {
    return c.json({ error: 'Provide at least one valid public EPG URL' }, 400);
  }

  const now = Date.now();
  const windowHours = Math.min(24, Math.max(4, Number(body?.windowHours) || 18));
  const channelIdList = Array.isArray(body?.channelIds)
    ? body!.channelIds.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()).slice(0, 600)
    : [];
  const channelNameList = Array.isArray(body?.channelNames)
    ? body!.channelNames.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()).slice(0, 600)
    : [];
  const compact = Boolean((body as { compact?: boolean } | null)?.compact);
  const unfiltered = channelIdList.length === 0 && channelNameList.length === 0;

  const hourBucket = Math.floor(Date.now() / 3_600_000);
  const cacheSig = quickHash(
    JSON.stringify({
      v: 2,
      sources,
      channelIds: [...channelIdList].sort(),
      channelNames: [...channelNameList].sort(),
      windowHours,
      compact,
    }),
  );
  const cacheKey = `livetv:epg:${hourBucket}:${cacheSig}`;

  const cached = await getCachedJson<{
    programsByChannel: Record<string, EpgProgram[]>;
    channelDisplayNames: Record<string, string>;
    totalPrograms: number;
    sourcesLoaded: number;
    errors: string[];
  }>(c.env, cacheKey);
  if (cached) return c.json(cached);

  const windowStartMs = now - 2 * 3_600_000;
  const parseWindowEndMs = now + Math.max(windowHours, 12) * 3_600_000;

  const programsByChannel: Record<string, EpgProgram[]> = {};
  const channelDisplayNames: Record<string, string> = {};
  let totalPrograms = 0;
  let sourcesLoaded = 0;
  const errors: string[] = [];

  const filterIdsSet = channelIdList.length > 0 ? new Set(channelIdList) : undefined;
  const filterNamesSet = channelNameList.length > 0 ? new Set(channelNameList) : undefined;
  const maxTotal = unfiltered ? 45_000 : 15_000;

  // Parse guides sequentially so only one decompressed XML string resides in Worker memory at once.
  for (const src of sources) {
    try {
      const xml = await fetchTextMaybeGzip(src.url);
      const parsed = parseXmltvEpg(xml, {
        windowStartMs,
        windowEndMs: parseWindowEndMs,
        shiftMinutes: src.shiftMinutes,
        channelIds: filterIdsSet,
        channelNames: filterNamesSet,
        maxPrograms: unfiltered ? 40_000 : 30_000,
        maxProgramsPerChannel: unfiltered ? 8 : 12,
      });
      sourcesLoaded++;

      for (const [displayLower, chId] of Object.entries(parsed.channelDisplayNames)) {
        if (!channelDisplayNames[displayLower]) {
          channelDisplayNames[displayLower] = chId;
        }
      }

      for (const [chId, progs] of Object.entries(parsed.programsByChannel)) {
        if (programsByChannel[chId]?.length) continue;
        const existing = programsByChannel[chId] ?? (programsByChannel[chId] = []);
        for (const p of progs) {
          if (totalPrograms >= maxTotal) break;
          existing.push(p);
          totalPrograms++;
        }
        existing.sort((a, b) => a.startMs - b.startMs);
      }
    } catch (err) {
      errors.push(`${src.url}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  let nowPlayingByChannel: Record<string, { now?: EpgProgram; next?: EpgProgram }> | undefined;
  if (compact) {
    const nowMs = Date.now();
    nowPlayingByChannel = {};
    for (const [chId, progs] of Object.entries(programsByChannel)) {
      const nn = buildNowNextPrograms(progs, nowMs);
      if (nn.now || nn.next) nowPlayingByChannel[chId] = nn;
    }
  }

  const payload = {
    programsByChannel,
    channelDisplayNames,
    totalPrograms,
    sourcesLoaded,
    errors,
    ...(nowPlayingByChannel ? { nowPlayingByChannel } : {}),
  };

  if (sourcesLoaded > 0) {
    await setCachedJson(c.env, cacheKey, payload, 1200);
  }
  return c.json(payload);
});

liveTvRoutes.post('/xtream/catalog', async (c) => {
  const body = await c.req
    .json<{
      server?: string;
      username?: string;
      password?: string;
      kind?: 'movie' | 'series';
      categoryId?: string;
      optimizerConfig?: TitleOptimizerConfig;
    }>()
    .catch(() => null);

  const server = body?.server?.trim() ?? '';
  const username = body?.username?.trim() ?? '';
  const password = body?.password?.trim() ?? '';
  const kind: 'movie' | 'series' = body?.kind === 'series' ? 'series' : 'movie';
  const categoryId = body?.categoryId?.trim() || undefined;
  const optConfig = body?.optimizerConfig ?? DEFAULT_TITLE_OPTIMIZER_CONFIG;

  if (!server || !username || !password || !isSafeExternalUrl(server)) {
    return c.json({ error: 'Valid Xtream server URL, username, and password are required' }, 400);
  }

  const credDigest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${server}|${username}|${password}|${kind}|${categoryId ?? 'all'}`),
  );
  const credHashHex = Array.from(new Uint8Array(credDigest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
  const cacheKey = `livetv:xtream:cat:v2:${credHashHex}`;
  const cached = await getCachedJson<{
    categories: XtreamVodCategory[];
    items: XtreamVodItem[];
    total: number;
  }>(c.env, cacheKey);
  if (cached) return c.json(cached);

  const catAction = kind === 'series' ? 'get_series_categories' : 'get_vod_categories';
  const listAction = kind === 'series' ? 'get_series' : 'get_vod_streams';
  const extra = categoryId && categoryId !== 'all' ? { category_id: categoryId } : undefined;

  try {
    const [{ response: catRes }, { response: listRes }] = await Promise.all([
      fetchSafeExternal(buildXtreamPlayerApiUrl(server, username, password, catAction), {
        signal: AbortSignal.timeout(10000),
      }),
      fetchSafeExternal(buildXtreamPlayerApiUrl(server, username, password, listAction, extra), {
        signal: AbortSignal.timeout(14000),
      }),
    ]);

    if (!listRes.ok) {
      return c.json({ error: `Xtream API returned HTTP ${listRes.status}` }, 502);
    }

    const rawCats = catRes.ok
      ? ((await catRes.json().catch(() => [])) as Array<{
          category_id?: string | number;
          category_name?: string;
        }>)
      : [];
    const rawItems = (await listRes.json().catch(() => [])) as Array<Record<string, unknown>>;

    const categories: XtreamVodCategory[] = Array.isArray(rawCats)
      ? rawCats
          .filter((ct) => ct && ct.category_id != null && ct.category_name)
          .map((ct) => ({
            categoryId: String(ct.category_id),
            name: String(ct.category_name),
          }))
      : [];

    const allItems: XtreamVodItem[] = Array.isArray(rawItems)
      ? rawItems.reduce<XtreamVodItem[]>((acc, entry) => {
          if (!entry || typeof entry !== 'object') return acc;
          const id =
            kind === 'series'
              ? String(entry.series_id ?? entry.id ?? '')
              : String(entry.stream_id ?? entry.id ?? '');
          const name = String(entry.name ?? entry.title ?? '').trim();
          if (!id || !name) return acc;

          const ext =
            typeof entry.container_extension === 'string' && entry.container_extension.trim()
              ? entry.container_extension.trim()
              : 'mp4';
          const posterRaw =
            kind === 'series'
              ? String(entry.cover ?? entry.stream_icon ?? '')
              : String(entry.stream_icon ?? entry.cover ?? '');
          const ratingRaw = entry.rating != null ? String(entry.rating).trim() : '';
          const yearRaw =
            typeof entry.year === 'string' && entry.year.trim()
              ? entry.year.trim()
              : typeof entry.releaseDate === 'string' && entry.releaseDate.trim()
                ? entry.releaseDate.slice(0, 4)
                : '';

          acc.push({
            id,
            kind,
            name,
            cleanName: optimizeTitle(name, optConfig).cleanTitle || name,
            categoryId: String(entry.category_id ?? ''),
            poster: /^https?:\/\//i.test(posterRaw) ? posterRaw : undefined,
            rating: ratingRaw && ratingRaw !== '0' ? ratingRaw : undefined,
            year: yearRaw || undefined,
            containerExtension: kind === 'movie' ? ext : undefined,
            streamUrl:
              kind === 'movie'
                ? buildXtreamVodStreamUrl(server, username, password, id, ext)
                : undefined,
            plot: typeof entry.plot === 'string' && entry.plot.trim() ? entry.plot.trim() : undefined,
          });
          return acc;
        }, [])
      : [];

    const payload = {
      categories,
      items: allItems.slice(0, 600),
      total: allItems.length,
    };
    await setCachedJson(c.env, cacheKey, payload, 600);
    return c.json(payload);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : 'Failed to load Xtream catalog' },
      502,
    );
  }
});

liveTvRoutes.post('/xtream/series-info', async (c) => {
  const body = await c.req
    .json<{
      server?: string;
      username?: string;
      password?: string;
      seriesId?: string;
    }>()
    .catch(() => null);

  const server = body?.server?.trim() ?? '';
  const username = body?.username?.trim() ?? '';
  const password = body?.password?.trim() ?? '';
  const seriesId = body?.seriesId?.trim() ?? '';

  if (!server || !username || !password || !seriesId || !isSafeExternalUrl(server)) {
    return c.json({ error: 'Valid Xtream credentials and seriesId are required' }, 400);
  }

  try {
    const res = await fetch(
      buildXtreamPlayerApiUrl(server, username, password, 'get_series_info', {
        series_id: seriesId,
      }),
      { signal: AbortSignal.timeout(12000) },
    );
    if (!res.ok) {
      return c.json({ error: `Xtream API returned HTTP ${res.status}` }, 502);
    }

    const data = (await res.json()) as {
      info?: { name?: string; plot?: string; backdrop_path?: string[] | string; cover?: string };
      episodes?: Record<string, Array<Record<string, unknown>>>;
    };

    const seasons: XtreamSeriesSeason[] = [];
    if (data.episodes && typeof data.episodes === 'object') {
      for (const [seasonKey, epList] of Object.entries(data.episodes)) {
        if (!Array.isArray(epList)) continue;
        const seasonNum = Number.parseInt(seasonKey, 10) || 1;
        const episodes: XtreamSeriesEpisode[] = epList
          .filter((ep) => ep && ep.id != null)
          .map((ep, idx) => {
            const id = String(ep.id);
            const ext =
              typeof ep.container_extension === 'string' && ep.container_extension.trim()
                ? ep.container_extension.trim()
                : 'mp4';
            const infoObj = (ep.info && typeof ep.info === 'object'
              ? ep.info
              : {}) as Record<string, unknown>;
            const thumb = typeof infoObj.movie_image === 'string' ? infoObj.movie_image : '';
            return {
              id,
              season: Number(ep.season) || seasonNum,
              episode: Number(ep.episode_num) || idx + 1,
              title:
                typeof ep.title === 'string' && ep.title.trim()
                  ? ep.title.trim()
                  : `Episode ${Number(ep.episode_num) || idx + 1}`,
              containerExtension: ext,
              streamUrl: buildXtreamSeriesStreamUrl(server, username, password, id, ext),
              duration: typeof infoObj.duration === 'string' ? infoObj.duration : undefined,
              overview: typeof infoObj.plot === 'string' ? infoObj.plot : undefined,
              thumbnail: /^https?:\/\//i.test(thumb) ? thumb : undefined,
            };
          })
          .sort((a, b) => a.episode - b.episode);
        if (episodes.length > 0) {
          seasons.push({ season: seasonNum, episodes });
        }
      }
      seasons.sort((a, b) => a.season - b.season);
    }

    const backdropRaw = data.info?.backdrop_path;
    const backdrop = Array.isArray(backdropRaw)
      ? backdropRaw.find((u) => typeof u === 'string' && /^https?:\/\//i.test(u))
      : typeof backdropRaw === 'string' && /^https?:\/\//i.test(backdropRaw)
        ? backdropRaw
        : undefined;

    return c.json({
      name: data.info?.name,
      plot: data.info?.plot,
      backdrop,
      seasons,
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : 'Failed to load Xtream series info' },
      502,
    );
  }
});

interface D1ChannelRow {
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
}

const MAX_PUBLIC_CHANNELS_PER_PRESET = 300;
const MAX_PUBLIC_CHANNELS_TOTAL = 600;
const PUBLIC_GUIDE_CACHE_KEY = 'livetv:public-guide:v2';

export type PublicNowNext = {
  now?: EpgProgram;
  next?: EpgProgram;
};

/**
 * Now/next guide for a list of channels: returns the current and next programme per channel.
 * Used by the Live TV channel cards so public M3U channels show what's playing even without
 * the full guide grid.
 */
function buildNowNextPrograms(
  programs: EpgProgram[],
  now: number,
): { now?: EpgProgram; next?: EpgProgram } {
  let current: EpgProgram | undefined;
  let next: EpgProgram | undefined;
  for (const p of programs) {
    if (p.startMs <= now && p.endMs > now) {
      current = p;
    } else if (p.startMs > now && (!next || p.startMs < next.startMs)) {
      next = p;
    }
  }
  return { now: current, next };
}

function compactNowNextMap(
  programsByChannel: Record<string, EpgProgram[]>,
  nowMs: number,
): Record<string, PublicNowNext> {
  const out: Record<string, PublicNowNext> = {};
  for (const [chId, progs] of Object.entries(programsByChannel)) {
    const nn = buildNowNextPrograms(progs, nowMs);
    if (nn.now || nn.next) out[chId] = nn;
  }
  return out;
}

/**
 * Parses the public guides (from the M3U header / preset defaults) once and caches the full
 * listings in KV. Serves both `/public/channels` (now/next cards) and the scheduled refresh
 * so the app never waits for a 40 MB guide on first paint.
 */
async function buildPublicGuide(
  env: WorkerEnv,
  guideUrls: string[],
): Promise<{
  programsByChannel: Record<string, EpgProgram[]>;
  channelDisplayNames: Record<string, string>;
  fetchedAt: number;
}> {
  const now = Date.now();
  const windowStartMs = now - 2 * 3_600_000;
  const windowEndMs = now + 8 * 3_600_000;
  const programsByChannel: Record<string, EpgProgram[]> = {};
  const channelDisplayNames: Record<string, string> = {};

  for (const url of guideUrls.slice(0, 5)) {
    if (!isSafeExternalUrl(url)) continue;
    try {
      const xml = await fetchTextMaybeGzip(url, 20_000);
      const parsed = parseXmltvEpg(xml, {
        windowStartMs,
        windowEndMs,
        maxPrograms: 50_000,
        maxProgramsPerChannel: 4,
      });
      for (const [displayLower, chId] of Object.entries(parsed.channelDisplayNames)) {
        if (!channelDisplayNames[displayLower]) channelDisplayNames[displayLower] = chId;
      }
      for (const [chId, progs] of Object.entries(parsed.programsByChannel)) {
        if (programsByChannel[chId]?.length) continue;
        programsByChannel[chId] = progs.slice(0, 4).sort((a, b) => a.startMs - b.startMs);
      }
    } catch {
      // Try the next guide URL.
    }
  }

  return { programsByChannel, channelDisplayNames, fetchedAt: now };
}

/** Refreshes the public guide cache; called by the Worker's scheduled handler. */
export async function refreshPublicGuideCache(env: WorkerEnv): Promise<{ channels: number; programs: number }> {
  const { presets } = await loadPublicIptvPresets(env);
  const guideUrls = Array.from(
    new Set([
      ...DEFAULT_PUBLIC_EPG_URLS,
      ...presets
        .map((p) => p.epgUrl?.trim())
        .filter((u): u is string => Boolean(u)),
    ]),
  ).slice(0, 5);
  if (guideUrls.length === 0) return { channels: 0, programs: 0 };
  const fresh = await buildPublicGuide(env, guideUrls);
  if (Object.keys(fresh.programsByChannel).length > 0) {
    await setCachedJson(env, PUBLIC_GUIDE_CACHE_KEY, fresh, 21600);
  }
  return {
    channels: Object.keys(fresh.programsByChannel).length,
    programs: Object.values(fresh.programsByChannel).reduce((n, l) => n + l.length, 0),
  };
}

liveTvRoutes.get('/public/presets', async (c) => {
  let verifiedCount = 0;
  if (c.env.DB) {
    try {
      const row = await c.env.DB.prepare(
        'SELECT COUNT(*) as cnt FROM m3u_channels WHERE is_healthy = 1',
      ).first<{ cnt: number }>();
      verifiedCount = Number(row?.cnt ?? 0);
    } catch {
      verifiedCount = 0;
    }
  }
  const { presets, source } = await loadPublicIptvPresets(c.env);
  return c.json({
    presets,
    source,
    verifiedCount,
  });
});

/** Extracts the XMLTV guide URL advertised in an M3U header (`x-tvg-url` / `url-tvg`). */
function extractM3uEpgUrl(m3uText: string): string | undefined {
  const head = m3uText.split(/\r?\n/).slice(0, 5).join('\n');
  const match = head.match(/(?:x-tvg-url|url-tvg)="([^"]+)"/i) ?? head.match(/(?:x-tvg-url|url-tvg)=([^,\s]+)/i);
  const raw = match?.[1]?.trim();
  if (!raw) return undefined;
  const candidates = raw
    .split(/[,\s]+/)
    .map((u) => u.trim())
    .filter((u) => u.length > 0 && isSafeExternalUrl(u));
  if (candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0];
  // Multi-country playlists (e.g. Free-TV/IPTV) list dozens of regions alphabetically starting with Albania (AL1).
  // Prefer major English/FAST/sports guides; otherwise fall back to the preset's curated EPG URL.
  const preferred = candidates.find((u) =>
    /(?:_us\d|_us_sports|_uk\d|_plex|_distro|\/us\/)/i.test(u),
  );
  return preferred;
}

const PUBLIC_D1_GUIDE_URL = 'https://epg.kanya.io/us/guide.xml.gz';

async function loadPublicPresetChannels(
  env: WorkerEnv,
  presetId: string,
  presets: PublicIptvPreset[],
): Promise<{ channels: M3UChannel[]; epgUrl?: string; error?: string }> {
  const preset = presets.find((p) => p.id === presetId);
  if (!preset) {
    return { channels: [], error: `Unknown preset: ${presetId}` };
  }

  if (preset.kind === 'd1-verified') {
    if (!env.DB) return { channels: [] };
    try {
      const res = await env.DB.prepare(
        `SELECT id, source_id, priority, name, clean_name, logo, group_title, tvg_id, url, badges_json, is_healthy, latency_ms
         FROM m3u_channels
         WHERE is_healthy = 1
         ORDER BY latency_ms ASC
         LIMIT 250`,
      ).all<D1ChannelRow>();
      const rows = Array.isArray(res.results) ? res.results : [];
      const channels: M3UChannel[] = rows
        .map((r) => {
          let badges: M3UChannel['badges'] = {};
          if (r.badges_json) {
            try {
              badges = JSON.parse(r.badges_json) as M3UChannel['badges'];
            } catch {
              badges = {};
            }
          }
          return {
            id: r.id,
            sourceId: r.source_id || 'verified-fta',
            priority: 'fallback' as const,
            name: r.name,
            cleanName: r.clean_name || r.name,
            logo: r.logo ?? undefined,
            groupTitle: r.group_title ? `FTA · ${r.group_title}` : 'Verified Free TV',
            tvgId: r.tvg_id ?? undefined,
            url: r.url,
            badges,
            isHealthy: Boolean(r.is_healthy),
            latencyMs: r.latency_ms ?? undefined,
          };
        })
        .filter(
          (ch) =>
            !isBlockedDrmOrDashStream({
              url: ch.url,
              name: ch.name,
              title: ch.cleanName,
              description: ch.groupTitle,
            }),
        );
      return { channels, epgUrl: preset.epgUrl ?? PUBLIC_D1_GUIDE_URL };
    } catch (err) {
      return {
        channels: [],
        error: err instanceof Error ? err.message : 'Verified FTA query failed',
      };
    }
  }

  const primaryUrl = preset.url;
  const candidateUrls = [
    primaryUrl,
    ...(Array.isArray(preset.fallbackUrls) ? preset.fallbackUrls : []),
  ]
    .map((u) => (typeof u === 'string' ? u.trim() : ''))
    .filter((u, i, arr) => Boolean(u) && arr.indexOf(u) === i);

  // Cache under the primary URL so fallback swaps invalidate naturally. Bump the
  // version when the parsed channel set changes (v4 drops ClearKey/DASH listings).
  const cacheKey = `livetv:public:v4:${preset.id}:${quickHash(primaryUrl)}`;
  const cached = await getCachedJson<{ channels: M3UChannel[]; epgUrl?: string }>(env, cacheKey);
  if (cached && Array.isArray(cached.channels) && cached.channels.length > 0) {
    return { channels: cached.channels, epgUrl: cached.epgUrl ?? preset.epgUrl };
  }

  const errors: string[] = [];
  for (const candidateUrl of candidateUrls) {
    if (!isSafeExternalUrl(candidateUrl)) {
      errors.push(`Blocked URL for ${preset.id}`);
      continue;
    }
    try {
      const res = await fetch(candidateUrl, {
        headers: {
          'User-Agent': 'CitadelTV/1.0 (+PublicIPTV)',
          Accept: 'audio/x-mpegurl, application/vnd.apple.mpegurl, text/plain, */*',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        errors.push(`${preset.name}: HTTP ${res.status}`);
        continue;
      }
      const text = await res.text();
      const rawParsed = parseM3U(text, preset.id, 'fallback', DEFAULT_TITLE_OPTIMIZER_CONFIG);
      const epgUrl = extractM3uEpgUrl(text) ?? preset.epgUrl;

      const keywords = Array.isArray(preset.includeKeywords)
        ? preset.includeKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean)
        : [];
      const filtered =
        keywords.length > 0
          ? rawParsed.filter((ch) => {
              const haystack = `${ch.name} ${ch.groupTitle ?? ''} ${ch.tvgId ?? ''}`.toLowerCase();
              return keywords.some((keyword) => haystack.includes(keyword));
            })
          : rawParsed;

      // Prefer HLS (.m3u8) streams with logos for best web/iOS/desktop compatibility
      const ranked = [...filtered].sort((a, b) => {
        const aScore = (a.logo ? 2 : 0) + (/\.m3u8(\?|$)/i.test(a.url) ? 3 : 0);
        const bScore = (b.logo ? 2 : 0) + (/\.m3u8(\?|$)/i.test(b.url) ? 3 : 0);
        return bScore - aScore;
      });

      const trimmed = ranked.slice(0, MAX_PUBLIC_CHANNELS_PER_PRESET).map((ch) => ({
        ...ch,
        sourceId: preset.id,
        priority: 'fallback' as const,
        groupTitle: ch.groupTitle
          ? `${preset.shortName} · ${ch.groupTitle}`
          : preset.name,
      }));

      if (trimmed.length > 0) {
        await setCachedJson(env, cacheKey, { channels: trimmed, epgUrl }, 1800);
        return { channels: trimmed, epgUrl };
      }
      errors.push(`${preset.name}: playlist had no channels`);
    } catch (err) {
      errors.push(
        `${preset.name}: ${err instanceof Error ? err.message : 'fetch failed'}`,
      );
    }
  }

  return { channels: [], error: errors[0] ?? `${preset.name}: no channels` };
}

liveTvRoutes.get('/public/channels', async (c) => {
  const { presets } = await loadPublicIptvPresets(c.env);
  const knownIds = new Set(presets.map((p) => p.id));
  const bundleIds = BUNDLE_PUBLIC_IPTV_PRESET_IDS.filter((id) => knownIds.has(id));
  const rawPreset = (c.req.query('preset') ?? 'bundle').trim();
  const requestedIds =
    rawPreset === 'bundle'
      ? bundleIds.length > 0
        ? bundleIds
        : presets.slice(0, 4).map((p) => p.id)
      : rawPreset
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 4);

  const validIds = Array.from(new Set(requestedIds.filter((id) => knownIds.has(id))));

  if (validIds.length === 0) {
    return c.json({ error: 'No valid public IPTV preset requested' }, 400);
  }

  const results = await Promise.all(
    validIds
      .map((id) => loadPublicPresetChannels(c.env, id, presets).then((r) => ({ id, ...r }))),
  );

  const seenUrls = new Set<string>();
  const channels: M3UChannel[] = [];
  const loadedPresets: string[] = [];
  const epgUrls: string[] = [];
  const errors: string[] = [];

  for (const r of results) {
    if (r.error) errors.push(r.error);
    if (r.channels.length > 0) loadedPresets.push(r.id);
    if (r.epgUrl && !epgUrls.includes(r.epgUrl)) epgUrls.push(r.epgUrl);
    for (const ch of r.channels) {
      const key = ch.url.trim().toLowerCase();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      channels.push(ch);
      if (channels.length >= MAX_PUBLIC_CHANNELS_TOTAL) break;
    }
    if (channels.length >= MAX_PUBLIC_CHANNELS_TOTAL) break;
  }

  for (const url of DEFAULT_PUBLIC_EPG_URLS) {
    if (!epgUrls.includes(url)) epgUrls.push(url);
  }

  // Attach now/next for public channels from the cached multi-region public guide using
  // normalized tvgId (strips @SD/@HD/@feed) and normalized display names (strips (1080p)/[Geo-blocked]).
  const nowPlayingByChannel: Record<string, PublicNowNext> = {};
  const forceRefreshGuide = c.req.query('refreshGuide') === '1';
  if (epgUrls.length > 0) {
    try {
      let cachedGuide = forceRefreshGuide
        ? null
        : await getCachedJson<{
            programsByChannel: Record<string, EpgProgram[]>;
            channelDisplayNames: Record<string, string>;
            fetchedAt: number;
          }>(c.env, PUBLIC_GUIDE_CACHE_KEY);
      if (forceRefreshGuide) {
        await refreshPublicGuideCache(c.env);
        cachedGuide = await getCachedJson<{
          programsByChannel: Record<string, EpgProgram[]>;
          channelDisplayNames: Record<string, string>;
          fetchedAt: number;
        }>(c.env, PUBLIC_GUIDE_CACHE_KEY);
      }
      if (
        cachedGuide &&
        cachedGuide.programsByChannel &&
        Date.now() - (cachedGuide.fetchedAt || 0) < 6 * 3_600_000
      ) {
        const compact = compactNowNextMap(cachedGuide.programsByChannel, Date.now());
        const exactIdToNow = new Map<string, PublicNowNext>();
        const baseIdToNow = new Map<string, PublicNowNext>();
        for (const [chId, nn] of Object.entries(compact)) {
          const lower = chId.toLowerCase();
          if (!exactIdToNow.has(lower)) exactIdToNow.set(lower, nn);
          const base = normalizeEpgChannelId(lower);
          if (base && !baseIdToNow.has(base)) baseIdToNow.set(base, nn);
        }
        const lookupByDisplay = (key: string): PublicNowNext | undefined => {
          const mapped = cachedGuide!.channelDisplayNames[key];
          if (!mapped) return undefined;
          const mLower = mapped.toLowerCase();
          return exactIdToNow.get(mLower) ?? baseIdToNow.get(normalizeEpgChannelId(mLower));
        };
        eachChannel: for (const ch of channels) {
          if (ch.tvgId && ch.tvgId.trim()) {
            const lower = ch.tvgId.trim().toLowerCase();
            const base = normalizeEpgChannelId(lower);
            const hit = exactIdToNow.get(lower) ?? (base ? baseIdToNow.get(base) : undefined);
            if (hit) {
              nowPlayingByChannel[ch.id] = hit;
              continue eachChannel;
            }
          }
          for (const rawName of [ch.cleanName, ch.name]) {
            if (!rawName || !rawName.trim()) continue;
            const lower = rawName.trim().toLowerCase();
            const norm = normalizeEpgChannelName(rawName);
            const hit = lookupByDisplay(lower) ?? (norm ? lookupByDisplay(norm) : undefined);
            if (hit) {
              nowPlayingByChannel[ch.id] = hit;
              continue eachChannel;
            }
          }
        }
      } else {
        try {
          c.executionCtx.waitUntil(refreshPublicGuideCache(c.env));
        } catch {
          // No execution context (tests); skip background warm.
        }
      }
    } catch {
      // Guide is best-effort; channels still load without it.
    }
  }

  return c.json({
    channels,
    loadedPresets,
    epgUrls,
    nowPlayingByChannel,
    errors,
  });
});
