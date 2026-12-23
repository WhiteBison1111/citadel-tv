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
let lastKeyNavAt = 0;

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.hasAttribute('disabled') || el.dataset.tvSkip === 'true') return false;
  if (el.closest('[data-tv-ignore="true"], [aria-hidden="true"]')) return false;

  // Fast path: skip getComputedStyle for normal in-flow visible elements.
  // Only fall back to getComputedStyle when offsetParent is null (hidden OR position:fixed).
  if (el.offsetParent === null && el.tagName !== 'BODY') {
    const style = window.getComputedStyle(el);
    if (
      style.position !== 'fixed' ||
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.opacity === '0' ||
      style.pointerEvents === 'none'
    ) {
      return false;
    }
  }

  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function getTopmostActiveDialog(): HTMLElement | null {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>(MODAL_SELECTOR)).filter(
    (el) => {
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
  const active = buttons.find(
    (b) => b.classList.contains('accent-bg') || b.getAttribute('aria-current') === 'page',
  );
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

function scrollHorizontalContainerFor(el: HTMLElement, behavior: ScrollBehavior): void {
  const row = el.closest<HTMLElement>(`${TV_ROW_SELECTOR}, .overflow-x-auto`);
  if (!row) return;
  if (row.scrollWidth <= row.clientWidth + 2) return;
  const rowRect = row.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const pad = 48;
  if (elRect.left < rowRect.left + pad) {
    row.scrollBy({ left: elRect.left - (rowRect.left + pad), behavior });
  } else if (elRect.right > rowRect.right - pad) {
    row.scrollBy({ left: elRect.right - (rowRect.right - pad), behavior });
  }
}

export function applyDpadFocus(el: HTMLElement | null, scroll = true, rapid = false): void {
  if (!el || !isElementVisible(el)) return;
  clearDpadFocusClass();
  el.classList.add('dpad-focused');
  lastFocusedEl = el;
  if (isInMainContent(el)) {
    lastMainFocusedEl = el;
  }
  el.focus({ preventScroll: true });

  if (!scroll) return;
  const behavior: ScrollBehavior = rapid ? 'auto' : 'smooth';
  scrollHorizontalContainerFor(el, behavior);

  const r = el.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const onTv = isTvPlatform();
  const nearEdge = r.top < vh * 0.14 || r.bottom > vh * 0.86;
  el.scrollIntoView({
    block: onTv && nearEdge ? 'center' : 'nearest',
    inline: 'nearest',
    behavior,
  });
}

function getMainFocusableCandidates(): HTMLElement[] {
  const all = getFocusableCandidates(document);
  return all.filter((el) => !isInSidebar(el));
}

export function focusFirstInMain(): boolean {
  if (getTopmostActiveDialog()) return false;
  const mainRoot = document.querySelector('main');
  const scoped = mainRoot ? getFocusableCandidates(mainRoot) : [];
  const list = scoped.length > 0 ? scoped : getMainFocusableCandidates();
  if (list.length === 0) {
    const side = getActiveSidebarButton();
    if (side) {
      applyDpadFocus(side, false);
      return true;
    }
    return false;
  }
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const first =
    list.find((el) => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= vh && r.left < vw * 0.85;
    }) ?? list[0];
  applyDpadFocus(first, true);
  return true;
}

function scoreCandidate(curRect: DOMRect, targetRect: DOMRect, dir: NavDirection): number {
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
    const vOverlap =
      Math.min(curRect.bottom, targetRect.bottom) - Math.max(curRect.top, targetRect.top);
    primary = edgeGap + dx * 0.25;
    ortho = Math.abs(dy);
    if (vOverlap > 4) overlapBonus = -Math.min(180, vOverlap * 2);
  } else if (dir === 'left') {
    if (dx >= -6) return Number.POSITIVE_INFINITY;
    const edgeGap = Math.max(0, curRect.left - targetRect.right);
    const vOverlap =
      Math.min(curRect.bottom, targetRect.bottom) - Math.max(curRect.top, targetRect.top);
    primary = edgeGap + -dx * 0.25;
    ortho = Math.abs(dy);
    if (vOverlap > 4) overlapBonus = -Math.min(180, vOverlap * 2);
  } else if (dir === 'down') {
    if (dy <= 6) return Number.POSITIVE_INFINITY;
    const edgeGap = Math.max(0, targetRect.top - curRect.bottom);
    const hOverlap =
      Math.min(curRect.right, targetRect.right) - Math.max(curRect.left, targetRect.left);
    primary = edgeGap + dy * 0.25;
    ortho = Math.abs(dx);
    if (hOverlap > 4) overlapBonus = -Math.min(180, hOverlap * 2);
  } else {
    if (dy >= -6) return Number.POSITIVE_INFINITY;
    const edgeGap = Math.max(0, curRect.top - targetRect.bottom);
    const hOverlap =
      Math.min(curRect.right, targetRect.right) - Math.max(curRect.left, targetRect.left);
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

  // Fast paths: handle same-row, same-column, and sidebar moves without scanning the whole DOM.
  if (current && current.isConnected && (!activeDialog || activeDialog.contains(current))) {
    if (!activeDialog && isInSidebar(current)) {
      const sideBtns = getSidebarButtons();
      const idx = sideBtns.indexOf(current);
      if (dir === 'up') return idx > 0 ? sideBtns[idx - 1] : sideBtns[0];
      if (dir === 'down') {
        return idx >= 0 && idx < sideBtns.length - 1
          ? sideBtns[idx + 1]
          : sideBtns[sideBtns.length - 1];
      }
      if (dir === 'left') return current;
      if (dir === 'right') {
        if (lastMainFocusedEl && isElementVisible(lastMainFocusedEl) && !isInSidebar(lastMainFocusedEl)) {
          return lastMainFocusedEl;
        }
        const mainItems = getMainFocusableCandidates();
        return findBestInList(current, mainItems, 'right') ?? mainItems[0] ?? null;
      }
    }

    const row = current.closest<HTMLElement>(TV_ROW_SELECTOR);
    if (row && (dir === 'left' || dir === 'right')) {
      const rowItems = getFocusableCandidates(row)
        .map((el) => ({ el, left: el.getBoundingClientRect().left }))
        .sort((a, b) => a.left - b.left)
        .map((x) => x.el);
      const idx = rowItems.indexOf(current);
      if (idx >= 0) {
        if (dir === 'right') {
          return idx < rowItems.length - 1 ? rowItems[idx + 1] : current;
        }
        if (idx > 0) {
          return rowItems[idx - 1];
        }
        if (!activeDialog && !current.closest<HTMLElement>(TV_COL_SELECTOR)) {
          return getActiveSidebarButton() ?? current;
        }
        return current;
      }
    }

    const col = current.closest<HTMLElement>(TV_COL_SELECTOR);
    if (col && !isInSidebar(current) && (dir === 'up' || dir === 'down')) {
      const colItems = getFocusableCandidates(col)
        .map((el) => ({ el, top: el.getBoundingClientRect().top }))
        .sort((a, b) => a.top - b.top)
        .map((x) => x.el);
      const idx = colItems.indexOf(current);
      if (idx >= 0) {
        if (dir === 'up' && idx > 0) return colItems[idx - 1];
        if (dir === 'down' && idx < colItems.length - 1) return colItems[idx + 1];
      }
    }
  }

  // Full candidate scan only for cross-row jumps, leaving a column, modals, or initial focus.
  const candidates = getFocusableCandidates(activeDialog);
  if (candidates.length === 0) return null;
  if (!current || !candidates.includes(current)) {
    if (activeDialog) return candidates[0];
    if (lastMainFocusedEl && candidates.includes(lastMainFocusedEl)) {
      return lastMainFocusedEl;
    }
    return candidates.find((el) => !isInSidebar(el)) ?? candidates[0];
  }

  const col = current.closest<HTMLElement>(TV_COL_SELECTOR);
  if (col && !isInSidebar(current)) {
    if (dir === 'left' && !activeDialog) {
      const colItems = getFocusableCandidates(col);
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

  const scopedCandidates = activeDialog
    ? candidates
    : candidates.filter((el) => !isInSidebar(el));
  const hit = findBestInList(current, scopedCandidates, dir);
  if (hit) return hit;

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
      const allowArrowOut = e.key === 'ArrowUp' || e.key === 'ArrowDown';
      if (!allowArrowOut) return;
      if (tag === 'textarea') {
        const ta = active as HTMLTextAreaElement;
        if (e.key === 'ArrowUp' && ta.selectionStart > 0) return;
        if (e.key === 'ArrowDown' && ta.selectionEnd < ta.value.length) return;
      }
      if (!inDialog && !isTvPlatform()) return;
    }

    if (dir) {
      e.preventDefault();
      const now = performance.now();
      const rapid = e.repeat || now - lastKeyNavAt < 140;
      lastKeyNavAt = now;
      const current =
        active && active !== document.body && active !== document.documentElement
          ? active
          : lastFocusedEl && isElementVisible(lastFocusedEl)
            ? lastFocusedEl
            : null;
      const next = findNextFocusable(current, dir);
      if (next) {
        applyDpadFocus(next, true, rapid);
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
