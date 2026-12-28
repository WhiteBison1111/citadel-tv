export interface WorkerEnv {
  DB?: D1Database;
  CACHE?: KVNamespace;
  AI?: {
    run: (model: string, inputs: Record<string, unknown>) => Promise<unknown>;
  };
  TMDB_API_KEY?: string;
  VISION_PROVIDER?: string;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  PUBLIC_FALLBACK_M3U_URLS?: string;
  GITHUB_UPDATE_REPO?: string;
  APP_WEB_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export async function getCachedJson<T>(env: WorkerEnv, key: string): Promise<T | null> {
  if (!env.CACHE) return null;
  try {
    const raw = await env.CACHE.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function setCachedJson(
  env: WorkerEnv,
  key: string,
  value: unknown,
  ttlSeconds: number,
): Promise<void> {
  if (!env.CACHE) return;
  try {
    await env.CACHE.put(key, JSON.stringify(value), { expirationTtl: ttlSeconds });
  } catch {
    // Non-fatal cache write error
  }
}
