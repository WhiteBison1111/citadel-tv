import { lazy, type ComponentType } from 'react';

const RELOAD_COOLDOWN_MS = 15_000;
const RELOAD_KEY = 'citadel:chunk-reload-ts';

export function isChunkLoadError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? `${err.name}: ${err.message}`
      : typeof err === 'string'
        ? err
        : String(err ?? '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk|MIME type|text\/html|is not a valid JavaScript/i.test(
    msg,
  );
}

export function clearShellCachesAndReload(): void {
  const doReload = () => window.location.reload();
  try {
    if (typeof caches !== 'undefined' && caches.keys) {
      void caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((k) => k.startsWith('citadel-tv-shell-'))
              .map((k) => caches.delete(k)),
          ),
        )
        .finally(doReload);
      return;
    }
  } catch {
    // ignore cache clear errors
  }
  doReload();
}

export function recoverFromStaleChunk(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(RELOAD_KEY);
    const lastTs = raw ? Number(raw) : 0;
    if (Number.isFinite(lastTs) && Date.now() - lastTs < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // sessionStorage unavailable; still allow a single reload attempt
  }
  clearShellCachesAndReload();
  return true;
}

export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(() =>
    factory().catch((err: unknown) => {
      if (isChunkLoadError(err) && recoverFromStaleChunk()) {
        return new Promise<never>(() => {});
      }
      throw err;
    }),
  );
}
