import { isTvPlatform } from './platform';

export type NavDirection = 'up' | 'down' | 'left' | 'right';

const MODAL_SELECTOR = '[role="dialog"], [aria-modal="true"]';
const SIDEBAR_SELECTOR = 'aside[aria-label="Primary Navigation"]';
const TV_ROW_SELECTOR = '[data-tv-row="true"]';
const TV_COL_SELECTOR = '[data-tv-col="true"]';

const FOCUSABLE_SELECTOR = [
  '[data-focusable="true"]:not([data-tv-skip="true"])',
  'button:not([disabled]):not([data-tv-skip="true"])',
  'a[href]:not([data-tv-skip="true"])',
  'input:not([type="hidden"]):not([disabled]):not([data-tv-skip="true"])',
  'select:not([disabled]):not([data-tv-skip="true"])',
  'textarea:not([disabled]):not([data-tv-skip="true"])',
  '[tabindex="0"]:not([data-tv-skip="true"])',
].join(', ');

let lastFocusedEl: HTMLElement | null = null;
let lastMainFocusedEl: HTMLElement | null = null;

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.hasAttribute('disabled') || el.dataset.tvSkip === 'true') return false;
  if (el.closest('[data-tv-ignore="true"], [aria-hidden="true"]')) return false;
  const style = window.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.opacity === '0' ||
    style.pointerEvents === 'none'
  ) {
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

function getFocusableCandidates(scope: ParentNode | null): HTMLElement[] {
  const root: ParentNode = scope ?? document;
  const raw = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementVisible,
  );
  return Array.from(new Set(raw));
}

function getSidebarButtons(): HTMLElement[] {
  const sidebar = document.querySelector<HTMLElement>(SIDEBAR_SELECTOR);
  if (!sidebar) return [];
  return getFocusableCandidates(sidebar);
}

function getActiveSidebarButton(): HTMLElement | null {
  const buttons = getSidebarButtons();
  if (buttons.length === 0) return null;
  const active = buttons.find((b) => b.classList.contains('accent-bg') || b.getAttribute('aria-current') === 'page');
  return active ?? buttons[0];
}

function isInSidebar(el: HTMLElement | null): boolean {
  return Boolean(el?.closest(SIDEBAR_SELECTOR));
}

function isInMainContent(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (isInSidebar(el)) return false;
  if (el.closest('[role="dialog"], [aria-modal="true"]')) return false;
  return true;
}

function clearDpadFocusClass(): void {
  if (lastFocusedEl) {
    lastFocusedEl.classList.remove('dpad-focused');
    lastFocusedEl = null;
  }
  const stray = document.querySelectorAll('.dpad-focused');
  for (const el of Array.from(stray)) {
    el.classList.remove('dpad-focused');
  }
}

function scrollHorizontalContainerFor(el: HTMLElement): void {
  const row = el.closest<HTMLElement>(`${TV_ROW_SELECTOR}, .overflow-x-auto`);
  if (!row) return;
  if (row.scrollWidth <= row.clientWidth + 2) return;
  const rowRect = row.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const pad = 48;
  if (elRect.left < rowRect.left + pad) {
    const delta = elRect.left - (rowRect.left + pad);
    row.scrollBy({ left: delta, behavior: 'smooth' });
  } else if (elRect.right > rowRect.right - pad) {
    const delta = elRect.right - (rowRect.right - pad);
    row.scrollBy({ left: delta, behavior: 'smooth' });
  }
}

export function applyDpadFocus(el: HTMLElement | null, scroll = true): void {
  if (!el || !isElementVisible(el)) return;
  clearDpadFocusClass();
  el.classList.add('dpad-focused');
  lastFocusedEl = el;
  if (isInMainContent(el)) {
    lastMainFocusedEl = el;
  }
  el.focus({ preventScroll: true });

  if (!scroll) return;
  scrollHorizontalContainerFor(el);

  const r = el.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const onTv = isTvPlatform();
  const nearEdge = r.top < vh * 0.14 || r.bottom > vh * 0.86;
  el.scrollIntoView({
    block: onTv && nearEdge ? 'center' : 'nearest',
    inline: 'nearest',
    behavior: 'smooth',
  });
}

function getMainFocusableCandidates(): HTMLElement[] {
  const all = getFocusableCandidates(document);
  return all.filter((el) => !isInSidebar(el));
}

export function focusFirstInMain(): boolean {
  if (getTopmostActiveDialog()) return false;
  const mainItems = getMainFocusableCandidates();
  if (mainItems.length === 0) {
    const side = getActiveSidebarButton();
    if (side) {
      applyDpadFocus(side, false);
      return true;
    }
    return false;
  }
  // Prefer a card/button inside <main> or lower-left content area over top-right clock/utility controls.
  const mainRoot = document.querySelector('main');
  const scoped = mainRoot ? getFocusableCandidates(mainRoot) : mainItems;
  const list = scoped.length > 0 ? scoped : mainItems;
  const first = list.find((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight && r.left < window.innerWidth * 0.85;
  }) ?? list[0];
  applyDpadFocus(first, true);
  return true;
}

function scoreCandidate(
  curRect: DOMRect,
  targetRect: DOMRect,
  dir: NavDirection,
): number {
  const cx = curRect.left + curRect.width / 2;
  const cy = curRect.top + curRect.height / 2;
  const tx = targetRect.left + targetRect.width / 2;
  const ty = targetRect.top + targetRect.height / 2;
  const dx = tx - cx;
  const dy = ty - cy;

  let primary = 0;
  let ortho = 0;
  let overlapBonus = 0;

  if (dir === 'right') {
    if (dx <= 6) return Number.POSITIVE_INFINITY;
    const edgeGap = Math.max(0, targetRect.left - curRect.right);
    const vOverlap = Math.min(curRect.bottom, targetRect.bottom) - Math.max(curRect.top, targetRect.top);
    primary = edgeGap + dx * 0.25;
    ortho = Math.abs(dy);
    if (vOverlap > 4) overlapBonus = -Math.min(180, vOverlap * 2);
  } else if (dir === 'left') {
    if (dx >= -6) return Number.POSITIVE_INFINITY;
    const edgeGap = Math.max(0, curRect.left - targetRect.right);
    const vOverlap = Math.min(curRect.bottom, targetRect.bottom) - Math.max(curRect.top, targetRect.top);
    primary = edgeGap + -dx * 0.25;
    ortho = Math.abs(dy);
    if (vOverlap > 4) overlapBonus = -Math.min(180, vOverlap * 2);
  } else if (dir === 'down') {
    if (dy <= 6) return Number.POSITIVE_INFINITY;
    const edgeGap = Math.max(0, targetRect.top - curRect.bottom);
    const hOverlap = Math.min(curRect.right, targetRect.right) - Math.max(curRect.left, targetRect.left);
    primary = edgeGap + dy * 0.25;
    ortho = Math.abs(dx);
    if (hOverlap > 4) overlapBonus = -Math.min(180, hOverlap * 2);
  } else {
    if (dy >= -6) return Number.POSITIVE_INFINITY;
    const edgeGap = Math.max(0, curRect.top - targetRect.bottom);
    const hOverlap = Math.min(curRect.right, targetRect.right) - Math.max(curRect.left, targetRect.left);
    primary = edgeGap + -dy * 0.25;
    ortho = Math.abs(dx);
    if (hOverlap > 4) overlapBonus = -Math.min(180, hOverlap * 2);
  }

  return primary + ortho * 2.2 + overlapBonus;
}

function findBestInList(
  current: HTMLElement,
  candidates: HTMLElement[],
  dir: NavDirection,
): HTMLElement | null {
  const curRect = current.getBoundingClientRect();
  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const el of candidates) {
    if (el === current) continue;
    const s = scoreCandidate(curRect, el.getBoundingClientRect(), dir);
    if (s < bestScore) {
      bestScore = s;
      best = el;
    }
  }
  return best;
}

function findNextFocusable(current: HTMLElement | null, dir: NavDirection): HTMLElement | null {
  const activeDialog = getTopmostActiveDialog();
  const candidates = getFocusableCandidates(activeDialog);

  if (candidates.length === 0) return null;
  if (!current || !candidates.includes(current)) {
    if (activeDialog) return candidates[0];
    if (lastMainFocusedEl && candidates.includes(lastMainFocusedEl)) {
      return lastMainFocusedEl;
    }
    return getMainFocusableCandidates()[0] ?? candidates[0];
  }

  // 1. Inside Left Primary Navigation Sidebar (outside dialogs)
  if (!activeDialog && isInSidebar(current)) {
    const sideBtns = getSidebarButtons();
    const idx = sideBtns.indexOf(current);
    if (dir === 'up') {
      return idx > 0 ? sideBtns[idx - 1] : sideBtns[0];
    }
    if (dir === 'down') {
      return idx >= 0 && idx < sideBtns.length - 1 ? sideBtns[idx + 1] : sideBtns[sideBtns.length - 1];
    }
    if (dir === 'left') {
      return current;
    }
    if (dir === 'right') {
      if (lastMainFocusedEl && isElementVisible(lastMainFocusedEl) && !isInSidebar(lastMainFocusedEl)) {
        return lastMainFocusedEl;
      }
      const mainItems = getMainFocusableCandidates();
      return findBestInList(current, mainItems, 'right') ?? mainItems[0] ?? null;
    }
  }

  // 2. Inside a Horizontal Row ([data-tv-row="true"])
  const row = current.closest<HTMLElement>(TV_ROW_SELECTOR);
  if (row && (dir === 'left' || dir === 'right')) {
    const rowItems = getFocusableCandidates(row).sort(
      (a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left,
    );
    const idx = rowItems.indexOf(current);
    if (idx >= 0) {
      if (dir === 'right') {
        return idx < rowItems.length - 1 ? rowItems[idx + 1] : current;
      }
      if (idx > 0) {
        return rowItems[idx - 1];
      }
      // At first item of row outside modal -> jump cleanly to active left sidebar item
      if (!activeDialog) {
        const col = current.closest<HTMLElement>(TV_COL_SELECTOR);
        if (!col) {
          return getActiveSidebarButton() ?? current;
        }
      }
      return current;
    }
  }

  // 3. Inside a Vertical Rail / Column ([data-tv-col="true"], e.g., Live TV Categories, Settings Nav)
  const col = current.closest<HTMLElement>(TV_COL_SELECTOR);
  if (col && !isInSidebar(current)) {
    const colItems = getFocusableCandidates(col).sort(
      (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
    );
    if (dir === 'up' || dir === 'down') {
      const idx = colItems.indexOf(current);
      if (idx >= 0) {
        if (dir === 'up' && idx > 0) return colItems[idx - 1];
        if (dir === 'down' && idx < colItems.length - 1) return colItems[idx + 1];
      }
    }
    if (dir === 'left' && !activeDialog) {
      const leftInCol = findBestInList(current, colItems, 'left');
      if (leftInCol) return leftInCol;
      return getActiveSidebarButton() ?? current;
    }
    if (dir === 'right') {
      const outside = candidates.filter((el) => !col.contains(el) && !isInSidebar(el));
      const hit = findBestInList(current, outside, 'right');
      if (hit) return hit;
    }
  }

  // 4. General 2D spatial movement (grids, cross-row Up/Down, dialogs)
  const scopedCandidates = activeDialog
    ? candidates
    : candidates.filter((el) => !isInSidebar(el));
  const hit = findBestInList(current, scopedCandidates, dir);
  if (hit) return hit;

  // Moving left with no main item to the left jumps smoothly to the primary sidebar rail
  if (!activeDialog && dir === 'left') {
    return getActiveSidebarButton() ?? current;
  }

  return null;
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

    if (isTyping && e.key !== 'Escape') {
      const inDialog = Boolean(getTopmostActiveDialog());
      const allowArrowOut =
        e.key === 'ArrowUp' || e.key === 'ArrowDown' || (inDialog && (e.key === 'ArrowUp' || e.key === 'ArrowDown'));
      if (!allowArrowOut) return;
      if (tag === 'textarea') {
        const ta = active as HTMLTextAreaElement;
        if (e.key === 'ArrowUp' && ta.selectionStart > 0) return;
        if (e.key === 'ArrowDown' && ta.selectionEnd < ta.value.length) return;
      }
      // On non-TV devices, only escape text inputs when inside a modal
      if (!inDialog && !isTvPlatform()) return;
    }

    if (dir) {
      e.preventDefault();
      const current =
        active && active !== document.body && active !== document.documentElement
          ? active
          : lastFocusedEl && isElementVisible(lastFocusedEl)
            ? lastFocusedEl
            : null;
      const next = findNextFocusable(current, dir);
      if (next) {
        applyDpadFocus(next, true);
      }
      return;
    }

    // Never fire .click() on native <button> elements here so hold-OK timers (e.g., Continue Watching) work cleanly.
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

  const handleFocusIn = (e: FocusEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target || target === document.body || target === document.documentElement) return;
    if (!isTvPlatform()) return;
    clearDpadFocusClass();
    target.classList.add('dpad-focused');
    lastFocusedEl = target;
    if (isInMainContent(target)) {
      lastMainFocusedEl = target;
    }
  };

  const handlePointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && !isTvPlatform()) {
      clearDpadFocusClass();
    }
  };

  // Auto-focus first item inside newly opened modals on TV so remote works immediately
  let lastDialog: HTMLElement | null = getTopmostActiveDialog();
  const observer = new MutationObserver(() => {
    if (!isTvPlatform()) return;
    const currentDialog = getTopmostActiveDialog();
    if (currentDialog && currentDialog !== lastDialog) {
      lastDialog = currentDialog;
      window.setTimeout(() => {
        if (!currentDialog.isConnected) return;
        if (currentDialog.contains(document.activeElement)) {
          applyDpadFocus(document.activeElement as HTMLElement, false);
          return;
        }
        const preferred =
          currentDialog.querySelector<HTMLElement>('[autofocus]') ??
          getFocusableCandidates(currentDialog)[0] ??
          null;
        if (preferred) applyDpadFocus(preferred, false);
      }, 30);
    } else if (!currentDialog && lastDialog) {
      lastDialog = null;
      if (lastMainFocusedEl && isElementVisible(lastMainFocusedEl)) {
        applyDpadFocus(lastMainFocusedEl, false);
      }
    }
  });

  if (typeof document !== 'undefined' && document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('focusin', handleFocusIn);
  window.addEventListener('pointermove', handlePointerMove, { passive: true });

  return () => {
    observer.disconnect();
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('focusin', handleFocusIn);
    window.removeEventListener('pointermove', handlePointerMove);
    clearDpadFocusClass();
  };
}
