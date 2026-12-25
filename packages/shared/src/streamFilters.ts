/**
 * Filters for streams that Citadel TV cannot play (or should not list):
 * - MPEG-DASH manifests (`.mpd`)
 * - ClearKey / Widevine / PlayReady / FairPlay DRM-encrypted streams
 * - Streams labelled as locked to another player (e.g. "Plays only in Nebula Player")
 */

const DRM_OR_PLAYER_LOCK_RE =
  /(clear\s*key|clearkey|widevine|playready|fairplay|nebula\s*player|plays?\s+only\s+in\s+(?:the\s+)?nebula|(?:^|[\s(\[·|])dash(?:$|[\s)\]·|]))/i;

const DASH_URL_RE = /\.mpd(?:[?#]|$)/i;
const DASH_QUERY_RE = /[?&](?:format|type|ext|output)=mpd(?:&|$)/i;

export function isDrmOrPlayerLockedLabel(text: string | undefined): boolean {
  if (!text) return false;
  return DRM_OR_PLAYER_LOCK_RE.test(text);
}

export function isDashManifestUrl(url: string | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return DASH_URL_RE.test(trimmed) || DASH_QUERY_RE.test(trimmed);
}

export interface StreamMetadataLike {
  url?: string;
  externalUrl?: string;
  name?: string;
  title?: string;
  description?: string;
}

/** True when a stream should be hidden from listings (DASH-only, DRM/ClearKey, or locked to another player). */
export function isBlockedDrmOrDashStream(stream: StreamMetadataLike): boolean {
  if (isDashManifestUrl(stream.url) || isDashManifestUrl(stream.externalUrl)) return true;
  const text = [stream.name, stream.title, stream.description].filter(Boolean).join(' · ');
  return isDrmOrPlayerLockedLabel(text);
}

/** True when a line inside an M3U entry advertises DRM/ClearKey (e.g. #KODIPROP license_type). */
export function isDrmDirectiveLine(line: string): boolean {
  if (!line) return false;
  return /(clearkey|clear\s*key|widevine|playready|fairplay|license_type|license_key|inputstream\.adaptive)/i.test(
    line,
  );
}

const LOW_CAM_RIP_RE =
  /\b(?:cam|hdcam|telesync|hdts|tsrip|dvdscr|screener|workprint|r5|lq|low[\s._-]?res|low[\s._-]?quality)\b/i;

const LOW_BITRATE_RE =
  /(?:~?\s*(?:0\.\d+|1\.[0-5])\s*mbps|\b[2-9]\d{2}\s*kbps\b)/i;

/**
 * Extracts vertical pixel height (e.g. 2160, 1080, 720, 540, 480, 360) from a probed
 * HLS height, resolution badge, or stream title/label.
 */
export function detectStreamHeight(
  text: string | undefined,
  resolution?: string,
  probedHeight?: number,
): number | undefined {
  if (typeof probedHeight === 'number' && Number.isFinite(probedHeight) && probedHeight > 0) {
    return Math.round(probedHeight);
  }
  const combined = `${resolution ?? ''} ${text ?? ''}`.toLowerCase();
  if (!combined.trim()) return undefined;
  if (/\b(?:4k|2160p|uhd|3840x2160)\b/.test(combined)) return 2160;
  if (/\b(?:1440p|2560x1440)\b/.test(combined)) return 1440;
  if (/\b(?:1080[pi]?|fhd|1920x1080)\b/.test(combined)) return 1080;
  if (/\b(?:720[pi]?|1280x720)\b/.test(combined)) return 720;

  const dimMatch = combined.match(/\b(\d{3,4})x(\d{3,4})\b/);
  if (dimMatch) {
    const h = Number.parseInt(dimMatch[2], 10);
    if (Number.isFinite(h) && h >= 180 && h <= 4320) return h;
  }

  if (/\b576[pi]?\b/.test(combined)) return 576;
  if (/\b540[pi]?\b/.test(combined)) return 540;
  if (/\b480[pi]?\b/.test(combined)) return 480;
  if (/\b360[pi]?\b/.test(combined)) return 360;
  if (/\b240[pi]?\b/.test(combined)) return 240;
  if (/\bhd\b/.test(combined)) return 720;
  if (/\b(?:sd|lq|low[\s._-]?quality)\b/.test(combined)) return 480;
  return undefined;
}

/**
 * True when a stream is known to be below 720p (e.g. 576p/540p/480p/360p/SD, probed height < 720,
 * CAM/HDTS low-quality rip, or very low bitrate without a confirmed >= 720p height).
 */
export function isBelow720pStream(
  text: string | undefined,
  resolution?: string,
  probedHeight?: number,
): boolean {
  const height = detectStreamHeight(text, resolution, probedHeight);
  if (height !== undefined && height < 720) return true;
  if (text && LOW_CAM_RIP_RE.test(text)) return true;
  if (height === undefined && text && LOW_BITRATE_RE.test(text)) return true;
  return false;
}
