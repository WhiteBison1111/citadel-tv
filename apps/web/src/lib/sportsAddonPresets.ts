import type { InstalledAddon, SportsAddonPreset } from '@normandy/shared';
import { fetchAddonManifest } from './api';

export function normalizePresetManifestUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase();
}

export function findInstalledSportsPreset(
  addons: InstalledAddon[],
  preset: SportsAddonPreset,
): InstalledAddon | undefined {
  const target = normalizePresetManifestUrl(preset.manifestUrl);
  return addons.find((a) => normalizePresetManifestUrl(a.manifestUrl) === target);
}

export async function installSportsAddonPreset(
  preset: SportsAddonPreset,
  addons: InstalledAddon[],
): Promise<{ nextAddons: InstalledAddon[]; entry: InstalledAddon; fetchedManifest: boolean }> {
  let manifest: InstalledAddon['manifest'];
  try {
    manifest = await fetchAddonManifest(preset.manifestUrl);
  } catch {
    manifest = undefined;
  }
  const existing = findInstalledSportsPreset(addons, preset);
  const entry: InstalledAddon = existing
    ? {
        ...existing,
        enabled: true,
        kind: preset.kind,
        name: manifest?.name ?? existing.name,
        ...(manifest ? { manifest } : {}),
      }
    : {
        id: manifest?.id || preset.id,
        name: manifest?.name || preset.name,
        manifestUrl: preset.manifestUrl,
        enabled: true,
        kind: preset.kind,
        ...(manifest ? { manifest } : {}),
      };
  const nextAddons = [
    ...addons.filter((a) => a.id !== existing?.id && a.id !== entry.id),
    entry,
  ];
  return { nextAddons, entry, fetchedManifest: Boolean(manifest) };
}
