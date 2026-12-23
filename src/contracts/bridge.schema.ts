import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { SessionTranscriptSchema, WorkspaceGraphSchema } from './graph.schema.js';

export const ResponsiveTierSchema = Type.Union([
  Type.Literal('spine'),
  Type.Literal('xs'),
  Type.Literal('sm'),
  Type.Literal('md'),
  Type.Literal('xl'),
]);

export const MacroTopologyModeSchema = Type.Union([
  Type.Literal('matrix'),
  Type.Literal('constellation'),
]);

export const ExtractedConceptSchema = Type.Object(
  {
    term: Type.String({ minLength: 1, maxLength: 80 }),
    reason: Type.String({ minLength: 1, maxLength: 80 }),
  },
  { additionalProperties: false },
);

export const ExtractedConceptListSchema = Type.Array(ExtractedConceptSchema, {
  maxItems: 12,
});

export const CrossSectorBridgeSuggestionSchema = Type.Object(
  {
    targetNodeId: Type.String({ minLength: 1 }),
    label: Type.String({ minLength: 1, maxLength: 24 }),
    confidence: Type.Number({ minimum: 0, maximum: 1 }),
  },
  { additionalProperties: false },
);

export const CrossSectorBridgeListSchema = Type.Array(CrossSectorBridgeSuggestionSchema, {
  maxItems: 4,
});

export const HostGraphSnapshotSchema = Type.Object(
  {
    graph: WorkspaceGraphSchema,
    transcripts: Type.Record(Type.String({ minLength: 1 }), SessionTranscriptSchema),
    hostCapabilities: Type.Object(
      {
        nativeSessionApi: Type.Boolean(),
        nativeLlmApi: Type.Boolean(),
        nativeMenubarSlot: Type.Boolean(),
        nativeLeftSidebarFilter: Type.Boolean(),
        nativeSelectionSlot: Type.Boolean(),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

export const BridgeEventSchema = Type.Union([
  Type.Object(
    {
      type: Type.Literal('graph.loaded'),
      workspaceId: Type.String({ minLength: 1 }),
      nodeCount: Type.Integer({ minimum: 0 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      type: Type.Literal('session.switched'),
      nodeId: Type.String({ minLength: 1 }),
      sessionId: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      type: Type.Literal('session.spawned'),
      parentNodeId: Type.String({ minLength: 1 }),
      nodeId: Type.String({ minLength: 1 }),
      sessionId: Type.String({ minLength: 1 }),
      spawnKind: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      type: Type.Literal('concepts.extracted'),
      nodeId: Type.String({ minLength: 1 }),
      messageId: Type.String({ minLength: 1 }),
      concepts: ExtractedConceptListSchema,
    },
    { additionalProperties: false },
  ),
]);

export type ResponsiveTier = Static<typeof ResponsiveTierSchema>;
export type MacroTopologyMode = Static<typeof MacroTopologyModeSchema>;
export type ExtractedConcept = Static<typeof ExtractedConceptSchema>;
export type CrossSectorBridgeSuggestion = Static<typeof CrossSectorBridgeSuggestionSchema>;
export type HostGraphSnapshot = Static<typeof HostGraphSnapshotSchema>;
export type BridgeEvent = Static<typeof BridgeEventSchema>;

export function assertValidExtractedConcepts(input: unknown): ExtractedConcept[] {
  if (Value.Check(ExtractedConceptListSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(ExtractedConceptListSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`ExtractedConceptList contract violation: ${issues}`);
}

export function assertValidBridgeSuggestions(input: unknown): CrossSectorBridgeSuggestion[] {
  if (Value.Check(CrossSectorBridgeListSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(CrossSectorBridgeListSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`CrossSectorBridgeList contract violation: ${issues}`);
}

export function assertValidHostGraphSnapshot(input: unknown): HostGraphSnapshot {
  if (Value.Check(HostGraphSnapshotSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(HostGraphSnapshotSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`HostGraphSnapshot contract violation: ${issues}`);
}

export function assertValidBridgeEvent(input: unknown): BridgeEvent {
  if (Value.Check(BridgeEventSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(BridgeEventSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`BridgeEvent contract violation: ${issues}`);
}
