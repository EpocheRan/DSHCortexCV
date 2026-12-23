import type { ResponsiveTier } from '../contracts/bridge.schema.js';
import {
  clampLeftPaneWidth,
  clampRightPaneWidth,
  LEFT_DEFAULT_WIDTH_PX,
  resolveResponsiveTier,
  RIGHT_DEFAULT_WIDTH_PX,
  SPINE_WIDTH_PX,
} from '../core/layout.js';

export interface SplitterMountOptions {
  readonly rootEl: HTMLElement;
  readonly rightPanelEl: HTMLElement;
  readonly leftSplitterEl: HTMLElement;
  readonly rightSplitterEl: HTMLElement;
  readonly hudEl?: HTMLElement | null;
  readonly onTierChange?: (tier: ResponsiveTier, widthPx: number) => void;
  readonly onResizeEnd?: (tier: ResponsiveTier, widthPx: number) => void;
}

export interface SplitterController {
  readonly getRightWidth: () => number;
  readonly getCurrentTier: () => ResponsiveTier;
  readonly setRightWidth: (widthPx: number) => void;
  readonly toggleSpineCollapse: () => void;
  readonly destroy: () => void;
}

const TIER_LABELS: Record<ResponsiveTier, string> = {
  spine: 'SPINE // 48px 战术脊柱轨',
  xs: 'XS // 微视窗聚焦态',
  sm: 'SM // 紧凑窄栏态',
  md: 'MD // 标准常驻态',
  xl: 'XL // 宽幅研判态',
};

export function mountFluidSplitters(options: SplitterMountOptions): SplitterController {
  let leftWidth = LEFT_DEFAULT_WIDTH_PX;
  let rightWidth = RIGHT_DEFAULT_WIDTH_PX;
  let lastExpandedRightWidth = RIGHT_DEFAULT_WIDTH_PX;
  let currentTier: ResponsiveTier = resolveResponsiveTier(rightWidth);
  let hudTimer: ReturnType<typeof setTimeout> | null = null;

  const showHud = (text: string) => {
    const hud = options.hudEl;
    if (!hud) return;
    hud.textContent = text;
    hud.classList.add('show');
    if (hudTimer !== null) clearTimeout(hudTimer);
    hudTimer = setTimeout(() => {
      hud.classList.remove('show');
    }, 900);
  };

  const applyWidths = (emitHud = false) => {
    options.rootEl.style.setProperty('--left-w', `${leftWidth}px`);
    options.rootEl.style.setProperty('--right-w', `${rightWidth}px`);
    const nextTier = resolveResponsiveTier(rightWidth);
    options.rightPanelEl.dataset.tier = nextTier;
    if (rightWidth >= 225) {
      lastExpandedRightWidth = rightWidth;
    }
    const tierChanged = nextTier !== currentTier;
    currentTier = nextTier;
    options.onTierChange?.(currentTier, rightWidth);
    if (emitHud) {
      showHud(`RIGHT ${rightWidth}px · ${TIER_LABELS[currentTier]}`);
    } else if (tierChanged) {
      showHud(`${TIER_LABELS[currentTier]} (${rightWidth}px)`);
    }
  };

  let dragMode: 'left' | 'right' | null = null;

  const onLeftMouseDown = (ev: MouseEvent) => {
    ev.preventDefault();
    dragMode = 'left';
    document.body.classList.add('is-resizing');
    options.leftSplitterEl.classList.add('dragging');
  };

  const onRightMouseDown = (ev: MouseEvent) => {
    ev.preventDefault();
    dragMode = 'right';
    document.body.classList.add('is-resizing');
    options.rightSplitterEl.classList.add('dragging');
  };

  const onRightDoubleClick = () => {
    toggleSpineCollapse();
  };

  const onWindowMouseMove = (ev: MouseEvent) => {
    if (!dragMode) return;
    const rect = options.rootEl.getBoundingClientRect();
    if (dragMode === 'left') {
      leftWidth = clampLeftPaneWidth(ev.clientX - rect.left);
      options.rootEl.style.setProperty('--left-w', `${leftWidth}px`);
      showHud(`LEFT ${leftWidth}px`);
      return;
    }
    const rawRight = rect.right - ev.clientX;
    rightWidth = clampRightPaneWidth(rawRight);
    applyWidths(true);
  };

  const onWindowMouseUp = () => {
    if (!dragMode) return;
    const finished = dragMode;
    dragMode = null;
    document.body.classList.remove('is-resizing');
    options.leftSplitterEl.classList.remove('dragging');
    options.rightSplitterEl.classList.remove('dragging');
    if (finished === 'right') {
      options.onResizeEnd?.(currentTier, rightWidth);
    }
  };

  const toggleSpineCollapse = () => {
    if (currentTier === 'spine') {
      rightWidth = clampRightPaneWidth(lastExpandedRightWidth || RIGHT_DEFAULT_WIDTH_PX);
    } else {
      lastExpandedRightWidth = rightWidth;
      rightWidth = SPINE_WIDTH_PX;
    }
    applyWidths(true);
    options.onResizeEnd?.(currentTier, rightWidth);
  };

  options.leftSplitterEl.addEventListener('mousedown', onLeftMouseDown);
  options.rightSplitterEl.addEventListener('mousedown', onRightMouseDown);
  options.rightSplitterEl.addEventListener('dblclick', onRightDoubleClick);
  window.addEventListener('mousemove', onWindowMouseMove);
  window.addEventListener('mouseup', onWindowMouseUp);

  applyWidths(false);

  return {
    getRightWidth: () => rightWidth,
    getCurrentTier: () => currentTier,
    setRightWidth: (w: number) => {
      rightWidth = clampRightPaneWidth(w);
      applyWidths(false);
    },
    toggleSpineCollapse,
    destroy: () => {
      if (hudTimer !== null) clearTimeout(hudTimer);
      options.leftSplitterEl.removeEventListener('mousedown', onLeftMouseDown);
      options.rightSplitterEl.removeEventListener('mousedown', onRightMouseDown);
      options.rightSplitterEl.removeEventListener('dblclick', onRightDoubleClick);
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('mouseup', onWindowMouseUp);
    },
  };
}
