import { Hono } from 'hono';
import type { WorkerEnv } from '../env.js';

export const proxyRoutes = new Hono<{ Bindings: WorkerEnv }>();

function isBlockedIpv4Octets(octets: number[]): boolean {
  if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return true;
  }
  const [a, b, c] = octets;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isBlockedIpv6(host: string): boolean {
  const addr = host.replace(/^\[|\]$/g, '').toLowerCase().split('%')[0];
  if (!addr.includes(':')) return false;

  const dottedTail = addr.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (dottedTail) {
    const octets = dottedTail[1].split('.').map(Number);
    if (addr.startsWith('::ffff:') || addr.startsWith('::')) return isBlockedIpv4Octets(octets);
  }

  const halves = addr.split('::');
  if (halves.length > 2) return true;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (missing < 0 || (halves.length === 1 && head.length !== 8)) return true;
  const groups = [...head, ...Array<string>(missing).fill('0'), ...tail];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return true;

  const nums = groups.map((g) => parseInt(g, 16));
  const [first, second] = nums;
  const embeddedTail = (): number[] => [
    nums[6] >> 8,
    nums[6] & 0xff,
    nums[7] >> 8,
    nums[7] & 0xff,
  ];

  if (nums.every((n) => n === 0)) return true; // ::
  if (nums.slice(0, 7).every((n) => n === 0) && nums[7] === 1) return true; // ::1
  if ((first & 0xfe00) === 0xfc00) return true; // Unique local fc00::/7
  if ((first & 0xffc0) === 0xfe80) return true; // Link-local fe80::/10
  if ((first & 0xff00) === 0xff00) return true; // Multicast
  if (first === 0x2001 && second === 0x0db8) return true; // Documentation
  if (first === 0x2001 && second === 0x0000) return true; // Teredo 2001::/32
  if (first === 0x0100 && nums.slice(1, 4).every((n) => n === 0)) return true; // Discard 100::/64
  if (first === 0x2002) {
    // 6to4 2002::/16 embeds IPv4 in groups 1..2
    if (isBlockedIpv4Octets([nums[1] >> 8, nums[1] & 0xff, nums[2] >> 8, nums[2] & 0xff])) return true;
  }
  if (nums.slice(0, 5).every((n) => n === 0) && nums[5] === 0xffff) {
    if (isBlockedIpv4Octets(embeddedTail())) return true; // IPv4-mapped ::ffff:0:0/96
  }
  if (nums.slice(0, 4).every((n) => n === 0) && nums[4] === 0xffff && nums[5] === 0) {
    if (isBlockedIpv4Octets(embeddedTail())) return true; // IPv4-translated ::ffff:0:0:0/96
  }
  if (nums.slice(0, 6).every((n) => n === 0) && (nums[6] !== 0 || nums[7] > 1)) {
    if (isBlockedIpv4Octets(embeddedTail())) return true; // IPv4-compatible ::/96
  }
  if (first === 0x0064 && second === 0xff9b && (nums[2] === 0 || nums[2] === 1)) {
    if (nums[2] === 1 || nums.slice(2, 6).every((n) => n === 0)) {
      if (isBlockedIpv4Octets(embeddedTail())) return true; // NAT64 64:ff9b::/96 & 64:ff9b:1::/48
    }
  }
  return false;
}

export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }

    const host = parsed.hostname.toLowerCase();
    // Strip brackets and trailing DNS root dots (e.g. "localhost.", "metadata.google.internal.")
    const bareHost = host.replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (
      !bareHost ||
      bareHost === 'localhost' ||
      bareHost === 'metadata' ||
      bareHost === 'instance-data' ||
      bareHost.endsWith('.local') ||
      bareHost.endsWith('.internal') ||
      bareHost.endsWith('.localhost') ||
      bareHost.endsWith('.home.arpa')
    ) {
      return false;
    }

    if (bareHost.includes(':')) {
      return !isBlockedIpv6(host);
    }

    const ipv4Match = bareHost.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      const octets = ipv4Match.slice(1).map(Number);
      return !isBlockedIpv4Octets(octets);
    }

    return true;
  } catch {
    return false;
  }
}

export interface SafeFetchResult {
  response: Response;
  finalUrl: string;
}

/**
 * Fetch an external URL while validating every redirect hop before it is requested.
 * Workers' default `redirect: "follow"` would contact the redirect target before we can inspect it.
 */
export async function fetchSafeExternal(
  rawUrl: string,
  init: RequestInit = {},
  maxRedirects = 5,
): Promise<SafeFetchResult> {
  let currentUrl = rawUrl;
  for (let redirects = 0; redirects <= maxRedirects; redirects++) {
    if (!isSafeExternalUrl(currentUrl)) {
      throw new Error('Blocked unsafe external URL');
    }
    const response = await fetch(currentUrl, { ...init, redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return { response, finalUrl: currentUrl };
      try {
        await response.body?.cancel();
      } catch {
        // ignore body cancel error
      }
      if (redirects === maxRedirects) {
        throw new Error('Too many redirects');
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return { response, finalUrl: currentUrl };
  }
  throw new Error('Too many redirects');
}

export async function readBoundedBytes(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!body) return new Uint8Array(new ArrayBuffer(0));
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Upstream payload exceeds ${maxBytes} byte limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function rewriteHlsPlaylist(
  playlistText: string,
  baseUrl: string,
  proxyEndpointBase: string,
): string {
  const wrapProxy = (target: string): string | null => {
    try {
      const resolved = new URL(target, baseUrl).toString();
      if (!isSafeExternalUrl(resolved)) return null;
      return `${proxyEndpointBase}?url=${encodeURIComponent(resolved)}`;
    } catch {
      return null;
    }
  };

  return playlistText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      // Rewrite URI="..." inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, etc.
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
          const proxied = wrapProxy(uri);
          return proxied ? `URI="${proxied}"` : 'URI=""';
        });
      }

      const proxied = wrapProxy(trimmed);
      return proxied ?? '# blocked-unsafe-uri';
    })
    .join('\n');
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

proxyRoutes.options('/', (c) => {
  return c.body(null, 204, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, If-Range, Cache-Control, Pragma, Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
  });
});

proxyRoutes.options('/resolve', (c) => {
  return c.body(null, 204, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
  });
});

function sniffContainerContentType(bytes: Uint8Array, rawContentType: string, targetUrl: string): string {
  const lowerCt = (rawContentType || '').trim().toLowerCase();
  const isGeneric = !lowerCt || lowerCt === 'application/octet-stream' || lowerCt === 'binary/octet-stream';

  if (bytes.length >= 4) {
    // EBML magic (MKV / WebM)
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
      if (!lowerCt.includes('webm')) return 'video/x-matroska';
    }
    // ISO BMFF `ftyp` at offset 4..7 (MP4 / M4V / MOV)
    if (
      bytes.length >= 8 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    ) {
      return 'video/mp4';
    }
    // HLS playlist magic `#EXTM3U`
    if (
      bytes.length >= 7 &&
      bytes[0] === 0x23 &&
      bytes[1] === 0x45 &&
      bytes[2] === 0x58 &&
      bytes[3] === 0x54 &&
      bytes[4] === 0x4d &&
      bytes[5] === 0x33 &&
      bytes[6] === 0x55
    ) {
      return 'application/vnd.apple.mpegurl';
    }
  }

  if (isGeneric) {
    if (/\.(mp4|m4v|mov)(\?|$)/i.test(targetUrl)) return 'video/mp4';
    if (/\.mkv(\?|$)/i.test(targetUrl)) return 'video/x-matroska';
  }
  return rawContentType || 'application/octet-stream';
}

proxyRoutes.get('/resolve', async (c) => {
  const targetUrl = c.req.query('url');
  if (!targetUrl || !isSafeExternalUrl(targetUrl)) {
    return c.json({ error: 'Invalid or blocked target URL' }, 403);
  }

  try {
    const upstreamResult = await fetchSafeExternal(targetUrl, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_UA,
        Range: 'bytes=0-15',
      },
      signal: AbortSignal.timeout(10000),
    });
    const upstream = upstreamResult.response;
    const resolvedUrl = upstreamResult.finalUrl;

    let headBytes = new Uint8Array(0);
    try {
      const reader = upstream.body?.getReader();
      if (reader) {
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (total < 16) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const take = Math.min(value.byteLength, 16 - total);
          chunks.push(value.subarray(0, take));
          total += take;
        }
        await reader.cancel().catch(() => {});
        headBytes = new Uint8Array(total);
        let offset = 0;
        for (const ch of chunks) {
          headBytes.set(ch, offset);
          offset += ch.byteLength;
        }
      }
    } catch {
      // ignore sniff read errors
    }

    const acao = (upstream.headers.get('access-control-allow-origin') || '').trim();
    const hasGetCors = acao === '*' || acao.length > 0;
    let corsAllowed = false;
    if (hasGetCors && isSafeExternalUrl(resolvedUrl)) {
      try {
        const optRes = await fetch(resolvedUrl, {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://citadel.invalid',
            'Access-Control-Request-Method': 'GET',
            'Access-Control-Request-Headers': 'range',
            'User-Agent': BROWSER_UA,
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(3000),
        });
        const optAcao = (optRes.headers.get('access-control-allow-origin') || '').trim();
        const optAllowHeaders = (optRes.headers.get('access-control-allow-headers') || '').toLowerCase();
        const allowsRange =
          optAllowHeaders === '*' ||
          optAllowHeaders.split(',').some((h) => {
            const name = h.trim();
            return name === '*' || name === 'range';
          });
        corsAllowed = optRes.ok && Boolean(optAcao) && allowsRange;
        try {
          await optRes.body?.cancel();
        } catch {
          // ignore
        }
      } catch {
        corsAllowed = false;
      }
    }

    const rawContentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const contentType = sniffContainerContentType(headBytes, rawContentType, resolvedUrl);
    const acceptRanges =
      upstream.headers.get('accept-ranges') || (upstream.status === 206 ? 'bytes' : '');

    return c.json(
      {
        ok: upstream.ok || upstream.status === 206,
        status: upstream.status,
        resolvedUrl,
        corsAllowed,
        contentType,
        acceptRanges,
      },
      200,
      {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    const blocked = message.includes('Blocked unsafe external URL') || message.includes('Too many redirects');
    return c.json(
      { error: blocked ? 'Redirect target blocked' : 'Upstream resolve error', detail: message },
      blocked ? 403 : 502,
      {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      },
    );
  }
});

proxyRoutes.on(['GET', 'HEAD'], '/', async (c) => {
  const targetUrl = c.req.query('url');
  if (!targetUrl || !isSafeExternalUrl(targetUrl)) {
    return c.json({ error: 'Invalid or blocked target URL' }, 403);
  }

  const upstreamHeaders = new Headers();
  const range = c.req.header('Range');
  if (range) upstreamHeaders.set('Range', range);
  const ifRange = c.req.header('If-Range');
  if (ifRange) upstreamHeaders.set('If-Range', ifRange);
  upstreamHeaders.set('User-Agent', BROWSER_UA);

  try {
    const upstreamResult = await fetchSafeExternal(targetUrl, {
      method: c.req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: upstreamHeaders,
    });
    const upstream = upstreamResult.response;
    const upstreamUrl = upstreamResult.finalUrl;

    const rawContentType = (upstream.headers.get('content-type') ?? '').trim();
    const targetPath = (() => {
      try {
        return new URL(targetUrl).pathname.toLowerCase();
      } catch {
        return '';
      }
    })();
    const finalPath = (() => {
      try {
        return new URL(upstreamUrl).pathname.toLowerCase();
      } catch {
        return '';
      }
    })();
    const isHls =
      targetPath.endsWith('.m3u8') ||
      finalPath.endsWith('.m3u8') ||
      rawContentType.toLowerCase().includes('mpegurl') ||
      rawContentType.toLowerCase().includes('x-mpegurl');

    const looksLikeMp4 = /\.(mp4|m4v|mov)(\?|$)/i.test(upstreamUrl) || /\.(mp4|m4v|mov)(\?|$)/i.test(targetUrl);
    const looksLikeMkv = /\.mkv(\?|$)/i.test(upstreamUrl) || /\.mkv(\?|$)/i.test(targetUrl);
    const contentType =
      !isHls && (!rawContentType || /^(?:application|binary)\/octet-stream$/i.test(rawContentType))
        ? looksLikeMp4
          ? 'video/mp4'
          : looksLikeMkv
            ? 'video/x-matroska'
            : rawContentType || 'application/octet-stream'
        : rawContentType || 'application/octet-stream';

    const responseHeaders = new Headers();
    responseHeaders.set('Access-Control-Allow-Origin', '*');
    responseHeaders.set(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Accept-Ranges, Content-Type',
    );
    responseHeaders.set('Content-Type', isHls ? 'application/vnd.apple.mpegurl; charset=utf-8' : contentType);

    if (isHls && c.req.method !== 'HEAD') {
      const playlistBytes = await readBoundedBytes(upstream.body, 4 * 1024 * 1024);
      const text = new TextDecoder('utf-8', { fatal: false }).decode(playlistBytes);
      const requestUrl = new URL(c.req.url);
      const proxyEndpointBase = `${requestUrl.origin}/api/proxy`;
      const rewritten = rewriteHlsPlaylist(text, upstreamUrl, proxyEndpointBase);
      return new Response(rewritten, {
        status: upstream.status,
        headers: responseHeaders,
      });
    }

    for (const h of ['content-length', 'content-range', 'accept-ranges', 'cache-control']) {
      const val = upstream.headers.get(h);
      if (val) responseHeaders.set(h, val);
    }
    if (
      !responseHeaders.has('accept-ranges') &&
      (upstream.status === 206 || (upstream.status === 200 && responseHeaders.has('content-length')))
    ) {
      responseHeaders.set('accept-ranges', 'bytes');
    }

    if (c.req.method === 'HEAD') {
      try {
        await upstream.body?.cancel();
      } catch {
        // ignore cancel error
      }
      return new Response(null, {
        status: upstream.status,
        headers: responseHeaders,
      });
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    const blocked = message.includes('Blocked unsafe external URL') || message.includes('Too many redirects');
    return c.json(
      { error: blocked ? 'Redirect target blocked' : 'Upstream proxy error', detail: message },
      blocked ? 403 : 502,
    );
  }
});

function formatVttTimestamp(msTotal: number): string {
  const clamped = Math.max(0, Math.round(msTotal));
  const hrs = Math.floor(clamped / 3600000);
  const mins = Math.floor((clamped % 3600000) / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const ms = clamped % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function parseAssTimeToMs(raw: string): number | null {
  const m = raw.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const fracRaw = m[4];
  const ms =
    fracRaw.length === 1
      ? Number(fracRaw) * 100
      : fracRaw.length === 2
        ? Number(fracRaw) * 10
        : Number(fracRaw);
  return h * 3600000 + min * 60000 + sec * 1000 + ms;
}

function assToWebVtt(clean: string): string {
  const cues: string[] = [];
  let inEvents = false;
  let startIdx = 1;
  let endIdx = 2;
  let textIdx = 9;
  let formatCols = 10;

  for (const rawLine of clean.split('\n')) {
    const line = rawLine.trim();
    if (line.startsWith('[') && line.endsWith(']')) {
      inEvents = line.toLowerCase() === '[events]';
      continue;
    }
    if (!inEvents && !/^Dialogue:/i.test(line)) continue;
    if (/^Format:/i.test(line)) {
      const cols = line
        .slice(line.indexOf(':') + 1)
        .split(',')
        .map((c) => c.trim().toLowerCase());
      formatCols = Math.max(3, cols.length);
      const sIdx = cols.indexOf('start');
      const eIdx = cols.indexOf('end');
      const tIdx = cols.indexOf('text');
      if (sIdx >= 0) startIdx = sIdx;
      if (eIdx >= 0) endIdx = eIdx;
      if (tIdx >= 0) textIdx = tIdx;
      continue;
    }
    if (!/^Dialogue:/i.test(line)) continue;
    const payload = line.slice(line.indexOf(':') + 1).trimStart();
    const parts: string[] = [];
    let rest = payload;
    for (let i = 0; i < formatCols - 1; i++) {
      const comma = rest.indexOf(',');
      if (comma < 0) break;
      parts.push(rest.slice(0, comma));
      rest = rest.slice(comma + 1);
    }
    parts.push(rest);
    if (parts.length <= Math.max(startIdx, endIdx, textIdx)) continue;
    const startMs = parseAssTimeToMs(parts[startIdx]);
    const endMs = parseAssTimeToMs(parts[endIdx]);
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    const rawText = parts[textIdx];
    // Skip ASS vector drawing cues (e.g. {\p1}m 0 0 l 100 0...)
    if (/\{\\[^}]*\\p[1-9]\b|^\{\\p[1-9]\b/i.test(rawText)) continue;
    const cleaned = rawText
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N|\\n/g, '\n')
      .replace(/\\h/g, ' ')
      .trim();
    if (!cleaned) continue;
    cues.push(`${formatVttTimestamp(startMs)} --> ${formatVttTimestamp(endMs)}\n${cleaned}`);
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

export function srtToWebVtt(rawText: string, offsetSec = 0): string {
  const clean = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const safeOffsetMs = Math.max(-10000, Math.min(10000, Math.round((offsetSec || 0) * 1000)));
  const isAss = /^\[Script Info\]/i.test(clean) || /^Dialogue:\s*\d+,/m.test(clean);
  const normalized = /^WEBVTT/i.test(clean)
    ? clean
    : isAss
      ? assToWebVtt(clean)
      : (() => {
          const lines = clean.split('\n').map((line) =>
            line.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2'),
          );
          const converted = lines.filter((line, idx) => {
            if (/^\d+$/.test(line.trim())) {
              const next = lines[idx + 1] ?? '';
              if (/\d{2}:\d{2}:\d{2}\.\d{3}\s*-->/.test(next)) return false;
            }
            return true;
          });
          return `WEBVTT\n\n${converted.join('\n')}\n`;
        })();

  if (safeOffsetMs === 0) return normalized;

  return normalized.replace(
    /(\d{2}):(\d{2}):(\d{2})\.(\d{3})/g,
    (_m, hh: string, mm: string, ss: string, mmm: string) => {
      const totalMs =
        Number(hh) * 3600000 + Number(mm) * 60000 + Number(ss) * 1000 + Number(mmm) + safeOffsetMs;
      return formatVttTimestamp(totalMs);
    },
  );
}

async function extractSubtitleFromZipBytes(zipBytes: Uint8Array): Promise<Uint8Array<ArrayBuffer> | null> {
  // Parse ZIP local file headers (PK\x03\x04) for stored (0) or deflate (8) subtitle entries.
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  let offset = 0;
  let fallback: Uint8Array<ArrayBuffer> | null = null;
  let entriesChecked = 0;
  while (offset + 30 <= zipBytes.byteLength && entriesChecked < 32) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    entriesChecked++;
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const dataStart = offset + 30 + nameLen + extraLen;
    if ((flags & 0x08) !== 0 || compSize === 0 || dataStart + compSize > zipBytes.byteLength) {
      break;
    }
    const name = new TextDecoder('utf-8', { fatal: false })
      .decode(zipBytes.subarray(offset + 30, offset + 30 + nameLen))
      .toLowerCase();
    const rawEntry = zipBytes.slice(dataStart, dataStart + compSize);
    offset = dataStart + compSize;

    if (name.endsWith('/')) continue;
    let extracted: Uint8Array<ArrayBuffer> | null = null;
    if (method === 0) {
      extracted = rawEntry;
    } else if (method === 8) {
      try {
        const stream = new Response(rawEntry).body?.pipeThrough(new DecompressionStream('deflate-raw'));
        if (stream) {
          extracted = await readBoundedBytes(stream, 8 * 1024 * 1024);
        }
      } catch {
        extracted = null;
      }
    }
    if (extracted && extracted.length > 0) {
      if (/\.(?:srt|vtt|ass|ssa)$/i.test(name)) return extracted;
      if (!fallback) fallback = extracted;
    }
  }
  return fallback;
}

function decodeSubtitleTextBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le', { fatal: false }).decode(bytes.subarray(2));
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be', { fatal: false }).decode(bytes.subarray(2));
    }
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

proxyRoutes.get('/vtt', async (c) => {
  const targetUrl = c.req.query('url');
  if (!targetUrl || !isSafeExternalUrl(targetUrl)) {
    return c.json({ error: 'Invalid or blocked subtitle URL' }, 403);
  }
  const offsetRaw = Number(c.req.query('offset') ?? '0');
  const offsetSec = Number.isFinite(offsetRaw) ? offsetRaw : 0;

  try {
    const { response: res } = await fetchSafeExternal(targetUrl, {
      headers: {
        'User-Agent': 'Stremio/4.4 CitadelTV/1.0',
        Accept: 'text/vtt, text/plain, application/x-subrip, application/gzip, */*',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return c.json({ error: `Subtitle upstream HTTP ${res.status}` }, 502);
    let bytes = await readBoundedBytes(res.body, 4 * 1024 * 1024);
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      const stream = new Response(bytes).body?.pipeThrough(new DecompressionStream('gzip'));
      if (!stream) return c.json({ error: 'Gzip decompression unavailable' }, 502);
      bytes = await readBoundedBytes(stream, 8 * 1024 * 1024);
    } else if (
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      bytes[2] === 0x03 &&
      bytes[3] === 0x04
    ) {
      const extracted = await extractSubtitleFromZipBytes(bytes);
      if (!extracted) return c.json({ error: 'Subtitle ZIP extraction failed' }, 502);
      bytes = extracted;
    }
    if (bytes.length >= 3 && bytes[0] === 0x50 && bytes[1] === 0x47 && bytes[2] === 0x00) {
      return c.json({ error: 'Binary bitmap subtitles are unsupported' }, 415);
    }
    const text = decodeSubtitleTextBytes(bytes);
    const headLower = text.replace(/^\uFEFF/, '').trimStart().slice(0, 120).toLowerCase();
    if (headLower.startsWith('<!doctype') || headLower.startsWith('<html')) {
      return c.json({ error: 'Upstream returned HTML instead of subtitles' }, 502);
    }
    const vtt = srtToWebVtt(text, offsetSec);
    return new Response(vtt, {
      status: 200,
      headers: {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Subtitle proxy failed';
    const blocked = message.includes('Blocked unsafe external URL') || message.includes('Too many redirects');
    return c.json(
      { error: blocked ? 'Redirect target blocked' : message },
      blocked ? 403 : 502,
    );
  }
});
