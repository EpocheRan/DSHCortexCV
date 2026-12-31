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
  CortexSettingsSchema,
  CrossSectorBridgeListSchema,
  CrossSectorBridgeSuggestionSchema,
  DEFAULT_CORTEX_SETTINGS,
  ExtractLlmModeSchema,
  ExtractedConceptListSchema,
  ExtractedConceptSchema,
  HostGraphSnapshotSchema,
  HostModelCatalogItemSchema,
  HostModelCatalogSchema,
  HostModelProviderGroupSchema,
  InferredEdgeRelationListSchema,
  InferredEdgeRelationSchema,
  MacroTopologyModeSchema,
  ResponsiveTierSchema,
  SessionConceptCacheSchema,
  assertValidBridgeEvent,
  assertValidBridgeSuggestions,
  assertValidCortexSettings,
  assertValidExtractedConcepts,
  assertValidHostGraphSnapshot,
  assertValidHostModelCatalog,
  assertValidInferredEdgeRelations,
  assertValidSessionConceptCache,
  type BridgeEvent,
  type CortexSettings,
  type CrossSectorBridgeSuggestion,
  type ExtractLlmMode,
  type ExtractedConcept,
  type HostGraphSnapshot,
  type HostModelCatalog,
  type HostModelCatalogItem,
  type HostModelProviderGroup,
  type InferredEdgeRelation,
  type MacroTopologyMode,
  type ResponsiveTier,
  type SessionConceptCache,
} from './contracts/bridge.schema.js';

export {
  COLLAPSED_CLUSTER_H,
  COLLAPSED_CLUSTER_W,
  LEFT_DEFAULT_WIDTH_PX,
  LEFT_MAX_WIDTH_PX,
  LEFT_MIN_WIDTH_PX,
  MACRO_GAP_X,
  MACRO_GAP_Y,
  MACRO_NODE_H,
  MACRO_NODE_W,
  RIGHT_DEFAULT_WIDTH_PX,
  RIGHT_MAX_EXPANDED_PX,
  RIGHT_MIN_EXPANDED_PX,
  SPINE_SNAP_THRESHOLD_PX,
  SPINE_WIDTH_PX,
  TREE_LEVEL_H,
  TREE_SLOT_W,
  buildCVPolyline,
  clampLeftPaneWidth,
  clampRightPaneWidth,
  computeAutoFitCamera,
  computeFractalLOD,
  computeGlobalLayoutTargets,
  computeMacroClusterGeometry,
  computeTidyClusterLayout,
  evalPolyline,
  findCleanLocalPosition,
  resolveResponsiveTier,
  routeClusterEdges,
  type CVPolyline,
  type CVPolylineObstacle,
  type CVPolylineRouteOptions,
  type CameraFitResult,
  type ClusterPositionTarget,
  type FractalLOD,
  type MacroBranchGroupBox,
  type MacroClusterGeometry,
  type MacroNodeRect,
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

export {
  buildExportFilename,
  buildGraphExportPayload,
  buildJsonCanvasDocument,
  escapeXml,
  serializeGraphToGraphML,
  serializeGraphToJsonCanvas,
  type GraphExportFormat,
  type GraphExportOptions,
  type GraphExportPayload,
  type GraphExportStats,
  type JsonCanvasColor,
  type JsonCanvasDocument,
  type JsonCanvasEdge,
  type JsonCanvasEnd,
  type JsonCanvasGroupNode,
  type JsonCanvasNode,
  type JsonCanvasSide,
  type JsonCanvasTextNode,
} from './core/graph-export.js';

export {
  createBlankWorkspace,
  createEmptyWorkspace,
  createSeedWorkspace,
  type SeedWorkspaceBundle,
} from './core/seed.js';

export {
  CortexStore,
  extractKnowledgeNodeName,
  isGenericNodeName,
  sanitizeEdgeLabel,
  type CortexStoreChangeEvent,
  type CortexStoreListener,
  type SpawnNodeOptions,
  type SpawnNodeResult,
} from './core/store.js';

export {
  GRAPH_FILE_NAME,
  KNOWLEDGE_DIR_NAME,
  SESSIONS_FILE_NAME,
  backupGlobalGraph,
  discoverDshRegisteredWorkspacesFromDisk,
  loadDshArchivedSessionIdsFromDisk,
  loadGlobalGraph,
  loadGlobalTranscripts,
  loadSessionTranscripts,
  loadWorkspaceGraph,
  mergeWorkspaceGraphIntoGlobal,
  migrateLegacyWorkspacesIntoGlobal,
  resolveGlobalKnowledgePaths,
  resolveKnowledgePaths,
  saveGlobalGraph,
  saveGlobalTranscripts,
  type GlobalMergeResult,
  type GlobalMigrationSummary,
  type LegacyWorkspaceSource,
} from './host/persistence.js';

export {
  fallbackExtractConcepts,
  fallbackInferEdgeRelations,
  inferEdgeRelations,
  isValidDomainTerm,
  runConceptExtractPrompt,
  runCrossSectorBridgePrompt,
  runOriginAnchorPrompt,
  type ConceptExtractInput,
  type ConceptExtractOutput,
  type CrossSectorBridgeInput,
  type CrossSectorBridgeOutput,
  type EdgeRelationInferInput,
  type EdgeRelationInferOutput,
  type EdgeRelationItemInput,
  type EdgeRelationNodeContext,
  type LlmInvokeFn,
  type OriginAnchorInput,
  type OriginAnchorOutput,
} from './host/prompt-pipeline.js';

export {
  loadCortexSettings,
  resolveCortexDataDir,
  resolveCortexSettingsPath,
  saveCortexSettings,
} from './host/settings-store.js';

export {
  clearAllConceptCaches,
  clearSessionConceptCache,
  loadSessionConceptCache,
  resolveConceptCacheDir,
  resolveSessionConceptCachePath,
  saveMessageConceptsToCache,
} from './host/concept-cache-store.js';

export {
  CordisDshHostAdapter,
  LocalFallbackHostAdapter,
  type CordisDshHostAdapterOptions,
  type CordisHostContextLike,
  type CreateChildSessionParams,
  type DshSessionHostAdapter,
  type DshSessionHostCapabilities,
  type LlmRouteOverride,
} from './host/session-adapter.js';

export {
  CORTEX_API_ROUTE,
  apply,
  apply as applyHostPlugin,
  createCortexHostController,
  name,
  name as HOST_PLUGIN_NAME,
  type ClusterEdgeRelationInferResult,
  type CortexHostConfig,
  type CortexHostController,
  type EffectiveExtractLlm,
  type ExtractLlmTestResult,
} from './host/index.js';

export {
  mountFluidSplitters,
  type SplitterController,
  type SplitterMountOptions,
} from './ui/shell-splitters.js';

export { CORTEX_STYLES, ensureCortexStylesInjected } from './ui/styles.js';

export {
  bridgeIconHtml,
  bridgeIconSvgShapes,
  cortexGlyphActiveSvg,
  cortexGlyphPrevSvg,
  escapeHtml,
  renderWaferBadgeSvgInner,
  transferRailSvg,
} from './ui/svg-icons.js';

export {
  buildSemanticMatrix3x3Svg,
  buildTurnGaugeBarsSvg,
  renderCrossSectorStubSvg,
  renderDynamicRulersMarkup,
  renderPhysicalCVEdgeSvg,
  renderPhysicalCVNodeSvg,
  renderReticleSvgMarkup,
  type NodeRenderMetrics,
  type ReticleState,
} from './ui/local-svg.js';

export {
  LocalVisorView,
  type EdgeRelationInferActionResult,
  type LocalPointerState,
  type LocalViewportState,
  type LocalVisorCallbacks,
  type ManualNodeCreateRequest,
  type ManualNodeCreateResult,
} from './ui/local-visor.js';

export {
  ConceptBranchController,
  bindSelectionActionPill,
  renderHighlightedTextHtml,
  segmentHighlightedText,
  type ConceptBranchResult,
  type HighlightSegment,
  type SelectionPillController,
} from './ui/concept-engine.js';

export {
  DomConceptHighlightManager,
  collectConceptRangesInElement,
  findAssistantMessageContainer,
  findAssistantMessageContainers,
  type HighlightHitEntry,
} from './ui/dom-concept-overlay.js';

export {
  HOT_FRAME_INTERVAL_MS,
  HOT_WINDOW_MS,
  IDLE_FRAME_INTERVAL_MS,
  OpticalFieldEngine,
  computeEdgePhotonSpec,
  computeOpticFrameIntervalMs,
  computeZ1SilhouetteRects,
  type EdgePhotonSpec,
  type GlobalOpticSource,
  type Z1SilhouetteClusterInput,
  type Z1SilhouetteRect,
} from './ui/optical-field.js';

export {
  MACRO_BEACON_LOD_THRESHOLD,
  MacroArrayView,
  isMacroBeaconMode,
  type MacroArrayCallbacks,
} from './ui/macro-array.js';

export { CortexApp, type CortexAppOptions } from './ui/cortex-app.js';

export {
  COMPOSER_COMPACT_ENTER_PX,
  COMPOSER_COMPACT_EXIT_PX,
  findComposerMeasureTarget,
  observeComposerCompact,
  resolveComposerCompactState,
} from './ui/composer-compact.js';

export {
  SidebarWidthSyncController,
  isHostManagedRightbar,
  type SidebarRightWidthApiLike,
} from './ui/sidebar-width-sync.js';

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
