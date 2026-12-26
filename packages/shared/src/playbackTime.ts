/**
 * Compute the projected wall-clock epoch timestamp (ms) when VOD playback will finish.
 * Accounts for current playback position, total duration, playback speed, and current wall time.
 */
export function computePlaybackEndTimeMs(
  positionSec: number,
  durationSec: number,
  playbackSpeed = 1,
  nowMs = Date.now(),
): number | null {
  if (
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    !Number.isFinite(positionSec) ||
    positionSec < 0 ||
    !Number.isFinite(nowMs)
  ) {
    return null;
  }
  const speed =
    Number.isFinite(playbackSpeed) && playbackSpeed > 0
      ? Math.min(4, Math.max(0.25, playbackSpeed))
      : 1;
  const remainingSec = Math.max(
    0,
    Math.round((durationSec - Math.min(positionSec, durationSec)) / speed),
  );
  return nowMs + remainingSec * 1000;
}

/**
 * Format the projected finish time as local clock text (e.g. "2:02 PM" or "14:02").
 */
export function formatPlaybackEndTime(
  positionSec: number,
  durationSec: number,
  playbackSpeed = 1,
  nowMs = Date.now(),
  clockFormat: '12h' | '24h' = '12h',
): string | null {
  const endMs = computePlaybackEndTimeMs(positionSec, durationSec, playbackSpeed, nowMs);
  if (endMs === null) return null;
  const d = new Date(endMs);
  const hours24 = d.getHours();
  const mins = String(d.getMinutes()).padStart(2, '0');
  if (clockFormat === '24h') {
    return `${String(hours24).padStart(2, '0')}:${mins}`;
  }
  const ampm = hours24 >= 12 ? 'PM' : 'AM';
  const h12 = hours24 % 12 || 12;
  return `${h12}:${mins} ${ampm}`;
}
