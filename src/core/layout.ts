import type { GraphEdge, GraphNode, SectorCluster } from '../contracts/graph.schema.js';
import type { MacroTopologyMode, ResponsiveTier } from '../contracts/bridge.schema.js';

export const SPINE_WIDTH_PX = 48;
export const SPINE_SNAP_THRESHOLD_PX = 150;
export const RIGHT_MIN_EXPANDED_PX = 225;
export const RIGHT_MAX_EXPANDED_PX = 860;
export const RIGHT_DEFAULT_WIDTH_PX = 496;
export const LEFT_MIN_WIDTH_PX = 176;
export const LEFT_MAX_WIDTH_PX = 360;
export const LEFT_DEFAULT_WIDTH_PX = 238;

export const COLLAPSED_CLUSTER_W = 236;
export const COLLAPSED_CLUSTER_H = 84;

export function resolveResponsiveTier(widthPx: number): ResponsiveTier {
  if (widthPx < 165) return 'spine';
  if (widthPx < 300) return 'xs';
  if (widthPx < 420) return 'sm';
  if (widthPx < 620) return 'md';
  return 'xl';
}

export function clampRightPaneWidth(rawWidth: number): number {
  if (rawWidth < SPINE_SNAP_THRESHOLD_PX) return SPINE_WIDTH_PX;
  return Math.max(RIGHT_MIN_EXPANDED_PX, Math.min(RIGHT_MAX_EXPANDED_PX, Math.round(rawWidth)));
}

export function clampLeftPaneWidth(rawWidth: number): number {
  return Math.max(LEFT_MIN_WIDTH_PX, Math.min(LEFT_MAX_WIDTH_PX, Math.round(rawWidth)));
}

export type Point2D = readonly [number, number];

export interface CVPolyline {
  readonly pts: readonly Point2D[];
  readonly p0: Point2D;
  readonly p1: Point2D;
  readonly pk: Point2D;
  readonly p2: Point2D;
  readonly p3: Point2D;
}

export function buildCVPolyline(
  ax: number,
  ay: number,
  ah: number,
  bx: number,
  by: number,
  bh: number,
): CVPolyline {
  const verticalSpan = Math.abs(by - ay);
  const minVerticalClear = (ah + bh) * 0.55;

  // Side-port routing for near-horizontal edges (e.g., manual sibling links)
  if (verticalSpan < minVerticalClear && Math.abs(bx - ax) > 40) {
    const right = bx >= ax;
    const hwA = ah >= 50 ? 69 : 63;
    const hwB = bh >= 50 ? 69 : 63;
    const x0 = right ? ax + hwA : ax - hwA;
    const y0 = ay;
    const x3 = right ? bx - hwB : bx + hwB;
    const y3 = by;
    const lead = right ? 12 : -12;
    const p0: Point2D = [x0, y0];
    const p1: Point2D = [x0 + lead, y0];
    const p3: Point2D = [x3, y3];
    const p2: Point2D = [x3 - lead, y3];
    const pk: Point2D = [(p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5];
    return { pts: [p0, p1, pk, p2, p3], p0, p1, pk, p2, p3 };
  }

  const down = by >= ay;
  const x0 = ax;
  const y0 = down ? ay + ah / 2 : ay - ah / 2;
  const x3 = bx;
  const y3 = down ? by - bh / 2 : by + bh / 2;
  const p0: Point2D = [x0, y0];
  const p1: Point2D = [x0, y0 + (down ? 14 : -14)];
  const p3: Point2D = [x3, y3];
  const p2: Point2D = [x3, y3 + (down ? -15 : 15)];
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const diag = Math.min(Math.abs(dx), Math.abs(dy) * 0.62);
  const pk: Point2D = [p1[0] + Math.sign(dx) * diag, p1[1] + Math.sign(dy) * diag];
  return { pts: [p0, p1, pk, p2, p3], p0, p1, pk, p2, p3 };
}

export function evalPolyline(pts: readonly Point2D[], t: number): Point2D {
  const first = pts[0];
  if (!first) return [0, 0];
  if (pts.length === 1) return first;

  let total = 0;
  const segs: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push(len);
    total += len;
  }
  if (total <= 0.001) return first;

  let target = Math.max(0, Math.min(1, t)) * total;
  for (let i = 0; i < segs.length; i++) {
    const segLen = segs[i] ?? 0;
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    if (target <= segLen || i === segs.length - 1) {
      const f = segLen > 0 ? target / segLen : 0;
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
    target -= segLen;
  }
  return pts[pts.length - 1] ?? first;
}

export interface FractalLOD {
  readonly majorStep: number;
  readonly subStep: number;
  readonly frac: number;
  readonly band: 'MACRO' | 'STD' | 'FINE' | 'MICRO';
}

export function computeFractalLOD(k: number): FractalLOD {
  const safeK = Math.max(0.1, k);
  const raw = 96 / safeK;
  const exp = Math.floor(Math.log2(Math.max(1, raw / 25)));
  const majorStep = Math.max(12.5, 25 * Math.pow(2, exp));
  const subStep = majorStep / 4;
  const pxMajor = majorStep * safeK;
  const frac = Math.max(0, Math.min(1, (pxMajor - 46) / 68));
  const band: FractalLOD['band'] =
    safeK < 0.6 ? 'MACRO' : safeK < 1.25 ? 'STD' : safeK < 2.0 ? 'FINE' : 'MICRO';
  return { majorStep, subStep, frac, band };
}

export const TREE_SLOT_W = 158;
export const TREE_LEVEL_H = 122;

export function findCleanLocalPosition(
  parent: Pick<GraphNode, 'lx' | 'ly' | 'cluster'>,
  clusterPeers: readonly Pick<GraphNode, 'lx' | 'ly'>[],
): readonly [number, number] {
  const candidates: readonly (readonly [number, number])[] = [
    [0, TREE_LEVEL_H],
    [TREE_SLOT_W, TREE_LEVEL_H],
    [-TREE_SLOT_W, TREE_LEVEL_H],
    [TREE_SLOT_W * 2, TREE_LEVEL_H],
    [-TREE_SLOT_W * 2, TREE_LEVEL_H],
    [Math.round(TREE_SLOT_W * 0.5), TREE_LEVEL_H * 2],
    [-Math.round(TREE_SLOT_W * 0.5), TREE_LEVEL_H * 2],
  ];
  for (const [ox, oy] of candidates) {
    const cx = Math.round(parent.lx + ox);
    const cy = Math.max(86, Math.round(parent.ly + oy));
    const collides = clusterPeers.some(
      (p) => Math.abs(p.lx - cx) < 146 && Math.abs(p.ly - cy) < 84,
    );
    if (!collides) return [cx, cy];
  }
  const idx = clusterPeers.length;
  const side = idx % 2 === 0 ? 1 : -1;
  const step = Math.ceil((idx + 1) / 2);
  return [Math.round(parent.lx + side * step * TREE_SLOT_W), Math.round(parent.ly + TREE_LEVEL_H)];
}

/**
 * Computes a collision-free symmetric tidy tree layout for a single sector cluster.
 * Every depth level sits on a crisp vertical tier (TREE_LEVEL_H) with generous sibling
 * separation (TREE_SLOT_W), unbounded in both X and Y so nodes never pile up or collide.
 */
export function computeTidyClusterLayout(
  clusterNodes: readonly Pick<GraphNode, 'id' | 'parent' | 'isRoot' | 'folded' | 'lx' | 'ly'>[],
  rootId: string,
): Map<string, { lx: number; ly: number }> {
  const result = new Map<string, { lx: number; ly: number }>();
  if (clusterNodes.length === 0) return result;

  const nodeMap = new Map(clusterNodes.map((n) => [n.id, n]));
  const root = nodeMap.get(rootId) ?? clusterNodes.find((n) => n.isRoot) ?? clusterNodes[0];
  if (!root) return result;

  const childrenByParent = new Map<string, string[]>();
  for (const n of clusterNodes) {
    if (n.id === root.id || !n.parent || !nodeMap.has(n.parent)) continue;
    const list = childrenByParent.get(n.parent) ?? [];
    list.push(n.id);
    childrenByParent.set(n.parent, list);
  }

  const widthCache = new Map<string, number>();
  const visiting = new Set<string>();

  const measureWidth = (id: string): number => {
    const cached = widthCache.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return TREE_SLOT_W;
    visiting.add(id);

    const node = nodeMap.get(id);
    const kids = node && !node.folded ? (childrenByParent.get(id) ?? []) : [];
    let w = TREE_SLOT_W;
    if (kids.length > 0) {
      w = kids.reduce((sum, cid) => sum + measureWidth(cid), 0);
    }
    widthCache.set(id, w);
    visiting.delete(id);
    return w;
  };

  const rootAnchorX = 204;
  const rootAnchorY = 112;
  measureWidth(root.id);

  const place = (id: string, centerX: number, depth: number, inheritedFolded: boolean): void => {
    if (result.has(id)) return;
    result.set(id, {
      lx: Math.round(centerX),
      ly: Math.round(rootAnchorY + depth * TREE_LEVEL_H),
    });
    const node = nodeMap.get(id);
    const kids = childrenByParent.get(id) ?? [];
    if (kids.length === 0) return;

    const isFolded = inheritedFolded || Boolean(node?.folded);
    if (isFolded) {
      // Keep folded descendants tucked neatly beneath their collapsed ancestor
      kids.forEach((cid, idx) => {
        const offset = (idx - (kids.length - 1) * 0.5) * TREE_SLOT_W;
        place(cid, centerX + offset, depth + 1, true);
      });
      return;
    }

    const totalW = widthCache.get(id) ?? kids.length * TREE_SLOT_W;
    let cursorX = centerX - totalW * 0.5;
    for (const cid of kids) {
      const cw = widthCache.get(cid) ?? TREE_SLOT_W;
      place(cid, cursorX + cw * 0.5, depth + 1, false);
      cursorX += cw;
    }
  };

  place(root.id, rootAnchorX, 0, false);

  // Place any detached nodes cleanly on an extra row below
  let detachedIdx = 0;
  let maxY = rootAnchorY;
  for (const pos of result.values()) {
    if (pos.ly > maxY) maxY = pos.ly;
  }
  for (const n of clusterNodes) {
    if (!result.has(n.id)) {
      result.set(n.id, {
        lx: Math.round(rootAnchorX + detachedIdx * TREE_SLOT_W),
        ly: Math.round(maxY + TREE_LEVEL_H),
      });
      detachedIdx += 1;
    }
  }

  return result;
}

export interface ClusterPositionTarget {
  readonly tx: number;
  readonly ty: number;
}

export function computeGlobalLayoutTargets(
  clusters: readonly SectorCluster[],
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  mode: MacroTopologyMode,
): Map<string, ClusterPositionTarget> {
  const targets = new Map<string, ClusterPositionTarget>();
  if (clusters.length === 0) return targets;

  const sorted = [...clusters].sort((a, b) => a.idx - b.idx);

  if (mode === 'matrix') {
    const cols = 6;
    const rows = Math.ceil(sorted.length / cols);
    const colW = new Array<number>(cols).fill(COLLAPSED_CLUSTER_W);
    const rowH = new Array<number>(rows).fill(COLLAPSED_CLUSTER_H);

    sorted.forEach((cl, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const w = cl.collapsed ? COLLAPSED_CLUSTER_W : cl.w;
      const h = cl.collapsed ? COLLAPSED_CLUSTER_H : cl.h + 24;
      if (w > (colW[c] ?? 0)) colW[c] = w;
      if (h > (rowH[r] ?? 0)) rowH[r] = h;
    });

    const gapX = 52;
    const gapY = 54;
    const colCenterX: number[] = [];
    let curX = 60;
    for (let c = 0; c < cols; c++) {
      const w = colW[c] ?? COLLAPSED_CLUSTER_W;
      colCenterX.push(curX + w * 0.5);
      curX += w + gapX;
    }

    const rowCenterY: number[] = [];
    let curY = 66;
    for (let r = 0; r < rows; r++) {
      const h = rowH[r] ?? COLLAPSED_CLUSTER_H;
      rowCenterY.push(curY + h * 0.5);
      curY += h + gapY;
    }

    sorted.forEach((cl, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      targets.set(cl.id, {
        tx: colCenterX[c] ?? 180,
        ty: rowCenterY[r] ?? 120,
      });
    });
    return targets;
  }

  // Gravitational Constellation mode: cross-bridged hubs in core + inner ring, satellites on dual outer rings
  const nodeClusterMap = new Map<string, string>(nodes.map((n) => [n.id, n.cluster]));
  const bridgedClusters = new Set<string>();
  for (const e of edges) {
    if (!e.cross) continue;
    const ca = nodeClusterMap.get(e.from);
    const cb = nodeClusterMap.get(e.to);
    if (ca) bridgedClusters.add(ca);
    if (cb) bridgedClusters.add(cb);
  }

  const hubs = sorted.filter((cl) => bridgedClusters.has(cl.id));
  const satellites = sorted.filter((cl) => !bridgedClusters.has(cl.id));
  const anyExpanded = sorted.some((cl) => !cl.collapsed);
  const scaleMul = anyExpanded ? 1.34 : 1.0;
  const centerX = 1180;
  const centerY = 820;

  hubs.forEach((cl, i) => {
    if (i === 0) {
      targets.set(cl.id, { tx: centerX, ty: centerY });
    } else {
      const ang = ((i - 1) / Math.max(1, hubs.length - 1)) * Math.PI * 2 - Math.PI * 0.5;
      targets.set(cl.id, {
        tx: centerX + Math.cos(ang) * 355 * scaleMul,
        ty: centerY + Math.sin(ang) * 295 * scaleMul,
      });
    }
  });

  const ring1Cnt = Math.min(11, satellites.length);
  satellites.forEach((cl, i) => {
    if (i < ring1Cnt) {
      const ang = (i / Math.max(1, ring1Cnt)) * Math.PI * 2 - Math.PI * 0.35;
      targets.set(cl.id, {
        tx: centerX + Math.cos(ang) * 710 * scaleMul,
        ty: centerY + Math.sin(ang) * 570 * scaleMul,
      });
    } else {
      const rem = satellites.length - ring1Cnt;
      const ang = ((i - ring1Cnt) / Math.max(1, rem)) * Math.PI * 2;
      targets.set(cl.id, {
        tx: centerX + Math.cos(ang) * 1030 * scaleMul,
        ty: centerY + Math.sin(ang) * 810 * scaleMul,
      });
    }
  });

  return targets;
}

export interface CameraFitResult {
  readonly k: number;
  readonly tx: number;
  readonly ty: number;
}

export function computeAutoFitCamera(
  visibleClusters: readonly SectorCluster[],
  targets: ReadonlyMap<string, ClusterPositionTarget>,
  viewportWidth: number,
  viewportHeight: number,
): CameraFitResult {
  if (visibleClusters.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return { k: 0.72, tx: 40, ty: 40 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const cl of visibleClusters) {
    const pos = targets.get(cl.id);
    if (!pos) continue;
    const hw = (cl.collapsed ? COLLAPSED_CLUSTER_W : cl.w) * 0.5 + 24;
    const hh = (cl.collapsed ? COLLAPSED_CLUSTER_H : cl.h + 26) * 0.5 + 24;
    if (pos.tx - hw < minX) minX = pos.tx - hw;
    if (pos.tx + hw > maxX) maxX = pos.tx + hw;
    if (pos.ty - hh < minY) minY = pos.ty - hh;
    if (pos.ty + hh > maxY) maxY = pos.ty + hh;
  }

  if (!Number.isFinite(minX)) {
    return { k: 0.72, tx: 40, ty: 40 };
  }

  const worldW = Math.max(400, maxX - minX);
  const worldH = Math.max(300, maxY - minY);
  const padTop = 52;
  const padBot = 48;
  const padSide = 36;
  const availW = Math.max(200, viewportWidth - padSide * 2);
  const availH = Math.max(200, viewportHeight - padTop - padBot);

  const k = Math.max(0.28, Math.min(1.05, Math.min(availW / worldW, availH / worldH)));
  const tx = padSide + (availW - worldW * k) * 0.5 - minX * k;
  const ty = padTop + (availH - worldH * k) * 0.5 - minY * k;
  return { k, tx, ty };
}
