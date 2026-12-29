import { Hono } from 'hono';
import type {
  CastMember,
  XRayIdentifiedActor,
  XRayResponse,
  XRayVisibility,
} from '@normandy/shared';
import { getCachedJson, setCachedJson, type WorkerEnv } from '../env.js';
import { fetchSafeExternal, isSafeExternalUrl } from './proxy.js';

export const xrayRoutes = new Hono<{ Bindings: WorkerEnv }>();

// Valid 64x64 JPEG used solely to verify real Vision multimodal inference in POST /api/xray/test (>= 32px min dimension for Qwen/Groq Vision)
export const TEST_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCABAAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD4EooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//2Q==';

interface AnalyzeBody {
  mediaId: string;
  title: string;
  releaseYear?: number | string;
  mediaType: 'movie' | 'series' | 'sports' | 'channel';
  season?: number;
  episode?: number;
  timestampSec: number;
  frameBase64?: string;
  previousFrameBase64?: string;
  previousFrameDeltaSec?: number;
  zoomCropBase64?: string;
  castSheetBase64?: string;
  castSheetCount?: number;
  dialogueContext?: string;
  forceRescan?: boolean;
  cast?: CastMember[];
}

interface ExtraSceneImages {
  previousFrame?: { mimeType: string; data: string };
  previousFrameDeltaSec?: number;
  zoomCrop?: { mimeType: string; data: string };
  castSheet?: { mimeType: string; data: string; count?: number };
}

interface VisionAttemptResult {
  ok: boolean;
  actors: XRayIdentifiedActor[];
  model?: string;
  error?: string;
}

interface CastReferencePortrait {
  cast: CastMember;
  mimeType: string;
  data: string;
}

// Cache-bust key for client X-Ray + stored KV/D1 X-Ray entries after the
// labeled cast contact sheet + appearance verification upgrade (v8).
const XRAY_CACHE_VERSION = 'v8';
const XRAY_CACHE_KEY_PREFIX = `xray:${XRAY_CACHE_VERSION}:`;
const XRAY_CACHE_KEY_VERSION_SUFFIX = `:${XRAY_CACHE_VERSION}`;

function toTmdbSmallPortraitUrl(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'image.tmdb.org') {
      return null;
    }
    if (!parsed.pathname.startsWith('/t/p/')) return null;
    parsed.pathname = parsed.pathname.replace(/^\/t\/p\/(?:original|w\d+)\//i, '/t/p/w92/');
    return parsed.toString();
  } catch {
    return null;
  }
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

const PORTRAIT_MEMORY_CACHE = new Map<
  string,
  { expiresAt: number; mimeType: string; data: string }
>();

async function fetchCastReferencePortraits(
  cast: CastMember[],
  env: WorkerEnv,
  limit = 6,
): Promise<CastReferencePortrait[]> {
  const targets = cast
    .map((member) => ({ member, url: toTmdbSmallPortraitUrl(member.profilePath) }))
    .filter((x): x is { member: CastMember; url: string } => Boolean(x.url))
    .slice(0, limit);

  if (targets.length === 0) return [];

  const settled = await Promise.allSettled(
    targets.map(async ({ member, url }) => {
      const usingDurableCache = Boolean(env.CACHE);
      const memKey = `portrait:${url}`;
      if (usingDurableCache) {
        const mem = PORTRAIT_MEMORY_CACHE.get(memKey);
        if (mem && mem.expiresAt > Date.now()) {
          return { cast: member, mimeType: mem.mimeType, data: mem.data } satisfies CastReferencePortrait;
        }
        const kvKey = `xray:portrait:v2:${url}`;
        const cached = await getCachedJson<{ mimeType: string; data: string } | null>(env, kvKey);
        if (cached?.data && cached.mimeType) {
          PORTRAIT_MEMORY_CACHE.set(memKey, {
            ...cached,
            expiresAt: Date.now() + 6 * 3600_000,
          });
          return { cast: member, mimeType: cached.mimeType, data: cached.data } satisfies CastReferencePortrait;
        }
      }

      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(2200) });
        if (!res.ok) return null;
        const mimeType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
        if (!mimeType.startsWith('image/')) return null;
        const buf = await res.arrayBuffer();
        if (buf.byteLength < 100 || buf.byteLength > 120 * 1024) return null;
        const data = arrayBufferToBase64(buf);
        if (usingDurableCache) {
          const ttl = 7 * 86400;
          PORTRAIT_MEMORY_CACHE.set(memKey, {
            mimeType,
            data,
            expiresAt: Date.now() + ttl * 1000,
          });
          if (PORTRAIT_MEMORY_CACHE.size > 400) {
            const oldest = PORTRAIT_MEMORY_CACHE.keys().next().value;
            if (oldest) PORTRAIT_MEMORY_CACHE.delete(oldest);
          }
          try {
            await setCachedJson(env, `xray:portrait:v2:${url}`, { mimeType, data }, ttl);
          } catch {
            // Non-fatal portrait cache write
          }
        }
        return { cast: member, mimeType, data } satisfies CastReferencePortrait;
      } catch {
        return null;
      }
    }),
  );

  const out: CastReferencePortrait[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled' && r.value) {
      out.push(r.value);
    }
  }
  return out;
}

function sanitizeDialogueContext(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const normalized = raw
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
  if (normalized.length < 4) return undefined;
  return normalized.length > 1200 ? normalized.slice(-1200) : normalized;
}

function buildXRayPrompt(
  body: AnalyzeBody,
  opts: {
    refCount: number;
    castSheetCount?: number;
    hasPrevFrame: boolean;
    prevDeltaSec?: number;
    hasZoomCrop: boolean;
    dialogueContext?: string;
  },
): string {
  const castLines = (body.cast ?? [])
    .slice(0, 28)
    .map((c) => `- ${c.name} as "${c.character}"`)
    .join('\n');

  const lines = [
    `You are an expert visual X-Ray frame analyzer for film & television.`,
    `Title: "${body.title}" (${body.releaseYear ?? 'Unknown year'}) [${body.mediaType}]`,
    body.season && body.episode ? `Episode: S${body.season}E${body.episode}` : '',
    `Timestamp: ${Math.round(body.timestampSec)}s`,
    `Full billed cast list (names + characters only — do NOT output candidate IDs):`,
    castLines || '- No cast list supplied',
  ];

  if (opts.dialogueContext) {
    lines.push(
      ``,
      `RECENT DIALOGUE / SUBTITLES AROUND THIS TIMESTAMP (t - 45s to t + 15s):`,
      opts.dialogueContext,
    );
  }

  lines.push(
    ``,
    `CRITICAL INSTRUCTIONS:`,
    opts.hasZoomCrop
      ? `1. Inspect BOTH the "PAUSED VIDEO FRAME TO ANALYZE" and especially the "ZOOMED PERSON CROP" (a high-resolution close-up of the specific person selected by the viewer). Describe the zoomed/selected person's gender, apparent age, hair/hat/costume, and facial structure first in "visualCheck", and prioritize identifying them.`
      : `1. First inspect the "PAUSED VIDEO FRAME TO ANALYZE" carefully and describe each visible person's gender, apparent age, facial hair, hair/hat/costume, and facial structure in "visualCheck".`,
    opts.hasPrevFrame
      ? `2. A "PREVIOUS SCENE FRAME" captured ~${Math.round(opts.prevDeltaSec ?? 3.5)}s earlier is attached for camera-cut continuity. Match clothing, hairstyle, props, and spatial position across that prior cut to identify actors who are now distant, in shadow, silhouette, or turned away in the paused frame.`
      : '',
    opts.castSheetCount && opts.castSheetCount > 0
      ? `${opts.hasPrevFrame ? '3' : '2'}. A LABELED CAST REFERENCE SHEET (${opts.castSheetCount} billed actors in a numbered grid) is attached. Visually compare EVERY visible person's exact face structure, skin tone/ethnicity, age, gender, hair/baldness, and facial hair/beard against the photo tiles in the sheet — INCLUDING supporting cast tiles (#4-#${opts.castSheetCount}), not just the top leads. NEVER assign an actor whose headshot clearly differs in skin tone/ethnicity, facial hair/baldness, age, or gender (for example, never label an older bearded Black man as a clean-shaven white actor, even if both appear in the movie).`
      : opts.refCount > 0
        ? `${opts.hasPrevFrame ? '3' : '2'}. Compare every visible person's features (eyes, nose, jawline, ears, hairline, facial hair, build, skin tone/ethnicity) directly against the ${opts.refCount} attached labeled TMDB Reference Portraits — accounting for age differences relative to release year (${body.releaseYear ?? 'unknown'}), costumes, hats, wigs, glasses, and dim lighting. If a visible person clearly does NOT resemble any supplied reference portrait, do NOT assign them to a cast member just to fill a slot.`
        : `${opts.hasPrevFrame ? '3' : '2'}. Identify performers/characters whose face, body, animated character, CGI model, or masked persona is present in this scene.`,
    opts.dialogueContext
      ? `4. Use the RECENT DIALOGUE / SUBTITLES above (spoken character names and character-specific lines) to corroborate a match ONLY when the visible person's face/age/hair/build is also consistent with that character. NEVER use dialogue alone to guess a cast member whose face/hair/build contradicts the frame (e.g. a young girl should not be labeled as an adult woman or an older male co-star).`
      : `4. Do NOT confuse co-stars or duos who share scenes, and do NOT include uninvolved top-billed leads who are neither visible in the scene nor confirmed in the prior cut.`,
    `5. Be conservative and accurate: people who are only partially visible, small in the background, turned away, or don't match a reference portrait must be omitted rather than guessed. Do NOT include uninvolved top-billed actors who are neither visually matched nor confirmed by this scene. Only return matches with confidence >= 0.7. If nobody has a high-confidence match (scenery, title card, credits, empty room, unknown extra), return {"visualCheck":"...","actors":[]}.`,
    `6. OCCLUDED OR BACK-OF-HEAD PEOPLE (no clear face): do NOT invent a face match. Identify them only from corroborating non-face evidence: (a) continuity with the PREVIOUS SCENE FRAME or a reference portrait (hair color/length, height, build, clothing, jewelry, props), (b) who is speaking in the dialogue/subtitles near this timestamp (the active speaker), and (c) who they are interacting with (the person facing a known character is plausibly the character that known character is talking to). Set "visibility" to "back", "profile", "partial", "silhouette" or "voice_only" and keep confidence <= 0.85. If the evidence is weak, omit them entirely. NEVER label a turned-away person as a top-billed actor whose face is not actually visible just because they share the scene.`,
    `7. For every actor set "visibility" to exactly one of: "face" (clear frontal/three-quarter face), "profile" (side view), "partial" (half face, heavy shadow, mask, out of focus), "back" (back of head/over-the-shoulder), "silhouette" (only outline), "voice_only" (heard but not visible).`,
    `8. AGE, GENDER & APPEARANCE SANITY CHECK: estimate the visible person's apparent age and set "apparentAge". Compare the visible person's skin tone/ethnicity, facial hair, hairline, age, and gender honestly against their reference photo: a child must NEVER be returned as an adult, a woman must NEVER be returned as a man, and a person whose face/skin tone/ethnicity/facial hair does NOT match the reference photo must NEVER be returned. Set "ageMatch", "genderMatch", and "appearanceMatch" honestly to true/false. If ANY of those three is false, OMIT that person entirely instead of returning them.`,
    `9. Output ONLY "name" and "character" (string), NEVER numeric IDs.`,
    ``,
    `Return ONLY valid JSON: {"visualCheck":"1-2 concise sentences describing who is visibly on screen or in the scene","actors":[{"name":"...","character":"...","roleKind":"live_action|in_scene|voice|animated|cgi|masked","visibility":"face|profile|partial|back|silhouette|voice_only","apparentAge":35,"ageMatch":true,"genderMatch":true,"appearanceMatch":true,"confidence":0.9,"bio":"1 concise sentence"}]}`,
  );

  return lines.filter(Boolean).join('\n');
}

function normalizePersonName(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function namesMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const aTokens = a.split(' ').filter(Boolean);
  const bTokens = b.split(' ').filter(Boolean);
  if (aTokens.length === 0 || bTokens.length === 0) return false;
  if (aTokens.length === 1 && aTokens[0].length < 4) return false;
  if (bTokens.length === 1 && bTokens[0].length < 4) return false;
  if (a.includes(b) || b.includes(a)) {
    const shorter = a.length <= b.length ? a : b;
    return shorter.length >= 4;
  }
  const setA = new Set(aTokens);
  const setB = new Set(bTokens);
  const shared = [...setA].filter((t) => setB.has(t)).length;
  return shared >= Math.min(setA.size, setB.size) && shared >= 2;
}

function matchCastMember(
  rawId: unknown,
  rawName: unknown,
  rawChar: unknown,
  cast: CastMember[],
): CastMember | undefined {
  const nameNorm = normalizePersonName(rawName);
  if (nameNorm) {
    const exact = cast.find((c) => normalizePersonName(c.name) === nameNorm);
    if (exact) return exact;
    const fuzzy = cast.find((c) => namesMatch(normalizePersonName(c.name), nameNorm));
    if (fuzzy) return fuzzy;
  }

  const charNorm = normalizePersonName(rawChar);
  if (charNorm && charNorm.length >= 3) {
    const exactChar = cast.find((c) => normalizePersonName(c.character) === charNorm);
    if (exactChar) return exactChar;
    const partialChar = cast.find((c) => {
      const castChar = normalizePersonName(c.character);
      return castChar.length >= 3 && (castChar.includes(charNorm) || charNorm.includes(castChar));
    });
    if (partialChar) return partialChar;
  }

  // Only trust a model-provided numeric ID when there is no conflicting name.
  // LLMs frequently hallucinate plausible-looking TMDB IDs for the wrong person.
  const numericId = Number(rawId);
  if (!nameNorm && Number.isFinite(numericId) && numericId > 0) {
    const byId = cast.find((c) => c.id === numericId);
    if (byId) return byId;
  }
  return undefined;
}

function parseActorsResult(
  text: string,
  cast: CastMember[],
): { ok: boolean; actors: XRayIdentifiedActor[] } {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return { ok: false, actors: [] };
  try {
    const parsed = JSON.parse(match[0]) as { actors?: Array<Partial<XRayIdentifiedActor>> };
    if (!Array.isArray(parsed.actors)) return { ok: false, actors: [] };
    const filtered = parsed.actors.filter(
      (a) =>
        (Boolean(String(a.name ?? '').trim()) || Boolean(String(a.character ?? '').trim())) &&
        (typeof a.confidence !== 'number' || a.confidence >= 0.7),
    );
    const actors = filtered.map((a) => {
      const matchedCast = matchCastMember(a.id, a.name, a.character, cast);
      const rawName = String(a.name ?? '').trim();
      const resolvedName = matchedCast?.name ?? (rawName || 'Unknown');
      const resolvedCharacter =
        String(a.character ?? '').trim() || matchedCast?.character || 'Featured Role';
      const visibility = normalizeVisibility(a.visibility);
      const rawConfidence = typeof a.confidence === 'number' ? a.confidence : 0.85;
      const apparentGenderRaw = String(a.apparentGender ?? '').toLowerCase();
      const apparentGender =
        apparentGenderRaw === 'male' || apparentGenderRaw === 'female'
          ? (apparentGenderRaw as 'male' | 'female')
          : undefined;
      return {
        // id 0 = not present in the supplied cast; resolved (or marked unclickable) later.
        id: matchedCast?.id ?? 0,
        name: resolvedName,
        character: resolvedCharacter,
        profilePath: matchedCast?.profilePath,
        roleKind: a.roleKind ?? matchedCast?.roleKind ?? 'live_action',
        visibility,
        apparentAge:
          typeof a.apparentAge === 'number' && Number.isFinite(a.apparentAge)
            ? Math.max(0, Math.min(110, Math.round(a.apparentAge)))
            : undefined,
        apparentGender,
        ageMatch: typeof a.ageMatch === 'boolean' ? a.ageMatch : undefined,
        genderMatch: typeof a.genderMatch === 'boolean' ? a.genderMatch : undefined,
        appearanceMatch: typeof a.appearanceMatch === 'boolean' ? a.appearanceMatch : undefined,
        // Non-face identifications are inferences from clothing/build/voice, so they
        // must never be presented with face-match certainty.
        confidence: visibility === 'face' ? rawConfidence : Math.min(rawConfidence, 0.85),
        bio: a.bio || `${resolvedName} portrays ${resolvedCharacter}.`,
      };
    });
    // Never return more than 4 cast members for a single frame — if the model
    // hedges by returning a crowd of guesses, keep only the top confident match(es).
    actors.sort((a, b) => b.confidence - a.confidence);
    return { ok: true, actors: actors.slice(0, 4) };
  } catch {
    return { ok: false, actors: [] };
  }
}

const XRAY_VISIBILITY_VALUES: readonly XRayVisibility[] = [
  'face',
  'profile',
  'partial',
  'back',
  'silhouette',
  'voice_only',
];

/** Normalizes the model's free-form visibility hint to a known enum value. */
function normalizeVisibility(value: unknown): XRayVisibility {
  const raw = String(value ?? '')
    .toLowerCase()
    .trim();
  if ((XRAY_VISIBILITY_VALUES as readonly string[]).includes(raw)) {
    return raw as XRayVisibility;
  }
  if (/back|behind|rear|turned|over.?the.?shoulder/.test(raw)) return 'back';
  if (/profile|side.?view/.test(raw)) return 'profile';
  if (/partial|shadow|mask|blur|occlu|half/.test(raw)) return 'partial';
  if (/silhouette|outline|shape/.test(raw)) return 'silhouette';
  if (/voice|heard|off.?screen/.test(raw)) return 'voice_only';
  return 'face';
}

/**
 * Deterministic post-verification of the model's actor list:
 * - one entry per cast member / name,
 * - conflicting character attribution is dropped,
 * - non-face matches are limited and require strong evidence,
 * - hard cap on how many people a single frame may claim.
 */
function verifySceneActors(
  actors: XRayIdentifiedActor[],
  cast: CastMember[],
  opts: { maxActors: number; allowAmbiguous?: boolean },
): XRayIdentifiedActor[] {
  const castIds = new Set(cast.map((c) => c.id));
  const seenIds = new Set<number>();
  const seenNames = new Set<string>();
  const kept: XRayIdentifiedActor[] = [];
  let nonFaceCount = 0;

  const sorted = [...actors].sort((a, b) => {
    const aAmbiguous = a.visibility && a.visibility !== 'face' ? 1 : 0;
    const bAmbiguous = b.visibility && b.visibility !== 'face' ? 1 : 0;
    if (aAmbiguous !== bAmbiguous) return aAmbiguous - bAmbiguous;
    return b.confidence - a.confidence;
  });

  for (const actor of sorted) {
    if (kept.length >= opts.maxActors) break;

    // Age/gender/appearance sanity: reject adult/child, gender, or clear headshot mismatch.
    if (actor.ageMatch === false || actor.genderMatch === false || actor.appearanceMatch === false) {
      continue;
    }

    if (actor.id > 0) {
      if (!castIds.has(actor.id) || seenIds.has(actor.id)) continue;
      const charNorm = normalizePersonName(actor.character);
      if (charNorm.length >= 3) {
        const conflicting = cast.find(
          (c) => c.id !== actor.id && normalizePersonName(c.character) === charNorm,
        );
        // The model named actor A but described a character played by B: distrust it
        // unless the model is overwhelmingly confident.
        if (conflicting && actor.confidence < 0.97) continue;
      }
      seenIds.add(actor.id);
    } else {
      const nameNorm = normalizePersonName(actor.name);
      if (!nameNorm || nameNorm === 'unknown' || seenNames.has(nameNorm)) continue;
      seenNames.add(nameNorm);
    }

    if (actor.visibility && actor.visibility !== 'face') {
      if (actor.confidence < 0.78) continue;
      const limit = opts.allowAmbiguous ? 2 : 1;
      if (nonFaceCount >= limit) continue;
      nonFaceCount++;
    }

    kept.push(actor);
  }

  return kept;
}

/** Drops duplicate cast entries that can appear after unmatched names resolve to a cast ID. */
function dedupeActorsById(actors: XRayIdentifiedActor[]): XRayIdentifiedActor[] {
  const best = new Map<string, XRayIdentifiedActor>();
  for (const actor of actors) {
    const key = actor.id > 0 ? `id:${actor.id}` : `name:${normalizePersonName(actor.name)}`;
    const existing = best.get(key);
    if (!existing || actor.confidence > existing.confidence) best.set(key, actor);
  }
  return [...best.values()].sort((a, b) => b.confidence - a.confidence);
}

interface TmdbPersonSearchResult {
  id: number;
  name: string;
  profile_path?: string | null;
  known_for_department?: string;
  popularity?: number;
  known_for?: Array<{
    media_type?: string;
    title?: string;
    name?: string;
    release_date?: string;
    first_air_date?: string;
  }>;
}

function scoreTmdbPersonCandidate(
  candidate: TmdbPersonSearchResult,
  body: AnalyzeBody,
  nameNorm: string,
): number {
  const candidateNorm = normalizePersonName(candidate.name);
  if (!candidateNorm) return -1;

  let nameScore = 0;
  if (candidateNorm === nameNorm) {
    nameScore = 100;
  } else {
    const qTokens = nameNorm.split(' ').filter(Boolean);
    const cTokens = candidateNorm.split(' ').filter(Boolean);
    const qSet = new Set(qTokens);
    const cSet = new Set(cTokens);
    const shared = [...qSet].filter((t) => cSet.has(t)).length;
    const minLen = Math.min(qTokens.length, cTokens.length);
    if (minLen === 0 || shared < minLen || (qTokens.length < 2 && cTokens.length < 2)) {
      return -1;
    }
    const ratio = shared / Math.max(qTokens.length, cTokens.length);
    if (ratio < 0.75) return -1;
    nameScore = Math.round(ratio * 75);
  }

  let score = nameScore;
  if (candidate.known_for_department === 'Acting' || candidate.known_for_department === 'Sound') {
    score += 8;
  }

  const titleNorm = normalizePersonName(body.title);
  const year = Number(body.releaseYear);
  if (titleNorm && Array.isArray(candidate.known_for)) {
    for (const credit of candidate.known_for) {
      const creditTitle = normalizePersonName(credit.title ?? credit.name ?? '');
      if (creditTitle && namesMatch(creditTitle, titleNorm)) {
        score += 55;
        if (Number.isFinite(year) && year > 0) {
          const dateText = credit.release_date ?? credit.first_air_date ?? '';
          const creditYear = Number(dateText.slice(0, 4));
          if (Number.isFinite(creditYear) && Math.abs(creditYear - year) <= 1) {
            score += 20;
          }
        }
      }
    }
  }

  if (typeof candidate.popularity === 'number' && Number.isFinite(candidate.popularity)) {
    score += Math.min(10, Math.max(0, candidate.popularity) / 15);
  }
  return score;
}

async function resolveUnmatchedActors(
  actors: XRayIdentifiedActor[],
  body: AnalyzeBody,
  env: WorkerEnv,
  tmdbKey?: string,
): Promise<XRayIdentifiedActor[]> {
  const unresolved = actors.filter((a) => a.id <= 0 && normalizePersonName(a.name));
  if (unresolved.length === 0 || !tmdbKey) {
    return actors.map((a) => (a.id > 0 ? a : { ...a, id: 0 }));
  }

  const titleNorm = normalizePersonName(body.title).slice(0, 60);
  const uniqueNames = new Map<string, Promise<{ id: number; profilePath?: string } | null>>();

  const lookup = (name: string, nameNorm: string) => {
    const cacheKey = `xray:person:v1:${nameNorm}:${titleNorm}:${body.releaseYear ?? ''}`;
    let pending = uniqueNames.get(cacheKey);
    if (pending) return pending;
    pending = (async () => {
      const cached = await getCachedJson<{ id: number; profilePath?: string } | null>(env, cacheKey);
      if (cached) return cached.id > 0 ? cached : null;

      try {
        const url =
          'https://api.themoviedb.org/3/search/person' +
          `?api_key=${encodeURIComponent(tmdbKey)}&include_adult=false&language=en-US&page=1` +
          `&query=${encodeURIComponent(name)}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
        if (!res.ok) return null;
        const data = (await res.json()) as { results?: TmdbPersonSearchResult[] };
        const candidates = data.results ?? [];
        let best: { result: TmdbPersonSearchResult; score: number } | null = null;
        for (const result of candidates) {
          if (!result || !Number.isFinite(result.id) || result.id <= 0) continue;
          const score = scoreTmdbPersonCandidate(result, body, nameNorm);
          if (score <= 0) continue;
          if (!best || score > best.score) best = { result, score };
        }
        // Require the candidate to be corroborated by a matching known-for credit
        // (name alone is too weak: it links unrelated people with similar names).
        if (!best || best.score < 100) {
          await setCachedJson(env, cacheKey, { id: 0 }, 3600);
          return null;
        }
        const resolved = {
          id: best.result.id,
          profilePath: best.result.profile_path
            ? `https://image.tmdb.org/t/p/w185${best.result.profile_path}`
            : undefined,
        };
        await setCachedJson(env, cacheKey, resolved, 7 * 86400);
        return resolved;
      } catch {
        return null;
      }
    })();
    uniqueNames.set(cacheKey, pending);
    return pending;
  };

  await Promise.all(
    unresolved.map(async (actor) => {
      const nameNorm = normalizePersonName(actor.name);
      const resolved = await lookup(actor.name, nameNorm);
      if (resolved && resolved.id > 0) {
        actor.id = resolved.id;
        if (!actor.profilePath && resolved.profilePath) actor.profilePath = resolved.profilePath;
      } else {
        actor.id = 0;
      }
    }),
  );

  return actors;
}

const MAX_BASE64_IMAGE_CHARS = 2_600_000;

function cleanBase64Image(frameBase64?: string): { mimeType: string; data: string } | null {
  if (!frameBase64) return null;
  const trimmed = frameBase64.trim();
  if (trimmed.length < 64 || trimmed.length > MAX_BASE64_IMAGE_CHARS) return null;
  const dataUrlMatch = trimmed.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
  if (dataUrlMatch && dataUrlMatch[2].length >= 64) {
    return { mimeType: dataUrlMatch[1], data: dataUrlMatch[2] };
  }
  return { mimeType: 'image/jpeg', data: trimmed };
}

function resolveEffectiveVisionMode(c: {
  req: { header: (name: string) => string | undefined };
  env: WorkerEnv;
}): { mode: string; hasUserByok: boolean } {
  const headerMode = c.req.header('X-Vision-Provider')?.trim().toLowerCase();
  const hasUserByok = Boolean(
    c.req.header('X-Gemini-Key')?.trim() ||
      c.req.header('X-Groq-Key')?.trim() ||
      (c.req.header('X-Custom-AI-Url')?.trim() && c.req.header('X-Custom-AI-Key')?.trim()),
  );

  if (headerMode && headerMode !== 'auto') {
    return { mode: headerMode, hasUserByok };
  }
  if (hasUserByok || headerMode === 'auto') {
    return { mode: 'auto', hasUserByok };
  }
  return { mode: (c.env.VISION_PROVIDER || 'auto').toLowerCase(), hasUserByok: false };
}

const WORKERS_AI_VISION_MODELS = [
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/google/gemma-3-12b-it',
  '@cf/llava-hf/llava-1.5-7b-hf',
] as const;

function base64ToByteArray(b64: string): number[] {
  const binary = atob(b64);
  const out = new Array<number>(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function extractWorkersAiText(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  const rec = result as Record<string, unknown>;
  if (typeof rec.response === 'string') return rec.response;
  if (typeof rec.description === 'string') return rec.description;
  const choices = rec.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const msg = (choices[0] as { message?: { content?: unknown } })?.message;
    const content = msg?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((part) => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
        .join('');
    }
  }
  return '';
}

function buildOpenAiContentParts(
  prompt: string,
  image: { mimeType: string; data: string },
  portraits: CastReferencePortrait[] = [],
  extraImages?: ExtraSceneImages,
  maxTotalImages = 5,
): Array<Record<string, unknown>> {
  const sceneImageCount =
    1 +
    (extraImages?.zoomCrop ? 1 : 0) +
    (extraImages?.previousFrame ? 1 : 0) +
    (extraImages?.castSheet ? 1 : 0);
  const maxPortraits = extraImages?.castSheet ? 0 : Math.max(0, maxTotalImages - sceneImageCount);

  const content: Array<Record<string, unknown>> = [
    { type: 'text', text: prompt },
    { type: 'text', text: 'PAUSED VIDEO FRAME TO ANALYZE:' },
    { type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data}` } },
  ];
  if (extraImages?.zoomCrop) {
    content.push({
      type: 'text',
      text: 'ZOOMED PERSON CROP (high-resolution close-up of the specific person selected by the viewer):',
    });
    content.push({
      type: 'image_url',
      image_url: { url: `data:${extraImages.zoomCrop.mimeType};base64,${extraImages.zoomCrop.data}` },
    });
  }
  if (extraImages?.previousFrame) {
    content.push({
      type: 'text',
      text: `PREVIOUS SCENE FRAME (captured ~${Math.round(extraImages.previousFrameDeltaSec ?? 3.5)}s earlier for camera-cut & clothing continuity):`,
    });
    content.push({
      type: 'image_url',
      image_url: {
        url: `data:${extraImages.previousFrame.mimeType};base64,${extraImages.previousFrame.data}`,
      },
    });
  }
  if (extraImages?.castSheet) {
    content.push({
      type: 'text',
      text: `LABELED CAST REFERENCE SHEET (${extraImages.castSheet.count ?? 'top'} billed actors — each tile shows the actor's face with their exact Name and Character printed directly underneath):`,
    });
    content.push({
      type: 'image_url',
      image_url: {
        url: `data:${extraImages.castSheet.mimeType};base64,${extraImages.castSheet.data}`,
      },
    });
  }
  for (const p of portraits.slice(0, maxPortraits)) {
    content.push({
      type: 'text',
      text: `Reference Portrait — ${p.cast.name} as "${p.cast.character}":`,
    });
    content.push({
      type: 'image_url',
      image_url: { url: `data:${p.mimeType};base64,${p.data}` },
    });
  }
  return content;
}

async function invokeWorkersAiModel(
  env: WorkerEnv,
  model: string,
  prompt: string,
  image: { mimeType: string; data: string },
  portraits: CastReferencePortrait[] = [],
  extraImages?: ExtraSceneImages,
  maxTokens = 320,
): Promise<string> {
  if (!env.AI) throw new Error('Workers AI binding unavailable');

  if (model.includes('llava-1.5')) {
    const primary = extraImages?.zoomCrop ?? image;
    const raw = await env.AI.run(model, {
      image: base64ToByteArray(primary.data),
      prompt,
      max_tokens: maxTokens,
    });
    return extractWorkersAiText(raw);
  }

  const hasExtras =
    portraits.length > 0 ||
    Boolean(extraImages?.zoomCrop || extraImages?.previousFrame || extraImages?.castSheet);
  const fullContent = buildOpenAiContentParts(prompt, image, portraits, extraImages, 4);

  try {
    const raw = await env.AI.run(model, {
      messages: [{ role: 'user', content: fullContent }],
      max_tokens: maxTokens,
    });
    const text = extractWorkersAiText(raw);
    if (text.trim()) return text;
    if (!hasExtras) return text;
  } catch (err) {
    if (!hasExtras) throw err;
  }

  // Fallback to single scene frame if the model rejects multi-image content arrays
  const primary = extraImages?.zoomCrop ?? image;
  const raw = await env.AI.run(model, {
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:${primary.mimeType};base64,${primary.data}` } },
        ],
      },
    ],
    max_tokens: maxTokens,
  });
  return extractWorkersAiText(raw);
}

async function runWorkersAiVision(
  env: WorkerEnv,
  prompt: string,
  image: { mimeType: string; data: string },
  cast: CastMember[],
  portraits: CastReferencePortrait[] = [],
  extraImages?: ExtraSceneImages,
): Promise<VisionAttemptResult> {
  if (!env.AI) return { ok: false, actors: [], error: 'Workers AI binding unavailable' };
  const errors: string[] = [];

  for (const model of WORKERS_AI_VISION_MODELS) {
    try {
      const text = await invokeWorkersAiModel(env, model, prompt, image, portraits, extraImages, 320);
      if (!text.trim()) {
        errors.push(`${model}: empty response`);
        continue;
      }
      const parsed = parseActorsResult(text, cast);
      if (!parsed.ok) {
        errors.push(`${model}: non-JSON output`);
        continue;
      }
      return { ok: true, actors: parsed.actors, model };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Workers AI error';
      errors.push(`${model}: ${msg.slice(0, 120)}`);
    }
  }

  return {
    ok: false,
    actors: [],
    error: errors[0] ?? 'All Workers AI vision models failed',
  };
}

async function testWorkersAiVision(env: WorkerEnv): Promise<{
  ok: boolean;
  provider: 'workers_ai';
  model?: string;
  visionVerified: boolean;
  error?: string;
}> {
  if (!env.AI) {
    return {
      ok: false,
      provider: 'workers_ai',
      visionVerified: false,
      error: 'Workers AI binding unavailable',
    };
  }
  const testImage = { mimeType: 'image/jpeg', data: TEST_JPEG_BASE64 };
  const prompt = 'Respond only with JSON: {"actors":[]}';
  const errors: string[] = [];

  for (const model of WORKERS_AI_VISION_MODELS) {
    try {
      const text = await invokeWorkersAiModel(env, model, prompt, testImage, [], undefined, 32);
      if (text.trim()) {
        return {
          ok: true,
          provider: 'workers_ai',
          model,
          visionVerified: true,
        };
      }
      errors.push(`${model}: empty response`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Workers AI error';
      errors.push(`${model}: ${msg.slice(0, 120)}`);
    }
  }

  return {
    ok: false,
    provider: 'workers_ai',
    visionVerified: false,
    error: errors.join(' | ').slice(0, 320),
  };
}

const PREFERRED_GROQ_VISION_MODELS = [
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'qwen/qwen3.8-27b',
  'qwen/qwen3-vl-32b-instruct',
];

async function discoverGroqVisionModels(
  apiKey: string,
  env: WorkerEnv,
  bypassCache = false,
): Promise<{ models: string[]; authError?: string; allModelCount?: number }> {
  const cacheKey = 'groq:vision-models:v3';
  if (!bypassCache) {
    const cached = await getCachedJson<string[]>(env, cacheKey);
    if (cached && cached.length > 0) {
      return { models: cached };
    }
  }

  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5000),
    });

    if (res.status === 401 || res.status === 403) {
      return {
        models: [],
        authError: `Groq API key rejected (HTTP ${res.status}). Verify your gsk_ key at console.groq.com.`,
      };
    }

    if (!res.ok) {
      return {
        models: [
          'meta-llama/llama-4-maverick-17b-128e-instruct',
          'meta-llama/llama-4-scout-17b-16e-instruct',
        ],
      };
    }

    const payload = (await res.json()) as { data?: Array<{ id?: string; active?: boolean }> };
    const activeIds = (payload.data ?? [])
      .filter((m) => m.id && m.active !== false)
      .map((m) => m.id as string);

    const picked: string[] = [];
    for (const pref of PREFERRED_GROQ_VISION_MODELS) {
      if (activeIds.includes(pref) && !picked.includes(pref)) {
        picked.push(pref);
      }
    }

    for (const id of activeIds) {
      if (picked.includes(id)) continue;
      if (
        /(qwen3|qwen.*vl|vision|multimodal|omni|llama-4|pixtral|gemma-3|gemma-4|scout|maverick)/i.test(id) &&
        !/(whisper|tts|guard|playai|orpheus|embed|safeguard)/i.test(id)
      ) {
        picked.push(id);
      }
    }

    if (picked.length > 0) {
      await setCachedJson(env, cacheKey, picked, 1800);
      return { models: picked, allModelCount: activeIds.length };
    }

    return { models: [], allModelCount: activeIds.length, sampleIds: activeIds.slice(0, 5) } as {
      models: string[];
      authError?: string;
      allModelCount?: number;
      sampleIds?: string[];
    };
  } catch {
    return {
      models: [
        'meta-llama/llama-4-maverick-17b-128e-instruct',
        'meta-llama/llama-4-scout-17b-16e-instruct',
      ],
    };
  }
}

const GEMINI_FALLBACK_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
];

function parseGeminiVersionScore(modelId: string): number {
  const m = modelId.match(/gemini-(\d+)(?:\.(\d+))?/i);
  if (!m) return 0;
  const major = Number(m[1] || 0);
  const minor = Number(m[2] || 0);
  return major * 100 + minor;
}

function rankGeminiVisionModel(id: string): number {
  const lower = id.toLowerCase();
  const isBlockedSpecialty = /(thinking|image-generation|tts|audio|live|computer-use)/i.test(lower);
  const isFlashLite = /flash-lite/i.test(lower) && !isBlockedSpecialty;
  const isFreeFlashOrHydrogen =
    !isFlashLite && /(flash|hydrogen)/i.test(lower) && !isBlockedSpecialty;
  const isGemmaMultimodal = /gemma-(?:3|4)/i.test(lower) && !/gemma-2/i.test(lower);

  // Tier 0: Flash-Lite (fastest Free Tier, minimal thinking) -> Tier 1: Flash / Hydrogen -> Tier 2: Gemma 3/4 -> Tier 3: Carbon/Neon/Pro
  let score = isFlashLite
    ? 20_000_000
    : isFreeFlashOrHydrogen
      ? 10_000_000
      : isGemmaMultimodal
        ? 5_000_000
        : 0;
  score += parseGeminiVersionScore(lower) * 1000;

  if (lower.includes('flash-lite-latest')) score += 480;
  else if (lower.includes('flash-lite')) score += 550;
  else if (lower.includes('flash-latest')) score += 450;
  else if (lower.includes('flash')) score += 500;
  else if (lower.includes('hydrogen')) score += 480;
  else if (lower.includes('pro')) score += 200;

  if (lower.includes('-exp') || lower.includes('-preview')) score -= 20;
  if (/-\d{3,4}(?:\b|$)|-\d{2}-\d{4}(?:\b|$)/.test(lower)) score -= 30;
  if (lower.includes('8b')) score -= 30;
  return score;
}

function buildGeminiThinkingConfigs(
  model: string,
  mode: 'probe' | 'analyze' = 'probe',
): Array<Record<string, unknown>> {
  const lower = model.toLowerCase();
  const score = parseGeminiVersionScore(lower);
  if (mode === 'analyze') {
    if (score >= 300 || lower.includes('latest')) {
      return [
        { thinkingConfig: { thinkingLevel: 'low' } },
        ...(lower.includes('flash-lite')
          ? [{ thinkingConfig: { thinkingLevel: 'minimal' } }, { thinkingConfig: { thinkingBudget: 0 } }]
          : []),
        {},
      ];
    }
    return [{ thinkingConfig: { thinkingBudget: 0 } }, {}];
  }
  if (lower.includes('flash-lite')) {
    if (score >= 300 || lower.includes('latest')) {
      return [
        { thinkingConfig: { thinkingLevel: 'minimal' } },
        { thinkingConfig: { thinkingBudget: 0 } },
        {},
      ];
    }
    return [{ thinkingConfig: { thinkingBudget: 0 } }, {}];
  }
  // Gemini 3.x & 4.x Flash/Hydrogen reject `thinkingBudget` and `minimal` and default to high/medium thinking
  if (score >= 300) {
    return [{ thinkingConfig: { thinkingLevel: 'low' } }, {}];
  }
  return [{ thinkingConfig: { thinkingBudget: 0 } }, {}];
}

function getGeminiFamilyKey(modelId: string): string {
  return modelId
    .toLowerCase()
    .replace(/(?:-preview|-exp)(?:-[a-z0-9-]+)?$/i, '')
    .replace(/-\d{2}-\d{4}$|-\d{3,4}$/i, '');
}

function pickDiverseGeminiCandidates(models: string[], limit: number): string[] {
  const picked: string[] = [];
  const seenFamilies = new Set<string>();
  for (const m of models) {
    if (picked.length >= limit) break;
    const fam = getGeminiFamilyKey(m);
    if (!seenFamilies.has(fam)) {
      seenFamilies.add(fam);
      picked.push(m);
    }
  }
  for (const m of models) {
    if (picked.length >= limit) break;
    if (!picked.includes(m)) {
      picked.push(m);
    }
  }
  return picked;
}

async function getApiKeyHash(apiKey: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(apiKey));
  return Array.from(new Uint8Array(digest))
    .slice(0, 4)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function getGeminiKeyHash(apiKey: string): Promise<string> {
  return getApiKeyHash(apiKey);
}

function extractGoogleErrorMessage(rawText: string, status: number): string {
  try {
    const parsed = JSON.parse(rawText) as { error?: { message?: string; status?: string } };
    if (parsed.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // Plain text fallback
  }
  return rawText.slice(0, 160) || `HTTP ${status}`;
}

async function discoverGeminiVisionModels(
  apiKey: string,
  env: WorkerEnv,
  bypassCache = false,
): Promise<{ models: string[]; authError?: string; allModelCount?: number }> {
  const cacheKey = 'gemini:vision-models:v3';
  if (!bypassCache) {
    const cached = await getCachedJson<string[]>(env, cacheKey);
    if (cached && cached.length > 0) {
      return { models: cached };
    }
  }

  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(5000),
    });

    if (res.status === 400 || res.status === 401 || res.status === 403) {
      const txt = await res.text();
      const msg = extractGoogleErrorMessage(txt, res.status);
      return {
        models: [],
        authError: `Gemini API key rejected (HTTP ${res.status}): ${msg}`,
      };
    }

    if (!res.ok) {
      return { models: GEMINI_FALLBACK_MODELS };
    }

    const payload = (await res.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };

    const rawModels = payload.models ?? [];
    const filtered = rawModels
      .filter((m) => {
        if (!m.name) return false;
        const methods = m.supportedGenerationMethods ?? [];
        if (methods.length > 0 && !methods.includes('generateContent')) return false;
        const shortId = m.name.replace(/^models\//, '');
        return !/(embedding|aqa|imagen|veo|tts|audio|live|learnlm|robotics|computer-use|deep-research|bison|gecko|gemma-2|image-generation|thinking)/i.test(
          shortId,
        );
      })
      .map((m) => (m.name as string).replace(/^models\//, ''));

    const uniqueSorted = [...new Set(filtered)].sort(
      (a, b) => rankGeminiVisionModel(b) - rankGeminiVisionModel(a),
    );

    if (uniqueSorted.length > 0) {
      await setCachedJson(env, cacheKey, uniqueSorted, 1800);
      return { models: uniqueSorted, allModelCount: rawModels.length };
    }

    return { models: [], allModelCount: rawModels.length };
  } catch {
    return { models: GEMINI_FALLBACK_MODELS };
  }
}

async function runGeminiVision(
  apiKey: string | undefined,
  env: WorkerEnv,
  prompt: string,
  image: { mimeType: string; data: string },
  cast: CastMember[],
  portraits: CastReferencePortrait[] = [],
  extraImages?: ExtraSceneImages,
): Promise<VisionAttemptResult> {
  if (!apiKey) return { ok: false, actors: [], error: 'No Gemini API key' };
  const discovered = await discoverGeminiVisionModels(apiKey, env, false);
  if (discovered.authError) {
    return { ok: false, actors: [], error: discovered.authError };
  }

  const keyHash = await getGeminiKeyHash(apiKey);
  const workingCacheKey = `gemini:working-model:v1:${keyHash}`;
  const cachedWorking = await getCachedJson<string>(env, workingCacheKey);
  const pool = discovered.models.length > 0 ? discovered.models : GEMINI_FALLBACK_MODELS;
  const diverse = pickDiverseGeminiCandidates(pool, 6);
  const models = cachedWorking
    ? [cachedWorking, ...diverse.filter((m) => m !== cachedWorking)].slice(0, 6)
    : diverse;
  let lastError = 'Gemini request failed';

  const parts: Array<Record<string, unknown>> = [
    { text: prompt },
    { text: 'PAUSED VIDEO FRAME TO ANALYZE:' },
    { inline_data: { mime_type: image.mimeType, data: image.data } },
  ];
  if (extraImages?.zoomCrop) {
    parts.push({
      text: 'ZOOMED PERSON CROP (high-resolution close-up of the specific person selected by the viewer):',
    });
    parts.push({
      inline_data: { mime_type: extraImages.zoomCrop.mimeType, data: extraImages.zoomCrop.data },
    });
  }
  if (extraImages?.previousFrame) {
    parts.push({
      text: `PREVIOUS SCENE FRAME (captured ~${Math.round(extraImages.previousFrameDeltaSec ?? 3.5)}s earlier for camera-cut & clothing continuity):`,
    });
    parts.push({
      inline_data: {
        mime_type: extraImages.previousFrame.mimeType,
        data: extraImages.previousFrame.data,
      },
    });
  }
  if (extraImages?.castSheet) {
    parts.push({
      text: `LABELED CAST REFERENCE SHEET (${extraImages.castSheet.count ?? 'top'} billed actors — each tile shows the actor's face with their exact Name and Character printed directly underneath):`,
    });
    parts.push({
      inline_data: {
        mime_type: extraImages.castSheet.mimeType,
        data: extraImages.castSheet.data,
      },
    });
  }
  const sceneImageCount =
    1 +
    (extraImages?.zoomCrop ? 1 : 0) +
    (extraImages?.previousFrame ? 1 : 0) +
    (extraImages?.castSheet ? 1 : 0);
  const maxGeminiPortraits = extraImages?.castSheet ? 0 : Math.max(0, 6 - sceneImageCount);
  for (const p of portraits.slice(0, maxGeminiPortraits)) {
    parts.push({ text: `Reference Portrait — ${p.cast.name} as "${p.cast.character}":` });
    parts.push({ inline_data: { mime_type: p.mimeType, data: p.data } });
  }

  for (const model of models) {
    const thinkingConfigs = buildGeminiThinkingConfigs(model, 'analyze');
    let thinkingIdx = 0;
    let withJsonMime = true;
    for (let attempt = 0; attempt < thinkingConfigs.length + 1; attempt++) {
      const thinkingExtra = thinkingConfigs[Math.min(thinkingIdx, thinkingConfigs.length - 1)] ?? {};
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: {
                ...(withJsonMime ? { responseMimeType: 'application/json' } : {}),
                ...thinkingExtra,
                temperature: 0.15,
                maxOutputTokens: 1024,
              },
            }),
            signal: AbortSignal.timeout(15000),
          },
        );
        if (!res.ok) {
          const txt = await res.text();
          const errMsg = extractGoogleErrorMessage(txt, res.status);
          lastError = `${model} HTTP ${res.status}: ${errMsg}`;
          if (
            res.status === 401 ||
            res.status === 403 ||
            (res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(txt))
          ) {
            return { ok: false, actors: [], model, error: lastError };
          }
          if (res.status === 400) {
            let adjusted = false;
            if (
              thinkingIdx + 1 < thinkingConfigs.length &&
              /thinkingConfig|thinking_level|thinkingLevel|thinking_budget|thinkingBudget|Unknown name|not supported/i.test(
                txt,
              )
            ) {
              thinkingIdx++;
              adjusted = true;
            }
            if (withJsonMime && /responseMimeType|JSON/i.test(txt)) {
              withJsonMime = false;
              adjusted = true;
            }
            if (adjusted) continue;
          }
          break;
        }
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        const parsed = parseActorsResult(text, cast);
        if (parsed.ok) {
          await setCachedJson(env, workingCacheKey, model, 3600);
          return { ok: true, actors: parsed.actors, model };
        }
        lastError = `${model} returned unparseable JSON`;
        break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Gemini timeout';
        break;
      }
    }
  }
  return { ok: false, actors: [], error: lastError };
}

interface GeminiProbeResult {
  ok: boolean;
  model: string;
  status?: number;
  fatalAuth?: boolean;
  error?: string;
}

async function probeGeminiModel(
  apiKey: string,
  model: string,
  visionPrompt: string,
  timeoutMs = 10000,
): Promise<GeminiProbeResult> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const configs = buildGeminiThinkingConfigs(model).map((extra) => ({
    maxOutputTokens: 128,
    ...extra,
  }));

  for (let i = 0; i < configs.length; i++) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: visionPrompt },
                { inline_data: { mime_type: 'image/jpeg', data: TEST_JPEG_BASE64 } },
              ],
            },
          ],
          generationConfig: configs[i],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.ok) {
        return { ok: true, model };
      }

      const txt = await res.text();
      if (
        i + 1 < configs.length &&
        res.status === 400 &&
        /thinkingConfig|thinking_level|thinkingLevel|thinking_budget|thinkingBudget|Unknown name|not supported/i.test(
          txt,
        )
      ) {
        continue;
      }

      const errMsg = extractGoogleErrorMessage(txt, res.status);
      const fatalAuth =
        res.status === 401 ||
        res.status === 403 ||
        (res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(txt));
      return {
        ok: false,
        model,
        status: res.status,
        fatalAuth,
        error: `Gemini HTTP ${res.status} (${model}): ${errMsg}`,
      };
    } catch (err) {
      const isAbort = err instanceof Error && /abort|timeout/i.test(err.name + ' ' + err.message);
      return {
        ok: false,
        model,
        fatalAuth: false,
        error: isAbort
          ? `${model}: timed out after ${timeoutMs}ms`
          : err instanceof Error
            ? `${model}: ${err.message}`
            : `${model}: request failed`,
      };
    }
  }

  return { ok: false, model, fatalAuth: false, error: `${model}: probe failed` };
}

function findFirstOkProbe(promises: Promise<GeminiProbeResult>[]): Promise<{
  winner: GeminiProbeResult | null;
  failures: GeminiProbeResult[];
}> {
  return new Promise((resolve) => {
    if (promises.length === 0) {
      resolve({ winner: null, failures: [] });
      return;
    }
    const failures: GeminiProbeResult[] = [];
    let settled = 0;
    let resolved = false;

    for (const p of promises) {
      void p
        .then((res) => {
          settled++;
          if (resolved) return;
          if (res.ok) {
            resolved = true;
            resolve({ winner: res, failures });
            return;
          }
          failures.push(res);
          if (settled === promises.length) {
            resolved = true;
            resolve({ winner: null, failures });
          }
        })
        .catch((err) => {
          settled++;
          if (resolved) return;
          failures.push({
            ok: false,
            model: 'unknown',
            error: err instanceof Error ? err.message : 'Probe error',
          });
          if (settled === promises.length) {
            resolved = true;
            resolve({ winner: null, failures });
          }
        });
    }
  });
}

async function runOpenAiCompatVision(
  endpointUrl: string | undefined,
  apiKey: string | undefined,
  models: string[],
  prompt: string,
  image: { mimeType: string; data: string },
  cast: CastMember[],
  useMaxCompletionTokens = false,
  portraits: CastReferencePortrait[] = [],
  extraImages?: ExtraSceneImages,
  maxTotalImages = 5,
): Promise<VisionAttemptResult> {
  if (!endpointUrl || !apiKey) return { ok: false, actors: [], error: 'Missing AI endpoint or API key' };
  if (models.length === 0) return { ok: false, actors: [], error: 'No active vision models available' };
  const trimmed = endpointUrl.trim().replace(/\/+$/, '');
  const url = trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
  if (!isSafeExternalUrl(url)) return { ok: false, actors: [], error: 'Unsafe AI URL blocked' };

  const content = buildOpenAiContentParts(
    prompt,
    image,
    portraits,
    extraImages,
    maxTotalImages,
  );

  let lastError = 'Vision AI request failed';

  for (const model of models) {
    const cleanModel = model.trim() || 'gpt-4o-mini';
    let tokenField: 'max_completion_tokens' | 'max_tokens' = useMaxCompletionTokens
      ? 'max_completion_tokens'
      : 'max_tokens';
    // Qwen vision models often reject response_format: json_object with HTTP 400; skip the wasted round-trip.
    const jsonModeAttempts = /qwen/i.test(cleanModel) ? [false] : [true, false];
    for (const withJsonMode of jsonModeAttempts) {
      try {
        const { response: res } = await fetchSafeExternal(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: cleanModel,
            messages: [{ role: 'user', content }],
            [tokenField]: 320,
            temperature: 0.15,
            ...(withJsonMode ? { response_format: { type: 'json_object' } } : {}),
          }),
          signal: AbortSignal.timeout(9000),
        });
        if (res.status === 400) {
          const errTxt = await res.text();
          if (tokenField === 'max_completion_tokens' && /max_completion_tokens/i.test(errTxt)) {
            tokenField = 'max_tokens';
          }
          if (withJsonMode) continue;
          lastError = `${cleanModel} HTTP 400: ${errTxt.slice(0, 120)}`;
          break;
        }
        if (res.status === 401 || res.status === 403) {
          const txt = await res.text();
          return {
            ok: false,
            actors: [],
            error: `${cleanModel} HTTP ${res.status}: ${txt.slice(0, 120)}`,
          };
        }
        if (!res.ok) {
          const txt = await res.text();
          lastError = `${cleanModel} HTTP ${res.status}: ${txt.slice(0, 120)}`;
          break;
        }
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = json.choices?.[0]?.message?.content ?? '';
        const parsed = parseActorsResult(text, cast);
        if (parsed.ok) return { ok: true, actors: parsed.actors, model: cleanModel };
        lastError = `${cleanModel} returned non-JSON vision response`;
        break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Vision timeout';
        break;
      }
    }
  }
  return { ok: false, actors: [], error: lastError };
}

xrayRoutes.post('/test', async (c) => {
  const overrideGemini = c.req.header('X-Gemini-Key')?.trim();
  const overrideGroq = c.req.header('X-Groq-Key')?.trim();
  const customUrl = c.req.header('X-Custom-AI-Url')?.trim();
  const customKey = c.req.header('X-Custom-AI-Key')?.trim();
  const customModel = c.req.header('X-Custom-AI-Model')?.trim() || 'gpt-4o-mini';

  const effectiveGemini = overrideGemini || c.env.GEMINI_API_KEY;
  const effectiveGroq = overrideGroq || c.env.GROQ_API_KEY;
  const { mode, hasUserByok } = resolveEffectiveVisionMode(c);

  if (customUrl && !isSafeExternalUrl(customUrl)) {
    return c.json({ ok: false, provider: 'openai_compat', error: 'Unsafe custom AI URL blocked' }, 400);
  }

  const visionPrompt = 'Respond only with JSON: {"actors":[]}';

  const testGroq = async () => {
    if (!effectiveGroq) return null;
    const discovered = await discoverGroqVisionModels(effectiveGroq, c.env, true);
    if (discovered.authError) {
      return {
        ok: false,
        provider: 'groq',
        model: undefined,
        visionVerified: false,
        error: discovered.authError,
      };
    }
    if (discovered.models.length === 0) {
      const sampleList = (discovered as { sampleIds?: string[] }).sampleIds;
      const sampleNote = sampleList?.length ? ` Available models: ${sampleList.join(', ')}.` : '';
      return {
        ok: false,
        provider: 'groq',
        model: undefined,
        visionVerified: false,
        error: `Groq key authenticated (${discovered.allModelCount ?? 0} active models), but no multimodal vision model is enabled on this Groq tier.${sampleNote} Switch to Auto / Workers AI or Gemini.`,
      };
    }

    const candidates = discovered.models.slice(0, 4);
    let lastError = 'Groq Vision failed';
    for (const model of candidates) {
      try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${effectiveGroq}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: visionPrompt },
                  {
                    type: 'image_url',
                    image_url: { url: `data:image/jpeg;base64,${TEST_JPEG_BASE64}` },
                  },
                ],
              },
            ],
            max_completion_tokens: 24,
          }),
          signal: AbortSignal.timeout(9000),
        });
        if (res.ok) {
          return { ok: true, provider: 'groq', model, visionVerified: true };
        }
        const txt = await res.text();
        lastError = `Groq HTTP ${res.status} (${model}): ${txt.slice(0, 140)}`;
        if (res.status === 401 || res.status === 403) break;
      } catch (err) {
        lastError = err instanceof Error ? `Groq (${model}): ${err.message}` : `Groq (${model}) timed out`;
      }
    }
    return {
      ok: false,
      provider: 'groq',
      model: candidates[0],
      visionVerified: false,
      error: lastError,
    };
  };

  const testGemini = async () => {
    if (!effectiveGemini) return null;
    const discovered = await discoverGeminiVisionModels(effectiveGemini, c.env, true);
    if (discovered.authError) {
      return {
        ok: false,
        provider: 'gemini',
        model: undefined,
        visionVerified: false,
        error: discovered.authError,
      };
    }
    if (discovered.models.length === 0) {
      return {
        ok: false,
        provider: 'gemini',
        model: undefined,
        visionVerified: false,
        error: `Gemini key authenticated (${discovered.allModelCount ?? 0} models), but no multimodal vision generateContent model is available for this key.`,
      };
    }

    const candidates = pickDiverseGeminiCandidates(discovered.models, 4);
    const keyHash = await getGeminiKeyHash(effectiveGemini);
    const workingCacheKey = `gemini:working-model:v1:${keyHash}`;

    const { winner, failures } = await findFirstOkProbe(
      candidates.map((m) => probeGeminiModel(effectiveGemini, m, visionPrompt, 10000)),
    );
    if (winner) {
      await setCachedJson(c.env, workingCacheKey, winner.model, 3600);
      return { ok: true, provider: 'gemini', model: winner.model, visionVerified: true };
    }

    const authFail = failures.find((f) => f.fatalAuth);
    if (authFail) {
      return {
        ok: false,
        provider: 'gemini',
        model: authFail.model,
        visionVerified: false,
        error: authFail.error,
      };
    }

    return {
      ok: false,
      provider: 'gemini',
      model: candidates[0],
      visionVerified: false,
      error: failures.map((f) => f.error).filter(Boolean).join(' | ') || 'Gemini Vision failed',
    };
  };

  const testCustom = async () => {
    if (!customUrl || !customKey) return null;
    const cleanBase = customUrl.replace(/\/+$/, '');
    const url = cleanBase.endsWith('/chat/completions')
      ? cleanBase
      : `${cleanBase}/chat/completions`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${customKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: customModel,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: visionPrompt },
              {
                type: 'image_url',
                image_url: { url: `data:image/jpeg;base64,${TEST_JPEG_BASE64}` },
              },
            ],
          },
        ],
        max_tokens: 16,
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) {
      const txt = await res.text();
      return {
        ok: false,
        provider: 'openai_compat',
        model: customModel,
        visionVerified: false,
        error: `HTTP ${res.status}: ${txt.slice(0, 140)}`,
      };
    }
    return { ok: true, provider: 'openai_compat', model: customModel, visionVerified: true };
  };

  try {
    if (mode === 'groq') {
      return c.json((await testGroq()) ?? { ok: false, provider: 'groq', error: 'No Groq API key supplied' });
    }
    if (mode === 'gemini') {
      return c.json((await testGemini()) ?? { ok: false, provider: 'gemini', error: 'No Gemini API key supplied' });
    }
    if (mode === 'openai_compat') {
      return c.json(
        (await testCustom()) ?? {
          ok: false,
          provider: 'openai_compat',
          error: 'Enter Base URL & API key first',
        },
      );
    }
    if (mode === 'workers_ai') {
      return c.json(await testWorkersAiVision(c.env));
    }

    // Auto mode: test user's BYOK key(s) explicitly; NEVER lie and return workers_ai when a BYOK key fails
    const g = await testGemini();
    if (g?.ok) return c.json(g);
    const q = await testGroq();
    if (q?.ok) return c.json(q);
    const cu = await testCustom();
    if (cu?.ok) return c.json(cu);

    if (hasUserByok) {
      if (g && !g.ok) return c.json(g);
      if (q && !q.ok) return c.json(q);
      if (cu && !cu.ok) return c.json(cu);
    }

    return c.json(await testWorkersAiVision(c.env));
  } catch (err) {
    return c.json(
      { ok: false, provider: mode, error: err instanceof Error ? err.message : 'Test failed' },
      502,
    );
  }
});

xrayRoutes.post('/analyze', async (c) => {
  const overrideGemini = c.req.header('X-Gemini-Key')?.trim() || undefined;
  const overrideGroq = c.req.header('X-Groq-Key')?.trim() || undefined;
  const customUrl = c.req.header('X-Custom-AI-Url')?.trim() || undefined;
  const customKey = c.req.header('X-Custom-AI-Key')?.trim() || undefined;
  const customModel = c.req.header('X-Custom-AI-Model')?.trim() || 'gpt-4o-mini';

  if (customUrl && !isSafeExternalUrl(customUrl)) {
    return c.json({ error: 'Unsafe custom AI endpoint URL blocked' }, 400);
  }

  const body = await c.req.json<AnalyzeBody>().catch(() => null);
  if (!body || typeof body.mediaId !== 'string' || typeof body.title !== 'string') {
    return c.json({ error: 'Invalid X-Ray request payload' }, 400);
  }
  const cast = Array.isArray(body.cast) ? body.cast.slice(0, 60) : [];
  const image = cleanBase64Image(body.frameBase64);
  const previousImage = cleanBase64Image(body.previousFrameBase64);
  const zoomImage = cleanBase64Image(body.zoomCropBase64);
  const castSheetImage = cleanBase64Image(body.castSheetBase64);
  const dialogueContext = sanitizeDialogueContext(body.dialogueContext?.slice(0, 1500));
  const skipCache = Boolean(body.forceRescan || zoomImage);

  // If no frame could be captured (e.g. direct stream CORS tainted canvas), DO NOT hallucinate via blind LLM call
  if (!image) {
    return c.json({
      mediaId: body.mediaId,
      timestampSec: body.timestampSec,
      provider: 'cast-fallback',
      frameCaptured: false,
      note: 'Frame could not be captured from this stream (upstream CORS or video format blocked pixel capture). Showing billed cast instead.',
      actors: cast.slice(0, 12).map((m) => ({
        id: m.id,
        name: m.name,
        character: m.character,
        profilePath: m.profilePath,
        roleKind: m.roleKind ?? 'live_action',
        confidence: 0.5,
        bio: `${m.name} portrays ${m.character} in ${body.title}.`,
      })),
    } satisfies XRayResponse);
  }

  const { mode: requestedMode } = resolveEffectiveVisionMode(c);
  const bucket = Math.floor(Math.max(0, body.timestampSec || 0) / 2) * 2;
  // Bind cache key to a digest of prompt-shaping inputs (title, cast, dialogue) to prevent cache poisoning
  const inputFingerprintRaw = `${body.title.trim().toLowerCase()}|${cast
    .slice(0, 20)
    .map((m) => `${m.id}:${(m.name || '').toLowerCase()}`)
    .join(',')}|${dialogueContext || ''}`;
  const fpBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(inputFingerprintRaw));
  const fpHex = Array.from(new Uint8Array(fpBuf))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const cacheKey = `${XRAY_CACHE_KEY_PREFIX}${body.mediaId}:${body.season ?? 0}:${body.episode ?? 0}:${bucket}:${fpHex}${XRAY_CACHE_KEY_VERSION_SUFFIX}`;

  if (!skipCache) {
    const kvHit = await getCachedJson<XRayResponse>(c.env, cacheKey);
    if (
      kvHit &&
      kvHit.provider !== 'cast-fallback' &&
      kvHit.frameCaptured !== false &&
      (requestedMode === 'auto' || kvHit.provider === requestedMode)
    ) {
      return c.json({ ...kvHit, provider: 'cache', frameCaptured: true });
    }

    if (c.env.DB) {
      const row = await c.env.DB.prepare('SELECT payload_json FROM xray_cache WHERE cache_key = ?')
        .bind(cacheKey)
        .first<{ payload_json: string }>();
      if (row?.payload_json) {
        const parsed = JSON.parse(row.payload_json) as XRayResponse;
        if (
          parsed.provider !== 'cast-fallback' &&
          parsed.frameCaptured !== false &&
          (requestedMode === 'auto' || parsed.provider === requestedMode)
        ) {
          return c.json({ ...parsed, provider: 'cache', frameCaptured: true });
        }
      }
    }
  }

  // When a labeled cast contact sheet is provided by the client, send it as 1 composite image
  // (up to 16 supporting & lead faces) and skip individual TMDB portrait fetches.
  const portraits = castSheetImage
    ? []
    : await fetchCastReferencePortraits(cast, c.env, 3).catch(() => []);
  const extraImages: ExtraSceneImages = {
    previousFrame: previousImage ?? undefined,
    previousFrameDeltaSec: body.previousFrameDeltaSec,
    zoomCrop: zoomImage ?? undefined,
    castSheet: castSheetImage
      ? { ...castSheetImage, count: body.castSheetCount }
      : undefined,
  };
  const sceneImageCount =
    1 + (zoomImage ? 1 : 0) + (previousImage ? 1 : 0) + (castSheetImage ? 1 : 0);
  const effectivePortraitCount = castSheetImage
    ? 0
    : Math.min(portraits.length, Math.max(0, 4 - sceneImageCount));
  const prompt = buildXRayPrompt(body, {
    refCount: effectivePortraitCount,
    castSheetCount: castSheetImage ? body.castSheetCount ?? Math.min(cast.length, 16) : undefined,
    hasPrevFrame: Boolean(previousImage),
    prevDeltaSec: body.previousFrameDeltaSec,
    hasZoomCrop: Boolean(zoomImage),
    dialogueContext,
  });

  const signalsUsed: string[] = ['hd-frame'];
  if (zoomImage) signalsUsed.push('zoom-crop');
  if (previousImage) signalsUsed.push('multi-frame');
  if (dialogueContext) signalsUsed.push('dialogue');
  if (castSheetImage) signalsUsed.push('cast-sheet');
  else if (portraits.length > 0) signalsUsed.push('portraits');

  const geminiKey = overrideGemini || c.env.GEMINI_API_KEY;
  const groqKey = overrideGroq || c.env.GROQ_API_KEY;

  const tryProvider = async (
    name: 'gemini' | 'groq' | 'openai_compat' | 'workers_ai',
  ): Promise<{ provider: XRayResponse['provider']; attempt: VisionAttemptResult }> => {
    if (name === 'gemini') {
      return {
        provider: 'gemini',
        attempt: await runGeminiVision(geminiKey, c.env, prompt, image, cast, portraits, extraImages),
      };
    }
    if (name === 'groq') {
      if (!groqKey) {
        return { provider: 'groq', attempt: { ok: false, actors: [], error: 'No Groq API key' } };
      }
      const discovered = await discoverGroqVisionModels(groqKey, c.env, false);
      if (discovered.authError || discovered.models.length === 0) {
        return {
          provider: 'groq',
          attempt: {
            ok: false,
            actors: [],
            error:
              discovered.authError ??
              'No multimodal vision model is active on this Groq API key tier.',
          },
        };
      }
      const keyHash = await getApiKeyHash(groqKey);
      const groqWorkingKey = `groq:working-model:v1:${keyHash}`;
      const cachedGroqModel = await getCachedJson<string>(c.env, groqWorkingKey);
      const candidateModels = cachedGroqModel
        ? [cachedGroqModel, ...discovered.models.filter((m) => m !== cachedGroqModel)].slice(0, 3)
        : discovered.models.slice(0, 3);
      const attempt = await runOpenAiCompatVision(
        'https://api.groq.com/openai/v1/chat/completions',
        groqKey,
        candidateModels,
        prompt,
        image,
        cast,
        true,
        portraits,
        extraImages,
        4,
      );
      if (attempt.ok && attempt.model) {
        await setCachedJson(c.env, groqWorkingKey, attempt.model, 3600);
      }
      return {
        provider: 'groq',
        attempt,
      };
    }
    if (name === 'openai_compat') {
      return {
        provider: 'openai_compat',
        attempt: await runOpenAiCompatVision(
          customUrl,
          customKey,
          [customModel],
          prompt,
          image,
          cast,
          false,
          portraits,
          extraImages,
          6,
        ),
      };
    }
    return {
      provider: 'workers_ai',
      attempt: await runWorkersAiVision(
        c.env,
        prompt,
        image,
        cast,
        portraits,
        extraImages,
      ),
    };
  };

  const order: Array<'gemini' | 'groq' | 'openai_compat' | 'workers_ai'> =
    requestedMode === 'gemini'
      ? ['gemini', 'groq', 'openai_compat', 'workers_ai']
      : requestedMode === 'groq'
        ? ['groq', 'gemini', 'openai_compat', 'workers_ai']
        : requestedMode === 'openai_compat'
          ? ['openai_compat', 'gemini', 'groq', 'workers_ai']
          : requestedMode === 'workers_ai'
            ? ['workers_ai', 'gemini', 'groq', 'openai_compat']
            : ['gemini', 'groq', 'openai_compat', 'workers_ai'];

  let actors: XRayIdentifiedActor[] | null = null;
  let provider: XRayResponse['provider'] = 'cast-fallback';
  const errors: string[] = [];

  for (const candidate of order) {
    const { provider: provName, attempt } = await tryProvider(candidate);
    if (attempt.ok) {
      actors = attempt.actors;
      provider = provName;
      break;
    }
    if (attempt.error && !attempt.error.startsWith('No ') && !attempt.error.startsWith('Missing ')) {
      errors.push(`${provName}: ${attempt.error}`);
    }
  }

  if (actors) {
    // Deterministic guardrails before any name resolution: one entry per person,
    // no contradictory character attribution, limited non-face guesses, hard cap.
    actors = verifySceneActors(actors, cast, {
      maxActors: zoomImage ? 4 : 3,
      allowAmbiguous: Boolean(zoomImage),
    });
    const tmdbKey = c.req.header('X-TMDB-Key')?.trim() || c.env.TMDB_API_KEY;
    actors = await resolveUnmatchedActors(actors, body, c.env, tmdbKey).catch(() => actors!);
    actors = dedupeActorsById(actors);
  }

  let note: string | undefined;
  if (actors === null) {
    provider = 'cast-fallback';
    note =
      errors.length > 0
        ? `Vision AI failed (${errors[0]}). Showing billed cast instead.`
        : 'No active Vision AI provider succeeded. Check your API key in Settings.';
    actors = cast.slice(0, 12).map((m) => ({
      id: m.id,
      name: m.name,
      character: m.character,
      profilePath: m.profilePath,
      roleKind: m.roleKind ?? 'live_action',
      confidence: 0.72,
      bio: `${m.name} appears as ${m.character} in ${body.title}.`,
    }));
  }

  const response: XRayResponse = {
    mediaId: body.mediaId,
    timestampSec: body.timestampSec,
    provider,
    frameCaptured: true,
    note,
    signalsUsed,
    actors,
  };

  if (!skipCache && provider !== 'cast-fallback' && actors.length > 0) {
    await setCachedJson(c.env, cacheKey, response, 3600);
    if (c.env.DB) {
      await c.env.DB.prepare(
        'INSERT OR REPLACE INTO xray_cache (cache_key, media_id, timestamp_bucket, payload_json, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
        .bind(cacheKey, body.mediaId, bucket, JSON.stringify(response), Date.now())
        .run();
    }
  }

  return c.json(response);
});
