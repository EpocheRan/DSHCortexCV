export {
  ChatMessageSchema,
  GraphEdgeSchema,
  GraphNodeSchema,
  SectorClusterSchema,
  SessionTranscriptSchema,
  WorkspaceGraphSchema,
  assertValidSessionTranscript,
  assertValidWorkspaceGraph,
  computeNodeDepth,
  estimateTranscriptTokens,
  getNodeChildrenCount,
  getNodeCrossCount,
  isEphemeralNode,
  isHiddenByFold,
  type ChatMessage,
  type GraphEdge,
  type GraphNode,
  type SectorCluster,
  type SessionTranscript,
  type WorkspaceGraph,
} from './contracts/graph.schema.js';

export {
  BridgeEventSchema,
  CrossSectorBridgeListSchema,
  CrossSectorBridgeSuggestionSchema,
  ExtractedConceptListSchema,
  ExtractedConceptSchema,
  HostGraphSnapshotSchema,
  MacroTopologyModeSchema,
  ResponsiveTierSchema,
  assertValidBridgeEvent,
  assertValidBridgeSuggestions,
  assertValidExtractedConcepts,
  assertValidHostGraphSnapshot,
  type BridgeEvent,
  type CrossSectorBridgeSuggestion,
  type ExtractedConcept,
  type HostGraphSnapshot,
  type MacroTopologyMode,
  type ResponsiveTier,
} from './contracts/bridge.schema.js';

export {
  COLLAPSED_CLUSTER_H,
  COLLAPSED_CLUSTER_W,
  LEFT_DEFAULT_WIDTH_PX,
  LEFT_MAX_WIDTH_PX,
  LEFT_MIN_WIDTH_PX,
  RIGHT_DEFAULT_WIDTH_PX,
  RIGHT_MAX_EXPANDED_PX,
  RIGHT_MIN_EXPANDED_PX,
  SPINE_SNAP_THRESHOLD_PX,
  SPINE_WIDTH_PX,
  buildCVPolyline,
  clampLeftPaneWidth,
  clampRightPaneWidth,
  computeAutoFitCamera,
  computeFractalLOD,
  computeGlobalLayoutTargets,
  evalPolyline,
  findCleanLocalPosition,
  resolveResponsiveTier,
  type CVPolyline,
  type CameraFitResult,
  type ClusterPositionTarget,
  type FractalLOD,
  type Point2D,
} from './core/layout.js';

export {
  WAFER_BANK_CAPACITY,
  buildWaferBank,
  clusterHasBridge,
  getClusterBridgePartners,
  type WaferBankView,
  type WaferSlotDescriptor,
} from './core/wafer.js';

export { createSeedWorkspace, type SeedWorkspaceBundle } from './core/seed.js';

export {
  CortexStore,
  type CortexStoreChangeEvent,
  type CortexStoreListener,
  type SpawnNodeOptions,
  type SpawnNodeResult,
} from './core/store.js';

export {
  GRAPH_FILE_NAME,
  KNOWLEDGE_DIR_NAME,
  SESSIONS_FILE_NAME,
  loadSessionTranscripts,
  loadWorkspaceGraph,
  resolveKnowledgePaths,
  saveSessionTranscripts,
  saveWorkspaceGraph,
} from './host/persistence.js';

export {
  fallbackExtractConcepts,
  runConceptExtractPrompt,
  runCrossSectorBridgePrompt,
  runOriginAnchorPrompt,
  type ConceptExtractInput,
  type ConceptExtractOutput,
  type CrossSectorBridgeInput,
  type CrossSectorBridgeOutput,
  type LlmInvokeFn,
  type OriginAnchorInput,
  type OriginAnchorOutput,
} from './host/prompt-pipeline.js';

export {
  CordisDshHostAdapter,
  LocalFallbackHostAdapter,
  type CordisHostContextLike,
  type CreateChildSessionParams,
  type DshSessionHostAdapter,
  type DshSessionHostCapabilities,
} from './host/session-adapter.js';

export {
  apply as applyHostPlugin,
  createCortexHostController,
  name as HOST_PLUGIN_NAME,
  type CortexHostConfig,
  type CortexHostController,
} from './host/index.js';

export {
  mountFluidSplitters,
  type SplitterController,
  type SplitterMountOptions,
} from './ui/shell-splitters.js';

export {
  PromptDefinitionSchema,
  PromptModelTierSchema,
  PromptOutputContractSchema,
  PromptVariableSpecSchema,
  extractTemplateVariables,
  validatePromptDefinition,
  type PromptDefinition,
  type PromptModelTier,
  type PromptOutputContract,
  type PromptVariableSpec,
} from './prompts/prompt.schema.js';

export { renderPrompt, type RenderedPrompt } from './prompts/render.js';
export { PROMPT_REGISTRY, getPromptById, type PromptId } from './prompts/registry.js';
