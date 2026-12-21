import type { EpgProgram } from './types.js';

export interface ParseXmltvOptions {
  windowStartMs?: number;
  windowEndMs?: number;
  channelIds?: Set<string>;
  shiftMinutes?: number;
  maxPrograms?: number;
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
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match;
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

export function parseXmltvEpg(
  xml: string,
  options: ParseXmltvOptions = {},
): ParsedXmltvResult {
  const now = Date.now();
  const windowStartMs = options.windowStartMs ?? now - 2 * 3_600_000;
  const windowEndMs = options.windowEndMs ?? now + 18 * 3_600_000;
  const shiftMs = (options.shiftMinutes ?? 0) * 60_000;
  const maxPrograms = options.maxPrograms ?? 3000;
  const filterSet =
    options.channelIds && options.channelIds.size > 0
      ? new Set(Array.from(options.channelIds, (id) => id.trim().toLowerCase()))
      : null;

  const channelDisplayNames: Record<string, string> = {};
  const programsByChannel: Record<string, EpgProgram[]> = {};
  let totalPrograms = 0;

  // Extract <channel id="..."> display names
  const channelRegex = /<channel\b([^>]*)>([\s\S]*?)<\/channel>/gi;
  let chMatch: RegExpExecArray | null;
  while ((chMatch = channelRegex.exec(xml)) !== null) {
    const id = getAttr(chMatch[1], 'id');
    if (!id) continue;
    const displayName = extractTagText(chMatch[2], 'display-name');
    if (displayName) {
      const key = displayName.toLowerCase();
      if (!channelDisplayNames[key]) {
        channelDisplayNames[key] = id;
      }
    }
  }

  // Extract <programme ...> entries within the requested time window
  const progRegex = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = progRegex.exec(xml)) !== null) {
    if (totalPrograms >= maxPrograms) break;
    const attrs = pMatch[1];
    const channelId = getAttr(attrs, 'channel');
    if (!channelId) continue;
    if (filterSet && !filterSet.has(channelId.toLowerCase())) continue;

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

    const list = programsByChannel[channelId] ?? (programsByChannel[channelId] = []);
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
