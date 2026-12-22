import { DEFAULT_TITLE_OPTIMIZER_CONFIG, optimizeTitle } from './titleOptimizer.js';
import { isBlockedDrmOrDashStream, isDrmDirectiveLine } from './streamFilters.js';
import type { M3UChannel, TitleOptimizerConfig } from './types.js';

function extractAttr(line: string, attr: string): string | undefined {
  const regex = new RegExp(`${attr}=(?:"([^"]*)"|'([^']*)'|([^\\s,]*))`, 'i');
  const match = line.match(regex);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() || undefined : undefined;
}

export function extractM3uHeaderEpgUrls(content: string): string[] {
  const firstLineEnd = content.indexOf('\n');
  const header = firstLineEnd >= 0 ? content.slice(0, Math.min(firstLineEnd, 4096)) : content.slice(0, 4096);
  if (!header.trimStart().startsWith('#EXTM3U')) return [];
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const attr of ['url-tvg', 'x-tvg-url']) {
    const raw = extractAttr(header, attr);
    if (!raw) continue;
    for (const part of raw.split(/[,\s]+/)) {
      const cleaned = part.trim();
      if (!/^https?:\/\//i.test(cleaned)) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      urls.push(cleaned);
    }
  }
  return urls;
}

export function buildXtreamM3uUrl(
  serverUrl: string,
  username: string,
  password: string,
  output: 'm3u8' | 'ts' = 'm3u8',
): string {
  const normalizedBase = serverUrl.trim().replace(/\/+$/, '');
  const params = new URLSearchParams({
    username: username.trim(),
    password: password.trim(),
    type: 'm3u_plus',
    output,
  });
  return `${normalizedBase}/get.php?${params.toString()}`;
}

export function buildXtreamEpgUrl(
  serverUrl: string,
  username: string,
  password: string,
): string {
  const normalizedBase = serverUrl.trim().replace(/\/+$/, '');
  const params = new URLSearchParams({
    username: username.trim(),
    password: password.trim(),
  });
  return `${normalizedBase}/xmltv.php?${params.toString()}`;
}

export function buildXtreamPlayerApiUrl(
  serverUrl: string,
  username: string,
  password: string,
  action: string,
  extra?: Record<string, string>,
): string {
  const normalizedBase = serverUrl.trim().replace(/\/+$/, '');
  const params = new URLSearchParams({
    username: username.trim(),
    password: password.trim(),
    action,
    ...(extra ?? {}),
  });
  return `${normalizedBase}/player_api.php?${params.toString()}`;
}

function sanitizeExtension(ext?: string): string {
  const clean = (ext ?? 'mp4').trim().replace(/^\.+/, '').replace(/[^a-z0-9]/gi, '');
  return clean || 'mp4';
}

export function buildXtreamVodStreamUrl(
  serverUrl: string,
  username: string,
  password: string,
  streamId: string,
  ext = 'mp4',
): string {
  const normalizedBase = serverUrl.trim().replace(/\/+$/, '');
  return `${normalizedBase}/movie/${encodeURIComponent(username.trim())}/${encodeURIComponent(password.trim())}/${encodeURIComponent(streamId.trim())}.${sanitizeExtension(ext)}`;
}

export function buildXtreamSeriesStreamUrl(
  serverUrl: string,
  username: string,
  password: string,
  episodeId: string,
  ext = 'mp4',
): string {
  const normalizedBase = serverUrl.trim().replace(/\/+$/, '');
  return `${normalizedBase}/series/${encodeURIComponent(username.trim())}/${encodeURIComponent(password.trim())}/${encodeURIComponent(episodeId.trim())}.${sanitizeExtension(ext)}`;
}

export function parseM3U(
  content: string,
  sourceId: string,
  priority: 'byo' | 'fallback',
  optimizerConfig: TitleOptimizerConfig = DEFAULT_TITLE_OPTIMIZER_CONFIG,
): M3UChannel[] {
  const lines = content.split(/\r?\n/);
  const channels: M3UChannel[] = [];

  let currentMeta: {
    name: string;
    logo?: string;
    groupTitle?: string;
    tvgId?: string;
    tvgName?: string;
    channelNumber?: number;
    catchupDays?: number;
    catchupSource?: string;
  } | null = null;
  let drmDirective = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const commaIdx = line.lastIndexOf(',');
      const rawName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      const tvgName = extractAttr(line, 'tvg-name');
      const name = rawName || tvgName || 'Unknown Channel';
      const rawChno = extractAttr(line, 'tvg-chno');
      const parsedChno = rawChno ? Number.parseInt(rawChno, 10) : NaN;
      const rawCatchupDays = extractAttr(line, 'catchup-days');
      const parsedCatchupDays = rawCatchupDays ? Number.parseInt(rawCatchupDays, 10) : NaN;
      currentMeta = {
        name,
        logo: extractAttr(line, 'tvg-logo'),
        groupTitle: extractAttr(line, 'group-title'),
        tvgId: extractAttr(line, 'tvg-id'),
        tvgName,
        channelNumber: Number.isFinite(parsedChno) && parsedChno > 0 ? parsedChno : undefined,
        catchupDays:
          Number.isFinite(parsedCatchupDays) && parsedCatchupDays > 0
            ? parsedCatchupDays
            : undefined,
        catchupSource: extractAttr(line, 'catchup-source'),
      };
      drmDirective = false;
      continue;
    }

    if (line.startsWith('#')) {
      if (currentMeta && isDrmDirectiveLine(line)) drmDirective = true;
      continue;
    }

    if (/^https?:\/\//i.test(line)) {
      const rawName = currentMeta?.name ?? 'Live Stream';
      if (
        drmDirective ||
        isBlockedDrmOrDashStream({
          url: line,
          name: rawName,
          description: currentMeta?.groupTitle,
        })
      ) {
        currentMeta = null;
        drmDirective = false;
        continue;
      }
      const optimized = optimizeTitle(rawName, optimizerConfig);
      channels.push({
        id: `${sourceId}-${channels.length + 1}`,
        sourceId,
        priority,
        name: rawName,
        cleanName: optimized.cleanTitle,
        logo: currentMeta?.logo,
        groupTitle: currentMeta?.groupTitle,
        tvgId: currentMeta?.tvgId,
        tvgName: currentMeta?.tvgName,
        channelNumber: currentMeta?.channelNumber,
        catchupDays: currentMeta?.catchupDays,
        catchupSource: currentMeta?.catchupSource,
        url: line,
        badges: optimized.extractedBadges,
      });
      currentMeta = null;
    }
  }

  return channels;
}
