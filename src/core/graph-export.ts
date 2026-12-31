import type { MacroTopologyMode } from '../contracts/bridge.schema.js';
import {
  computeNodeDepth,
  isEphemeralNode,
  type GraphEdge,
  type GraphNode,
  type SectorCluster,
  type WorkspaceGraph,
} from '../contracts/graph.schema.js';
import { computeGlobalLayoutTargets, computeMacroClusterGeometry } from './layout.js';

export type GraphExportFormat = 'graphml' | 'json-canvas';

export interface GraphExportOptions {
  readonly topologyMode?: MacroTopologyMode;
  readonly exportedAt?: Date | string | number;
}

export interface GraphExportStats {
  readonly clusterCount: number;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly crossEdgeCount: number;
}

export interface GraphExportPayload {
  readonly format: GraphExportFormat;
  readonly filename: string;
  readonly mimeType: string;
  readonly content: string;
  readonly stats: GraphExportStats;
}

export type JsonCanvasColor = '1' | '2' | '3' | '4' | '5' | '6' | `#${string}`;
export type JsonCanvasSide = 'top' | 'right' | 'bottom' | 'left';
export type JsonCanvasEnd = 'none' | 'arrow';

export interface JsonCanvasGroupNode {
  readonly id: string;
  readonly type: 'group';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly label?: string;
  readonly color?: JsonCanvasColor;
}

export interface JsonCanvasTextNode {
  readonly id: string;
  readonly type: 'text';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly text: string;
  readonly color?: JsonCanvasColor;
}

export type JsonCanvasNode = JsonCanvasGroupNode | JsonCanvasTextNode;

export interface JsonCanvasEdge {
  readonly id: string;
  readonly fromNode: string;
  readonly toNode: string;
  readonly fromSide?: JsonCanvasSide;
  readonly toSide?: JsonCanvasSide;
  readonly fromEnd?: JsonCanvasEnd;
  readonly toEnd?: JsonCanvasEnd;
  readonly color?: JsonCanvasColor;
  readonly label?: string;
}

export interface JsonCanvasDocument {
  readonly nodes: readonly JsonCanvasNode[];
  readonly edges: readonly JsonCanvasEdge[];
}

// eslint-disable-next-line no-control-regex
const XML_ILLEGAL_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/**
 * Strips XML 1.0 illegal control characters and escapes special XML entities.
 */
export function escapeXml(raw: string): string {
  return String(raw)
    .replace(XML_ILLEGAL_CONTROL_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function finiteNumber(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function roundCoord(value: number): number {
  return Math.round(finiteNumber(value) * 100) / 100;
}

function formatTimestampSlug(input?: Date | string | number): string {
  const date = input instanceof Date ? input : input !== undefined ? new Date(input) : new Date();
  const valid = Number.isFinite(date.getTime()) ? date : new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${valid.getFullYear()}${pad(valid.getMonth() + 1)}${pad(valid.getDate())}` +
    `-${pad(valid.getHours())}${pad(valid.getMinutes())}${pad(valid.getSeconds())}`
  );
}

function sanitizeFilenameSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'cortex-graph';
}

export function buildExportFilename(
  graph: WorkspaceGraph,
  format: GraphExportFormat,
  exportedAt?: Date | string | number,
): string {
  const wsSlug = sanitizeFilenameSegment(graph.workspaceId || 'workspace');
  const stamp = formatTimestampSlug(exportedAt);
  const ext = format === 'graphml' ? 'graphml' : 'canvas';
  return `cortex-cv-${wsSlug}-${stamp}.${ext}`;
}

function getSortedClusters(graph: WorkspaceGraph): SectorCluster[] {
  return Object.values(graph.clusters).sort((a, b) => a.idx - b.idx || a.id.localeCompare(b.id));
}

function getValidEdges(graph: WorkspaceGraph, nodeMap: ReadonlyMap<string, GraphNode>): GraphEdge[] {
  return graph.edges.filter((edge) => nodeMap.has(edge.from) && nodeMap.has(edge.to));
}

function allocateUniqueId(base: string, used: Set<string>, fallbackPrefix: string): string {
  const cleaned = base.replace(XML_ILLEGAL_CONTROL_RE, '').trim();
  let candidate = cleaned || fallbackPrefix;
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  let seq = 2;
  while (used.has(`${candidate}_${seq}`)) {
    seq += 1;
  }
  candidate = `${candidate}_${seq}`;
  used.add(candidate);
  return candidate;
}

function computeExpandedNodeGlobalCoords(
  graph: WorkspaceGraph,
  topologyMode: MacroTopologyMode,
): Map<string, { readonly x: number; readonly y: number }> {
  const coords = new Map<string, { readonly x: number; readonly y: number }>();
  const clusters = getSortedClusters(graph);
  if (clusters.length === 0 && graph.nodes.length === 0) return coords;

  const nodesByCluster = new Map<string, GraphNode[]>();
  for (const node of graph.nodes) {
    const list = nodesByCluster.get(node.cluster) ?? [];
    list.push(node);
    nodesByCluster.set(node.cluster, list);
  }

  const expandedClusters: SectorCluster[] = [];
  const relPosByNode = new Map<string, { readonly relGX: number; readonly relGY: number }>();

  for (const cl of clusters) {
    const cNodes = nodesByCluster.get(cl.id) ?? [];
    const geom = computeMacroClusterGeometry(cNodes, cl.rootId);
    expandedClusters.push({
      ...cl,
      collapsed: false,
      w: Math.max(120, geom.w),
      h: Math.max(60, geom.h),
    });
    for (const [nid, pos] of geom.positions) {
      relPosByNode.set(nid, pos);
    }
  }

  const targets = computeGlobalLayoutTargets(
    expandedClusters,
    graph.nodes,
    graph.edges,
    topologyMode,
  );

  for (const node of graph.nodes) {
    const target = targets.get(node.cluster);
    const rel = relPosByNode.get(node.id);
    if (target && rel) {
      coords.set(node.id, {
        x: roundCoord(target.tx + rel.relGX),
        y: roundCoord(target.ty + rel.relGY),
      });
    } else if (target) {
      coords.set(node.id, {
        x: roundCoord(target.tx + node.relGX),
        y: roundCoord(target.ty + node.relGY),
      });
    } else {
      coords.set(node.id, {
        x: roundCoord(node.lx),
        y: roundCoord(node.ly),
      });
    }
  }

  return coords;
}

interface GraphMLKeySpec {
  readonly id: string;
  readonly forType: 'graph' | 'node' | 'edge';
  readonly attrName: string;
  readonly attrType: 'string' | 'int' | 'long' | 'double' | 'boolean';
}

const GRAPHML_KEYS: readonly GraphMLKeySpec[] = [
  // Graph-level attributes
  { id: 'g_workspace_id', forType: 'graph', attrName: 'workspaceId', attrType: 'string' },
  { id: 'g_version', forType: 'graph', attrName: 'version', attrType: 'int' },
  { id: 'g_active_node_id', forType: 'graph', attrName: 'activeNodeId', attrType: 'string' },
  { id: 'g_cluster_count', forType: 'graph', attrName: 'clusterCount', attrType: 'int' },
  { id: 'g_node_count', forType: 'graph', attrName: 'nodeCount', attrType: 'int' },
  { id: 'g_edge_count', forType: 'graph', attrName: 'edgeCount', attrType: 'int' },
  { id: 'g_cross_edge_count', forType: 'graph', attrName: 'crossEdgeCount', attrType: 'int' },
  { id: 'g_clusters_json', forType: 'graph', attrName: 'clustersJson', attrType: 'string' },

  // Node-level attributes (Gephi / Cytoscape / yEd / NetworkX standard friendly)
  { id: 'n_label', forType: 'node', attrName: 'label', attrType: 'string' },
  { id: 'n_title', forType: 'node', attrName: 'title', attrType: 'string' },
  { id: 'n_code', forType: 'node', attrName: 'code', attrType: 'string' },
  { id: 'n_session_id', forType: 'node', attrName: 'sessionId', attrType: 'string' },
  { id: 'n_cluster_id', forType: 'node', attrName: 'clusterId', attrType: 'string' },
  { id: 'n_cluster_code', forType: 'node', attrName: 'clusterCode', attrType: 'string' },
  { id: 'n_cluster_idx', forType: 'node', attrName: 'clusterIdx', attrType: 'int' },
  { id: 'n_cluster_name', forType: 'node', attrName: 'clusterName', attrType: 'string' },
  { id: 'n_cluster_en_tag', forType: 'node', attrName: 'clusterEnTag', attrType: 'string' },
  { id: 'n_cluster_slogan', forType: 'node', attrName: 'clusterSlogan', attrType: 'string' },
  { id: 'n_is_root', forType: 'node', attrName: 'isRoot', attrType: 'boolean' },
  { id: 'n_parent', forType: 'node', attrName: 'parent', attrType: 'string' },
  { id: 'n_depth', forType: 'node', attrName: 'depth', attrType: 'int' },
  { id: 'n_pinned', forType: 'node', attrName: 'pinned', attrType: 'boolean' },
  { id: 'n_folded', forType: 'node', attrName: 'folded', attrType: 'boolean' },
  { id: 'n_ephemeral', forType: 'node', attrName: 'ephemeral', attrType: 'boolean' },
  { id: 'n_signal_lost', forType: 'node', attrName: 'signalLost', attrType: 'boolean' },
  { id: 'n_user_turns', forType: 'node', attrName: 'userTurns', attrType: 'int' },
  { id: 'n_spawn_kind', forType: 'node', attrName: 'spawnKind', attrType: 'string' },
  { id: 'n_note', forType: 'node', attrName: 'note', attrType: 'string' },
  { id: 'n_source_excerpt', forType: 'node', attrName: 'sourceExcerpt', attrType: 'string' },
  { id: 'n_workspace_title', forType: 'node', attrName: 'workspaceTitle', attrType: 'string' },
  { id: 'n_workspace_path', forType: 'node', attrName: 'workspacePath', attrType: 'string' },
  { id: 'n_x', forType: 'node', attrName: 'x', attrType: 'double' },
  { id: 'n_y', forType: 'node', attrName: 'y', attrType: 'double' },
  { id: 'n_lx', forType: 'node', attrName: 'lx', attrType: 'double' },
  { id: 'n_ly', forType: 'node', attrName: 'ly', attrType: 'double' },
  { id: 'n_created_at', forType: 'node', attrName: 'createdAt', attrType: 'long' },
  { id: 'n_updated_at', forType: 'node', attrName: 'updatedAt', attrType: 'long' },

  // Edge-level attributes
  { id: 'e_label', forType: 'edge', attrName: 'label', attrType: 'string' },
  { id: 'e_cross', forType: 'edge', attrName: 'cross', attrType: 'boolean' },
  { id: 'e_kind', forType: 'edge', attrName: 'edgeKind', attrType: 'string' },
  { id: 'e_source_cluster', forType: 'edge', attrName: 'sourceClusterId', attrType: 'string' },
  { id: 'e_target_cluster', forType: 'edge', attrName: 'targetClusterId', attrType: 'string' },
];

function xmlDataTag(key: string, value: string | number | boolean, indent: string): string {
  return `${indent}<data key="${escapeXml(key)}">${escapeXml(String(value))}</data>`;
}

/**
 * Serializes a WorkspaceGraph into standards-compliant GraphML 1.0 XML.
 * Flat directed graph structure ensures direct compatibility with Gephi, Cytoscape, yEd, and NetworkX,
 * while preserving all SectorCluster, GraphNode, GraphEdge, and 2D coordinate metadata.
 */
export function serializeGraphToGraphML(
  graph: WorkspaceGraph,
  options: GraphExportOptions = {},
): string {
  const topologyMode = options.topologyMode ?? 'matrix';
  const clusters = getSortedClusters(graph);
  const nodeMap = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));
  const validEdges = getValidEdges(graph, nodeMap);
  const crossEdgeCount = validEdges.filter((e) => e.cross).length;
  const globalCoords = computeExpandedNodeGlobalCoords(graph, topologyMode);

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">',
  ];

  for (const spec of GRAPHML_KEYS) {
    lines.push(
      `  <key id="${spec.id}" for="${spec.forType}" attr.name="${spec.attrName}" attr.type="${spec.attrType}"/>`,
    );
  }

  const graphXmlId = escapeXml(sanitizeFilenameSegment(graph.workspaceId || 'cortex-cv'));
  lines.push(`  <graph id="${graphXmlId}" edgedefault="directed">`);

  // Graph-level metadata (including complete cluster descriptors)
  const clusterSummaries = clusters.map((cl) => ({
    id: cl.id,
    idx: cl.idx,
    code: cl.code,
    shortName: cl.shortName,
    enTag: cl.enTag,
    slogan: cl.slogan,
    rootId: cl.rootId,
    collapsed: cl.collapsed,
    signalLost: Boolean(cl.signalLost),
    workspaceTitle: cl.workspaceTitle ?? '',
    workspacePath: cl.workspacePath ?? '',
  }));

  lines.push(xmlDataTag('g_workspace_id', graph.workspaceId, '    '));
  lines.push(xmlDataTag('g_version', Math.trunc(finiteNumber(graph.version, 1)), '    '));
  lines.push(xmlDataTag('g_active_node_id', graph.activeNodeId, '    '));
  lines.push(xmlDataTag('g_cluster_count', clusters.length, '    '));
  lines.push(xmlDataTag('g_node_count', graph.nodes.length, '    '));
  lines.push(xmlDataTag('g_edge_count', validEdges.length, '    '));
  lines.push(xmlDataTag('g_cross_edge_count', crossEdgeCount, '    '));
  lines.push(xmlDataTag('g_clusters_json', JSON.stringify(clusterSummaries), '    '));

  const usedNodeIds = new Set<string>();
  const xmlNodeIdMap = new Map<string, string>();

  for (let i = 0; i < graph.nodes.length; i++) {
    const node = graph.nodes[i]!;
    const xmlId = allocateUniqueId(node.id, usedNodeIds, `node_${i + 1}`);
    xmlNodeIdMap.set(node.id, xmlId);

    const cl = graph.clusters[node.cluster];
    const depth = computeNodeDepth(node, nodeMap);
    const ephemeral = isEphemeralNode(node, graph.nodes);
    const pos = globalCoords.get(node.id) ?? { x: roundCoord(node.lx), y: roundCoord(node.ly) };

    lines.push(`    <node id="${escapeXml(xmlId)}">`);
    lines.push(xmlDataTag('n_label', node.id, '      '));
    lines.push(xmlDataTag('n_title', node.title, '      '));
    lines.push(xmlDataTag('n_code', node.code, '      '));
    lines.push(xmlDataTag('n_session_id', node.sessionId, '      '));
    lines.push(xmlDataTag('n_cluster_id', node.cluster, '      '));
    lines.push(xmlDataTag('n_cluster_code', cl?.code ?? '', '      '));
    lines.push(xmlDataTag('n_cluster_idx', cl?.idx ?? 0, '      '));
    lines.push(xmlDataTag('n_cluster_name', cl?.shortName ?? '', '      '));
    lines.push(xmlDataTag('n_cluster_en_tag', cl?.enTag ?? '', '      '));
    lines.push(xmlDataTag('n_cluster_slogan', cl?.slogan ?? '', '      '));
    lines.push(xmlDataTag('n_is_root', node.isRoot, '      '));
    lines.push(xmlDataTag('n_parent', node.parent ?? '', '      '));
    lines.push(xmlDataTag('n_depth', depth, '      '));
    lines.push(xmlDataTag('n_pinned', node.pinned, '      '));
    lines.push(xmlDataTag('n_folded', node.folded, '      '));
    lines.push(xmlDataTag('n_ephemeral', ephemeral, '      '));
    lines.push(xmlDataTag('n_signal_lost', Boolean(cl?.signalLost), '      '));
    lines.push(xmlDataTag('n_user_turns', Math.trunc(finiteNumber(node.userTurns, 0)), '      '));
    if (node.spawnKind) {
      lines.push(xmlDataTag('n_spawn_kind', node.spawnKind, '      '));
    }
    if (node.note && node.note.trim().length > 0) {
      lines.push(xmlDataTag('n_note', node.note, '      '));
    }
    if (node.sourceExcerpt && node.sourceExcerpt.trim().length > 0) {
      lines.push(xmlDataTag('n_source_excerpt', node.sourceExcerpt, '      '));
    }
    if (cl?.workspaceTitle) {
      lines.push(xmlDataTag('n_workspace_title', cl.workspaceTitle, '      '));
    }
    if (cl?.workspacePath) {
      lines.push(xmlDataTag('n_workspace_path', cl.workspacePath, '      '));
    }
    lines.push(xmlDataTag('n_x', pos.x, '      '));
    lines.push(xmlDataTag('n_y', pos.y, '      '));
    lines.push(xmlDataTag('n_lx', roundCoord(node.lx), '      '));
    lines.push(xmlDataTag('n_ly', roundCoord(node.ly), '      '));
    lines.push(xmlDataTag('n_created_at', Math.trunc(finiteNumber(node.createdAt, 0)), '      '));
    lines.push(xmlDataTag('n_updated_at', Math.trunc(finiteNumber(node.updatedAt, 0)), '      '));
    lines.push('    </node>');
  }

  const usedEdgeIds = new Set<string>();
  for (let i = 0; i < validEdges.length; i++) {
    const edge = validEdges[i]!;
    const sourceId = xmlNodeIdMap.get(edge.from);
    const targetId = xmlNodeIdMap.get(edge.to);
    if (!sourceId || !targetId) continue;

    const xmlEdgeId = allocateUniqueId(edge.id, usedEdgeIds, `edge_${i + 1}`);
    const fromNode = nodeMap.get(edge.from);
    const toNode = nodeMap.get(edge.to);

    lines.push(
      `    <edge id="${escapeXml(xmlEdgeId)}" source="${escapeXml(sourceId)}" target="${escapeXml(targetId)}">`,
    );
    lines.push(xmlDataTag('e_label', edge.label, '      '));
    lines.push(xmlDataTag('e_cross', edge.cross, '      '));
    lines.push(xmlDataTag('e_kind', edge.cross ? 'cross-sector-bridge' : 'derivation', '      '));
    lines.push(xmlDataTag('e_source_cluster', fromNode?.cluster ?? '', '      '));
    lines.push(xmlDataTag('e_target_cluster', toNode?.cluster ?? '', '      '));
    lines.push('    </edge>');
  }

  lines.push('  </graph>');
  lines.push('</graphml>');
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// JSON Canvas 1.0 (Obsidian Canvas Specification: https://jsoncanvas.org/spec/1.0/)
// ---------------------------------------------------------------------------

const CANVAS_CARD_BASE_W = 260;
const CANVAS_CARD_WIDE_W = 300;
const CANVAS_CARD_MIN_H = 110;
const CANVAS_CARD_MAX_H = 380;
const CANVAS_NODE_GAP_X = 48;
const CANVAS_NODE_GAP_Y = 64;
const CANVAS_GROUP_PAD_X = 48;
const CANVAS_GROUP_PAD_TOP = 72;
const CANVAS_GROUP_PAD_BOTTOM = 48;
const CANVAS_EMPTY_GROUP_W = 300;
const CANVAS_EMPTY_GROUP_H = 140;
const CANVAS_GROUP_GAP_X = 120;
const CANVAS_GROUP_GAP_Y = 120;

function estimateVisualLineCount(markdown: string, cardWidth: number): number {
  const approxCols = Math.max(20, Math.floor((cardWidth - 36) / 7.5));
  let visualLines = 0;
  for (const rawLine of markdown.split(/\r?\n/)) {
    if (rawLine.length === 0) {
      visualLines += 0.6;
      continue;
    }
    let cols = 0;
    for (const ch of rawLine) {
      cols += ch.charCodeAt(0) > 0x7f ? 1.85 : 1;
    }
    visualLines += Math.max(1, Math.ceil(cols / approxCols));
  }
  return visualLines;
}

function formatJsonCanvasNodeMarkdown(
  node: GraphNode,
  cluster: SectorCluster | undefined,
  depth: number,
  ephemeral: boolean,
): string {
  const badges: string[] = [];
  if (node.isRoot) badges.push('ORIGIN');
  if (node.pinned) badges.push('PINNED');
  if (ephemeral) badges.push('EPHEMERAL');
  if (cluster?.signalLost) badges.push('SIGNAL LOST');

  const badgeSuffix = badges.length > 0 ? ` [${badges.join(' / ')}]` : '';
  const lines: string[] = [`### ${node.id}${badgeSuffix}`];

  const metaParts: string[] = [
    `\`${node.code}\``,
    node.isRoot ? 'L0' : `L${depth}`,
    `${node.userTurns}T`,
  ];
  if (node.spawnKind) metaParts.push(node.spawnKind);
  lines.push(metaParts.join(' · '));

  const cleanTitle = node.title.trim();
  if (cleanTitle && cleanTitle !== node.id && !cleanTitle.startsWith(`${node.id}（`)) {
    lines.push(`**${cleanTitle}**`);
  }

  const excerpt = node.sourceExcerpt?.trim();
  if (excerpt) {
    const quoted = excerpt
      .split(/\r?\n/)
      .map((line) => `> ${line}`)
      .join('\n');
    lines.push('', quoted);
  }

  const note = node.note?.trim();
  if (note) {
    lines.push('', '**NOTE**', note);
  }

  return lines.join('\n');
}

function computeCanvasCardSize(node: GraphNode, markdown: string): { readonly w: number; readonly h: number } {
  const hasRichText = Boolean(
    (node.note && node.note.trim().length > 0) ||
      (node.sourceExcerpt && node.sourceExcerpt.trim().length > 0),
  );
  const w = node.isRoot || hasRichText ? CANVAS_CARD_WIDE_W : CANVAS_CARD_BASE_W;
  const visualLines = estimateVisualLineCount(markdown, w);
  const rawH = Math.round(48 + visualLines * 22);
  const h = Math.max(CANVAS_CARD_MIN_H, Math.min(CANVAS_CARD_MAX_H, rawH));
  return { w, h };
}

interface PlacedCanvasCardLocal {
  readonly node: GraphNode;
  readonly text: string;
  readonly localX: number;
  readonly localY: number;
  readonly width: number;
  readonly height: number;
  readonly color?: JsonCanvasColor;
}

interface ClusterCanvasBlock {
  readonly clusterId: string;
  readonly label: string;
  readonly color?: JsonCanvasColor;
  readonly width: number;
  readonly height: number;
  readonly cards: readonly PlacedCanvasCardLocal[];
}

function layoutClusterCanvasBlock(
  cluster: SectorCluster | undefined,
  clusterId: string,
  clusterNodes: readonly GraphNode[],
  allNodes: readonly GraphNode[],
  globalNodeMap: ReadonlyMap<string, GraphNode>,
): ClusterCanvasBlock {
  const labelParts: string[] = [];
  if (cluster) {
    labelParts.push(`${cluster.code} ${cluster.shortName}`);
    if (cluster.enTag) labelParts.push(cluster.enTag);
    if (cluster.workspaceTitle) labelParts.push(`@${cluster.workspaceTitle}`);
    if (cluster.signalLost) labelParts.push('[SIGNAL LOST]');
  } else {
    labelParts.push(clusterId);
  }
  const label = labelParts.join(' · ');
  const groupColor: JsonCanvasColor | undefined = cluster?.signalLost ? '1' : undefined;

  if (clusterNodes.length === 0) {
    return {
      clusterId,
      label,
      ...(groupColor ? { color: groupColor } : {}),
      width: CANVAS_EMPTY_GROUP_W,
      height: CANVAS_EMPTY_GROUP_H,
      cards: [],
    };
  }

  const localNodeMap = new Map<string, GraphNode>(clusterNodes.map((n) => [n.id, n]));
  const primaryRoot =
    (cluster ? localNodeMap.get(cluster.rootId) : undefined) ??
    clusterNodes.find((n) => n.isRoot) ??
    clusterNodes[0]!;

  // Prepare text + size for each node
  const cardMeta = new Map<
    string,
    { readonly text: string; readonly w: number; readonly h: number; readonly color?: JsonCanvasColor }
  >();
  for (const n of clusterNodes) {
    const depth = computeNodeDepth(n, globalNodeMap);
    const ephemeral = isEphemeralNode(n, allNodes);
    const text = formatJsonCanvasNodeMarkdown(n, cluster, depth, ephemeral);
    const { w, h } = computeCanvasCardSize(n, text);
    let color: JsonCanvasColor | undefined;
    if (cluster?.signalLost) color = '1';
    else if (n.isRoot) color = '4';
    else if (n.pinned) color = '5';
    cardMeta.set(n.id, { text, w, h, ...(color ? { color } : {}) });
  }

  // Build clean in-cluster forest (guaranteed acyclic, covers every node once)
  const childrenByParent = new Map<string, string[]>();
  for (const n of clusterNodes) {
    if (n.id === primaryRoot.id || !n.parent || !localNodeMap.has(n.parent)) continue;
    const list = childrenByParent.get(n.parent) ?? [];
    list.push(n.id);
    childrenByParent.set(n.parent, list);
  }

  const treeChildren = new Map<string, string[]>();
  const depthInTree = new Map<string, number>();
  const visited = new Set<string>();
  const roots: string[] = [];

  const buildSpanningTree = (rootId: string): void => {
    if (visited.has(rootId)) return;
    roots.push(rootId);
    const queue: { id: string; depth: number }[] = [{ id: rootId, depth: 0 }];
    visited.add(rootId);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      depthInTree.set(cur.id, cur.depth);
      const rawKids = childrenByParent.get(cur.id) ?? [];
      const keptKids: string[] = [];
      for (const kid of rawKids) {
        if (visited.has(kid)) continue;
        visited.add(kid);
        keptKids.push(kid);
        queue.push({ id: kid, depth: cur.depth + 1 });
      }
      treeChildren.set(cur.id, keptKids);
    }
  };

  buildSpanningTree(primaryRoot.id);
  for (const n of clusterNodes) {
    if (!visited.has(n.id)) {
      buildSpanningTree(n.id);
    }
  }

  // Compute max card height per tree depth so sibling levels align cleanly without vertical overlap
  const rowMaxH = new Map<number, number>();
  for (const n of clusterNodes) {
    const d = depthInTree.get(n.id) ?? 0;
    const h = cardMeta.get(n.id)?.h ?? CANVAS_CARD_MIN_H;
    const prev = rowMaxH.get(d) ?? 0;
    if (h > prev) rowMaxH.set(d, h);
  }

  const maxDepth = Math.max(0, ...rowMaxH.keys());
  const rowTopY = new Map<number, number>();
  let cursorY = CANVAS_GROUP_PAD_TOP;
  for (let d = 0; d <= maxDepth; d++) {
    rowTopY.set(d, cursorY);
    cursorY += (rowMaxH.get(d) ?? CANVAS_CARD_MIN_H) + CANVAS_NODE_GAP_Y;
  }

  // Bottom-up subtree widths
  const subtreeW = new Map<string, number>();
  const measureSubtree = (id: string): number => {
    const cached = subtreeW.get(id);
    if (cached !== undefined) return cached;
    const ownW = cardMeta.get(id)?.w ?? CANVAS_CARD_BASE_W;
    const kids = treeChildren.get(id) ?? [];
    if (kids.length === 0) {
      subtreeW.set(id, ownW);
      return ownW;
    }
    let kidsSpan = 0;
    for (let i = 0; i < kids.length; i++) {
      if (i > 0) kidsSpan += CANVAS_NODE_GAP_X;
      kidsSpan += measureSubtree(kids[i]!);
    }
    const span = Math.max(ownW, kidsSpan);
    subtreeW.set(id, span);
    return span;
  };

  for (const rid of roots) {
    measureSubtree(rid);
  }

  // Top-down integer placement inside group local coordinates
  const cards: PlacedCanvasCardLocal[] = [];
  const placeNode = (id: string, spanLeftX: number): void => {
    const node = localNodeMap.get(id);
    const meta = cardMeta.get(id);
    if (!node || !meta) return;

    const spanW = subtreeW.get(id) ?? meta.w;
    const depth = depthInTree.get(id) ?? 0;
    const localX = Math.round(spanLeftX + (spanW - meta.w) * 0.5);
    const localY = Math.round(rowTopY.get(depth) ?? CANVAS_GROUP_PAD_TOP);

    cards.push({
      node,
      text: meta.text,
      localX,
      localY,
      width: meta.w,
      height: meta.h,
      ...(meta.color ? { color: meta.color } : {}),
    });

    const kids = treeChildren.get(id) ?? [];
    if (kids.length === 0) return;

    let kidsTotalW = 0;
    for (let i = 0; i < kids.length; i++) {
      if (i > 0) kidsTotalW += CANVAS_NODE_GAP_X;
      kidsTotalW += subtreeW.get(kids[i]!) ?? CANVAS_CARD_BASE_W;
    }
    let childLeftX = spanLeftX + (spanW - kidsTotalW) * 0.5;
    for (const kid of kids) {
      const kw = subtreeW.get(kid) ?? CANVAS_CARD_BASE_W;
      placeNode(kid, childLeftX);
      childLeftX += kw + CANVAS_NODE_GAP_X;
    }
  };

  let forestCursorX = CANVAS_GROUP_PAD_X;
  for (let i = 0; i < roots.length; i++) {
    const rid = roots[i]!;
    if (i > 0) forestCursorX += CANVAS_NODE_GAP_X;
    placeNode(rid, forestCursorX);
    forestCursorX += subtreeW.get(rid) ?? CANVAS_CARD_BASE_W;
  }

  // Tight integer bounding box + symmetric padding
  let maxRight = CANVAS_EMPTY_GROUP_W - CANVAS_GROUP_PAD_X;
  let maxBottom = CANVAS_EMPTY_GROUP_H - CANVAS_GROUP_PAD_BOTTOM;
  for (const card of cards) {
    if (card.localX + card.width > maxRight) maxRight = card.localX + card.width;
    if (card.localY + card.height > maxBottom) maxBottom = card.localY + card.height;
  }

  return {
    clusterId,
    label,
    ...(groupColor ? { color: groupColor } : {}),
    width: Math.ceil(maxRight + CANVAS_GROUP_PAD_X),
    height: Math.ceil(maxBottom + CANVAS_GROUP_PAD_BOTTOM),
    cards,
  };
}

function chooseCanvasEdgeSides(
  fromBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  toBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  isCross: boolean,
): { readonly fromSide: JsonCanvasSide; readonly toSide: JsonCanvasSide } {
  if (!isCross && toBox.y >= fromBox.y + fromBox.height) {
    return { fromSide: 'bottom', toSide: 'top' };
  }
  const fcx = fromBox.x + fromBox.width * 0.5;
  const fcy = fromBox.y + fromBox.height * 0.5;
  const tcx = toBox.x + toBox.width * 0.5;
  const tcy = toBox.y + toBox.height * 0.5;
  const dx = tcx - fcx;
  const dy = tcy - fcy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { fromSide: 'right', toSide: 'left' } : { fromSide: 'left', toSide: 'right' };
  }
  return dy >= 0 ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' };
}

/**
 * Builds an Obsidian JSON Canvas 1.0 compliant document object with strict zero-overlap layout:
 * - Each SectorCluster becomes a `type: "group"` node (ordered before text nodes for z-index)
 * - Each GraphNode becomes a `type: "text"` card cleanly laid out inside its parent group rectangle
 * - All valid derivation edges and cross-sector bridges are mapped to `edges`
 */
export function buildJsonCanvasDocument(
  graph: WorkspaceGraph,
  _options: GraphExportOptions = {},
): JsonCanvasDocument {
  const clusters = getSortedClusters(graph);
  const nodeMap = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));
  const validEdges = getValidEdges(graph, nodeMap);

  const nodesByCluster = new Map<string, GraphNode[]>();
  for (const node of graph.nodes) {
    const list = nodesByCluster.get(node.cluster) ?? [];
    list.push(node);
    nodesByCluster.set(node.cluster, list);
  }

  const orderedClusterIds: string[] = clusters.map((c) => c.id);
  for (const cid of nodesByCluster.keys()) {
    if (!graph.clusters[cid]) orderedClusterIds.push(cid);
  }

  if (orderedClusterIds.length === 0) {
    return { nodes: [], edges: [] };
  }

  const blocks: ClusterCanvasBlock[] = orderedClusterIds.map((cid) =>
    layoutClusterCanvasBlock(
      graph.clusters[cid],
      cid,
      nodesByCluster.get(cid) ?? [],
      graph.nodes,
      nodeMap,
    ),
  );

  // Adaptive elastic grid: guarantees zero overlap between any two groups
  const count = blocks.length;
  const cols =
    count <= 4 ? Math.min(2, count) : count <= 9 ? 3 : Math.min(6, Math.ceil(Math.sqrt(count)));
  const rows = Math.ceil(count / cols);
  const colW = new Array<number>(cols).fill(0);
  const rowH = new Array<number>(rows).fill(0);

  blocks.forEach((blk, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    if (blk.width > (colW[c] ?? 0)) colW[c] = blk.width;
    if (blk.height > (rowH[r] ?? 0)) rowH[r] = blk.height;
  });

  const colLeftX: number[] = [];
  let curX = 0;
  for (let c = 0; c < cols; c++) {
    colLeftX.push(curX);
    curX += (colW[c] ?? CANVAS_EMPTY_GROUP_W) + CANVAS_GROUP_GAP_X;
  }

  const rowTopY: number[] = [];
  let curY = 0;
  for (let r = 0; r < rows; r++) {
    rowTopY.push(curY);
    curY += (rowH[r] ?? CANVAS_EMPTY_GROUP_H) + CANVAS_GROUP_GAP_Y;
  }

  const usedNodeIds = new Set<string>();
  const groupNodes: JsonCanvasGroupNode[] = [];
  const textNodes: JsonCanvasTextNode[] = [];
  const canvasNodeByGraphId = new Map<string, JsonCanvasTextNode>();

  blocks.forEach((blk, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    const gx = Math.round(colLeftX[c] ?? 0);
    const gy = Math.round(rowTopY[r] ?? 0);

    const groupId = allocateUniqueId(
      `group-${sanitizeFilenameSegment(blk.clusterId)}`,
      usedNodeIds,
      `group-${idx + 1}`,
    );

    const groupNode: JsonCanvasGroupNode = {
      id: groupId,
      type: 'group',
      x: gx,
      y: gy,
      width: blk.width,
      height: blk.height,
      label: blk.label,
      ...(blk.color ? { color: blk.color } : {}),
    };
    groupNodes.push(groupNode);

    blk.cards.forEach((card, cardIdx) => {
      const nodeSlug = sanitizeFilenameSegment(`${blk.clusterId}-${card.node.code}`);
      const textNodeId = allocateUniqueId(
        `node-${nodeSlug}`,
        usedNodeIds,
        `node-${idx + 1}-${cardIdx + 1}`,
      );
      const textNode: JsonCanvasTextNode = {
        id: textNodeId,
        type: 'text',
        x: Math.round(gx + card.localX),
        y: Math.round(gy + card.localY),
        width: card.width,
        height: card.height,
        text: card.text,
        ...(card.color ? { color: card.color } : {}),
      };
      textNodes.push(textNode);
      canvasNodeByGraphId.set(card.node.id, textNode);
    });
  });

  const usedEdgeIds = new Set<string>();
  const canvasEdges: JsonCanvasEdge[] = [];

  validEdges.forEach((edge, idx) => {
    const fromNode = canvasNodeByGraphId.get(edge.from);
    const toNode = canvasNodeByGraphId.get(edge.to);
    if (!fromNode || !toNode) return;

    const edgeId = allocateUniqueId(
      `edge-${sanitizeFilenameSegment(edge.id)}`,
      usedEdgeIds,
      `edge-${idx + 1}`,
    );
    const { fromSide, toSide } = chooseCanvasEdgeSides(fromNode, toNode, edge.cross);
    const label = edge.label.trim();

    canvasEdges.push({
      id: edgeId,
      fromNode: fromNode.id,
      toNode: toNode.id,
      fromSide,
      toSide,
      fromEnd: 'none',
      toEnd: 'arrow',
      ...(edge.cross ? { color: '2' as const } : {}),
      ...(label ? { label } : {}),
    });
  });

  // Group nodes come before text nodes so cards render on top of their enclosing groups
  return {
    nodes: [...groupNodes, ...textNodes],
    edges: canvasEdges,
  };
}

/**
 * Serializes a WorkspaceGraph into formatted JSON Canvas 1.0 text (`.canvas`).
 */
export function serializeGraphToJsonCanvas(
  graph: WorkspaceGraph,
  options: GraphExportOptions = {},
): string {
  const doc = buildJsonCanvasDocument(graph, options);
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/**
 * Computes stats and builds a complete export payload (filename, MIME type, content)
 * for the requested standard graph format.
 */
export function buildGraphExportPayload(
  graph: WorkspaceGraph,
  format: GraphExportFormat,
  options: GraphExportOptions = {},
): GraphExportPayload {
  const clusters = getSortedClusters(graph);
  const nodeMap = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));
  const validEdges = getValidEdges(graph, nodeMap);
  const crossEdgeCount = validEdges.filter((e) => e.cross).length;

  const content =
    format === 'graphml'
      ? serializeGraphToGraphML(graph, options)
      : serializeGraphToJsonCanvas(graph, options);

  return {
    format,
    filename: buildExportFilename(graph, format, options.exportedAt),
    mimeType:
      format === 'graphml'
        ? 'application/graphml+xml;charset=utf-8'
        : 'application/json;charset=utf-8',
    content,
    stats: {
      clusterCount: clusters.length,
      nodeCount: graph.nodes.length,
      edgeCount: validEdges.length,
      crossEdgeCount,
    },
  };
}
