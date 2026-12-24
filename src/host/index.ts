import { assertValidHostGraphSnapshot, type HostGraphSnapshot } from '../contracts/bridge.schema.js';
import {
  assertValidSessionTranscript,
  assertValidWorkspaceGraph,
  type SessionTranscript,
  type WorkspaceGraph,
} from '../contracts/graph.schema.js';
import { createEmptyWorkspace } from '../core/seed.js';
import { CortexStore } from '../core/store.js';
import {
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
} from './session-adapter.js';

export const CORTEX_API_ROUTE = '/api/cortex-cv';

export interface CortexHostConfig {
  readonly workspaceRoot?: string;
}

export interface CortexHostController {
  readonly adapter: DshSessionHostAdapter;
  getSnapshot(sessionMeta?: { sessionId?: string; title?: string }): Promise<HostGraphSnapshot>;
  resetWorkspace(sessionMeta?: { sessionId?: string; title?: string }): Promise<HostGraphSnapshot>;
  saveSnapshot(
    graph: WorkspaceGraph,
    transcripts: Readonly<Record<string, SessionTranscript>>,
  ): Promise<void>;
  spawnChildNode(params: {
    term: string;
    spawnKind: string;
    sourceExcerpt?: string;
  }): Promise<{
    nodeId: string;
    sessionId: string;
    anchor: OriginAnchorOutput;
    snapshot: HostGraphSnapshot;
  }>;
  extractConceptsForReply(params: {
    nodeId: string;
    messageId: string;
    assistantReply: string;
  }): Promise<ConceptExtractOutput>;
  suggestCrossSectorBridges(nodeId: string): Promise<CrossSectorBridgeOutput>;
}

export function createCortexHostController(
  adapter: DshSessionHostAdapter,
): CortexHostController {
  let storePromise: Promise<CortexStore> | null = null;

  const ensureStore = async (): Promise<CortexStore> => {
    if (!storePromise) {
      storePromise = adapter.loadSnapshot().then((snap) => {
        const validated = assertValidHostGraphSnapshot(snap);
        return new CortexStore(validated.graph, validated.transcripts);
      });
    }
    return storePromise;
  };

  return {
    adapter,

    async getSnapshot(sessionMeta): Promise<HostGraphSnapshot> {
      const store = await ensureStore();
      if (sessionMeta?.sessionId) {
        const beforeCount = store.getGraph().nodes.length;
        const beforeActive = store.getActiveNode().id;
        store.bindOrCreateSessionOrigin(sessionMeta.sessionId, sessionMeta.title);
        if (
          store.getGraph().nodes.length !== beforeCount ||
          store.getActiveNode().id !== beforeActive
        ) {
          const updated = store.getSnapshot();
          await adapter.persistSnapshot(updated.graph, updated.transcripts);
        }
      }
      const { graph, transcripts } = store.getSnapshot();
      return assertValidHostGraphSnapshot({
        graph,
        transcripts,
        hostCapabilities: { ...adapter.capabilities },
      });
    },

    async resetWorkspace(sessionMeta): Promise<HostGraphSnapshot> {
      const store = await ensureStore();
      const wsId = store.getGraph().workspaceId;
      const fresh = createEmptyWorkspace(wsId, sessionMeta);
      store.hydrate(fresh.graph, fresh.transcripts);
      await adapter.persistSnapshot(fresh.graph, fresh.transcripts);
      return assertValidHostGraphSnapshot({
        graph: fresh.graph,
        transcripts: fresh.transcripts,
        hostCapabilities: { ...adapter.capabilities },
      });
    },

    async saveSnapshot(graph, transcripts): Promise<void> {
      const store = await ensureStore();
      store.hydrate(graph, transcripts);
      await adapter.persistSnapshot(graph, transcripts);
    },

    async spawnChildNode({ term, spawnKind, sourceExcerpt }) {
      const store = await ensureStore();
      const parent = store.getActiveNode();
      const cluster = store.getCluster(parent.cluster);
      const anchor = await runOriginAnchorPrompt(
        {
          parentNodeTitle: parent.title,
          sectorSlogan: cluster?.slogan ?? parent.cluster,
          conceptTerm: term,
          ...(sourceExcerpt ? { sourceExcerpt } : {}),
        },
        adapter.getLlmInvoker(),
      );

      const { sessionId } = await adapter.createChildSession({
        parentSessionId: parent.sessionId,
        title: term,
        anchorSystem: anchor.rendered.system,
        anchorUser: anchor.rendered.user,
      });

      const result = store.spawnOrTeleport({
        term,
        spawnKind,
        sessionId,
        initialAssistantText: anchor.responseText,
      });

      await adapter.switchSession(result.node.sessionId);
      const { graph, transcripts } = store.getSnapshot();
      await adapter.persistSnapshot(graph, transcripts);

      return {
        nodeId: result.node.id,
        sessionId: result.node.sessionId,
        anchor,
        snapshot: assertValidHostGraphSnapshot({
          graph,
          transcripts,
          hostCapabilities: { ...adapter.capabilities },
        }),
      };
    },

    async extractConceptsForReply({ nodeId, messageId, assistantReply }) {
      const store = await ensureStore();
      const node = store.getNode(nodeId) ?? store.getActiveNode();
      const existingNodeIds = store.getGraph().nodes.map((n) => n.id);
      const output = await runConceptExtractPrompt(
        {
          currentNodeTitle: node.title,
          existingNodeIds,
          assistantReply,
        },
        adapter.getLlmInvoker(),
      );
      store.attachAssistantConcepts(node.id, messageId, output.concepts);
      const { graph, transcripts } = store.getSnapshot();
      await adapter.persistSnapshot(graph, transcripts);
      return output;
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
): Promise<{ root: string; title?: string }> {
  if (!sessionId) {
    return { root: fallbackRoot, ...(clientTitle ? { title: clientTitle } : {}) };
  }

  let resolvedTitle = clientTitle?.trim() || undefined;
  let resolvedRoot = fallbackRoot;

  const sessions = ctx.get?.('sessions') as
    | { get?(id: string): { header?: { cwd?: string; title?: string } } | undefined }
    | undefined;
  const liveSession = sessions?.get?.(sessionId);

  if (liveSession) {
    const liveCwd = liveSession.header?.cwd;
    if (typeof liveCwd === 'string' && liveCwd.length > 0) resolvedRoot = liveCwd;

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

  if (resolvedRoot === fallbackRoot || !resolvedTitle) {
    const persistence = ctx.get?.('sessionPersistence') as
      | { stat?(id: string): Promise<{ header?: { cwd?: string; title?: string } } | undefined> }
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
      } catch {
        // Fall back cleanly
      }
    }
  }

  return { root: resolvedRoot, ...(resolvedTitle ? { title: resolvedTitle } : {}) };
}

export const name = 'dsh-cortex-cv';

export function apply(
  ctx: CordisRichHostContext,
  config?: CortexHostConfig,
): CortexHostController {
  const defaultWorkspaceRoot = config?.workspaceRoot ?? process.cwd();
  const controllersByRoot = new Map<string, CortexHostController>();

  const getControllerForRoot = (root: string): CortexHostController => {
    const existing = controllersByRoot.get(root);
    if (existing) return existing;
    const ctrl = createCortexHostController(new CordisDshHostAdapter(ctx, root));
    controllersByRoot.set(root, ctrl);
    return ctrl;
  };

  const defaultController = getControllerForRoot(defaultWorkspaceRoot);
  if (typeof ctx.provide === 'function') {
    ctx.provide('cortexCv', defaultController);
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
          const ctrl = getControllerForRoot(meta.root);

          try {
            switch (body.action) {
              case 'state': {
                const snapshot = await ctrl.getSnapshot({
                  ...(sessionId ? { sessionId } : {}),
                  ...(meta.title ? { title: meta.title } : {}),
                });
                return jsonResponse({ ok: true, workspaceRoot: meta.root, snapshot });
              }
              case 'reset': {
                const snapshot = await ctrl.resetWorkspace({
                  ...(sessionId ? { sessionId } : {}),
                  ...(meta.title ? { title: meta.title } : {}),
                });
                return jsonResponse({ ok: true, workspaceRoot: meta.root, snapshot });
              }
              case 'save': {
                const graph = assertValidWorkspaceGraph(body.graph);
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
                const sourceExcerpt =
                  typeof body.sourceExcerpt === 'string' ? body.sourceExcerpt : undefined;
                const result = await ctrl.spawnChildNode({
                  term,
                  spawnKind,
                  ...(sourceExcerpt ? { sourceExcerpt } : {}),
                });
                return jsonResponse({ ok: true, result });
              }
              case 'extract': {
                const nodeId = typeof body.nodeId === 'string' ? body.nodeId : '';
                const messageId = typeof body.messageId === 'string' ? body.messageId : '';
                const assistantReply =
                  typeof body.assistantReply === 'string' ? body.assistantReply : '';
                const result = await ctrl.extractConceptsForReply({
                  nodeId,
                  messageId,
                  assistantReply,
                });
                return jsonResponse({ ok: true, result });
              }
              case 'bridges': {
                const nodeId = typeof body.nodeId === 'string' ? body.nodeId : '';
                const result = await ctrl.suggestCrossSectorBridges(nodeId);
                return jsonResponse({ ok: true, result });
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

  ctx.logger?.info?.(`dsh-cortex-cv: host plugin ready (route ${CORTEX_API_ROUTE})`);
  return defaultController;
}
