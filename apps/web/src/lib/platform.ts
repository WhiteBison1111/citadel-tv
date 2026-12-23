import { Capacitor } from '@capacitor/core';

export type AppVariant = 'tv' | 'mobile' | 'web';

function normalizeBuildVariant(): AppVariant {
  const raw = ((import.meta.env.VITE_APP_VARIANT as string | undefined) || '').trim().toLowerCase();
  if (raw === 'tv') return 'tv';
  if (raw === 'mobile') return 'mobile';
  return 'web';
}

export const BUILD_APP_VARIANT: AppVariant = normalizeBuildVariant();

const TV_UA_RE = /android tv|googletv|aft[a-z0-9]|tivo|shield|bravia|smarttv|leanback/i;

export function isTvPlatform(): boolean {
  if (BUILD_APP_VARIANT === 'tv') return true;
  if (BUILD_APP_VARIANT === 'mobile') return false;
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem('citadel:force-tv') === '1') return true;
  } catch {
    // ignore storage access errors
  }
  const win = window as Window & { __CITADEL_IS_TV__?: boolean };
  if (win.__CITADEL_IS_TV__ === true) return true;
  if (typeof navigator !== 'undefined' && TV_UA_RE.test(navigator.userAgent || '')) {
    return true;
  }
  return false;
}

export function isMobileAndroidPlatform(): boolean {
  if (BUILD_APP_VARIANT === 'mobile') return true;
  if (BUILD_APP_VARIANT === 'tv') return false;
  return (
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() === 'android' &&
    !isTvPlatform()
  );
}

export function applyPlatformDocumentAttributes(): void {
  if (typeof document === 'undefined') return;
  const platform = isTvPlatform()
    ? 'tv'
    : isMobileAndroidPlatform()
      ? 'mobile'
      : 'web';
  document.documentElement.dataset.platform = platform;
}
