import type { CastMember, XRayIdentifiedActor } from './types.js';

export interface CastEmbeddingEntry {
  cast: CastMember;
  descriptor: ArrayLike<number>;
}

export interface FaceMatchOptions {
  /** Direct high-confidence Euclidean distance ceiling (ResNet-34 128-D embeddings). */
  strictThreshold?: number;
  /** Secondary distance ceiling allowed only when the top match beats #2 by `minMargin`. */
  marginThreshold?: number;
  /** Minimum gap between best and second-best cast member distance. */
  minMargin?: number;
  /** Maximum distinct actors returned per paused frame. */
  maxActors?: number;
}

export function euclideanDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/**
 * Matches detected facial-geometry embeddings against pre-indexed TMDB cast embeddings
 * using strict Euclidean distance + margin separation. Never guesses an actor when no
 * face passes the mathematical threshold.
 */
export function matchFaceDescriptorsToCast(
  detectedDescriptors: ArrayLike<number>[],
  castEmbeddings: CastEmbeddingEntry[],
  options: FaceMatchOptions = {},
): XRayIdentifiedActor[] {
  const strictThreshold = options.strictThreshold ?? 0.56;
  const marginThreshold = options.marginThreshold ?? 0.62;
  const minMargin = options.minMargin ?? 0.045;
  const maxActors = options.maxActors ?? 4;

  if (detectedDescriptors.length === 0 || castEmbeddings.length === 0) {
    return [];
  }

  const bestByActorId = new Map<number, XRayIdentifiedActor>();

  for (const descriptor of detectedDescriptors) {
    let bestEntry: CastEmbeddingEntry | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    let secondDist = Number.POSITIVE_INFINITY;

    for (const candidate of castEmbeddings) {
      const dist = euclideanDistance(descriptor, candidate.descriptor);
      if (dist < bestDist) {
        secondDist = bestDist;
        bestDist = dist;
        bestEntry = candidate;
      } else if (dist < secondDist) {
        secondDist = dist;
      }
    }

    if (!bestEntry) continue;

    const margin = Number.isFinite(secondDist) ? secondDist - bestDist : Number.POSITIVE_INFINITY;
    const accepted =
      bestDist <= strictThreshold || (bestDist <= marginThreshold && margin >= minMargin);
    if (!accepted) continue;

    const confidence = Math.min(0.99, Math.max(0.72, Number((1 - bestDist / 0.9).toFixed(2))));
    const actor: XRayIdentifiedActor = {
      id: bestEntry.cast.id,
      name: bestEntry.cast.name,
      character: bestEntry.cast.character,
      profilePath: bestEntry.cast.profilePath,
      roleKind: bestEntry.cast.roleKind ?? 'live_action',
      visibility: 'face',
      confidence,
      bio: bestEntry.cast.character
        ? `${bestEntry.cast.name} portrays ${bestEntry.cast.character}.`
        : `${bestEntry.cast.name} appears in this title.`,
    };

    const existing = bestByActorId.get(actor.id);
    if (!existing || actor.confidence > existing.confidence) {
      bestByActorId.set(actor.id, actor);
    }
  }

  return [...bestByActorId.values()]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, maxActors);
}
