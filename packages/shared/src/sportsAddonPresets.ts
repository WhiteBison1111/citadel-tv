import type { InstalledAddon } from './types.js';

export interface SportsAddonPreset {
  id: string;
  name: string;
  manifestUrl: string;
  kind: InstalledAddon['kind'];
  description: string;
  category?: string;
  badge?: string;
}

/**
 * Default recommended sports add-on presets.
 *
 * The web app treats these as offline fallbacks; the Worker serves the effective
 * list from KV (`config:sports-addons:v1`) so recommendations can be added or
 * changed without rebuilding/releasing the apps. Only manifest URLs live here —
 * catalogs, replays and streams are always fetched dynamically from the addon.
 */
export const SPORTS_ADDON_PRESETS: SportsAddonPreset[] = [
  {
    id: 'stremverse-sports',
    name: 'StremVerse Sports & Replays',
    manifestUrl: 'https://stremverse1.alwaysdata.net/manifest.json',
    kind: 'sports',
    description:
      'Live sports events, IPTV channels, full-match replays, and highlights (active replacement for Nuvio Live Sports).',
    category: 'Sports',
    badge: 'Recommended',
  },
  {
    id: 'nuvio-live-sports',
    name: 'Nuvio Live Sports',
    manifestUrl: 'https://nuviosports.xyz/manifest.json',
    kind: 'sports',
    description:
      'Live sports events, replays, highlights, and 24/7 channels. Note: nuviosports.xyz is currently blocked by Cloudflare — use a self-hosted instance of rajhodedara/live-sport-plugin or an updated mirror URL if unavailable.',
    category: 'Sports',
    badge: 'Self-Host / Mirror',
  },
];
