export interface VttCue {
  startSec: number;
  endSec: number;
  text: string;
}

function parseTimestampSec(raw: string): number | null {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 2) {
    const min = Number(parts[0]);
    const sec = Number(parts[1]);
    return Number.isFinite(min) && Number.isFinite(sec) ? min * 60 + sec : null;
  }
  if (parts.length === 3) {
    const hr = Number(parts[0]);
    const min = Number(parts[1]);
    const sec = Number(parts[2]);
    return Number.isFinite(hr) && Number.isFinite(min) && Number.isFinite(sec)
      ? hr * 3600 + min * 60 + sec
      : null;
  }
  return null;
}

function cleanCueText(rawLines: string[]): string {
  return rawLines
    .join(' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\{[^}]+\}/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseVttCues(vttText: string): VttCue[] {
  if (!vttText) return [];
  const blocks = vttText.replace(/\r/g, '').split(/\n\s*\n/);
  const cues: VttCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) continue;

    const timingLine = lines[timingIdx];
    const m = timingLine.match(
      /(\d{1,2}:)?\d{2}:\d{2}[.,]\d{1,3}\s*-->\s*((\d{1,2}:)?\d{2}:\d{2}[.,]\d{1,3})/,
    );
    if (!m) continue;

    const [startRaw, endRaw] = timingLine.split('-->').map((s) => s.trim().split(/\s+/)[0]);
    const startSec = parseTimestampSec(startRaw);
    const endSec = parseTimestampSec(endRaw);
    if (startSec === null || endSec === null) continue;

    const text = cleanCueText(lines.slice(timingIdx + 1));
    if (!text) continue;
    cues.push({ startSec, endSec, text });
  }

  return cues;
}

function formatCueTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function extractDialogueWindow(
  cues: VttCue[],
  timestampSec: number,
  lookbackSec = 45,
  lookaheadSec = 15,
  maxChars = 1000,
): string {
  if (!cues.length) return '';
  const minSec = Math.max(0, timestampSec - lookbackSec);
  const maxSec = timestampSec + lookaheadSec;

  const lines: string[] = [];
  let prevText = '';
  for (const cue of cues) {
    if (cue.endSec < minSec || cue.startSec > maxSec) continue;
    if (cue.text === prevText) continue;
    prevText = cue.text;
    lines.push(`[${formatCueTime(cue.startSec)}] ${cue.text}`);
  }

  if (lines.length === 0) return '';

  // Preserve the lines closest to timestampSec by trimming from the oldest entries if over maxChars
  while (lines.length > 1 && lines.join('\n').length > maxChars) {
    lines.shift();
  }
  const joined = lines.join('\n');
  return joined.length > maxChars ? joined.slice(-maxChars) : joined;
}
