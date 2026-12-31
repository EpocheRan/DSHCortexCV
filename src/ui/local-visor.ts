import type { ResponsiveTier } from '../contracts/bridge.schema.js';
import type { GraphNode, SectorCluster } from '../contracts/graph.schema.js';
import {
  buildCVPolyline,
  evalPolyline,
  resolveResponsiveTier,
  routeClusterEdges,
} from '../core/layout.js';
import { sanitizeEdgeLabel, type CortexStore } from '../core/store.js';
import {
  buildWaferBank,
  clusterHasBridge,
  getClusterBridgePartners,
} from '../core/wafer.js';
import {
  renderCrossSectorStubSvg,
  renderDynamicRulersMarkup,
  renderPhysicalCVEdgeSvg,
  renderPhysicalCVNodeSvg,
  renderReticleSvgMarkup,
  type LocalSvgLodDetail,
  type ReticleState,
} from './local-svg.js';
import {
  bridgeIconHtml,
  cortexGlyphActiveSvg,
  cortexGlyphPrevSvg,
  escapeHtml,
  renderWaferBadgeSvgInner,
  transferRailSvg,
} from './svg-icons.js';

export interface LocalViewportState {
  tx: number;
  ty: number;
  k: number;
}

export interface LocalPointerState {
  insideLocal: boolean;
  wx: number;
  wy: number;
  hoveredNodeId: string | null;
  hoveredExtTarget: string | null;
}

export interface ManualNodeCreateRequest {
  readonly parentNodeId: string;
  readonly term: string;
  readonly edgeLabel: string;
}

export interface ManualNodeCreateResult {
  readonly created: boolean;
  readonly nodeId?: string;
  readonly error?: string;
}

export interface EdgeRelationInferActionResult {
  readonly updatedCount: number;
  readonly totalEdges: number;
  readonly usedFallback: boolean;
  readonly fallbackReason?: string;
}

export interface LocalVisorCallbacks {
  readonly onOpenGlobal: (expandAll: boolean) => void;
  readonly onExpandFromSpine?: () => void;
  readonly onWakeFromNative?: () => void;
  readonly onToast: (msg: string) => void;
  readonly onInteract?: () => void;
  readonly onNodeActivated?: (nodeId: string, prevNodeId: string | null) => void;
  readonly onSessionsArchived?: (sessionIds: readonly string[]) => void;
  readonly onManualCreateNode?: (
    req: ManualNodeCreateRequest,
  ) => Promise<ManualNodeCreateResult>;
  readonly onInferEdgeRelations?: (
    clusterId: string,
  ) => Promise<EdgeRelationInferActionResult>;
}

interface AnimatedNodeVisual {
  x: number;
  y: number;
  scale: number;
  opacity: number;
}

export class LocalVisorView {
  private readonly hostEl: HTMLElement;
  private readonly store: CortexStore;
  private readonly callbacks: LocalVisorCallbacks;

  private drawerOpen = false;
  private drawerFilter: 'all' | 'bridge' | 'multi' = 'all';
  private narrowTopoOpen = false;
  private linkFromId: string | null = null;
  private currentTier: ResponsiveTier = 'md';
  private monitorOn = true;

  readonly vp: LocalViewportState = { tx: 0, ty: 0, k: 1 };
  private camTarget: LocalViewportState | null = null;
  private readonly animNodes = new Map<string, AnimatedNodeVisual>();
  private lastRenderedClusterId: string | null = null;
  readonly pointer: LocalPointerState = {
    insideLocal: false,
    wx: 194,
    wy: 116,
    hoveredNodeId: null,
    hoveredExtTarget: null,
  };
  readonly reticle: ReticleState = {
    x: 194,
    y: 116,
    w: 138,
    h: 52,
    tx: 194,
    ty: 116,
    tw: 138,
    th: 52,
    spread: 0,
    packetT: 1,
    polyPts: null,
  };
  private reticleRafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private dragging = false;
  private dragLastX = 0;
  private dragLastY = 0;
  private renderSeq = 0;
  private cachedStageW = 0;
  private cachedStageH = 0;
  private opticCanvasEl: HTMLCanvasElement | null = null;
  private stageElCache: HTMLElement | null = null;
  private svgElCache: SVGSVGElement | null = null;
  private vpElCache: SVGGElement | null = null;
  private zoomLblCache: HTMLElement | null = null;
  private topRulerSvgCache: SVGSVGElement | null = null;
  private leftRulerSvgCache: SVGSVGElement | null = null;
  private lodStampCache: HTMLElement | null = null;
  private vxElCache: HTMLElement | null = null;
  private vxLblCache: HTMLElement | null = null;
  private vyElCache: HTMLElement | null = null;
  private readoutElCache: HTMLElement | null = null;
  private readoutLine1El: HTMLElement | null = null;
  private readoutLine2El: HTMLElement | null = null;
  private readoutLine3El: HTMLElement | null = null;
  private lastSvgViewBox = '';
  private lastReadoutKey = '';
  private lastRulerKey = '';
  private lastRulerRedrawMs = 0;
  private rulerTrailingTimerId: ReturnType<typeof setTimeout> | null = null;
  private lastViewportMoveMs = 0;
  private pendingTransformRafId: number | null = null;
  private pendingHoverRafId: number | null = null;
  private pendingHoverEvent: { clientX: number; clientY: number; target: Element | null } | null = null;
  private lastEdgeAnimRedrawMs = 0;
  private lastWaferKey = '';
  private lastSvgTopoSig = '';
  private lastActiveNodeId: string | null = null;
  private noteBoundNodeId: string | null = null;
  private noteExpanded = false;
  private noteEditing = false;
  private inlinePopoverEl: HTMLElement | null = null;
  private inlinePopoverCleanup: (() => void) | null = null;
  private inferringRelations = false;
  private currentSvgLod: LocalSvgLodDetail = 'full';
  private isViewportCulled = false;
  private lastCullSafeBounds: { minX: number; maxX: number; minY: number; maxY: number } | null =
    null;
  private cullRenderTimerId: ReturnType<typeof setTimeout> | null = null;
  private readonly nodeGroupEls = new Map<string, SVGGElement>();
  private readonly edgeGroupEls = new Map<string, SVGGElement>();
  private edgesLayerEl: SVGGElement | null = null;
  private reticleDom: {
    group: SVGGElement;
    crossL: SVGLineElement;
    crossR: SVGLineElement;
    crossT: SVGLineElement;
    crossB: SVGLineElement;
    aimL: SVGLineElement;
    aimR: SVGLineElement;
    frame: SVGRectElement;
    corners: SVGPathElement;
    dotTL: SVGRectElement;
    dotTR: SVGRectElement;
    dotBL: SVGRectElement;
    dotBR: SVGRectElement;
    label: SVGTextElement;
    packetLine: SVGLineElement;
    packetHead: SVGRectElement;
  } | null = null;

  private readonly onWindowMouseMoveBound: (ev: MouseEvent) => void;
  private readonly onWindowMouseUpBound: () => void;
  private readonly onKeyDownBound: (ev: KeyboardEvent) => void;

  constructor(hostEl: HTMLElement, store: CortexStore, callbacks: LocalVisorCallbacks) {
    this.hostEl = hostEl;
    this.store = store;
    this.callbacks = callbacks;

    this.onWindowMouseMoveBound = (ev) => this.handleWindowMouseMove(ev);
    this.onWindowMouseUpBound = () => {
      if (this.dragging) {
        this.dragging = false;
        this.scheduleTrailingRulerFlush();
      }
    };
    this.onKeyDownBound = (ev) => {
      if (ev.key === 'Escape') {
        if (this.inlinePopoverEl) {
          this.closeInlinePopover();
          return;
        }
        if (this.noteEditing) {
          this.cancelNoteEdit();
          return;
        }
        if (this.drawerOpen) this.toggleDrawer(false);
        if (this.linkFromId) {
          this.cancelLinkMode();
          this.render(false);
        }
      }
    };

    this.mountSkeleton();
    this.bindEvents();
    const active = this.store.getActiveNodeOrNull();
    let pendingFromNode: GraphNode | null = null;
    if (active) {
      const savedVp = this.store.getSavedLocalViewport(active.cluster);
      if (savedVp) {
        this.vp.tx = savedVp.tx;
        this.vp.ty = savedVp.ty;
        this.vp.k = savedVp.k;
      }
      const recentTr = this.store.consumeRecentTransition(1500);
      if (recentTr && recentTr.toId === active.id && recentTr.fromId !== active.id) {
        const candidate = this.store.getNode(recentTr.fromId);
        if (candidate && candidate.cluster === active.cluster) {
          pendingFromNode = candidate;
        }
      }
      const startNode = pendingFromNode ?? active;
      this.reticle.x = startNode.lx;
      this.reticle.y = startNode.ly;
      this.reticle.tx = startNode.lx;
      this.reticle.ty = startNode.ly;
      this.reticle.w = startNode.isRoot ? 138 : 126;
      this.reticle.h = startNode.isRoot ? 52 : 46;
      this.reticle.tw = this.reticle.w;
      this.reticle.th = this.reticle.h;
    }
    this.render(false);
    if (active && pendingFromNode) {
      this.launchReticleTo(pendingFromNode, active);
    }
  }

  getOpticCanvas(): HTMLCanvasElement | null {
    return this.opticCanvasEl ?? this.hostEl.querySelector<HTMLCanvasElement>('.local-optic-canvas');
  }

  getStageElement(): HTMLElement | null {
    return this.stageElCache ?? this.hostEl.querySelector<HTMLElement>('.bio-visor-stage');
  }

  getCurrentTier(): ResponsiveTier {
    return this.currentTier;
  }

  isReticleAnimating(): boolean {
    return this.reticleRafId !== null;
  }

  isViewportMoving(nowMs = performance.now()): boolean {
    return (
      this.dragging ||
      this.camTarget !== null ||
      this.pendingTransformRafId !== null ||
      nowMs - this.lastViewportMoveMs < 110
    );
  }

  /**
   * Keeps SVG viewBox & camera offsets locked 1:1 with the actual rendered stage/canvas CSS dimensions,
   * preventing any coordinate drift between Canvas photons/dot-matrix and SVG edges/cards after resize
   * or dock height changes.
   */
  syncStageSize(cssW: number, cssH: number): void {
    if (cssW <= 0 || cssH <= 0) return;
    const nextW = Math.round(cssW);
    const nextH = Math.round(cssH);
    if (nextW === this.cachedStageW && nextH === this.cachedStageH) return;
    this.cachedStageW = nextW;
    this.cachedStageH = nextH;
    this.applyTransform(false);
  }

  /**
   * Expands the bottom Consciousness Dock note drawer for the currently active node
   * (used when a user appends a note via text selection or opens note editing).
   */
  revealActiveNodeNote(startEditing = false): void {
    const cur = this.store.getActiveNodeOrNull();
    if (!cur) return;
    this.noteBoundNodeId = cur.id;
    this.noteExpanded = true;
    this.noteEditing = startEditing;
    this.renderDock(true);
    if (startEditing) {
      this.focusNoteTextarea();
    }
  }

  setMonitorEnabled(enabled: boolean): void {
    this.monitorOn = enabled;
    if (enabled) {
      this.render(false);
    }
  }

  setTier(tier: ResponsiveTier): void {
    const prev = this.currentTier;
    this.currentTier = tier;
    this.hostEl.dataset.tier = tier;
    if (prev !== tier) {
      this.render(false);
    }
  }

  getCameraOffsets(cssW: number, cssH: number): {
    txEff: number;
    tyEff: number;
    anchorWX: number;
    anchorWY: number;
  } {
    const cur = this.store.getActiveNodeOrNull();
    const anchorWX = this.currentTier === 'xs' && cur ? cur.lx : 204;
    const anchorWY = this.currentTier === 'xs' && cur ? cur.ly : 228;
    const txEff = cssW * 0.5 - anchorWX * this.vp.k + this.vp.tx;
    const tyEff = cssH * 0.5 - anchorWY * this.vp.k + this.vp.ty;
    return { txEff, tyEff, anchorWX, anchorWY };
  }

  resetView(notify = false): void {
    this.camTarget = null;
    this.vp.tx = 0;
    this.vp.ty = 0;
    this.vp.k = 1;
    this.applyTransform();
    if (notify) this.callbacks.onToast('CV_AXIS // 视界已归位 1:1');
  }

  frameClusterSmooth(): void {
    if (!this.monitorOn || this.currentTier === 'spine') return;
    const stageEl = this.getStageElement();
    if (!stageEl) return;
    const sw = stageEl.clientWidth;
    const sh = stageEl.clientHeight;
    if (sw > 0) this.cachedStageW = Math.round(sw);
    if (sh > 0) this.cachedStageH = Math.round(sh);
    const cssW = this.cachedStageW > 0 ? this.cachedStageW : 480;
    const cssH = this.cachedStageH > 0 ? this.cachedStageH : 500;

    const cur = this.store.getActiveNodeOrNull();
    if (!cur) return;
    const visibleNodes = this.store
      .getClusterNodes(cur.cluster)
      .filter((n) => !this.store.getNodeMetrics(n.id).hiddenByFold);
    if (visibleNodes.length === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of visibleNodes) {
      const hw = n.isRoot ? 76 : 70;
      const hh = n.isRoot ? 34 : 30;
      if (n.lx - hw < minX) minX = n.lx - hw;
      if (n.lx + hw > maxX) maxX = n.lx + hw;
      if (n.ly - hh < minY) minY = n.ly - hh;
      if (n.ly + hh > maxY) maxY = n.ly + hh;
    }

    const boxW = Math.max(220, maxX - minX + 48);
    const boxH = Math.max(180, maxY - minY + 64);
    const availW = Math.max(180, cssW - 40);
    const availH = Math.max(180, cssH - 68);
    const targetK = Math.max(0.54, Math.min(1.0, Math.min(availW / boxW, availH / boxH)));

    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;
    const anchorWX = this.currentTier === 'xs' ? cur.lx : 204;
    const anchorWY = this.currentTier === 'xs' ? cur.ly : 228;

    this.camTarget = {
      k: targetK,
      tx: (anchorWX - centerX) * targetK,
      ty: (anchorWY - centerY) * targetK,
    };
    this.ensureAnimationLoop();
  }

  private ensureAnimationLoop(): void {
    if (this.reticleRafId !== null) return;
    const raf =
      this.hostEl.ownerDocument.defaultView?.requestAnimationFrame ?? requestAnimationFrame;
    this.reticleRafId = raf(() => this.stepAnimations());
  }

  launchReticleTo(fromNode: GraphNode | null, toNode: GraphNode): void {
    this.callbacks.onInteract?.();
    this.reticle.tx = toNode.lx;
    this.reticle.ty = toNode.ly;
    this.reticle.tw = toNode.isRoot ? 138 : 126;
    this.reticle.th = toNode.isRoot ? 52 : 46;
    this.reticle.spread = 15;

    if (fromNode && fromNode.cluster === toNode.cluster && fromNode.id !== toNode.id) {
      const fromAnim = this.animNodes.get(fromNode.id);
      const fx = fromAnim?.x ?? fromNode.lx;
      const fy = fromAnim?.y ?? fromNode.ly;
      const clusterVisible = this.store
        .getClusterNodes(toNode.cluster)
        .filter((n) => !this.store.getNodeMetrics(n.id).hiddenByFold);
      const isSecondary = toNode.parent !== fromNode.id && fromNode.parent !== toNode.id;
      this.reticle.polyPts = buildCVPolyline(
        fx,
        fy,
        fromNode.isRoot ? 52 : 46,
        toNode.lx,
        toNode.ly,
        toNode.isRoot ? 52 : 46,
        {
          isSecondary,
          obstacles: clusterVisible,
        },
      ).pts;
      this.reticle.packetT = 0;
    } else {
      this.reticle.x = toNode.lx;
      this.reticle.y = toNode.ly;
      this.reticle.polyPts = null;
      this.reticle.packetT = 1;
    }

    this.updateReticleDom(
      Math.hypot(this.reticle.tx - this.reticle.x, this.reticle.ty - this.reticle.y),
    );
    this.ensureAnimationLoop();
  }

  private stepAnimations(): void {
    this.reticleRafId = null;
    let active = false;

    // 1. Reticle slew + packet pulse
    const dx = this.reticle.tx - this.reticle.x;
    const dy = this.reticle.ty - this.reticle.y;
    const dw = this.reticle.tw - this.reticle.w;
    const dh = this.reticle.th - this.reticle.h;
    const dist = Math.hypot(dx, dy);

    if (dist > 0.35 || Math.abs(dw) > 0.3 || Math.abs(dh) > 0.3 || this.reticle.spread > 0.25) {
      this.reticle.x += dx * 0.27;
      this.reticle.y += dy * 0.27;
      this.reticle.w += dw * 0.27;
      this.reticle.h += dh * 0.27;
      this.reticle.spread *= 0.77;
      active = true;
    } else {
      this.reticle.x = this.reticle.tx;
      this.reticle.y = this.reticle.ty;
      this.reticle.w = this.reticle.tw;
      this.reticle.h = this.reticle.th;
      this.reticle.spread = 0;
    }

    if (this.reticle.packetT < 1) {
      this.reticle.packetT = Math.min(1, this.reticle.packetT + 0.085);
      active = true;
    }

    // 2. Smooth node spawn & sibling layout spring interpolation
    const movedNodeIds = new Set<string>();
    let anyNodeStillMoving = false;
    const cur = this.store.getActiveNodeOrNull();
    if (!cur) return;
    const visibleNodes = this.store
      .getClusterNodes(cur.cluster)
      .filter((n) => !this.store.getNodeMetrics(n.id).hiddenByFold);

    for (const n of visibleNodes) {
      const anim = this.animNodes.get(n.id);
      if (!anim) continue;
      const ndx = n.lx - anim.x;
      const ndy = n.ly - anim.y;
      const dScale = 1 - anim.scale;
      const dOp = 1 - anim.opacity;
      if (
        Math.abs(ndx) > 0.35 ||
        Math.abs(ndy) > 0.35 ||
        Math.abs(dScale) > 0.008 ||
        Math.abs(dOp) > 0.015
      ) {
        anim.x += ndx * 0.22;
        anim.y += ndy * 0.22;
        anim.scale += dScale * 0.24;
        anim.opacity = Math.min(1, anim.opacity + dOp * 0.26);
        movedNodeIds.add(n.id);
        anyNodeStillMoving = true;
        active = true;
      } else if (anim.x !== n.lx || anim.y !== n.ly || anim.scale !== 1 || anim.opacity !== 1) {
        anim.x = n.lx;
        anim.y = n.ly;
        anim.scale = 1;
        anim.opacity = 1;
        movedNodeIds.add(n.id);
      }
    }

    if (movedNodeIds.size > 0) {
      this.applyAnimatedNodePositions(visibleNodes, movedNodeIds, !anyNodeStillMoving);
    }

    // 3. Smooth auto-framing camera interpolation
    if (this.camTarget) {
      const dtx = this.camTarget.tx - this.vp.tx;
      const dty = this.camTarget.ty - this.vp.ty;
      const dk = this.camTarget.k - this.vp.k;
      if (Math.abs(dtx) > 0.4 || Math.abs(dty) > 0.4 || Math.abs(dk) > 0.003) {
        this.vp.tx += dtx * 0.18;
        this.vp.ty += dty * 0.18;
        this.vp.k += dk * 0.18;
        this.applyTransform();
        active = true;
      } else {
        this.vp.tx = this.camTarget.tx;
        this.vp.ty = this.camTarget.ty;
        this.vp.k = this.camTarget.k;
        this.camTarget = null;
        this.applyTransform();
      }
    }

    this.updateReticleDom(dist);
    this.syncVernierAndReadout();
    if (active) {
      this.ensureAnimationLoop();
    }
  }

  private rebuildSvgElementCaches(svg: SVGSVGElement): void {
    this.svgElCache = svg;
    this.vpElCache = svg.querySelector<SVGGElement>('.local-viewport-g');
    this.nodeGroupEls.clear();
    this.edgeGroupEls.clear();
    this.edgesLayerEl = svg.querySelector<SVGGElement>('.local-edges-layer');
    svg.querySelectorAll<SVGGElement>('.node-group[data-node-id]').forEach((el) => {
      const nid = el.getAttribute('data-node-id');
      if (nid) this.nodeGroupEls.set(nid, el);
    });
    if (this.edgesLayerEl) {
      this.edgesLayerEl.querySelectorAll<SVGGElement>('.edge-group[data-from][data-to]').forEach((el) => {
        const from = el.getAttribute('data-from');
        const to = el.getAttribute('data-to');
        if (from && to) this.edgeGroupEls.set(`${from}\0${to}`, el);
      });
    }
  }

  private applyAnimatedNodePositions(
    visibleNodes: readonly GraphNode[],
    movedNodeIds?: ReadonlySet<string>,
    isSettled = false,
    skipEdges = false,
  ): void {
    const svg = this.hostEl.querySelector<SVGSVGElement>('.local-graph-svg');
    if (!svg) return;
    if (this.nodeGroupEls.size === 0 || !this.edgesLayerEl?.isConnected) {
      this.rebuildSvgElementCaches(svg);
    }

    const nodeById = new Map(visibleNodes.map((n) => [n.id, n]));
    const targetIds = movedNodeIds ?? new Set(visibleNodes.map((n) => n.id));

    for (const nid of targetIds) {
      const el = this.nodeGroupEls.get(nid);
      const node = nodeById.get(nid);
      const anim = this.animNodes.get(nid);
      if (!el || !node || !anim) continue;
      const isIdentity =
        Math.abs(anim.x - node.lx) < 0.05 &&
        Math.abs(anim.y - node.ly) < 0.05 &&
        Math.abs(anim.scale - 1) < 0.002;
      if (isIdentity) {
        el.removeAttribute('transform');
      } else {
        el.setAttribute(
          'transform',
          `translate(${anim.x.toFixed(1)}, ${anim.y.toFixed(1)}) scale(${anim.scale.toFixed(3)}) translate(${(-node.lx).toFixed(1)}, ${(-node.ly).toFixed(1)})`,
        );
      }
      el.setAttribute('opacity', anim.opacity.toFixed(3));
    }

    const edgesLayer = this.edgesLayerEl;
    if (skipEdges || !edgesLayer) return;

    const graph = this.store.getGraph();
    const cur = this.store.getActiveNodeOrNull();
    if (!cur) return;

    const dirtyEdges = graph.edges.filter(
      (e) =>
        !e.cross &&
        nodeById.has(e.from) &&
        nodeById.has(e.to) &&
        (targetIds.has(e.from) || targetIds.has(e.to)),
    );
    if (dirtyEdges.length === 0) return;

    // Throttle heavy multi-edge redraws to ~30fps mid-flight while nodes glide at 60fps; always flush on settle
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!isSettled && dirtyEdges.length > 6 && nowMs - this.lastEdgeAnimRedrawMs < 33) {
      return;
    }
    this.lastEdgeAnimRedrawMs = nowMs;

    const animatedNodes = visibleNodes.map((n) => {
      const a = this.animNodes.get(n.id);
      return a ? { ...n, lx: a.x, ly: a.y } : n;
    });
    const routedPolys = routeClusterEdges(animatedNodes, graph.edges);

    // Fast in-place patch of ONLY edges whose endpoints moved (avoids tearing down untouched edges)
    const ns = 'http://www.w3.org/2000/svg';
    let missingCache = false;
    for (const e of dirtyEdges) {
      const key = `${e.from}\0${e.to}`;
      const oldEdgeEl = this.edgeGroupEls.get(key);
      if (!oldEdgeEl || !oldEdgeEl.isConnected) {
        missingCache = true;
        break;
      }
      const fromNode = nodeById.get(e.from)!;
      const toNode = nodeById.get(e.to)!;
      const fa = this.animNodes.get(fromNode.id);
      const ta = this.animNodes.get(toNode.id);
      const virtualFrom = fa ? { ...fromNode, lx: fa.x, ly: fa.y } : fromNode;
      const virtualTo = ta ? { ...toNode, lx: ta.x, ly: ta.y } : toNode;
      const isSecondary = toNode.parent !== fromNode.id && fromNode.parent !== toNode.id;
      const tmp = svg.ownerDocument.createElementNS(ns, 'g');
      tmp.innerHTML = renderPhysicalCVEdgeSvg(
        e,
        virtualFrom,
        virtualTo,
        cur.id,
        this.store.getNodeMetrics(toNode.id).ephemeral,
        this.currentSvgLod,
        { isSecondary },
        routedPolys.get(key),
      );
      const replacement = tmp.firstElementChild as SVGGElement | null;
      if (replacement) {
        oldEdgeEl.replaceWith(replacement);
        this.edgeGroupEls.set(key, replacement);
      }
    }

    if (missingCache) {
      const edgesMarkup: string[] = [];
      for (const e of graph.edges) {
        if (e.cross || !nodeById.has(e.from) || !nodeById.has(e.to)) continue;
        const fromNode = nodeById.get(e.from)!;
        const toNode = nodeById.get(e.to)!;
        const fa = this.animNodes.get(fromNode.id);
        const ta = this.animNodes.get(toNode.id);
        const virtualFrom = fa ? { ...fromNode, lx: fa.x, ly: fa.y } : fromNode;
        const virtualTo = ta ? { ...toNode, lx: ta.x, ly: ta.y } : toNode;
        const key = `${e.from}\0${e.to}`;
        const isSecondary = toNode.parent !== fromNode.id && fromNode.parent !== toNode.id;
        edgesMarkup.push(
          renderPhysicalCVEdgeSvg(
            e,
            virtualFrom,
            virtualTo,
            cur.id,
            this.store.getNodeMetrics(toNode.id).ephemeral,
            this.currentSvgLod,
            { isSecondary },
            routedPolys.get(key),
          ),
        );
      }
      edgesLayer.innerHTML = edgesMarkup.join('');
      this.rebuildSvgElementCaches(svg);
    }
  }

  private ensureReticleDom(rg: SVGGElement): NonNullable<LocalVisorView['reticleDom']> {
    if (this.reticleDom && this.reticleDom.group === rg && rg.isConnected) {
      return this.reticleDom;
    }
    const ns = 'http://www.w3.org/2000/svg';
    const doc = rg.ownerDocument;
    const mk = <K extends keyof SVGElementTagNameMap>(
      tag: K,
      attrs: Record<string, string>,
    ): SVGElementTagNameMap[K] => {
      const el = doc.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      rg.appendChild(el);
      return el;
    };

    rg.textContent = '';
    const crossL = mk('line', {
      x1: '-2400',
      stroke: 'rgba(200,255,0,0.16)',
      'stroke-width': '0.55',
      'stroke-dasharray': '16 3 4 2',
    });
    const crossR = mk('line', {
      x2: '3200',
      stroke: 'rgba(200,255,0,0.16)',
      'stroke-width': '0.55',
      'stroke-dasharray': '16 3 4 2',
    });
    const crossT = mk('line', {
      y1: '-2400',
      stroke: 'rgba(200,255,0,0.14)',
      'stroke-width': '0.55',
      'stroke-dasharray': '16 3 4 2',
    });
    const crossB = mk('line', {
      y2: '3200',
      stroke: 'rgba(200,255,0,0.14)',
      'stroke-width': '0.55',
      'stroke-dasharray': '16 3 4 2',
    });
    const aimL = mk('line', {
      class: 'reticle-aim-h-left',
      stroke: '#c8ff00',
      'stroke-width': '1.4',
    });
    const aimR = mk('line', {
      class: 'reticle-aim-h-right',
      stroke: '#c8ff00',
      'stroke-width': '1.4',
    });
    const frame = mk('rect', {
      fill: 'none',
      stroke: 'rgba(200,255,0,0.26)',
      'stroke-width': '0.5',
      'stroke-dasharray': '8 3 2 3',
    });
    const corners = mk('path', {
      fill: 'none',
      stroke: '#c8ff00',
      'stroke-width': '2.3',
    });
    const dotTL = mk('rect', { width: '2.4', height: '2.4', fill: '#ffffff' });
    const dotTR = mk('rect', { width: '2.4', height: '2.4', fill: '#ffffff' });
    const dotBL = mk('rect', { width: '2.4', height: '2.4', fill: '#ffffff' });
    const dotBR = mk('rect', { width: '2.4', height: '2.4', fill: '#ffffff' });
    const label = mk('text', {
      'text-anchor': 'end',
      'font-family': 'JetBrains Mono, monospace',
      'font-size': '7',
      'font-weight': '900',
      fill: '#c8ff00',
    });
    const packetLine = mk('line', {
      class: 'reticle-pulse-packet',
      stroke: '#c8ff00',
      'stroke-width': '3.2',
      display: 'none',
    });
    const packetHead = mk('rect', {
      width: '5',
      height: '5',
      fill: '#ffffff',
      display: 'none',
    });

    this.reticleDom = {
      group: rg,
      crossL,
      crossR,
      crossT,
      crossB,
      aimL,
      aimR,
      frame,
      corners,
      dotTL,
      dotTR,
      dotBL,
      dotBR,
      label,
      packetLine,
      packetHead,
    };
    return this.reticleDom;
  }

  private updateReticleDom(dist = 0): void {
    const rg =
      this.reticleDom?.group && this.reticleDom.group.isConnected
        ? this.reticleDom.group
        : this.hostEl.querySelector<SVGGElement>('.reticle-group');
    if (!rg) return;
    if (typeof rg.ownerDocument.createElementNS !== 'function') {
      rg.innerHTML = renderReticleSvgMarkup(this.reticle, dist);
      return;
    }
    const dom = this.ensureReticleDom(rg);
    const rx = this.reticle.x;
    const ry = this.reticle.y;
    const pad = 8 + this.reticle.spread;
    const x0 = rx - this.reticle.w / 2 - pad;
    const y0 = ry - this.reticle.h / 2 - pad;
    const x1 = rx + this.reticle.w / 2 + pad;
    const y1 = ry + this.reticle.h / 2 + pad;
    const arm = 13;

    const sRx = rx.toFixed(1);
    const sRy = ry.toFixed(1);
    const sX0 = x0.toFixed(1);
    const sY0 = y0.toFixed(1);
    const sX1 = x1.toFixed(1);
    const sY1 = y1.toFixed(1);

    dom.crossL.setAttribute('y1', sRy);
    dom.crossL.setAttribute('x2', (x0 - 6).toFixed(1));
    dom.crossL.setAttribute('y2', sRy);

    dom.crossR.setAttribute('x1', (x1 + 6).toFixed(1));
    dom.crossR.setAttribute('y1', sRy);
    dom.crossR.setAttribute('y2', sRy);

    dom.crossT.setAttribute('x1', sRx);
    dom.crossT.setAttribute('x2', sRx);
    dom.crossT.setAttribute('y2', (y0 - 6).toFixed(1));

    dom.crossB.setAttribute('x1', sRx);
    dom.crossB.setAttribute('y1', (y1 + 6).toFixed(1));
    dom.crossB.setAttribute('x2', sRx);

    dom.aimL.setAttribute('x1', (x0 - 4).toFixed(1));
    dom.aimL.setAttribute('y1', sRy);
    dom.aimL.setAttribute('x2', (x0 + 1).toFixed(1));
    dom.aimL.setAttribute('y2', sRy);

    dom.aimR.setAttribute('x1', (x1 - 1).toFixed(1));
    dom.aimR.setAttribute('y1', sRy);
    dom.aimR.setAttribute('x2', (x1 + 4).toFixed(1));
    dom.aimR.setAttribute('y2', sRy);

    dom.frame.setAttribute('x', sX0);
    dom.frame.setAttribute('y', sY0);
    dom.frame.setAttribute('width', (x1 - x0).toFixed(1));
    dom.frame.setAttribute('height', (y1 - y0).toFixed(1));

    dom.corners.setAttribute(
      'd',
      `M ${sX0} ${(y0 + arm).toFixed(1)} L ${sX0} ${sY0} L ${(x0 + arm).toFixed(1)} ${sY0} M ${(x1 - arm).toFixed(1)} ${sY0} L ${sX1} ${sY0} L ${sX1} ${(y0 + arm).toFixed(1)} M ${sX0} ${(y1 - arm).toFixed(1)} L ${sX0} ${sY1} L ${(x0 + arm).toFixed(1)} ${sY1} M ${(x1 - arm).toFixed(1)} ${sY1} L ${sX1} ${sY1} L ${sX1} ${(y1 - arm).toFixed(1)}`,
    );

    dom.dotTL.setAttribute('x', (x0 - 1).toFixed(1));
    dom.dotTL.setAttribute('y', (y0 - 1).toFixed(1));
    dom.dotTR.setAttribute('x', (x1 - 1.4).toFixed(1));
    dom.dotTR.setAttribute('y', (y0 - 1).toFixed(1));
    dom.dotBL.setAttribute('x', (x0 - 1).toFixed(1));
    dom.dotBL.setAttribute('y', (y1 - 1.4).toFixed(1));
    dom.dotBR.setAttribute('x', (x1 - 1.4).toFixed(1));
    dom.dotBR.setAttribute('y', (y1 - 1.4).toFixed(1));

    dom.label.setAttribute('x', (x1 - 2).toFixed(1));
    dom.label.setAttribute('y', (y0 - 4).toFixed(1));
    dom.label.textContent =
      dist > 1.5
        ? `SLEW Δ${String(Math.round(dist)).padStart(3, '0')}px`
        : `XY [${Math.round(rx)}, ${Math.round(ry)}]`;

    if (this.reticle.packetT < 1 && this.reticle.polyPts) {
      const [hx, hy] = evalPolyline(this.reticle.polyPts, this.reticle.packetT);
      const [tx, ty] = evalPolyline(this.reticle.polyPts, Math.max(0, this.reticle.packetT - 0.16));
      dom.packetLine.setAttribute('x1', tx.toFixed(1));
      dom.packetLine.setAttribute('y1', ty.toFixed(1));
      dom.packetLine.setAttribute('x2', hx.toFixed(1));
      dom.packetLine.setAttribute('y2', hy.toFixed(1));
      dom.packetLine.removeAttribute('display');
      dom.packetHead.setAttribute('x', (hx - 2.5).toFixed(1));
      dom.packetHead.setAttribute('y', (hy - 2.5).toFixed(1));
      dom.packetHead.removeAttribute('display');
    } else {
      dom.packetLine.setAttribute('display', 'none');
      dom.packetHead.setAttribute('display', 'none');
    }
  }

  private mountSkeleton(): void {
    this.hostEl.innerHTML = `
      <div class="native-right-panel">
        <div class="native-card">
          <div class="native-card-title">DSH 原生工作区环境面板</div>
          <div class="native-row"><span>状态</span><span class="mono">CORTEX.CV HIBERNATED</span></div>
          <div class="native-row"><span>画布渲染开销</span><span class="mono">0% (IDLE)</span></div>
          <div class="native-row"><span>持久化路径</span><span class="mono">~/.dsh/cortex-cv/graph.json</span></div>
        </div>
        <button type="button" class="native-wake mono" data-act="wake-native">[ 唤醒 CORTEX.CV 光学拓扑监视腔 ]</button>
      </div>

      <div class="tactical-spine">
        <button type="button" class="sp-wafer-btn" data-act="spine-wafer" title="展开扇区寻址">
          <svg class="meh-wafer-svg spine-wafer-svg" viewBox="0 0 24 24"></svg>
          <span class="sp-code mono spine-code">C-01</span>
        </button>
        <div class="sp-ladder mono"></div>
        <div class="sp-bot-btns">
          <button type="button" class="sp-act-btn mono" data-act="open-global" title="打开全屏宏观星域阵列">✦</button>
          <button type="button" class="sp-act-btn mono" data-act="spine-expand" title="展开右侧光学监视腔">◫</button>
        </div>
      </div>

      <div class="marathon-shell">
        <div class="m-editorial-head">
          <button type="button" class="meh-badge" data-act="toggle-drawer" title="展开 8×8 晶圆扇区寻址抽屉">
            <svg class="meh-wafer-svg header-wafer-svg" viewBox="0 0 24 24"></svg>
            <div class="meh-id-stack mono">
              <div class="meh-code-row">
                <span class="meh-code">C-01</span>
                <span class="meh-caret">▾</span>
              </div>
              <span class="meh-sub meh-slot-idx">01 / 32</span>
            </div>
          </button>

          <div class="meh-manifesto">
            <div class="meh-row-top">
              <span class="meh-slogan disp">GRAVITY // 广义相对论</span>
              <span class="meh-telemetry mono"></span>
            </div>
            <div class="cv-channel-key mono">
              <span class="ck-item"><i class="ck-pip" style="background:var(--ch-bone)"></i><span class="ck-txt">起源</span></span>
              <span class="ck-item"><i class="ck-pip" style="background:var(--ch-acid)"></i><span class="ck-txt">栖居</span></span>
              <span class="ck-item"><i class="ck-pip" style="background:var(--ch-bio)"></i><span class="ck-txt">存活</span></span>
              <span class="ck-item"><i class="ck-pip" style="background:var(--ch-decay)"></i><span class="ck-txt">0轮</span></span>
              <span class="ck-item"><i class="ck-pip" style="background:var(--ch-bridge)"></i><span class="ck-txt">跨区</span></span>
            </div>
          </div>

          <div class="meh-actions mono">
            <button type="button" class="meh-btn k-infer" data-act="infer-relations" title="AI 自动识别当前扇区节点间连线关系并更新">识关系</button>
            <button type="button" class="meh-btn" data-act="optimize-topo" title="动态优化连线拓扑与子树排序">理线</button>
            <button type="button" class="meh-btn" data-act="reset-view" title="视野归位 1:1">1:1</button>
            <button type="button" class="meh-btn full" data-act="open-global">星域(32)↗</button>
          </div>
        </div>

        <div class="sector-drawer">
          <div class="sd-top">
            <div class="sd-title-row mono">
              <span class="sd-title-stats">WAFER_BANK_01</span>
              <button type="button" class="sd-close mono" data-act="close-drawer">[收起 ×]</button>
            </div>
            <div class="sd-wafer-bar">
              <div class="sd-big-wafer"></div>
              <div class="sd-wafer-preview mono">悬停左侧任意晶圆地址格预览对应 Sector…</div>
            </div>
            <div class="sd-controls">
              <input class="sd-search mono" type="text" placeholder="⌕ 输入关键词或 C-编号 (如 C-07 / 全息)…" />
              <div class="sd-filters mono">
                <button type="button" class="sd-flt act" data-flt="all">全部</button>
                <button type="button" class="sd-flt" data-flt="bridge">${bridgeIconHtml()}<span>跨区枢纽</span></button>
                <button type="button" class="sd-flt" data-flt="multi">多分支</button>
              </div>
            </div>
          </div>
          <div class="sd-list"></div>
        </div>

        <div class="bio-visor-stage">
          <canvas class="optic-canvas local-optic-canvas"></canvas>

          <div class="cv-corner-zero mono">XY</div>
          <div class="cv-ruler-top">
            <svg class="ruler-svg ruler-top-svg"></svg>
            <div class="vernier-x"><span class="vernier-x-lbl mono">194</span></div>
          </div>
          <div class="cv-ruler-left">
            <svg class="ruler-svg ruler-left-svg"></svg>
            <div class="vernier-y"></div>
          </div>

          <div class="cv-sensor-stamp mono">
            <span class="hi stamp-mount">MOUNT // ~/.dsh/cortex-cv</span><br/>
            CTX: <span class="stamp-ctx-tok">~620</span> TOK · <span class="lod-pill stamp-lod">LOD:100u</span> · <span class="tier-pill stamp-tier">FOV:MD</span>
          </div>

          <button type="button" class="topo-toggle-chip mono" data-act="toggle-narrow-topo">≡ 拓扑</button>
          <div class="topology-outline mono"></div>

          <div class="signal-lost-banner mono">
            <span>SIGNAL LOST // 根会话已归档或删除 · 信号丢失 — 过去会话无法返回（图谱节点只读留存）</span>
          </div>

          <div class="link-mode-banner mono">MANUAL_LINK // 点击目标节点建立连线（ESC 取消）</div>

          <svg class="local-graph-svg"></svg>

          <div class="visor-chroma-readout mono"></div>

          <div class="stage-zoom-hud mono">
            <span class="local-zoom-pct">100%</span>
            <button type="button" class="zoom-reset-btn mono" data-act="reset-view">归位</button>
          </div>
        </div>

        <div class="marathon-dock">
          <div class="transfer-strip">
            <button type="button" class="prev-shell-btn mono" data-act="jump-prev" disabled title="一键闪回上一次所在的节点会话">
              ${cortexGlyphPrevSvg()}
              <span class="prev-shell-lbl">起始点</span>
            </button>
            <div class="transfer-track">
              ${transferRailSvg()}
              <div class="transfer-meta-row mono">
                <span class="tm-path transfer-caption">MOUNTED</span>
                <span class="tm-live transfer-stats">0条</span>
              </div>
            </div>
            ${cortexGlyphActiveSvg()}
          </div>

          <div class="dock-identity">
            <div class="dock-name-col">
              <div class="dock-big-row">
                <div class="dock-big-name disp"></div>
                <span class="dock-code mono"></span>
              </div>
              <div class="dock-sub mono"></div>
            </div>
            <div class="dock-badge root mono"></div>
          </div>

          <div class="dock-note-panel" hidden></div>

          <div class="editorial-keys mono"></div>
        </div>
      </div>
    `;
    this.opticCanvasEl = this.hostEl.querySelector<HTMLCanvasElement>('.local-optic-canvas');
    this.stageElCache = this.hostEl.querySelector<HTMLElement>('.bio-visor-stage');
    this.svgElCache = this.hostEl.querySelector<SVGSVGElement>('.local-graph-svg');
    this.zoomLblCache = this.hostEl.querySelector<HTMLElement>('.local-zoom-pct');
    this.topRulerSvgCache = this.hostEl.querySelector<SVGSVGElement>('.ruler-top-svg');
    this.leftRulerSvgCache = this.hostEl.querySelector<SVGSVGElement>('.ruler-left-svg');
    this.lodStampCache = this.hostEl.querySelector<HTMLElement>('.stamp-lod');
    this.vxElCache = this.hostEl.querySelector<HTMLElement>('.vernier-x');
    this.vxLblCache = this.hostEl.querySelector<HTMLElement>('.vernier-x-lbl');
    this.vyElCache = this.hostEl.querySelector<HTMLElement>('.vernier-y');
    this.readoutElCache = this.hostEl.querySelector<HTMLElement>('.visor-chroma-readout');
    if (this.readoutElCache) {
      this.readoutElCache.innerHTML =
        '<div class="vcr-line-1"></div><div class="vcr-line-2"></div><div class="vcr-line-3"></div>';
      this.readoutLine1El = this.readoutElCache.querySelector<HTMLElement>('.vcr-line-1');
      this.readoutLine2El = this.readoutElCache.querySelector<HTMLElement>('.vcr-line-2');
      this.readoutLine3El = this.readoutElCache.querySelector<HTMLElement>('.vcr-line-3');
    }
  }

  private bindEvents(): void {
    this.hostEl.addEventListener('click', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      const actBtn = target.closest<HTMLElement>('[data-act]');
      if (actBtn) {
        const act = actBtn.dataset.act;
        if (act === 'toggle-drawer') this.toggleDrawer();
        else if (act === 'close-drawer') this.toggleDrawer(false);
        else if (act === 'reset-view') this.resetView(true);
        else if (act === 'infer-relations') {
          void this.handleInferEdgeRelations();
        }
        else if (act === 'optimize-topo') {
          if (this.store.optimizeClusterTopology()) {
            this.frameClusterSmooth();
            this.callbacks.onToast('TOPOLOGY // 已动态重排子树并优化连线轨道');
          }
        }
        else if (act === 'open-global') this.callbacks.onOpenGlobal(false);
        else if (act === 'spine-expand') this.callbacks.onExpandFromSpine?.();
        else if (act === 'spine-wafer') {
          this.callbacks.onExpandFromSpine?.();
          this.toggleDrawer(true);
        } else if (act === 'wake-native') this.callbacks.onWakeFromNative?.();
        else if (act === 'toggle-narrow-topo') {
          this.narrowTopoOpen = !this.narrowTopoOpen;
          this.hostEl
            .querySelector('.topology-outline')
            ?.classList.toggle('force-open', this.narrowTopoOpen);
        } else if (act === 'jump-prev') this.handleJumpPrev();
        else if (act === 'pin') this.handleTogglePin();
        else if (act === 'fold') this.handleToggleFold();
        else if (act === 'add-node') this.openManualNodePopover(actBtn);
        else if (act === 'link') this.handleToggleLinkMode();
        else if (act === 'gc') this.handleAutoGC();
        else if (act === 'prune') this.handlePruneBranch();
        else if (act === 'note-toggle') this.handleToggleNotePanel();
        else if (act === 'note-edit') this.handleStartNoteEdit();
        else if (act === 'note-save') this.handleSaveNoteEdit();
        else if (act === 'note-cancel') this.cancelNoteEdit();
        else if (act === 'note-clear') this.handleClearNote();
        return;
      }

      const fltBtn = target.closest<HTMLElement>('.sd-flt');
      if (fltBtn) {
        const flt = fltBtn.dataset.flt;
        if (flt === 'all' || flt === 'bridge' || flt === 'multi') {
          this.drawerFilter = flt;
          this.hostEl.querySelectorAll<HTMLElement>('.sd-flt').forEach((b) => {
            b.classList.toggle('act', b.dataset.flt === flt);
          });
          this.renderDrawerList();
        }
        return;
      }

      const wfCell = target.closest<HTMLElement>('.wf-cell[data-cid]');
      if (wfCell?.dataset.cid) {
        this.selectSectorFromDrawer(wfCell.dataset.cid);
        return;
      }

      const sdItem = target.closest<HTMLElement>('.sd-item[data-cid]');
      if (sdItem?.dataset.cid) {
        this.selectSectorFromDrawer(sdItem.dataset.cid);
        return;
      }

      const topoRow = target.closest<HTMLElement>('.topo-row[data-node-id]');
      if (topoRow?.dataset.nodeId) {
        this.handleNodeClick(topoRow.dataset.nodeId);
        return;
      }

      const spinePip = target.closest<HTMLElement>('.sp-node-pip[data-node-id]');
      if (spinePip?.dataset.nodeId) {
        this.handleNodeClick(spinePip.dataset.nodeId);
        return;
      }

      const edgeLabelHit = target.closest<Element>('.edge-label-hit[data-edge-id]');
      if (edgeLabelHit) {
        const edgeId = edgeLabelHit.getAttribute('data-edge-id');
        if (edgeId) this.openEdgeLabelEditor(edgeId, edgeLabelHit);
        return;
      }

      const nodeGroup = target.closest<Element>('.node-group[data-node-id]');
      if (nodeGroup) {
        const nid = nodeGroup.getAttribute('data-node-id');
        if (nid) this.handleNodeClick(nid);
        return;
      }

      const extStub = target.closest<Element>('.cross-stub-group[data-ext-target]');
      if (extStub) {
        const tid = extStub.getAttribute('data-ext-target');
        if (tid) this.handleNodeClick(tid);
      }
    });

    const searchInp = this.hostEl.querySelector<HTMLInputElement>('.sd-search');
    searchInp?.addEventListener('input', () => this.renderDrawerList());

    const bigWafer = this.hostEl.querySelector<HTMLElement>('.sd-big-wafer');
    bigWafer?.addEventListener('mouseover', (ev) => {
      const cell = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.wf-cell[data-cid]');
      if (cell?.dataset.cid) this.previewWaferSlot(cell.dataset.cid);
    });

    const stageEl = this.getStageElement();
    if (stageEl) {
      stageEl.addEventListener(
        'wheel',
        (ev) => {
          const target = ev.target as Element | null;
          if (target?.closest('.topology-outline')) {
            // Inside the top-right topology box: scroll its content vertically without zooming the canvas
            ev.stopPropagation();
            return;
          }
          ev.preventDefault();
          this.camTarget = null;
          this.callbacks.onInteract?.();
          const rect = stageEl.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          this.cachedStageW = Math.round(rect.width);
          this.cachedStageH = Math.round(rect.height);
          const mx = ev.clientX - rect.left;
          const my = ev.clientY - rect.top;
          const { txEff, tyEff, anchorWX, anchorWY } = this.getCameraOffsets(
            this.cachedStageW,
            this.cachedStageH,
          );
          const wx = (mx - txEff) / this.vp.k;
          const wy = (my - tyEff) / this.vp.k;
          const newK = Math.max(0.38, Math.min(2.8, this.vp.k * (ev.deltaY < 0 ? 1.13 : 0.885)));
          this.vp.tx = mx - this.cachedStageW * 0.5 + (anchorWX - wx) * newK;
          this.vp.ty = my - this.cachedStageH * 0.5 + (anchorWY - wy) * newK;
          this.vp.k = newK;
          this.pointer.wx = wx;
          this.pointer.wy = wy;
          this.lastViewportMoveMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
          this.scheduleTransformRaf();
        },
        { passive: false },
      );

      stageEl.addEventListener('mousedown', (ev) => {
        const el = ev.target as Element | null;
        if (el?.closest('[data-interactive]') || el?.closest('button') || el?.closest('.topology-outline')) return;
        if (this.drawerOpen) this.toggleDrawer(false);
        this.camTarget = null;
        this.callbacks.onInteract?.();
        this.dragging = true;
        this.dragLastX = ev.clientX;
        this.dragLastY = ev.clientY;
      });

      stageEl.addEventListener(
        'mousemove',
        (ev) => {
          this.callbacks.onInteract?.();
          if (this.dragging) return;
          this.pendingHoverEvent = {
            clientX: ev.clientX,
            clientY: ev.clientY,
            target: ev.target as Element | null,
          };
          if (this.pendingHoverRafId !== null) return;
          const raf =
            this.hostEl.ownerDocument.defaultView?.requestAnimationFrame ?? requestAnimationFrame;
          this.pendingHoverRafId = raf(() => {
            this.pendingHoverRafId = null;
            const pending = this.pendingHoverEvent;
            this.pendingHoverEvent = null;
            if (!pending || this.dragging) return;
            const rect = stageEl.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            this.syncStageSize(rect.width, rect.height);
            this.pointer.insideLocal = true;
            const { txEff, tyEff } = this.getCameraOffsets(this.cachedStageW, this.cachedStageH);
            this.pointer.wx = (pending.clientX - rect.left - txEff) / this.vp.k;
            this.pointer.wy = (pending.clientY - rect.top - tyEff) / this.vp.k;

            const nodeEl = pending.target?.closest('.node-group[data-node-id]');
            const extEl = pending.target?.closest('.cross-stub-group[data-ext-target]');
            const nextNodeHover = nodeEl?.getAttribute('data-node-id') ?? null;
            const nextExtHover = extEl?.getAttribute('data-ext-target') ?? null;
            if (nextNodeHover !== this.pointer.hoveredNodeId) {
              this.applyHoverSpotlight(nextNodeHover);
            }
            this.pointer.hoveredExtTarget = nextExtHover;
            this.syncVernierAndReadout();
          });
        },
        { passive: true },
      );

      stageEl.addEventListener('mouseleave', () => {
        this.pointer.insideLocal = false;
        this.pointer.hoveredExtTarget = null;
        this.applyHoverSpotlight(null);
        this.syncVernierAndReadout();
      });

      stageEl.addEventListener('dblclick', (ev) => {
        const el = ev.target as Element | null;
        if (el?.closest('[data-interactive]') || el?.closest('button')) return;
        this.resetView(true);
      });
    }

    const doc = this.hostEl.ownerDocument;
    const win = doc.defaultView ?? window;
    win.addEventListener('mousemove', this.onWindowMouseMoveBound);
    win.addEventListener('mouseup', this.onWindowMouseUpBound);
    doc.addEventListener('keydown', this.onKeyDownBound);

    this.hostEl.addEventListener('dblclick', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('.dock-note-body')) {
        this.handleStartNoteEdit();
      }
    });

    this.hostEl.addEventListener('keydown', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target?.classList.contains('dock-note-textarea')) return;
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        this.handleSaveNoteEdit();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.cancelNoteEdit();
      }
    });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        const hostW = this.hostEl.clientWidth;
        const stageElNow = this.getStageElement();
        if (stageElNow) {
          const sw = stageElNow.clientWidth;
          const sh = stageElNow.clientHeight;
          if (sw > 0) this.cachedStageW = Math.round(sw);
          if (sh > 0) this.cachedStageH = Math.round(sh);
        }
        if (hostW > 0) {
          const nextTier = resolveResponsiveTier(hostW);
          if (nextTier !== this.currentTier) {
            this.currentTier = nextTier;
            this.hostEl.dataset.tier = nextTier;
            this.render(false);
            return;
          }
        }
        this.applyTransform(true);
      });
      this.resizeObserver.observe(this.hostEl);
      if (stageEl) {
        this.resizeObserver.observe(stageEl);
      }
    }
  }

  private scheduleTransformRaf(): void {
    if (this.pendingTransformRafId !== null) return;
    const raf =
      this.hostEl.ownerDocument.defaultView?.requestAnimationFrame ?? requestAnimationFrame;
    this.pendingTransformRafId = raf(() => {
      this.pendingTransformRafId = null;
      this.applyTransform(false);
    });
  }

  private scheduleTrailingRulerFlush(): void {
    if (this.rulerTrailingTimerId !== null) {
      clearTimeout(this.rulerTrailingTimerId);
    }
    this.rulerTrailingTimerId = setTimeout(() => {
      this.rulerTrailingTimerId = null;
      if (!this.dragging && this.camTarget === null) {
        const { txEff, tyEff } = this.getCameraOffsets(this.cachedStageW, this.cachedStageH);
        this.renderRulers(this.cachedStageW, this.cachedStageH, txEff, tyEff, true);
      }
    }, 95);
  }

  private handleWindowMouseMove(ev: MouseEvent): void {
    if (!this.dragging) return;
    this.callbacks.onInteract?.();
    this.vp.tx += ev.clientX - this.dragLastX;
    this.vp.ty += ev.clientY - this.dragLastY;
    this.dragLastX = ev.clientX;
    this.dragLastY = ev.clientY;
    this.lastViewportMoveMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.scheduleTransformRaf();
  }

  private handleNodeClick(targetId: string): void {
    this.closeInlinePopover();
    if (this.linkFromId) {
      if (this.linkFromId !== targetId) {
        const edge = this.store.addManualEdge(this.linkFromId, targetId, '手动连线');
        if (edge) {
          this.callbacks.onToast(`MANUAL_LINK // 已建立关联连线 [${this.linkFromId} ⇢ ${targetId}]`);
        }
      }
      this.cancelLinkMode();
      this.render(false);
      return;
    }

    const prevNode = this.store.getActiveNodeOrNull();
    const seqBefore = this.renderSeq;
    const res = this.store.teleportTo(targetId);
    if (res.switchedCluster) {
      this.vp.tx = 0;
      this.vp.ty = 0;
    }
    const targetNode = this.store.getActiveNodeOrNull();
    if (!targetNode) return;
    const cl = this.store.getCluster(targetNode.cluster);
    if (this.renderSeq === seqBefore) {
      this.render(true);
      this.launchReticleTo(prevNode, targetNode);
    }
    this.callbacks.onNodeActivated?.(targetNode.id, prevNode?.id ?? null);
    if (cl?.signalLost) {
      this.callbacks.onToast(
        `SIGNAL LOST // [${cl.code}] 根会话已归档或删除，过去会话无法返回（只读检视 【${targetNode.id}】）`,
      );
    } else {
      this.callbacks.onToast(`SWITCHED // 已切入 [${cl?.code ?? targetNode.cluster}] 【${targetNode.id}】`);
    }
  }

  private handleJumpPrev(): void {
    const prevNode = this.store.getActiveNodeOrNull();
    const seqBefore = this.renderSeq;
    const ok = this.store.jumpBackPrev();
    if (!ok) return;
    const nextNode = this.store.getActiveNodeOrNull();
    if (!nextNode) return;
    if (prevNode && prevNode.cluster !== nextNode.cluster) {
      this.vp.tx = 0;
      this.vp.ty = 0;
    }
    if (this.renderSeq === seqBefore) {
      this.render(true);
      this.launchReticleTo(prevNode, nextNode);
    }
    this.callbacks.onNodeActivated?.(nextNode.id, prevNode?.id ?? null);
  }

  private handleTogglePin(): void {
    const active = this.store.getActiveNodeOrNull();
    if (!active) return;
    const pinned = this.store.togglePin(active.id);
    this.render(false);
    this.callbacks.onToast(
      pinned ? `PINNED // 已固化【${active.id}】` : `UNPINNED // 【${active.id}】恢复 0 轮待定`,
    );
  }

  private handleToggleFold(): void {
    const active = this.store.getActiveNodeOrNull();
    if (!active) return;
    const folded = this.store.toggleFold(active.id);
    this.render(false);
    this.callbacks.onToast(
      folded ? `SEALED // 已封装【${active.id}】下级分支` : `UNSEALED // 已解封【${active.id}】下级分支`,
    );
  }

  private handleToggleLinkMode(): void {
    if (this.linkFromId) {
      this.cancelLinkMode();
      this.render(false);
      return;
    }
    const active = this.store.getActiveNodeOrNull();
    if (!active) return;
    this.linkFromId = active.id;
    this.hostEl.querySelector('.link-mode-banner')?.classList.add('show');
    this.renderDock();
  }

  private cancelLinkMode(): void {
    this.linkFromId = null;
    this.hostEl.querySelector('.link-mode-banner')?.classList.remove('show');
  }

  private handleAutoGC(): void {
    const active = this.store.getActiveNodeOrNull();
    if (!active) return;
    const victimSessionIds = this.store
      .getClusterNodes(active.cluster)
      .filter((n) => this.store.getNodeMetrics(n.id).ephemeral)
      .map((n) => n.sessionId);
    const seqBefore = this.renderSeq;
    const victims = this.store.runAutoGC();
    if (victims.length === 0) {
      this.callbacks.onToast('CLEAN // 当前扇区无 0 轮待定节点');
      return;
    }
    const cur = this.store.getActiveNodeOrNull();
    if (this.renderSeq === seqBefore) {
      this.render(true);
    }
    if (cur) {
      this.launchReticleTo(active.id !== cur.id ? active : null, cur);
      if (active.id !== cur.id) {
        this.callbacks.onNodeActivated?.(cur.id, active.id);
      }
    }
    if (victimSessionIds.length > 0) {
      this.callbacks.onSessionsArchived?.(victimSessionIds);
    }
    this.callbacks.onToast(
      cur && active.id !== cur.id
        ? `PURGED // 已清退 [${victims.join(', ')}]，已返回【${cur.id}】`
        : `PURGED // 已清退 [${victims.join(', ')}]`,
    );
  }

  private handlePruneBranch(): void {
    const active = this.store.getActiveNodeOrNull();
    if (!active || active.isRoot) return;
    const graphNodes = this.store.getGraph().nodes;
    const toDelete = new Set<string>([active.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of graphNodes) {
        if (candidate.parent !== null && toDelete.has(candidate.parent) && !toDelete.has(candidate.id)) {
          toDelete.add(candidate.id);
          changed = true;
        }
      }
    }
    const removedSessionIds = graphNodes
      .filter((n) => toDelete.has(n.id) && !n.isRoot)
      .map((n) => n.sessionId);

    const seqBefore = this.renderSeq;
    const removed = this.store.pruneActiveNode(active.id);
    if (removed.length === 0) return;
    const cur = this.store.getActiveNodeOrNull();
    if (this.renderSeq === seqBefore) {
      this.render(true);
    }
    if (cur) {
      this.launchReticleTo(active, cur);
      this.callbacks.onNodeActivated?.(cur.id, active.id);
    }
    if (removedSessionIds.length > 0) {
      this.callbacks.onSessionsArchived?.(removedSessionIds);
    }
    this.callbacks.onToast(
      cur
        ? `EXCISED // 已切除【${active.id}】(${removed.length} 节点)，已返回【${cur.id}】`
        : `EXCISED // 已切除【${active.id}】及下属分支 (${removed.length} 节点)`,
    );
  }

  private toggleDrawer(force?: boolean): void {
    this.drawerOpen = typeof force === 'boolean' ? force : !this.drawerOpen;
    this.hostEl.querySelector('.sector-drawer')?.classList.toggle('open', this.drawerOpen);
    this.hostEl.querySelector('.meh-badge')?.classList.toggle('drawer-open', this.drawerOpen);
    if (this.drawerOpen) {
      this.renderDrawerWafer();
      this.renderDrawerList();
      this.hostEl.querySelector<HTMLInputElement>('.sd-search')?.focus();
    }
  }

  private selectSectorFromDrawer(cid: string): void {
    const cl = this.store.getCluster(cid);
    if (!cl) return;
    this.toggleDrawer(false);
    this.handleNodeClick(cl.rootId);
  }

  private renderDrawerWafer(): void {
    const graph = this.store.getGraph();
    const cur = this.store.getActiveNodeOrNull();
    const clusters = this.store.getClusters();
    const bank = buildWaferBank(clusters, cur?.cluster ?? '', graph.nodes, graph.edges);

    const statsEl = this.hostEl.querySelector('.sd-title-stats');
    if (statsEl) {
      statsEl.textContent = `WAFER_BANK_${String(bank.bankIndex + 1).padStart(2, '0')} // ${clusters.length} ACTIVE SECTORS (${graph.nodes.length} NODES · CAPACITY 64/BANK)`;
    }

    const waferEl = this.hostEl.querySelector('.sd-big-wafer');
    if (waferEl) {
      waferEl.innerHTML = bank.slots
        .map((slot) => {
          if (!slot.cluster) {
            return `<div class="wf-cell empty-slot" title="未分配晶圆地址 #${String(slot.slotIndex + 1).padStart(2, '0')}"></div>`;
          }
          const cls = [
            'wf-cell',
            'populated',
            slot.isCurrent ? 'is-cur' : '',
            slot.hasBridge ? 'has-bridge' : '',
            slot.hasPending || slot.cluster.signalLost ? 'has-pending' : '',
          ]
            .filter(Boolean)
            .join(' ');
          const wsTag = slot.cluster.workspaceTitle ? ` @${slot.cluster.workspaceTitle}` : '';
          return `<div class="${cls}" data-cid="${escapeHtml(slot.cluster.id)}" title="${escapeHtml(slot.cluster.code)} ${escapeHtml(slot.cluster.shortName)}${escapeHtml(wsTag)}${slot.cluster.signalLost ? ' (丢失信号)' : ''}"></div>`;
        })
        .join('');
    }
    if (cur) this.previewWaferSlot(cur.cluster);
  }

  private previewWaferSlot(cid: string): void {
    const cl = this.store.getCluster(cid);
    const previewEl = this.hostEl.querySelector('.sd-wafer-preview');
    if (!cl || !previewEl) return;
    const graph = this.store.getGraph();
    const cNodes = this.store.getClusterNodes(cid);
    const brCnt = getClusterBridgePartners(cid, graph.nodes, graph.edges).size;
    const tok = cNodes.reduce((s, n) => s + this.store.getNodeMetrics(n.id).tokenEstimate, 0);
    const rootNode = this.store.getNode(cl.rootId);
    const wsBadge = cl.workspaceTitle
      ? ` <span style="color:var(--ch-bio); opacity:0.85;">@${escapeHtml(cl.workspaceTitle)}</span>`
      : '';
    previewEl.innerHTML =
      `<strong style="color:var(--ch-acid)">[${escapeHtml(cl.code)}] ${escapeHtml(cl.shortName)}</strong>${wsBadge} · ${cNodes.length}节点 · ~${tok}tok<br/>` +
      `起源：${escapeHtml(rootNode?.title ?? cl.rootId)} ` +
      (brCnt > 0
        ? `<span style="color:var(--ch-bridge)">[${bridgeIconHtml('#ff881a')} ${brCnt}跨区]</span>`
        : '');
  }

  private renderDrawerList(): void {
    const listEl = this.hostEl.querySelector('.sd-list');
    if (!listEl) return;
    const graph = this.store.getGraph();
    const cur = this.store.getActiveNodeOrNull();
    const q = (this.hostEl.querySelector<HTMLInputElement>('.sd-search')?.value ?? '')
      .trim()
      .toLowerCase();

    const filtered = this.store.getClusters().filter((cl) => {
      const cNodes = this.store.getClusterNodes(cl.id);
      if (this.drawerFilter === 'bridge' && !clusterHasBridge(cl.id, graph.nodes, graph.edges)) {
        return false;
      }
      if (this.drawerFilter === 'multi' && cNodes.length < 2) return false;
      if (!q) return true;
      return (
        cl.code.toLowerCase().includes(q) ||
        cl.shortName.toLowerCase().includes(q) ||
        cl.slogan.toLowerCase().includes(q) ||
        (cl.workspaceTitle?.toLowerCase().includes(q) ?? false) ||
        cNodes.some((n) => n.id.toLowerCase().includes(q) || n.title.toLowerCase().includes(q))
      );
    });

    listEl.innerHTML = filtered
      .map((cl) => {
        const cNodes = this.store.getClusterNodes(cl.id);
        const brCnt = getClusterBridgePartners(cl.id, graph.nodes, graph.edges).size;
        const isCur = cl.id === cur?.cluster;
        const displayTitle =
          cl.shortName === cl.rootId || cl.rootId.startsWith(cl.shortName)
            ? cl.rootId
            : `${cl.shortName} · ${cl.rootId}`;
        return `
          <div class="sd-item ${isCur ? 'is-cur' : ''}" data-cid="${escapeHtml(cl.id)}">
            <div class="sd-item-left">
              <span class="sd-item-code mono" style="${cl.signalLost ? 'color:var(--ch-decay);' : ''}">${escapeHtml(cl.code)}</span>
              <span class="sd-item-title">${escapeHtml(displayTitle)}</span>
            </div>
            <div class="sd-item-meta mono">
              ${cl.signalLost ? '<span style="color:var(--ch-decay); font-weight:900;">丢失信号</span>' : ''}
              ${cl.workspaceTitle ? `<span style="color:#6d8699;" title="${escapeHtml(cl.workspacePath ?? cl.workspaceTitle)}">@${escapeHtml(cl.workspaceTitle)}</span>` : ''}
              ${brCnt > 0 ? `<span style="color:var(--ch-bridge)">${bridgeIconHtml('#ff881a')} ${brCnt}</span>` : ''}
              <span>${cNodes.length}N</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  private applyHoverSpotlight(hoveredNodeId: string | null): void {
    this.pointer.hoveredNodeId = hoveredNodeId;
    const svg = this.hostEl.querySelector<SVGSVGElement>('.local-graph-svg');
    if (!svg) return;
    if (!hoveredNodeId) {
      svg.classList.remove('has-hover');
      svg.querySelectorAll('.hl-causal').forEach((el) => el.classList.remove('hl-causal'));
      return;
    }

    svg.classList.add('has-hover');
    const neighbors = new Set<string>([hoveredNodeId]);
    svg.querySelectorAll<Element>('.edge-group').forEach((eg) => {
      const f = eg.getAttribute('data-from') ?? '';
      const t = eg.getAttribute('data-to') ?? '';
      const hit = f === hoveredNodeId || t === hoveredNodeId;
      eg.classList.toggle('hl-causal', hit);
      if (hit) {
        neighbors.add(f);
        neighbors.add(t);
      }
    });
    svg.querySelectorAll<Element>('.node-group').forEach((ng) => {
      const nid = ng.getAttribute('data-node-id') ?? '';
      ng.classList.toggle('hl-causal', neighbors.has(nid));
    });
  }

  private resolveSvgLod(k: number): LocalSvgLodDetail {
    if (k < 0.62) return 'compact';
    if (k > 0.68) return 'full';
    return this.currentSvgLod;
  }

  private scheduleViewportCullRender(): void {
    if (this.cullRenderTimerId !== null) {
      clearTimeout(this.cullRenderTimerId);
    }
    this.cullRenderTimerId = setTimeout(() => {
      this.cullRenderTimerId = null;
      if (!this.dragging && this.camTarget === null) {
        this.render(false);
      }
    }, 140);
  }

  applyTransform(measureStage = false): void {
    if (!this.monitorOn || this.currentTier === 'spine') return;
    const stageEl = this.getStageElement();
    const svg = this.svgElCache ?? this.hostEl.querySelector<SVGSVGElement>('.local-graph-svg');
    const vpEl =
      this.vpElCache && this.vpElCache.isConnected
        ? this.vpElCache
        : this.hostEl.querySelector<SVGGElement>('.local-viewport-g');
    if (!stageEl || !svg || !vpEl) return;
    this.svgElCache = svg;
    this.vpElCache = vpEl;

    if (measureStage || this.cachedStageW <= 0 || this.cachedStageH <= 0) {
      const sw = stageEl.clientWidth;
      const sh = stageEl.clientHeight;
      if (sw > 0) this.cachedStageW = Math.round(sw);
      if (sh > 0) this.cachedStageH = Math.round(sh);
    }
    const cssW = this.cachedStageW > 0 ? this.cachedStageW : 480;
    const cssH = this.cachedStageH > 0 ? this.cachedStageH : 500;
    const nextViewBox = `0 0 ${cssW} ${cssH}`;
    if (nextViewBox !== this.lastSvgViewBox) {
      svg.setAttribute('viewBox', nextViewBox);
      this.lastSvgViewBox = nextViewBox;
    }
    const { txEff, tyEff } = this.getCameraOffsets(cssW, cssH);
    vpEl.setAttribute(
      'transform',
      `translate(${txEff.toFixed(1)}, ${tyEff.toFixed(1)}) scale(${this.vp.k.toFixed(3)})`,
    );

    const zoomLbl = this.zoomLblCache ?? this.hostEl.querySelector<HTMLElement>('.local-zoom-pct');
    if (zoomLbl) {
      this.zoomLblCache = zoomLbl;
      const nextZoomTxt = `${Math.round(this.vp.k * 100)}%`;
      if (zoomLbl.textContent !== nextZoomTxt) zoomLbl.textContent = nextZoomTxt;
    }

    const active = this.store.getActiveNodeOrNull();
    if (active) {
      this.store.setSavedLocalViewport(active.cluster, this.vp.tx, this.vp.ty, this.vp.k);
    }

    this.renderRulers(cssW, cssH, txEff, tyEff);
    this.syncVernierAndReadout();

    // Refresh SVG when zoom crosses LOD threshold or pan approaches edge of culled viewport buffer
    const nextLod = this.resolveSvgLod(this.vp.k);
    let needsRefresh = nextLod !== this.currentSvgLod;
    if (!needsRefresh && this.isViewportCulled && this.lastCullSafeBounds) {
      const effK = Math.max(0.1, this.vp.k);
      const wxMin = -txEff / effK;
      const wxMax = (cssW - txEff) / effK;
      const wyMin = -tyEff / effK;
      const wyMax = (cssH - tyEff) / effK;
      const b = this.lastCullSafeBounds;
      if (wxMin < b.minX || wxMax > b.maxX || wyMin < b.minY || wyMax > b.maxY) {
        needsRefresh = true;
      }
    }
    if (needsRefresh) {
      this.scheduleViewportCullRender();
    }
  }

  private renderRulers(
    cssW: number,
    cssH: number,
    txEff: number,
    tyEff: number,
    force = false,
  ): void {
    const key = `${cssW}:${cssH}:${txEff.toFixed(1)}:${tyEff.toFixed(1)}:${this.vp.k.toFixed(3)}`;
    if (key === this.lastRulerKey) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && this.isViewportMoving(nowMs)) {
      if (nowMs - this.lastRulerRedrawMs < 65) {
        this.scheduleTrailingRulerFlush();
        return;
      }
    }
    this.lastRulerRedrawMs = nowMs;
    this.lastRulerKey = key;
    const topSvg = this.topRulerSvgCache ?? this.hostEl.querySelector<SVGSVGElement>('.ruler-top-svg');
    const leftSvg = this.leftRulerSvgCache ?? this.hostEl.querySelector<SVGSVGElement>('.ruler-left-svg');
    if (!topSvg || !leftSvg) return;
    const res = renderDynamicRulersMarkup(cssW, cssH, txEff, tyEff, this.vp.k);
    topSvg.setAttribute('viewBox', res.topViewBox);
    topSvg.innerHTML = res.topInner;
    leftSvg.setAttribute('viewBox', res.leftViewBox);
    leftSvg.innerHTML = res.leftInner;
    const lodEl = this.lodStampCache ?? this.hostEl.querySelector<HTMLElement>('.stamp-lod');
    if (lodEl && lodEl.textContent !== res.lodLabel) lodEl.textContent = res.lodLabel;
  }

  private syncVernierAndReadout(): void {
    if (this.currentTier === 'spine') return;
    const stageEl = this.getStageElement();
    const vxEl = this.vxElCache ?? this.hostEl.querySelector<HTMLElement>('.vernier-x');
    const vxLbl = this.vxLblCache ?? this.hostEl.querySelector<HTMLElement>('.vernier-x-lbl');
    const vyEl = this.vyElCache ?? this.hostEl.querySelector<HTMLElement>('.vernier-y');
    const readoutEl = this.readoutElCache ?? this.hostEl.querySelector<HTMLElement>('.visor-chroma-readout');
    if (!stageEl || !vxEl || !vxLbl || !vyEl || !readoutEl) return;

    const cssW = this.cachedStageW > 0 ? this.cachedStageW : 480;
    const cssH = this.cachedStageH > 0 ? this.cachedStageH : 500;
    const { txEff, tyEff } = this.getCameraOffsets(cssW, cssH);

    const setReadoutLines = (l1: string, l2: string, l3: string): void => {
      if (!this.readoutLine1El || !this.readoutLine2El || !this.readoutLine3El) {
        readoutEl.innerHTML =
          '<div class="vcr-line-1"></div><div class="vcr-line-2"></div><div class="vcr-line-3"></div>';
        this.readoutLine1El = readoutEl.querySelector<HTMLElement>('.vcr-line-1');
        this.readoutLine2El = readoutEl.querySelector<HTMLElement>('.vcr-line-2');
        this.readoutLine3El = readoutEl.querySelector<HTMLElement>('.vcr-line-3');
      }
      if (this.readoutLine1El && this.readoutLine1El.textContent !== l1) {
        this.readoutLine1El.textContent = l1;
      }
      if (this.readoutLine2El && this.readoutLine2El.textContent !== l2) {
        this.readoutLine2El.textContent = l2;
      }
      if (this.readoutLine3El && this.readoutLine3El.textContent !== l3) {
        this.readoutLine3El.textContent = l3;
      }
    };

    const cur = this.store.getActiveNodeOrNull();
    if (!cur) {
      if (this.lastReadoutKey !== '__EMPTY__') {
        this.lastReadoutKey = '__EMPTY__';
        setReadoutLines('STANDBY // 0 SECTORS', 'TARGET [NONE]', 'STATE: UNBOUND');
      }
      return;
    }
    const targetWX = this.pointer.insideLocal ? this.pointer.wx : this.reticle.x;
    const targetWY = this.pointer.insideLocal ? this.pointer.wy : this.reticle.y;

    const sx = Math.max(0, Math.min(cssW - 16, txEff + targetWX * this.vp.k - 16));
    const sy = Math.max(0, Math.min(cssH - 15, tyEff + targetWY * this.vp.k - 15));
    vxEl.style.transform = `translateX(${sx.toFixed(1)}px)`;
    vxLbl.textContent = String(Math.round(targetWX));
    vyEl.style.transform = `translateY(${sy.toFixed(1)}px)`;

    const hoverNode = this.pointer.hoveredNodeId
      ? this.store.getNode(this.pointer.hoveredNodeId)
      : undefined;
    const focusNode = hoverNode ?? cur;
    const rWX = Math.round(targetWX);
    const rWY = Math.round(targetWY);
    const kPct = Math.round(this.vp.k * 100);
    const readoutKey = `${rWX}:${rWY}:${kPct}:${focusNode.id}:${focusNode.userTurns}:${this.pointer.hoveredExtTarget ?? ''}`;
    if (readoutKey === this.lastReadoutKey) return;
    this.lastReadoutKey = readoutKey;

    const metrics = this.store.getNodeMetrics(focusNode.id);

    const line1 = `PROBE XY [${rWX}, ${rWY}] · K=${kPct}%`;
    const line2 = this.pointer.hoveredExtTarget
      ? `BRIDGE_PORT ↗ [${this.pointer.hoveredExtTarget}]`
      : `TARGET [${focusNode.code} ${focusNode.id}] · L${metrics.depth} · ~${metrics.tokenEstimate}TOK`;
    const line3 = `STATE: ${focusNode.isRoot ? 'ORIGIN' : metrics.ephemeral ? '0T_PENDING' : `SOLID_${focusNode.userTurns}T`} · KIDS:${metrics.childrenCount} · CROSS:${metrics.crossCount}`;

    setReadoutLines(line1, line2, line3);
  }

  private renderTopologyOutline(cl: SectorCluster, curId: string): void {
    const el = this.hostEl.querySelector<HTMLElement>('.topology-outline');
    const chip = this.hostEl.querySelector<HTMLElement>('.topo-toggle-chip');
    if (!el) return;
    const cNodes = this.store.getClusterNodes(cl.id);
    if (chip) chip.textContent = `≡ 拓扑(${cNodes.length})`;

    const rows = cNodes.map((n) => {
      const m = this.store.getNodeMetrics(n.id);
      const indent = '  '.repeat(m.depth);
      const prefix = n.isRoot ? '◆' : '└';
      const cls = [
        'topo-row',
        n.id === curId ? 'act' : '',
        m.ephemeral ? 'ephem' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `<div class="${cls}" data-node-id="${escapeHtml(n.id)}">${indent}${prefix} ${escapeHtml(n.code)} ${escapeHtml(n.id)}${n.folded ? ' [+]' : ''}</div>`;
    });

    el.innerHTML = `<div class="topo-head">TOPOLOGY // ${escapeHtml(cl.code)}</div>${rows.join('')}`;
  }

  private renderTacticalSpine(cl: SectorCluster, curId: string): void {
    const codeEl = this.hostEl.querySelector('.spine-code');
    if (codeEl) codeEl.textContent = cl.code;
    const ladder = this.hostEl.querySelector('.sp-ladder');
    if (!ladder) return;
    const cNodes = this.store.getClusterNodes(cl.id);
    ladder.innerHTML = cNodes
      .map((n, idx) => {
        const m = this.store.getNodeMetrics(n.id);
        const cls = [
          'sp-node-pip',
          n.isRoot ? 'is-root' : '',
          m.ephemeral ? 'is-ephem' : '',
          n.id === curId ? 'is-act' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const num = n.code.replace(/^N-/, '');
        return `${idx > 0 ? '<div class="sp-conn"></div>' : ''}<button type="button" class="${cls}" data-node-id="${escapeHtml(n.id)}" title="[${escapeHtml(n.code)}] ${escapeHtml(n.id)}">${escapeHtml(num)}</button>`;
      })
      .join('');
  }

  private focusNoteTextarea(): void {
    const ta = this.hostEl.querySelector<HTMLTextAreaElement>('.dock-note-textarea');
    if (!ta) return;
    ta.focus();
    const len = ta.value.length;
    ta.setSelectionRange(len, len);
  }

  private handleToggleNotePanel(): void {
    const cur = this.store.getActiveNodeOrNull();
    if (!cur) return;
    const hasNote = Boolean(cur.note && cur.note.trim().length > 0);
    if (!this.noteExpanded && !hasNote) {
      this.noteBoundNodeId = cur.id;
      this.noteExpanded = true;
      this.noteEditing = true;
      this.renderDock(true);
      this.focusNoteTextarea();
      return;
    }
    this.noteExpanded = !this.noteExpanded;
    if (!this.noteExpanded) {
      this.noteEditing = false;
    }
    this.renderDock(true);
  }

  private handleStartNoteEdit(): void {
    const cur = this.store.getActiveNodeOrNull();
    if (!cur) return;
    this.noteBoundNodeId = cur.id;
    this.noteExpanded = true;
    this.noteEditing = true;
    this.renderDock(true);
    this.focusNoteTextarea();
  }

  private handleSaveNoteEdit(): void {
    const cur = this.store.getActiveNodeOrNull();
    if (!cur) return;
    const ta = this.hostEl.querySelector<HTMLTextAreaElement>('.dock-note-textarea');
    const raw = ta ? ta.value : (cur.note ?? '');
    const trimmed = raw.trim();
    this.noteEditing = false;
    this.noteExpanded = trimmed.length > 0;
    this.store.setNodeNote(cur.id, raw);
    this.renderDock(true);
    this.callbacks.onToast(
      trimmed.length > 0
        ? `NOTE_SAVED // 已保存【${cur.id}】笔记`
        : `NOTE_CLEARED // 已清空【${cur.id}】笔记`,
    );
  }

  private cancelNoteEdit(): void {
    const cur = this.store.getActiveNodeOrNull();
    this.noteEditing = false;
    this.noteExpanded = Boolean(cur?.note && cur.note.trim().length > 0);
    this.renderDock(true);
  }

  private handleClearNote(): void {
    const cur = this.store.getActiveNodeOrNull();
    if (!cur) return;
    this.noteEditing = false;
    this.noteExpanded = false;
    this.store.setNodeNote(cur.id, '');
    this.renderDock(true);
    this.callbacks.onToast(`NOTE_CLEARED // 已清空【${cur.id}】笔记`);
  }

  private closeInlinePopover(): void {
    if (this.inlinePopoverCleanup) {
      this.inlinePopoverCleanup();
      this.inlinePopoverCleanup = null;
    }
    if (this.inlinePopoverEl) {
      this.inlinePopoverEl.remove();
      this.inlinePopoverEl = null;
    }
  }

  private positionInlinePopover(
    pop: HTMLElement,
    anchorRect: DOMRect,
    width: number,
    approxHeight: number,
    preferAbove = false,
  ): void {
    const win = pop.ownerDocument.defaultView;
    const vw = win?.innerWidth ?? 1280;
    const vh = win?.innerHeight ?? 800;
    const left = Math.max(10, Math.min(vw - width - 10, anchorRect.left + anchorRect.width * 0.5 - width * 0.5));
    let top = preferAbove ? anchorRect.top - approxHeight - 8 : anchorRect.bottom + 8;
    if (top < 10) top = anchorRect.bottom + 8;
    if (top + approxHeight > vh - 10) top = Math.max(10, anchorRect.top - approxHeight - 8);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  private openEdgeLabelEditor(edgeId: string, anchorEl: Element): void {
    const edge = this.store.getEdge(edgeId);
    if (!edge) return;
    const cur = this.store.getActiveNodeOrNull();
    const cl = cur ? this.store.getCluster(cur.cluster) : undefined;
    if (cl?.signalLost) {
      this.callbacks.onToast('SIGNAL LOST // 只读扇区不可编辑连线关系');
      return;
    }

    this.closeInlinePopover();
    this.callbacks.onInteract?.();

    const doc = this.hostEl.ownerDocument;
    const pop = doc.createElement('div');
    pop.className = 'cv-visor-popover';
    pop.dataset.popoverKind = 'edge-label';
    pop.innerHTML = `
      <div class="cv-vp-head mono">
        <span>EDGE_RELATION // 编辑连线关系</span>
      </div>
      <div class="cv-vp-body">
        <div class="cv-vp-meta mono">${escapeHtml(edge.from)} -&gt; ${escapeHtml(edge.to)}</div>
        <div class="cv-vp-field">
          <label class="cv-vp-label mono">关系名称（渲染时自动前置 /）</label>
          <input type="text" class="cv-vp-input cv-edge-label-input" maxlength="24" placeholder="如：核心原理、技术演进、竞品对比" />
        </div>
        <div class="cv-vp-err mono"></div>
        <div class="cv-vp-actions mono">
          <button type="button" class="cv-vp-btn" data-vp-act="cancel">ESC 取消</button>
          <button type="button" class="cv-vp-btn primary" data-vp-act="save">确认保存</button>
        </div>
      </div>
    `;

    const input = pop.querySelector<HTMLInputElement>('.cv-edge-label-input')!;
    const errEl = pop.querySelector<HTMLElement>('.cv-vp-err')!;
    const cancelBtn = pop.querySelector<HTMLButtonElement>('[data-vp-act="cancel"]')!;
    const saveBtn = pop.querySelector<HTMLButtonElement>('[data-vp-act="save"]')!;
    input.value = edge.label;

    const showErr = (msg: string) => {
      errEl.textContent = msg;
      errEl.classList.toggle('show', msg.length > 0);
    };

    const submit = () => {
      const cleaned = sanitizeEdgeLabel(input.value);
      if (!cleaned) {
        showErr('请输入非空关系名称（将自动去除首尾空白及前导 /）');
        input.focus();
        return;
      }
      const updated = this.store.updateEdgeLabel(edge.id, input.value);
      if (!updated) {
        showErr('更新失败：未找到对应连线或关系名无效');
        return;
      }
      this.closeInlinePopover();
      this.render(false);
      this.callbacks.onToast(`EDGE_UPDATED // 连线关系已更新为 /${updated.label}`);
    };

    input.addEventListener('input', () => showErr(''));
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        submit();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeInlinePopover();
      }
    });
    cancelBtn.addEventListener('click', () => this.closeInlinePopover());
    saveBtn.addEventListener('click', () => submit());

    doc.body.appendChild(pop);
    this.positionInlinePopover(pop, anchorEl.getBoundingClientRect(), 286, 152, false);
    this.inlinePopoverEl = pop;

    const onOutside = (ev: MouseEvent) => {
      const tgt = ev.target as Node | null;
      if (tgt && (pop.contains(tgt) || anchorEl.contains(tgt))) return;
      this.closeInlinePopover();
    };
    doc.addEventListener('mousedown', onOutside, true);
    this.inlinePopoverCleanup = () => {
      doc.removeEventListener('mousedown', onOutside, true);
    };

    input.focus();
    input.select();
  }

  private openManualNodePopover(anchorEl: HTMLElement): void {
    const cur = this.store.getActiveNodeOrNull();
    const cl = cur ? this.store.getCluster(cur.cluster) : undefined;
    if (!cur || !cl) {
      this.callbacks.onToast('STANDBY // 当前尚未进入知识区');
      return;
    }
    if (cl.signalLost) {
      this.callbacks.onToast('SIGNAL LOST // 只读扇区不可新增节点');
      return;
    }

    this.closeInlinePopover();
    this.callbacks.onInteract?.();

    const doc = this.hostEl.ownerDocument;
    const pop = doc.createElement('div');
    pop.className = 'cv-visor-popover';
    pop.dataset.popoverKind = 'manual-node';
    pop.innerHTML = `
      <div class="cv-vp-head mono">
        <span>MANUAL_NODE // 手动新增节点</span>
      </div>
      <div class="cv-vp-body">
        <div class="cv-vp-meta mono">父节点：${escapeHtml(cur.id)} [${escapeHtml(cur.code)}]</div>
        <div class="cv-vp-field">
          <label class="cv-vp-label mono">节点名称（必填）</label>
          <input type="text" class="cv-vp-input cv-manual-node-name" maxlength="48" placeholder="输入新节点名称，如：双极射频" />
        </div>
        <div class="cv-vp-field">
          <label class="cv-vp-label mono">连线关系（可选，默认：手动新增）</label>
          <input type="text" class="cv-vp-input cv-manual-node-rel" maxlength="24" placeholder="默认：手动新增（如：核心原理、竞品对比）" />
        </div>
        <div class="cv-vp-err mono"></div>
        <div class="cv-vp-actions mono">
          <button type="button" class="cv-vp-btn" data-vp-act="cancel">ESC 取消</button>
          <button type="button" class="cv-vp-btn primary" data-vp-act="create">▸ 确认新增</button>
        </div>
      </div>
    `;

    const nameInput = pop.querySelector<HTMLInputElement>('.cv-manual-node-name')!;
    const relInput = pop.querySelector<HTMLInputElement>('.cv-manual-node-rel')!;
    const errEl = pop.querySelector<HTMLElement>('.cv-vp-err')!;
    const cancelBtn = pop.querySelector<HTMLButtonElement>('[data-vp-act="cancel"]')!;
    const createBtn = pop.querySelector<HTMLButtonElement>('[data-vp-act="create"]')!;

    let submitting = false;
    const showErr = (msg: string) => {
      errEl.textContent = msg;
      errEl.classList.toggle('show', msg.length > 0);
    };

    const submit = async () => {
      if (submitting) return;
      const cleanName = nameInput.value.trim();
      if (!cleanName) {
        showErr('请输入节点名称');
        nameInput.focus();
        return;
      }
      const existing = this.store.getNode(cleanName);
      if (existing) {
        if (existing.cluster === cur.cluster) {
          showErr(`当前扇区已存在同名节点「${cleanName}」，请更换名称`);
        } else {
          const exCl = this.store.getCluster(existing.cluster);
          showErr(`图谱中已存在同名节点「${cleanName}」（${exCl?.code ?? existing.cluster}），请使用区分名称`);
        }
        nameInput.focus();
        nameInput.select();
        return;
      }

      const cleanRel = sanitizeEdgeLabel(relInput.value) || '手动新增';
      submitting = true;
      createBtn.disabled = true;
      cancelBtn.disabled = true;
      createBtn.textContent = '创建中…';

      try {
        let res: ManualNodeCreateResult;
        if (this.callbacks.onManualCreateNode) {
          res = await this.callbacks.onManualCreateNode({
            parentNodeId: cur.id,
            term: cleanName,
            edgeLabel: cleanRel,
          });
        } else {
          const spawned = this.store.spawnOrTeleport({
            term: cleanName,
            spawnKind: 'manual',
            edgeLabel: cleanRel,
            parentNodeId: cur.id,
          });
          res = spawned.created
            ? { created: true, nodeId: spawned.node.id }
            : { created: false, error: `节点「${cleanName}」已存在或当前扇区不可写入` };
        }

        if (res.created) {
          this.closeInlinePopover();
          this.render(true);
          this.callbacks.onToast(`NODE_ADDED // 已新增节点【${res.nodeId ?? cleanName}】`);
        } else {
          showErr(res.error ?? '新增节点失败，请重试');
          nameInput.focus();
        }
      } catch (err) {
        showErr(err instanceof Error ? err.message : '新增节点失败，请重试');
      } finally {
        submitting = false;
        if (this.inlinePopoverEl === pop) {
          createBtn.disabled = false;
          cancelBtn.disabled = false;
          createBtn.textContent = '▸ 确认新增';
        }
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        void submit();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (!submitting) this.closeInlinePopover();
      }
    };

    nameInput.addEventListener('input', () => showErr(''));
    relInput.addEventListener('input', () => showErr(''));
    nameInput.addEventListener('keydown', onKeyDown);
    relInput.addEventListener('keydown', onKeyDown);
    cancelBtn.addEventListener('click', () => {
      if (!submitting) this.closeInlinePopover();
    });
    createBtn.addEventListener('click', () => {
      void submit();
    });

    doc.body.appendChild(pop);
    this.positionInlinePopover(pop, anchorEl.getBoundingClientRect(), 286, 206, true);
    this.inlinePopoverEl = pop;

    const onOutside = (ev: MouseEvent) => {
      if (submitting) return;
      const tgt = ev.target as Node | null;
      if (tgt && (pop.contains(tgt) || anchorEl.contains(tgt))) return;
      this.closeInlinePopover();
    };
    doc.addEventListener('mousedown', onOutside, true);
    this.inlinePopoverCleanup = () => {
      doc.removeEventListener('mousedown', onOutside, true);
    };

    nameInput.focus();
  }

  private syncInferButtonState(): void {
    const btn = this.hostEl.querySelector<HTMLButtonElement>('[data-act="infer-relations"]');
    if (!btn) return;
    btn.disabled = this.inferringRelations;
    btn.classList.toggle('is-busy', this.inferringRelations);
    btn.textContent = this.inferringRelations ? '识别中…' : '识关系';
  }

  private async handleInferEdgeRelations(): Promise<void> {
    if (this.inferringRelations) return;
    const cur = this.store.getActiveNodeOrNull();
    const cl = cur ? this.store.getCluster(cur.cluster) : undefined;
    if (!cur || !cl) {
      this.callbacks.onToast('STANDBY // 当前尚未进入知识区');
      return;
    }
    if (cl.signalLost) {
      this.callbacks.onToast('SIGNAL LOST // 只读扇区无法自动识别并更新连线关系');
      return;
    }

    const clusterNodeIds = new Set(this.store.getClusterNodes(cl.id).map((n) => n.id));
    const intraEdges = this.store
      .getGraph()
      .edges.filter((e) => !e.cross && clusterNodeIds.has(e.from) && clusterNodeIds.has(e.to));
    if (intraEdges.length === 0) {
      this.callbacks.onToast('RELATIONS // 当前扇区暂无节点间连线可识别');
      return;
    }

    this.closeInlinePopover();
    this.inferringRelations = true;
    this.syncInferButtonState();
    this.callbacks.onInteract?.();

    try {
      if (!this.callbacks.onInferEdgeRelations) {
        this.callbacks.onToast('RELATIONS // 未接入连线关系识别服务');
        return;
      }
      const res = await this.callbacks.onInferEdgeRelations(cl.id);
      if (res.updatedCount > 0) {
        this.callbacks.onToast(
          res.usedFallback
            ? `RELATIONS // 离线规则已更新 ${res.updatedCount}/${res.totalEdges} 条连线关系`
            : `RELATIONS // AI 已识别并更新 ${res.updatedCount}/${res.totalEdges} 条连线关系`,
        );
      } else if (res.fallbackReason) {
        this.callbacks.onToast(`RELATIONS // 未更新连线关系（${res.fallbackReason}）`);
      } else {
        this.callbacks.onToast(`RELATIONS // 当前 ${res.totalEdges} 条连线关系均已是合适标签`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.callbacks.onToast(`RELATIONS // 识别连线关系失败：${msg}`);
    } finally {
      this.inferringRelations = false;
      this.syncInferButtonState();
      this.render(false);
    }
  }

  private renderDock(forceNoteRedraw = false): void {
    const cur = this.store.getActiveNodeOrNull();
    const prevBtn = this.hostEl.querySelector<HTMLButtonElement>('.prev-shell-btn');
    const prevLbl = this.hostEl.querySelector('.prev-shell-lbl');
    const captionEl = this.hostEl.querySelector('.transfer-caption');
    const statsEl = this.hostEl.querySelector('.transfer-stats');
    const nameEl = this.hostEl.querySelector('.dock-big-name');
    const codeEl = this.hostEl.querySelector('.dock-code');
    const subEl = this.hostEl.querySelector('.dock-sub');
    const badgeEl = this.hostEl.querySelector('.dock-badge');
    const noteEl = this.hostEl.querySelector<HTMLElement>('.dock-note-panel');
    const keysEl = this.hostEl.querySelector('.editorial-keys');

    if (!cur) {
      if (prevBtn) prevBtn.disabled = true;
      if (prevLbl) prevLbl.textContent = '待机';
      if (captionEl) captionEl.textContent = 'STANDBY // 当前工作区尚未 CORTEX 化';
      if (statsEl) statsEl.textContent = '0条';
      if (nameEl) nameEl.textContent = '未建区';
      if (codeEl) codeEl.textContent = '[--]';
      if (subEl) subEl.textContent = '点击对话框下方「CORTEX 图谱」创建知识区并选词定根';
      if (badgeEl) {
        badgeEl.textContent = 'STANDBY';
        badgeEl.className = 'dock-badge mono';
      }
      if (noteEl) {
        noteEl.hidden = true;
        noteEl.innerHTML = '';
      }
      this.noteBoundNodeId = null;
      this.noteExpanded = false;
      this.noteEditing = false;
      if (keysEl) keysEl.innerHTML = '';
      return;
    }

    const cl = this.store.getCluster(cur.cluster);
    const metrics = this.store.getNodeMetrics(cur.id);
    const isCompact = this.currentTier === 'sm' || this.currentTier === 'xs';
    const clusterNodes = this.store.getClusterNodes(cur.cluster);
    const ephemCount = clusterNodes.filter(
      (n) => this.store.getNodeMetrics(n.id).ephemeral,
    ).length;

    const prevNode = this.store.getPrevVisitedNode();
    if (prevBtn && prevLbl && captionEl) {
      if (prevNode) {
        prevBtn.disabled = false;
        prevLbl.textContent = isCompact ? `↩ ${prevNode.code}` : `↩ ${prevNode.id}`;
        captionEl.textContent = `FROM [${prevNode.id}] ──▶ [${cur.id}]`;
      } else {
        prevBtn.disabled = true;
        prevLbl.textContent = '起始点';
        captionEl.textContent = cl?.signalLost
          ? `SIGNAL LOST // [${cl.code} ${cur.id}]`
          : `MOUNTED // [${cl?.code ?? cur.cluster} ${cur.id}]`;
      }
    }

    if (statsEl) statsEl.textContent = `${metrics.messageCount}条 · ~${metrics.tokenEstimate}t`;

    if (nameEl) nameEl.textContent = cur.id;
    if (codeEl) codeEl.textContent = `[${cur.code}]`;
    if (subEl) {
      subEl.textContent = cl?.signalLost
        ? `L${metrics.depth} · 根会话已归档或删除 · 过去会话无法返回（只读拓扑）`
        : `L${metrics.depth} · ${cur.userTurns}轮(${metrics.messageCount}条) · 下级:${metrics.childrenCount} · 跨区:${metrics.crossCount}`;
    }
    if (badgeEl) {
      badgeEl.textContent = cl?.signalLost
        ? '丢失信号'
        : cur.isRoot
          ? 'ORIGIN'
          : metrics.ephemeral
            ? '0轮待定'
            : `存活·${cur.userTurns}T`;
      badgeEl.className = `dock-badge mono ${cl?.signalLost ? 'ephem' : cur.isRoot ? 'root' : metrics.ephemeral ? 'ephem' : 'solid'}`;
    }

    if (noteEl) {
      const noteText = (cur.note ?? '').trim();
      const hasNote = noteText.length > 0;
      const switchedNode = cur.id !== this.noteBoundNodeId;
      if (switchedNode) {
        this.noteBoundNodeId = cur.id;
        this.noteEditing = false;
        this.noteExpanded = hasNote;
      }

      const preserveActiveEditor =
        !forceNoteRedraw &&
        !switchedNode &&
        this.noteEditing &&
        noteEl.dataset.noteNodeId === cur.id &&
        Boolean(noteEl.querySelector('.dock-note-textarea'));

      noteEl.hidden = false;
      noteEl.dataset.noteNodeId = cur.id;
      noteEl.classList.toggle('is-expanded', this.noteExpanded);
      noteEl.classList.toggle('has-note', hasNote);

      if (!preserveActiveEditor) {
        const caret = this.noteExpanded ? '▾' : '▸';
        const statusChip = hasNote
          ? `<span class="dock-note-count">${noteText.length}字</span>`
          : '<span class="dock-note-empty-tag">暂无</span>';
        const rightControls = this.noteEditing
          ? [
              hasNote
                ? '<button type="button" class="dock-note-btn is-danger mono" data-act="note-clear">清空</button>'
                : '',
              '<button type="button" class="dock-note-btn mono" data-act="note-cancel">取消</button>',
              '<button type="button" class="dock-note-btn is-primary mono" data-act="note-save">保存</button>',
            ].join('')
          : hasNote
            ? [
                '<button type="button" class="dock-note-btn mono" data-act="note-edit">编辑</button>',
                `<button type="button" class="dock-note-btn mono" data-act="note-toggle">${this.noteExpanded ? '收起' : '展开'}</button>`,
              ].join('')
            : '<button type="button" class="dock-note-btn is-primary mono" data-act="note-edit">+ 写笔记</button>';

        const bodyHtml = this.noteEditing
          ? `
            <div class="dock-note-edit-wrap">
              <textarea class="dock-note-textarea" rows="4" placeholder="记录对此节点的理解、要点或划词摘录（Ctrl+Enter 保存，Esc 取消）…">${escapeHtml(cur.note ?? '')}</textarea>
              <div class="dock-note-hint mono">CTRL+ENTER 保存 · ESC 取消 · 划词可随时追加</div>
            </div>
          `
          : this.noteExpanded && hasNote
            ? `
              <div class="dock-note-body" title="双击编辑节点笔记">${escapeHtml(noteText)}</div>
            `
            : '';

        noteEl.innerHTML = `
          <div class="dock-note-head">
            <button type="button" class="dock-note-toggle mono" data-act="note-toggle" title="${this.noteExpanded ? '收起笔记' : hasNote ? '展开笔记' : '写一条笔记'}">
              <span class="dock-note-caret">${caret}</span>
              <span class="dock-note-lbl">NOTE // 节点笔记</span>
              ${statusChip}
            </button>
            <div class="dock-note-actions">${rightControls}</div>
          </div>
          ${bodyHtml}
        `;
      }
    }

    if (keysEl) {
      const showPinKey = !cur.isRoot && cur.userTurns === 0 && !cl?.signalLost;
      keysEl.innerHTML = [
        showPinKey
          ? `<button type="button" class="ed-key k-bio" data-act="pin">${cur.pinned ? '✓已固' : isCompact ? '固化' : '钉住固化'}</button>`
          : '',
        metrics.childrenCount > 0
          ? `<button type="button" class="ed-key" data-act="fold">${cur.folded ? (isCompact ? '▼解封' : '▼ 解封下级') : isCompact ? '▲封装' : '▲ 封装下级'}</button>`
          : '',
        !cl?.signalLost
          ? `<button type="button" class="ed-key k-bio" data-act="add-node" title="手动输入名称新增子节点（无需正文画词）">${isCompact ? '+节点' : '+ 新增节点'}</button>`
          : '',
        !cl?.signalLost
          ? `<button type="button" class="ed-key k-acid ${this.linkFromId ? 'active' : ''}" data-act="link">${this.linkFromId ? '选目标…' : isCompact ? '+连线' : '+ 手动连线'}</button>`
          : '',
        !cl?.signalLost
          ? `<button type="button" class="ed-key k-decay" data-act="gc">${isCompact ? `清0轮(${ephemCount})` : `清退0轮(${ephemCount})`}</button>`
          : '',
        !cur.isRoot && !cl?.signalLost
          ? `<button type="button" class="ed-key k-decay" data-act="prune">${isCompact ? '×切除' : '× 切除分支'}</button>`
          : '',
      ].join('');
    }
  }

  render(withLockFlash: boolean): void {
    this.renderSeq += 1;
    const graph = this.store.getGraph();
    const cur = this.store.getActiveNodeOrNull();
    const clusters = this.store.getClusters();
    const stageEl = this.getStageElement();
    const signalBanner = this.hostEl.querySelector<HTMLElement>('.signal-lost-banner');

    if (!cur) {
      const mehCode = this.hostEl.querySelector('.meh-code');
      const mehSlot = this.hostEl.querySelector('.meh-slot-idx');
      const mehSlogan = this.hostEl.querySelector('.meh-slogan');
      const mehTel = this.hostEl.querySelector('.meh-telemetry');
      const fullBtn = this.hostEl.querySelector('.meh-btn.full');
      const stampMount = this.hostEl.querySelector('.stamp-mount');
      const stampTok = this.hostEl.querySelector('.stamp-ctx-tok');
      if (mehCode) mehCode.textContent = 'C-00';
      if (mehSlot) mehSlot.textContent = '00 / 0';
      if (mehSlogan) mehSlogan.textContent = 'STANDBY // 尚未 CORTEX 化';
      if (mehTel) mehTel.textContent = '0节点 · 0待定 · 0跨区';
      if (fullBtn) fullBtn.textContent = '星域(0)↗';
      if (stampMount) stampMount.textContent = 'MOUNT // ~/.dsh/cortex-cv (0 SECTORS)';
      if (stampTok) stampTok.textContent = '~0';
      stageEl?.classList.remove('signal-lost');
      signalBanner?.classList.remove('show');
      this.renderDock();
      const svg = this.hostEl.querySelector<SVGSVGElement>('.local-graph-svg');
      if (svg) {
        svg.innerHTML = `
          <text x="50%" y="46%" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="11" font-weight="900" fill="#c8ff00">CORTEX.CV // STANDBY</text>
          <text x="50%" y="54%" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei" font-size="11" fill="#8297a8">点击对话框下方「CORTEX 图谱」创建知识区并选词定根</text>
        `;
      }
      this.syncVernierAndReadout();
      return;
    }

    const cl = this.store.getCluster(cur.cluster);
    if (!cl) return;

    stageEl?.classList.toggle('signal-lost', cl.signalLost === true);
    signalBanner?.classList.toggle('show', cl.signalLost === true);
    const clusterNodes = this.store.getClusterNodes(cur.cluster);
    const visibleNodes = clusterNodes.filter(
      (n) => !this.store.getNodeMetrics(n.id).hiddenByFold,
    );
    const visIds = new Set(visibleNodes.map((n) => n.id));
    const cIds = new Set(clusterNodes.map((n) => n.id));
    const ephemCount = clusterNodes.filter(
      (n) => this.store.getNodeMetrics(n.id).ephemeral,
    ).length;
    const crossLocal = graph.edges.filter(
      (e) => e.cross && (visIds.has(e.from) || visIds.has(e.to)),
    );
    const totalCrossCluster = graph.edges.filter(
      (e) => e.cross && (cIds.has(e.from) || cIds.has(e.to)),
    ).length;
    const clusterTotalTokens = clusterNodes.reduce(
      (acc, n) => acc + this.store.getNodeMetrics(n.id).tokenEstimate,
      0,
    );

    const waferKey = `${cl.id}:${clusters.length}:${graph.nodes.length}:${graph.edges.length}:${ephemCount}:${cl.signalLost ? 1 : 0}`;
    if (waferKey !== this.lastWaferKey) {
      this.lastWaferKey = waferKey;
      const bank = buildWaferBank(clusters, cl.id, graph.nodes, graph.edges);
      const waferInner = renderWaferBadgeSvgInner(bank);
      const hWafer = this.hostEl.querySelector('.header-wafer-svg');
      const sWafer = this.hostEl.querySelector('.spine-wafer-svg');
      if (hWafer) hWafer.innerHTML = waferInner;
      if (sWafer) sWafer.innerHTML = waferInner;
    }

    if (this.currentTier === 'spine') {
      this.renderTacticalSpine(cl, cur.id);
    }

    const mehCode = this.hostEl.querySelector('.meh-code');
    const mehSlot = this.hostEl.querySelector('.meh-slot-idx');
    const mehSlogan = this.hostEl.querySelector('.meh-slogan');
    const mehTel = this.hostEl.querySelector('.meh-telemetry');
    const fullBtn = this.hostEl.querySelector('.meh-btn.full');
    const stampMount = this.hostEl.querySelector('.stamp-mount');
    const stampTok = this.hostEl.querySelector('.stamp-ctx-tok');
    const stampTier = this.hostEl.querySelector('.stamp-tier');

    if (mehCode) mehCode.textContent = cl.code;
    if (mehSlot) mehSlot.textContent = `${String(cl.idx).padStart(2, '0')} / ${clusters.length}`;
    if (mehSlogan) mehSlogan.textContent = cl.slogan;
    if (mehTel) mehTel.textContent = `${clusterNodes.length}节点 · ${ephemCount}待定 · ${totalCrossCluster}跨区`;
    if (fullBtn) fullBtn.textContent = `星域(${clusters.length})↗`;
    if (stampMount) stampMount.textContent = `MOUNT // ~/.dsh/cortex-cv (${clusters.length} SECTORS)`;
    if (stampTok) stampTok.textContent = `~${clusterTotalTokens}`;
    if (stampTier) stampTier.textContent = `FOV:${this.currentTier.toUpperCase()}`;
    this.syncInferButtonState();

    this.renderTopologyOutline(cl, cur.id);
    this.renderDock();
    if (this.drawerOpen) {
      this.renderDrawerWafer();
      this.renderDrawerList();
    }

    if (this.currentTier === 'spine') return;

    const svg = this.hostEl.querySelector<SVGSVGElement>('.local-graph-svg');
    if (!stageEl || !svg) return;

    const measuredW = stageEl.clientWidth;
    const measuredH = stageEl.clientHeight;
    const cssW = measuredW > 0 ? Math.round(measuredW) : this.cachedStageW > 0 ? this.cachedStageW : 480;
    const cssH = measuredH > 0 ? Math.round(measuredH) : this.cachedStageH > 0 ? this.cachedStageH : 500;
    if (measuredW > 0) this.cachedStageW = cssW;
    if (measuredH > 0) this.cachedStageH = cssH;
    const nextViewBox = `0 0 ${cssW} ${cssH}`;
    if (nextViewBox !== this.lastSvgViewBox) {
      svg.setAttribute('viewBox', nextViewBox);
      this.lastSvgViewBox = nextViewBox;
    }
    svg.classList.remove('has-hover');
    const { txEff, tyEff } = this.getCameraOffsets(cssW, cssH);

    const clusterChanged = this.lastRenderedClusterId !== cl.id;
    if (clusterChanged) {
      this.animNodes.clear();
      this.camTarget = null;
      for (const n of visibleNodes) {
        this.animNodes.set(n.id, { x: n.lx, y: n.ly, scale: 1, opacity: 1 });
      }
      this.lastRenderedClusterId = cl.id;
    } else {
      for (const existingId of [...this.animNodes.keys()]) {
        if (!visIds.has(existingId)) this.animNodes.delete(existingId);
      }
      for (const n of visibleNodes) {
        if (!this.animNodes.has(n.id)) {
          const parentAnim = n.parent ? this.animNodes.get(n.parent) : undefined;
          const parentNode = n.parent ? this.store.getNode(n.parent) : undefined;
          if (parentAnim || parentNode) {
            const px = parentAnim?.x ?? parentNode!.lx;
            const py = parentAnim?.y ?? parentNode!.ly;
            this.animNodes.set(n.id, {
              x: px + (n.lx - px) * 0.22,
              y: py + (n.ly - py) * 0.22,
              scale: 0.68,
              opacity: 0.08,
            });
          } else {
            this.animNodes.set(n.id, { x: n.lx, y: n.ly, scale: 1, opacity: 1 });
          }
        }
      }
    }

    const lodDetail = this.resolveSvgLod(this.vp.k);
    this.currentSvgLod = lodDetail;

    // Viewport culling for very large clusters (>80 nodes): keep <=80 node clusters 100% GPU-transformed with zero mid-pan rebuilds
    let renderedNodes = visibleNodes;
    let renderedIds = visIds;
    if (visibleNodes.length > 80) {
      const effK = Math.max(0.1, this.vp.k);
      const wxMin = -txEff / effK;
      const wxMax = (cssW - txEff) / effK;
      const wyMin = -tyEff / effK;
      const wyMax = (cssH - tyEff) / effK;
      const pad = Math.max(260, 220 / Math.max(0.25, effK));
      const cullMinX = wxMin - pad;
      const cullMaxX = wxMax + pad;
      const cullMinY = wyMin - pad;
      const cullMaxY = wyMax + pad;
      this.lastCullSafeBounds = {
        minX: wxMin - pad * 0.55,
        maxX: wxMax + pad * 0.55,
        minY: wyMin - pad * 0.55,
        maxY: wyMax + pad * 0.55,
      };

      const keptIds = new Set<string>([cur.id]);
      if (cur.parent && visIds.has(cur.parent)) keptIds.add(cur.parent);
      for (const n of visibleNodes) {
        if (
          n.parent === cur.id ||
          (n.lx >= cullMinX && n.lx <= cullMaxX && n.ly >= cullMinY && n.ly <= cullMaxY)
        ) {
          keptIds.add(n.id);
        }
      }
      // Keep both endpoints of any intra-cluster edge crossing into the padded viewport
      for (const e of graph.edges) {
        if (e.cross || !visIds.has(e.from) || !visIds.has(e.to)) continue;
        if (keptIds.has(e.from) || keptIds.has(e.to)) {
          keptIds.add(e.from);
          keptIds.add(e.to);
        }
      }
      renderedNodes = visibleNodes.filter((n) => keptIds.has(n.id));
      renderedIds = keptIds;
      this.isViewportCulled = renderedNodes.length < visibleNodes.length;
    } else {
      this.isViewportCulled = false;
      this.lastCullSafeBounds = null;
    }

    const animClusterNodes = visibleNodes.map((n) => {
      const a = this.animNodes.get(n.id);
      return a ? { ...n, lx: a.x, ly: a.y } : n;
    });
    const routedPolys = routeClusterEdges(animClusterNodes, graph.edges);

    const treeEdgesMarkup: string[] = [];
    const secondaryEdgesMarkup: string[] = [];
    const activeEdgesMarkup: string[] = [];
    for (const e of graph.edges) {
      if (e.cross || !renderedIds.has(e.from) || !renderedIds.has(e.to)) continue;
      const fromNode = this.store.getNode(e.from);
      const toNode = this.store.getNode(e.to);
      if (!fromNode || !toNode) continue;
      const fa = this.animNodes.get(fromNode.id);
      const ta = this.animNodes.get(toNode.id);
      const virtualFrom = fa ? { ...fromNode, lx: fa.x, ly: fa.y } : fromNode;
      const virtualTo = ta ? { ...toNode, lx: ta.x, ly: ta.y } : toNode;
      const isSecondary = toNode.parent !== fromNode.id && fromNode.parent !== toNode.id;
      const markup = renderPhysicalCVEdgeSvg(
        e,
        virtualFrom,
        virtualTo,
        cur.id,
        this.store.getNodeMetrics(toNode.id).ephemeral,
        lodDetail,
        { isSecondary },
        routedPolys.get(`${e.from}\0${e.to}`),
      );
      if (e.from === cur.id || e.to === cur.id) {
        activeEdgesMarkup.push(markup);
      } else if (isSecondary) {
        secondaryEdgesMarkup.push(markup);
      } else {
        treeEdgesMarkup.push(markup);
      }
    }
    const edgesMarkup = [...treeEdgesMarkup, ...secondaryEdgesMarkup, ...activeEdgesMarkup];

    const compactPort = this.currentTier === 'sm' || this.currentTier === 'xs';
    const stubsMarkup: string[] = [];
    crossLocal.forEach((e, idx) => {
      const insideId = visIds.has(e.from) ? e.from : e.to;
      if (!renderedIds.has(insideId)) return;
      const outsideId = insideId === e.from ? e.to : e.from;
      const insideNode = this.store.getNode(insideId);
      const outsideNode = this.store.getNode(outsideId);
      if (!insideNode || !outsideNode) return;
      stubsMarkup.push(
        renderCrossSectorStubSvg(
          e,
          insideNode,
          outsideNode,
          this.store.getCluster(outsideNode.cluster),
          idx,
          compactPort,
        ),
      );
    });

    const edgesSig = graph.edges
      .filter((e) => !e.cross && renderedIds.has(e.from) && renderedIds.has(e.to))
      .map((e) => `${e.id}:${e.label}`)
      .join(',');
    const topoSig = `${cl.id}|${this.currentTier}|${lodDetail}|${cssW}x${cssH}|${renderedNodes.map((n) => `${n.id}@${n.lx},${n.ly}:${n.userTurns}:${n.pinned ? 1 : 0}:${n.folded ? 1 : 0}:${n.note ? 1 : 0}`).join(';')}|${graph.edges.length}|${edgesSig}|${stubsMarkup.length}`;
    const existingVpG = svg.querySelector<SVGGElement>('.local-viewport-g');
    const existingEdgesLayer = svg.querySelector<SVGGElement>('.local-edges-layer');

    // Fast in-place patch when switching active node inside the same unchanged cluster topology (zero full SVG teardown!)
    if (!clusterChanged && topoSig === this.lastSvgTopoSig && existingVpG && existingEdgesLayer) {
      existingVpG.setAttribute(
        'transform',
        `translate(${txEff.toFixed(1)}, ${tyEff.toFixed(1)}) scale(${this.vp.k.toFixed(3)})`,
      );
      existingEdgesLayer.innerHTML = edgesMarkup.join('');

      const idsToPatch = new Set<string>([cur.id]);
      if (this.lastActiveNodeId) idsToPatch.add(this.lastActiveNodeId);
      const ns = 'http://www.w3.org/2000/svg';
      for (const nid of idsToPatch) {
        const nodeObj = renderedNodes.find((n) => n.id === nid);
        if (!nodeObj) continue;
        const escapedId =
          typeof globalThis.CSS !== 'undefined' && typeof globalThis.CSS.escape === 'function'
            ? globalThis.CSS.escape(nid)
            : nid.replace(/["\\]/g, '\\$&');
        const oldEl = existingVpG.querySelector<SVGGElement>(
          `.node-group[data-node-id="${escapedId}"]`,
        );
        if (!oldEl) continue;
        const tmp = svg.ownerDocument.createElementNS(ns, 'g');
        tmp.innerHTML = renderPhysicalCVNodeSvg(
          nodeObj,
          this.store.getNodeMetrics(nodeObj.id),
          cur.id,
          withLockFlash,
          lodDetail,
        );
        const replacement = tmp.firstElementChild as SVGGElement | null;
        if (replacement) {
          oldEl.replaceWith(replacement);
          this.nodeGroupEls.set(nid, replacement);
        }
      }
      this.edgesLayerEl = existingEdgesLayer;
      this.edgeGroupEls.clear();
      existingEdgesLayer.querySelectorAll<SVGGElement>('.edge-group[data-from][data-to]').forEach((el) => {
        const from = el.getAttribute('data-from');
        const to = el.getAttribute('data-to');
        if (from && to) this.edgeGroupEls.set(`${from}\0${to}`, el);
      });
      this.lastActiveNodeId = cur.id;
      this.updateReticleDom(Math.hypot(this.reticle.tx - this.reticle.x, this.reticle.ty - this.reticle.y));
    } else {
      const nodesMarkup = renderedNodes.map((n) =>
        renderPhysicalCVNodeSvg(n, this.store.getNodeMetrics(n.id), cur.id, withLockFlash, lodDetail),
      );

      this.reticleDom = null;
      svg.innerHTML = `
        <defs>
          <pattern id="acidPhosphorFill" width="6" height="2" patternUnits="userSpaceOnUse"><rect width="6" height="2" fill="#c8ff00"/><rect width="6" height="0.75" y="1.25" fill="#9ecc00"/></pattern>
          <pattern id="boneCeramicFill" width="6" height="2" patternUnits="userSpaceOnUse"><rect width="6" height="2" fill="#e8ece6"/><rect width="6" height="0.7" y="1.3" fill="#cfd6cd"/></pattern>
          <pattern id="decaySurfaceFill" width="8" height="6" patternUnits="userSpaceOnUse"><rect width="8" height="6" fill="rgba(18, 7, 10, 0.86)"/><rect x="0" y="2" width="5" height="0.8" fill="rgba(255,51,75,0.16)"/></pattern>
        </defs>
        <g class="local-viewport-g" transform="translate(${txEff.toFixed(1)}, ${tyEff.toFixed(1)}) scale(${this.vp.k.toFixed(3)})">
          <g class="local-edges-layer">${edgesMarkup.join('')}</g>
          ${stubsMarkup.join('')}
          ${nodesMarkup.join('')}
          <g class="reticle-group"></g>
        </g>
      `;
      this.rebuildSvgElementCaches(svg);
      this.lastSvgTopoSig = topoSig;
      this.lastActiveNodeId = cur.id;
      this.updateReticleDom(Math.hypot(this.reticle.tx - this.reticle.x, this.reticle.ty - this.reticle.y));
    }

    const initialMovedIds = new Set<string>();
    for (const n of visibleNodes) {
      const a = this.animNodes.get(n.id);
      if (
        a !== undefined &&
        (Math.abs(a.x - n.lx) > 0.35 ||
          Math.abs(a.y - n.ly) > 0.35 ||
          Math.abs(a.scale - 1) > 0.008 ||
          Math.abs(a.opacity - 1) > 0.015)
      ) {
        initialMovedIds.add(n.id);
      }
    }
    if (initialMovedIds.size > 0) {
      this.applyAnimatedNodePositions(visibleNodes, initialMovedIds, false, true);
      this.ensureAnimationLoop();
    }

    this.renderRulers(cssW, cssH, txEff, tyEff);
    this.syncVernierAndReadout();
  }

  destroy(): void {
    this.closeInlinePopover();
    if (this.cullRenderTimerId !== null) {
      clearTimeout(this.cullRenderTimerId);
      this.cullRenderTimerId = null;
    }
    if (this.rulerTrailingTimerId !== null) {
      clearTimeout(this.rulerTrailingTimerId);
      this.rulerTrailingTimerId = null;
    }
    const caf =
      this.hostEl.ownerDocument.defaultView?.cancelAnimationFrame ?? cancelAnimationFrame;
    if (this.pendingTransformRafId !== null) {
      caf(this.pendingTransformRafId);
      this.pendingTransformRafId = null;
    }
    if (this.pendingHoverRafId !== null) {
      caf(this.pendingHoverRafId);
      this.pendingHoverRafId = null;
    }
    if (this.reticleRafId !== null) {
      caf(this.reticleRafId);
      this.reticleRafId = null;
    }
    this.resizeObserver?.disconnect();
    const doc = this.hostEl.ownerDocument;
    const win = doc.defaultView ?? window;
    win.removeEventListener('mousemove', this.onWindowMouseMoveBound);
    win.removeEventListener('mouseup', this.onWindowMouseUpBound);
    doc.removeEventListener('keydown', this.onKeyDownBound);
  }
}
