import {
  matchFaceDescriptorsToCast,
  type CastEmbeddingEntry,
  type CastMember,
  type XRayResponse,
} from '@normandy/shared';

type FaceApiModule = typeof import('@vladmandic/face-api');

const MODEL_BASE_URL = '/models/face-api';
const IDB_NAME = 'citadel-face-embeddings-v1';
const IDB_STORE = 'embeddings';

let faceApiPromise: Promise<FaceApiModule> | null = null;
const memoryEmbeddingCache = new Map<string, number[]>();
const inFlightTitleIndex = new Map<string, Promise<CastEmbeddingEntry[]>>();

function toTmdbW185Url(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'image.tmdb.org') {
      return null;
    }
    if (!parsed.pathname.startsWith('/t/p/')) return null;
    parsed.pathname = parsed.pathname.replace(/^\/t\/p\/(?:original|w\d+)\//i, '/t/p/w185/');
    return parsed.toString();
  } catch {
    return null;
  }
}

function openEmbeddingDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readEmbeddingFromIdb(key: string): Promise<number[] | null> {
  const mem = memoryEmbeddingCache.get(key);
  if (mem) return mem;
  const db = await openEmbeddingDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as { descriptor?: number[] } | undefined;
        if (rec?.descriptor && Array.isArray(rec.descriptor) && rec.descriptor.length === 128) {
          memoryEmbeddingCache.set(key, rec.descriptor);
          resolve(rec.descriptor);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeEmbeddingToIdb(key: string, descriptor: number[]): Promise<void> {
  memoryEmbeddingCache.set(key, descriptor);
  const db = await openEmbeddingDb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put({ key, descriptor, updatedAt: Date.now() });
  } catch {
    // Non-fatal cache write failure (e.g. quota or private browsing)
  }
}

export async function ensureFaceModelsLoaded(): Promise<FaceApiModule> {
  if (faceApiPromise) return faceApiPromise;
  faceApiPromise = (async () => {
    const faceapi = await import('@vladmandic/face-api');
    try {
      const tfBackend = (faceapi as unknown as { tf?: { setBackend?: (b: string) => Promise<void>; ready?: () => Promise<void> } }).tf;
      if (tfBackend?.setBackend) {
        try {
          await tfBackend.setBackend('webgl');
        } catch {
          await tfBackend.setBackend('cpu');
        }
        await tfBackend.ready?.();
      }
    } catch {
      // Proceed with default backend
    }

    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_BASE_URL),
      faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_BASE_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_BASE_URL),
    ]);
    return faceapi;
  })().catch((err) => {
    faceApiPromise = null;
    throw err;
  });
  return faceApiPromise;
}

function loadCorsImage(src: string, timeoutMs = 3500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    let settled = false;
    const finish = (val: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    img.onload = () => finish(img.naturalWidth > 0 ? img : null);
    img.onerror = () => finish(null);
    img.src = src;
  });
}

function drawImageToCanvas(
  img: HTMLImageElement,
  maxWidth = 1024,
  filter?: string,
): HTMLCanvasElement {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const scale = w > maxWidth ? maxWidth / w : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (filter) ctx.filter = filter;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    if (filter) ctx.filter = 'none';
  }
  return canvas;
}

/**
 * Pre-computes & caches 128-D ResNet-34 face embeddings for the top billed TMDB cast
 * headshots. Persists across sessions in IndexedDB so repeat actors resolve in 0ms.
 */
export async function prepareCastFaceEmbeddings(
  cast: CastMember[],
  maxActors = 24,
): Promise<CastEmbeddingEntry[]> {
  if (typeof document === 'undefined' || cast.length === 0) return [];

  const targets = cast
    .map((member) => ({ member, url: toTmdbW185Url(member.profilePath) }))
    .filter((t): t is { member: CastMember; url: string } => Boolean(t.url))
    .slice(0, maxActors);

  if (targets.length === 0) return [];

  const batchKey = targets.map((t) => t.member.id).join(',');
  const existingFlight = inFlightTitleIndex.get(batchKey);
  if (existingFlight) return existingFlight;

  const task = (async () => {
    const faceapi = await ensureFaceModelsLoaded();
    const results: CastEmbeddingEntry[] = [];
    const uncached: Array<{ member: CastMember; url: string; key: string }> = [];

    for (const target of targets) {
      const key = `${target.member.id}:${target.url}`;
      const cached = await readEmbeddingFromIdb(key);
      if (cached) {
        results.push({ cast: target.member, descriptor: cached });
      } else {
        uncached.push({ ...target, key });
      }
    }

    // Index uncached headshots in small batches (4 at a time) to keep UI responsive
    const batchSize = 4;
    for (let i = 0; i < uncached.length; i += batchSize) {
      const slice = uncached.slice(i, i + batchSize);
      const batchOut = await Promise.all(
        slice.map(async (item) => {
          const img = await loadCorsImage(item.url, 3500);
          if (!img) return null;
          try {
            const det = await faceapi
              .detectSingleFace(img, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35 }))
              .withFaceLandmarks()
              .withFaceDescriptor();
            if (!det?.descriptor) return null;
            const descriptor = Array.from(det.descriptor);
            await writeEmbeddingToIdb(item.key, descriptor);
            return { cast: item.member, descriptor } satisfies CastEmbeddingEntry;
          } catch {
            return null;
          }
        }),
      );
      for (const entry of batchOut) {
        if (entry) results.push(entry);
      }
    }

    return results;
  })().finally(() => {
    inFlightTitleIndex.delete(batchKey);
  });

  inFlightTitleIndex.set(batchKey, task);
  return task;
}

export interface FaceIdScanResult extends XRayResponse {
  detectedFaceCount: number;
  indexedCastCount: number;
}

function isSameBoxCenter(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  const threshold = Math.max(a.width, b.width) * 0.35;
  return Math.hypot(ax - bx, ay - by) < threshold;
}

/**
 * Runs 100% on-device face detection + 128-D embedding comparison against cached
 * TMDB cast embeddings, including a shadow-lifted pass for backlit/dark cinema shots.
 */
export async function scanFrameWithFaceId(params: {
  mediaId: string;
  title: string;
  timestampSec: number;
  frameBase64: string;
  zoomCropBase64?: string;
  cast: CastMember[];
}): Promise<FaceIdScanResult> {
  const faceapi = await ensureFaceModelsLoaded();
  const [img, castEmbeddings] = await Promise.all([
    loadCorsImage(params.zoomCropBase64 || params.frameBase64, 4000),
    prepareCastFaceEmbeddings(params.cast, 24),
  ]);

  if (!img) {
    return {
      mediaId: params.mediaId,
      timestampSec: params.timestampSec,
      provider: 'face-id',
      frameCaptured: false,
      signalsUsed: ['face-embeddings'],
      actors: [],
      detectedFaceCount: 0,
      indexedCastCount: castEmbeddings.length,
      note: 'Could not decode paused video frame for local face scan.',
    };
  }

  // Pass 1: Standard paused frame
  const normalCanvas = drawImageToCanvas(img, 1024);
  const pass1 = await faceapi
    .detectAllFaces(normalCanvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.38 }))
    .withFaceLandmarks()
    .withFaceDescriptors();

  const merged: Array<{
    box: { x: number; y: number; width: number; height: number };
    descriptor: Float32Array;
  }> = pass1.map((d) => ({ box: d.detection.box, descriptor: d.descriptor }));

  let usedShadowLift = false;

  // Pass 2: Shadow-lifted pass for dark/backlit shots (e.g. Dune) when < 2 faces found
  if (merged.length < 2) {
    try {
      const liftedCanvas = drawImageToCanvas(img, 1024, 'brightness(1.5) contrast(1.18)');
      const pass2 = await faceapi
        .detectAllFaces(liftedCanvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.36 }))
        .withFaceLandmarks()
        .withFaceDescriptors();
      for (const d of pass2) {
        if (!merged.some((m) => isSameBoxCenter(m.box, d.detection.box))) {
          merged.push({ box: d.detection.box, descriptor: d.descriptor });
          usedShadowLift = true;
        }
      }
    } catch {
      // Non-fatal fallback to Pass 1 results
    }
  }

  const matched = matchFaceDescriptorsToCast(
    merged.map((m) => m.descriptor),
    castEmbeddings,
    { maxActors: 4 },
  );

  const signalsUsed = ['face-embeddings'];
  if (params.zoomCropBase64) signalsUsed.push('zoom-crop');
  if (usedShadowLift) signalsUsed.push('shadow-lift');

  return {
    mediaId: params.mediaId,
    timestampSec: params.timestampSec,
    provider: 'face-id',
    frameCaptured: true,
    signalsUsed,
    actors: matched,
    detectedFaceCount: merged.length,
    indexedCastCount: castEmbeddings.length,
    note:
      matched.length === 0
        ? merged.length === 0
          ? 'No clear front-facing faces detected in this shot (profile/back-of-head/scenery).'
          : `Detected ${merged.length} face(s), none passed the strict similarity match threshold.`
        : undefined,
  };
}
