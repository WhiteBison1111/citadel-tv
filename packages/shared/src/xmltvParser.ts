import type { EpgProgram } from './types.js';

export interface ParseXmltvOptions {
  windowStartMs?: number;
  windowEndMs?: number;
  channelIds?: Set<string>;
  channelNames?: Set<string>;
  shiftMinutes?: number;
  maxPrograms?: number;
  maxProgramsPerChannel?: number;
}

export function normalizeEpgChannelId(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  return trimmed.replace(/@.*$/, '').trim();
}

export function normalizeEpgChannelName(raw: string): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^(?:us|uk|gb|ca|au|nz|eu|int|en)\s*[:|\-–—]\s*/i, ' ')
    .replace(/\b(?:4k|2160p|uhd|fhd|hd|sd|1080p?|720p?|540p|480p|360p|50fps|60fps|hevc|h\.?264|h\.?265|geo-?blocked|not\s*24\/7)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ParsedXmltvResult {
  programsByChannel: Record<string, EpgProgram[]>;
  channelDisplayNames: Record<string, string>;
  totalPrograms: number;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeXmlEntities(input: string): string {
  if (!input.includes('&')) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity] ?? match;
  });
}

function getAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrs.match(re);
  if (!m) return undefined;
  return decodeXmlEntities((m[1] ?? m[2] ?? '').trim());
}

function extractTagText(block: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const m = block.match(re);
  if (!m) return undefined;
  const cleaned = decodeXmlEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')).trim();
  return cleaned || undefined;
}

export function parseXmltvTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  const match = trimmed.match(
    /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\s*([+-]\d{4}|Z))?$/i,
  );
  if (!match) return null;

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10) - 1;
  const day = Number.parseInt(match[3], 10);
  const hour = Number.parseInt(match[4], 10);
  const minute = Number.parseInt(match[5], 10);
  const second = match[6] ? Number.parseInt(match[6], 10) : 0;
  const tz = match[7]?.toUpperCase();

  let utcMs = Date.UTC(year, month, day, hour, minute, second);
  if (tz && tz !== 'Z') {
    const sign = tz.startsWith('-') ? -1 : 1;
    const tzHours = Number.parseInt(tz.slice(1, 3), 10);
    const tzMinutes = Number.parseInt(tz.slice(3, 5), 10);
    const offsetMs = sign * (tzHours * 60 + tzMinutes) * 60_000;
    utcMs -= offsetMs;
  }

  return Number.isFinite(utcMs) ? utcMs : null;
}

function extractAllTagTexts(block: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    const cleaned = decodeXmlEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')).trim();
    if (cleaned) out.push(cleaned);
  }
  return out;
}

export function parseXmltvEpg(
  xml: string,
  options: ParseXmltvOptions = {},
): ParsedXmltvResult {
  const now = Date.now();
  const windowStartMs = options.windowStartMs ?? now - 2 * 3_600_000;
  const windowEndMs = options.windowEndMs ?? now + 18 * 3_600_000;
  const shiftMs = (options.shiftMinutes ?? 0) * 60_000;
  const maxPrograms = options.maxPrograms ?? 25_000;
  const maxPerChannel = options.maxProgramsPerChannel;

  const hasIdFilter = Boolean(options.channelIds && options.channelIds.size > 0);
  const hasNameFilter = Boolean(options.channelNames && options.channelNames.size > 0);
  const wantedExactIds = new Set<string>();
  const wantedBaseIds = new Set<string>();
  if (hasIdFilter && options.channelIds) {
    for (const id of options.channelIds) {
      const lower = id.trim().toLowerCase();
      if (!lower) continue;
      wantedExactIds.add(lower);
      const base = normalizeEpgChannelId(lower);
      if (base) wantedBaseIds.add(base);
    }
  }
  const wantedExactNames = new Set<string>();
  const wantedNormNames = new Set<string>();
  if (hasNameFilter && options.channelNames) {
    for (const n of options.channelNames) {
      const lower = n.trim().toLowerCase();
      if (!lower) continue;
      wantedExactNames.add(lower);
      const norm = normalizeEpgChannelName(lower);
      if (norm) wantedNormNames.add(norm);
    }
  }

  const channelDisplayNames: Record<string, string> = {};
  const programsByChannel: Record<string, EpgProgram[]> = {};
  let totalPrograms = 0;

  const allowedByDisplayIds = new Set<string>();

  // Extract <channel id="..."> display names (all <display-name> tags per channel)
  const channelRegex = /<channel\b([^>]*)>([\s\S]*?)<\/channel>/gi;
  let chMatch: RegExpExecArray | null;
  while ((chMatch = channelRegex.exec(xml)) !== null) {
    const id = getAttr(chMatch[1], 'id');
    if (!id) continue;
    const idLower = id.toLowerCase();
    const displayNames = extractAllTagTexts(chMatch[2], 'display-name');
    for (const displayName of displayNames) {
      const key = displayName.toLowerCase();
      if (!channelDisplayNames[key]) {
        channelDisplayNames[key] = id;
      }
      const normKey = normalizeEpgChannelName(displayName);
      if (normKey && !channelDisplayNames[normKey]) {
        channelDisplayNames[normKey] = id;
      }
      if (hasNameFilter && (wantedExactNames.has(key) || (normKey && wantedNormNames.has(normKey)))) {
        allowedByDisplayIds.add(idLower);
        const base = normalizeEpgChannelId(idLower);
        if (base) allowedByDisplayIds.add(base);
      }
    }
  }

  const useFilter = hasIdFilter || hasNameFilter;

  // Extract <programme ...> entries within the requested time window
  const progRegex = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = progRegex.exec(xml)) !== null) {
    if (totalPrograms >= maxPrograms) break;
    const attrs = pMatch[1];
    const channelId = getAttr(attrs, 'channel');
    if (!channelId) continue;
    if (useFilter) {
      const chLower = channelId.toLowerCase();
      const chBase = normalizeEpgChannelId(chLower);
      const matched =
        wantedExactIds.has(chLower) ||
        (chBase.length > 0 && wantedBaseIds.has(chBase)) ||
        allowedByDisplayIds.has(chLower) ||
        (chBase.length > 0 && allowedByDisplayIds.has(chBase));
      if (!matched) continue;
    }

    const existingList = programsByChannel[channelId];
    if (maxPerChannel && existingList && existingList.length >= maxPerChannel) continue;

    const rawStart = getAttr(attrs, 'start');
    const rawStop = getAttr(attrs, 'stop');
    if (!rawStart) continue;
    const parsedStart = parseXmltvTimestamp(rawStart);
    if (parsedStart === null) continue;
    const startMs = parsedStart + shiftMs;
    const parsedStop = rawStop ? parseXmltvTimestamp(rawStop) : null;
    const endMs = parsedStop !== null ? parsedStop + shiftMs : startMs + 3_600_000;

    if (endMs <= windowStartMs || startMs >= windowEndMs) continue;

    const body = pMatch[2];
    const title = extractTagText(body, 'title');
    if (!title) continue;

    const description = extractTagText(body, 'desc');
    const category = extractTagText(body, 'category');
    const iconMatch = body.match(/<icon\b([^>]*)\/?>/i);
    const icon = iconMatch ? getAttr(iconMatch[1], 'src') : undefined;

    const list = existingList ?? (programsByChannel[channelId] = []);
    list.push({
      channelId,
      title,
      description,
      category,
      startMs,
      endMs: endMs > startMs ? endMs : startMs + 1_800_000,
      icon,
    });
    totalPrograms++;
  }

  for (const list of Object.values(programsByChannel)) {
    list.sort((a, b) => a.startMs - b.startMs);
  }

  return { programsByChannel, channelDisplayNames, totalPrograms };
}
