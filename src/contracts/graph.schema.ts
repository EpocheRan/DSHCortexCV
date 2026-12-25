import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

export const SectorClusterSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    idx: Type.Integer({ minimum: 1 }),
    code: Type.String({ pattern: '^C-[0-9]{2,}$' }),
    shortName: Type.String({ minLength: 1 }),
    enTag: Type.String({ minLength: 1 }),
    slogan: Type.String({ minLength: 1 }),
    rootId: Type.String({ minLength: 1 }),
    collapsed: Type.Boolean(),
    signalLost: Type.Optional(Type.Boolean()),
    workspacePath: Type.Optional(Type.String({ minLength: 1 })),
    workspaceTitle: Type.Optional(Type.String({ minLength: 1 })),
    w: Type.Number({ minimum: 120 }),
    h: Type.Number({ minimum: 60 }),
  },
  { additionalProperties: false },
);

export const GraphNodeSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    sessionId: Type.String({ minLength: 1 }),
    code: Type.String({ pattern: '^N-[0-9]{2,}$' }),
    cluster: Type.String({ minLength: 1 }),
    isRoot: Type.Boolean(),
    parent: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    title: Type.String({ minLength: 1 }),
    lx: Type.Number(),
    ly: Type.Number(),
    relGX: Type.Number(),
    relGY: Type.Number(),
    userTurns: Type.Integer({ minimum: 0 }),
    pinned: Type.Boolean(),
    folded: Type.Boolean(),
    spawnKind: Type.Optional(Type.String({ minLength: 1 })),
    sourceExcerpt: Type.Optional(Type.String({ maxLength: 600 })),
    note: Type.Optional(Type.String({ maxLength: 8000 })),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const GraphEdgeSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    from: Type.String({ minLength: 1 }),
    to: Type.String({ minLength: 1 }),
    label: Type.String({ minLength: 1 }),
    cross: Type.Boolean(),
  },
  { additionalProperties: false },
);

export const WorkspaceGraphSchema = Type.Object(
  {
    version: Type.Integer({ minimum: 1 }),
    workspaceId: Type.String({ minLength: 1 }),
    activeNodeId: Type.String(),
    clusters: Type.Record(Type.String({ minLength: 1 }), SectorClusterSchema),
    nodes: Type.Array(GraphNodeSchema),
    edges: Type.Array(GraphEdgeSchema),
  },
  { additionalProperties: false },
);

export const ChatMessageSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    role: Type.Union([Type.Literal('user'), Type.Literal('assistant')]),
    text: Type.String(),
    createdAt: Type.Integer({ minimum: 0 }),
    concepts: Type.Optional(
      Type.Array(
        Type.Object(
          {
            term: Type.String({ minLength: 1 }),
            reason: Type.String(),
          },
          { additionalProperties: false },
        ),
      ),
    ),
  },
  { additionalProperties: false },
);

export const SessionTranscriptSchema = Type.Object(
  {
    sessionId: Type.String({ minLength: 1 }),
    quickAsk: Type.Optional(Type.String()),
    messages: Type.Array(ChatMessageSchema),
  },
  { additionalProperties: false },
);

export type SectorCluster = Static<typeof SectorClusterSchema>;
export type GraphNode = Static<typeof GraphNodeSchema>;
export type GraphEdge = Static<typeof GraphEdgeSchema>;
export type WorkspaceGraph = Static<typeof WorkspaceGraphSchema>;
export type ChatMessage = Static<typeof ChatMessageSchema>;
export type SessionTranscript = Static<typeof SessionTranscriptSchema>;

export function assertValidWorkspaceGraph(input: unknown): WorkspaceGraph {
  if (Value.Check(WorkspaceGraphSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(WorkspaceGraphSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`WorkspaceGraph contract violation: ${issues}`);
}

export function assertValidSessionTranscript(input: unknown): SessionTranscript {
  if (Value.Check(SessionTranscriptSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(SessionTranscriptSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`SessionTranscript contract violation: ${issues}`);
}

export function isEphemeralNode(
  node: GraphNode,
  allNodes: readonly GraphNode[],
): boolean {
  if (node.isRoot || node.pinned || node.userTurns > 0) {
    return false;
  }
  return !allNodes.some((candidate) => candidate.parent === node.id);
}

export function computeNodeDepth(
  node: GraphNode,
  nodeMap: ReadonlyMap<string, GraphNode>,
): number {
  let depth = 0;
  let cur: GraphNode | undefined = node;
  const visited = new Set<string>();
  while (cur && cur.parent !== null) {
    if (visited.has(cur.id)) break;
    visited.add(cur.id);
    depth += 1;
    cur = nodeMap.get(cur.parent);
  }
  return depth;
}

export function isHiddenByFold(
  node: GraphNode,
  nodeMap: ReadonlyMap<string, GraphNode>,
): boolean {
  let cur: GraphNode | undefined = node;
  const visited = new Set<string>();
  while (cur && cur.parent !== null) {
    if (visited.has(cur.id)) break;
    visited.add(cur.id);
    const parentNode = nodeMap.get(cur.parent);
    if (parentNode?.folded) return true;
    cur = parentNode;
  }
  return false;
}

export function getNodeChildrenCount(
  nodeId: string,
  allNodes: readonly GraphNode[],
): number {
  let count = 0;
  for (const n of allNodes) {
    if (n.parent === nodeId) count += 1;
  }
  return count;
}

export function getNodeCrossCount(
  nodeId: string,
  allEdges: readonly GraphEdge[],
): number {
  let count = 0;
  for (const e of allEdges) {
    if (e.cross && (e.from === nodeId || e.to === nodeId)) count += 1;
  }
  return count;
}

export function estimateTranscriptTokens(transcript: SessionTranscript | undefined): number {
  if (!transcript || transcript.messages.length === 0) return 16;
  let chars = 0;
  for (const m of transcript.messages) {
    chars += m.text.trim().length;
  }
  return Math.max(16, Math.round(chars * 1.45));
}
