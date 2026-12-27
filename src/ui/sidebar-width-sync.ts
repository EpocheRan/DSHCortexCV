const STORAGE_KEY = 'cortex-cv:shared-rightbar-width-px';
const MIN_SIDEBAR_WIDTH = 280;
const MAX_VIEWPORT_RATIO = 0.72;

export interface SidebarRightWidthApiLike {
  setWidth?(width: number): void;
  setPanelWidth?(width: number): void;
  resize?(width: number): void;
}

interface DetectedSizingTarget {
  readonly propEl?: HTMLElement;
  readonly propName?: string;
  readonly shellEl?: HTMLElement;
  readonly shellStyleProp?: 'width' | 'flexBasis';
  readonly gridEl?: HTMLElement;
}

function clampSidebarWidth(width: number, doc: Document): number {
  const winW = doc.defaultView?.innerWidth ?? 1440;
  const maxW = Math.max(360, Math.floor(winW * MAX_VIEWPORT_RATIO));
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxW, Math.round(width)));
}

function readStoredWidth(): number | null {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= MIN_SIDEBAR_WIDTH ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredWidth(width: number): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, String(Math.round(width)));
  } catch {
    // Ignore storage quota / sandbox errors
  }
}

function isHostManagedCssVar(prop: string): boolean {
  return prop === '--dsh-sidebar-right-panel-width' || prop.startsWith('--dsh-dockkit-');
}

/**
 * Detects DSH 0.4+ frame-managed right sidebar (`@deepseek-ai/dsh-client-ui-layout`
 * `AppFrame` + `@deepseek-ai/dsh-client-ui-sidebar-right` + DockKit).
 *
 * In DSH 0.4+, `AppFrame` globally owns, persists, and shares the rightbar width
 * across sessions (`dsh.layout.widths`) and positions the outer `<DragHandle>`
 * from React state (`normal.rightbar`). Mutating `--dsh-sidebar-right-panel-width`
 * directly on the DOM detaches the panel edge from both the grid track and the
 * drag handle, breaking horizontal resizing.
 */
export function isHostManagedRightbar(mountEl: HTMLElement): boolean {
  const doc = mountEl.ownerDocument;
  let cur: HTMLElement | null = mountEl;
  for (let depth = 0; cur && depth < 16 && cur !== doc?.body && cur !== doc?.documentElement; depth++) {
    if (
      typeof cur.hasAttribute === 'function' &&
      (cur.hasAttribute('data-sidebar-right-panel') ||
        cur.hasAttribute('data-rightbar-col') ||
        cur.hasAttribute('data-dockkit-host') ||
        cur.hasAttribute('data-dockkit-float') ||
        cur.hasAttribute('data-dockkit-pane'))
    ) {
      return true;
    }
    const panelWidthVar = cur.style?.getPropertyValue?.('--dsh-sidebar-right-panel-width')?.trim();
    if (panelWidthVar) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function findMatchingInlineCssVar(
  el: HTMLElement,
  paneWidth: number,
): string | undefined {
  const style = el.style;
  for (let i = 0; i < style.length; i++) {
    const prop = style.item(i);
    if (!prop.startsWith('--')) continue;
    if (isHostManagedCssVar(prop)) continue;
    if (!/(right|sidebar|panel|aside|pane|width)/i.test(prop)) continue;
    const val = style.getPropertyValue(prop).trim();
    if (!val.endsWith('px')) continue;
    const num = Number.parseFloat(val);
    if (Number.isFinite(num) && Math.abs(num - paneWidth) <= 40) {
      return prop;
    }
  }
  return undefined;
}

function detectSizingTarget(mountEl: HTMLElement): DetectedSizingTarget {
  const paneWidth = mountEl.getBoundingClientRect().width;
  if (paneWidth < 120) return {};

  const doc = mountEl.ownerDocument;
  const win = doc.defaultView;

  let propEl: HTMLElement | undefined;
  let propName: string | undefined;
  let shellEl: HTMLElement | undefined;
  let shellStyleProp: 'width' | 'flexBasis' | undefined;
  let gridEl: HTMLElement | undefined;

  // Check :root for global rightbar width custom property
  const rootVar = findMatchingInlineCssVar(doc.documentElement, paneWidth);
  if (rootVar) {
    propEl = doc.documentElement;
    propName = rootVar;
  }

  let cur: HTMLElement | null = mountEl.parentElement;
  for (let depth = 0; cur && depth < 12 && cur !== doc.body && cur !== doc.documentElement; depth++) {
    if (!propEl) {
      const matchedVar = findMatchingInlineCssVar(cur, paneWidth);
      if (matchedVar) {
        propEl = cur;
        propName = matchedVar;
      }
    }

    const rectW = cur.getBoundingClientRect().width;
    if (!shellEl && Math.abs(rectW - paneWidth) <= 28) {
      const inlineW = cur.style.width?.trim() ?? '';
      const inlineBasis = cur.style.flexBasis?.trim() ?? '';
      if (inlineW.endsWith('px') && Number.parseFloat(inlineW) >= 160) {
        shellEl = cur;
        shellStyleProp = 'width';
      } else if (inlineBasis.endsWith('px') && Number.parseFloat(inlineBasis) >= 160) {
        shellEl = cur;
        shellStyleProp = 'flexBasis';
      }
    }

    if (!gridEl && win) {
      const cs = win.getComputedStyle(cur);
      if (cs.display.includes('grid') && cur.style.gridTemplateColumns) {
        const parts = cur.style.gridTemplateColumns.trim().split(/\s+/);
        const last = parts[parts.length - 1] ?? '';
        if (last.endsWith('px') && Math.abs(Number.parseFloat(last) - paneWidth) <= 32) {
          gridEl = cur;
        }
      }
    }

    cur = cur.parentElement;
  }

  return {
    ...(propEl && propName ? { propEl, propName } : {}),
    ...(shellEl && shellStyleProp ? { shellEl, shellStyleProp } : {}),
    ...(gridEl ? { gridEl } : {}),
  };
}

export class SidebarWidthSyncController {
  private sharedWidthPx: number | null = readStoredWidth();
  private readonly syncCallbacks = new Set<() => void>();

  setSharedWidth(width: number, doc?: Document): void {
    const next = doc ? clampSidebarWidth(width, doc) : Math.max(MIN_SIDEBAR_WIDTH, Math.round(width));
    if (this.sharedWidthPx === next) return;
    this.sharedWidthPx = next;
    writeStoredWidth(next);
    this.syncNow();
  }

  syncNow(): void {
    for (const cb of this.syncCallbacks) {
      try {
        cb();
      } catch {
        // Ignore stale callback errors
      }
    }
  }

  attach(mountEl: HTMLElement, sidebarRightApi?: SidebarRightWidthApiLike): () => void {
    // DSH 0.4+ AppFrame natively shares, persists, and resizes rightbar width globally.
    // Mutating its inline CSS custom properties desyncs the panel from the grid track and DragHandle.
    if (isHostManagedRightbar(mountEl)) {
      return () => {};
    }

    const doc = mountEl.ownerDocument;
    const win = doc.defaultView ?? globalThis;
    const attachedAt = Date.now();

    let isDragging = false;
    let dragObservedResize = false;
    let dragReleaseTimer: ReturnType<typeof setTimeout> | null = null;
    let applyingOverride = false;
    let lastAppliedWidth = 0;
    let detected: DetectedSizingTarget = {};
    const timers: ReturnType<typeof setTimeout>[] = [];

    const applyWidth = (rawWidth: number): void => {
      if (isDragging || !mountEl.isConnected || isHostManagedRightbar(mountEl)) return;
      const targetW = clampSidebarWidth(rawWidth, doc);
      const currentW = mountEl.clientWidth;
      if (currentW > 0 && Math.abs(currentW - targetW) <= 2) {
        lastAppliedWidth = targetW;
        return;
      }

      applyingOverride = true;
      lastAppliedWidth = targetW;
      try {
        // 1. Native service setter if host exposes one
        try {
          sidebarRightApi?.setWidth?.(targetW);
          sidebarRightApi?.setPanelWidth?.(targetW);
          sidebarRightApi?.resize?.(targetW);
        } catch {
          // Non-fatal
        }

        // 2. Refresh detected DOM sizing target if needed
        if (!detected.propEl && !detected.shellEl && !detected.gridEl) {
          detected = detectSizingTarget(mountEl);
        }

        // 3. Apply to inline CSS variable / rightbar shell / grid track
        if (detected.propEl && detected.propName) {
          detected.propEl.style.setProperty(detected.propName, `${targetW}px`);
        }
        if (detected.shellEl && detected.shellStyleProp) {
          detected.shellEl.style[detected.shellStyleProp] = `${targetW}px`;
        }
        if (detected.gridEl && detected.gridEl.style.gridTemplateColumns) {
          const parts = detected.gridEl.style.gridTemplateColumns.trim().split(/\s+/);
          const last = parts[parts.length - 1] ?? '';
          if (parts.length >= 2 && last.endsWith('px')) {
            parts[parts.length - 1] = `${targetW}px`;
            detected.gridEl.style.gridTemplateColumns = parts.join(' ');
          }
        }
      } finally {
        win.setTimeout(() => {
          applyingOverride = false;
        }, 40);
      }
    };

    const onPointerDown = () => {
      isDragging = true;
      dragObservedResize = false;
      if (dragReleaseTimer !== null) {
        clearTimeout(dragReleaseTimer);
        dragReleaseTimer = null;
      }
    };

    const onPointerEnd = () => {
      if (!isDragging) return;
      if (dragObservedResize && mountEl.isConnected) {
        const finalW = mountEl.clientWidth;
        if (finalW >= MIN_SIDEBAR_WIDTH) {
          this.setSharedWidth(finalW, doc);
          lastAppliedWidth = this.sharedWidthPx ?? Math.round(finalW);
        }
      }
      dragObservedResize = false;
      if (dragReleaseTimer !== null) clearTimeout(dragReleaseTimer);
      dragReleaseTimer = setTimeout(() => {
        isDragging = false;
        dragReleaseTimer = null;
      }, 160);
    };

    doc.addEventListener('pointerdown', onPointerDown, true);
    doc.addEventListener('pointerup', onPointerEnd, true);
    doc.addEventListener('pointercancel', onPointerEnd, true);

    // Sync initial width in rAF (non-blocking during React commit); skip DOM ancestor walk if already synced
    const runInitialSync = () => {
      if (!mountEl.isConnected || isHostManagedRightbar(mountEl)) return;
      const w = mountEl.clientWidth;
      if (w < 120) return;
      if (this.sharedWidthPx !== null) {
        if (Math.abs(w - this.sharedWidthPx) <= 2) {
          lastAppliedWidth = this.sharedWidthPx;
          return;
        }
        applyWidth(this.sharedWidthPx);
      } else if (w >= MIN_SIDEBAR_WIDTH) {
        this.setSharedWidth(w, doc);
        lastAppliedWidth = this.sharedWidthPx ?? Math.round(w);
      }
    };

    const rafId =
      typeof win.requestAnimationFrame === 'function'
        ? win.requestAnimationFrame(runInitialSync)
        : null;
    if (rafId === null) runInitialSync();
    timers.push(setTimeout(runInitialSync, 140));

    const onExternalSync = () => {
      if (this.sharedWidthPx === null || isDragging || !mountEl.isConnected || mountEl.clientWidth === 0) {
        return;
      }
      applyWidth(this.sharedWidthPx);
    };
    this.syncCallbacks.add(onExternalSync);

    let disconnectRo: (() => void) | undefined;
    const RO = doc.defaultView?.ResizeObserver ?? globalThis.ResizeObserver;
    if (typeof RO === 'function') {
      const ro = new RO((entries) => {
        if (!mountEl.isConnected) return;
        const w = entries[0]?.contentRect?.width ?? mountEl.clientWidth;
        if (w < MIN_SIDEBAR_WIDTH) return;
        if (applyingOverride) return;

        // If user is dragging OR resizing after initial settle, record new shared width
        if (isDragging) {
          if (Math.abs(w - lastAppliedWidth) > 2) {
            dragObservedResize = true;
            this.setSharedWidth(w, doc);
            lastAppliedWidth = this.sharedWidthPx ?? Math.round(w);
          }
          return;
        }
        if (Date.now() - attachedAt > 450 && Math.abs(w - lastAppliedWidth) > 3) {
          this.setSharedWidth(w, doc);
          lastAppliedWidth = this.sharedWidthPx ?? Math.round(w);
          return;
        }

        // During early mount window, if DSH rewrote a different per-session default width, re-sync
        if (
          this.sharedWidthPx !== null &&
          Date.now() - attachedAt <= 450 &&
          Math.abs(w - this.sharedWidthPx) > 3
        ) {
          applyWidth(this.sharedWidthPx);
        }
      });
      ro.observe(mountEl);
      disconnectRo = () => ro.disconnect();
    }

    return () => {
      this.syncCallbacks.delete(onExternalSync);
      if (rafId !== null && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rafId);
      }
      for (const t of timers) clearTimeout(t);
      if (dragReleaseTimer !== null) clearTimeout(dragReleaseTimer);
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('pointerup', onPointerEnd, true);
      doc.removeEventListener('pointercancel', onPointerEnd, true);
      disconnectRo?.();
    };
  }
}
