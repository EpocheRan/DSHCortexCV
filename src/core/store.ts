import {
  assertValidWorkspaceGraph,
  computeNodeDepth,
  estimateTranscriptTokens,
  getNodeChildrenCount,
  isEphemeralNode,
  isHiddenByFold,
  type ChatMessage,
  type GraphEdge,
  type GraphNode,
  type SectorCluster,
  type SessionTranscript,
  type WorkspaceGraph,
} from '../contracts/graph.schema.js';
import type { ExtractedConcept } from '../contracts/bridge.schema.js';
import {
  computeMacroClusterGeometry,
  computeTidyClusterLayout,
  findCleanLocalPosition,
} from './layout.js';

export type CortexStoreListener = (event: CortexStoreChangeEvent) => void;

export interface CortexStoreChangeEvent {
  readonly kind:
    | 'hydrate'
    | 'teleport'
    | 'spawn'
    | 'turn'
    | 'concepts'
    | 'pin'
    | 'fold'
    | 'note'
    | 'edge'
    | 'gc'
    | 'prune'
    | 'cluster-fold'
    | 'sector-create'
    | 'sector-delete'
    | 'signal-lost';
  readonly prevNodeId?: string | null;
  readonly activeNodeId: string;
  readonly affectedIds?: readonly string[];
  readonly skipPersist?: boolean;
  readonly preserveCamera?: boolean;
}

export interface SpawnNodeOptions {
  readonly term: string;
  readonly spawnKind: string;
  readonly edgeLabel?: string;
  readonly parentNodeId?: string;
  readonly initialAssistantText?: string;
  readonly quickAsk?: string;
  readonly sessionId?: string;
  readonly sourceExcerpt?: string;
  readonly concepts?: readonly ExtractedConcept[];
  readonly skipPersist?: boolean;
}

export interface SpawnNodeResult {
  readonly created: boolean;
  readonly node: GraphNode;
  readonly prevNodeId: string;
}

export function sanitizeEdgeLabel(rawLabel: string): string {
  const cleaned = rawLabel
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\/+/, '')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > 24 ? cleaned.slice(0, 24).trim() : cleaned;
}

const GENERIC_PLACEHOLDER_RE = /^(?:待探索主题|当前会话|新会话|未命名会话|New Session|会话-\d+(?:-\d+)?)$/i;

export function isGenericNodeName(name: string): boolean {
  return GENERIC_PLACEHOLDER_RE.test(name.trim());
}

export function extractKnowledgeNodeName(rawText: string | undefined): string {
  if (!rawText) return '';
  let text = rawText.replace(/\s+/g, ' ').trim();
  if (!text) return '';

  // Remove outer quotes/brackets
  text = text.replace(/^[「『“"'《【]+|[」』”"'》】]+$/g, '').trim();

  // Strip common Chinese/English question prefixes
  text = text
    .replace(
      /^(?:请问|请帮我|帮我|请你|你能|我想了解|想了解一下|介绍一下|请介绍|解释一下|请解释|什么是|啥是|何谓|为什么|为何|如何理解|怎么理解|如何|怎么|关于|讲讲|说说|聊聊|what\s+is\s+|what\s+are\s+|explain\s+|how\s+does\s+)/i,
      '',
    )
    .trim();

  // Strip trailing punctuation, question tails, and auto-title descriptor suffixes
  text = text
    .replace(
      /(?:的定义(?:和|与|及)?(?:含义|特点|特征|分类|作用|概念|构成)?|的含义(?:与|和)?(?:特点|解释|定义)?|的概念(?:与|和)?(?:特点|解析)?|的特点|的特征|的解释|的介绍|的原理|的意思|的作用|的意义|的分类|的概述|的解析|的构成|简介|概述|解析|定义|含义|是什么|是怎么回事|吗|呢|呀|吧|[？?!！。，,：:]+)+$/g,
      '',
    )
    .trim();

  // Re-strip quotes exposed after prefix/suffix removal
  text = text.replace(/^[「『“"'《【]+|[」』”"'》】]+$/g, '').trim();

  if (text.length < 2) return '';
  return text.length > 14 ? text.slice(0, 14) : text;
}

function cloneJson<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

export class CortexStore {
  private graph: WorkspaceGraph;
  private transcripts: Map<string, SessionTranscript>;
  private prevVisitedNodeId: string | null = null;
  private lastTransition: { fromId: string; toId: string; at: number } | null = null;
  private savedLocalViewport: { clusterId: string; tx: number; ty: number; k: number } | null =
    null;
  private listeners = new Set<CortexStoreListener>();
  private edgeSeq: number;
  private nodeSeq: number;

  constructor(
    initialGraph: WorkspaceGraph,
    initialTranscripts: Readonly<Record<string, SessionTranscript>> = {},
  ) {
    this.graph = assertValidWorkspaceGraph(cloneJson(initialGraph));
    this.transcripts = new Map(
      Object.entries(initialTranscripts).map(([sid, tr]) => [sid, cloneJson(tr)]),
    );
    this.edgeSeq = this.graph.edges.length + 1;
    this.nodeSeq = this.graph.nodes.length + 1;
  }

  subscribe(listener: CortexStoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private nodeMapCache: Map<string, GraphNode> | null = null;
  private sessionMapCache: Map<string, GraphNode> | null = null;
  private topologyIndexCache: {
    readonly clusterNodes: Map<string, GraphNode[]>;
    readonly childrenCount: Map<string, number>;
    readonly crossCount: Map<string, number>;
    readonly bridgePartners: Map<string, Set<string>>;
  } | null = null;
  private readonly metricsCache = new Map<
    string,
    {
      depth: number;
      ephemeral: boolean;
      hiddenByFold: boolean;
      childrenCount: number;
      crossCount: number;
      tokenEstimate: number;
      messageCount: number;
    }
  >();

  private invalidateDerivedCaches(): void {
    this.nodeMapCache = null;
    this.sessionMapCache = null;
    this.topologyIndexCache = null;
    this.metricsCache.clear();
  }

  private ensureTopologyIndexes(): NonNullable<CortexStore['topologyIndexCache']> {
    if (this.topologyIndexCache) return this.topologyIndexCache;
    const nodeMap = this.getNodeMap();
    const clusterNodes = new Map<string, GraphNode[]>();
    const childrenCount = new Map<string, number>();
    const crossCount = new Map<string, number>();
    const bridgePartners = new Map<string, Set<string>>();

    for (const n of this.graph.nodes) {
      let bucket = clusterNodes.get(n.cluster);
      if (!bucket) {
        bucket = [];
        clusterNodes.set(n.cluster, bucket);
      }
      bucket.push(n);
      if (n.parent) {
        childrenCount.set(n.parent, (childrenCount.get(n.parent) ?? 0) + 1);
      }
    }

    for (const e of this.graph.edges) {
      if (!e.cross) continue;
      crossCount.set(e.from, (crossCount.get(e.from) ?? 0) + 1);
      crossCount.set(e.to, (crossCount.get(e.to) ?? 0) + 1);
      const fromNode = nodeMap.get(e.from);
      const toNode = nodeMap.get(e.to);
      if (fromNode && toNode && fromNode.cluster !== toNode.cluster) {
        let sFrom = bridgePartners.get(fromNode.cluster);
        if (!sFrom) {
          sFrom = new Set<string>();
          bridgePartners.set(fromNode.cluster, sFrom);
        }
        sFrom.add(toNode.cluster);
        let sTo = bridgePartners.get(toNode.cluster);
        if (!sTo) {
          sTo = new Set<string>();
          bridgePartners.set(toNode.cluster, sTo);
        }
        sTo.add(fromNode.cluster);
      }
    }

    this.topologyIndexCache = { clusterNodes, childrenCount, crossCount, bridgePartners };
    return this.topologyIndexCache;
  }

  private emit(event: CortexStoreChangeEvent): void {
    if (event.kind !== 'teleport') {
      this.invalidateDerivedCaches();
    }
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  getGraph(): WorkspaceGraph {
    return this.graph;
  }

  consumeRecentTransition(
    maxAgeMs = 1500,
  ): { readonly fromId: string; readonly toId: string } | null {
    const tr = this.lastTransition;
    if (!tr) return null;
    if (Date.now() - tr.at > maxAgeMs) {
      this.lastTransition = null;
      return null;
    }
    this.lastTransition = null;
    return { fromId: tr.fromId, toId: tr.toId };
  }

  getSavedLocalViewport(
    clusterId: string,
  ): { readonly tx: number; readonly ty: number; readonly k: number } | null {
    if (!this.savedLocalViewport || this.savedLocalViewport.clusterId !== clusterId) return null;
    return {
      tx: this.savedLocalViewport.tx,
      ty: this.savedLocalViewport.ty,
      k: this.savedLocalViewport.k,
    };
  }

  setSavedLocalViewport(clusterId: string, tx: number, ty: number, k: number): void {
    this.savedLocalViewport = { clusterId, tx, ty, k };
  }

  getGraphSnapshot(): WorkspaceGraph {
    return assertValidWorkspaceGraph(cloneJson(this.graph));
  }

  getSnapshot(): { graph: WorkspaceGraph; transcripts: Record<string, SessionTranscript> } {
    const transcriptsObj: Record<string, SessionTranscript> = {};
    for (const [sid, tr] of this.transcripts.entries()) {
      transcriptsObj[sid] = cloneJson(tr);
    }
    return {
      graph: assertValidWorkspaceGraph(cloneJson(this.graph)),
      transcripts: transcriptsObj,
    };
  }

  hydrateGraphOnly(graph: WorkspaceGraph): void {
    this.graph = assertValidWorkspaceGraph(cloneJson(graph));
    this.prevVisitedNodeId = null;
    this.invalidateDerivedCaches();
    this.emit({ kind: 'hydrate', activeNodeId: this.graph.activeNodeId });
  }

  hydrate(
    graph: WorkspaceGraph,
    transcripts: Readonly<Record<string, SessionTranscript>>,
  ): void {
    this.graph = assertValidWorkspaceGraph(cloneJson(graph));
    this.transcripts = new Map(
      Object.entries(transcripts).map(([sid, tr]) => [sid, cloneJson(tr)]),
    );
    this.prevVisitedNodeId = null;
    this.invalidateDerivedCaches();
    this.emit({ kind: 'hydrate', activeNodeId: this.graph.activeNodeId });
  }

  getNodeMap(): Map<string, GraphNode> {
    if (!this.nodeMapCache || this.nodeMapCache.size !== this.graph.nodes.length) {
      this.nodeMapCache = new Map(this.graph.nodes.map((n) => [n.id, n]));
    }
    return this.nodeMapCache;
  }

  getNode(id: string): GraphNode | undefined {
    return this.getNodeMap().get(id);
  }

  getNodeBySessionId(sessionId: string): GraphNode | undefined {
    if (!this.sessionMapCache || this.sessionMapCache.size !== this.graph.nodes.length) {
      const m = new Map<string, GraphNode>();
      for (const n of this.graph.nodes) {
        m.set(n.sessionId, n);
      }
      this.sessionMapCache = m;
    }
    return this.sessionMapCache.get(sessionId);
  }

  /**
   * Point a graph node at a replacement DSH session and carry its cached transcript along.
   * Used when a legacy graph child is re-forked as a proper side session under its root.
   * @returns true when the old session id belonged to a node and the new id is free.
   */
  reassignNodeSessionId(oldSessionId: string, newSessionId: string): boolean {
    if (!oldSessionId || !newSessionId || oldSessionId === newSessionId) return false;
    const node = this.getNodeBySessionId(oldSessionId);
    if (!node) return false;
    const conflicting = this.getNodeBySessionId(newSessionId);
    if (conflicting && conflicting !== node) return false;

    node.sessionId = newSessionId;
    const transcript = this.transcripts.get(oldSessionId);
    this.transcripts.delete(oldSessionId);
    this.transcripts.set(
      newSessionId,
      transcript ? { ...transcript, sessionId: newSessionId } : { sessionId: newSessionId, messages: [] },
    );
    this.invalidateDerivedCaches();
    this.emit({ kind: 'hydrate', activeNodeId: this.graph.activeNodeId, affectedIds: [node.id] });
    return true;
  }

  renameNode(oldId: string, desiredName: string, fullTitle?: string): GraphNode | undefined {
    const node = this.getNode(oldId);
    if (!node) return undefined;
    const clean = desiredName.trim();
    if (!clean || clean === oldId) {
      if (fullTitle && fullTitle.trim()) node.title = fullTitle.trim();
      return node;
    }

    // Avoid id collision with another node
    let finalId = clean;
    if (this.getNode(finalId) && finalId !== oldId) {
      let suffix = 2;
      while (this.getNode(`${clean}·${suffix}`)) suffix += 1;
      finalId = `${clean}·${suffix}`;
    }

    node.id = finalId;
    if (fullTitle && fullTitle.trim()) {
      node.title = fullTitle.trim();
    } else if (isGenericNodeName(node.title) || node.title.startsWith(oldId)) {
      node.title = `${finalId}（起源母体）`;
    }
    node.updatedAt = Date.now();

    for (const child of this.graph.nodes) {
      if (child.parent === oldId) child.parent = finalId;
    }
    for (const edge of this.graph.edges) {
      if (edge.from === oldId) edge.from = finalId;
      if (edge.to === oldId) edge.to = finalId;
    }

    const cl = this.graph.clusters[node.cluster];
    if (cl && cl.rootId === oldId) {
      cl.rootId = finalId;
      cl.shortName = finalId.length > 8 ? finalId.slice(0, 8) : finalId;
      cl.slogan = `TOPIC // ${cl.shortName}`;
    }

    if (this.graph.activeNodeId === oldId) {
      this.graph.activeNodeId = finalId;
    }
    if (this.prevVisitedNodeId === oldId) {
      this.prevVisitedNodeId = finalId;
    }

    this.emit({ kind: 'hydrate', activeNodeId: this.graph.activeNodeId, affectedIds: [finalId] });
    return node;
  }

  bindOrCreateSessionOrigin(sessionId: string, rawTitle?: string): GraphNode {
    const knowledgeName = extractKnowledgeNodeName(rawTitle);
    const existing = this.getNodeBySessionId(sessionId);
    if (existing) {
      if (knowledgeName && isGenericNodeName(existing.id)) {
        this.renameNode(existing.id, knowledgeName, rawTitle);
      }
      if (this.graph.activeNodeId !== existing.id) {
        this.teleportTo(existing.id);
      }
      return existing;
    }

    const cleanTitle = (rawTitle ?? '').trim();
    const label = knowledgeName || '待探索主题';

    // Claim placeholder initial origin node when graph has not been populated yet
    if (
      this.graph.nodes.length === 1 &&
      this.graph.nodes[0] &&
      (this.graph.nodes[0].sessionId === 'sess-live-origin' ||
        isGenericNodeName(this.graph.nodes[0].id))
    ) {
      const placeholder = this.graph.nodes[0];
      const oldSessionId = placeholder.sessionId;
      placeholder.sessionId = sessionId;
      const oldTr = this.transcripts.get(oldSessionId);
      this.transcripts.delete(oldSessionId);
      this.transcripts.set(sessionId, oldTr ? { ...oldTr, sessionId } : { sessionId, messages: [] });
      this.renameNode(placeholder.id, label, cleanTitle || `${label}（起源母体）`);
      return placeholder;
    }

    // If no real knowledge topic name yet, keep focus on current active node instead of spawning a generic placeholder sector
    if (!knowledgeName) {
      return this.getActiveNode();
    }

    const cl = this.createSector(
      label,
      label.length > 8 ? label.slice(0, 8) : label,
      'TOPIC',
    );
    const createdRoot = this.getNode(cl.rootId)!;
    const oldSessionId = createdRoot.sessionId;
    createdRoot.sessionId = sessionId;
    if (cleanTitle) createdRoot.title = cleanTitle;
    const tr = this.transcripts.get(oldSessionId);
    this.transcripts.delete(oldSessionId);
    this.transcripts.set(sessionId, tr ? { ...tr, sessionId } : { sessionId, messages: [] });
    this.emit({ kind: 'hydrate', activeNodeId: createdRoot.id });
    return createdRoot;
  }

  hasNodes(): boolean {
    return this.graph.nodes.length > 0;
  }

  getActiveNodeOrNull(): GraphNode | null {
    if (this.graph.nodes.length === 0) return null;
    return this.getNode(this.graph.activeNodeId) ?? this.graph.nodes[0] ?? null;
  }

  getActiveNode(): GraphNode {
    const active = this.getActiveNodeOrNull();
    if (!active) {
      throw new Error('WorkspaceGraph has no nodes');
    }
    return active;
  }

  isSessionCortexified(sessionId: string | undefined): boolean {
    if (!sessionId) return false;
    return this.getNodeBySessionId(sessionId) !== undefined;
  }

  getRootSectorForSession(sessionId: string | undefined): {
    cluster: SectorCluster;
    rootNode: GraphNode;
    childCount: number;
  } | null {
    if (!sessionId) return null;
    const node = this.getNodeBySessionId(sessionId);
    if (!node || !node.isRoot) return null;
    const cluster = this.graph.clusters[node.cluster];
    if (!cluster) return null;
    const childCount = Math.max(0, this.getClusterNodes(cluster.id).length - 1);
    return { cluster, rootNode: node, childCount };
  }

  cortexifySession(
    sessionId: string,
    rawRootTerm: string,
    rawTitle?: string,
    workspaceMeta?: { readonly workspacePath?: string; readonly workspaceTitle?: string },
  ): { cluster: SectorCluster; rootNode: GraphNode; created: boolean } {
    const existing = this.getNodeBySessionId(sessionId);
    if (existing) {
      const existingCl = this.graph.clusters[existing.cluster];
      if (existingCl) {
        if (!existingCl.workspacePath && workspaceMeta?.workspacePath?.trim()) {
          existingCl.workspacePath = workspaceMeta.workspacePath.trim();
        }
        if (!existingCl.workspaceTitle && workspaceMeta?.workspaceTitle?.trim()) {
          existingCl.workspaceTitle = workspaceMeta.workspaceTitle.trim();
        }
        this.teleportTo(existing.id);
        return { cluster: existingCl, rootNode: existing, created: false };
      }
    }

    const cleanTerm =
      extractKnowledgeNodeName(rawRootTerm) ||
      rawRootTerm.trim().slice(0, 14) ||
      extractKnowledgeNodeName(rawTitle) ||
      '未命名主题';
    const shortName = cleanTerm.length > 8 ? cleanTerm.slice(0, 8) : cleanTerm;

    const cl = this.createSector(cleanTerm, shortName, 'TOPIC');
    if (workspaceMeta?.workspacePath?.trim()) {
      cl.workspacePath = workspaceMeta.workspacePath.trim();
    }
    if (workspaceMeta?.workspaceTitle?.trim()) {
      cl.workspaceTitle = workspaceMeta.workspaceTitle.trim();
    }
    const rootNode = this.getNode(cl.rootId)!;
    const oldSessionId = rootNode.sessionId;
    rootNode.sessionId = sessionId;
    this.invalidateDerivedCaches();
    if (rawTitle && rawTitle.trim()) {
      rootNode.title = rawTitle.trim();
    }
    const oldTr = this.transcripts.get(oldSessionId);
    this.transcripts.delete(oldSessionId);
    this.transcripts.set(
      sessionId,
      oldTr ? { ...oldTr, sessionId } : { sessionId, messages: [] },
    );

    this.emit({
      kind: 'sector-create',
      activeNodeId: rootNode.id,
      affectedIds: [cl.id, rootNode.id],
    });
    return { cluster: cl, rootNode, created: true };
  }

  deleteSector(clusterId: string): {
    deletedClusterId: string;
    removedNodeIds: string[];
    childSessionIds: string[];
    rootSessionId: string | null;
  } | null {
    const cl = this.graph.clusters[clusterId];
    if (!cl) return null;

    const sectorNodes = this.getClusterNodes(clusterId);
    const removedIds = new Set(sectorNodes.map((n) => n.id));
    let rootSessionId: string | null = null;
    const childSessionIds: string[] = [];

    for (const n of sectorNodes) {
      if (n.isRoot) rootSessionId = n.sessionId;
      else childSessionIds.push(n.sessionId);
      this.transcripts.delete(n.sessionId);
    }

    delete this.graph.clusters[clusterId];
    this.graph.nodes = this.graph.nodes.filter((n) => !removedIds.has(n.id));
    this.graph.edges = this.graph.edges.filter(
      (e) => !removedIds.has(e.from) && !removedIds.has(e.to),
    );
    this.invalidateDerivedCaches();

    if (this.prevVisitedNodeId && removedIds.has(this.prevVisitedNodeId)) {
      this.prevVisitedNodeId = null;
    }
    if (removedIds.has(this.graph.activeNodeId) || !this.getNode(this.graph.activeNodeId)) {
      this.graph.activeNodeId = this.graph.nodes[0]?.id ?? '';
    }

    const removedNodeIds = [...removedIds];
    this.emit({
      kind: 'sector-delete',
      activeNodeId: this.graph.activeNodeId,
      affectedIds: [clusterId, ...removedNodeIds],
    });

    return {
      deletedClusterId: clusterId,
      removedNodeIds,
      childSessionIds,
      rootSessionId,
    };
  }

  markSectorSignalLostByRootSession(rootSessionId: string): {
    cluster: SectorCluster;
    childSessionIds: string[];
  } | null {
    const rootNode = this.graph.nodes.find(
      (n) => n.isRoot && n.sessionId === rootSessionId,
    );
    if (!rootNode) return null;
    const cl = this.graph.clusters[rootNode.cluster];
    if (!cl) return null;

    const childSessionIds = this.getClusterNodes(cl.id)
      .filter((n) => !n.isRoot)
      .map((n) => n.sessionId);

    if (cl.signalLost) {
      return { cluster: cl, childSessionIds };
    }

    cl.signalLost = true;
    this.emit({
      kind: 'signal-lost',
      activeNodeId: this.graph.activeNodeId,
      affectedIds: [cl.id, rootNode.id],
    });
    return { cluster: cl, childSessionIds };
  }

  getPrevVisitedNode(): GraphNode | null {
    if (!this.prevVisitedNodeId) return null;
    const hit = this.getNode(this.prevVisitedNodeId);
    if (!hit || hit.id === this.graph.activeNodeId) return null;
    return hit;
  }

  getCluster(clusterId: string): SectorCluster | undefined {
    return this.graph.clusters[clusterId];
  }

  getClusters(): SectorCluster[] {
    return Object.values(this.graph.clusters).sort((a, b) => a.idx - b.idx);
  }

  getClusterNodes(clusterId: string): GraphNode[] {
    return this.ensureTopologyIndexes().clusterNodes.get(clusterId) ?? [];
  }

  getBridgePartnerClusterIds(clusterId: string): ReadonlySet<string> {
    return this.ensureTopologyIndexes().bridgePartners.get(clusterId) ?? new Set<string>();
  }

  getAncestorPath(nodeId: string): string[] {
    const nodeMap = this.getNodeMap();
    const chain: string[] = [];
    const seen = new Set<string>();
    let cur = nodeMap.get(nodeId);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur.id);
      cur = cur.parent ? nodeMap.get(cur.parent) : undefined;
    }
    return chain;
  }

  getRootNodes(query = ''): GraphNode[] {
    const q = query.trim().toLowerCase();
    return this.graph.nodes
      .filter((n) => {
        if (!n.isRoot) return false;
        if (!q) return true;
        const cl = this.graph.clusters[n.cluster];
        return (
          n.id.toLowerCase().includes(q) ||
          n.title.toLowerCase().includes(q) ||
          (cl?.code.toLowerCase().includes(q) ?? false) ||
          (cl?.shortName.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => {
        const ca = this.graph.clusters[a.cluster]?.idx ?? 9999;
        const cb = this.graph.clusters[b.cluster]?.idx ?? 9999;
        return ca - cb;
      });
  }

  getTranscript(sessionId: string): SessionTranscript {
    const existing = this.transcripts.get(sessionId);
    if (existing) return existing;
    const blank: SessionTranscript = { sessionId, messages: [] };
    this.transcripts.set(sessionId, blank);
    return blank;
  }

  getNodeMetrics(nodeId: string): {
    depth: number;
    ephemeral: boolean;
    hiddenByFold: boolean;
    childrenCount: number;
    crossCount: number;
    tokenEstimate: number;
    messageCount: number;
  } {
    const cached = this.metricsCache.get(nodeId);
    if (cached) return cached;
    const nodeMap = this.getNodeMap();
    const node = nodeMap.get(nodeId);
    if (!node) {
      return {
        depth: 0,
        ephemeral: false,
        hiddenByFold: false,
        childrenCount: 0,
        crossCount: 0,
        tokenEstimate: 0,
        messageCount: 0,
      };
    }
    const indexes = this.ensureTopologyIndexes();
    const childrenCount = indexes.childrenCount.get(node.id) ?? 0;
    const crossCount = indexes.crossCount.get(node.id) ?? 0;
    const ephemeral = !node.isRoot && !node.pinned && node.userTurns === 0 && childrenCount === 0;
    const transcript = this.transcripts.get(node.sessionId);
    const computed = {
      depth: computeNodeDepth(node, nodeMap),
      ephemeral,
      hiddenByFold: isHiddenByFold(node, nodeMap),
      childrenCount,
      crossCount,
      tokenEstimate: estimateTranscriptTokens(transcript),
      messageCount: transcript?.messages.length ?? 0,
    };
    this.metricsCache.set(nodeId, computed);
    return computed;
  }

  teleportTo(targetId: string): { changed: boolean; prevNodeId: string; switchedCluster: boolean } {
    const target = this.getNode(targetId);
    const prev = this.getActiveNode();
    if (!target) {
      return { changed: false, prevNodeId: prev.id, switchedCluster: false };
    }
    // Unfold any collapsed ancestors so target becomes visible
    let unfoldedAny = false;
    let cursor: GraphNode | undefined = target;
    while (cursor && cursor.parent !== null) {
      const parentNode = this.getNode(cursor.parent);
      if (parentNode && parentNode.folded) {
        parentNode.folded = false;
        unfoldedAny = true;
      }
      cursor = parentNode;
    }
    if (unfoldedAny) {
      this.invalidateDerivedCaches();
    }

    const switchedCluster = prev.cluster !== target.cluster;
    if (prev.id !== target.id) {
      this.prevVisitedNodeId = prev.id;
      this.lastTransition = { fromId: prev.id, toId: target.id, at: Date.now() };
    }
    this.graph.activeNodeId = target.id;
    this.emit({ kind: 'teleport', prevNodeId: prev.id, activeNodeId: target.id });
    return { changed: prev.id !== target.id, prevNodeId: prev.id, switchedCluster };
  }

  jumpBackPrev(): boolean {
    const prev = this.getPrevVisitedNode();
    if (!prev) return false;
    this.teleportTo(prev.id);
    return true;
  }

  relayoutCluster(clusterId: string): void {
    const cl = this.graph.clusters[clusterId];
    if (!cl) return;
    const peers = this.getClusterNodes(clusterId);
    if (peers.length === 0) return;

    const layout = computeTidyClusterLayout(peers, cl.rootId, this.graph.edges);
    for (const node of peers) {
      const pos = layout.get(node.id);
      if (!pos) continue;
      node.lx = pos.lx;
      node.ly = pos.ly;
    }
    this.applyMacroGeometryForCluster(clusterId);
  }

  private applyMacroGeometryForCluster(clusterId: string): void {
    const cl = this.graph.clusters[clusterId];
    if (!cl) return;
    const peers = this.getClusterNodes(clusterId);
    if (peers.length === 0) return;
    const macro = computeMacroClusterGeometry(peers, cl.rootId);
    for (const node of peers) {
      const mp = macro.positions.get(node.id);
      if (!mp) continue;
      node.relGX = mp.relGX;
      node.relGY = mp.relGY;
    }
    cl.w = macro.w;
    cl.h = macro.h;
  }

  /**
   * Synchronizes every cluster to the compact, zero-overlap node-first macro grid.
   */
  syncAllClusterMacroGeometry(): void {
    for (const cl of Object.values(this.graph.clusters)) {
      this.applyMacroGeometryForCluster(cl.id);
    }
  }

  spawnOrTeleport(options: SpawnNodeOptions): SpawnNodeResult {
    const cleanTerm = options.term.trim();
    const prev =
      (options.parentNodeId ? this.getNode(options.parentNodeId) : undefined) ??
      this.getActiveNode();
    if (!cleanTerm) {
      return { created: false, node: prev, prevNodeId: prev.id };
    }

    const existing = this.getNode(cleanTerm);
    if (existing) {
      this.teleportTo(existing.id);
      return { created: false, node: existing, prevNodeId: prev.id };
    }

    // Refuse spawning inside a signal-lost (archived root) sector
    const parentCluster = this.graph.clusters[prev.cluster];
    if (parentCluster?.signalLost) {
      return { created: false, node: prev, prevNodeId: prev.id };
    }

    // Unfold parent if it was collapsed so the new child is immediately visible
    if (prev.folded) {
      prev.folded = false;
    }

    const clusterPeers = this.getClusterNodes(prev.cluster);
    const [lx, ly] = findCleanLocalPosition(prev, clusterPeers);
    const now = Date.now();
    const nextCodeNum = clusterPeers.length + 1;
    const code = `N-${String(nextCodeNum).padStart(2, '0')}`;
    const sessionId = options.sessionId ?? `sess-${prev.cluster}-${this.nodeSeq++}-${now}`;

    const relGX = Math.max(-160, Math.min(160, Math.round((lx - 204) * 0.56)));
    const relGY = Math.max(-72, Math.min(130, Math.round((ly - 180) * 0.46)));

    const newNode: GraphNode = {
      id: cleanTerm,
      sessionId,
      code,
      cluster: prev.cluster,
      isRoot: false,
      parent: prev.id,
      title: `${cleanTerm}（0轮待定节点 · 未追问）`,
      lx,
      ly,
      relGX,
      relGY,
      userTurns: 0,
      pinned: false,
      folded: false,
      spawnKind: options.spawnKind,
      ...(options.sourceExcerpt?.trim()
        ? { sourceExcerpt: options.sourceExcerpt.trim().slice(0, 600) }
        : {}),
      createdAt: now,
      updatedAt: now,
    };

    const fallbackEdgeLabel = options.spawnKind === 'manual' ? '手动新增' : options.spawnKind;
    const edgeLabel =
      sanitizeEdgeLabel(options.edgeLabel ?? '') ||
      sanitizeEdgeLabel(fallbackEdgeLabel) ||
      '手动新增';

    const newEdge: GraphEdge = {
      id: `e-${String(this.edgeSeq++).padStart(3, '0')}`,
      from: prev.id,
      to: newNode.id,
      label: edgeLabel,
      cross: false,
    };

    this.graph.nodes.push(newNode);
    this.graph.edges.push(newEdge);
    this.invalidateDerivedCaches();
    this.relayoutCluster(prev.cluster);

    const initialText =
      options.initialAssistantText ??
      `【全新独立会话 · 0轮待定】已就「${cleanTerm}」隔离出独立上下文（分化自 ${prev.id}）。直接追问或点击「钉住固化」即可转为存活节点。`;

    const msg: ChatMessage = {
      id: `m-${sessionId}-init`,
      role: 'assistant',
      text: initialText,
      createdAt: now,
      ...(options.concepts && options.concepts.length > 0
        ? { concepts: [...options.concepts] }
        : { concepts: [{ term: prev.id, reason: '返回来源父节点' }] }),
    };

    this.transcripts.set(sessionId, {
      sessionId,
      quickAsk: options.quickAsk ?? `关于「${cleanTerm}」，能结合直觉案例再展开一步吗？`,
      messages: [msg],
    });

    this.prevVisitedNodeId = prev.id;
    this.lastTransition = { fromId: prev.id, toId: newNode.id, at: Date.now() };
    this.graph.activeNodeId = newNode.id;
    this.emit({
      kind: 'spawn',
      prevNodeId: prev.id,
      activeNodeId: newNode.id,
      affectedIds: [newNode.id],
      ...(options.skipPersist ? { skipPersist: true } : {}),
    });
    return { created: true, node: newNode, prevNodeId: prev.id };
  }

  recordUserTurn(
    nodeId: string,
    userText: string,
    assistantText: string,
    concepts?: readonly ExtractedConcept[],
  ): { stabilized: boolean; assistantMessageId: string } {
    const node = this.getNode(nodeId);
    if (!node) {
      throw new Error(`Node not found: ${nodeId}`);
    }
    const wasEphemeral = isEphemeralNode(node, this.graph.nodes);
    const now = Date.now();
    const tr = this.getTranscript(node.sessionId);

    const userMsg: ChatMessage = {
      id: `m-${node.sessionId}-u-${tr.messages.length + 1}`,
      role: 'user',
      text: userText,
      createdAt: now,
    };
    const assistantMsgId = `m-${node.sessionId}-a-${tr.messages.length + 2}`;
    const assistantMsg: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      text: assistantText,
      createdAt: now + 1,
      ...(concepts && concepts.length > 0 ? { concepts: [...concepts] } : {}),
    };

    tr.messages.push(userMsg, assistantMsg);
    node.userTurns += 1;
    node.updatedAt = now;
    node.title = node.title.replace(/（0轮[^）]*）/, '（独立节点会话）');

    const parentEdge = this.graph.edges.find((e) => e.to === node.id && !e.cross);
    if (parentEdge && (parentEdge.label.includes('0轮') || parentEdge.label.includes('速查'))) {
      parentEdge.label = '点词固化';
    }

    this.emit({ kind: 'turn', activeNodeId: this.graph.activeNodeId, affectedIds: [node.id] });
    return { stabilized: wasEphemeral && !isEphemeralNode(node, this.graph.nodes), assistantMessageId: assistantMsgId };
  }

  markSessionTurnActive(sessionId: string): boolean {
    const node = this.getNodeBySessionId(sessionId);
    if (!node || node.userTurns > 0) return false;
    node.userTurns = 1;
    node.updatedAt = Date.now();
    node.title = node.title.replace(/（0轮[^）]*）/, '（独立节点会话）');
    const parentEdge = this.graph.edges.find((e) => e.to === node.id && !e.cross);
    if (parentEdge && (parentEdge.label.includes('0轮') || parentEdge.label.includes('速查'))) {
      parentEdge.label = '点词固化';
    }
    this.emit({ kind: 'turn', activeNodeId: this.graph.activeNodeId, affectedIds: [node.id] });
    return true;
  }

  attachAssistantConcepts(
    nodeId: string,
    messageId: string,
    concepts: readonly ExtractedConcept[],
  ): void {
    const node = this.getNode(nodeId);
    if (!node) return;
    const tr = this.transcripts.get(node.sessionId);
    if (!tr) return;
    const msg = tr.messages.find((m) => m.id === messageId);
    if (!msg) return;
    msg.concepts = [...concepts];
    this.emit({ kind: 'concepts', activeNodeId: this.graph.activeNodeId, affectedIds: [nodeId] });
  }

  togglePin(nodeId = this.graph.activeNodeId): boolean {
    const node = this.getNode(nodeId);
    if (!node || node.isRoot) return false;
    node.pinned = !node.pinned;
    node.updatedAt = Date.now();
    const pe = this.graph.edges.find((e) => e.to === node.id && !e.cross);
    if (pe) {
      pe.label = node.pinned
        ? '钉住留存'
        : node.spawnKind === 'manual'
          ? '手动新增'
          : (node.spawnKind ?? '0轮速查');
    }
    this.emit({ kind: 'pin', activeNodeId: this.graph.activeNodeId, affectedIds: [node.id] });
    return node.pinned;
  }

  toggleFold(nodeId = this.graph.activeNodeId): boolean {
    const node = this.getNode(nodeId);
    if (!node || getNodeChildrenCount(node.id, this.graph.nodes) === 0) return false;
    node.folded = !node.folded;
    node.updatedAt = Date.now();
    this.relayoutCluster(node.cluster);
    this.emit({ kind: 'fold', activeNodeId: this.graph.activeNodeId, affectedIds: [node.id] });
    return node.folded;
  }

  appendNodeNote(nodeId: string, snippet: string): GraphNode | null {
    const node = this.getNode(nodeId);
    const cleaned = snippet.replace(/\r\n/g, '\n').trim();
    if (!node || !cleaned) return null;
    const prev = (node.note ?? '').trim();
    const merged = prev ? `${prev}\n\n${cleaned}` : cleaned;
    node.note = merged.length > 8000 ? merged.slice(0, 8000) : merged;
    node.updatedAt = Date.now();
    this.emit({ kind: 'note', activeNodeId: this.graph.activeNodeId, affectedIds: [node.id] });
    return node;
  }

  setNodeNote(nodeId: string, rawNote: string): GraphNode | null {
    const node = this.getNode(nodeId);
    if (!node) return null;
    const cleaned = rawNote.replace(/\r\n/g, '\n').trim();
    if (!cleaned) {
      if (node.note === undefined) return node;
      delete node.note;
    } else {
      node.note = cleaned.length > 8000 ? cleaned.slice(0, 8000) : cleaned;
    }
    node.updatedAt = Date.now();
    this.emit({ kind: 'note', activeNodeId: this.graph.activeNodeId, affectedIds: [node.id] });
    return node;
  }

  getEdge(edgeId: string): GraphEdge | undefined {
    return this.graph.edges.find((e) => e.id === edgeId);
  }

  updateEdgeLabel(edgeId: string, label: string): GraphEdge | null {
    const edge = this.graph.edges.find((e) => e.id === edgeId);
    const cleaned = sanitizeEdgeLabel(label);
    if (!edge || !cleaned) return null;
    if (edge.label === cleaned) return edge;
    edge.label = cleaned;
    this.emit({
      kind: 'edge',
      activeNodeId: this.graph.activeNodeId,
      affectedIds: [edge.id, edge.from, edge.to],
      preserveCamera: true,
    });
    return edge;
  }

  updateEdgeLabelsBatch(
    updates: readonly { readonly edgeId: string; readonly label: string }[],
  ): GraphEdge[] {
    if (updates.length === 0) return [];
    const edgeById = new Map(this.graph.edges.map((e) => [e.id, e]));
    const updated: GraphEdge[] = [];
    const affected = new Set<string>();
    for (const item of updates) {
      const edge = edgeById.get(item.edgeId);
      const cleaned = sanitizeEdgeLabel(item.label);
      if (!edge || !cleaned || edge.label === cleaned) continue;
      edge.label = cleaned;
      updated.push(edge);
      affected.add(edge.id);
      affected.add(edge.from);
      affected.add(edge.to);
    }
    if (updated.length > 0) {
      this.emit({
        kind: 'edge',
        activeNodeId: this.graph.activeNodeId,
        affectedIds: [...affected],
        preserveCamera: true,
      });
    }
    return updated;
  }

  addManualEdge(fromId: string, toId: string, label = '手动连线'): GraphEdge | null {
    if (fromId === toId) return null;
    const a = this.getNode(fromId);
    const b = this.getNode(toId);
    if (!a || !b) return null;

    const exists = this.graph.edges.some(
      (e) => (e.from === fromId && e.to === toId) || (e.from === toId && e.to === fromId),
    );
    if (exists) return null;

    const cleanLabel = sanitizeEdgeLabel(label) || '手动连线';
    const edge: GraphEdge = {
      id: `e-${String(this.edgeSeq++).padStart(3, '0')}`,
      from: fromId,
      to: toId,
      label: cleanLabel,
      cross: a.cluster !== b.cluster,
    };
    this.graph.edges.push(edge);
    if (!edge.cross) {
      this.relayoutCluster(a.cluster);
    }
    this.emit({
      kind: 'edge',
      activeNodeId: this.graph.activeNodeId,
      affectedIds: [fromId, toId],
    });
    return edge;
  }

  optimizeClusterTopology(clusterId?: string): boolean {
    const active = this.getActiveNodeOrNull();
    const targetCluster = clusterId ?? active?.cluster;
    if (!targetCluster || !this.graph.clusters[targetCluster]) return false;
    this.relayoutCluster(targetCluster);
    this.emit({
      kind: 'edge',
      activeNodeId: this.graph.activeNodeId,
    });
    return true;
  }

  runAutoGC(clusterId?: string): string[] {
    const targetCluster = clusterId ?? this.getActiveNode().cluster;
    const victims = this.graph.nodes
      .filter((n) => n.cluster === targetCluster && isEphemeralNode(n, this.graph.nodes))
      .map((n) => n.id);
    if (victims.length === 0) return [];

    const prevActive = this.getNode(this.graph.activeNodeId);
    const victimSet = new Set(victims);
    for (const node of this.graph.nodes) {
      if (victimSet.has(node.id)) {
        this.transcripts.delete(node.sessionId);
      }
    }

    let fallbackId: string | null = null;
    if (prevActive && victimSet.has(prevActive.id)) {
      let cursor: GraphNode | undefined = prevActive.parent ? this.getNode(prevActive.parent) : undefined;
      while (cursor && victimSet.has(cursor.id)) {
        cursor = cursor.parent ? this.getNode(cursor.parent) : undefined;
      }
      fallbackId = cursor?.id ?? this.graph.clusters[targetCluster]?.rootId ?? null;
    }

    this.graph.nodes = this.graph.nodes.filter((n) => !victimSet.has(n.id));
    this.graph.edges = this.graph.edges.filter(
      (e) => !victimSet.has(e.from) && !victimSet.has(e.to),
    );
    this.invalidateDerivedCaches();

    if (this.prevVisitedNodeId && victimSet.has(this.prevVisitedNodeId)) {
      this.prevVisitedNodeId = null;
    }
    if (fallbackId && this.getNode(fallbackId)) {
      this.graph.activeNodeId = fallbackId;
    } else if (!this.getNode(this.graph.activeNodeId)) {
      const cl = this.graph.clusters[targetCluster];
      if (cl) this.graph.activeNodeId = cl.rootId;
    }

    this.relayoutCluster(targetCluster);
    this.emit({
      kind: 'gc',
      ...(prevActive && prevActive.id !== this.graph.activeNodeId ? { prevNodeId: prevActive.id } : {}),
      activeNodeId: this.graph.activeNodeId,
      affectedIds: victims,
    });
    return victims;
  }

  pruneActiveNode(nodeId = this.graph.activeNodeId): string[] {
    const target = this.getNode(nodeId);
    if (!target || target.isRoot) return [];

    const toDelete = new Set<string>([target.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of this.graph.nodes) {
        if (candidate.parent !== null && toDelete.has(candidate.parent) && !toDelete.has(candidate.id)) {
          toDelete.add(candidate.id);
          changed = true;
        }
      }
    }

    const clusterRootId = this.graph.clusters[target.cluster]?.rootId;
    const fallbackNode =
      (target.parent && !toDelete.has(target.parent) ? this.getNode(target.parent) : undefined) ??
      (clusterRootId ? this.getNode(clusterRootId) : undefined);
    const fallback = fallbackNode?.id ?? this.graph.activeNodeId;

    for (const node of this.graph.nodes) {
      if (toDelete.has(node.id)) {
        this.transcripts.delete(node.sessionId);
      }
    }

    this.graph.nodes = this.graph.nodes.filter((n) => !toDelete.has(n.id));
    this.graph.edges = this.graph.edges.filter(
      (e) => !toDelete.has(e.from) && !toDelete.has(e.to),
    );
    if (this.prevVisitedNodeId && toDelete.has(this.prevVisitedNodeId)) {
      this.prevVisitedNodeId = null;
    }
    this.graph.activeNodeId = fallback;
    this.invalidateDerivedCaches();
    this.relayoutCluster(target.cluster);

    const deleted = [...toDelete];
    this.emit({
      kind: 'prune',
      prevNodeId: target.id,
      activeNodeId: this.graph.activeNodeId,
      affectedIds: deleted,
    });
    return deleted;
  }

  toggleClusterFold(clusterId: string): boolean {
    const cl = this.graph.clusters[clusterId];
    if (!cl) return false;
    cl.collapsed = !cl.collapsed;
    this.emit({
      kind: 'cluster-fold',
      activeNodeId: this.graph.activeNodeId,
      affectedIds: [clusterId],
    });
    return cl.collapsed;
  }

  setClusterCollapsed(clusterId: string, collapsed: boolean): void {
    const cl = this.graph.clusters[clusterId];
    if (!cl || cl.collapsed === collapsed) return;
    cl.collapsed = collapsed;
    this.emit({
      kind: 'cluster-fold',
      activeNodeId: this.graph.activeNodeId,
      affectedIds: [clusterId],
    });
  }

  createSector(rootName: string, shortName: string, enTag: string): SectorCluster {
    const clusters = this.getClusters();
    const nextIdx = (clusters[clusters.length - 1]?.idx ?? 0) + 1;
    const id = `c${nextIdx}`;
    const code = `C-${String(nextIdx).padStart(2, '0')}`;
    const cleanRoot = rootName.trim() || `课题-${nextIdx}`;
    const finalRootId = this.getNode(cleanRoot) ? `${cleanRoot}-${nextIdx}` : cleanRoot;
    const sessionId = `sess-${id}-root`;
    const now = Date.now();

    const cl: SectorCluster = {
      id,
      idx: nextIdx,
      code,
      shortName: shortName.trim() || finalRootId,
      enTag: enTag.trim().toUpperCase() || `SEC-${nextIdx}`,
      slogan: `${enTag.trim().toUpperCase() || `SEC-${nextIdx}`} // ${shortName.trim() || finalRootId}`,
      rootId: finalRootId,
      collapsed: false,
      w: 280,
      h: 186,
    };

    const rootNode: GraphNode = {
      id: finalRootId,
      sessionId,
      code: 'N-01',
      cluster: id,
      isRoot: true,
      parent: null,
      title: `${finalRootId}（起源母体会话）`,
      lx: 204,
      ly: 120,
      relGX: 0,
      relGY: -42,
      userTurns: 0,
      pinned: false,
      folded: false,
      createdAt: now,
      updatedAt: now,
    };

    this.graph.clusters[id] = cl;
    this.graph.nodes.push(rootNode);
    this.transcripts.set(sessionId, {
      sessionId,
      quickAsk: `请给出「${finalRootId}」的核心框架与最值得下钻的 3 个方向。`,
      messages: [
        {
          id: `m-${sessionId}-init`,
          role: 'assistant',
          text: `[${code} ORIGIN] 已建立新主题扇区「${finalRootId}」。开始提问以展开拓扑图谱。`,
          createdAt: now,
        },
      ],
    });

    this.prevVisitedNodeId = this.graph.activeNodeId;
    this.graph.activeNodeId = rootNode.id;
    this.emit({
      kind: 'sector-create',
      activeNodeId: rootNode.id,
      affectedIds: [id, rootNode.id],
    });
    return cl;
  }
}
