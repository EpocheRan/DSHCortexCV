export const COMPOSER_COMPACT_ENTER_PX = 760;
export const COMPOSER_COMPACT_EXIT_PX = 800;

const EDITOR_SELECTOR =
  'textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]';

export function resolveComposerCompactState(widthPx: number, prevCompact: boolean): boolean {
  if (!Number.isFinite(widthPx) || widthPx <= 0) return prevCompact;
  return prevCompact ? widthPx < COMPOSER_COMPACT_EXIT_PX : widthPx < COMPOSER_COMPACT_ENTER_PX;
}

function readElementWidth(el: HTMLElement): number {
  const rectW =
    typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect().width : 0;
  if (Number.isFinite(rectW) && rectW > 0) return rectW;
  return Number.isFinite(el.clientWidth) ? el.clientWidth : 0;
}

function isBoxRendered(el: HTMLElement, win: Window | null): boolean {
  const display = win?.getComputedStyle?.(el)?.display;
  if (display === 'contents' || display === 'inline' || display === 'none') {
    return false;
  }
  return readElementWidth(el) > 0;
}

/**
 * Walks up from a composer slot button to find the real composer container card
 * (skipping `display: contents` / `inline` slot wrappers and preferring the
 * nearest rendered ancestor enclosing the chat text input).
 */
export function findComposerMeasureTarget(btn: HTMLElement): HTMLElement | null {
  const doc = btn.ownerDocument;
  const win = doc?.defaultView ?? null;
  let cur: HTMLElement | null = btn.parentElement;
  let fallbackBox: HTMLElement | null = null;
  let steps = 0;

  while (cur && cur !== doc?.body && cur !== doc?.documentElement && steps < 16) {
    steps += 1;
    if (isBoxRendered(cur, win)) {
      const w = readElementWidth(cur);
      if (w >= 180 && typeof cur.querySelector === 'function' && cur.querySelector(EDITOR_SELECTOR)) {
        return cur;
      }
      if (!fallbackBox && w >= 200) {
        fallbackBox = cur;
      }
    }
    cur = cur.parentElement;
  }

  return fallbackBox ?? doc?.documentElement ?? null;
}

/**
 * Tracks whether the enclosing composer bar is narrow and should collapse
 * CORTEX / Highlight toolbar controls into compact LED dot orbs.
 */
export function observeComposerCompact(
  btn: HTMLElement,
  onChange: (compact: boolean) => void,
): () => void {
  const doc = btn.ownerDocument;
  const win = doc?.defaultView ?? null;
  let disposed = false;
  let currentCompact = false;
  let hasMeasured = false;
  let observedTarget: HTMLElement | null = null;
  let ro: ResizeObserver | null = null;
  let rafId: number | null = null;

  const applyWidth = (w: number) => {
    if (disposed || !Number.isFinite(w) || w <= 0) return;
    const next = hasMeasured
      ? resolveComposerCompactState(w, currentCompact)
      : w < COMPOSER_COMPACT_ENTER_PX;
    if (!hasMeasured || next !== currentCompact) {
      hasMeasured = true;
      currentCompact = next;
      onChange(next);
    }
  };

  const attachObserver = (target: HTMLElement) => {
    if (observedTarget === target) return;
    ro?.disconnect();
    ro = null;
    observedTarget = target;
    const RO = win?.ResizeObserver ?? globalThis.ResizeObserver;
    if (typeof RO === 'function') {
      ro = new RO(() => {
        if (disposed) return;
        const w = readElementWidth(target);
        if (w > 0) {
          applyWidth(w);
        } else {
          measure();
        }
      });
      ro.observe(target);
    }
  };

  const measure = () => {
    if (disposed) return;
    const target = findComposerMeasureTarget(btn);
    if (target) {
      attachObserver(target);
      const w = readElementWidth(target);
      if (w > 0) {
        applyWidth(w);
        return;
      }
    }
    if (win && win.innerWidth > 0) {
      applyWidth(win.innerWidth);
    }
  };

  measure();
  if (typeof win?.requestAnimationFrame === 'function') {
    rafId = win.requestAnimationFrame(() => {
      rafId = null;
      measure();
    });
  }
  win?.addEventListener('resize', measure, { passive: true });

  return () => {
    disposed = true;
    ro?.disconnect();
    if (rafId !== null && typeof win?.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(rafId);
    }
    win?.removeEventListener('resize', measure);
  };
}
