import type { GraphEdge, GraphNode, SectorCluster } from '../contracts/graph.schema.js';
import {
  buildCVPolyline,
  computeFractalLOD,
  evalPolyline,
  type CVPolyline,
  type CVPolylineRouteOptions,
  type Point2D,
} from '../core/layout.js';
import { bridgeIconSvgShapes, escapeHtml } from './svg-icons.js';

function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface NodeRenderMetrics {
  readonly depth: number;
  readonly ephemeral: boolean;
  readonly childrenCount: number;
  readonly crossCount: number;
  readonly tokenEstimate: number;
  readonly messageCount: number;
}

export function buildTurnGaugeBarsSvg(
  userTurns: number,
  x: number,
  y: number,
  color: string,
): string {
  const lit = Math.min(4, Math.max(0, userTurns));
  let svg = '';
  for (let i = 0; i < 4; i++) {
    const rowFromBottom = 3 - i;
    const isOn = rowFromBottom < lit;
    const gy = y + i * 6.5;
    svg += `<rect x="${x.toFixed(1)}" y="${gy.toFixed(1)}" width="3.4" height="4.2" fill="${color}" opacity="${isOn ? '0.96' : '0.18'}"/>`;
  }
  return svg;
}

export function buildSemanticMatrix3x3Svg(
  metrics: Pick<NodeRenderMetrics, 'depth' | 'childrenCount' | 'crossCount'>,
  userTurns: number,
  x: number,
  y: number,
  cellSize: number,
  color: string,
): string {
  // Row 0: depth tier (L0 / L1 / L2+)
  // Row 1: turns tier (>=1 / >=2 / >=3)
  // Row 2: topology connectivity (kids>=1 / kids>=2 / cross>=1)
  const cells: readonly (readonly boolean[])[] = [
    [metrics.depth >= 0, metrics.depth >= 1, metrics.depth >= 2],
    [userTurns >= 1, userTurns >= 2, userTurns >= 3],
    [metrics.childrenCount >= 1, metrics.childrenCount >= 2, metrics.crossCount >= 1],
  ];
  const gap = cellSize + 1.2;
  let svg = '';
  for (let r = 0; r < 3; r++) {
    const row = cells[r];
    if (!row) continue;
    for (let c = 0; c < 3; c++) {
      const active = row[c] === true;
      const cx = x + c * gap;
      const cy = y + r * gap;
      svg += `<rect x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" width="${cellSize.toFixed(1)}" height="${cellSize.toFixed(1)}" fill="${color}" opacity="${active ? '0.95' : '0.16'}"/>`;
    }
  }
  return svg;
}

export type LocalSvgLodDetail = 'full' | 'compact';

export function renderPhysicalCVEdgeSvg(
  edge: GraphEdge,
  fromNode: GraphNode,
  toNode: GraphNode,
  activeNodeId: string,
  toNodeIsEphemeral: boolean,
  lodDetail: LocalSvgLodDetail = 'full',
  routeOpts?: CVPolylineRouteOptions,
  precomputedPoly?: CVPolyline,
): string {
  const ah = fromNode.isRoot ? 52 : 46;
  const bh = toNode.isRoot ? 52 : 46;
  const isSecondary =
    routeOpts?.isSecondary ?? (toNode.parent !== fromNode.id && fromNode.parent !== toNode.id);
  const touchesCur = edge.from === activeNodeId || edge.to === activeNodeId;
  const poly =
    precomputedPoly ??
    buildCVPolyline(fromNode.lx, fromNode.ly, ah, toNode.lx, toNode.ly, bh, {
      ...routeOpts,
      isSecondary,
    });
  const { pts, p0, pk, p3, labelPos } = poly;

  const col = toNodeIsEphemeral
    ? '#ff334b'
    : touchesCur
      ? '#c8ff00'
      : isSecondary
        ? '#52d1ff'
        : '#2ce6a8';
  const baseOp = touchesCur ? 1 : toNodeIsEphemeral ? 0.9 : isSecondary ? 0.84 : 0.78;
  const fullPoly = pts
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`)
    .join(' ');

  const dashAttr = isSecondary
    ? 'stroke-dasharray="7 3 2 2"'
    : toNodeIsEphemeral
      ? 'stroke-dasharray="5 3 1.5 2"'
      : 'stroke-dasharray="14 2 4 1.5 20 2.5"';
  const mainStrokeW = touchesCur ? 1.5 : isSecondary ? 1.05 : 1.1;

  if (lodDetail === 'compact' && !touchesCur) {
    return `<g class="edge-group" data-edge-id="${escapeHtml(edge.id)}" data-from="${escapeHtml(edge.from)}" data-to="${escapeHtml(edge.to)}" opacity="${baseOp}"><path class="cv-trace-hi" d="${fullPoly}" fill="none" stroke="${col}" stroke-width="${mainStrokeW}" stroke-linejoin="miter" ${dashAttr}/></g>`;
  }

  const hotCore = touchesCur
    ? '#ffffff'
    : toNodeIsEphemeral
      ? '#ffb3bc'
      : isSecondary
        ? '#d6f4ff'
        : '#d6fff0';
  const safeLabel = escapeHtml(edge.label);
  const tagW = Math.max(48, edge.label.length * 8.4 + 14);
  const tagX = isSecondary ? labelPos[0] - tagW * 0.5 : labelPos[0] + 6;
  const tagY = labelPos[1] - 6;
  const textX = isSecondary ? labelPos[0] : tagX + 5;
  const textAnchor = isSecondary ? 'middle' : 'start';

  // Per-edge deterministic seed for organic fractured thickness/luminance contrast
  // Uses ONLY ONE lightweight dashed hairline path + fast solid <line> shards (zero Skia multi-dash overdraw!)
  const eSeed = hashStr(`${edge.from}->${edge.to}:${edge.label}`);
  const ghostPatterns = ['11 3.5 3 4', '14 4 2.5 3.5', '8 3 4 5'];
  const ghostDash = toNodeIsEphemeral
    ? '5 3.5 2 3'
    : ghostPatterns[eSeed % ghostPatterns.length]!;

  const p1 = pts[1] ?? p0;
  const p2 = pts[pts.length - 2] ?? p3;
  // Cap terminal heavy stubs to <= 18px so long L-route legs stay fractured instead of solid pipes
  const stubExitLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const stubExitF = stubExitLen > 18 ? 18 / stubExitLen : 1;
  const exitStubEnd: Point2D = [
    p0[0] + (p1[0] - p0[0]) * stubExitF,
    p0[1] + (p1[1] - p0[1]) * stubExitF,
  ];
  const stubEntryLen = Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
  const stubEntryF = stubEntryLen > 18 ? 18 / stubEntryLen : 1;
  const entryStubStart: Point2D = [
    p3[0] - (p3[0] - p2[0]) * stubEntryF,
    p3[1] - (p3[1] - p2[1]) * stubEntryF,
  ];
  const shoulderStart = p1;
  const shoulderEnd = pts[2] ?? pk;

  // Pick 2 non-uniform solid shard segments along the path (1 mid-weight, 1 bright thick burst)
  const shardAStartT = 0.22 + ((eSeed >>> 4) % 14) * 0.01;
  const shardAEndT = Math.min(0.86, shardAStartT + 0.14 + ((eSeed >>> 8) % 9) * 0.01);
  const shardBStartT = 0.56 + ((eSeed >>> 12) % 14) * 0.01;
  const shardBEndT = Math.min(0.92, shardBStartT + 0.08 + ((eSeed >>> 16) % 7) * 0.01);
  const [sa0x, sa0y] = evalPolyline(pts, shardAStartT);
  const [sa1x, sa1y] = evalPolyline(pts, shardAEndT);
  const [sb0x, sb0y] = evalPolyline(pts, shardBStartT);
  const [sb1x, sb1y] = evalPolyline(pts, shardBEndT);
  // Only render straight chord shards when endpoints stay aligned on a single segment (no diagonal shortcut across a bend)
  const shardAAligned = Math.abs(sa1x - sa0x) < 1.2 || Math.abs(sa1y - sa0y) < 1.2;
  const shardBAligned = Math.abs(sb1x - sb0x) < 1.2 || Math.abs(sb1y - sb0y) < 1.2;

  // Multiple dark fracture cutouts biting through heavy shoulders & mid-trace for real signal dropout
  const notch1X = shoulderStart[0] + (shoulderEnd[0] - shoulderStart[0]) * 0.46;
  const notch1Y = shoulderStart[1] + (shoulderEnd[1] - shoulderStart[1]) * 0.46;
  const [notch2X, notch2Y] = evalPolyline(pts, 0.36 + ((eSeed >>> 18) % 14) * 0.01);
  const [notch3X, notch3Y] = evalPolyline(pts, 0.74 + ((eSeed >>> 22) % 10) * 0.01);
  const [debrisAX, debrisAY] = evalPolyline(pts, 0.52 + ((eSeed >>> 25) % 10) * 0.01);

  const bendKnot = pts.length >= 4 ? pts[2]! : pk;
  const secondKnot = pts.length >= 6 ? pts[pts.length - 3]! : null;

  return `
    <g class="edge-group" data-edge-id="${escapeHtml(edge.id)}" data-edge-kind="${isSecondary ? 'secondary' : 'tree'}" data-from="${escapeHtml(edge.from)}" data-to="${escapeHtml(edge.to)}" opacity="${baseOp}">
      <path class="cv-trace-hi" d="${fullPoly}" fill="none" stroke="${col}" stroke-width="${touchesCur ? 0.62 : 0.5}" stroke-dasharray="${ghostDash}" opacity="${touchesCur ? 0.58 : 0.44}"/>
      ${shardAAligned ? `<line class="cv-trace-hi" x1="${sa0x.toFixed(1)}" y1="${sa0y.toFixed(1)}" x2="${sa1x.toFixed(1)}" y2="${sa1y.toFixed(1)}" stroke="${col}" stroke-width="${touchesCur ? 1.7 : 1.35}" opacity="${touchesCur ? 0.88 : 0.78}"/>` : ''}
      ${shardBAligned ? `<line class="cv-trace-hi" x1="${sb0x.toFixed(1)}" y1="${sb0y.toFixed(1)}" x2="${sb1x.toFixed(1)}" y2="${sb1y.toFixed(1)}" stroke="${col}" stroke-width="${touchesCur ? 2.45 : 2.05}" opacity="${touchesCur ? 0.98 : 0.9}"/>` : ''}
      <line class="cv-trace-hi" x1="${p0[0].toFixed(1)}" y1="${p0[1].toFixed(1)}" x2="${exitStubEnd[0].toFixed(1)}" y2="${exitStubEnd[1].toFixed(1)}" stroke="${col}" stroke-width="${touchesCur ? 3.2 : isSecondary ? 2.2 : 2.7}" opacity="0.96"/>
      <line class="cv-trace-hi" x1="${shoulderStart[0].toFixed(1)}" y1="${shoulderStart[1].toFixed(1)}" x2="${shoulderEnd[0].toFixed(1)}" y2="${shoulderEnd[1].toFixed(1)}" stroke="${col}" stroke-width="${touchesCur ? 1.85 : 1.45}" opacity="0.88"/>
      <line class="cv-trace-hi" x1="${entryStubStart[0].toFixed(1)}" y1="${entryStubStart[1].toFixed(1)}" x2="${p3[0].toFixed(1)}" y2="${p3[1].toFixed(1)}" stroke="${col}" stroke-width="${touchesCur ? 2.6 : isSecondary ? 1.85 : 2.15}" opacity="0.94"/>
      <rect x="${(notch1X - 1.5).toFixed(1)}" y="${(notch1Y - 1.5).toFixed(1)}" width="3" height="3" fill="#060a0e"/>
      <rect x="${(notch2X - 1.8).toFixed(1)}" y="${(notch2Y - 1.8).toFixed(1)}" width="3.6" height="3.6" fill="#060a0e"/>
      <rect x="${(notch3X - 1.4).toFixed(1)}" y="${(notch3Y - 1.4).toFixed(1)}" width="2.8" height="2.8" fill="#060a0e"/>
      <rect x="${(p0[0] - 2.3).toFixed(1)}" y="${(p0[1] - 1.6).toFixed(1)}" width="4.6" height="3.2" fill="${col}"/>
      <rect x="${(bendKnot[0] - 2.2).toFixed(1)}" y="${(bendKnot[1] - 2.2).toFixed(1)}" width="4.4" height="4.4" fill="${col}"/>
      <rect x="${(bendKnot[0] - 0.85).toFixed(1)}" y="${(bendKnot[1] - 0.85).toFixed(1)}" width="1.7" height="1.7" fill="${hotCore}"/>
      ${
        secondKnot && Math.hypot(secondKnot[0] - bendKnot[0], secondKnot[1] - bendKnot[1]) > 14
          ? `<rect x="${(secondKnot[0] - 1.8).toFixed(1)}" y="${(secondKnot[1] - 1.8).toFixed(1)}" width="3.6" height="3.6" fill="${col}" opacity="0.92"/><rect x="${(secondKnot[0] - 0.7).toFixed(1)}" y="${(secondKnot[1] - 0.7).toFixed(1)}" width="1.4" height="1.4" fill="${hotCore}"/>`
          : ''
      }
      <rect x="${(debrisAX - 1.4).toFixed(1)}" y="${(debrisAY - 1.4).toFixed(1)}" width="2.8" height="2.8" fill="${col}" opacity="0.92"/>
      <rect x="${(p3[0] - 2.4).toFixed(1)}" y="${(p3[1] - 1.6).toFixed(1)}" width="4.8" height="3.2" fill="${col}"/>
      <rect x="${(p3[0] - 0.85).toFixed(1)}" y="${(p3[1] - 0.85).toFixed(1)}" width="1.7" height="1.7" fill="${hotCore}"/>
      <g class="edge-label-hit" data-interactive="edge-label" data-edge-id="${escapeHtml(edge.id)}" data-from="${escapeHtml(edge.from)}" data-to="${escapeHtml(edge.to)}">
        <title>点击编辑连线关系：/${safeLabel}</title>
        <rect class="edge-lbl-bg" x="${tagX.toFixed(1)}" y="${tagY.toFixed(1)}" width="${tagW.toFixed(0)}" height="12" fill="rgba(6,10,14,0.9)" stroke="${col}" stroke-width="${isSecondary ? '0.55' : '0.45'}" stroke-opacity="${isSecondary ? '0.52' : '0.3'}"/>
        <text class="edge-lbl-txt" x="${textX.toFixed(1)}" y="${(tagY + 8.6).toFixed(1)}" text-anchor="${textAnchor}" font-family="JetBrains Mono, monospace" font-size="7.1" font-weight="800" fill="${col}">/${safeLabel}</text>
      </g>
    </g>
  `;
}

export function renderCrossSectorStubSvg(
  edge: GraphEdge,
  insideNode: GraphNode,
  outsideNode: GraphNode,
  outsideCluster: SectorCluster | undefined,
  idx: number,
  compactPort: boolean,
): string {
  const aw = insideNode.isRoot ? 138 : 126;
  const sx = insideNode.lx + aw / 2;
  const sy = insideNode.ly - 12 + idx * 24;
  const stubW = compactPort ? 98 : 132;
  const stubH = 26;
  const elbowX = sx + (compactPort ? 16 : 24);
  const px = elbowX + (compactPort ? 12 : 18);
  const py = sy - stubH / 2;
  const outCode = outsideCluster?.code ?? 'C-??';
  const shortTarget = outsideNode.id.length > 7 ? `${outsideNode.id.slice(0, 7)}…` : outsideNode.id;
  const headerText = compactPort ? `${outCode} // ↗` : `${outCode} // ${edge.label}`;

  return `
    <g class="cross-stub-group" data-interactive="1" data-ext-target="${escapeHtml(outsideNode.id)}" style="cursor:pointer;">
      <path d="M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${elbowX.toFixed(1)} ${sy.toFixed(1)} L ${px.toFixed(1)} ${sy.toFixed(1)}" fill="none" stroke="#ff881a" stroke-width="1.45" stroke-dasharray="6 2"/>
      <rect x="${(sx - 1.5).toFixed(1)}" y="${(sy - 2).toFixed(1)}" width="3.5" height="4" fill="#ff881a"/>
      <rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${stubW}" height="${stubH}" fill="rgba(16, 11, 6, 0.94)" stroke="#ff881a" stroke-width="1.05"/>
      <rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="3" height="${stubH}" fill="#ff881a"/>
      ${bridgeIconSvgShapes(px + 7, py + 7.5, '#ff881a')}
      <text x="${(px + 20).toFixed(1)}" y="${(py + 9.5).toFixed(1)}" font-family="JetBrains Mono, monospace" font-size="6.8" font-weight="900" fill="#ff881a">${escapeHtml(headerText)}</text>
      <text x="${(px + 7).toFixed(1)}" y="${(py + 21).toFixed(1)}" font-family="Bahnschrift, PingFang SC, Microsoft YaHei" font-size="10.2" font-weight="900" fill="#ffe2c4">↗ ${escapeHtml(shortTarget)}</text>
    </g>
  `;
}

export function renderPhysicalCVNodeSvg(
  node: GraphNode,
  metrics: NodeRenderMetrics,
  activeNodeId: string,
  withLockFlash: boolean,
  lodDetail: LocalSvgLodDetail = 'full',
): string {
  const isAct = node.id === activeNodeId;
  const ephem = metrics.ephemeral;
  const hiddenKids = node.folded ? metrics.childrenCount : 0;
  const w = node.isRoot ? 138 : 126;
  const h = node.isRoot ? 52 : 46;
  const x0 = node.lx - w / 2;
  const y0 = node.ly - h / 2;
  const x1 = x0 + w;
  const y1 = y0 + h;
  const hSeed = hashStr(node.id);

  let chCol = '#2ce6a8';
  let baseFill = 'rgba(7, 14, 19, 0.94)';
  let surfFill = 'rgba(7, 14, 19, 0.94)';
  let titleCol = '#e8ece6';
  let metaCol = '#2ce6a8';
  let gaugeOn = '#2ce6a8';
  let roiTag = `${node.code} // L${metrics.depth} · ${metrics.messageCount}条 · ~${metrics.tokenEstimate}tok`;

  if (isAct) {
    chCol = '#c8ff00';
    baseFill = '#c8ff00';
    surfFill = 'url(#acidPhosphorFill)';
    titleCol = '#050804';
    metaCol = '#1d2600';
    gaugeOn = '#050804';
    roiTag = `ACTIVE // L${metrics.depth} · ${metrics.messageCount}条 · ~${metrics.tokenEstimate}tok`;
  } else if (node.isRoot) {
    chCol = '#e8ece6';
    baseFill = '#e8ece6';
    surfFill = 'url(#boneCeramicFill)';
    titleCol = '#05080b';
    metaCol = '#313c45';
    gaugeOn = '#05080b';
    roiTag = `ORIGIN // L0 · ${metrics.messageCount}条 · ~${metrics.tokenEstimate}tok`;
  } else if (ephem) {
    chCol = '#ff334b';
    baseFill = 'rgba(18, 7, 10, 0.92)';
    surfFill = 'url(#decaySurfaceFill)';
    titleCol = '#ffd0d6';
    metaCol = '#ff334b';
    gaugeOn = '#ff334b';
    roiTag = `${node.code} // L${metrics.depth} · 0轮待定 · ~${metrics.tokenEstimate}tok`;
  }

  const displayName = node.id.length > 8 ? `${node.id.slice(0, 8)}…` : node.id;
  const hasNote = Boolean(node.note && node.note.trim().length > 0);
  const noteSuffix = hasNote ? ' · NOTE' : '';
  const statusLine = node.isRoot
    ? `◆ ORIGIN${noteSuffix}`
    : node.pinned && node.userTurns === 0
      ? `${node.code} · PINNED${noteSuffix}`
      : `${node.code} · ${ephem ? '0T_PENDING' : `${node.userTurns}T`}${noteSuffix}`;

  // Compact zoomed-out LOD (<62% zoom): ~75% fewer SVG elements while preserving crisp tactical readability
  if (lodDetail === 'compact' && !isAct && !node.isRoot) {
    return `<g class="node-group" data-node-id="${escapeHtml(node.id)}" data-interactive="1" style="cursor:pointer;"><rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="${baseFill}" stroke="${chCol}" stroke-width="${ephem ? 1.3 : 1.5}" ${ephem ? 'stroke-dasharray="5 3"' : ''}/><rect x="${x0}" y="${y0}" width="3.5" height="${h}" fill="${chCol}"/><text x="${x0 + 10}" y="${y0 + 15}" font-family="JetBrains Mono, monospace" font-size="8" font-weight="900" fill="${metaCol}">${escapeHtml(statusLine)}</text><text x="${x0 + 10}" y="${y0 + 35}" font-family="Bahnschrift, PingFang SC, Microsoft YaHei" font-size="14.2" font-weight="900" fill="${titleCol}">${escapeHtml(displayName)}</text>${hiddenKids > 0 ? `<rect x="${x1 - 42}" y="${y1 - 8}" width="42" height="14" fill="#080d12" stroke="${chCol}" stroke-width="1.1"/><text x="${x1 - 21}" y="${y1 + 2}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="7.5" font-weight="900" fill="${chCol}">+${hiddenKids}</text>` : ''}</g>`;
  }

  const badTopX = x0 + 36 + (hSeed % 44);
  const badBotX = x0 + 24 + ((hSeed >>> 4) % 56);

  return `
    <g class="node-group ${isAct ? 'is-active-node' : ''} ${isAct && withLockFlash ? 'node-lock-flash' : ''}"
       data-node-id="${escapeHtml(node.id)}" data-interactive="1" style="cursor:pointer;">
      ${isAct && withLockFlash ? `<rect class="cv-scan-sweep" x="${x0 - 6}" y="${y0 - 6}" width="${w + 12}" height="${h + 12}" fill="none" stroke="#c8ff00" stroke-width="1.4"/>` : ''}
      <g class="hover-roi">
        <path d="M ${x0 - 5} ${y0 + 9} L ${x0 - 5} ${y0 - 5} L ${x0 + 11} ${y0 - 5} M ${x1 - 11} ${y0 - 5} L ${x1 + 5} ${y0 - 5} L ${x1 + 5} ${y0 + 9} M ${x0 - 5} ${y1 - 9} L ${x0 - 5} ${y1 + 5} L ${x0 + 11} ${y1 + 5} M ${x1 - 11} ${y1 + 5} L ${x1 + 5} ${y1 + 5} L ${x1 + 5} ${y1 - 9}" fill="none" stroke="${isAct ? '#e8ece6' : '#c8ff00'}" stroke-width="1.3"/>
      </g>
      <text x="${x0}" y="${y0 - 3.5}" font-family="JetBrains Mono, monospace" font-size="7.1" font-weight="800" fill="${chCol}" opacity="${isAct ? 1 : 0.8}">${escapeHtml(roiTag)}</text>
      <rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="${baseFill}"/>
      ${surfFill !== baseFill ? `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="${surfFill}"/>` : ''}
      <rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="none" stroke="${chCol}" stroke-width="0.55" stroke-dasharray="${ephem ? '5 3 1.5 2.5 9 4' : '18 2 7 1.5 26 2'}" opacity="0.82"/>
      <path d="M ${x0} ${y0 + 17} L ${x0} ${y0} L ${x0 + 28} ${y0}" fill="none" stroke="${chCol}" stroke-width="2.6"/>
      <line x1="${x0 + 28}" y1="${y0}" x2="${x0 + 54}" y2="${y0}" stroke="${chCol}" stroke-width="1.3"/>
      <path d="M ${x1 - 26} ${y1} L ${x1} ${y1} L ${x1} ${y1 - 15}" fill="none" stroke="${chCol}" stroke-width="2.5"/>
      <line x1="${x1 - 52}" y1="${y1}" x2="${x1 - 26}" y2="${y1}" stroke="${chCol}" stroke-width="1.25"/>
      <path d="M ${x1 - 9} ${y0} L ${x1} ${y0} L ${x1} ${y0 + 9} M ${x0} ${y1 - 9} L ${x0} ${y1} L ${x0 + 9} ${y1}" fill="none" stroke="${chCol}" stroke-width="1.4"/>
      ${buildTurnGaugeBarsSvg(node.userTurns, x0 + 4.5, y0 + 9.5, gaugeOn)}
      ${buildSemanticMatrix3x3Svg(metrics, node.userTurns, x1 - 15.5, y0 + 7, 3.1, gaugeOn)}
      <rect x="${x0 - 1.2}" y="${y0 - 1.2}" width="2.8" height="2.8" fill="${isAct ? '#ffffff' : chCol}"/>
      <rect x="${x1 - 1.6}" y="${y1 - 1.6}" width="2.8" height="2.8" fill="${isAct ? '#ffffff' : chCol}"/>
      <rect x="${badTopX.toFixed(1)}" y="${(y0 - 1.5).toFixed(1)}" width="2.2" height="3" fill="#060a0e"/>
      <rect x="${badBotX.toFixed(1)}" y="${(y1 - 1.5).toFixed(1)}" width="1.8" height="3" fill="#060a0e"/>
      <text x="${x0 + 12.5}" y="${y0 + 14.5}" font-family="JetBrains Mono, monospace" font-size="7.7" font-weight="900" fill="${metaCol}">${escapeHtml(statusLine)}</text>
      <text x="${x0 + 12.5}" y="${y0 + (node.isRoot ? 36.5 : 34)}" font-family="Bahnschrift, PingFang SC, Microsoft YaHei" font-size="${node.isRoot ? 15.5 : 13.8}" font-weight="900" fill="${titleCol}">${escapeHtml(displayName)}</text>
      ${hiddenKids > 0 ? `<rect x="${x1 - 48}" y="${y1 - 7}" width="48" height="14" fill="#080d12" stroke="${chCol}" stroke-width="1.2"/><text x="${x1 - 24}" y="${y1 + 2.5}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="7.5" font-weight="900" fill="${chCol}">+${hiddenKids} 封装</text>` : ''}
    </g>
  `;
}

export interface ReticleState {
  x: number;
  y: number;
  w: number;
  h: number;
  tx: number;
  ty: number;
  tw: number;
  th: number;
  spread: number;
  packetT: number;
  polyPts: readonly Point2D[] | null;
}

export function renderReticleSvgMarkup(reticle: ReticleState, dist = 0): string {
  const rx = reticle.x;
  const ry = reticle.y;
  const pad = 8 + reticle.spread;
  const x0 = rx - reticle.w / 2 - pad;
  const y0 = ry - reticle.h / 2 - pad;
  const x1 = rx + reticle.w / 2 + pad;
  const y1 = ry + reticle.h / 2 + pad;
  const arm = 13;
  const statusStr =
    dist > 1.5
      ? `SLEW Δ${String(Math.round(dist)).padStart(3, '0')}px`
      : `XY [${Math.round(rx)}, ${Math.round(ry)}]`;

  let html = `
    <line x1="-2400" y1="${ry.toFixed(1)}" x2="${(x0 - 6).toFixed(1)}" y2="${ry.toFixed(1)}" stroke="rgba(200,255,0,0.16)" stroke-width="0.55" stroke-dasharray="16 3 4 2"/>
    <line x1="${(x1 + 6).toFixed(1)}" y1="${ry.toFixed(1)}" x2="3200" y2="${ry.toFixed(1)}" stroke="rgba(200,255,0,0.16)" stroke-width="0.55" stroke-dasharray="16 3 4 2"/>
    <line x1="${rx.toFixed(1)}" y1="-2400" x2="${rx.toFixed(1)}" y2="${(y0 - 6).toFixed(1)}" stroke="rgba(200,255,0,0.14)" stroke-width="0.55" stroke-dasharray="16 3 4 2"/>
    <line x1="${rx.toFixed(1)}" y1="${(y1 + 6).toFixed(1)}" x2="${rx.toFixed(1)}" y2="3200" stroke="rgba(200,255,0,0.14)" stroke-width="0.55" stroke-dasharray="16 3 4 2"/>
    <line class="reticle-aim-h-left" x1="${(x0 - 4).toFixed(1)}" y1="${ry.toFixed(1)}" x2="${(x0 + 1).toFixed(1)}" y2="${ry.toFixed(1)}" stroke="#c8ff00" stroke-width="1.4"/>
    <line class="reticle-aim-h-right" x1="${(x1 - 1).toFixed(1)}" y1="${ry.toFixed(1)}" x2="${(x1 + 4).toFixed(1)}" y2="${ry.toFixed(1)}" stroke="#c8ff00" stroke-width="1.4"/>
    <rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="${(y1 - y0).toFixed(1)}" fill="none" stroke="rgba(200,255,0,0.26)" stroke-width="0.5" stroke-dasharray="8 3 2 3"/>
    <path d="M ${x0.toFixed(1)} ${(y0 + arm).toFixed(1)} L ${x0.toFixed(1)} ${y0.toFixed(1)} L ${(x0 + arm).toFixed(1)} ${y0.toFixed(1)} M ${(x1 - arm).toFixed(1)} ${y0.toFixed(1)} L ${x1.toFixed(1)} ${y0.toFixed(1)} L ${x1.toFixed(1)} ${(y0 + arm).toFixed(1)} M ${x0.toFixed(1)} ${(y1 - arm).toFixed(1)} L ${x0.toFixed(1)} ${y1.toFixed(1)} L ${(x0 + arm).toFixed(1)} ${y1.toFixed(1)} M ${(x1 - arm).toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${(y1 - arm).toFixed(1)}" fill="none" stroke="#c8ff00" stroke-width="2.3"/>
    <rect x="${(x0 - 1).toFixed(1)}" y="${(y0 - 1).toFixed(1)}" width="2.4" height="2.4" fill="#ffffff"/>
    <rect x="${(x1 - 1.4).toFixed(1)}" y="${(y0 - 1).toFixed(1)}" width="2.4" height="2.4" fill="#ffffff"/>
    <rect x="${(x0 - 1).toFixed(1)}" y="${(y1 - 1.4).toFixed(1)}" width="2.4" height="2.4" fill="#ffffff"/>
    <rect x="${(x1 - 1.4).toFixed(1)}" y="${(y1 - 1.4).toFixed(1)}" width="2.4" height="2.4" fill="#ffffff"/>
    <text x="${(x1 - 2).toFixed(1)}" y="${(y0 - 4).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="7" font-weight="900" fill="#c8ff00">${statusStr}</text>
  `;

  if (reticle.packetT < 1 && reticle.polyPts) {
    const [hx, hy] = evalPolyline(reticle.polyPts, reticle.packetT);
    const [tx, ty] = evalPolyline(reticle.polyPts, Math.max(0, reticle.packetT - 0.16));
    html += `<line class="reticle-pulse-packet" x1="${tx.toFixed(1)}" y1="${ty.toFixed(1)}" x2="${hx.toFixed(1)}" y2="${hy.toFixed(1)}" stroke="#c8ff00" stroke-width="3.2"/><rect x="${(hx - 2.5).toFixed(1)}" y="${(hy - 2.5).toFixed(1)}" width="5" height="5" fill="#ffffff"/>`;
  }

  return html;
}

export function renderDynamicRulersMarkup(
  cssW: number,
  cssH: number,
  txEff: number,
  tyEff: number,
  k: number,
): { topViewBox: string; topInner: string; leftViewBox: string; leftInner: string; lodLabel: string } {
  const lod = computeFractalLOD(k);
  const stepW = lod.majorStep;
  const minorW = stepW / 4;
  const topW = Math.max(10, cssW - 16);
  const minWX = Math.floor((-txEff / k) / minorW) * minorW - minorW;
  const maxWX = Math.ceil(((cssW - txEff) / k) / minorW) * minorW + minorW;

  let topInner = '';
  for (let wx = minWX; wx <= maxWX; wx += minorW) {
    const stageX = txEff + wx * k - 16;
    if (stageX < -24 || stageX > topW + 24) continue;
    const isMajor = Math.abs(wx % stepW) < 0.01;
    const isMid = !isMajor && Math.abs(wx % (stepW / 2)) < 0.01;
    const tickH = isMajor ? 8 : isMid ? 5 : 3;
    topInner += `<line x1="${stageX.toFixed(1)}" y1="${15 - tickH}" x2="${stageX.toFixed(1)}" y2="15" stroke="${isMajor ? 'rgba(232,236,230,0.48)' : 'rgba(150,170,184,0.22)'}" stroke-width="${isMajor ? 1.1 : 0.7}"/>`;
    if (isMajor) {
      topInner += `<text x="${(stageX + 2.5).toFixed(1)}" y="8.5" font-family="JetBrains Mono, monospace" font-size="6.6" font-weight="800" fill="rgba(150,170,184,0.7)">${Number.isInteger(wx) ? wx : wx.toFixed(1)}</text>`;
    }
  }

  const leftH = Math.max(10, cssH - 15);
  const minWY = Math.floor((-tyEff / k) / minorW) * minorW - minorW;
  const maxWY = Math.ceil(((cssH - tyEff) / k) / minorW) * minorW + minorW;

  let leftInner = '';
  for (let wy = minWY; wy <= maxWY; wy += minorW) {
    const stageY = tyEff + wy * k - 15;
    if (stageY < -24 || stageY > leftH + 24) continue;
    const isMajor = Math.abs(wy % stepW) < 0.01;
    const isMid = !isMajor && Math.abs(wy % (stepW / 2)) < 0.01;
    const tickW = isMajor ? 8 : isMid ? 5 : 3;
    leftInner += `<line x1="${16 - tickW}" y1="${stageY.toFixed(1)}" x2="16" y2="${stageY.toFixed(1)}" stroke="${isMajor ? 'rgba(232,236,230,0.48)' : 'rgba(150,170,184,0.22)'}" stroke-width="${isMajor ? 1.1 : 0.7}"/>`;
    if (isMajor) {
      leftInner += `<text x="1.2" y="${(stageY - 2).toFixed(1)}" font-family="JetBrains Mono, monospace" font-size="6.0" font-weight="800" fill="rgba(150,170,184,0.66)">${Math.round(wy)}</text>`;
    }
  }

  return {
    topViewBox: `0 0 ${topW} 15`,
    topInner,
    leftViewBox: `0 0 16 ${leftH}`,
    leftInner,
    lodLabel: `LOD:${lod.majorStep}u (${lod.band})`,
  };
}
