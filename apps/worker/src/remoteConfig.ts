import {
  PUBLIC_IPTV_PRESETS,
  SPORTS_ADDON_PRESETS,
  type InstalledAddon,
  type PublicIptvPreset,
  type SportsAddonPreset,
} from '@normandy/shared';
import { getCachedJson, type WorkerEnv } from './env.js';

/**
 * KV overrides let you add/remove public IPTV playlist presets or recommended
 * sports add-ons without rebuilding or redeploying the web/desktop/mobile apps.
 *
 * Keys hold JSON (either the raw array or `{ presets: [...] }` / `{ addons: [...] }`).
 * Invalid entries are ignored; if no valid override exists the built-in defaults
 * from `@normandy/shared` are served.
 */
export const PUBLIC_IPTV_PRESETS_KV_KEY = 'config:public-iptv-presets:v1';
export const SPORTS_ADDONS_KV_KEY = 'config:sports-addons:v1';

const ALLOWED_ADDON_KINDS = new Set<InstalledAddon['kind']>(['stremio', 'nuvio', 'sports']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isHttpUrl(value: unknown): value is string {
  return hasText(value) && /^https?:\/\//i.test(value.trim());
}

function extractArray(raw: unknown, key: string): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (isRecord(raw) && Array.isArray(raw[key])) return raw[key] as unknown[];
  return [];
}

function parsePublicIptvPreset(value: unknown): PublicIptvPreset | null {
  if (!isRecord(value)) return null;
  if (
    !hasText(value.id) ||
    !hasText(value.name) ||
    !hasText(value.shortName) ||
    !hasText(value.category) ||
    !hasText(value.description)
  ) {
    return null;
  }
  if (value.kind === 'd1-verified') {
    const epgUrl = typeof value.epgUrl === 'string' ? value.epgUrl.trim() : '';
    return {
      id: value.id.trim(),
      name: value.name.trim(),
      shortName: value.shortName.trim(),
      category: value.category.trim(),
      description: value.description.trim(),
      url: typeof value.url === 'string' ? value.url.trim() : '',
      kind: 'd1-verified',
      ...(isHttpUrl(epgUrl) ? { epgUrl } : {}),
    };
  }
  if (value.kind === 'm3u') {
    if (!isHttpUrl(value.url)) return null;
    const fallbackUrls = Array.isArray(value.fallbackUrls)
      ? value.fallbackUrls
          .map((u) => (typeof u === 'string' ? u.trim() : ''))
          .filter((u): u is string => isHttpUrl(u))
      : [];
    const epgUrl = typeof value.epgUrl === 'string' ? value.epgUrl.trim() : '';
    const includeKeywords = Array.isArray(value.includeKeywords)
      ? value.includeKeywords
          .map((k) => (typeof k === 'string' ? k.trim() : ''))
          .filter((k): k is string => k.length > 0)
      : [];
    return {
      id: value.id.trim(),
      name: value.name.trim(),
      shortName: value.shortName.trim(),
      category: value.category.trim(),
      description: value.description.trim(),
      url: value.url.trim(),
      kind: 'm3u',
      ...(isHttpUrl(epgUrl) ? { epgUrl } : {}),
      ...(fallbackUrls.length > 0 ? { fallbackUrls } : {}),
      ...(includeKeywords.length > 0 ? { includeKeywords } : {}),
    };
  }
  return null;
}

function parseSportsAddonPreset(value: unknown): SportsAddonPreset | null {
  if (!isRecord(value)) return null;
  if (
    !hasText(value.id) ||
    !hasText(value.name) ||
    !isHttpUrl(value.manifestUrl) ||
    !hasText(value.description)
  ) {
    return null;
  }
  const rawKind = value.kind === undefined ? 'sports' : value.kind;
  if (typeof rawKind !== 'string' || !ALLOWED_ADDON_KINDS.has(rawKind as InstalledAddon['kind'])) {
    return null;
  }
  if (value.category !== undefined && typeof value.category !== 'string') return null;
  if (value.badge !== undefined && typeof value.badge !== 'string') return null;
  return {
    id: value.id.trim(),
    name: value.name.trim(),
    manifestUrl: value.manifestUrl.trim(),
    kind: rawKind as InstalledAddon['kind'],
    description: value.description.trim(),
    ...(hasText(value.category) ? { category: value.category.trim() } : {}),
    ...(hasText(value.badge) ? { badge: value.badge.trim() } : {}),
  };
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = item.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export async function loadPublicIptvPresets(
  env: WorkerEnv,
): Promise<{ presets: PublicIptvPreset[]; source: 'kv' | 'defaults' }> {
  const raw = await getCachedJson<unknown>(env, PUBLIC_IPTV_PRESETS_KV_KEY);
  const parsed = extractArray(raw, 'presets')
    .map(parsePublicIptvPreset)
    .filter((p): p is PublicIptvPreset => p !== null);
  if (parsed.length > 0) {
    return { presets: dedupeById(parsed), source: 'kv' };
  }
  return { presets: PUBLIC_IPTV_PRESETS, source: 'defaults' };
}

export async function loadRecommendedSportsAddons(
  env: WorkerEnv,
): Promise<{ addons: SportsAddonPreset[]; source: 'kv' | 'defaults' }> {
  const raw = await getCachedJson<unknown>(env, SPORTS_ADDONS_KV_KEY);
  const parsed = extractArray(raw, 'addons')
    .map(parseSportsAddonPreset)
    .filter((p): p is SportsAddonPreset => p !== null);
  if (parsed.length > 0) {
    return { addons: dedupeById(parsed), source: 'kv' };
  }
  return { addons: SPORTS_ADDON_PRESETS, source: 'defaults' };
}
