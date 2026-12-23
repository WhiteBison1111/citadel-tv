const CACHE_PREFIX = 'citadel:hcache:v1:';

export const HOME_CACHE_FRESH_MS = 30 * 60_000;
export const HOME_CACHE_STALE_MS = 6 * 3600_000;

interface CacheEnvelope<T> {
  savedAt: number;
  data: T;
}

export function trimShelfItems<T>(items: T[], max = 24): T[] {
  return items.length > max ? items.slice(0, max) : items;
}

export function readHomeCache<T>(
  key: string,
): { data: T; fresh: boolean; savedAt: number } | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEnvelope<T>;
    if (!parsed || typeof parsed.savedAt !== 'number' || parsed.data === undefined) {
      return null;
    }
    const age = Date.now() - parsed.savedAt;
    if (age < 0 || age > HOME_CACHE_STALE_MS) {
      window.localStorage.removeItem(`${CACHE_PREFIX}${key}`);
      return null;
    }
    return {
      data: parsed.data,
      fresh: age < HOME_CACHE_FRESH_MS,
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

function evictOldestCacheEntries(targetCount = 3): void {
  try {
    const entries: Array<{ key: string; savedAt: number }> = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(CACHE_PREFIX)) continue;
      try {
        const parsed = JSON.parse(window.localStorage.getItem(k) || '{}') as { savedAt?: number };
        entries.push({ key: k, savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0 });
      } catch {
        entries.push({ key: k, savedAt: 0 });
      }
    }
    entries.sort((a, b) => a.savedAt - b.savedAt);
    for (const item of entries.slice(0, targetCount)) {
      window.localStorage.removeItem(item.key);
    }
  } catch {
    // Ignore storage cleanup errors
  }
}

export function writeHomeCache<T>(key: string, data: T): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload = JSON.stringify({ savedAt: Date.now(), data } satisfies CacheEnvelope<T>);
    window.localStorage.setItem(`${CACHE_PREFIX}${key}`, payload);
  } catch {
    try {
      evictOldestCacheEntries(4);
      const payload = JSON.stringify({ savedAt: Date.now(), data } satisfies CacheEnvelope<T>);
      window.localStorage.setItem(`${CACHE_PREFIX}${key}`, payload);
    } catch {
      // Non-fatal quota error — skip caching silently
    }
  }
}
