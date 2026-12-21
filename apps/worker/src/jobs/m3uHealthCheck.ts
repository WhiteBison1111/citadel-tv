import { parseM3U, type M3UChannel } from '@normandy/shared';
import type { WorkerEnv } from '../env.js';
import { isSafeExternalUrl } from '../routes/proxy.js';

// Workers Free allows 50 external subrequests per invocation. Keep headroom for redirects.
export const M3U_HEALTH_MAX_SUBREQUESTS = 45;
const MAX_M3U_LIST_URLS = 5;
const MAX_REDIRECT_HOPS = 3;

interface FetchBudget {
  remaining: number;
}

async function fetchWithBudget(
  url: string,
  init: RequestInit,
  budget: FetchBudget,
): Promise<Response | null> {
  let currentUrl = url;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    if (budget.remaining <= 0 || !isSafeExternalUrl(currentUrl)) return null;
    budget.remaining--;

    let res: Response;
    try {
      res = await fetch(currentUrl, { ...init, redirect: 'manual' });
    } catch {
      return null;
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      try {
        await res.body?.cancel();
      } catch {
        // ignore body cancel error
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return res;
  }
  return null;
}

async function cancelBody(res: Response | null): Promise<void> {
  try {
    await res?.body?.cancel();
  } catch {
    // ignore body cancel error
  }
}

async function probeStream(
  url: string,
  budget: FetchBudget,
): Promise<{ healthy: boolean; latencyMs: number }> {
  const start = Date.now();
  try {
    const res = await fetchWithBudget(
      url,
      { method: 'HEAD', signal: AbortSignal.timeout(4000) },
      budget,
    );
    if (res?.ok) {
      await cancelBody(res);
      return { healthy: true, latencyMs: Date.now() - start };
    }
    if (res?.status === 405) {
      await cancelBody(res);
      const getRes = await fetchWithBudget(
        url,
        {
          method: 'GET',
          headers: { Range: 'bytes=0-1024' },
          signal: AbortSignal.timeout(4000),
        },
        budget,
      );
      const healthy = Boolean(getRes?.ok);
      await cancelBody(getRes ?? null);
      return { healthy, latencyMs: Date.now() - start };
    }
    await cancelBody(res ?? null);
    return { healthy: false, latencyMs: Date.now() - start };
  } catch {
    return { healthy: false, latencyMs: Date.now() - start };
  }
}

export async function runM3UHealthCheck(env: WorkerEnv): Promise<{ checked: number; healthy: number }> {
  const rawUrls = (env.PUBLIC_FALLBACK_M3U_URLS ?? '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => isSafeExternalUrl(u))
    .slice(0, MAX_M3U_LIST_URLS);
  const budget: FetchBudget = { remaining: M3U_HEALTH_MAX_SUBREQUESTS };

  const collected: M3UChannel[] = [];

  for (const [idx, url] of rawUrls.entries()) {
    try {
      const res = await fetchWithBudget(url, { signal: AbortSignal.timeout(10000) }, budget);
      if (!res?.ok) {
        await cancelBody(res ?? null);
        continue;
      }
      const text = await res.text();
      const parsed = parseM3U(text, `fta-${idx}`, 'fallback');
      // Filter to sports-relevant or major FTA streams and cap per list so Worker CPU stays well under budget
      const sportsFiltered = parsed
        .filter((ch) =>
          /sport|espn|fox|cbs|nbc|abc|tnt|tbs|bein|dazn|arena|calcio|premier|football|soccer|nba|nfl|mlb|nhl|ufc|live/i.test(
            `${ch.name} ${ch.groupTitle ?? ''}`,
          ),
        )
        .slice(0, 40);
      collected.push(...sportsFiltered);
    } catch {
      // Skip unreachable fallback list
    }
  }

  let healthyCount = 0;
  const checkedAt = Date.now();

  // Each probe may use up to two requests (HEAD then GET on 405); the shared budget enforces the hard cap.
  const probed = await Promise.all(
    collected.slice(0, budget.remaining).map(async (ch) => {
      const result = await probeStream(ch.url, budget);
      if (result.healthy) healthyCount++;
      return { ch, ...result };
    }),
  );

  if (env.DB) {
    for (const item of probed) {
      await env.DB.prepare(
        `INSERT OR REPLACE INTO m3u_channels
          (id, source_id, priority, name, clean_name, logo, group_title, tvg_id, url, badges_json, is_healthy, latency_ms, last_checked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          item.ch.id,
          item.ch.sourceId,
          item.ch.priority,
          item.ch.name,
          item.ch.cleanName,
          item.ch.logo ?? null,
          item.ch.groupTitle ?? null,
          item.ch.tvgId ?? null,
          item.ch.url,
          JSON.stringify(item.ch.badges),
          item.healthy ? 1 : 0,
          item.latencyMs,
          checkedAt,
        )
        .run();
    }
  }

  return { checked: probed.length, healthy: healthyCount };
}
