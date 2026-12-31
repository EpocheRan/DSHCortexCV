import path from 'node:path';
import {
  assertValidCortexSettings,
  assertValidHostGraphSnapshot,
  type CortexSettings,
  type ExtractedConcept,
  type ExtractLlmMode,
  type HostGraphSnapshot,
  type HostModelCatalog,
  type InferredEdgeRelation,
} from '../contracts/bridge.schema.js';
import {
  assertValidSessionTranscript,
  assertValidWorkspaceGraph,
  type SessionTranscript,
  type WorkspaceGraph,
} from '../contracts/graph.schema.js';
import { createBlankWorkspace } from '../core/seed.js';
import { CortexStore } from '../core/store.js';
import {
  inferEdgeRelations,
  renderOriginAnchorSystemContext,
  runConceptExtractPrompt,
  runCrossSectorBridgePrompt,
  runOriginAnchorPrompt,
  type ConceptExtractOutput,
  type CrossSectorBridgeOutput,
  type OriginAnchorOutput,
} from './prompt-pipeline.js';
import {
  CordisDshHostAdapter,
  type CordisHostContextLike,
  type DshSessionHostAdapter,
  type LlmRouteOverride,
} from './session-adapter.js';
import {
  clearAllConceptCaches,
  clearSessionConceptCache,
  loadSessionConceptCache,
  saveMessageConceptsToCache,
} from './concept-cache-store.js';
import {
  backupGlobalGraph,
  discoverDshRegisteredWorkspacesFromDisk,
  loadGlobalGraph,
  type LegacyWorkspaceSource,
} from './persistence.js';
import { loadCortexSettings, saveCortexSettings } from './settings-store.js';

export const CORTEX_API_ROUTE = '/api/cortex-cv';

export interface CortexHostConfig {
  readonly workspaceRoot?: string;
  readonly dataDir?: string;
  readonly settingsPath?: string;
}

export interface EffectiveExtractLlm {
  readonly mode: ExtractLlmMode;
  readonly provider?: string;
  readonly model?: string;
  readonly reasoningEffort?: string;
}

export interface ExtractLlmTestResult {
  readonly ok: boolean;
  readonly usedFallback: boolean;
  readonly mode: ExtractLlmMode;
  readonly provider?: string;
  readonly model?: string;
  readonly latencyMs: number;
  readonly concepts: ExtractedConcept[];
  readonly error?: string;
}

export interface ClusterEdgeRelationInferResult {
  readonly clusterId: string;
  readonly updatedCount: number;
  readonly totalEdges: number;
  readonly usedFallback: boolean;
  readonly fallbackReason?: string;
  readonly relations: InferredEdgeRelation[];
  readonly snapshot: HostGraphSnapshot;
}

export interface CortexHostController {
  readonly adapter: DshSessionHostAdapter;
  getSnapshot(sessionMeta?: { sessionId?: string; title?: string }): Promise<HostGraphSnapshot>;
  getSettings(): Promise<{
    settings: CortexSettings;
    catalog: HostModelCatalog;
    effectiveSelection: EffectiveExtractLlm;
  }>;
  saveSettings(next: CortexSettings): Promise<{
    settings: CortexSettings;
    effectiveSelection: EffectiveExtractLlm;
  }>;
  testExtractLlm(draft?: CortexSettings, sampleText?: string): Promise<ExtractLlmTestResult>;
  resetWorkspace(): Promise<HostGraphSnapshot>;
  cortexifySession(params: {
    sessionId: string;
    rootTerm: string;
    title?: string;
    workspacePath?: string;
    workspaceTitle?: string;
  }): Promise<{ clusterId: string; rootNodeId: string; snapshot: HostGraphSnapshot }>;
  deleteSector(clusterId: string): Promise<{
    deleted: boolean;
    archivedSessionIds: string[];
    snapshot: HostGraphSnapshot;
  }>;
  archiveSessions(sessionIds: readonly string[]): Promise<string[]>;
  checkSessionAlive(sessionId: string): Promise<{
    readonly alive: boolean;
    readonly reason?: 'archived' | 'missing';
    readonly sessionId?: string;
    readonly snapshot?: HostGraphSnapshot;
  }>;
  sweepOrphanedChildSessions(): Promise<string[]>;
  handleExternalSessionArchived(sessionId: string): Promise<{
    signalLostClusterId?: string;
    archivedChildSessionIds: string[];
  }>;
  saveSnapshot(
    graph: WorkspaceGraph,
    transcripts: Readonly<Record<string, SessionTranscript>>,
  ): Promise<void>;
  saveGraphOnly(graph: WorkspaceGraph): Promise<void>;
  spawnChildNode(params: {
    term: string;
    spawnKind: string;
    edgeLabel?: string;
    parentNodeId?: string;
    sourceExcerpt?: string;
    childSessionId?: string;
  }): Promise<{
    nodeId: string;
    sessionId: string;
    anchor: OriginAnchorOutput;
    snapshot: HostGraphSnapshot;
  }>;
  inferClusterEdgeRelations(params?: {
    clusterId?: string;
  }): Promise<ClusterEdgeRelationInferResult>;
  extractConceptsForReply(params: {
    sessionId?: string;
    nodeId: string;
    messageId: string;
    assistantReply: string;
  }): Promise<ConceptExtractOutput>;
  getSessionCachedConcepts(sessionId: string): Promise<Record<string, ExtractedConcept[]>>;
  clearConceptCache(
    sessionId?: string,
  ): Promise<{ clearedSessions: number; clearedMessages: number }>;
  getRuntimeAnchorSync(sessionId: string): string | null;
  getRuntimeAnchorForSession(sessionId: string): Promise<string | null>;
  suggestCrossSectorBridges(nodeId: string): Promise<CrossSectorBridgeOutput>;
}

export function createCortexHostController(
  adapter: DshSessionHostAdapter,
  options: { readonly dataDir?: string; readonly settingsPath?: string } = {},
): CortexHostController {
  let storePromise: Promise<CortexStore> | null = null;
  let loadedStore: CortexStore | null = null;
  let startupSweepStarted = false;
  let startupSweepPromise: Promise<string[]> | null = null;
  // Old session id -> the side fork that now owns that graph node (legacy child migration)
  const repairedSessionAliases = new Map<string, string>();

  const renderAnchorForStoreSession = (store: CortexStore, sessionId: string): string | null => {
    if (!sessionId || sessionId.startsWith('sess-')) return null;
    const node = store.getNodeBySessionId(sessionId);
    if (!node || node.isRoot) return null;
    const cluster = store.getCluster(node.cluster);
    const parent = node.parent ? store.getNode(node.parent) : undefined;
    const ancestorChain = store.getAncestorPath(node.id);
    const ancestorPath = ancestorChain.length > 0 ? ancestorChain.join(' -> ') : node.id;
    return renderOriginAnchorSystemContext({
      parentNodeTitle: parent?.title ?? parent?.id ?? cluster?.rootId ?? '起源节点',
      sectorSlogan: cluster?.slogan ?? cluster?.shortName ?? node.cluster,
      conceptTerm: node.id,
      ancestorPath,
      ...(node.sourceExcerpt ? { sourceExcerpt: node.sourceExcerpt } : {}),
    });
  };

  const reconcileArchivedRootSessions = async (store: CortexStore): Promise<boolean> => {
    if (typeof adapter.checkSessionAlive !== 'function') return false;
    const graph = store.getGraph();
    const rootNodes = graph.nodes.filter(
      (n) =>
        n.isRoot &&
        n.sessionId &&
        !n.sessionId.startsWith('sess-') &&
        !graph.clusters[n.cluster]?.signalLost,
    );
    if (rootNodes.length === 0) return false;

    let changed = false;
    for (const root of rootNodes) {
      try {
        const status = await adapter.checkSessionAlive(root.sessionId);
        if (!status.alive) {
          const hit = store.markSectorSignalLostByRootSession(root.sessionId);
          if (hit) {
            changed = true;
            if (hit.childSessionIds.length > 0) {
              await adapter.archiveSessions(hit.childSessionIds).catch(() => undefined);
            }
          }
        }
      } catch {
        // Non-fatal check
      }
    }
    if (changed) {
      const updated = store.getSnapshot();
      await adapter.persistGraphOnly(updated.graph).catch(() => undefined);
    }
    return changed;
  };

  const reconcileLiveChildSessions = async (store: CortexStore): Promise<{
    changed: boolean;
    unarchiveIds: string[];
    repairedOldSessionIds: string[];
  }> => {
    let changed = false;
    const unarchiveIds: string[] = [];
    const repairedOldSessionIds: string[] = [];
    const graph = store.getGraph();
    for (const cluster of Object.values(graph.clusters)) {
      if (cluster.signalLost) continue;
      const rootNode = store.getNode(cluster.rootId);
      if (!rootNode || !rootNode.sessionId || rootNode.sessionId.startsWith('sess-')) continue;
      const childNodes = store
        .getClusterNodes(cluster.id)
        .filter((node) => !node.isRoot && node.sessionId && !node.sessionId.startsWith('sess-'));
      for (const child of childNodes) {
        let ensured;
        try {
          ensured = await adapter.ensureSideChildSession({
            sessionId: child.sessionId,
            rootSessionId: rootNode.sessionId,
            title: child.id || child.title,
            ...(cluster.workspacePath ? { workspacePath: cluster.workspacePath } : {}),
          });
        } catch {
          continue;
        }
        if (ensured.migrated && ensured.sessionId !== child.sessionId) {
          const oldSessionId = child.sessionId;
          if (store.reassignNodeSessionId(oldSessionId, ensured.sessionId)) {
            repairedSessionAliases.set(oldSessionId, ensured.sessionId);
            repairedOldSessionIds.push(oldSessionId);
            changed = true;
          }
        }
        if (ensured.healthy) {
          unarchiveIds.push(ensured.sessionId);
        }
      }
    }
    return { changed, unarchiveIds, repairedOldSessionIds };
  };

  const runOrphanSweep = async (store: CortexStore): Promise<string[]> => {
    await reconcileArchivedRootSessions(store);
    const reconciled = await reconcileLiveChildSessions(store);
    if (reconciled.changed) {
      const updated = store.getSnapshot();
      await adapter.persistSnapshot(updated.graph, updated.transcripts).catch(() => undefined);
      await Promise.all(
        reconciled.repairedOldSessionIds.map((sid) =>
          clearSessionConceptCache(sid, options.dataDir),
        ),
      );
    }
    if (reconciled.unarchiveIds.length > 0) {
      await adapter.unarchiveSessions(reconciled.unarchiveIds);
    }
    const graph = store.getGraph();
    const cortexRootSessionIds = new Set<string>();
    const liveGraphSessionIds = new Set<string>();
    for (const node of graph.nodes) {
      if (!node.sessionId || node.sessionId.startsWith('sess-')) continue;
      liveGraphSessionIds.add(node.sessionId);
      if (node.isRoot) {
        if (!graph.clusters[node.cluster]?.signalLost) {
          cortexRootSessionIds.add(node.sessionId);
        }
      }
    }
    if (cortexRootSessionIds.size === 0) return [];
    const archived = await adapter.sweepOrphanedChildSessions(
      cortexRootSessionIds,
      liveGraphSessionIds,
    );
    if (archived.length > 0) {
      await Promise.all(archived.map((sid) => clearSessionConceptCache(sid, options.dataDir)));
    }
    return archived;
  };

  const ensureStore = async (): Promise<CortexStore> => {
    if (!storePromise) {
      storePromise = adapter.loadSnapshot().then((snap) => {
        const validated = assertValidHostGraphSnapshot(snap);
        const store = new CortexStore(validated.graph, validated.transcripts);
        loadedStore = store;
        if (!startupSweepStarted) {
          startupSweepStarted = true;
          startupSweepPromise = runOrphanSweep(store).catch(() => []);
        }
        return store;
      });
    }
    return storePromise;
  };

  const awaitStartupSweep = async (): Promise<CortexStore> => {
    const store = await ensureStore();
    if (startupSweepPromise) {
      await startupSweepPromise.catch(() => []);
    }
    return store;
  };

  const buildSnapshot = (store: CortexStore): HostGraphSnapshot => {
    const { graph, transcripts } = store.getSnapshot();
    return assertValidHostGraphSnapshot({
      graph,
      transcripts,
      hostCapabilities: { ...adapter.capabilities },
    });
  };

  const resolveEffectiveSelection = async (
    settings: CortexSettings,
    existingCatalog?: HostModelCatalog,
  ): Promise<EffectiveExtractLlm> => {
    if (settings.extractLlmMode === 'offline') {
      return { mode: 'offline' };
    }
    if (
      settings.extractLlmMode === 'custom' &&
      settings.extractProvider &&
      settings.extractModel
    ) {
      return {
        mode: 'custom',
        provider: settings.extractProvider,
        model: settings.extractModel,
        ...(settings.extractReasoningEffort
          ? { reasoningEffort: settings.extractReasoningEffort }
          : {}),
      };
    }
    const catalog = existingCatalog ?? (await adapter.listAvailableModels());
    return {
      mode: 'follow-default',
      ...(catalog.defaultProvider ? { provider: catalog.defaultProvider } : {}),
      ...(catalog.defaultModel ? { model: catalog.defaultModel } : {}),
      ...(settings.extractReasoningEffort
        ? { reasoningEffort: settings.extractReasoningEffort }
        : {}),
    };
  };

  const resolveExtractInvoker = (settings: CortexSettings) => {
    if (settings.extractLlmMode === 'offline') return undefined;
    const override: LlmRouteOverride = {
      ...(settings.extractLlmMode === 'custom' && settings.extractProvider
        ? { provider: settings.extractProvider }
        : {}),
      ...(settings.extractLlmMode === 'custom' && settings.extractModel
        ? { model: settings.extractModel }
        : {}),
      ...(settings.extractReasoningEffort
        ? { reasoningEffort: settings.extractReasoningEffort }
        : {}),
    };
    return adapter.getLlmInvoker(override);
  };

  return {
    adapter,

    async getSettings() {
      const [settings, catalog] = await Promise.all([
        loadCortexSettings(options.settingsPath, options.dataDir),
        adapter.listAvailableModels(),
      ]);
      const effectiveSelection = await resolveEffectiveSelection(settings, catalog);
      return { settings, catalog, effectiveSelection };
    },

    async saveSettings(next) {
      const saved = await saveCortexSettings(next, options.settingsPath, options.dataDir);
      const effectiveSelection = await resolveEffectiveSelection(saved);
      return { settings: saved, effectiveSelection };
    },

    async testExtractLlm(draft, sampleText) {
      const settings = draft
        ? assertValidCortexSettings(draft)
        : await loadCortexSettings(options.settingsPath, options.dataDir);
      const effective = await resolveEffectiveSelection(settings);
      const text =
        sampleText && sampleText.trim().length >= 12
          ? sampleText.trim()
          : '在大型青贮牧场中，全株玉米青贮经过厌氧发酵后与TMR日粮混合饲喂反刍动物；注意：第一阶段每个词必须在正文中原文出现、长度2~32，避免先落盘再归档。';

      const startedAt = Date.now();
      let capturedError: string | undefined;
      const rawInvoker = resolveExtractInvoker(settings);
      const wrappedInvoker = rawInvoker
        ? async (rendered: Parameters<typeof rawInvoker>[0]) => {
            try {
              return await rawInvoker(rendered);
            } catch (err) {
              capturedError = err instanceof Error ? err.message : String(err);
              throw err;
            }
          }
        : undefined;

      const output = await runConceptExtractPrompt(
        {
          currentNodeTitle: '大型青贮牧场',
          sectorSlogan: 'AGRI // 现代反刍畜牧业',
          existingNodeIds: [],
          assistantReply: text,
          maxConcepts: settings.maxConceptsPerMessage,
          strictDomainFilter: settings.strictDomainFilter,
        },
        wrappedInvoker,
      );
      const latencyMs = Date.now() - startedAt;
      const ok = settings.extractLlmMode === 'offline' ? true : !output.usedFallback && !capturedError;
      return {
        ok,
        usedFallback: output.usedFallback,
        mode: effective.mode,
        ...(effective.provider ? { provider: effective.provider } : {}),
        ...(effective.model ? { model: effective.model } : {}),
        latencyMs,
        concepts: output.concepts,
        ...(capturedError
          ? { error: capturedError }
          : !ok
            ? {
                error:
                  output.fallbackReason ||
                  '宿主模型未返回有效 JSON 或当前未配置默认模型，已自动降级为离线分词',
              }
            : {}),
      };
    },

    async getSnapshot(sessionMeta): Promise<HostGraphSnapshot> {
      const store = await awaitStartupSweep();
      await reconcileArchivedRootSessions(store);
      // Never passively auto-create sectors for ordinary sessions; only focus if already cortexified.
      if (sessionMeta?.sessionId) {
        const existing = store.getNodeBySessionId(sessionMeta.sessionId);
        if (existing) {
          store.teleportTo(existing.id);
        }
      }
      return buildSnapshot(store);
    },

    async resetWorkspace(): Promise<HostGraphSnapshot> {
      const store = await ensureStore();
      const prevGraph = store.getGraph();
      const wsId = prevGraph.workspaceId;
      // Write a rolling backup before wiping so accidental clears can still be recovered
      if (prevGraph.nodes.length > 0) {
        if (typeof adapter.backupGraph === 'function') {
          await adapter.backupGraph(prevGraph).catch(() => undefined);
        } else {
          await backupGlobalGraph(prevGraph, options.dataDir).catch(() => undefined);
        }
      }
      // Archive derived child sessions before clearing graph
      const childSessionIds = prevGraph.nodes
        .filter((n) => !n.isRoot)
        .map((n) => n.sessionId);
      if (childSessionIds.length > 0) {
        await adapter.archiveSessions(childSessionIds);
      }
      const fresh = createBlankWorkspace(wsId);
      store.hydrate(fresh.graph, fresh.transcripts);
      await adapter.persistSnapshot(fresh.graph, fresh.transcripts);
      return buildSnapshot(store);
    },

    async cortexifySession({ sessionId, rootTerm, title, workspacePath, workspaceTitle }) {
      const store = await ensureStore();
      const res = store.cortexifySession(sessionId, rootTerm, title, {
        ...(workspacePath ? { workspacePath } : {}),
        ...(workspaceTitle ? { workspaceTitle } : {}),
      });
      const updated = store.getSnapshot();
      await adapter.persistSnapshot(updated.graph, updated.transcripts);
      return {
        clusterId: res.cluster.id,
        rootNodeId: res.rootNode.id,
        snapshot: buildSnapshot(store),
      };
    },

    async deleteSector(clusterId) {
      const store = await ensureStore();
      if (!store.getCluster(clusterId)) {
        return { deleted: false, archivedSessionIds: [], snapshot: buildSnapshot(store) };
      }
      const prevGraph = store.getGraph();
      if (prevGraph.nodes.length > 0 || Object.keys(prevGraph.clusters).length > 0) {
        if (typeof adapter.backupGraph === 'function') {
          await adapter.backupGraph(prevGraph).catch(() => undefined);
        } else {
          await backupGlobalGraph(prevGraph, options.dataDir).catch(() => undefined);
        }
      }
      const removed = store.deleteSector(clusterId);
      if (!removed) {
        return { deleted: false, archivedSessionIds: [], snapshot: buildSnapshot(store) };
      }
      const archivedSessionIds = await adapter.archiveSessions(removed.childSessionIds);
      await Promise.all(
        removed.childSessionIds.map((sid) => clearSessionConceptCache(sid, options.dataDir)),
      );
      const updated = store.getSnapshot();
      await adapter.persistSnapshot(updated.graph, updated.transcripts);
      return {
        deleted: true,
        archivedSessionIds,
        snapshot: buildSnapshot(store),
      };
    },

    async archiveSessions(sessionIds) {
      const archived = await adapter.archiveSessions(sessionIds);
      await Promise.all(
        sessionIds.map((sid) => clearSessionConceptCache(sid, options.dataDir)),
      );
      return archived;
    },

    async checkSessionAlive(sessionId) {
      if (!sessionId || sessionId.startsWith('sess-')) {
        return { alive: true };
      }
      const store = await awaitStartupSweep();
      let effectiveSessionId = repairedSessionAliases.get(sessionId) ?? sessionId;
      let resolvedSessionId = effectiveSessionId;
      let status = await adapter.checkSessionAlive(effectiveSessionId);
      if (status.alive) {
        return {
          alive: true,
          sessionId: effectiveSessionId,
          ...(effectiveSessionId !== sessionId ? { snapshot: buildSnapshot(store) } : {}),
        };
      }

      let mutated = false;
      let finalStatus: { readonly alive: boolean; readonly reason?: 'archived' | 'missing' } = status;
      const node = store.getNodeBySessionId(effectiveSessionId);
      if (node) {
        const cl = store.getCluster(node.cluster);
        const rootNode = cl ? store.getNode(cl.rootId) : undefined;
        if (node.isRoot) {
          if (!cl?.signalLost) {
            const hit = store.markSectorSignalLostByRootSession(effectiveSessionId);
            if (hit) {
              mutated = true;
              if (hit.childSessionIds.length > 0) {
                await adapter.archiveSessions(hit.childSessionIds).catch(() => undefined);
              }
            }
          }
        } else if (rootNode && cl && !cl.signalLost) {
          const rootStatus = await adapter.checkSessionAlive(rootNode.sessionId).catch(() => ({
            alive: true,
          }));
          if (!rootStatus.alive) {
            if (!cl.signalLost) {
              const hit = store.markSectorSignalLostByRootSession(rootNode.sessionId);
              if (hit) mutated = true;
            }
          } else {
            let ensured;
            try {
              ensured = await adapter.ensureSideChildSession({
                sessionId: effectiveSessionId,
                rootSessionId: rootNode.sessionId,
                title: node.id || node.title,
                ...(cl.workspacePath ? { workspacePath: cl.workspacePath } : {}),
              });
            } catch {
              ensured = undefined;
            }
            if (ensured) {
              let migratedAway = false;
              if (ensured.migrated && ensured.sessionId !== effectiveSessionId) {
                migratedAway = true;
                const oldSessionId = effectiveSessionId;
                if (store.reassignNodeSessionId(oldSessionId, ensured.sessionId)) {
                  repairedSessionAliases.set(oldSessionId, ensured.sessionId);
                  repairedSessionAliases.set(sessionId, ensured.sessionId);
                  effectiveSessionId = ensured.sessionId;
                  resolvedSessionId = ensured.sessionId;
                  mutated = true;
                  migratedAway = false;
                  await clearSessionConceptCache(oldSessionId, options.dataDir).catch(() => false);
                }
              }
              finalStatus = await adapter.checkSessionAlive(resolvedSessionId);
              if (!finalStatus.alive && ensured.healthy && !migratedAway) {
                // A live sector's child was archived individually. Archival is reversible;
                // restore it instead of claiming the original session was deleted.
                const unarchived = await adapter
                  .unarchiveSessions([resolvedSessionId])
                  .catch((): string[] => []);
                if (unarchived.includes(resolvedSessionId)) {
                  finalStatus = { alive: true };
                } else {
                  finalStatus = await adapter.checkSessionAlive(resolvedSessionId);
                }
              }
              if (finalStatus.alive) {
                if (mutated) {
                  const updated = store.getSnapshot();
                  await adapter
                    .persistSnapshot(updated.graph, updated.transcripts)
                    .catch(() => undefined);
                  return {
                    alive: true,
                    sessionId: resolvedSessionId,
                    snapshot: buildSnapshot(store),
                  };
                }
                return {
                  alive: true,
                  sessionId: resolvedSessionId,
                  ...(resolvedSessionId !== sessionId ? { snapshot: buildSnapshot(store) } : {}),
                };
              }
            }
          }
        }
      }
      if (mutated) {
        const updated = store.getSnapshot();
        await adapter.persistSnapshot(updated.graph, updated.transcripts).catch(() => undefined);
        return {
          alive: false,
          ...(finalStatus.reason ? { reason: finalStatus.reason } : {}),
          ...(resolvedSessionId !== sessionId ? { sessionId: resolvedSessionId } : {}),
          snapshot: buildSnapshot(store),
        };
      }
      return {
        alive: false,
        ...(finalStatus.reason ? { reason: finalStatus.reason } : {}),
        ...(resolvedSessionId !== sessionId ? { sessionId: resolvedSessionId } : {}),
      };
    },

    async sweepOrphanedChildSessions() {
      const store = await awaitStartupSweep();
      return runOrphanSweep(store);
    },

    async handleExternalSessionArchived(sessionId) {
      const store = await awaitStartupSweep();
      const hit = store.markSectorSignalLostByRootSession(sessionId);
      if (!hit) {
        return { archivedChildSessionIds: [] };
      }
      const archivedChildSessionIds = await adapter.archiveSessions(hit.childSessionIds);
      await Promise.all(
        [sessionId, ...hit.childSessionIds].map((sid) =>
          clearSessionConceptCache(sid, options.dataDir),
        ),
      );
      const updated = store.getSnapshot();
      await adapter.persistSnapshot(updated.graph, updated.transcripts);
      return {
        signalLostClusterId: hit.cluster.id,
        archivedChildSessionIds,
      };
    },

    async saveSnapshot(graph, transcripts): Promise<void> {
      const store = await ensureStore();
      store.hydrate(graph, transcripts);
      await adapter.persistSnapshot(graph, transcripts);
    },

    async saveGraphOnly(graph): Promise<void> {
      const store = await ensureStore();
      store.hydrateGraphOnly(graph);
      await adapter.persistGraphOnly(graph);
    },

    async spawnChildNode({ term, spawnKind, edgeLabel, parentNodeId, sourceExcerpt, childSessionId }) {
      const store = await ensureStore();
      const cleanTerm = term.trim();
      const existing = store.getNode(cleanTerm);
      const parent =
        (parentNodeId ? store.getNode(parentNodeId) : undefined) ?? store.getActiveNode();
      const cluster = store.getCluster(parent.cluster);

      // Never create a duplicate child session if the node already exists
      if (existing) {
        const unusedForkId = childSessionId?.trim();
        if (unusedForkId && unusedForkId !== existing.sessionId) {
          await adapter.archiveSessions([unusedForkId]);
        }
        store.teleportTo(existing.id);
        const anchor = await runOriginAnchorPrompt({
          parentNodeTitle: parent.title,
          sectorSlogan: cluster?.slogan ?? parent.cluster,
          conceptTerm: cleanTerm,
          ...(sourceExcerpt ? { sourceExcerpt } : {}),
        });
        return {
          nodeId: existing.id,
          sessionId: existing.sessionId,
          anchor,
          snapshot: buildSnapshot(store),
        };
      }

      const rootNode = cluster ? store.getNode(cluster.rootId) : undefined;
      const ancestorChain = [...store.getAncestorPath(parent.id), cleanTerm].join(' -> ');
      // Use deterministic governed origin-anchor so interactive spawn jumps instantly without waiting on a 12s background LLM stream
      const anchor = await runOriginAnchorPrompt({
        parentNodeTitle: parent.title,
        sectorSlogan: cluster?.slogan ?? parent.cluster,
        conceptTerm: cleanTerm,
        ancestorPath: ancestorChain,
        ...(sourceExcerpt ? { sourceExcerpt } : {}),
      });

      let sessionId = childSessionId?.trim() || '';
      if (!sessionId) {
        // Attach derived child session directly beneath the root session (DSH sidechat requires non-side parent)
        const forkSourceSessionId =
          rootNode && !rootNode.sessionId.startsWith('sess-')
            ? rootNode.sessionId
            : parent.sessionId;

        const created = await adapter.createChildSession({
          parentSessionId: forkSourceSessionId,
          title: cleanTerm,
          anchorSystem: anchor.rendered.system,
          anchorUser: anchor.rendered.user,
          ...(cluster?.workspacePath ? { workspacePath: cluster.workspacePath } : {}),
        });
        sessionId = created.sessionId;
      }

      const result = store.spawnOrTeleport({
        term: cleanTerm,
        spawnKind,
        ...(edgeLabel ? { edgeLabel } : {}),
        parentNodeId: parent.id,
        sessionId,
        ...(sourceExcerpt ? { sourceExcerpt } : {}),
        initialAssistantText: anchor.responseText,
      });
      if (sessionId && result.node.sessionId !== sessionId) {
        await adapter.archiveSessions([sessionId]);
      }

      await adapter.switchSession(result.node.sessionId);
      const { graph, transcripts } = store.getSnapshot();
      await adapter.persistSnapshot(graph, transcripts);

      return {
        nodeId: result.node.id,
        sessionId: result.node.sessionId,
        anchor,
        snapshot: buildSnapshot(store),
      };
    },

    async extractConceptsForReply({ sessionId, nodeId, messageId, assistantReply }) {
      const [store, settings] = await Promise.all([
        ensureStore(),
        loadCortexSettings(options.settingsPath, options.dataDir),
      ]);
      const node = store.getNode(nodeId) ?? store.getActiveNodeOrNull();
      const cluster = node ? store.getCluster(node.cluster) : undefined;
      const existingNodeIds = store.getGraph().nodes.map((n) => n.id);
      const output = await runConceptExtractPrompt(
        {
          currentNodeTitle: node?.title ?? '当前会话',
          ...(cluster?.slogan ? { sectorSlogan: cluster.slogan } : {}),
          existingNodeIds,
          assistantReply,
          maxConcepts: settings.maxConceptsPerMessage,
          strictDomainFilter: settings.strictDomainFilter,
        },
        resolveExtractInvoker(settings),
      );
      const cacheSessionId = sessionId?.trim() || node?.sessionId;
      if (cacheSessionId && !cacheSessionId.startsWith('sess-') && messageId.trim()) {
        await saveMessageConceptsToCache(
          cacheSessionId,
          messageId,
          output.concepts,
          options.dataDir,
        );
      }
      if (node) {
        store.attachAssistantConcepts(node.id, messageId, output.concepts);
        const { graph, transcripts } = store.getSnapshot();
        await adapter.persistSnapshot(graph, transcripts);
      }
      return output;
    },

    async getSessionCachedConcepts(sessionId) {
      return loadSessionConceptCache(sessionId, options.dataDir);
    },

    async clearConceptCache(sessionId) {
      if (sessionId && sessionId.trim().length > 0) {
        const existing = await loadSessionConceptCache(sessionId, options.dataDir);
        const msgCount = Object.keys(existing).length;
        const removed = await clearSessionConceptCache(sessionId, options.dataDir);
        return {
          clearedSessions: removed ? 1 : 0,
          clearedMessages: removed ? msgCount : 0,
        };
      }
      return clearAllConceptCaches(options.dataDir);
    },

    getRuntimeAnchorSync(sessionId) {
      if (!loadedStore) return null;
      return renderAnchorForStoreSession(loadedStore, sessionId);
    },

    async getRuntimeAnchorForSession(sessionId) {
      const store = await ensureStore();
      return renderAnchorForStoreSession(store, sessionId);
    },

    async inferClusterEdgeRelations(params) {
      const [store, settings] = await Promise.all([
        ensureStore(),
        loadCortexSettings(options.settingsPath, options.dataDir),
      ]);
      const activeNode = store.getActiveNodeOrNull();
      const targetClusterId = params?.clusterId?.trim() || activeNode?.cluster || '';
      const cluster = targetClusterId ? store.getCluster(targetClusterId) : undefined;
      if (!cluster) {
        return {
          clusterId: targetClusterId,
          updatedCount: 0,
          totalEdges: 0,
          usedFallback: false,
          fallbackReason: '未找到目标知识扇区',
          relations: [],
          snapshot: buildSnapshot(store),
        };
      }
      if (cluster.signalLost) {
        return {
          clusterId: cluster.id,
          updatedCount: 0,
          totalEdges: 0,
          usedFallback: false,
          fallbackReason: '当前扇区处于只读信号丢失状态',
          relations: [],
          snapshot: buildSnapshot(store),
        };
      }

      const clusterNodes = store.getClusterNodes(cluster.id);
      const nodeIdSet = new Set(clusterNodes.map((n) => n.id));
      const targetEdges = store
        .getGraph()
        .edges.filter((e) => !e.cross && nodeIdSet.has(e.from) && nodeIdSet.has(e.to));

      if (targetEdges.length === 0) {
        return {
          clusterId: cluster.id,
          updatedCount: 0,
          totalEdges: 0,
          usedFallback: false,
          relations: [],
          snapshot: buildSnapshot(store),
        };
      }

      // Place root node first so fallback heuristics can identify root edges reliably
      const orderedNodes = [...clusterNodes].sort((a, b) =>
        a.id === cluster.rootId ? -1 : b.id === cluster.rootId ? 1 : 0,
      );
      const nodeContexts = orderedNodes.map((n) => {
        const tr = store.getTranscript(n.sessionId);
        const summary = tr.messages
          .slice(-4)
          .map((m) => m.text.trim())
          .filter(Boolean)
          .join(' ')
          .slice(0, 180);
        return {
          id: n.id,
          title: n.title,
          ...(n.note ? { note: n.note } : {}),
          ...(n.sourceExcerpt ? { sourceExcerpt: n.sourceExcerpt } : {}),
          ...(summary ? { summary } : {}),
        };
      });

      const output = await inferEdgeRelations(
        {
          sectorSlogan: cluster.slogan,
          nodes: nodeContexts,
          edges: targetEdges.map((e) => ({
            edgeId: e.id,
            from: e.from,
            to: e.to,
            currentLabel: e.label,
          })),
        },
        resolveExtractInvoker(settings),
      );

      const updated = store.updateEdgeLabelsBatch(output.relations);
      if (updated.length > 0) {
        const { graph, transcripts } = store.getSnapshot();
        await adapter.persistSnapshot(graph, transcripts);
      }

      return {
        clusterId: cluster.id,
        updatedCount: updated.length,
        totalEdges: targetEdges.length,
        usedFallback: output.usedFallback,
        ...(output.fallbackReason ? { fallbackReason: output.fallbackReason } : {}),
        relations: output.relations,
        snapshot: buildSnapshot(store),
      };
    },

    async suggestCrossSectorBridges(nodeId) {
      const store = await ensureStore();
      const node = store.getNode(nodeId) ?? store.getActiveNode();
      const tr = store.getTranscript(node.sessionId);
      const summary = tr.messages
        .map((m) => m.text)
        .join(' ')
        .slice(0, 900);
      const candidates = store
        .getGraph()
        .nodes.filter((n) => n.cluster !== node.cluster);
      return runCrossSectorBridgePrompt(
        {
          sourceNodeId: node.id,
          sourceSummary: summary || node.title,
          candidateNodes: candidates,
        },
        adapter.getLlmInvoker(),
      );
    },
  };
}

interface CordisFetchRouteContext {
  connection?: {
    fetch?: {
      register?(opts: {
        path: string;
        methods: string[];
        requestBody: string;
        fetch: (request: Request) => Promise<Response>;
      }): (() => void) | void;
    };
  };
  effect?(cb: () => (() => void) | void, label?: string): void;
}

interface CordisRichHostContext extends CordisHostContextLike {
  provide?(serviceName: string, impl: unknown): void;
  inject?(deps: readonly string[], cb: (child: CordisFetchRouteContext) => void): void;
  logger?: { info?(msg: string): void; warn?(msg: string): void };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

async function resolveSessionMeta(
  ctx: CordisHostContextLike,
  sessionId: string | undefined,
  fallbackRoot: string,
  clientTitle?: string,
): Promise<{ root: string; title?: string; isChildSession: boolean }> {
  if (!sessionId) {
    return {
      root: fallbackRoot,
      ...(clientTitle ? { title: clientTitle } : {}),
      isChildSession: false,
    };
  }

  let resolvedTitle = clientTitle?.trim() || undefined;
  let resolvedRoot = fallbackRoot;
  let isChildSession = false;

  const sessions = ctx.get?.('sessions') as
    | {
        get?(id: string): {
          header?: { cwd?: string; title?: string; origin?: string; parentSession?: string };
        } | undefined;
      }
    | undefined;
  const liveSession = sessions?.get?.(sessionId);

  if (liveSession) {
    const liveCwd = liveSession.header?.cwd;
    if (typeof liveCwd === 'string' && liveCwd.length > 0) resolvedRoot = liveCwd;
    const origin = liveSession.header?.origin;
    if (origin === 'side' || origin === 'subagent' || Boolean(liveSession.header?.parentSession)) {
      isChildSession = true;
    }

    const sessionTitleSvc = ctx.get?.('sessionTitle') as
      | { get?(session: unknown): { title?: string } | undefined }
      | undefined;
    const foldedTitle = sessionTitleSvc?.get?.(liveSession)?.title;
    if (typeof foldedTitle === 'string' && foldedTitle.trim().length > 0) {
      resolvedTitle = foldedTitle.trim();
    } else if (typeof liveSession.header?.title === 'string' && liveSession.header.title.trim()) {
      resolvedTitle = liveSession.header.title.trim();
    }
  }

  if (resolvedRoot === fallbackRoot || !resolvedTitle || !isChildSession) {
    const persistence = ctx.get?.('sessionPersistence') as
      | {
          stat?(id: string): Promise<
            | {
                header?: {
                  cwd?: string;
                  title?: string;
                  origin?: string;
                  parentSession?: string;
                };
              }
            | undefined
          >;
        }
      | undefined;
    if (typeof persistence?.stat === 'function') {
      try {
        const snap = await persistence.stat(sessionId);
        const persistedCwd = snap?.header?.cwd;
        const persistedTitle = snap?.header?.title;
        if (resolvedRoot === fallbackRoot && typeof persistedCwd === 'string' && persistedCwd.length > 0) {
          resolvedRoot = persistedCwd;
        }
        if (!resolvedTitle && typeof persistedTitle === 'string' && persistedTitle.trim()) {
          resolvedTitle = persistedTitle.trim();
        }
        const persistedOrigin = snap?.header?.origin;
        if (
          persistedOrigin === 'side' ||
          persistedOrigin === 'subagent' ||
          Boolean(snap?.header?.parentSession)
        ) {
          isChildSession = true;
        }
      } catch {
        // Fall back cleanly
      }
    }
  }

  return {
    root: resolvedRoot,
    ...(resolvedTitle ? { title: resolvedTitle } : {}),
    isChildSession,
  };
}

export const name = 'dsh-cortex-cv';

export function apply(
  ctx: CordisRichHostContext,
  config?: CortexHostConfig,
): CortexHostController {
  const defaultWorkspaceRoot = config?.workspaceRoot ?? process.cwd();
  const customDataDir = config?.dataDir;

  const resolveWorkspaceDirFromEntity = (
    rawReg:
      | {
          readonly environments?: { mainDirectory?(envId: string): string | undefined };
        }
      | undefined,
    ws: { readonly path?: string; readonly defaultEnvironmentId?: string } | undefined,
  ): string | undefined => {
    if (!ws) return undefined;
    if (typeof ws.path === 'string' && ws.path.trim()) return ws.path.trim();
    if (
      typeof ws.defaultEnvironmentId === 'string' &&
      ws.defaultEnvironmentId.trim() &&
      typeof rawReg?.environments?.mainDirectory === 'function'
    ) {
      try {
        const dir = rawReg.environments.mainDirectory(ws.defaultEnvironmentId);
        if (typeof dir === 'string' && dir.trim()) return dir.trim();
      } catch {
        // Ignore missing environment lookup
      }
    }
    return undefined;
  };

  const resolveWorkspaceTitle = (workspacePath: string): string => {
    const clean = workspacePath.trim();
    if (!clean) return 'Workspace';
    const norm = clean.replace(/[\\/]+$/, '').toLowerCase();
    const rawReg = ctx.get?.('workspaceRegistry') as
      | {
          readonly environments?: { mainDirectory?(envId: string): string | undefined };
          list?(): readonly {
            readonly path?: string;
            readonly defaultEnvironmentId?: string;
            readonly title?: string;
          }[];
        }
      | undefined;
    if (typeof rawReg?.list === 'function') {
      for (const ws of rawReg.list()) {
        const wsPath = resolveWorkspaceDirFromEntity(rawReg, ws);
        if (wsPath && wsPath.replace(/[\\/]+$/, '').toLowerCase() === norm) {
          if (ws.title && ws.title.trim()) return ws.title.trim();
        }
      }
    }
    return path.basename(clean) || clean;
  };

  const collectLegacyWorkspaceSources = async (): Promise<LegacyWorkspaceSource[]> => {
    const sources: LegacyWorkspaceSource[] = [];
    const rawReg = ctx.get?.('workspaceRegistry') as
      | {
          readonly environments?: { mainDirectory?(envId: string): string | undefined };
          list?(): readonly {
            readonly path?: string;
            readonly defaultEnvironmentId?: string;
            readonly title?: string;
          }[];
        }
      | undefined;
    if (typeof rawReg?.list === 'function') {
      for (const ws of rawReg.list()) {
        const wsPath = resolveWorkspaceDirFromEntity(rawReg, ws);
        if (wsPath) {
          sources.push({
            path: wsPath,
            ...(ws.title ? { title: ws.title } : {}),
          });
        }
      }
    }
    if (!customDataDir) {
      const diskWorkspaces = await discoverDshRegisteredWorkspacesFromDisk();
      sources.push(...diskWorkspaces);
    }
    if (config?.workspaceRoot) {
      sources.push({
        path: config.workspaceRoot,
        title: resolveWorkspaceTitle(config.workspaceRoot),
      });
    }
    return sources;
  };

  const globalController = createCortexHostController(
    new CordisDshHostAdapter(ctx, defaultWorkspaceRoot, {
      ...(customDataDir ? { dataDir: customDataDir } : {}),
      legacyWorkspaceSources: collectLegacyWorkspaceSources,
    }),
    {
      ...(customDataDir ? { dataDir: customDataDir } : {}),
      ...(config?.settingsPath ? { settingsPath: config.settingsPath } : {}),
    },
  );

  if (typeof ctx.provide === 'function') {
    ctx.provide('cortexCv', globalController);
  }

  ctx.inject?.(['connection'], (child) => {
    child.effect?.(() => {
      const dispose = child.connection?.fetch?.register?.({
        path: CORTEX_API_ROUTE,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request: Request): Promise<Response> => {
          let body: Record<string, unknown>;
          try {
            const parsed: unknown = await request.json();
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
              return jsonResponse({ ok: false, error: 'Request body must be a JSON object' }, 400);
            }
            body = parsed as Record<string, unknown>;
          } catch {
            return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
          }

          const sessionId = typeof body.sessionId === 'string' ? body.sessionId : undefined;
          const clientTitle = typeof body.title === 'string' ? body.title : undefined;
          const meta = await resolveSessionMeta(ctx, sessionId, defaultWorkspaceRoot, clientTitle);
          const ctrl = globalController;

          const lightweight = body.lightweight === true;
          const shapeSnap = (snap: HostGraphSnapshot): HostGraphSnapshot =>
            lightweight ? { ...snap, transcripts: {} } : snap;

          try {
            switch (body.action) {
              case 'state': {
                const [snapshot, cachedConcepts] = await Promise.all([
                  ctrl.getSnapshot({
                    ...(sessionId ? { sessionId } : {}),
                    ...(meta.title ? { title: meta.title } : {}),
                  }),
                  sessionId
                    ? ctrl.getSessionCachedConcepts(sessionId)
                    : Promise.resolve<Record<string, ExtractedConcept[]>>({}),
                ]);
                return jsonResponse({
                  ok: true,
                  workspaceRoot: meta.root,
                  isChildSession: meta.isChildSession,
                  snapshot: shapeSnap(snapshot),
                  cachedConcepts,
                });
              }
              case 'concepts-get': {
                if (!sessionId) {
                  return jsonResponse({ ok: true, sessionId: '', messages: {} });
                }
                const messages = await ctrl.getSessionCachedConcepts(sessionId);
                return jsonResponse({ ok: true, sessionId, messages });
              }
              case 'concepts-clear': {
                const clearAll = body.all === true || !sessionId;
                const cleared = await ctrl.clearConceptCache(clearAll ? undefined : sessionId);
                return jsonResponse({ ok: true, ...cleared });
              }
              case 'reset': {
                const snapshot = await ctrl.resetWorkspace();
                return jsonResponse({ ok: true, workspaceRoot: meta.root, snapshot: shapeSnap(snapshot) });
              }
              case 'cortexify': {
                if (!sessionId) {
                  return jsonResponse({ ok: false, error: 'Missing sessionId' }, 400);
                }
                const rootTerm = typeof body.rootTerm === 'string' ? body.rootTerm : '';
                const result = await ctrl.cortexifySession({
                  sessionId,
                  rootTerm,
                  ...(meta.title ? { title: meta.title } : {}),
                  ...(meta.root
                    ? { workspacePath: meta.root, workspaceTitle: resolveWorkspaceTitle(meta.root) }
                    : {}),
                });
                return jsonResponse({
                  ok: true,
                  workspaceRoot: meta.root,
                  result: { ...result, snapshot: shapeSnap(result.snapshot) },
                });
              }
              case 'delete-sector': {
                const clusterId = typeof body.clusterId === 'string' ? body.clusterId : '';
                if (!clusterId) {
                  return jsonResponse({ ok: false, error: 'Missing clusterId' }, 400);
                }
                const result = await ctrl.deleteSector(clusterId);
                return jsonResponse({
                  ok: true,
                  workspaceRoot: meta.root,
                  result: { ...result, snapshot: shapeSnap(result.snapshot) },
                });
              }
              case 'archive-sessions': {
                const rawIds = Array.isArray(body.sessionIds) ? body.sessionIds : [];
                const sessionIds = rawIds.filter((x): x is string => typeof x === 'string');
                const archived = await ctrl.archiveSessions(sessionIds);
                return jsonResponse({ ok: true, archived });
              }
              case 'check-session': {
                const targetSid =
                  typeof body.targetSessionId === 'string' && body.targetSessionId.trim()
                    ? body.targetSessionId.trim()
                    : sessionId ?? '';
                const result = await ctrl.checkSessionAlive(targetSid);
                return jsonResponse({
                  ok: true,
                  alive: result.alive,
                  ...(result.reason ? { reason: result.reason } : {}),
                  ...(result.sessionId ? { sessionId: result.sessionId } : {}),
                  ...(result.snapshot ? { snapshot: shapeSnap(result.snapshot) } : {}),
                });
              }
              case 'save': {
                const graph = assertValidWorkspaceGraph(body.graph);
                if (body.graphOnly === true) {
                  await ctrl.saveGraphOnly(graph);
                  return jsonResponse({ ok: true });
                }
                const rawTr =
                  typeof body.transcripts === 'object' && body.transcripts !== null
                    ? (body.transcripts as Record<string, unknown>)
                    : {};
                const transcripts: Record<string, SessionTranscript> = {};
                for (const [sid, val] of Object.entries(rawTr)) {
                  transcripts[sid] = assertValidSessionTranscript(val);
                }
                await ctrl.saveSnapshot(graph, transcripts);
                return jsonResponse({ ok: true });
              }
              case 'spawn': {
                const term = typeof body.term === 'string' ? body.term : '';
                const spawnKind = typeof body.spawnKind === 'string' ? body.spawnKind : '点词分化';
                const edgeLabel =
                  typeof body.edgeLabel === 'string' ? body.edgeLabel : undefined;
                const parentNodeId =
                  typeof body.parentNodeId === 'string' ? body.parentNodeId : undefined;
                const sourceExcerpt =
                  typeof body.sourceExcerpt === 'string' ? body.sourceExcerpt : undefined;
                const childSessionId =
                  typeof body.childSessionId === 'string' ? body.childSessionId : undefined;
                if (childSessionId && term.trim()) {
                  const sessionCtrl = ctx.get?.('sessionController') as
                    | { rename?(req: { sessionId: string; title: string }): Promise<unknown> }
                    | undefined;
                  await sessionCtrl
                    ?.rename?.({ sessionId: childSessionId, title: term.trim() })
                    .catch(() => undefined);
                }
                const result = await ctrl.spawnChildNode({
                  term,
                  spawnKind,
                  ...(edgeLabel ? { edgeLabel } : {}),
                  ...(parentNodeId ? { parentNodeId } : {}),
                  ...(sourceExcerpt ? { sourceExcerpt } : {}),
                  ...(childSessionId ? { childSessionId } : {}),
                });
                return jsonResponse({
                  ok: true,
                  result: { ...result, snapshot: shapeSnap(result.snapshot) },
                });
              }
              case 'prompt': {
                const targetSessionId =
                  typeof body.targetSessionId === 'string' && body.targetSessionId.trim()
                    ? body.targetSessionId.trim()
                    : sessionId;
                const text = typeof body.text === 'string' ? body.text.trim() : '';
                if (!targetSessionId || !text) {
                  return jsonResponse({ ok: false, error: 'Missing targetSessionId or text' }, 400);
                }
                const sessionCtrl = ctx.get?.('sessionController') as
                  | {
                      prompt?(
                        req: {
                          requestId: string;
                          sessionId: string;
                          mode: 'queue' | 'steer';
                          content: readonly { type: 'text'; text: string }[];
                        },
                        signal: AbortSignal,
                      ): Promise<unknown>;
                    }
                  | undefined;
                if (typeof sessionCtrl?.prompt !== 'function') {
                  return jsonResponse({ ok: false, error: 'sessionController.prompt unavailable' }, 501);
                }
                const ac = new AbortController();
                await sessionCtrl.prompt(
                  {
                    requestId: `cortex-init-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                    sessionId: targetSessionId,
                    mode: 'queue',
                    content: [{ type: 'text', text }],
                  },
                  ac.signal,
                );
                return jsonResponse({ ok: true });
              }
              case 'settings-get': {
                const data = await ctrl.getSettings();
                return jsonResponse({ ok: true, ...data });
              }
              case 'settings-save': {
                const next = assertValidCortexSettings(body.settings);
                const data = await ctrl.saveSettings(next);
                return jsonResponse({ ok: true, ...data });
              }
              case 'settings-test': {
                const draft = body.settings ? assertValidCortexSettings(body.settings) : undefined;
                const sampleText =
                  typeof body.sampleText === 'string' ? body.sampleText : undefined;
                const result = await ctrl.testExtractLlm(draft, sampleText);
                return jsonResponse({ ok: true, result });
              }
              case 'extract': {
                const nodeId = typeof body.nodeId === 'string' ? body.nodeId : '';
                const messageId = typeof body.messageId === 'string' ? body.messageId : '';
                const assistantReply =
                  typeof body.assistantReply === 'string' ? body.assistantReply : '';
                const result = await ctrl.extractConceptsForReply({
                  ...(sessionId ? { sessionId } : {}),
                  nodeId,
                  messageId,
                  assistantReply,
                });
                if (result.usedFallback && result.fallbackReason) {
                  ctx.logger?.warn?.(
                    `dsh-cortex-cv: extract fell back (${result.fallbackReason})`,
                  );
                }
                return jsonResponse({ ok: true, result });
              }
              case 'bridges': {
                const nodeId = typeof body.nodeId === 'string' ? body.nodeId : '';
                const result = await ctrl.suggestCrossSectorBridges(nodeId);
                return jsonResponse({ ok: true, result });
              }
              case 'infer-edge-relations': {
                const clusterId =
                  typeof body.clusterId === 'string' && body.clusterId.trim()
                    ? body.clusterId.trim()
                    : undefined;
                const result = await ctrl.inferClusterEdgeRelations(
                  clusterId ? { clusterId } : undefined,
                );
                if (result.usedFallback && result.fallbackReason) {
                  ctx.logger?.warn?.(
                    `dsh-cortex-cv: infer-edge-relations fell back (${result.fallbackReason})`,
                  );
                }
                return jsonResponse({
                  ok: true,
                  result: { ...result, snapshot: shapeSnap(result.snapshot) },
                });
              }
              default:
                return jsonResponse({ ok: false, error: 'Unknown action' }, 400);
            }
          } catch (err) {
            return jsonResponse(
              { ok: false, error: err instanceof Error ? err.message : String(err) },
              500,
            );
          }
        },
      });
      return typeof dispose === 'function' ? dispose : undefined;
    }, 'dsh-cortex-cv: api route');
  });

  // Listen for native DSH session archival: if a CORTEX root session is deleted/archived,
  // archive all derived child sessions and mark the sector SIGNAL LOST while preserving graph nodes.
  ctx.on?.('workspace/session-archived', (rawReq: unknown) => {
    const req = rawReq as { sessionId?: string } | undefined;
    const archivedSessionId = req?.sessionId;
    if (!archivedSessionId || typeof archivedSessionId !== 'string') return;
    void globalController.handleExternalSessionArchived(archivedSessionId).catch(() => undefined);
  });

  // Startup global sync & orphan sweep: once workspaceRegistry is ready, load the global unified graph
  // (automatically migrating any unmigrated legacy `.dsh-knowledge/graph.json`) and archive orphaned
  // `origin: 'side'` child sessions across all registered workspaces.
  let registrySweepTriggered = false;
  const triggerRegistrySweep = (rawRegistry: unknown) => {
    if (registrySweepTriggered || typeof rawRegistry !== 'object' || rawRegistry === null) {
      return;
    }
    registrySweepTriggered = true;
    void (async () => {
      try {
        const swept = await globalController.sweepOrphanedChildSessions();
        if (swept.length > 0) {
          ctx.logger?.info?.(
            `dsh-cortex-cv: swept ${swept.length} orphaned CORTEX child session(s) across workspaces`,
          );
        }
      } catch {
        // Non-fatal startup sweep
      }
    })();
  };

  const immediateRegistry = ctx.get?.('workspaceRegistry');
  if (immediateRegistry) {
    triggerRegistrySweep(immediateRegistry);
  } else {
    ctx.inject?.(['workspaceRegistry'], (child) => {
      const reg =
        (child as unknown as CordisHostContextLike).get?.('workspaceRegistry') ??
        ctx.get?.('workspaceRegistry');
      triggerRegistrySweep(reg);
    });
  }

  // Runtime implicit domain anchoring for CORTEX child sessions:
  // Injects sector, full ancestor concept chain, parent sentence excerpt, and anti-workspace-pollution
  // guardrails into DSH's native `systemPrompt` without cluttering the user's chat bubble or touching
  // unrelated workspaces/root sessions.
  const CORTEX_ANCHOR_CONTEXT_NAME = 'cortex-cv-origin-anchor';
  let globalHasGraphCache: boolean | undefined;

  const resolveAnchorSyncForSession = (sessionId: string): string => {
    if (!sessionId || sessionId.startsWith('sess-')) return '';
    return globalController.getRuntimeAnchorSync(sessionId) ?? '';
  };

  const resolveAnchorAsyncForSession = async (sessionId: string): Promise<string> => {
    const syncHit = resolveAnchorSyncForSession(sessionId);
    if (syncHit) return syncHit;
    if (!sessionId || sessionId.startsWith('sess-')) return '';

    if (globalHasGraphCache === undefined) {
      try {
        const diskGraph = await loadGlobalGraph(customDataDir);
        globalHasGraphCache = Boolean(diskGraph && diskGraph.nodes.length > 0);
      } catch {
        globalHasGraphCache = false;
      }
    }
    if (!globalHasGraphCache) return '';
    return (await globalController.getRuntimeAnchorForSession(sessionId)) ?? '';
  };

  interface PromptContextRegistrar {
    context?(entry: {
      readonly name: string;
      readonly order: number;
      readonly text: string | ((assembleCtx: { session?: { id?: string; header?: { cwd?: string } } }) => string);
      readonly interpolate?: boolean;
    }): (() => void) | void;
  }

  interface PromptPresentationLike {
    contexts?: { name: string; text: string; interpolate?: boolean }[];
  }

  let promptContextRegistered = false;
  const registerRuntimePromptContext = (
    hostCtx: CordisFetchRouteContext,
    rawPromptSvc: unknown,
  ) => {
    if (promptContextRegistered || typeof rawPromptSvc !== 'object' || rawPromptSvc === null) {
      return;
    }
    const svc = rawPromptSvc as PromptContextRegistrar;
    if (typeof svc.context !== 'function') return;
    promptContextRegistered = true;
    const attach = () =>
      svc.context?.({
        name: CORTEX_ANCHOR_CONTEXT_NAME,
        order: 920,
        interpolate: false,
        text: (assembleCtx) => {
          const sid = assembleCtx?.session?.id;
          if (!sid) return '';
          return resolveAnchorSyncForSession(sid);
        },
      });
    if (typeof hostCtx.effect === 'function') {
      hostCtx.effect(() => {
        const dispose = attach();
        return typeof dispose === 'function' ? dispose : undefined;
      }, 'dsh-cortex-cv: runtime domain anchor');
    } else {
      attach();
    }
  };

  const immediatePromptSvc = ctx.get?.('systemPrompt');
  if (immediatePromptSvc) {
    registerRuntimePromptContext(ctx as unknown as CordisFetchRouteContext, immediatePromptSvc);
  } else {
    ctx.inject?.(['systemPrompt'], (child) => {
      const svc =
        (child as unknown as CordisHostContextLike).get?.('systemPrompt') ??
        ctx.get?.('systemPrompt');
      registerRuntimePromptContext(child, svc);
    });
  }

  ctx.on?.('system-prompt/assemble', async (rawAssembly: unknown, rawCtx: unknown, nextRaw: unknown) => {
    const next =
      typeof nextRaw === 'function'
        ? (nextRaw as () => Promise<PromptPresentationLike>)
        : async () => rawAssembly as PromptPresentationLike;
    const presentation = await next();
    const assembleCtx = rawCtx as { session?: { id?: string; header?: { cwd?: string } } } | undefined;
    const sid = assembleCtx?.session?.id;
    if (!sid || !presentation || !Array.isArray(presentation.contexts)) {
      return presentation;
    }
    const anchorText = await resolveAnchorAsyncForSession(sid).catch(() => '');
    const existingIdx = presentation.contexts.findIndex(
      (c) => c?.name === CORTEX_ANCHOR_CONTEXT_NAME,
    );
    if (!anchorText) {
      if (existingIdx !== -1) presentation.contexts.splice(existingIdx, 1);
      return presentation;
    }
    const nextEntry = {
      name: CORTEX_ANCHOR_CONTEXT_NAME,
      text: anchorText,
      interpolate: false,
    };
    if (existingIdx !== -1) {
      presentation.contexts[existingIdx] = nextEntry;
    } else {
      presentation.contexts.push(nextEntry);
    }
    return presentation;
  });

  ctx.logger?.info?.(`dsh-cortex-cv: host plugin ready (route ${CORTEX_API_ROUTE}, storage global)`);
  return globalController;
}
