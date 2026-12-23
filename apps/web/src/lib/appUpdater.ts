import type { AppUpdatePlatformAsset } from '@normandy/shared';
import { fetchAppUpdateManifest, getDesktopBridgeInfo, isWorkerUnconfigured } from './api';
import { isTvPlatform } from './platform';

export type AppPlatform = 'android-tv' | 'android' | 'windows' | 'web';

export interface InstalledAppInfo {
  platform: AppPlatform;
  version: string;
  buildNumber: number;
  packageName?: string;
  exePath?: string;
  canSelfUpdate: boolean;
  canRequestPackageInstalls?: boolean;
}

export interface UpdateProgressState {
  stage: 'downloading' | 'verifying' | 'installing' | 'restarting';
  percent: number;
  message?: string;
  downloadedBytes?: number;
  totalBytes?: number;
}

export interface AppUpdateCheckResult {
  platform: AppPlatform;
  installed: InstalledAppInfo;
  latest: AppUpdatePlatformAsset | null;
  updateAvailable: boolean;
  releaseUrl: string;
  checkedAt: string;
  error?: string;
}

interface AndroidUpdaterPluginInterface {
  getAppInfo: () => Promise<{
    versionName: string;
    versionCode: number;
    packageName: string;
    canRequestPackageInstalls: boolean;
    isTelevision?: boolean;
  }>;
  openInstallPermissionSettings: () => Promise<{ opened: boolean; alreadyAllowed?: boolean }>;
  downloadAndInstall: (opts: {
    url: string;
    fileName?: string;
    expectedSha256?: string;
  }) => Promise<{
    ok: boolean;
    needsPermission?: boolean;
    message?: string;
    filePath?: string;
  }>;
  addListener?: (
    eventName: 'downloadProgress',
    cb: (data: {
      stage?: string;
      percent?: number;
      downloadedBytes?: number;
      totalBytes?: number;
    }) => void,
  ) => Promise<{ remove: () => Promise<void> }>;
  fetchJson?: (opts: { url: string }) => Promise<Record<string, unknown>>;
}

function getAndroidUpdaterPlugin(): AndroidUpdaterPluginInterface | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as Window & {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        getPlatform?: () => string;
        Plugins?: { AppUpdaterPlugin?: AndroidUpdaterPluginInterface };
      };
    }
  ).Capacitor;
  const plugin = cap?.Plugins?.AppUpdaterPlugin;
  if (!plugin) return null;
  if (cap?.getPlatform && cap.getPlatform() !== 'android') return null;
  return plugin;
}

export function canCheckNativeUpdatesOnStartup(): boolean {
  if (typeof window === 'undefined') return false;
  if (getAndroidUpdaterPlugin()) return true;
  if (getDesktopBridgeInfo()?.updater) return true;
  return false;
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('.')
      .map((part) => {
        const num = parseInt(part.replace(/[^0-9]/g, ''), 10);
        return Number.isFinite(num) ? num : 0;
      });
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function isAssetNewer(
  installed: InstalledAppInfo,
  asset: AppUpdatePlatformAsset | null,
): boolean {
  if (!asset) return false;
  if (installed.platform === 'android' || installed.platform === 'android-tv') {
    if (installed.buildNumber > 0 && asset.buildNumber > 0) {
      return asset.buildNumber > installed.buildNumber;
    }
    return compareSemver(asset.version, installed.version) > 0;
  }
  if (installed.platform === 'windows') {
    const cmp = compareSemver(asset.version, installed.version);
    if (cmp !== 0) return cmp > 0;
    return asset.buildNumber > installed.buildNumber;
  }
  return false;
}

export async function getInstalledAppInfo(): Promise<InstalledAppInfo> {
  const androidPlugin = getAndroidUpdaterPlugin();
  if (androidPlugin) {
    try {
      const info = await androidPlugin.getAppInfo();
      const onTv = isTvPlatform() || Boolean(info.isTelevision);
      return {
        platform: onTv ? 'android-tv' : 'android',
        version: info.versionName || '1.0.0',
        buildNumber: Number(info.versionCode) || 0,
        packageName: info.packageName,
        canSelfUpdate: true,
        canRequestPackageInstalls: Boolean(info.canRequestPackageInstalls),
      };
    } catch {
      return {
        platform: isTvPlatform() ? 'android-tv' : 'android',
        version: 'Unknown',
        buildNumber: 0,
        canSelfUpdate: true,
      };
    }
  }

  const desktop = getDesktopBridgeInfo();
  if (desktop) {
    if (desktop.updater) {
      try {
        const info = await desktop.updater.getInfo();
        return {
          platform: 'windows',
          version: info.version || desktop.version || '2.0.0',
          buildNumber: Number(info.buildNumber) || 0,
          exePath: info.exePath,
          canSelfUpdate: Boolean(info.canSelfUpdate),
        };
      } catch {
        // Fall back to static bridge properties below.
      }
    }
    return {
      platform: 'windows',
      version: desktop.version || '2.0.0',
      buildNumber: Number(desktop.buildNumber) || 0,
      canSelfUpdate: Boolean(desktop.updater),
    };
  }

  return {
    platform: 'web',
    version: 'Web',
    buildNumber: 0,
    canSelfUpdate: false,
  };
}

const DEFAULT_GITHUB_REPO = 'WhiteBison1111/citadel-tv';

async function fetchDirectGitHubManifestFallback(
  platform: AppPlatform,
): Promise<{ latest: AppUpdatePlatformAsset | null; releaseUrl: string } | null> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${DEFAULT_GITHUB_REPO}/releases/tags/latest`,
      {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      html_url?: string;
      assets?: Array<{ name: string; browser_download_url: string; size?: number; updated_at?: string }>;
    };
    const assets = data.assets ?? [];
    const targetFile =
      platform === 'android-tv'
        ? 'CitadelTV-android-tv.apk'
        : platform === 'android'
          ? 'CitadelTV-android-mobile.apk'
          : 'Citadel-TV-win-x64.exe';
    const metaFiles =
      platform === 'android-tv'
        ? ['android-tv-release.json', 'android-release.json']
        : platform === 'android'
          ? ['android-mobile-release.json', 'android-release.json']
          : ['windows-release.json'];

    for (const metaFile of metaFiles) {
      const metaAsset = assets.find((a) => a.name === metaFile);
      if (metaAsset?.browser_download_url) {
        const metaRes = await fetch(metaAsset.browser_download_url, {
          signal: AbortSignal.timeout(6000),
        }).catch(() => null);
        if (metaRes?.ok) {
          const raw = (await metaRes.json()) as AppUpdatePlatformAsset;
          if (raw?.version && raw?.fileName) {
            return {
              latest: raw,
              releaseUrl: data.html_url || `https://github.com/${DEFAULT_GITHUB_REPO}/releases/tag/latest`,
            };
          }
        }
      }
    }

    const binAsset =
      assets.find((a) => a.name === targetFile) ??
      (platform === 'android' || platform === 'android-tv'
        ? assets.find((a) => a.name === 'CitadelTV-android-universal.apk')
        : undefined);
    if (!binAsset) return null;
    return {
      latest: {
        version: 'latest',
        buildNumber: 0,
        fileName: binAsset.name,
        url: binAsset.browser_download_url,
        size: binAsset.size,
        builtAt: binAsset.updated_at,
      },
      releaseUrl: data.html_url || `https://github.com/${DEFAULT_GITHUB_REPO}/releases/tag/latest`,
    };
  } catch {
    return null;
  }
}

function parseAssetRecord(raw: Record<string, unknown>): AppUpdatePlatformAsset | null {
  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  const fileName = typeof raw.fileName === 'string' ? raw.fileName.trim() : '';
  const buildNumber = Number(raw.buildNumber);
  if (!version || !fileName || !Number.isFinite(buildNumber) || buildNumber < 0) {
    return null;
  }
  const rawUrl = typeof raw.url === 'string' ? raw.url.trim() : '';
  const url =
    rawUrl && /^https:\/\//i.test(rawUrl)
      ? rawUrl
      : `https://github.com/${DEFAULT_GITHUB_REPO}/releases/download/latest/${encodeURIComponent(fileName)}`;
  return {
    version,
    buildNumber: Math.round(buildNumber),
    fileName,
    url,
    size: typeof raw.size === 'number' && Number.isFinite(raw.size) ? raw.size : undefined,
    sha256: typeof raw.sha256 === 'string' ? raw.sha256.trim().toLowerCase() : undefined,
    builtAt: typeof raw.builtAt === 'string' ? raw.builtAt.trim() : undefined,
    commit: typeof raw.commit === 'string' ? raw.commit.trim() : undefined,
    notes: typeof raw.notes === 'string' ? raw.notes.trim() : undefined,
  };
}

export async function checkForAppUpdate(fresh = false): Promise<AppUpdateCheckResult> {
  const installed = await getInstalledAppInfo();
  const androidPlugin = getAndroidUpdaterPlugin();
  const tryDirectFallback = async (): Promise<AppUpdateCheckResult | null> => {
    // 1. On Android native, prefer CORS-free native Java fetchJson for exact release metadata
    if (
      (installed.platform === 'android' || installed.platform === 'android-tv') &&
      androidPlugin?.fetchJson
    ) {
      const candidateFiles =
        installed.platform === 'android-tv'
          ? ['android-tv-release.json', 'android-release.json']
          : ['android-mobile-release.json', 'android-release.json'];
      for (const metaFile of candidateFiles) {
        try {
          const raw = await androidPlugin.fetchJson({
            url: `https://github.com/${DEFAULT_GITHUB_REPO}/releases/download/latest/${metaFile}`,
          });
          const asset = parseAssetRecord(raw);
          if (asset) {
            return {
              platform: installed.platform,
              installed,
              latest: asset,
              updateAvailable: isAssetNewer(installed, asset),
              releaseUrl: `https://github.com/${DEFAULT_GITHUB_REPO}/releases/tag/latest`,
              checkedAt: new Date().toISOString(),
            };
          }
        } catch {
          // Try next metadata candidate
        }
      }
    }
    const direct = await fetchDirectGitHubManifestFallback(installed.platform);
    if (direct?.latest) {
      return {
        platform: installed.platform,
        installed,
        latest: direct.latest,
        updateAvailable: isAssetNewer(installed, direct.latest),
        releaseUrl: direct.releaseUrl,
        checkedAt: new Date().toISOString(),
      };
    }
    return null;
  };

  // Skip waiting on a doomed http://127.0.0.1:8787 request on unpaired public builds
  if (isWorkerUnconfigured()) {
    const directRes = await tryDirectFallback();
    if (directRes) return directRes;
    return {
      platform: installed.platform,
      installed,
      latest: null,
      updateAvailable: false,
      releaseUrl: `https://github.com/${DEFAULT_GITHUB_REPO}/releases/tag/latest`,
      checkedAt: new Date().toISOString(),
      error: 'Pair this device with your Worker URL or check your internet connection.',
    };
  }

  try {
    const manifest = await fetchAppUpdateManifest(fresh);
    const latest =
      installed.platform === 'android-tv'
        ? manifest.androidTv ?? manifest.android
        : installed.platform === 'android'
          ? manifest.android
          : installed.platform === 'windows'
            ? manifest.windows
            : manifest.windows ?? manifest.androidTv ?? manifest.android ?? null;

    return {
      platform: installed.platform,
      installed,
      latest,
      updateAvailable: isAssetNewer(installed, latest),
      releaseUrl: manifest.releaseUrl,
      checkedAt: manifest.checkedAt,
    };
  } catch (err) {
    const directRes = await tryDirectFallback();
    if (directRes) return directRes;
    return {
      platform: installed.platform,
      installed,
      latest: null,
      updateAvailable: false,
      releaseUrl: `https://github.com/${DEFAULT_GITHUB_REPO}/releases/tag/latest`,
      checkedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'Unable to check for updates',
    };
  }
}

export async function openAndroidInstallPermission(): Promise<boolean> {
  const plugin = getAndroidUpdaterPlugin();
  if (!plugin) return false;
  try {
    const res = await plugin.openInstallPermissionSettings();
    return Boolean(res.opened || res.alreadyAllowed);
  } catch {
    return false;
  }
}

export async function installAppUpdate(
  asset: AppUpdatePlatformAsset,
  onProgress?: (state: UpdateProgressState) => void,
): Promise<{ ok: boolean; needsPermission?: boolean; error?: string }> {
  const androidPlugin = getAndroidUpdaterPlugin();
  if (androidPlugin) {
    let listenerHandle: { remove: () => Promise<void> } | null = null;
    try {
      if (androidPlugin.addListener && onProgress) {
        listenerHandle = await androidPlugin.addListener('downloadProgress', (data) => {
          const stage =
            data.stage === 'installing' ? 'installing' : 'downloading';
          onProgress({
            stage,
            percent: Math.max(0, Math.min(100, Math.round(data.percent ?? 0))),
            downloadedBytes: data.downloadedBytes,
            totalBytes: data.totalBytes,
            message:
              stage === 'installing'
                ? 'Opening Android installer...'
                : `Downloading update... ${Math.round(data.percent ?? 0)}%`,
          });
        });
      }
      onProgress?.({
        stage: 'downloading',
        percent: 2,
        message: 'Starting APK download...',
      });
      const res = await androidPlugin.downloadAndInstall({
        url: asset.url,
        fileName: asset.fileName,
        expectedSha256: asset.sha256,
      });
      if (res.needsPermission) {
        return {
          ok: false,
          needsPermission: true,
          error:
            res.message ||
            "Enable 'Install unknown apps' for Citadel TV, then tap Update again.",
        };
      }
      if (!res.ok) {
        return { ok: false, error: res.message || 'Android update failed' };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Android update failed',
      };
    } finally {
      if (listenerHandle) {
        await listenerHandle.remove().catch(() => {});
      }
    }
  }

  const desktop = getDesktopBridgeInfo();
  if (desktop?.updater) {
    const win = window as Window & {
      __CITADEL_UPDATE_EVENT__?: (evt: {
        stage?: string;
        percent?: number;
        message?: string;
      }) => void;
    };
    const prevHandler = win.__CITADEL_UPDATE_EVENT__;
    win.__CITADEL_UPDATE_EVENT__ = (evt) => {
      if (!onProgress || !evt) return;
      const stage =
        evt.stage === 'verifying'
          ? 'verifying'
          : evt.stage === 'restarting'
            ? 'restarting'
            : 'downloading';
      onProgress({
        stage,
        percent: Math.max(0, Math.min(100, Math.round(evt.percent ?? 0))),
        message: evt.message,
      });
    };
    try {
      const res = await desktop.updater.install({
        url: asset.url,
        fileName: asset.fileName,
        sha256: asset.sha256,
      });
      if (!res.ok) {
        return { ok: false, error: res.error || 'Windows update failed' };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Windows update failed',
      };
    } finally {
      win.__CITADEL_UPDATE_EVENT__ = prevHandler;
    }
  }

  return {
    ok: false,
    error: 'This build does not support in-app updating yet. Install the latest release once to enable it.',
  };
}
