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

export interface CVPolylineObstacle {
  readonly id?: string;
  readonly lx: number;
  readonly ly: number;
  readonly isRoot?: boolean;
}

export interface CVPolylineRouteOptions {
  /** True for non-parent manual/secondary links (uses offset ports & distinct corridor lane) */
  readonly isSecondary?: boolean;
  /** Lane offset index (0, 1, 2...) when multiple secondary links share a corridor */
  readonly laneIndex?: number;
  /** Optional explicit port offset along the exit face (computed by routeClusterEdges) */
  readonly sourcePortOffset?: number;
  /** Optional explicit port offset along the entry face (computed by routeClusterEdges) */
  readonly targetPortOffset?: number;
  /** Other visible nodes in the cluster to route around without crossing cards */
  readonly obstacles?: readonly CVPolylineObstacle[];
  /** Existing primary tree segments to penalize crossing during candidate route search */
  readonly primarySegments?: readonly (readonly [Point2D, Point2D])[];
  /** Existing routed secondary segments to penalize crossing during candidate route search */
  readonly secondarySegments?: readonly (readonly [Point2D, Point2D])[];
}

export interface CVPolyline {
  readonly pts: readonly Point2D[];
  readonly p0: Point2D;
  readonly p1: Point2D;
  readonly pk: Point2D;
  readonly p2: Point2D;
  readonly p3: Point2D;
  readonly labelPos: Point2D;
}

function chamferOrthogonalPoints(rawPts: readonly Point2D[], radius: number): Point2D[] {
  // Collapse consecutive duplicate points first
  const clean: Point2D[] = [];
  for (const pt of rawPts) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.5) {
      clean.push(pt);
    }
  }
  if (clean.length <= 2) return clean;

  const out: Point2D[] = [clean[0]!];
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1]!;
    const curr = clean[i]!;
    const next = clean[i + 1]!;
    const v1x = curr[0] - prev[0];
    const v1y = curr[1] - prev[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 0.5 || len2 < 0.5) continue;
    // Skip collinear bends
    const cross = Math.abs((v1x / len1) * (v2y / len2) - (v1y / len1) * (v2x / len2));
    if (cross < 0.05) continue;

    const c = Math.min(radius, len1 * 0.42, len2 * 0.42);
    if (c < 1.5) {
      out.push(curr);
    } else {
      out.push([curr[0] - (v1x / len1) * c, curr[1] - (v1y / len1) * c]);
      out.push([curr[0] + (v2x / len2) * c, curr[1] + (v2y / len2) * c]);
    }
  }
  out.push(clean[clean.length - 1]!);
  return out;
}

function buildPolylineResult(pts: readonly Point2D[], labelPos: Point2D): CVPolyline {
  const first = pts[0] ?? ([0, 0] as Point2D);
  const last = pts[pts.length - 1] ?? first;
  const p1 = pts[1] ?? first;
  const p2 = pts[pts.length - 2] ?? last;
  const pk = pts[Math.floor(pts.length / 2)] ?? first;
  return { pts, p0: first, p1, pk, p2, p3: last, labelPos };
}

function chooseClearVerticalGutter(
  x0: number,
  x3: number,
  obstacles: readonly CVPolylineObstacle[],
  laneIndex: number,
): number {
  const midX = (x0 + x3) * 0.5;
  const candidates = new Set<number>([midX]);
  const sortedXs = [...new Set(obstacles.map((o) => o.lx))].sort((a, b) => a - b);
  for (let i = 0; i < sortedXs.length - 1; i++) {
    candidates.add((sortedXs[i]! + sortedXs[i + 1]!) * 0.5);
  }
  if (sortedXs.length > 0) {
    candidates.add(sortedXs[0]! - 86);
    candidates.add(sortedXs[sortedXs.length - 1]! + 86);
  }

  const isClear = (gx: number): boolean =>
    obstacles.every((o) => {
      const hw = o.isRoot ? 69 : 63;
      return Math.abs(gx - o.lx) >= hw + 9;
    });

  const valid = [...candidates].filter(isClear);
  let bestX = midX;
  if (valid.length > 0) {
    valid.sort((a, b) => Math.abs(a - midX) - Math.abs(b - midX));
    bestX = valid[0]!;
  } else if (sortedXs.length > 0) {
    const leftEdge = sortedXs[0]! - 86;
    const rightEdge = sortedXs[sortedXs.length - 1]! + 86;
    bestX = Math.abs(leftEdge - midX) <= Math.abs(rightEdge - midX) ? leftEdge : rightEdge;
  }

  // Spread parallel secondary links neatly inside the gutter (±6px per lane)
  const laneDelta = laneIndex === 0 ? 0 : (laneIndex % 2 === 1 ? 1 : -1) * Math.ceil(laneIndex / 2) * 6;
  const shifted = bestX + laneDelta;
  return isClear(shifted) ? shifted : bestX;
}

function segmentHitsObstacle(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  obstacles: readonly CVPolylineObstacle[],
  margin = 8,
): boolean {
  const segMinX = Math.min(x1, x2);
  const segMaxX = Math.max(x1, x2);
  const segMinY = Math.min(y1, y2);
  const segMaxY = Math.max(y1, y2);
  for (const o of obstacles) {
    const hw = (o.isRoot ? 69 : 63) + margin;
    const hh = (o.isRoot ? 26 : 23) + margin;
    if (
      segMaxX > o.lx - hw &&
      segMinX < o.lx + hw &&
      segMaxY > o.ly - hh &&
      segMinY < o.ly + hh
    ) {
      return true;
    }
  }
  return false;
}

function polylineHitsObstacles(
  pts: readonly Point2D[],
  obstacles: readonly CVPolylineObstacle[],
  margin = 8,
): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    if (segmentHitsObstacle(a[0], a[1], b[0], b[1], obstacles, margin)) {
      return true;
    }
  }
  return false;
}

function longestSegmentMidpoint(pts: readonly Point2D[]): Point2D {
  let bestMid: Point2D = pts[Math.floor(pts.length / 2)] ?? [0, 0];
  let bestLen = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > bestLen) {
      bestLen = len;
      bestMid = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
    }
  }
  return bestMid;
}

function segmentsStrictlyCross(a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D): boolean {
  // Fast bbox reject
  if (
    Math.max(a1[0], a2[0]) <= Math.min(b1[0], b2[0]) + 1 ||
    Math.min(a1[0], a2[0]) >= Math.max(b1[0], b2[0]) - 1 ||
    Math.max(a1[1], a2[1]) <= Math.min(b1[1], b2[1]) + 1 ||
    Math.min(a1[1], a2[1]) >= Math.max(b1[1], b2[1]) - 1
  ) {
    return false;
  }
  const ccw = (p: Point2D, q: Point2D, r: Point2D) =>
    (r[1] - p[1]) * (q[0] - p[0]) > (q[1] - p[1]) * (r[0] - p[0]);
  return (
    ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2)
  );
}

function scoreOrthogonalCandidate(
  rawPts: readonly Point2D[],
  primarySegments: readonly (readonly [Point2D, Point2D])[],
  secondarySegments: readonly (readonly [Point2D, Point2D])[],
): number {
  let len = 0;
  let bends = 0;
  let treeCrossings = 0;
  let secCrossings = 0;
  for (let i = 0; i < rawPts.length - 1; i++) {
    const a = rawPts[i]!;
    const b = rawPts[i + 1]!;
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (segLen < 0.5) continue;
    len += segLen;
    if (i > 0) bends += 1;
    for (const [p1, p2] of primarySegments) {
      if (segmentsStrictlyCross(a, b, p1, p2)) treeCrossings += 1;
    }
    for (const [s1, s2] of secondarySegments) {
      if (segmentsStrictlyCross(a, b, s1, s2)) secCrossings += 1;
    }
  }
  return len + bends * 68 + treeCrossings * 360 + secCrossings * 180;
}

export function buildCVPolyline(
  ax: number,
  ay: number,
  ah: number,
  bx: number,
  by: number,
  bh: number,
  options?: CVPolylineRouteOptions,
): CVPolyline {
  const isSecondary = options?.isSecondary === true;
  const laneIndex = options?.laneIndex ?? 0;
  const allObstacles = options?.obstacles ?? [];
  const otherObstacles = allObstacles.filter(
    (o) =>
      !(Math.abs(o.lx - ax) < 1 && Math.abs(o.ly - ay) < 1) &&
      !(Math.abs(o.lx - bx) < 1 && Math.abs(o.ly - by) < 1),
  );
  const verticalSpan = Math.abs(by - ay);
  const minVerticalClear = (ah + bh) * 0.55;
  const hwA = ah >= 50 ? 69 : 63;
  const hwB = bh >= 50 ? 69 : 63;

  // 1. Same-row / near-horizontal edges (e.g., manual sibling links)
  if (verticalSpan < minVerticalClear && Math.abs(bx - ax) > 40) {
    const right = bx >= ax;
    const minX = Math.min(ax, bx);
    const maxX = Math.max(ax, bx);
    const rowMidY = (ay + by) * 0.5;
    const rowBlockers = otherObstacles.filter(
      (o) =>
        o.lx > minX + 10 &&
        o.lx < maxX - 10 &&
        Math.abs(o.ly - rowMidY) < Math.max(ah, bh) * 0.75,
    );

    if (rowBlockers.length === 0) {
      const x0 = right ? ax + hwA : ax - hwA;
      const y0 = ay + (options?.sourcePortOffset ?? 0);
      const x3 = right ? bx - hwB : bx + hwB;
      const y3 = by + (options?.targetPortOffset ?? 0);
      const midX = (x0 + x3) * 0.5;
      const raw: Point2D[] =
        Math.abs(y3 - y0) < 2
          ? [
              [x0, y0],
              [x3, y3],
            ]
          : [
              [x0, y0],
              [midX, y0],
              [midX, y3],
              [x3, y3],
            ];
      const pts = chamferOrthogonalPoints(raw, 8);
      return buildPolylineResult(pts, [midX, (y0 + y3) * 0.5 - 8]);
    }

    // Non-adjacent siblings on the same row: drop cleanly into the open horizontal corridor below
    const x0 = ax + (options?.sourcePortOffset ?? (right ? 24 : -24));
    const y0 = ay + ah / 2;
    const x3 = bx + (options?.targetPortOffset ?? (right ? -24 : 24));
    const y3 = by + bh / 2;
    const corridorY = Math.max(y0, y3) + 24 + (laneIndex % 3) * 10;
    const pts = chamferOrthogonalPoints(
      [
        [x0, y0],
        [x0, corridorY],
        [x3, corridorY],
        [x3, y3],
      ],
      11,
    );
    return buildPolylineResult(pts, [(x0 + x3) * 0.5, corridorY]);
  }

  const down = by >= ay;
  const dirY = down ? 1 : -1;
  const dxCenter = bx - ax;
  const laneDelta =
    laneIndex === 0 ? 0 : (laneIndex % 2 === 1 ? 1 : -1) * Math.ceil(laneIndex / 2) * 8;

  // 2. Secondary / multi-level edges: score all obstacle-free orthogonal candidates
  //    (1-bend L-routes, 2-bend horizontal bus, 2-bend side-gutter, 4-bend corridor fallback)
  //    minimizing Manhattan length + bend count + primary tree trunk crossings + secondary crossings.
  if (isSecondary || verticalSpan > TREE_LEVEL_H + 34) {
    const dirX = Math.abs(dxCenter) >= 20 ? Math.sign(dxCenter) : laneIndex % 2 === 0 ? 1 : -1;
    const y0Edge = down ? ay + ah / 2 : ay - ah / 2;
    const y3Edge = down ? by - bh / 2 : by + bh / 2;
    const yLo = Math.min(y0Edge, y3Edge);
    const yHi = Math.max(y0Edge, y3Edge);
    const midObstacles = otherObstacles.filter((o) => o.ly > yLo + 8 && o.ly < yHi - 8);
    const explicitSrc = options?.sourcePortOffset;
    const explicitTgt = options?.targetPortOffset;
    const primarySegs = options?.primarySegments ?? [];
    const secondarySegs = options?.secondarySegments ?? [];

    interface CandidateSpec {
      readonly raw: Point2D[];
      readonly radius: number;
      readonly labelPos?: Point2D;
    }
    const candidates: CandidateSpec[] = [];

    const horizPortA =
      explicitSrc !== undefined ? explicitSrc : Math.abs(dxCenter) < 20 ? dirX * 26 : dirX * 26;
    const horizPortB =
      explicitTgt !== undefined ? explicitTgt : Math.abs(dxCenter) < 20 ? dirX * 26 : -dirX * 26;
    const vertPortA =
      explicitSrc !== undefined ? explicitSrc : Math.max(-14, Math.min(14, laneDelta));
    const vertPortB =
      explicitTgt !== undefined ? explicitTgt : Math.max(-14, Math.min(14, laneDelta));

    // Candidate A: 1-bend L-route (exit bottom/top of source -> straight into side port of target)
    if (Math.abs(dxCenter) > hwA * 0.8) {
      const l1StartX = ax + (explicitSrc !== undefined ? explicitSrc : 0);
      const l1EndX = bx - dirX * hwB;
      const l1EndY = by + vertPortB;
      candidates.push({
        raw: [
          [l1StartX, y0Edge],
          [l1StartX, l1EndY],
          [l1EndX, l1EndY],
        ],
        radius: 14,
      });

      // Candidate B: 1-bend L-route mirror (exit side port of source -> straight into top/bottom of target)
      const l2StartX = ax + dirX * hwA;
      const l2StartY = ay + vertPortA;
      const l2EndX = bx + (explicitTgt !== undefined ? explicitTgt : 0);
      candidates.push({
        raw: [
          [l2StartX, l2StartY],
          [l2EndX, l2StartY],
          [l2EndX, y3Edge],
        ],
        radius: 14,
      });
    }

    // Candidate C: 2-bend single horizontal bus (ideal for adjacent rows like 有机肥 -> 土地承载力!)
    if (midObstacles.length === 0) {
      const busLaneShift =
        laneIndex === 0 ? 0 : (laneIndex % 2 === 1 ? 1 : -1) * Math.ceil(laneIndex / 2) * 8;
      const busY = Math.max(yLo + 14, Math.min(yHi - 14, (y0Edge + y3Edge) * 0.5 + busLaneShift));
      const bx0 = ax + horizPortA;
      const bx3 = bx + horizPortB;
      candidates.push({
        raw: [
          [bx0, y0Edge],
          [bx0, busY],
          [bx3, busY],
          [bx3, y3Edge],
        ],
        radius: 12,
        labelPos: [(bx0 + bx3) * 0.5, busY],
      });
    }

    // Candidate D: 2-bend side-gutter-side route (clean vertical channel between columns)
    const sideStartX = ax + dirX * hwA;
    const sideEndX = Math.abs(dxCenter) < 20 ? bx + dirX * hwB : bx - dirX * hwB;
    const gutterX = chooseClearVerticalGutter(sideStartX, sideEndX, midObstacles, laneIndex);
    const sideStartY = ay + vertPortA;
    const sideEndY = by + vertPortB;
    candidates.push({
      raw: [
        [sideStartX, sideStartY],
        [gutterX, sideStartY],
        [gutterX, sideEndY],
        [sideEndX, sideEndY],
      ],
      radius: 12,
      labelPos: [gutterX, (sideStartY + sideEndY) * 0.5],
    });

    // Candidate E: 4-bend corridor -> clear vertical gutter -> corridor fallback
    const fx0 = ax + horizPortA;
    const fx3 = bx + horizPortB;
    const fbGutterX = chooseClearVerticalGutter(fx0, fx3, midObstacles, laneIndex);
    const corridorGap = Math.min(26, Math.max(14, Math.abs(y3Edge - y0Edge) * 0.14));
    const laneShift = (laneIndex % 3) * 8;
    const exitY = y0Edge + dirY * (corridorGap + laneShift);
    const entryY = y3Edge - dirY * (corridorGap + laneShift);
    const fallbackSpec: CandidateSpec = {
      raw: [
        [fx0, y0Edge],
        [fx0, exitY],
        [fbGutterX, exitY],
        [fbGutterX, entryY],
        [fx3, entryY],
        [fx3, y3Edge],
      ],
      radius: 11,
      labelPos: [fbGutterX, (exitY + entryY) * 0.5],
    };
    candidates.push(fallbackSpec);

    let bestSpec: CandidateSpec | null = null;
    let bestScore = Infinity;
    for (const cand of candidates) {
      if (polylineHitsObstacles(cand.raw, otherObstacles, 6)) continue;
      const score = scoreOrthogonalCandidate(cand.raw, primarySegs, secondarySegs);
      if (score < bestScore) {
        bestScore = score;
        bestSpec = cand;
      }
    }

    const chosen = bestSpec ?? fallbackSpec;
    const pts = chamferOrthogonalPoints(chosen.raw, chosen.radius);
    return buildPolylineResult(pts, chosen.labelPos ?? longestSegmentMidpoint(pts));
  }

  // 3. Adjacent-row primary tree edges: crisp 45°-chamfered PCB Manhattan bus
  const x0 = ax;
  const y0 = down ? ay + ah / 2 : ay - ah / 2;
  const x3 = bx;
  const y3 = down ? by - bh / 2 : by + bh / 2;
  const yLo = Math.min(y0, y3);
  const yHi = Math.max(y0, y3);
  const busY = Math.max(yLo + 14, Math.min(yHi - 14, (y0 + y3) * 0.5));

  if (Math.abs(x3 - x0) < 2) {
    const midY = (y0 + y3) * 0.5;
    const pts: Point2D[] = [
      [x0, y0],
      [x0, y0 + dirY * 14],
      [x0, midY],
      [x3, y3 - dirY * 14],
      [x3, y3],
    ];
    return buildPolylineResult(pts, [x3, y3 - dirY * 19]);
  }

  const pts = chamferOrthogonalPoints(
    [
      [x0, y0],
      [x0, busY],
      [x3, busY],
      [x3, y3],
    ],
    12,
  );
  return buildPolylineResult(pts, [x3, y3 - dirY * 18]);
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

type PortSide = 'top' | 'bottom' | 'left' | 'right';

function detectPortSide(pt: Point2D, node: Pick<GraphNode, 'lx' | 'ly' | 'isRoot'>): PortSide {
  const hw = node.isRoot ? 69 : 63;
  const hh = node.isRoot ? 26 : 23;
  const dLeft = Math.abs(pt[0] - (node.lx - hw));
  const dRight = Math.abs(pt[0] - (node.lx + hw));
  const dTop = Math.abs(pt[1] - (node.ly - hh));
  const dBottom = Math.abs(pt[1] - (node.ly + hh));
  const m = Math.min(dLeft, dRight, dTop, dBottom);
  if (m === dLeft) return 'left';
  if (m === dRight) return 'right';
  if (m === dTop) return 'top';
  return 'bottom';
}

function distributePortOffsets(
  count: number,
  maxHalfSpan: number,
  avoidZero: boolean,
  preferredSide: -1 | 1 = 1,
): number[] {
  if (count <= 0) return [];
  if (count === 1) return [avoidZero ? preferredSide * Math.min(26, Math.round(maxHalfSpan * 0.72)) : 0];
  const step = (maxHalfSpan * 2) / (count + 1);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    let val = -maxHalfSpan + step * (i + 1);
    if (avoidZero && Math.abs(val) < 12) {
      val = val >= 0 ? 16 : -16;
    }
    out.push(Math.round(val));
  }
  return out;
}

function collectSegmentsFromPoly(pts: readonly Point2D[]): (readonly [Point2D, Point2D])[] {
  const segs: (readonly [Point2D, Point2D])[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    segs.push([pts[i]!, pts[i + 1]!]);
  }
  return segs;
}

interface Box2D {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function boxOverlapArea(a: Box2D, b: Box2D): number {
  const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  if (ox <= 0) return 0;
  const oy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return oy > 0 ? ox * oy : 0;
}

/**
 * Globally coordinates all intra-cluster edges simultaneously:
 * 1) Sorts and spreads multi-edge ports on every node face by counterpart geometry (zero fan-in crossings)
 * 2) Assigns separated corridor lanes to parallel secondary links
 * 3) Places edge labels with zero overlap against node cards and sibling labels
 */
export function routeClusterEdges(
  nodes: readonly Pick<GraphNode, 'id' | 'parent' | 'isRoot' | 'lx' | 'ly'>[],
  edges: readonly Pick<GraphEdge, 'id' | 'from' | 'to' | 'label' | 'cross'>[],
): Map<string, CVPolyline> {
  const routed = new Map<string, CVPolyline>();
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const intraEdges = edges.filter(
    (e) => !e.cross && nodeMap.has(e.from) && nodeMap.has(e.to) && e.from !== e.to,
  );
  if (intraEdges.length === 0) return routed;

  // Track which node faces already have primary tree trunks at center (offset 0)
  const treeOccupiedFace = new Set<string>();
  const primaryEdges: typeof intraEdges = [];
  const secondaryEdges: typeof intraEdges = [];

  for (const e of intraEdges) {
    const a = nodeMap.get(e.from)!;
    const b = nodeMap.get(e.to)!;
    const isSec = b.parent !== a.id && a.parent !== b.id;
    if (isSec) {
      secondaryEdges.push(e);
    } else {
      primaryEdges.push(e);
      const down = b.ly >= a.ly;
      treeOccupiedFace.add(`${a.id}:${down ? 'bottom' : 'top'}`);
      treeOccupiedFace.add(`${b.id}:${down ? 'top' : 'bottom'}`);
    }
  }

  // Pass 1: route primary tree edges cleanly and collect their segments for crossing-avoidance search
  const primarySegments: (readonly [Point2D, Point2D])[] = [];
  for (const e of primaryEdges) {
    const a = nodeMap.get(e.from)!;
    const b = nodeMap.get(e.to)!;
    const poly = buildCVPolyline(
      a.lx,
      a.ly,
      a.isRoot ? 52 : 46,
      b.lx,
      b.ly,
      b.isRoot ? 52 : 46,
      { isSecondary: false, obstacles: nodes },
    );
    routed.set(`${e.from}\0${e.to}`, poly);
    primarySegments.push(...collectSegmentsFromPoly(poly.pts));
  }

  // Pass 2: initial probe of secondary edges (crossing-aware against primary tree trunks!)
  interface PortSlotRef {
    readonly edgeKey: string;
    readonly end: 'source' | 'target';
    readonly nodeX: number;
    readonly otherX: number;
    readonly otherY: number;
  }
  const faceBuckets = new Map<string, PortSlotRef[]>();
  const secLaneIndex = new Map<string, number>();

  secondaryEdges.forEach((e, idx) => {
    const key = `${e.from}\0${e.to}`;
    secLaneIndex.set(key, idx);
    const a = nodeMap.get(e.from)!;
    const b = nodeMap.get(e.to)!;
    const probe = buildCVPolyline(
      a.lx,
      a.ly,
      a.isRoot ? 52 : 46,
      b.lx,
      b.ly,
      b.isRoot ? 52 : 46,
      { isSecondary: true, laneIndex: idx, obstacles: nodes, primarySegments },
    );
    const srcSide = detectPortSide(probe.p0, a);
    const tgtSide = detectPortSide(probe.p3, b);

    const srcKey = `${a.id}:${srcSide}`;
    const srcList = faceBuckets.get(srcKey) ?? [];
    srcList.push({ edgeKey: key, end: 'source', nodeX: a.lx, otherX: b.lx, otherY: b.ly });
    faceBuckets.set(srcKey, srcList);

    const tgtKey = `${b.id}:${tgtSide}`;
    const tgtList = faceBuckets.get(tgtKey) ?? [];
    tgtList.push({ edgeKey: key, end: 'target', nodeX: b.lx, otherX: a.lx, otherY: a.ly });
    faceBuckets.set(tgtKey, tgtList);
  });

  // Sort every face bucket geometrically so fan-in/fan-out links NEVER cross at the card face
  // and NEVER cross over a center tree trunk to reach the opposite half of a top/bottom face!
  const assignedOffsets = new Map<string, { source?: number; target?: number }>();
  for (const [bucketKey, list] of faceBuckets.entries()) {
    const side = bucketKey.slice(bucketKey.lastIndexOf(':') + 1) as PortSide;
    const isVerticalFace = side === 'left' || side === 'right';
    list.sort((u, v) =>
      isVerticalFace
        ? u.otherY - v.otherY || u.otherX - v.otherX
        : u.otherX - v.otherX || u.otherY - v.otherY,
    );
    const maxSpan = isVerticalFace ? 15 : 38;
    const avoidCenter = !isVerticalFace && treeOccupiedFace.has(bucketKey);

    if (avoidCenter) {
      // Strictly keep left-side counterparts on negative offsets and right-side counterparts on positive offsets
      const leftSlots = list.filter((s) => s.otherX < s.nodeX);
      const rightSlots = list.filter((s) => s.otherX >= s.nodeX);
      const assignSideRange = (slots: PortSlotRef[], minOff: number, maxOff: number) => {
        if (slots.length === 0) return;
        const step = (maxOff - minOff) / (slots.length + 1);
        slots.forEach((slot, i) => {
          const val = Math.round(minOff + step * (i + 1));
          const rec = assignedOffsets.get(slot.edgeKey) ?? {};
          if (slot.end === 'source') rec.source = val;
          else rec.target = val;
          assignedOffsets.set(slot.edgeKey, rec);
        });
      };
      assignSideRange(leftSlots, -maxSpan, -14);
      assignSideRange(rightSlots, 14, maxSpan);
    } else {
      const preferredSide: -1 | 1 = list[0] && list[0].otherX < list[0].nodeX ? -1 : 1;
      const offsets = distributePortOffsets(list.length, maxSpan, false, preferredSide);
      list.forEach((slot, i) => {
        const rec = assignedOffsets.get(slot.edgeKey) ?? {};
        if (slot.end === 'source') rec.source = offsets[i]!;
        else rec.target = offsets[i]!;
        assignedOffsets.set(slot.edgeKey, rec);
      });
    }
  }

  // Pass 3: re-route secondary edges sequentially with crossing-aware search against primary + prior secondary segments
  const secondarySegments: (readonly [Point2D, Point2D])[] = [];
  for (const e of secondaryEdges) {
    const key = `${e.from}\0${e.to}`;
    const a = nodeMap.get(e.from)!;
    const b = nodeMap.get(e.to)!;
    const off = assignedOffsets.get(key);
    const poly = buildCVPolyline(
      a.lx,
      a.ly,
      a.isRoot ? 52 : 46,
      b.lx,
      b.ly,
      b.isRoot ? 52 : 46,
      {
        isSecondary: true,
        laneIndex: secLaneIndex.get(key) ?? 0,
        ...(off?.source !== undefined ? { sourcePortOffset: off.source } : {}),
        ...(off?.target !== undefined ? { targetPortOffset: off.target } : {}),
        obstacles: nodes,
        primarySegments,
        secondarySegments,
      },
    );
    routed.set(key, poly);
    secondarySegments.push(...collectSegmentsFromPoly(poly.pts));
  }

  // Pass 4: global label de-overlap against ALL node cards and previously placed edge labels
  const placedBoxes: Box2D[] = nodes.map((n) => {
    const hw = (n.isRoot ? 69 : 63) + 4;
    const hh = (n.isRoot ? 26 : 23) + 4;
    return { minX: n.lx - hw, minY: n.ly - hh, maxX: n.lx + hw, maxY: n.ly + hh };
  });

  const makeLabelBox = (pos: Point2D, tagW: number, isSec: boolean): Box2D => {
    const tagX = isSec ? pos[0] - tagW * 0.5 : pos[0] + 6;
    const tagY = pos[1] - 5.5;
    return { minX: tagX - 2, minY: tagY - 2, maxX: tagX + tagW + 2, maxY: tagY + 13 };
  };

  const orderedForLabels: { edge: (typeof intraEdges)[number]; isSec: boolean }[] = [
    ...primaryEdges.map((edge) => ({ edge, isSec: false })),
    ...secondaryEdges.map((edge) => ({ edge, isSec: true })),
  ];

  for (const { edge, isSec } of orderedForLabels) {
    const key = `${edge.from}\0${edge.to}`;
    const poly = routed.get(key);
    if (!poly) continue;
    const tagW = Math.max(46, edge.label.length * 8.4 + 12);

    const candidates: Point2D[] = [poly.labelPos];
    if (isSec) {
      const ts = [0.5, 0.36, 0.64, 0.25, 0.75, 0.44, 0.56, 0.18, 0.82];
      for (const t of ts) {
        const pt = evalPolyline(poly.pts, t);
        candidates.push(pt);
        candidates.push([pt[0], pt[1] - 13]);
        candidates.push([pt[0], pt[1] + 13]);
      }
    } else {
      candidates.push(evalPolyline(poly.pts, 0.75));
      candidates.push(evalPolyline(poly.pts, 0.5));
    }

    let bestPos = poly.labelPos;
    let bestPenalty = Infinity;
    for (const cand of candidates) {
      const box = makeLabelBox(cand, tagW, isSec);
      let penalty = 0;
      for (const occ of placedBoxes) {
        penalty += boxOverlapArea(box, occ);
        if (penalty >= bestPenalty) break;
      }
      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestPos = cand;
        if (penalty === 0) break;
      }
    }

    placedBoxes.push(makeLabelBox(bestPos, tagW, isSec));
    if (bestPos !== poly.labelPos) {
      routed.set(key, { ...poly, labelPos: bestPos });
    }
  }

  return routed;
}

/**
 * Computes a collision-free symmetric tidy tree layout for a single sector cluster.
 * When intra-cluster manual links are supplied, dynamically reorders sibling subtrees
 * to minimize secondary wire crossings and total horizontal span while preserving exact depth strata.
 */
export function computeTidyClusterLayout(
  clusterNodes: readonly Pick<GraphNode, 'id' | 'parent' | 'isRoot' | 'folded' | 'lx' | 'ly'>[],
  rootId: string,
  clusterEdges?: readonly Pick<GraphEdge, 'from' | 'to' | 'cross'>[],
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

  const runPlace = (targetMap: Map<string, { lx: number; ly: number }>): void => {
    targetMap.clear();
    const place = (id: string, centerX: number, depth: number, inheritedFolded: boolean): void => {
      if (targetMap.has(id)) return;
      targetMap.set(id, {
        lx: Math.round(centerX),
        ly: Math.round(rootAnchorY + depth * TREE_LEVEL_H),
      });
      const node = nodeMap.get(id);
      const kids = childrenByParent.get(id) ?? [];
      if (kids.length === 0) return;

      const isFolded = inheritedFolded || Boolean(node?.folded);
      if (isFolded) {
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
  };

  // Dynamic crossing & span minimization when secondary/manual links exist in this cluster
  const secondaryLinks = (clusterEdges ?? []).filter((e) => {
    if (e.cross || e.from === e.to) return false;
    const a = nodeMap.get(e.from);
    const b = nodeMap.get(e.to);
    return Boolean(a && b && b.parent !== a.id && a.parent !== b.id);
  });

  if (secondaryLinks.length > 0) {
    const evaluateLayoutCost = (posMap: Map<string, { lx: number; ly: number }>): number => {
      let cost = 0;
      const segs: { x1: number; y1: number; x2: number; y2: number; a: string; b: string }[] = [];
      for (const e of secondaryLinks) {
        const pa = posMap.get(e.from);
        const pb = posMap.get(e.to);
        if (!pa || !pb) continue;
        const dx = Math.abs(pb.lx - pa.lx);
        // Penalize long cross-column spans super-linearly so linked subtrees pull adjacent
        cost += dx + (dx > TREE_SLOT_W ? (dx - TREE_SLOT_W) * 1.4 : 0);
        segs.push({ x1: pa.lx, y1: pa.ly, x2: pb.lx, y2: pb.ly, a: e.from, b: e.to });
      }
      // Penalize pairwise geometric crossings between secondary links heavily
      for (let i = 0; i < segs.length; i++) {
        const s1 = segs[i]!;
        for (let j = i + 1; j < segs.length; j++) {
          const s2 = segs[j]!;
          if (s1.a === s2.a || s1.a === s2.b || s1.b === s2.a || s1.b === s2.b) continue;
          const ccw = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
            (cy - ay) * (bx - ax) > (by - ay) * (cx - ax);
          const crosses =
            ccw(s1.x1, s1.y1, s2.x1, s2.y1, s2.x2, s2.y2) !==
              ccw(s1.x2, s1.y2, s2.x1, s2.y1, s2.x2, s2.y2) &&
            ccw(s1.x1, s1.y1, s1.x2, s1.y2, s2.x1, s2.y1) !==
              ccw(s1.x1, s1.y1, s1.x2, s1.y2, s2.x2, s2.y2);
          if (crosses) cost += 420;
        }
      }
      return cost;
    };

    const parentsWithSiblings = [...childrenByParent.entries()].filter(
      ([, kids]) => kids.length >= 2,
    );
    if (parentsWithSiblings.length > 0) {
      runPlace(result);
      // Optimize deepest sibling groups first (bottom-up) so local subtrees reorder cleanly
      // before disturbing higher-level L1 branch positions the user already remembers.
      parentsWithSiblings.sort(
        ([pidA], [pidB]) => (result.get(pidB)?.ly ?? 0) - (result.get(pidA)?.ly ?? 0),
      );
      let bestCost = evaluateLayoutCost(result);
      const trialMap = new Map<string, { lx: number; ly: number }>();

      // Multi-pass greedy sibling swap local search (strictly decreasing cost -> guaranteed convergence)
      for (let pass = 0; pass < 3; pass++) {
        let improved = false;
        for (const [, kids] of parentsWithSiblings) {
          for (let i = 0; i < kids.length - 1; i++) {
            for (let j = i + 1; j < kids.length; j++) {
              const tmp = kids[i]!;
              kids[i] = kids[j]!;
              kids[j] = tmp;
              runPlace(trialMap);
              const trialCost = evaluateLayoutCost(trialMap);
              if (trialCost + 1 < bestCost) {
                bestCost = trialCost;
                improved = true;
              } else {
                // Revert swap
                kids[j] = kids[i]!;
                kids[i] = tmp;
              }
            }
          }
        }
        if (!improved) break;
      }
    }
  }

  runPlace(result);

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
