import { Hono } from 'hono';
import type {
  ResolvedStream,
  SponsorBlockSegment,
  WeTubeStreamResponse,
  WeTubeVideo,
} from '@normandy/shared';
import { getCachedJson, setCachedJson, type WorkerEnv } from '../env.js';

export const wetubeRoutes = new Hono<{ Bindings: WorkerEnv }>();

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{20,26}$/;

const TRENDING_QUERIES: Record<string, string> = {
  all: 'trending popular videos today',
  sports: 'ESPN NFL NBA UFC highlights today',
  tech: 'tech review 2025 latest gadgets',
  gaming: 'gaming news trailer highlights',
  music: 'official music video new release',
  news: 'world breaking news today live',
  podcasts: 'podcast full episode interview',
  trailers: 'official movie trailer 4k 2025',
};

const KIDS_TRENDING_QUERIES: Record<string, string> = {
  all: 'Bluey PBS Kids Sesame Street official clips',
  cartoons: 'kids cartoons full episodes official PBS Kids Bluey',
  educational: 'educational videos for kids learning ABC phonics',
  science: 'SciShow Kids Crash Course Kids science experiments',
  animals: 'National Geographic Kids amazing animals for children',
  music: 'Super Simple Songs kids nursery rhymes music video',
  crafts: 'Art for Kids Hub easy drawing crafts tutorial',
  gaming: 'Minecraft family friendly adventure for kids',
};

const KIDS_BLOCKLIST_RE =
  /\b(18\+|nsfw|explicit|gore|horror|murder|kill|killing|gun|shooting|drunk|alcohol|vape|weed|marijuana|prank gone wrong|scary|creepypasta|true crime|gambling|casino|bloody|violent|deadpool|grand theft auto|gta)\b/i;

function filterKidsVideos(videos: WeTubeVideo[]): WeTubeVideo[] {
  return videos.filter((v) => !KIDS_BLOCKLIST_RE.test(`${v.title} ${v.author} ${v.description ?? ''}`));
}

const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://api.piped.private.coffee',
];

const INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://yewtu.be',
];

function quickHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function extractText(obj: unknown): string {
  if (!obj || typeof obj !== 'object') return '';
  const r = obj as Record<string, unknown>;
  if (typeof r.simpleText === 'string') return r.simpleText;
  if (Array.isArray(r.runs)) {
    return r.runs
      .map((run) => (run && typeof run === 'object' ? String((run as Record<string, unknown>).text ?? '') : ''))
      .join('');
  }
  return '';
}

function parseDurationTextToSec(text?: string): number | undefined {
  if (!text) return undefined;
  const parts = text.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return undefined;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return undefined;
}

function formatDurationSec(sec?: number): string | undefined {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return undefined;
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatViews(views?: number): string | undefined {
  if (views === undefined || !Number.isFinite(views) || views < 0) return undefined;
  if (views >= 1_000_000_000) return `${(views / 1_000_000_000).toFixed(1)}B views`;
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1)}M views`;
  if (views >= 1_000) return `${(views / 1_000).toFixed(1)}K views`;
  return `${views} views`;
}

function bestThumb(thumbs: unknown, videoId: string): string {
  if (Array.isArray(thumbs) && thumbs.length > 0) {
    const last = thumbs[thumbs.length - 1] as Record<string, unknown>;
    if (last && typeof last.url === 'string' && /^https?:\/\//i.test(last.url)) {
      return last.url;
    }
  }
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function extractVideoRenderers(node: unknown, out: WeTubeVideo[], seen: Set<string>, limit = 24): void {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      extractVideoRenderers(item, out, seen, limit);
      if (out.length >= limit) return;
    }
    return;
  }

  const rec = node as Record<string, unknown>;
  const vr = (rec.videoRenderer ?? rec.compactVideoRenderer) as Record<string, unknown> | undefined;
  if (vr && typeof vr.videoId === 'string' && VIDEO_ID_RE.test(vr.videoId) && !seen.has(vr.videoId)) {
    const videoId = vr.videoId;
    const title = extractText(vr.title);
    if (title) {
      seen.add(videoId);
      const ownerRuns = ((vr.ownerText ?? vr.longBylineText ?? vr.shortBylineText) as Record<string, unknown> | undefined)?.runs;
      const firstOwner = Array.isArray(ownerRuns) ? (ownerRuns[0] as Record<string, unknown>) : undefined;
      const author = extractText(vr.ownerText) || extractText(vr.longBylineText) || extractText(vr.shortBylineText) || 'YouTube';
      const nav = firstOwner?.navigationEndpoint as Record<string, unknown> | undefined;
      const browse = nav?.browseEndpoint as Record<string, unknown> | undefined;
      const authorId = typeof browse?.browseId === 'string' && CHANNEL_ID_RE.test(browse.browseId) ? browse.browseId : undefined;
      const lengthText = extractText(vr.lengthText) || undefined;
      const viewsText = extractText(vr.shortViewCountText) || extractText(vr.viewCountText) || undefined;
      const publishedText = extractText(vr.publishedTimeText) || undefined;
      const badges = Array.isArray(vr.badges) ? vr.badges : [];
      const isLive = badges.some((b) => JSON.stringify(b).toLowerCase().includes('live')) || (!lengthText && /watching/i.test(viewsText ?? ''));

      const thumbList = (vr.thumbnail as Record<string, unknown> | undefined)?.thumbnails;
      const avatarList = (
        ((vr.channelThumbnailSupportedRenderers as Record<string, unknown> | undefined)?.channelThumbnailWithLinkRenderer as Record<string, unknown> | undefined)
          ?.thumbnail as Record<string, unknown> | undefined
      )?.thumbnails;
      const authorAvatar =
        Array.isArray(avatarList) && avatarList[0] && typeof (avatarList[0] as Record<string, unknown>).url === 'string'
          ? String((avatarList[0] as Record<string, unknown>).url)
          : undefined;

      out.push({
        videoId,
        title,
        author,
        authorId,
        authorAvatar,
        thumbnail: bestThumb(thumbList, videoId),
        durationText: isLive ? 'LIVE' : lengthText,
        durationSec: isLive ? undefined : parseDurationTextToSec(lengthText),
        viewsText,
        publishedText,
        isLive,
      });
    }
    return;
  }

  for (const val of Object.values(rec)) {
    extractVideoRenderers(val, out, seen, limit);
    if (out.length >= limit) return;
  }
}

async function searchYouTubeInnerTube(query: string, limit = 24): Promise<WeTubeVideo[]> {
  const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20241201.00.00',
          hl: 'en',
          gl: 'US',
        },
      },
      query,
    }),
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) throw new Error(`YouTube search HTTP ${res.status}`);
  const data = await res.json();
  const out: WeTubeVideo[] = [];
  extractVideoRenderers(data, out, new Set(), limit);
  return out;
}

async function searchFallbackInstances(query: string, limit = 20): Promise<{ videos: WeTubeVideo[]; source: string }> {
  for (const base of INVIDIOUS_INSTANCES) {
    try {
      const res = await fetch(
        `${base}/api/v1/search?q=${encodeURIComponent(query)}&type=video`,
        { signal: AbortSignal.timeout(4500) },
      );
      if (!res.ok) continue;
      const items = (await res.json()) as Array<Record<string, unknown>>;
      if (!Array.isArray(items) || items.length === 0) continue;
      const videos: WeTubeVideo[] = [];
      for (const it of items) {
        const videoId = typeof it.videoId === 'string' ? it.videoId : '';
        if (!VIDEO_ID_RE.test(videoId)) continue;
        const durationSec = typeof it.lengthSeconds === 'number' ? it.lengthSeconds : undefined;
        const views = typeof it.viewCount === 'number' ? it.viewCount : undefined;
        videos.push({
          videoId,
          title: String(it.title ?? 'Untitled'),
          author: String(it.author ?? 'YouTube'),
          authorId: typeof it.authorId === 'string' && CHANNEL_ID_RE.test(it.authorId) ? it.authorId : undefined,
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          durationSec,
          durationText: it.liveNow ? 'LIVE' : formatDurationSec(durationSec),
          views,
          viewsText: typeof it.viewCountText === 'string' ? it.viewCountText : formatViews(views),
          publishedText: typeof it.publishedText === 'string' ? it.publishedText : undefined,
          isLive: Boolean(it.liveNow),
        });
        if (videos.length >= limit) break;
      }
      if (videos.length > 0) return { videos, source: 'invidious' };
    } catch {
      // try next instance
    }
  }

  for (const base of PIPED_INSTANCES) {
    try {
      const res = await fetch(
        `${base}/search?q=${encodeURIComponent(query)}&filter=videos`,
        { signal: AbortSignal.timeout(4500) },
      );
      if (!res.ok) continue;
      const data = (await res.json()) as { items?: Array<Record<string, unknown>> };
      const items = Array.isArray(data?.items) ? data.items : [];
      const videos: WeTubeVideo[] = [];
      for (const it of items) {
        const rawUrl = typeof it.url === 'string' ? it.url : '';
        const match = rawUrl.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
        const videoId = match?.[1] ?? '';
        if (!VIDEO_ID_RE.test(videoId)) continue;
        const durationSec = typeof it.duration === 'number' && it.duration > 0 ? it.duration : undefined;
        const views = typeof it.views === 'number' && it.views >= 0 ? it.views : undefined;
        const upUrl = typeof it.uploaderUrl === 'string' ? it.uploaderUrl : '';
        const chMatch = upUrl.match(/(UC[a-zA-Z0-9_-]{20,26})/);
        videos.push({
          videoId,
          title: String(it.title ?? 'Untitled'),
          author: String(it.uploaderName ?? 'YouTube'),
          authorId: chMatch?.[1],
          authorAvatar: typeof it.uploaderAvatar === 'string' ? it.uploaderAvatar : undefined,
          thumbnail: typeof it.thumbnail === 'string' ? it.thumbnail : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          durationSec,
          durationText: durationSec ? formatDurationSec(durationSec) : undefined,
          views,
          viewsText: formatViews(views),
          publishedText: typeof it.uploadedDate === 'string' ? it.uploadedDate : undefined,
          isLive: it.duration === -1,
        });
        if (videos.length >= limit) break;
      }
      if (videos.length > 0) return { videos, source: 'piped' };
    } catch {
      // try next instance
    }
  }

  return { videos: [], source: 'none' };
}

async function runWeTubeSearch(query: string, limit = 24): Promise<{ videos: WeTubeVideo[]; source: string }> {
  try {
    const videos = await searchYouTubeInnerTube(query, limit);
    if (videos.length > 0) return { videos, source: 'youtube' };
  } catch {
    // fallback below
  }
  return searchFallbackInstances(query, limit);
}

wetubeRoutes.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim();
  const kids = c.req.query('kids') === '1';
  if (!q) {
    return c.json({ error: 'Query parameter q is required' }, 400);
  }
  const effectiveQuery = kids && !/\b(kids?|children|family friendly|pbs|bluey|sesame)\b/i.test(q)
    ? `${q} for kids family friendly`
    : q;
  const cacheKey = `wetube:search:v2:${kids ? 'kids:' : ''}${quickHash(effectiveQuery.toLowerCase())}`;
  const cached = await getCachedJson<{ videos: WeTubeVideo[]; source: string }>(c.env, cacheKey);
  if (cached) return c.json(cached);

  const rawResult = await runWeTubeSearch(effectiveQuery, 24);
  const result = {
    ...rawResult,
    videos: kids ? filterKidsVideos(rawResult.videos) : rawResult.videos,
  };
  if (result.videos.length > 0) {
    await setCachedJson(c.env, cacheKey, result, 300);
  }
  return c.json(result);
});

wetubeRoutes.get('/trending', async (c) => {
  const kids = c.req.query('kids') === '1';
  const queryMap = kids ? KIDS_TRENDING_QUERIES : TRENDING_QUERIES;
  const rawCat = (c.req.query('category') ?? 'all').toLowerCase().trim();
  const category = Object.prototype.hasOwnProperty.call(queryMap, rawCat) ? rawCat : 'all';
  const cacheKey = `wetube:trending:v2:${kids ? 'kids:' : ''}${category}`;
  const cached = await getCachedJson<{ videos: WeTubeVideo[]; category: string; source: string }>(
    c.env,
    cacheKey,
  );
  if (cached) return c.json(cached);

  const rawResult = await runWeTubeSearch(queryMap[category], 24);
  const payload = {
    ...rawResult,
    videos: kids ? filterKidsVideos(rawResult.videos) : rawResult.videos,
    category,
  };
  if (payload.videos.length > 0) {
    await setCachedJson(c.env, cacheKey, payload, 900);
  }
  return c.json(payload);
});

wetubeRoutes.get('/channel/:channelId', async (c) => {
  const channelId = c.req.param('channelId').trim();
  if (!CHANNEL_ID_RE.test(channelId)) {
    return c.json({ error: 'Invalid YouTube channel ID' }, 400);
  }
  const cacheKey = `wetube:channel:v1:${channelId}`;
  const cached = await getCachedJson<{ channelId: string; channelName: string; videos: WeTubeVideo[] }>(
    c.env,
    cacheKey,
  );
  if (cached) return c.json(cached);

  try {
    const res = await fetch(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
      {
        headers: { 'User-Agent': 'CitadelTV/1.0 (+WeTube)' },
        signal: AbortSignal.timeout(7000),
      },
    );
    if (!res.ok) return c.json({ error: `Channel feed HTTP ${res.status}`, videos: [] }, 502);
    const xml = await res.text();
    const channelNameMatch = xml.match(/<author>\s*<name>([\s\S]*?)<\/name>/);
    const channelName = channelNameMatch ? decodeXmlEntities(channelNameMatch[1].trim()) : 'Channel';

    const videos: WeTubeVideo[] = [];
    const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
    let match: RegExpExecArray | null;
    while ((match = entryRegex.exec(xml)) !== null) {
      const block = match[1];
      const idMatch = block.match(/<yt:videoId>([a-zA-Z0-9_-]{11})<\/yt:videoId>/);
      if (!idMatch) continue;
      const videoId = idMatch[1];
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
      const publishedMatch = block.match(/<published>([\s\S]*?)<\/published>/);
      const thumbMatch = block.match(/<media:thumbnail[^>]*url="([^"]+)"/);
      const viewsMatch = block.match(/<media:statistics[^>]*views="(\d+)"/);
      const descMatch = block.match(/<media:description>([\s\S]*?)<\/media:description>/);
      const views = viewsMatch ? Number(viewsMatch[1]) : undefined;

      videos.push({
        videoId,
        title: titleMatch ? decodeXmlEntities(titleMatch[1].trim()) : 'Untitled',
        author: channelName,
        authorId: channelId,
        thumbnail: thumbMatch ? decodeXmlEntities(thumbMatch[1]) : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        views,
        viewsText: formatViews(views),
        publishedText: publishedMatch ? publishedMatch[1].slice(0, 10) : undefined,
        description: descMatch ? decodeXmlEntities(descMatch[1].trim()).slice(0, 300) : undefined,
      });
      if (videos.length >= 20) break;
    }

    const payload = { channelId, channelName, videos };
    if (videos.length > 0) await setCachedJson(c.env, cacheKey, payload, 900);
    return c.json(payload);
  } catch {
    return c.json({ error: 'Could not load channel feed', videos: [] }, 502);
  }
});

async function fetchSponsorBlock(videoId: string): Promise<SponsorBlockSegment[]> {
  try {
    const categories = encodeURIComponent(
      JSON.stringify(['sponsor', 'selfpromo', 'interaction', 'intro', 'outro']),
    );
    const res = await fetch(
      `https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(videoId)}&categories=${categories}`,
      { signal: AbortSignal.timeout(2500) },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{ segment?: [number, number]; category?: string }>;
    if (!Array.isArray(data)) return [];
    return data
      .filter((s) => Array.isArray(s.segment) && s.segment.length === 2 && typeof s.category === 'string')
      .map((s) => ({
        startSec: Number(s.segment![0]),
        endSec: Number(s.segment![1]),
        category: s.category!,
      }))
      .filter((s) => Number.isFinite(s.startSec) && Number.isFinite(s.endSec) && s.endSec > s.startSec)
      .sort((a, b) => a.startSec - b.startSec);
  } catch {
    return [];
  }
}

interface InnerTubePlayerClient {
  name: string;
  userAgent: string;
  context: Record<string, unknown>;
}

const PLAYER_CLIENTS: InnerTubePlayerClient[] = [
  {
    name: 'ios',
    userAgent: 'com.google.ios.youtube/20.10.1 (iPhone16,2; U; CPU iOS 17_4 like Mac OS X)',
    context: {
      clientName: 'IOS',
      clientVersion: '20.10.1',
      deviceMake: 'Apple',
      deviceModel: 'iPhone16,2',
      osName: 'iPhone',
      osVersion: '17.4.0.21E219',
      hl: 'en',
      gl: 'US',
    },
  },
  {
    name: 'android',
    userAgent: 'com.google.android.youtube/20.10.35 (Linux; U; Android 14; en_US) gzip',
    context: {
      clientName: 'ANDROID',
      clientVersion: '20.10.35',
      osName: 'Android',
      osVersion: '14',
      platform: 'MOBILE',
      androidSdkVersion: 34,
      hl: 'en',
      gl: 'US',
    },
  },
];

async function extractInnerTubeStreams(videoId: string): Promise<{
  title?: string;
  author?: string;
  authorId?: string;
  description?: string;
  durationSec?: number;
  hlsUrl?: string;
  streams: ResolvedStream[];
}> {
  const streams: ResolvedStream[] = [];
  let hlsUrl: string | undefined;
  let title: string | undefined;
  let author: string | undefined;
  let authorId: string | undefined;
  let description: string | undefined;
  let durationSec: number | undefined;

  for (const client of PLAYER_CLIENTS) {
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': client.userAgent,
        },
        body: JSON.stringify({
          context: { client: client.context },
          videoId,
          contentCheckOk: true,
          racyCheckOk: true,
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as Record<string, unknown>;
      const details = data.videoDetails as Record<string, unknown> | undefined;
      if (details) {
        if (!title && typeof details.title === 'string') title = details.title;
        if (!author && typeof details.author === 'string') author = details.author;
        if (!authorId && typeof details.channelId === 'string') authorId = details.channelId;
        if (!description && typeof details.shortDescription === 'string') {
          description = details.shortDescription.slice(0, 1000);
        }
        if (!durationSec && details.lengthSeconds) {
          const parsed = Number(details.lengthSeconds);
          if (Number.isFinite(parsed) && parsed > 0) durationSec = parsed;
        }
      }

      const sd = data.streamingData as Record<string, unknown> | undefined;
      if (!sd) continue;

      if (typeof sd.hlsManifestUrl === 'string' && /^https?:\/\//i.test(sd.hlsManifestUrl)) {
        hlsUrl = sd.hlsManifestUrl;
        streams.push({
          id: `wt-${videoId}-hls-${client.name}`,
          addonId: 'wetube',
          addonName: `WeTube (${client.name.toUpperCase()} HLS)`,
          rawTitle: `${title ?? videoId} HLS Adaptive`,
          cleanTitle: `Adaptive HLS (Ad-Free)`,
          subtitle: 'Best for iOS, Web & MPV',
          url: hlsUrl,
          badges: { resolution: '1080p', codec: 'HLS' },
          webCompatible: true,
        });
      }

      const formats = Array.isArray(sd.formats) ? (sd.formats as Array<Record<string, unknown>>) : [];
      const sorted = [...formats].sort((a, b) => Number(b.height ?? 0) - Number(a.height ?? 0));
      for (const fmt of sorted) {
        const url = typeof fmt.url === 'string' ? fmt.url : '';
        if (!/^https?:\/\//i.test(url)) continue;
        const height = Number(fmt.height ?? 0);
        const label = typeof fmt.qualityLabel === 'string' ? fmt.qualityLabel : height ? `${height}p` : 'MP4';
        streams.push({
          id: `wt-${videoId}-mp4-${client.name}-${fmt.itag ?? height}`,
          addonId: 'wetube',
          addonName: `WeTube (${client.name.toUpperCase()} MP4)`,
          rawTitle: `${title ?? videoId} ${label}`,
          cleanTitle: `${label} Direct MP4`,
          subtitle: typeof fmt.mimeType === 'string' ? fmt.mimeType.split(';')[0] : 'video/mp4',
          url,
          badges: {
            resolution: height >= 1080 ? '1080p' : height >= 720 ? '720p' : label,
            codec: 'H.264',
          },
          webCompatible: true,
        });
      }

      if (streams.length > 0) break;
    } catch {
      // try next client
    }
  }

  return { title, author, authorId, description, durationSec, hlsUrl, streams };
}

/**
 * Resolve a YouTube video ID into direct playable media URLs for non-WeTube callers
 * (e.g. sports addons that expose replays/highlights via ytId).
 */
export async function resolveYouTubeStreamUrls(videoId: string): Promise<
  Array<{ url: string; cleanTitle: string; subtitle?: string; quality?: string; hls?: boolean }>
> {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) return [];
  const result = await extractInnerTubeStreams(videoId);
  return result.streams
    .filter((s) => typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
    .slice(0, 4)
    .map((s) => ({
      url: s.url as string,
      cleanTitle: s.cleanTitle || s.rawTitle || 'YouTube Video',
      subtitle: s.subtitle,
      quality: s.badges?.resolution,
      hls: /\.m3u8(?:\?|$)/i.test(s.url as string) || /hls/i.test(s.cleanTitle),
    }));
}

async function extractFallbackStreams(videoId: string): Promise<{
  title?: string;
  author?: string;
  authorId?: string;
  description?: string;
  durationSec?: number;
  hlsUrl?: string;
  streams: ResolvedStream[];
  related: WeTubeVideo[];
}> {
  for (const base of PIPED_INSTANCES) {
    try {
      const res = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as Record<string, unknown>;
      const streams: ResolvedStream[] = [];
      let hlsUrl: string | undefined;
      if (typeof data.hls === 'string' && /^https?:\/\//i.test(data.hls)) {
        hlsUrl = data.hls;
        streams.push({
          id: `wt-${videoId}-piped-hls`,
          addonId: 'wetube',
          addonName: 'WeTube (Piped HLS)',
          rawTitle: String(data.title ?? videoId),
          cleanTitle: 'Adaptive HLS (Ad-Free)',
          subtitle: 'Piped stream',
          url: hlsUrl,
          badges: { resolution: '1080p', codec: 'HLS' },
          webCompatible: true,
        });
      }
      const videoStreams = Array.isArray(data.videoStreams) ? (data.videoStreams as Array<Record<string, unknown>>) : [];
      for (const vs of videoStreams) {
        if (vs.videoOnly) continue;
        const url = typeof vs.url === 'string' ? vs.url : '';
        if (!/^https?:\/\//i.test(url)) continue;
        const quality = String(vs.quality ?? 'MP4');
        streams.push({
          id: `wt-${videoId}-piped-${quality}`,
          addonId: 'wetube',
          addonName: 'WeTube (Piped)',
          rawTitle: `${data.title ?? videoId} ${quality}`,
          cleanTitle: `${quality} Direct`,
          url,
          badges: { resolution: quality },
          webCompatible: true,
        });
      }
      const related: WeTubeVideo[] = [];
      if (Array.isArray(data.relatedStreams)) {
        for (const r of (data.relatedStreams as Array<Record<string, unknown>>).slice(0, 12)) {
          const rUrl = typeof r.url === 'string' ? r.url : '';
          const m = rUrl.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
          if (!m) continue;
          related.push({
            videoId: m[1],
            title: String(r.title ?? 'Untitled'),
            author: String(r.uploaderName ?? 'YouTube'),
            thumbnail: typeof r.thumbnail === 'string' ? r.thumbnail : `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg`,
            durationSec: typeof r.duration === 'number' && r.duration > 0 ? r.duration : undefined,
            durationText: typeof r.duration === 'number' && r.duration > 0 ? formatDurationSec(r.duration) : undefined,
          });
        }
      }
      if (streams.length > 0 || data.title) {
        return {
          title: typeof data.title === 'string' ? data.title : undefined,
          author: typeof data.uploader === 'string' ? data.uploader : undefined,
          authorId: typeof data.uploaderUrl === 'string' ? data.uploaderUrl.match(/(UC[a-zA-Z0-9_-]{20,26})/)?.[1] : undefined,
          description: typeof data.description === 'string' ? data.description.slice(0, 1000) : undefined,
          durationSec: typeof data.duration === 'number' ? data.duration : undefined,
          hlsUrl,
          streams,
          related,
        };
      }
    } catch {
      // try next instance
    }
  }

  for (const base of INVIDIOUS_INSTANCES) {
    try {
      const res = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as Record<string, unknown>;
      const streams: ResolvedStream[] = [];
      const hlsUrl = typeof data.hlsUrl === 'string' && /^https?:\/\//i.test(data.hlsUrl) ? data.hlsUrl : undefined;
      if (hlsUrl) {
        streams.push({
          id: `wt-${videoId}-inv-hls`,
          addonId: 'wetube',
          addonName: 'WeTube (Invidious HLS)',
          rawTitle: String(data.title ?? videoId),
          cleanTitle: 'Adaptive HLS (Ad-Free)',
          url: hlsUrl,
          badges: { resolution: '1080p', codec: 'HLS' },
          webCompatible: true,
        });
      }
      const fmts = Array.isArray(data.formatStreams) ? (data.formatStreams as Array<Record<string, unknown>>) : [];
      for (const f of fmts) {
        const url = typeof f.url === 'string' ? f.url : '';
        if (!/^https?:\/\//i.test(url)) continue;
        const quality = String(f.qualityLabel ?? f.quality ?? 'MP4');
        streams.push({
          id: `wt-${videoId}-inv-${quality}`,
          addonId: 'wetube',
          addonName: 'WeTube (Invidious)',
          rawTitle: `${data.title ?? videoId} ${quality}`,
          cleanTitle: `${quality} Direct`,
          url,
          badges: { resolution: quality },
          webCompatible: true,
        });
      }
      return {
        title: typeof data.title === 'string' ? data.title : undefined,
        author: typeof data.author === 'string' ? data.author : undefined,
        authorId: typeof data.authorId === 'string' ? data.authorId : undefined,
        description: typeof data.description === 'string' ? data.description.slice(0, 1000) : undefined,
        durationSec: typeof data.lengthSeconds === 'number' ? data.lengthSeconds : undefined,
        hlsUrl,
        streams,
        related: [],
      };
    } catch {
      // try next instance
    }
  }

  return { streams: [], related: [] };
}

wetubeRoutes.get('/stream/:videoId', async (c) => {
  const videoId = c.req.param('videoId').trim();
  const kids = c.req.query('kids') === '1';
  if (!VIDEO_ID_RE.test(videoId)) {
    return c.json({ error: 'Invalid YouTube video ID' }, 400);
  }

  const cacheKey = `wetube:stream:v2:${kids ? 'kids:' : ''}${videoId}`;
  const cached = await getCachedJson<WeTubeStreamResponse>(c.env, cacheKey);
  if (cached) return c.json(cached);

  const [sponsorSegments, innerTube] = await Promise.all([
    fetchSponsorBlock(videoId),
    extractInnerTubeStreams(videoId),
  ]);

  let meta = innerTube;
  let related: WeTubeVideo[] = [];
  if (meta.streams.length === 0) {
    const fb = await extractFallbackStreams(videoId);
    related = fb.related;
    meta = {
      title: meta.title ?? fb.title,
      author: meta.author ?? fb.author,
      authorId: meta.authorId ?? fb.authorId,
      description: meta.description ?? fb.description,
      durationSec: meta.durationSec ?? fb.durationSec,
      hlsUrl: meta.hlsUrl ?? fb.hlsUrl,
      streams: fb.streams,
    };
  }

  // Enrich missing title/author via lightweight YouTube oEmbed (always works without API keys)
  if (!meta.title || meta.title.startsWith('Video ')) {
    try {
      const oeRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
        { signal: AbortSignal.timeout(3000) },
      );
      if (oeRes.ok) {
        const oe = (await oeRes.json()) as { title?: string; author_name?: string };
        if (oe.title) meta.title = oe.title;
        if (!meta.author && oe.author_name) meta.author = oe.author_name;
      }
    } catch {
      // Non-fatal
    }
  }

  // Populate real related videos for Autoplay Next when upstream returned none
  if (related.length === 0 && (meta.author || meta.title)) {
    try {
      const relQuery = kids
        ? `${meta.author || meta.title} for kids`
        : meta.author || meta.title || '';
      const relRes = await runWeTubeSearch(relQuery, 10);
      const filtered = relRes.videos.filter((v) => v.videoId !== videoId);
      related = (kids ? filterKidsVideos(filtered) : filtered).slice(0, 8);
    } catch {
      // Non-fatal
    }
  } else if (kids && related.length > 0) {
    related = filterKidsVideos(related);
  }

  const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1&enablejsapi=1`;
  const payload: WeTubeStreamResponse = {
    videoId,
    title: meta.title ?? `Video ${videoId}`,
    author: meta.author ?? 'YouTube',
    authorId: meta.authorId,
    description: meta.description,
    durationSec: meta.durationSec,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    hlsUrl: meta.hlsUrl,
    streams: meta.streams,
    sponsorSegments,
    related,
    embedUrl,
    mode: meta.streams.length > 0 ? 'direct' : 'embed',
    note:
      meta.streams.length > 0
        ? undefined
        : 'Direct stream extraction was rate-limited upstream; playing via privacy-enhanced ad-light embed.',
  };

  await setCachedJson(c.env, cacheKey, payload, payload.mode === 'direct' ? 180 : 120);
  return c.json(payload);
});

const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,64}$/;

wetubeRoutes.get('/playlist/:playlistId', async (c) => {
  const playlistId = c.req.param('playlistId').trim();
  if (!PLAYLIST_ID_RE.test(playlistId)) {
    return c.json({ error: 'Invalid YouTube playlist ID' }, 400);
  }
  const cacheKey = `wetube:playlist:v1:${playlistId}`;
  const cached = await getCachedJson<{ playlistId: string; title: string; videos: WeTubeVideo[] }>(
    c.env,
    cacheKey,
  );
  if (cached) return c.json(cached);

  try {
    const res = await fetch(
      `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`,
      {
        headers: { 'User-Agent': 'CitadelTV/1.0 (+WeTube)' },
        signal: AbortSignal.timeout(7000),
      },
    );
    if (!res.ok) return c.json({ error: `Playlist feed HTTP ${res.status}`, videos: [] }, 502);
    const xml = await res.text();
    const titleMatch = xml.match(/<title>([\s\S]*?)<\/title>/);
    const title = titleMatch ? decodeXmlEntities(titleMatch[1].trim()) : 'YouTube Playlist';

    const videos: WeTubeVideo[] = [];
    const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
    let match: RegExpExecArray | null;
    while ((match = entryRegex.exec(xml)) !== null) {
      const block = match[1];
      const idMatch = block.match(/<yt:videoId>([a-zA-Z0-9_-]{11})<\/yt:videoId>/);
      if (!idMatch) continue;
      const videoId = idMatch[1];
      const vTitleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
      const authorMatch = block.match(/<author>\s*<name>([\s\S]*?)<\/name>/);
      const authorUriMatch = block.match(/<author>[\s\S]*?<uri>[^<]*(UC[a-zA-Z0-9_-]{20,26})<\/uri>/);
      const publishedMatch = block.match(/<published>([\s\S]*?)<\/published>/);
      const thumbMatch = block.match(/<media:thumbnail[^>]*url="([^"]+)"/);
      const viewsMatch = block.match(/<media:statistics[^>]*views="(\d+)"/);
      const descMatch = block.match(/<media:description>([\s\S]*?)<\/media:description>/);
      const views = viewsMatch ? Number(viewsMatch[1]) : undefined;

      videos.push({
        videoId,
        title: vTitleMatch ? decodeXmlEntities(vTitleMatch[1].trim()) : 'Untitled',
        author: authorMatch ? decodeXmlEntities(authorMatch[1].trim()) : 'YouTube',
        authorId: authorUriMatch?.[1],
        thumbnail: thumbMatch ? decodeXmlEntities(thumbMatch[1]) : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        views,
        viewsText: formatViews(views),
        publishedText: publishedMatch ? publishedMatch[1].slice(0, 10) : undefined,
        description: descMatch ? decodeXmlEntities(descMatch[1].trim()).slice(0, 300) : undefined,
      });
      if (videos.length >= 30) break;
    }

    const payload = { playlistId, title, videos };
    if (videos.length > 0) await setCachedJson(c.env, cacheKey, payload, 900);
    return c.json(payload);
  } catch {
    return c.json({ error: 'Could not load playlist feed', videos: [] }, 502);
  }
});
