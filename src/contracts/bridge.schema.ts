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

export const InferredEdgeRelationSchema = Type.Object(
  {
    edgeId: Type.String({ minLength: 1, maxLength: 120 }),
    label: Type.String({ minLength: 1, maxLength: 24 }),
  },
  { additionalProperties: false },
);

export const InferredEdgeRelationListSchema = Type.Array(InferredEdgeRelationSchema, {
  maxItems: 120,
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

export const ExtractLlmModeSchema = Type.Union([
  Type.Literal('follow-default'),
  Type.Literal('custom'),
  Type.Literal('offline'),
]);

export const CortexSettingsSchema = Type.Object(
  {
    version: Type.Literal(1),
    extractLlmMode: ExtractLlmModeSchema,
    extractProvider: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    extractModel: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
    extractReasoningEffort: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
    maxConceptsPerMessage: Type.Integer({ minimum: 3, maximum: 8 }),
    strictDomainFilter: Type.Boolean(),
  },
  { additionalProperties: false },
);

export const HostModelCatalogItemSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1 }),
    description: Type.Optional(Type.String()),
    reasoningEfforts: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
  },
  { additionalProperties: false },
);

export const HostModelProviderGroupSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1 }),
    models: Type.Array(HostModelCatalogItemSchema),
  },
  { additionalProperties: false },
);

export const HostModelCatalogSchema = Type.Object(
  {
    defaultProvider: Type.Optional(Type.String()),
    defaultModel: Type.Optional(Type.String()),
    groups: Type.Array(HostModelProviderGroupSchema),
  },
  { additionalProperties: false },
);

export const SessionConceptCacheSchema = Type.Object(
  {
    version: Type.Literal(1),
    sessionId: Type.String({ minLength: 1, maxLength: 160 }),
    updatedAt: Type.Integer({ minimum: 0 }),
    messages: Type.Record(Type.String({ minLength: 1 }), ExtractedConceptListSchema),
  },
  { additionalProperties: false },
);

export type ResponsiveTier = Static<typeof ResponsiveTierSchema>;
export type MacroTopologyMode = Static<typeof MacroTopologyModeSchema>;
export type ExtractedConcept = Static<typeof ExtractedConceptSchema>;
export type CrossSectorBridgeSuggestion = Static<typeof CrossSectorBridgeSuggestionSchema>;
export type InferredEdgeRelation = Static<typeof InferredEdgeRelationSchema>;
export type HostGraphSnapshot = Static<typeof HostGraphSnapshotSchema>;
export type BridgeEvent = Static<typeof BridgeEventSchema>;
export type ExtractLlmMode = Static<typeof ExtractLlmModeSchema>;
export type CortexSettings = Static<typeof CortexSettingsSchema>;
export type HostModelCatalogItem = Static<typeof HostModelCatalogItemSchema>;
export type HostModelProviderGroup = Static<typeof HostModelProviderGroupSchema>;
export type HostModelCatalog = Static<typeof HostModelCatalogSchema>;
export type SessionConceptCache = Static<typeof SessionConceptCacheSchema>;

export const DEFAULT_CORTEX_SETTINGS: CortexSettings = {
  version: 1,
  extractLlmMode: 'follow-default',
  maxConceptsPerMessage: 6,
  strictDomainFilter: true,
};

export function assertValidCortexSettings(input: unknown): CortexSettings {
  if (Value.Check(CortexSettingsSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(CortexSettingsSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`CortexSettings contract violation: ${issues}`);
}

export function assertValidHostModelCatalog(input: unknown): HostModelCatalog {
  if (Value.Check(HostModelCatalogSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(HostModelCatalogSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`HostModelCatalog contract violation: ${issues}`);
}

export function assertValidSessionConceptCache(input: unknown): SessionConceptCache {
  if (Value.Check(SessionConceptCacheSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(SessionConceptCacheSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`SessionConceptCache contract violation: ${issues}`);
}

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

export function assertValidInferredEdgeRelations(input: unknown): InferredEdgeRelation[] {
  if (Value.Check(InferredEdgeRelationListSchema, input)) {
    return input;
  }
  const issues = [...Value.Errors(InferredEdgeRelationListSchema, input)]
    .map((err) => `${err.path || '/'}: ${err.message}`)
    .join('; ');
  throw new Error(`InferredEdgeRelationList contract violation: ${issues}`);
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
