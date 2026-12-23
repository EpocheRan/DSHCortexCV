import { assertValidHostGraphSnapshot, type HostGraphSnapshot } from '../contracts/bridge.schema.js';
import type { SessionTranscript, WorkspaceGraph } from '../contracts/graph.schema.js';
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

export interface CortexHostConfig {
  readonly workspaceRoot?: string;
}

export interface CortexHostController {
  readonly adapter: DshSessionHostAdapter;
  getSnapshot(): Promise<HostGraphSnapshot>;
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

    async getSnapshot(): Promise<HostGraphSnapshot> {
      const store = await ensureStore();
      const { graph, transcripts } = store.getSnapshot();
      return assertValidHostGraphSnapshot({
        graph,
        transcripts,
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

export const name = 'dsh-cortex-cv';

export function apply(
  ctx: CordisHostContextLike & {
    provide?(serviceName: string, impl: unknown): void;
  },
  config?: CortexHostConfig,
): CortexHostController {
  const workspaceRoot = config?.workspaceRoot ?? process.cwd();
  const adapter = new CordisDshHostAdapter(ctx, workspaceRoot);
  const controller = createCortexHostController(adapter);
  if (typeof ctx.provide === 'function') {
    ctx.provide('cortexCv', controller);
  }
  return controller;
}
