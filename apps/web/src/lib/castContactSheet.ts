import type { CastMember } from '@normandy/shared';

export interface CastContactSheetResult {
  dataUrl: string;
  count: number;
}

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

function loadCorsImage(url: string, timeoutMs = 3500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let done = false;
    const finish = (val: HTMLImageElement | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    img.onload = () => finish(img.naturalWidth > 0 ? img : null);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  const clean = text.trim();
  if (!clean) return '';
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let out = clean;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

/**
 * Composites up to 16 TMDB cast headshots (with Name + Character labels printed
 * directly beneath each face) into a single compact JPEG contact sheet.
 *
 * Sending 1 labeled 4x4 grid instead of 3 individual lead-only portraits lets
 * Vision LLMs visually identify supporting cast (#4-#16) in 1 fast image pass.
 */
export async function buildCastContactSheet(
  cast: CastMember[],
  maxActors = 16,
): Promise<CastContactSheetResult | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  const candidates = cast
    .map((member) => ({ member, url: toTmdbW185Url(member.profilePath) }))
    .filter((entry): entry is { member: CastMember; url: string } => Boolean(entry.url))
    .slice(0, maxActors);

  if (candidates.length < 2) return null;

  const loaded = await Promise.all(
    candidates.map(async (entry) => ({
      member: entry.member,
      img: await loadCorsImage(entry.url, 3500),
    })),
  );

  const tiles = loaded.filter(
    (entry): entry is { member: CastMember; img: HTMLImageElement } => entry.img !== null,
  );
  if (tiles.length < 2) return null;

  const cols = tiles.length <= 4 ? tiles.length : 4;
  const rows = Math.ceil(tiles.length / cols);
  const tileW = 220;
  const photoH = 196;
  const footerH = 52;
  const tileH = photoH + footerH;
  const gap = 6;

  const canvas = document.createElement('canvas');
  canvas.width = cols * tileW + (cols + 1) * gap;
  canvas.height = rows * tileH + (rows + 1) * gap;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  tiles.forEach(({ member, img }, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = gap + col * (tileW + gap);
    const y = gap + row * (tileH + gap);

    // Top-weighted cover crop so heads/faces stay centered
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const targetRatio = tileW / photoH;
    const imgRatio = iw / ih;
    let sx = 0;
    let sy = 0;
    let sw = iw;
    let sh = ih;
    if (imgRatio > targetRatio) {
      sw = ih * targetRatio;
      sx = Math.max(0, (iw - sw) * 0.5);
    } else {
      sh = iw / targetRatio;
      sy = Math.max(0, (ih - sh) * 0.18);
    }

    ctx.drawImage(img, sx, sy, sw, sh, x, y, tileW, photoH);

    // High-contrast label bar beneath each headshot
    ctx.fillStyle = '#111216';
    ctx.fillRect(x, y + photoH, tileW, footerH);

    // Number badge on top-left corner of photo
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(x + 4, y + 4, 24, 20);
    ctx.fillStyle = '#facc15';
    ctx.font = 'bold 12px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(idx + 1), x + (idx + 1 >= 10 ? 8 : 12), y + 14);

    // Name + character
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px sans-serif';
    const nameLine = truncateText(ctx, member.name, tileW - 14);
    ctx.fillText(nameLine, x + 7, y + photoH + 22);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '12px sans-serif';
    const charLine = truncateText(
      ctx,
      member.character ? `as ${member.character}` : 'Featured',
      tileW - 14,
    );
    ctx.fillText(charLine, x + 7, y + photoH + 41);
  });

  try {
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    return { dataUrl, count: tiles.length };
  } catch {
    return null;
  }
}
