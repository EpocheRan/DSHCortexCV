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
    activeNodeId: Type.String({ minLength: 1 }),
    clusters: Type.Record(Type.String({ minLength: 1 }), SectorClusterSchema),
    nodes: Type.Array(GraphNodeSchema),
    edges: Type.Array(GraphEdgeSchema),
  },
  { additionalProperties: false },
);

export type SectorCluster = Static<typeof SectorClusterSchema>;
export type GraphNode = Static<typeof GraphNodeSchema>;
export type GraphEdge = Static<typeof GraphEdgeSchema>;
export type WorkspaceGraph = Static<typeof WorkspaceGraphSchema>;

export function assertValidWorkspaceGraph(input: unknown): WorkspaceGraph {
  if (Value.Check(WorkspaceGraphSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(WorkspaceGraphSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`WorkspaceGraph contract violation: ${issues}`);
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
