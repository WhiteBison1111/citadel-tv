export type NavDirection = 'up' | 'down' | 'left' | 'right';

const MODAL_SELECTOR = '[role="dialog"], [aria-modal="true"]';
const MODAL_FOCUSABLE_SELECTOR =
  '[data-focusable="true"], button:not([disabled]), a[href], input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])';

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function getTopmostActiveDialog(): HTMLElement | null {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>(MODAL_SELECTOR)).filter(
    (el) => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    },
  );
  if (dialogs.length > 0) {
    return dialogs[dialogs.length - 1];
  }
  // Fallback: detect full-screen z-50 overlays that haven't added role="dialog" yet.
  const overlays = Array.from(
    document.querySelectorAll<HTMLElement>('.fixed.inset-0.z-50'),
  ).filter((el) => {
    if (el.classList.contains('normandy-player')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  return overlays.length > 0 ? overlays[overlays.length - 1] : null;
}

export function tryCloseActiveDialog(): boolean {
  const activeDialog = getTopmostActiveDialog();
  if (!activeDialog) return false;
  const closeBtn = activeDialog.querySelector<HTMLElement>(
    'button[aria-label*="Close" i], button[data-modal-close="true"]',
  );
  if (closeBtn) {
    closeBtn.click();
    return true;
  }
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return true;
}

function getFocusableCandidates(scope: HTMLElement | null): HTMLElement[] {
  const root: ParentNode = scope ?? document;
  const selector = scope ? MODAL_FOCUSABLE_SELECTOR : '[data-focusable="true"]';
  const raw = Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(isElementVisible);
  return Array.from(new Set(raw));
}

function findNextFocusable(current: HTMLElement | null, dir: NavDirection): HTMLElement | null {
  const activeDialog = getTopmostActiveDialog();
  const candidates = getFocusableCandidates(activeDialog);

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

    let dir: NavDirection | null = null;
    if (e.key === 'ArrowUp') dir = 'up';
    else if (e.key === 'ArrowDown') dir = 'down';
    else if (e.key === 'ArrowLeft') dir = 'left';
    else if (e.key === 'ArrowRight') dir = 'right';

    // Inside a modal, allow Up/Down arrows to escape a textarea so TV remotes never get stuck
    if (isTyping && e.key !== 'Escape') {
      const inDialog = Boolean(getTopmostActiveDialog());
      const allowArrowOut = inDialog && (e.key === 'ArrowUp' || e.key === 'ArrowDown');
      if (!allowArrowOut) return;
      if (tag === 'textarea') {
        const ta = active as HTMLTextAreaElement;
        if (e.key === 'ArrowUp' && ta.selectionStart > 0) return;
        if (e.key === 'ArrowDown' && ta.selectionEnd < ta.value.length) return;
      }
    }

    if (dir) {
      e.preventDefault();
      const next = findNextFocusable(active, dir);
      if (next) {
        next.focus({ preventScroll: false });
        next.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      }
      return;
    }

    if (
      (e.key === 'Enter' || e.key === 'Select' || e.keyCode === 23) &&
      active &&
      tag !== 'button' &&
      tag !== 'a' &&
      tag !== 'input' &&
      tag !== 'textarea' &&
      tag !== 'select' &&
      active.dataset.focusable === 'true'
    ) {
      e.preventDefault();
      active.click();
      return;
    }

    if (e.key === 'Escape' || (e.key === 'Backspace' && !isTyping)) {
      const activeDialog = getTopmostActiveDialog();
      if (activeDialog) {
        const closeBtn = activeDialog.querySelector<HTMLElement>(
          'button[aria-label*="Close" i], button[data-modal-close="true"]',
        );
        if (closeBtn) {
          e.preventDefault();
          closeBtn.click();
          return;
        }
      }
      onBack();
    }
  };

  window.addEventListener('keydown', handleKeyDown);
  return () => window.removeEventListener('keydown', handleKeyDown);
}
