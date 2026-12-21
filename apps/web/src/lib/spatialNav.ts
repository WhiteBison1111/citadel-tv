export type NavDirection = 'up' | 'down' | 'left' | 'right';

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function findNextFocusable(current: HTMLElement | null, dir: NavDirection): HTMLElement | null {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('[data-focusable="true"]'),
  ).filter(isElementVisible);

  if (candidates.length === 0) return null;
  if (!current || !candidates.includes(current)) {
    return candidates[0];
  }

  const curRect = current.getBoundingClientRect();
  const cx = curRect.left + curRect.width / 2;
  const cy = curRect.top + curRect.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const el of candidates) {
    if (el === current) continue;
    const r = el.getBoundingClientRect();
    const tx = r.left + r.width / 2;
    const ty = r.top + r.height / 2;
    const dx = tx - cx;
    const dy = ty - cy;

    let primary = 0;
    let ortho = 0;
    if (dir === 'right') {
      if (dx <= 6) continue;
      primary = dx;
      ortho = Math.abs(dy);
    } else if (dir === 'left') {
      if (dx >= -6) continue;
      primary = -dx;
      ortho = Math.abs(dy);
    } else if (dir === 'down') {
      if (dy <= 6) continue;
      primary = dy;
      ortho = Math.abs(dx);
    } else {
      if (dy >= -6) continue;
      primary = -dy;
      ortho = Math.abs(dx);
    }

    const score = primary + ortho * 2.4;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return best;
}

export function initSpatialNavigation(onBack: () => void): () => void {
  const handleKeyDown = (e: KeyboardEvent) => {
    const active = document.activeElement as HTMLElement | null;
    const tag = active?.tagName?.toLowerCase();
    const isTyping =
      tag === 'input' || tag === 'textarea' || active?.isContentEditable === true;

    if (isTyping && e.key !== 'Escape') {
      return;
    }

    let dir: NavDirection | null = null;
    if (e.key === 'ArrowUp') dir = 'up';
    else if (e.key === 'ArrowDown') dir = 'down';
    else if (e.key === 'ArrowLeft') dir = 'left';
    else if (e.key === 'ArrowRight') dir = 'right';

    if (dir) {
      e.preventDefault();
      const next = findNextFocusable(active, dir);
      if (next) {
        next.focus({ preventScroll: false });
        next.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      }
      return;
    }

    if (e.key === 'Enter' && active && active.dataset.focusable === 'true' && tag !== 'button' && tag !== 'a') {
      e.preventDefault();
      active.click();
      return;
    }

    if (e.key === 'Escape' || (e.key === 'Backspace' && !isTyping)) {
      onBack();
    }
  };

  window.addEventListener('keydown', handleKeyDown);
  return () => window.removeEventListener('keydown', handleKeyDown);
}
