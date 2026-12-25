import type { MacroTopologyMode } from '../contracts/bridge.schema.js';
import {
  COLLAPSED_CLUSTER_H,
  COLLAPSED_CLUSTER_W,
  computeFractalLOD,
  evalPolyline,
  routeClusterEdges,
} from '../core/layout.js';
import type { CortexStore } from '../core/store.js';
import { getClusterBridgePartners } from '../core/wafer.js';
import type { LocalVisorView } from './local-visor.js';

export const HOT_WINDOW_MS = 950;
export const HOT_FRAME_INTERVAL_MS = 14;
export const IDLE_FRAME_INTERVAL_MS = 36;
const COMPACT_PHOTON_ZOOM_THRESHOLD = 0.62;

export interface EdgePhotonSpec {
  readonly count: number;
  readonly size: number;
  readonly alphaScale: number;
}

/**
 * Scales flowing wire photon density with zoom LOD:
 * - Full zoom (>= 62%): 2 photons on active-node edges, 1 on up to 60 background edges.
 * - Compact zoom (< 62%): 1 photon on active-node edges, sparse capped sparks on background edges
 *   (<= 6 at < 45% zoom, <= 10 at 45%..62% zoom) to eliminate zoomed-out visual clutter.
 */
export function computeEdgePhotonSpec(
  effK: number,
  edgeIndex: number,
  touchesCur: boolean,
  bgRenderedCount: number,
): EdgePhotonSpec {
  if (effK >= COMPACT_PHOTON_ZOOM_THRESHOLD) {
    if (touchesCur) return { count: 2, size: 3, alphaScale: 1 };
    if (bgRenderedCount >= 60) return { count: 0, size: 0, alphaScale: 0 };
    return { count: 1, size: 3, alphaScale: 1 };
  }

  if (touchesCur) {
    return { count: 1, size: 2.5, alphaScale: 0.9 };
  }

  const stride = effK < 0.45 ? 5 : 4;
  const maxBg = effK < 0.45 ? 6 : 10;
  if (edgeIndex % stride !== 0 || bgRenderedCount >= maxBg) {
    return { count: 0, size: 0, alphaScale: 0 };
  }
  return { count: 1, size: 2.2, alphaScale: 0.68 };
}

export function computeOpticFrameIntervalMs(params: {
  readonly isHot: boolean;
  readonly monitorOn: boolean;
  readonly documentHidden: boolean;
  readonly isSpineAndGlobalClosed: boolean;
}): number | null {
  if (!params.monitorOn || params.documentHidden || params.isSpineAndGlobalClosed) {
    return null;
  }
  return params.isHot ? HOT_FRAME_INTERVAL_MS : IDLE_FRAME_INTERVAL_MS;
}

export interface Z1SilhouetteClusterInput {
  readonly id: string;
  readonly nodes: readonly { readonly lx: number; readonly ly: number; readonly isRoot: boolean }[];
}

export interface Z1SilhouetteRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Projects Z-1 parallax neighbor cluster silhouettes using a single uniform scale (`0.52 * effK`)
 * for both positions and card sizes, and packs multi-cluster layouts side-by-side in Z-1 world space
 * so sibling cards and adjacent sectors never collide or distort at any zoom level.
 */
export function computeZ1SilhouetteRects(
  clusters: readonly Z1SilhouetteClusterInput[],
  cssW: number,
  cssH: number,
  vpTx: number,
  vpTy: number,
  effK: number,
): Z1SilhouetteRect[] {
  const z1K = 0.52 * Math.max(0.1, effK);
  const layouts: {
    nodes: readonly { readonly lx: number; readonly ly: number; readonly isRoot: boolean }[];
    cx: number;
    cy: number;
    width: number;
  }[] = [];

  for (const cl of clusters) {
    if (cl.nodes.length === 0) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of cl.nodes) {
      const hw = (n.isRoot ? 138 : 126) * 0.5;
      const hh = (n.isRoot ? 52 : 46) * 0.5;
      if (n.lx - hw < minX) minX = n.lx - hw;
      if (n.lx + hw > maxX) maxX = n.lx + hw;
      if (n.ly - hh < minY) minY = n.ly - hh;
      if (n.ly + hh > maxY) maxY = n.ly + hh;
    }
    layouts.push({
      nodes: cl.nodes,
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      width: Math.max(138, maxX - minX),
    });
  }

  if (layouts.length === 0) return [];

  const clusterGap = 180;
  let totalW = clusterGap * (layouts.length - 1);
  for (const l of layouts) totalW += l.width;

  const rects: Z1SilhouetteRect[] = [];
  const originX = cssW * 0.5 + vpTx * 0.36;
  const originY = cssH * 0.5 + vpTy * 0.36;
  let cursorX = -totalW * 0.5;

  for (let idx = 0; idx < layouts.length; idx++) {
    const l = layouts[idx]!;
    const targetCX = cursorX + l.width * 0.5;
    const targetCY = layouts.length > 1 ? (idx % 2 === 0 ? -55 : 55) : 0;
    cursorX += l.width + clusterGap;

    for (const n of l.nodes) {
      const w = (n.isRoot ? 138 : 126) * z1K;
      const h = (n.isRoot ? 52 : 46) * z1K;
      const cx = originX + (targetCX + (n.lx - l.cx)) * z1K;
      const cy = originY + (targetCY + (n.ly - l.cy)) * z1K;
      const x = cx - w * 0.5;
      const y = cy - h * 0.5;
      if (x + w < 0 || x > cssW || y + h < 0 || y > cssH) continue;
      rects.push({ x, y, w, h });
    }
  }

  return rects;
}

export interface GlobalOpticSource {
  readonly isOpen: () => boolean;
  readonly getCanvas: () => HTMLCanvasElement | null;
  readonly getViewport: () => { tx: number; ty: number; k: number };
  readonly getTopologyMode: () => MacroTopologyMode;
  readonly getClusterCenter: (clusterId: string) => { cx: number; cy: number };
  readonly getSweepStartTime: () => number;
  readonly clearSweepIfExpired: (nowMs: number) => void;
  readonly stepMorphIfNeeded: () => boolean;
}

const SHARED_GRAIN_TILES = new WeakMap<Document, HTMLCanvasElement>();

const DOT_BUCKET_COLORS = [
  'rgba(200,255,0,0.28)',   // 0: acid high
  'rgba(200,255,0,0.14)',   // 1: acid low
  'rgba(232,236,230,0.21)', // 2: bone high
  'rgba(232,236,230,0.10)', // 3: bone low
  'rgba(44,230,168,0.22)',  // 4: bio high
  'rgba(44,230,168,0.10)',  // 5: bio low
  'rgba(255,51,75,0.23)',   // 6: decay high
  'rgba(255,51,75,0.11)',   // 7: decay low
] as const;

export class OpticalFieldEngine {
  private readonly store: CortexStore;
  private readonly localVisor: LocalVisorView;
  private readonly globalSource: GlobalOpticSource;

  private monitorOn = true;
  private rafId: number | null = null;
  private lastInteractionTs = performance.now();
  private lastFrameTs = 0;
  private switchCooldownUntil = 0;
  private staticLayerCanvas: HTMLCanvasElement | null = null;
  private staticLayerKey = '';
  private cachedEdgePolyKey = '';
  private cachedEdgePolys: {
    readonly from: string;
    readonly to: string;
    readonly isSecondary: boolean;
    readonly pts: readonly (readonly [number, number])[];
  }[] = [];
  private readonly grainPatternCache = new WeakMap<
    CanvasRenderingContext2D,
    CanvasPattern | null
  >();
  private readonly dotBuckets: number[][] = Array.from({ length: DOT_BUCKET_COLORS.length }, () => []);

  constructor(
    store: CortexStore,
    localVisor: LocalVisorView,
    globalSource: GlobalOpticSource,
  ) {
    this.store = store;
    this.localVisor = localVisor;
    this.globalSource = globalSource;
  }

  markInteractiveWake(): void {
    this.lastInteractionTs = performance.now();
  }

  markSessionSwitchCooldown(durationMs = 160): void {
    this.switchCooldownUntil = performance.now() + durationMs;
  }

  setMonitorEnabled(enabled: boolean): void {
    this.monitorOn = enabled;
    if (enabled) {
      this.markInteractiveWake();
      this.start();
    }
  }

  start(): void {
    if (this.rafId !== null) return;
    const loop = (now: number) => {
      this.rafId = requestAnimationFrame(loop);
      this.tick(now);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private tick(now: number): void {
    const globalOpen = this.globalSource.isOpen();
    const localCvs = this.localVisor.getOpticCanvas();
    const localHidden =
      !localCvs ||
      !localCvs.isConnected ||
      localCvs.clientWidth === 0 ||
      localCvs.clientHeight === 0;
    if (!globalOpen && localHidden) return;

    const isSpineAndGlobalClosed = this.localVisor.getCurrentTier() === 'spine' && !globalOpen;
    const layoutMoving = globalOpen ? this.globalSource.stepMorphIfNeeded() : false;
    const isHot =
      layoutMoving ||
      this.globalSource.getSweepStartTime() > 0 ||
      now - this.lastInteractionTs < HOT_WINDOW_MS ||
      this.localVisor.isReticleAnimating();

    const hostDoc = localCvs?.ownerDocument ?? this.globalSource.getCanvas()?.ownerDocument;
    const interval = computeOpticFrameIntervalMs({
      isHot,
      monitorOn: this.monitorOn,
      documentHidden: hostDoc ? hostDoc.hidden : (typeof document !== 'undefined' && document.hidden),
      isSpineAndGlobalClosed,
    });
    if (interval === null) return;
    if (now - this.lastFrameTs < interval) return;
    this.lastFrameTs = now;

    if (!localHidden && this.localVisor.getCurrentTier() !== 'spine') {
      this.drawLocalOpticField(now);
    }
    if (globalOpen) {
      this.drawGlobalOpticField(now);
    }
  }

  private ensureGrainTile(ownerDoc: Document): HTMLCanvasElement {
    const cached = SHARED_GRAIN_TILES.get(ownerDoc);
    if (cached) return cached;
    const tile = ownerDoc.createElement('canvas');
    tile.width = 128;
    tile.height = 128;
    const ctx = tile.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#060a0e';
      ctx.fillRect(0, 0, 128, 128);
      const img = ctx.getImageData(0, 0, 128, 128);
      let seed = 1337;
      for (let i = 0; i < img.data.length; i += 4) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const n = ((seed >>> 24) & 0xff) % 10;
        img.data[i] = 6 + n;
        img.data[i + 1] = 10 + n;
        img.data[i + 2] = 14 + n;
        img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    }
    SHARED_GRAIN_TILES.set(ownerDoc, tile);
    return tile;
  }

  private syncHiDPI(canvas: HTMLCanvasElement): { cssW: number; cssH: number; dpr: number } | null {
    let cssW = canvas.clientWidth;
    let cssH = canvas.clientHeight;
    if (!cssW || !cssH) {
      const rect = canvas.getBoundingClientRect();
      cssW = rect.width;
      cssH = rect.height;
    }
    if (!cssW || !cssH) return null;
    const win = canvas.ownerDocument.defaultView;
    const dpr = Math.min(1.5, win?.devicePixelRatio || 1);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    return { cssW, cssH, dpr };
  }

  private getCachedGrainPattern(
    ctx: CanvasRenderingContext2D,
    ownerDoc: Document,
  ): CanvasPattern | null {
    if (this.grainPatternCache.has(ctx)) {
      return this.grainPatternCache.get(ctx) ?? null;
    }
    const pattern = ctx.createPattern(this.ensureGrainTile(ownerDoc), 'repeat');
    this.grainPatternCache.set(ctx, pattern);
    return pattern;
  }

  private drawLocalOpticField(nowMs: number): void {
    const cvs = this.localVisor.getOpticCanvas();
    if (!cvs) return;
    const dim = this.syncHiDPI(cvs);
    if (!dim) return;
    const { cssW, cssH, dpr } = dim;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;

    // Guarantee SVG viewBox + camera transform stay locked 1:1 to live canvas CSS size (zero photon/dot drift)
    this.localVisor.syncStageSize(cssW, cssH);

    const tSec = nowMs * 0.001;
    const { txEff, tyEff } = this.localVisor.getCameraOffsets(cssW, cssH);
    const effK = this.localVisor.vp.k;
    const toSX = (wx: number) => txEff + wx * effK;
    const toSY = (wy: number) => tyEff + wy * effK;
    const toWX = (sx: number) => (sx - txEff) / effK;
    const toWY = (sy: number) => (sy - tyEff) / effK;

    const graph = this.store.getGraph();
    const cur = this.store.getActiveNodeOrNull();
    if (!cur) return;

    const clusterNodes = this.store.getClusterNodes(cur.cluster);
    const metricsMap = new Map<string, ReturnType<CortexStore['getNodeMetrics']>>();
    const visibleNodes: typeof clusterNodes = [];
    for (const n of clusterNodes) {
      const m = this.store.getNodeMetrics(n.id);
      metricsMap.set(n.id, m);
      if (!m.hiddenByFold) visibleNodes.push(n);
    }
    const visIds = new Set(visibleNodes.map((n) => n.id));
    const allClusters = this.store.getClusters();
    const lod = computeFractalLOD(effK);
    const wxMin = toWX(0);
    const wxMax = toWX(cssW);
    const wyMin = toWY(0);
    const wyMax = toWY(cssH);
    const mX = Math.floor(wxMin / lod.majorStep) * lod.majorStep;
    const mY = Math.floor(wyMin / lod.majorStep) * lod.majorStep;

    // 1-4. Pre-baked offscreen static layer (grain + Z-1 silhouettes + LOD grid + dim crosshairs + strata lines/labels)
    const staticKey = `${cvs.width}x${cvs.height}:${dpr}:${txEff.toFixed(1)}:${tyEff.toFixed(1)}:${this.localVisor.vp.tx.toFixed(1)}:${this.localVisor.vp.ty.toFixed(1)}:${effK.toFixed(3)}:${cur.cluster}:${visibleNodes.length}:${graph.nodes.length}:${allClusters.length}`;
    if (!this.staticLayerCanvas || this.staticLayerCanvas.ownerDocument !== cvs.ownerDocument) {
      this.staticLayerCanvas = cvs.ownerDocument.createElement('canvas');
      this.staticLayerKey = '';
    }
    if (this.staticLayerKey !== staticKey) {
      if (
        this.staticLayerCanvas.width !== cvs.width ||
        this.staticLayerCanvas.height !== cvs.height
      ) {
        this.staticLayerCanvas.width = cvs.width;
        this.staticLayerCanvas.height = cvs.height;
      }
      const sctx = this.staticLayerCanvas.getContext('2d');
      if (sctx) {
        sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const pattern = this.getCachedGrainPattern(sctx, cvs.ownerDocument);
        if (pattern) {
          sctx.fillStyle = pattern;
          sctx.fillRect(0, 0, cssW, cssH);
        } else {
          sctx.fillStyle = '#060a0e';
          sctx.fillRect(0, 0, cssW, cssH);
        }

        // Z-1 parallax (0.36) neighbor cluster silhouettes (up to 3), uniformly scaled by zoom
        const partnerIds = [...getClusterBridgePartners(cur.cluster, graph.nodes, graph.edges)];
        for (const cl of allClusters) {
          if (partnerIds.length >= 3) break;
          if (cl.id !== cur.cluster && !partnerIds.includes(cl.id)) partnerIds.push(cl.id);
        }
        const z1Clusters = partnerIds.slice(0, 3);
        if (z1Clusters.length > 0) {
          const z1Inputs: Z1SilhouetteClusterInput[] = z1Clusters.map((cid) => ({
            id: cid,
            nodes: this.store
              .getClusterNodes(cid)
              .filter((n) => !this.store.getNodeMetrics(n.id).hiddenByFold),
          }));
          const z1Rects = computeZ1SilhouetteRects(
            z1Inputs,
            cssW,
            cssH,
            this.localVisor.vp.tx,
            this.localVisor.vp.ty,
            effK,
          );
          if (z1Rects.length > 0) {
            sctx.save();
            sctx.strokeStyle = 'rgba(130, 160, 178, 0.075)';
            sctx.fillStyle = 'rgba(130, 160, 178, 0.045)';
            sctx.lineWidth = 0.8;
            sctx.beginPath();
            for (const r of z1Rects) {
              sctx.rect(r.x, r.y, r.w, r.h);
            }
            sctx.fill();
            sctx.stroke();
            sctx.restore();
          }
        }

        // Fractal LOD sub-grid + major grid
        if (lod.frac > 0.06) {
          sctx.strokeStyle = `rgba(120, 150, 168, ${(lod.frac * 0.072).toFixed(3)})`;
          sctx.lineWidth = 0.65;
          const sX = Math.floor(wxMin / lod.subStep) * lod.subStep;
          const sY = Math.floor(wyMin / lod.subStep) * lod.subStep;
          sctx.beginPath();
          for (let wx = sX; wx <= wxMax; wx += lod.subStep) {
            if (Math.abs(wx % lod.majorStep) < 0.001) continue;
            const sx = Math.round(toSX(wx)) + 0.5;
            sctx.moveTo(sx, 15);
            sctx.lineTo(sx, cssH);
          }
          for (let wy = sY; wy <= wyMax; wy += lod.subStep) {
            if (Math.abs(wy % lod.majorStep) < 0.001) continue;
            const sy = Math.round(toSY(wy)) + 0.5;
            sctx.moveTo(16, sy);
            sctx.lineTo(cssW, sy);
          }
          sctx.stroke();
        }

        sctx.strokeStyle = 'rgba(130, 156, 174, 0.055)';
        sctx.lineWidth = 0.75;
        sctx.beginPath();
        for (let wx = mX; wx <= wxMax; wx += lod.majorStep) {
          const sx = Math.round(toSX(wx)) + 0.5;
          sctx.moveTo(sx, 15);
          sctx.lineTo(sx, cssH);
        }
        for (let wy = mY; wy <= wyMax; wy += lod.majorStep) {
          const sy = Math.round(toSY(wy)) + 0.5;
          sctx.moveTo(16, sy);
          sctx.lineTo(cssW, sy);
        }
        sctx.stroke();

        // Base dim crosshairs baked into static layer
        sctx.strokeStyle = 'rgba(170,192,206,0.20)';
        sctx.lineWidth = 0.85;
        sctx.beginPath();
        for (let wx = mX; wx <= wxMax; wx += lod.majorStep) {
          const sx = Math.round(toSX(wx));
          for (let wy = mY; wy <= wyMax; wy += lod.majorStep) {
            const sy = Math.round(toSY(wy));
            sctx.moveTo(sx - 3.5, sy + 0.5);
            sctx.lineTo(sx + 4.5, sy + 0.5);
            sctx.moveTo(sx + 0.5, sy - 3.5);
            sctx.lineTo(sx + 0.5, sy + 4.5);
          }
        }
        sctx.stroke();

        // Strata depth dashed lines & labels
        const strataMap = new Map<number, number>();
        for (const n of visibleNodes) {
          const d = metricsMap.get(n.id)!.depth;
          if (!strataMap.has(d)) strataMap.set(d, n.ly);
        }
        const strataNames = ['L0 // 起源层', 'L1 // 一级分化', 'L2 // 二级深潜', 'L3 // 三级推演'];
        sctx.save();
        sctx.setLineDash([3, 6]);
        for (const [d, wy] of strataMap.entries()) {
          const sy = Math.round(toSY(wy)) + 0.5;
          if (sy < 18 || sy > cssH - 12) continue;
          sctx.strokeStyle = 'rgba(150, 170, 184, 0.11)';
          sctx.lineWidth = 0.75;
          sctx.beginPath();
          sctx.moveTo(18, sy);
          sctx.lineTo(cssW - 8, sy);
          sctx.stroke();
          if (cssW >= 280) {
            sctx.fillStyle = 'rgba(150, 170, 184, 0.36)';
            sctx.font = '800 7px "JetBrains Mono", monospace';
            sctx.fillText(strataNames[d] ?? `L${d}`, 21, sy - 4);
          }
        }
        sctx.restore();
      }
      this.staticLayerKey = staticKey;
    }

    // Blit pre-baked static layer in 1 GPU drawImage call
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.staticLayerCanvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Dynamic illuminated crosshairs ONLY within local probe radius (~4-6 intersections)
    const probeSX = this.localVisor.pointer.insideLocal
      ? toSX(this.localVisor.pointer.wx)
      : toSX(this.localVisor.reticle.x);
    const probeSY = this.localVisor.pointer.insideLocal
      ? toSY(this.localVisor.pointer.wy)
      : toSY(this.localVisor.reticle.y);
    const litR = 110;
    const litR2 = litR * litR;
    const litWxMin = Math.floor(toWX(probeSX - litR) / lod.majorStep) * lod.majorStep;
    const litWxMax = toWX(probeSX + litR);
    const litWyMin = Math.floor(toWY(probeSY - litR) / lod.majorStep) * lod.majorStep;
    const litWyMax = toWY(probeSY + litR);
    ctx.strokeStyle = 'rgba(200,255,0,0.34)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    for (let wx = litWxMin; wx <= litWxMax; wx += lod.majorStep) {
      const sx = Math.round(toSX(wx));
      const ddx = sx - probeSX;
      for (let wy = litWyMin; wy <= litWyMax; wy += lod.majorStep) {
        const sy = Math.round(toSY(wy));
        const ddy = sy - probeSY;
        if (ddx * ddx + ddy * ddy <= litR2) {
          ctx.moveTo(sx - 3.5, sy + 0.5);
          ctx.lineTo(sx + 4.5, sy + 0.5);
          ctx.moveTo(sx + 0.5, sy - 3.5);
          ctx.lineTo(sx + 0.5, sy + 4.5);
        }
      }
    }
    ctx.stroke();

    // 5. Token-radius dot-matrix breathing field (skipped during session-switch burst or active pan/zoom so interaction stays locked at 60fps)
    if (nowMs >= this.switchCooldownUntil && !this.localVisor.isViewportMoving(nowMs)) {
      // Scale dot pitch with zoom and cap screen radius so high zoom (2x-2.8x) stays O(1) bounded instead of O(K^2) trig explosion
      const pitch = Math.max(8, Math.round(8 * Math.max(1, effK)));
      const minDistS = 18 * Math.min(1.2, effK);
      const minDistS2 = minDistS * minDistS;
      const waveFactor = (Math.PI * 2) / ((effK > 1.45 ? 14 : 22) * effK);
      const ephemTick = Math.floor(tSec * 7);
      for (let b = 0; b < this.dotBuckets.length; b++) {
        this.dotBuckets[b]!.length = 0;
      }

      let renderedDotNodes = 0;
      const maxDotNodes = 24;
      for (let nIdx = 0; nIdx < visibleNodes.length; nIdx++) {
        const n = visibleNodes[nIdx]!;
        const isAct = n.id === cur.id;
        if (!isAct && renderedDotNodes >= maxDotNodes) continue;
        const metrics = metricsMap.get(n.id)!;
        const sx = toSX(n.lx);
        const sy = toSY(n.ly);
        const worldRadius = metrics.ephemeral
          ? 54
          : Math.min(165, 74 + metrics.tokenEstimate * 0.23);
        const screenRadius = Math.min(220, worldRadius * effK);
        if (
          sx + screenRadius < 0 ||
          sx - screenRadius > cssW ||
          sy + screenRadius < 0 ||
          sy - screenRadius > cssH
        ) {
          continue;
        }
        renderedDotNodes += 1;

        const maxR2 = screenRadius * screenRadius;
        const invScreenR = 1 / screenRadius;
        const minGX = Math.max(18, Math.floor((sx - screenRadius) / pitch) * pitch);
        const maxGX = Math.min(cssW - 4, Math.ceil((sx + screenRadius) / pitch) * pitch);
        const minGY = Math.max(18, Math.floor((sy - screenRadius) / pitch) * pitch);
        const maxGY = Math.min(cssH - 4, Math.ceil((sy + screenRadius) / pitch) * pitch);
        const phase = isAct
          ? -tSec * 2.1
          : metrics.ephemeral
            ? tSec * 4.5 + nIdx
            : Math.sin(tSec * 1.15 + nIdx * 1.7) * 1.25;
        const th = metrics.ephemeral ? 0.86 : 0.7;
        const invOneMinusTh = 1 / (1 - th);

        for (let gy = minGY; gy <= maxGY; gy += pitch) {
          const ddy = gy - sy;
          const ddy2 = ddy * ddy;
          for (let gx = minGX; gx <= maxGX; gx += pitch) {
            const ddx = gx - sx;
            const d2 = ddx * ddx + ddy2;
            if (d2 > maxR2 || d2 < minDistS2) continue;
            const distS = Math.sqrt(d2);
            const wave = Math.cos(distS * waveFactor + phase);
            if (wave <= th) continue;
            if (
              metrics.ephemeral &&
              Math.sin(gx * 12.9898 + gy * 78.233 + ephemTick) < 0.25
            ) {
              continue;
            }
            const intensity = (wave - th) * invOneMinusTh * (1 - distS * invScreenR);
            const hi = intensity > 0.45;
            let bucketIdx: number;
            if (isAct) {
              bucketIdx = intensity > 0.55 ? 0 : hi ? 2 : 3;
            } else if (metrics.ephemeral) {
              bucketIdx = hi ? 6 : 7;
            } else if (n.isRoot) {
              bucketIdx = hi ? 2 : 3;
            } else {
              bucketIdx = hi ? 4 : 5;
            }
            const bucket = this.dotBuckets[bucketIdx]!;
            bucket.push(gx, gy, isAct && intensity > 0.6 ? 2 : 1.4);
          }
        }
      }

      for (let b = 0; b < this.dotBuckets.length; b++) {
        const pts = this.dotBuckets[b]!;
        if (pts.length === 0) continue;
        ctx.fillStyle = DOT_BUCKET_COLORS[b]!;
        ctx.beginPath();
        for (let i = 0; i < pts.length; i += 3) {
          ctx.rect(pts[i]!, pts[i + 1]!, pts[i + 2]!, 1.3);
        }
        ctx.fill();
      }
    }

    // 6. Wire signal photons (uses cached routed polylines — ZERO buildCVPolyline / obstacle allocations per frame!)
    let coordChecksum = 0;
    for (let i = 0; i < visibleNodes.length; i++) {
      const vn = visibleNodes[i]!;
      coordChecksum = (coordChecksum + Math.round(vn.lx) * 31 + Math.round(vn.ly) * 17) | 0;
    }
    const edgePolyKey = `${cur.cluster}:${visibleNodes.length}:${graph.edges.length}:${coordChecksum}`;
    if (edgePolyKey !== this.cachedEdgePolyKey) {
      this.cachedEdgePolyKey = edgePolyKey;
      const nodeById = new Map(visibleNodes.map((n) => [n.id, n]));
      const routedMap = routeClusterEdges(visibleNodes, graph.edges);
      const nextPolys: OpticalFieldEngine['cachedEdgePolys'] = [];
      for (const e of graph.edges) {
        if (e.cross || !visIds.has(e.from) || !visIds.has(e.to)) continue;
        const a = nodeById.get(e.from);
        const b = nodeById.get(e.to);
        if (!a || !b) continue;
        const pw = routedMap.get(`${e.from}\0${e.to}`);
        if (!pw) continue;
        const isSecondary = b.parent !== a.id && a.parent !== b.id;
        nextPolys.push({ from: e.from, to: e.to, isSecondary, pts: pw.pts });
      }
      this.cachedEdgePolys = nextPolys;
    }

    let renderedBgPhotonEdges = 0;
    for (let eIdx = 0; eIdx < this.cachedEdgePolys.length; eIdx++) {
      const ep = this.cachedEdgePolys[eIdx]!;
      const touchesCur = ep.from === cur.id || ep.to === cur.id;
      const spec = computeEdgePhotonSpec(effK, eIdx, touchesCur, renderedBgPhotonEdges);
      if (spec.count <= 0) continue;
      if (!touchesCur) renderedBgPhotonEdges += 1;

      const bDecay = metricsMap.get(ep.to)?.ephemeral ?? false;
      const speed = touchesCur ? 0.42 : 0.27;
      const halfSz = spec.size * 0.5;
      const baseAlpha = bDecay ? 0.55 : touchesCur ? 0.72 : ep.isSecondary ? 0.58 : 0.52;
      const finalAlpha = (baseAlpha * spec.alphaScale).toFixed(2);
      ctx.fillStyle = bDecay
        ? `rgba(255,51,75,${finalAlpha})`
        : touchesCur
          ? `rgba(200,255,0,${finalAlpha})`
          : ep.isSecondary
            ? `rgba(82,209,255,${finalAlpha})`
            : `rgba(44,230,168,${finalAlpha})`;
      for (let k = 0; k < spec.count; k++) {
        const prog = (tSec * speed + eIdx * 0.37 + k * 0.5) % 1;
        if (bDecay && Math.sin(tSec * 9 + eIdx) < -0.2) continue;
        const [wx, wy] = evalPolyline(ep.pts, prog);
        ctx.fillRect(toSX(wx) - halfSz, toSY(wy) - halfSz, spec.size, spec.size);
      }
    }

    // 7. Subtle cursor optical ring
    if (this.localVisor.pointer.insideLocal) {
      ctx.save();
      ctx.strokeStyle = 'rgba(200, 255, 0, 0.14)';
      ctx.lineWidth = 0.75;
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.arc(probeSX, probeSY, 24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawGlobalOpticField(nowMs: number): void {
    const cvs = this.globalSource.getCanvas();
    if (!cvs) return;
    const dim = this.syncHiDPI(cvs);
    if (!dim) return;
    const { cssW, cssH, dpr } = dim;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const tSec = nowMs * 0.001;
    const pattern = this.getCachedGrainPattern(ctx, cvs.ownerDocument);
    ctx.fillStyle = pattern ?? '#060a0e';
    ctx.fillRect(0, 0, cssW, cssH);

    const vp = this.globalSource.getViewport();
    const effK = vp.k;
    const toSX = (wx: number) => vp.tx + wx * effK;
    const toSY = (wy: number) => vp.ty + wy * effK;
    const wxMin = -vp.tx / effK;
    const wxMax = (cssW - vp.tx) / effK;
    const wyMin = -vp.ty / effK;
    const wyMax = (cssH - vp.ty) / effK;

    // 1. Fractal LOD grid
    const lod = computeFractalLOD(effK);
    const mX = Math.floor(wxMin / lod.majorStep) * lod.majorStep;
    const mY = Math.floor(wyMin / lod.majorStep) * lod.majorStep;
    ctx.strokeStyle = 'rgba(130, 156, 174, 0.055)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    for (let wx = mX; wx <= wxMax; wx += lod.majorStep) {
      const sx = Math.round(toSX(wx)) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, cssH);
    }
    for (let wy = mY; wy <= wyMax; wy += lod.majorStep) {
      const sy = Math.round(toSY(wy)) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(cssW, sy);
    }
    ctx.stroke();

    // 2. Constellation orbital guide rings
    if (this.globalSource.getTopologyMode() === 'constellation') {
      const ocx = toSX(1180);
      const ocy = toSY(820);
      ctx.save();
      ctx.setLineDash([4, 8]);
      ctx.strokeStyle = 'rgba(255, 136, 26, 0.14)';
      ctx.beginPath();
      ctx.arc(ocx, ocy, 330 * effK, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(150, 170, 184, 0.09)';
      ctx.beginPath();
      ctx.arc(ocx, ocy, 680 * effK, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ocx, ocy, 990 * effK, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Cross-sector bridge photons across global network
    const graph = this.store.getGraph();
    graph.edges.forEach((e, idx) => {
      if (!e.cross) return;
      const a = this.store.getNode(e.from);
      const b = this.store.getNode(e.to);
      if (!a || !b) return;
      const ca = this.store.getCluster(a.cluster);
      const cb = this.store.getCluster(b.cluster);
      if (!ca || !cb) return;
      const posA = this.globalSource.getClusterCenter(ca.id);
      const posB = this.globalSource.getClusterCenter(cb.id);
      const ax = ca.collapsed ? posA.cx : posA.cx + a.relGX;
      const ay = ca.collapsed ? posA.cy : posA.cy + a.relGY;
      const bx = cb.collapsed ? posB.cx : posB.cx + b.relGX;
      const by = cb.collapsed ? posB.cy : posB.cy + b.relGY;
      const prog = (tSec * 0.28 + idx * 0.19) % 1;
      const px = toSX(ax + (bx - ax) * prog);
      const py = toSY(ay + (by - ay) * prog);
      ctx.fillStyle = 'rgba(255, 136, 26, 0.85)';
      ctx.fillRect(px - 2, py - 2, 4, 4);
    });

    // 4. Sonar neural sweep shockwave ring
    const sweepStart = this.globalSource.getSweepStartTime();
    if (sweepStart > 0) {
      const elapsed = Math.max(0, nowMs - sweepStart);
      if (elapsed > 2200) {
        this.globalSource.clearSweepIfExpired(nowMs);
      } else {
        const curCl = this.store.getActiveNodeOrNull()?.cluster ?? this.store.getClusters()[0]?.id ?? '';
        const origin = this.globalSource.getClusterCenter(curCl);
        const ox = toSX(origin.cx);
        const oy = toSY(origin.cy);
        const radius = (elapsed / 2200) * Math.max(cssW, cssH) * 1.45;
        const alpha = Math.max(0, 1 - elapsed / 2200);
        ctx.save();
        ctx.strokeStyle = `rgba(200, 255, 0, ${(alpha * 0.72).toFixed(3)})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(ox, oy, radius, 0, Math.PI * 2);
        ctx.stroke();

        // Highlight bridged sectors swept by the wave crest
        for (const cl of this.store.getClusters()) {
          if (getClusterBridgePartners(cl.id, graph.nodes, graph.edges).size === 0) continue;
          const pos = this.globalSource.getClusterCenter(cl.id);
          const cx = toSX(pos.cx);
          const cy = toSY(pos.cy);
          const d = Math.hypot(cx - ox, cy - oy);
          const diff = Math.abs(d - radius);
          if (diff < 220 * effK) {
            const flashA = (1 - diff / (220 * effK)) * 0.65;
            const bw = (cl.collapsed ? COLLAPSED_CLUSTER_W + 8 : cl.w + 12) * effK;
            const bh = (cl.collapsed ? COLLAPSED_CLUSTER_H + 8 : cl.h + 12) * effK;
            ctx.strokeStyle = `rgba(200, 255, 0, ${flashA.toFixed(3)})`;
            ctx.lineWidth = 2.5;
            ctx.strokeRect(cx - bw * 0.5, cy - bh * 0.5, bw, bh);
          }
        }
        ctx.restore();
      }
    }
  }
}
