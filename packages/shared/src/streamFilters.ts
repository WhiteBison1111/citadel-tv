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
