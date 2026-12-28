import {
  assertValidHostModelCatalog,
  type HostGraphSnapshot,
  type HostModelCatalog,
  type HostModelProviderGroup,
} from '../contracts/bridge.schema.js';
import type { SessionTranscript, WorkspaceGraph } from '../contracts/graph.schema.js';
import { createBlankWorkspace, createEmptyWorkspace, createSeedWorkspace } from '../core/seed.js';
import {
  backupGlobalGraph,
  loadDshArchivedSessionIdsFromDisk,
  loadGlobalGraph,
  loadGlobalTranscripts,
  migrateLegacyWorkspacesIntoGlobal,
  saveGlobalGraph,
  saveGlobalTranscripts,
  type LegacyWorkspaceSource,
} from './persistence.js';
import type { LlmInvokeFn } from './prompt-pipeline.js';

export interface DshSessionHostCapabilities {
  readonly nativeSessionApi: boolean;
  readonly nativeLlmApi: boolean;
  readonly nativeMenubarSlot: boolean;
  readonly nativeLeftSidebarFilter: boolean;
  readonly nativeSelectionSlot: boolean;
}

export interface CreateChildSessionParams {
  readonly parentSessionId: string;
  readonly title: string;
  readonly anchorSystem: string;
  readonly anchorUser: string;
  readonly workspacePath?: string;
}

export interface EnsureSideChildSessionParams {
  readonly sessionId: string;
  readonly rootSessionId: string;
  readonly title: string;
  readonly workspacePath?: string;
}

export interface EnsuredSideChildSession {
  /** The session that now owns the child's conversation (a new side fork when `migrated`). */
  readonly sessionId: string;
  /** Whether a legacy child was re-forked with proper side metadata. */
  readonly migrated: boolean;
  /**
   * Whether the session can safely be (re)exposed as a live graph child.
   * False when the session is missing or a legacy migration failed.
   */
  readonly healthy: boolean;
}

export interface CordisDshHostAdapterOptions {
  readonly dataDir?: string;
  readonly legacyWorkspaceSources?: () =>
    | Promise<readonly LegacyWorkspaceSource[]>
    | readonly LegacyWorkspaceSource[];
}

export interface LlmRouteOverride {
  readonly provider?: string;
  readonly model?: string;
  readonly reasoningEffort?: string;
}

export interface DshSessionHostAdapter {
  readonly workspaceRoot: string;
  readonly capabilities: DshSessionHostCapabilities;
  loadSnapshot(): Promise<HostGraphSnapshot>;
  persistSnapshot(
    graph: WorkspaceGraph,
    transcripts: Readonly<Record<string, SessionTranscript>>,
  ): Promise<void>;
  persistGraphOnly(graph: WorkspaceGraph): Promise<void>;
  backupGraph?(graph: WorkspaceGraph): Promise<void>;
  checkSessionAlive(
    sessionId: string,
  ): Promise<{ readonly alive: boolean; readonly reason?: 'archived' | 'missing' }>;
  ensureSideChildSession(params: EnsureSideChildSessionParams): Promise<EnsuredSideChildSession>;
  createChildSession(params: CreateChildSessionParams): Promise<{ sessionId: string }>;
  switchSession(sessionId: string): Promise<void>;
  archiveSessions(sessionIds: readonly string[]): Promise<string[]>;
  unarchiveSessions(sessionIds: readonly string[]): Promise<string[]>;
  sweepOrphanedChildSessions(
    cortexRootSessionIds: ReadonlySet<string>,
    liveGraphSessionIds: ReadonlySet<string>,
  ): Promise<string[]>;
  listAvailableModels(): Promise<HostModelCatalog>;
  getLlmInvoker(override?: LlmRouteOverride): LlmInvokeFn | undefined;
}

export interface CordisHostContextLike {
  get?(serviceName: string): unknown;
  on?(eventName: string, listener: (...args: unknown[]) => unknown): (() => void) | void;
}

interface DshSessionControllerLike {
  forkSession?(
    sessionId: string,
    plan: (source: {
      readonly events?: readonly { readonly seq?: number }[];
      readonly persistedEventCount?: number;
    }) => {
      readonly cut:
        | { readonly kind: 'exact'; readonly seq: number }
        | { readonly kind: 'latest-completed-turn' }
        | { readonly kind: 'latest-started' };
      readonly meta?: {
        readonly origin?: 'side';
        readonly parentSession?: string;
      };
    },
  ): Promise<{ sessionId?: string }>;
  fork?(request: {
    sessionId: string;
    atSeq?: number;
    origin?: 'side';
  }): Promise<{ sessionId?: string }>;
  create?(request: { workspaceId?: string; cwd?: string }): Promise<{ sessionId?: string }>;
  rename?(request: { sessionId: string; title: string }): Promise<unknown>;
}

interface DshWorkspaceSessionHeaderLike {
  readonly id?: string;
  readonly origin?: string;
  readonly parentSession?: string;
}

interface DshWorkspaceEntityLike {
  readonly id?: string;
  readonly path?: string;
  readonly title?: string;
  readonly sessionIds?: readonly string[];
  getSessionHeaders?(): readonly DshWorkspaceSessionHeaderLike[];
}

interface DshWorkspaceRegistryLike {
  archiveSession?(
    sessionId: string,
    options?: { stopActivity?: boolean },
  ): Promise<void>;
  unarchiveSession?(sessionId: string): Promise<void>;
  isSessionArchived?(sessionId: string): boolean;
  archivedSessionIds?: ReadonlySet<string> | readonly string[];
  resolveByPath?(path: string): Promise<DshWorkspaceEntityLike | undefined>;
  list?(): readonly DshWorkspaceEntityLike[];
}

interface DshSessionsServiceLike {
  create?(options: { title?: string; cwd?: string }): Promise<{ id?: string } | string> | { id?: string } | string;
  select?(sessionId: string): Promise<void> | void;
  get?(sessionId: string):
    | {
        title?: string;
        header?: {
          cwd?: string;
          origin?: string;
          parentSession?: string;
        };
      }
    | undefined;
}

interface DshLlmStreamChunkLike {
  readonly type?: string;
  readonly text?: string;
  readonly reason?: {
    readonly kind?: string;
    readonly failure?: { readonly message?: string; readonly code?: string };
  };
}

interface DshLlmProviderInfoLike {
  readonly id?: string;
  readonly name?: string;
}

interface DshLlmModelInfoLike {
  readonly id?: string;
  readonly name?: string;
  readonly description?: string;
  readonly reasoning?: {
    readonly efforts?: readonly { readonly id?: string; readonly name?: string }[];
  };
}

interface DshModelControllerLike {
  catalog?(): Promise<{
    readonly default?: {
      readonly provider?: string;
      readonly model?: string;
      readonly reasoningEffort?: string;
    };
    readonly groups?: readonly {
      readonly id?: string;
      readonly name?: string;
      readonly models?: readonly DshLlmModelInfoLike[];
    }[];
  }>;
}

interface DshLlmGenerateOptionsLike {
  readonly provider: string;
  readonly model: string;
  readonly reasoningEffort?: string;
  readonly system: string;
  readonly messages: readonly {
    readonly role: 'user';
    readonly content: readonly { type: 'text'; text: string }[];
  }[];
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly signal?: AbortSignal;
}

interface DshPreparedLlmCallLike {
  readonly config?: {
    readonly provider?: string;
    readonly model?: string;
    readonly reasoningEffort?: string;
    readonly maxTokens?: number;
    readonly temperature?: number;
  };
  stream?(options: DshLlmGenerateOptionsLike): AsyncIterable<DshLlmStreamChunkLike>;
}

interface DshLlmServiceLike {
  listProviders?(): readonly DshLlmProviderInfoLike[];
  listModels?(provider: string): Promise<readonly DshLlmModelInfoLike[]>;
  prepareCall?(
    config: {
      readonly provider: string;
      readonly model: string;
      readonly reasoningEffort?: string;
      readonly maxTokens?: number;
      readonly temperature?: number;
    },
    signal?: AbortSignal,
  ): Promise<DshPreparedLlmCallLike>;
  complete?(req: {
    system: string;
    prompt: string;
    maxTokens?: number;
    temperature?: number;
  }): Promise<{ text?: string } | string>;
  stream?(options: DshLlmGenerateOptionsLike): AsyncIterable<DshLlmStreamChunkLike>;
}

interface DshAgentDefaultModelLike {
  currentSelection?(): {
    readonly provider?: string;
    readonly model?: string;
    readonly reasoningEffort?: string;
  } | undefined;
}

export class LocalFallbackHostAdapter implements DshSessionHostAdapter {
  readonly workspaceRoot: string;
  readonly capabilities: DshSessionHostCapabilities = {
    nativeSessionApi: false,
    nativeLlmApi: false,
    nativeMenubarSlot: false,
    nativeLeftSidebarFilter: false,
    nativeSelectionSlot: false,
  };
  private readonly persistToDisk: boolean;
  private readonly seedMode: 'demo' | 'empty' | 'blank';
  private readonly fallbackDataDir?: string;
  private memoryGraph: WorkspaceGraph | null = null;
  private memoryTranscripts: Record<string, SessionTranscript> = {};
  private sessionSeq = 1;

  constructor(
    workspaceRoot: string,
    options?: {
      persistToDisk?: boolean;
      seedMode?: 'demo' | 'empty' | 'blank';
      dataDir?: string;
    },
  ) {
    this.workspaceRoot = workspaceRoot;
    if (options?.dataDir) this.fallbackDataDir = options.dataDir;
    this.persistToDisk = options?.persistToDisk ?? Boolean(options?.dataDir);
    this.seedMode = options?.seedMode ?? 'demo';
  }

  async loadSnapshot(): Promise<HostGraphSnapshot> {
    if (this.persistToDisk) {
      const diskGraph = await loadGlobalGraph(this.fallbackDataDir);
      if (diskGraph) {
        const diskTranscripts = await loadGlobalTranscripts(this.fallbackDataDir);
        this.memoryGraph = diskGraph;
        this.memoryTranscripts = diskTranscripts;
        return {
          graph: diskGraph,
          transcripts: diskTranscripts,
          hostCapabilities: { ...this.capabilities },
        };
      }
    }

    if (!this.memoryGraph) {
      const wsId = deriveWorkspaceId(this.workspaceRoot);
      const seed =
        this.seedMode === 'blank'
          ? createBlankWorkspace(wsId)
          : this.seedMode === 'empty'
            ? createEmptyWorkspace(wsId)
            : createSeedWorkspace(wsId);
      this.memoryGraph = seed.graph;
      this.memoryTranscripts = seed.transcripts;
      if (this.persistToDisk) {
        await this.persistSnapshot(seed.graph, seed.transcripts);
      }
    }

    return {
      graph: this.memoryGraph,
      transcripts: this.memoryTranscripts,
      hostCapabilities: { ...this.capabilities },
    };
  }

  async persistSnapshot(
    graph: WorkspaceGraph,
    transcripts: Readonly<Record<string, SessionTranscript>>,
  ): Promise<void> {
    this.memoryGraph = graph;
    this.memoryTranscripts = { ...transcripts };
    if (this.persistToDisk) {
      await saveGlobalGraph(graph, this.fallbackDataDir);
      await saveGlobalTranscripts(transcripts, this.fallbackDataDir);
    }
  }

  async persistGraphOnly(graph: WorkspaceGraph): Promise<void> {
    this.memoryGraph = graph;
    if (this.persistToDisk) {
      await saveGlobalGraph(graph, this.fallbackDataDir);
    }
  }

  async backupGraph(graph: WorkspaceGraph): Promise<void> {
    if (this.persistToDisk) {
      await backupGlobalGraph(graph, this.fallbackDataDir);
    }
  }

  async checkSessionAlive(
    _sessionId: string,
  ): Promise<{ readonly alive: boolean; readonly reason?: 'archived' | 'missing' }> {
    return { alive: true };
  }

  async ensureSideChildSession(params: EnsureSideChildSessionParams): Promise<EnsuredSideChildSession> {
    return { sessionId: params.sessionId, migrated: false, healthy: true };
  }

  async createChildSession(params: CreateChildSessionParams): Promise<{ sessionId: string }> {
    const slug = params.title.slice(0, 12).replace(/\s+/g, '-');
    const sessionId = `sess-local-${this.sessionSeq++}-${Date.now()}-${slug}`;
    return { sessionId };
  }

  async switchSession(_sessionId: string): Promise<void> {
    // No-op in standalone local mode; UI store handles active session view switching
  }

  async archiveSessions(_sessionIds: readonly string[]): Promise<string[]> {
    return [];
  }

  async unarchiveSessions(_sessionIds: readonly string[]): Promise<string[]> {
    return [];
  }

  async sweepOrphanedChildSessions(
    _cortexRootSessionIds: ReadonlySet<string>,
    _liveGraphSessionIds: ReadonlySet<string>,
  ): Promise<string[]> {
    return [];
  }

  async listAvailableModels(): Promise<HostModelCatalog> {
    return assertValidHostModelCatalog({ groups: [] });
  }

  getLlmInvoker(_override?: LlmRouteOverride): LlmInvokeFn | undefined {
    return undefined;
  }
}

export class CordisDshHostAdapter extends LocalFallbackHostAdapter {
  private readonly ctx: CordisHostContextLike;
  private readonly dataDir?: string;
  private readonly legacyWorkspaceSources?: () =>
    | Promise<readonly LegacyWorkspaceSource[]>
    | readonly LegacyWorkspaceSource[];
  override readonly capabilities: DshSessionHostCapabilities;

  constructor(
    ctx: CordisHostContextLike,
    workspaceRoot: string,
    options?: CordisDshHostAdapterOptions,
  ) {
    super(workspaceRoot, {
      persistToDisk: true,
      seedMode: 'blank',
      ...(options?.dataDir ? { dataDir: options.dataDir } : {}),
    });
    this.ctx = ctx;
    if (options?.dataDir) this.dataDir = options.dataDir;
    if (options?.legacyWorkspaceSources) {
      this.legacyWorkspaceSources = options.legacyWorkspaceSources;
    }
    const sessions = this.getSessionsService();
    const sessionCtrl = this.getSessionController();
    const llm = this.getLlmService();
    this.capabilities = {
      nativeSessionApi:
        typeof sessionCtrl?.forkSession === 'function' ||
        typeof sessionCtrl?.fork === 'function' ||
        typeof sessionCtrl?.create === 'function' ||
        typeof sessions?.create === 'function' ||
        typeof sessions?.select === 'function',
      nativeLlmApi: typeof llm?.stream === 'function' || typeof llm?.complete === 'function',
      nativeMenubarSlot: false,
      nativeLeftSidebarFilter: false,
      nativeSelectionSlot: true,
    };
  }

  override async loadSnapshot(): Promise<HostGraphSnapshot> {
    if (this.legacyWorkspaceSources) {
      try {
        const sources = await this.legacyWorkspaceSources();
        if (sources.length > 0) {
          await migrateLegacyWorkspacesIntoGlobal(sources, this.dataDir);
        }
      } catch {
        // Non-fatal migration check; proceed with existing global graph
      }
    }

    const diskGraph = await loadGlobalGraph(this.dataDir);
    if (diskGraph) {
      const diskTranscripts = await loadGlobalTranscripts(this.dataDir);
      return {
        graph: diskGraph,
        transcripts: diskTranscripts,
        hostCapabilities: { ...this.capabilities },
      };
    }

    const blank = createBlankWorkspace('global');
    return {
      graph: blank.graph,
      transcripts: blank.transcripts,
      hostCapabilities: { ...this.capabilities },
    };
  }

  override async persistSnapshot(
    graph: WorkspaceGraph,
    transcripts: Readonly<Record<string, SessionTranscript>>,
  ): Promise<void> {
    await saveGlobalGraph(graph, this.dataDir);
    await saveGlobalTranscripts(transcripts, this.dataDir);
  }

  override async persistGraphOnly(graph: WorkspaceGraph): Promise<void> {
    await saveGlobalGraph(graph, this.dataDir);
  }

  override async backupGraph(graph: WorkspaceGraph): Promise<void> {
    await backupGlobalGraph(graph, this.dataDir);
  }

  override async checkSessionAlive(
    sessionId: string,
  ): Promise<{ readonly alive: boolean; readonly reason?: 'archived' | 'missing' }> {
    if (!sessionId || sessionId.startsWith('sess-')) {
      return { alive: true };
    }

    if (this.isRegistryArchived(sessionId)) {
      return { alive: false, reason: 'archived' };
    }

    if (!this.dataDir) {
      const diskArchived = await loadDshArchivedSessionIdsFromDisk();
      if (diskArchived.has(sessionId)) {
        return { alive: false, reason: 'archived' };
      }
    }

    const sessions = this.getSessionsService();
    if (typeof sessions?.get === 'function') {
      try {
        if (sessions.get(sessionId)) {
          return { alive: true };
        }
      } catch {
        // Fall through
      }
    }

    const persistence = this.ctx.get?.('sessionPersistence') as
      | { stat?(id: string): Promise<unknown> }
      | undefined;
    if (typeof persistence?.stat === 'function') {
      try {
        const snap = await persistence.stat(sessionId);
        if (!snap) {
          return { alive: false, reason: 'missing' };
        }
      } catch {
        return { alive: false, reason: 'missing' };
      }
    }

    return { alive: true };
  }

  /**
   * Make sure a graph child is backed by a proper DSH side session under its sector root.
   *
   * Sessions created by the pre-DSH-0.4 adapter path carry no `origin: 'side'` /
   * `parentSession` header fields, so DSH lists them as ordinary conversations after a
   * restart. Such sessions are re-forked with proper metadata (keeping their history),
   * the graph is remapped by the caller, and the legacy session is archived.
   */
  override async ensureSideChildSession(
    params: EnsureSideChildSessionParams,
  ): Promise<EnsuredSideChildSession> {
    const { sessionId, rootSessionId } = params;
    if (!sessionId || sessionId.startsWith('sess-')) {
      return { sessionId, migrated: false, healthy: true };
    }

    const lookup = this.findWorkspaceSessionHeader(sessionId);
    if (!lookup.supported) {
      // No workspace header API available (local/fallback hosts): preserve legacy behavior.
      return { sessionId, migrated: false, healthy: true };
    }

    let header = lookup.header;
    if (!header) {
      // A live session may exist outside the workspace index; its header still classifies it.
      try {
        header = this.getSessionsService()?.get?.(sessionId)?.header;
      } catch {
        header = undefined;
      }
    }
    if (!header) {
      return { sessionId, migrated: false, healthy: false };
    }
    if (header.origin === 'side' && header.parentSession === rootSessionId) {
      return { sessionId, migrated: false, healthy: true };
    }

    const migratedId = await this.migrateLegacyChildSession(params);
    if (migratedId) {
      return { sessionId: migratedId, migrated: true, healthy: true };
    }
    return { sessionId, migrated: false, healthy: false };
  }

  private isRegistryArchived(sessionId: string): boolean {
    const registry = this.getWorkspaceRegistry();
    if (!registry) return false;
    try {
      if (typeof registry.isSessionArchived === 'function' && registry.isSessionArchived(sessionId)) {
        return true;
      }
      const archivedIds = registry.archivedSessionIds;
      if (archivedIds instanceof Set && archivedIds.has(sessionId)) return true;
      if (Array.isArray(archivedIds) && archivedIds.includes(sessionId)) return true;
    } catch {
      // Continue with fallback sources
    }
    return false;
  }

  private findWorkspaceSessionHeader(sessionId: string): {
    readonly supported: boolean;
    readonly header?: DshWorkspaceSessionHeaderLike;
  } {
    const registry = this.getWorkspaceRegistry();
    if (!registry || typeof registry.list !== 'function') {
      return { supported: false };
    }
    let supported = false;
    try {
      for (const ws of registry.list()) {
        if (!ws || typeof ws.getSessionHeaders !== 'function') continue;
        supported = true;
        let headers: readonly DshWorkspaceSessionHeaderLike[];
        try {
          headers = ws.getSessionHeaders();
        } catch {
          continue;
        }
        const hit = headers.find((header) => header.id === sessionId);
        if (hit) return { supported: true, header: hit };
      }
    } catch {
      return { supported: false };
    }
    return { supported };
  }

  /**
   * Re-fork a legacy graph child so its header carries `origin: 'side'` and
   * `parentSession: <root>`. Falls back to unarchiving the source when needed,
   * and restores the source's archived state if migration ultimately fails.
   */
  private async migrateLegacyChildSession(
    params: EnsureSideChildSessionParams,
  ): Promise<string | null> {
    const ctrl = this.getSessionController();
    if (typeof ctrl?.forkSession !== 'function') return null;
    const wasArchived = this.isRegistryArchived(params.sessionId);
    let temporarilyUnarchived = false;
    let lastStoredSeq: number | undefined;

    const attempt = async (
      cutKind: 'latest-completed-turn' | 'exact',
    ): Promise<string | undefined> => {
      try {
        const forked = await ctrl.forkSession!(params.sessionId, (source) => {
          const events = source?.events ?? [];
          const storedCount =
            typeof source?.persistedEventCount === 'number'
              ? Math.min(events.length, source.persistedEventCount)
              : events.length;
          const lastEvent = events[Math.max(0, storedCount - 1)];
          if (typeof lastEvent?.seq === 'number' && Number.isFinite(lastEvent.seq)) {
            lastStoredSeq = lastEvent.seq;
          }
          const cut =
            cutKind === 'exact' && typeof lastStoredSeq === 'number'
              ? ({ kind: 'exact', seq: lastStoredSeq } as const)
              : ({ kind: 'latest-completed-turn' } as const);
          return {
            cut,
            meta: { origin: 'side' as const, parentSession: params.rootSessionId },
          };
        });
        return typeof forked?.sessionId === 'string' && forked.sessionId.length > 0
          ? forked.sessionId
          : undefined;
      } catch {
        return undefined;
      }
    };

    let createdId = await attempt('latest-completed-turn');
    if (!createdId && wasArchived && !temporarilyUnarchived) {
      // Archived sessions can still be forked on current DSH; if that fails, make the
      // source available again briefly and retry before giving up.
      const unarchived = await this.unarchiveSessions([params.sessionId]);
      temporarilyUnarchived = unarchived.includes(params.sessionId);
      if (temporarilyUnarchived) {
        createdId = await attempt('latest-completed-turn');
      }
    }
    if (!createdId && typeof lastStoredSeq === 'number') {
      createdId = await attempt('exact');
    }

    if (!createdId) {
      if (temporarilyUnarchived) {
        await this.archiveSessions([params.sessionId]);
      }
      return null;
    }

    if (typeof ctrl.rename === 'function' && params.title.trim()) {
      try {
        await ctrl.rename({ sessionId: createdId, title: params.title.trim() });
      } catch {
        // Best-effort title pin
      }
    }
    // The legacy child must not keep appearing as an ordinary conversation.
    await this.archiveSessions([params.sessionId]);
    return createdId;
  }

  private getSessionController(): DshSessionControllerLike | undefined {
    const raw = this.ctx.get?.('sessionController');
    if (typeof raw === 'object' && raw !== null) {
      return raw as DshSessionControllerLike;
    }
    return undefined;
  }

  private getWorkspaceRegistry(): DshWorkspaceRegistryLike | undefined {
    const raw = this.ctx.get?.('workspaceRegistry');
    if (typeof raw === 'object' && raw !== null) {
      return raw as DshWorkspaceRegistryLike;
    }
    return undefined;
  }

  private getSessionsService(): DshSessionsServiceLike | undefined {
    const raw = this.ctx.get?.('sessions');
    if (typeof raw === 'object' && raw !== null) {
      return raw as DshSessionsServiceLike;
    }
    return undefined;
  }

  private getLlmService(): DshLlmServiceLike | undefined {
    const raw = this.ctx.get?.('llm');
    if (typeof raw === 'object' && raw !== null) {
      return raw as DshLlmServiceLike;
    }
    return undefined;
  }

  override async createChildSession(params: CreateChildSessionParams): Promise<{ sessionId: string }> {
    const ctrl = this.getSessionController();
    const isRealParent =
      Boolean(params.parentSessionId) && !params.parentSessionId.startsWith('sess-');

    if (ctrl) {
      let createdId: string | undefined;
      // DSH 0.3.0-rc.3+ / 0.4.x: `session.fork` stripped `origin`; only Host `sessionController.forkSession`
      // can stamp `meta: { origin: 'side', parentSession }` so child sessions stay hidden from the left sidebar.
      if (isRealParent && typeof ctrl.forkSession === 'function') {
        try {
          const forked = await ctrl.forkSession(params.parentSessionId, (source) => {
            const firstSeq = source?.events?.[0]?.seq;
            return {
              cut:
                typeof firstSeq === 'number' && Number.isFinite(firstSeq)
                  ? { kind: 'exact', seq: firstSeq }
                  : { kind: 'exact', seq: 0 },
              meta: {
                origin: 'side',
                parentSession: params.parentSessionId,
              },
            };
          });
          if (typeof forked?.sessionId === 'string' && forked.sessionId.length > 0) {
            createdId = forked.sessionId;
          }
        } catch {
          try {
            const forked = await ctrl.forkSession(params.parentSessionId, () => ({
              cut: { kind: 'latest-started' },
              meta: {
                origin: 'side',
                parentSession: params.parentSessionId,
              },
            }));
            if (typeof forked?.sessionId === 'string' && forked.sessionId.length > 0) {
              createdId = forked.sessionId;
            }
          } catch {
            // Fall through to sessionController.create
          }
        }
      } else if (isRealParent && typeof ctrl.fork === 'function') {
        // Legacy DSH 0.2.x / 0.3.0-rc.2 compatibility
        try {
          const forked = await ctrl.fork({
            sessionId: params.parentSessionId,
            origin: 'side',
            atSeq: 0,
          });
          if (typeof forked?.sessionId === 'string' && forked.sessionId.length > 0) {
            createdId = forked.sessionId;
          }
        } catch {
          try {
            const forked = await ctrl.fork({
              sessionId: params.parentSessionId,
              origin: 'side',
            });
            if (typeof forked?.sessionId === 'string' && forked.sessionId.length > 0) {
              createdId = forked.sessionId;
            }
          } catch {
            // Fall through to sessionController.create
          }
        }
      }
      if (!createdId && typeof ctrl.create === 'function') {
        try {
          const targetCwd = params.workspacePath?.trim() || this.workspaceRoot;
          const registry = this.getWorkspaceRegistry();
          const ws = await registry?.resolveByPath?.(targetCwd).catch(() => undefined);
          const created = await ctrl.create({
            cwd: targetCwd,
            ...(ws?.id ? { workspaceId: ws.id } : {}),
          });
          if (typeof created?.sessionId === 'string' && created.sessionId.length > 0) {
            createdId = created.sessionId;
          }
        } catch {
          // Fall through
        }
      }
      if (createdId) {
        if (typeof ctrl.rename === 'function' && params.title.trim()) {
          try {
            await ctrl.rename({ sessionId: createdId, title: params.title.trim() });
          } catch {
            // Best-effort title pin
          }
        }
        return { sessionId: createdId };
      }
    }

    const sessions = this.getSessionsService();
    if (typeof sessions?.create === 'function') {
      try {
        const res = await sessions.create({
          title: params.title,
          cwd: this.workspaceRoot,
        });
        if (typeof res === 'string' && res.length > 0) {
          return { sessionId: res };
        }
        if (typeof res === 'object' && res !== null && typeof res.id === 'string' && res.id.length > 0) {
          return { sessionId: res.id };
        }
      } catch {
        // Degrade gracefully to local session id
      }
    }
    return super.createChildSession(params);
  }

  override async archiveSessions(sessionIds: readonly string[]): Promise<string[]> {
    const registry = this.getWorkspaceRegistry();
    if (!registry || typeof registry.archiveSession !== 'function') {
      return [];
    }
    const archived: string[] = [];
    for (const sid of sessionIds) {
      if (!sid || sid.startsWith('sess-')) continue;
      try {
        await registry.archiveSession(sid, { stopActivity: true });
        archived.push(sid);
      } catch {
        // Already archived or nonexistent
      }
    }
    return archived;
  }

  override async unarchiveSessions(sessionIds: readonly string[]): Promise<string[]> {
    const registry = this.getWorkspaceRegistry();
    if (!registry || typeof registry.unarchiveSession !== 'function') {
      return [];
    }
    const unarchived: string[] = [];
    for (const sid of sessionIds) {
      if (!sid || sid.startsWith('sess-')) continue;
      try {
        await registry.unarchiveSession(sid);
        unarchived.push(sid);
      } catch {
        // Ignore nonexistent or already-unarchived session
      }
    }
    return unarchived;
  }

  override async sweepOrphanedChildSessions(
    cortexRootSessionIds: ReadonlySet<string>,
    liveGraphSessionIds: ReadonlySet<string>,
  ): Promise<string[]> {
    if (cortexRootSessionIds.size === 0) return [];
    const registry = this.getWorkspaceRegistry();
    if (!registry) {
      return [];
    }

    const targetWorkspaces: DshWorkspaceEntityLike[] = [];
    if (typeof registry.list === 'function') {
      for (const ws of registry.list()) {
        if (ws) targetWorkspaces.push(ws);
      }
    }
    if (targetWorkspaces.length === 0 && typeof registry.resolveByPath === 'function') {
      try {
        const ws = await registry.resolveByPath(this.workspaceRoot);
        if (ws) targetWorkspaces.push(ws);
      } catch {
        return [];
      }
    }
    if (targetWorkspaces.length === 0) {
      return [];
    }

    const orphanIds: string[] = [];
    const seenOrphans = new Set<string>();
    for (const ws of targetWorkspaces) {
      if (typeof ws.getSessionHeaders !== 'function') continue;
      const unarchivedIds = Array.isArray(ws.sessionIds) ? new Set(ws.sessionIds) : null;
      const headers = ws.getSessionHeaders();
      for (const header of headers) {
        const sid = header.id;
        if (!sid || sid.startsWith('sess-') || seenOrphans.has(sid)) continue;
        if (unarchivedIds && !unarchivedIds.has(sid)) continue;
        if (header.origin !== 'side') continue;
        if (!header.parentSession || !cortexRootSessionIds.has(header.parentSession)) continue;
        if (liveGraphSessionIds.has(sid)) continue;
        seenOrphans.add(sid);
        orphanIds.push(sid);
      }
    }
    if (orphanIds.length === 0) return [];
    return this.archiveSessions(orphanIds);
  }

  override async switchSession(sessionId: string): Promise<void> {
    const sessions = this.getSessionsService();
    if (typeof sessions?.select === 'function') {
      try {
        await sessions.select(sessionId);
        return;
      } catch {
        // Degrade gracefully
      }
    }
    return super.switchSession(sessionId);
  }

  override async listAvailableModels(): Promise<HostModelCatalog> {
    const defaultModelSvc = this.ctx.get?.('agentDefaultModel') as
      | DshAgentDefaultModelLike
      | undefined;
    const defaultSel = defaultModelSvc?.currentSelection?.();

    const modelCtrl = this.ctx.get?.('modelController') as DshModelControllerLike | undefined;
    if (typeof modelCtrl?.catalog === 'function') {
      try {
        const cat = await modelCtrl.catalog();
        const groups: HostModelProviderGroup[] = [];
        for (const g of cat.groups ?? []) {
          if (!g.id || !g.name) continue;
          const models = (g.models ?? [])
            .filter((m): m is DshLlmModelInfoLike & { id: string } => Boolean(m.id))
            .map((m) => {
              const efforts = (m.reasoning?.efforts ?? [])
                .map((e) => e.id)
                .filter((id): id is string => typeof id === 'string' && id.length > 0);
              return {
                id: m.id,
                name: m.name && m.name.trim().length > 0 ? m.name.trim() : m.id,
                ...(typeof m.description === 'string' && m.description.trim().length > 0
                  ? { description: m.description.trim() }
                  : {}),
                ...(efforts.length > 0 ? { reasoningEfforts: efforts } : {}),
              };
            });
          if (models.length > 0) {
            groups.push({ id: g.id, name: g.name, models });
          }
        }
        const defProvider = cat.default?.provider ?? defaultSel?.provider;
        const defModel = cat.default?.model ?? defaultSel?.model;
        return assertValidHostModelCatalog({
          ...(defProvider ? { defaultProvider: defProvider } : {}),
          ...(defModel ? { defaultModel: defModel } : {}),
          groups,
        });
      } catch {
        // Fall through to llm service provider/model listing
      }
    }

    const llm = this.getLlmService();
    const groups: HostModelProviderGroup[] = [];
    if (llm && typeof llm.listProviders === 'function') {
      try {
        const providers = llm.listProviders();
        for (const p of providers) {
          if (!p.id) continue;
          const rawModels =
            typeof llm.listModels === 'function'
              ? await llm.listModels(p.id).catch(() => [])
              : [];
          const models = rawModels
            .filter((m): m is DshLlmModelInfoLike & { id: string } => Boolean(m.id))
            .map((m) => ({
              id: m.id,
              name: m.name && m.name.trim().length > 0 ? m.name.trim() : m.id,
              ...(typeof m.description === 'string' && m.description.trim().length > 0
                ? { description: m.description.trim() }
                : {}),
            }));
          if (models.length > 0) {
            groups.push({ id: p.id, name: p.name || p.id, models });
          }
        }
      } catch {
        // Ignore discovery failure
      }
    }

    return assertValidHostModelCatalog({
      ...(defaultSel?.provider ? { defaultProvider: defaultSel.provider } : {}),
      ...(defaultSel?.model ? { defaultModel: defaultSel.model } : {}),
      groups,
    });
  }

  override getLlmInvoker(override?: LlmRouteOverride): LlmInvokeFn | undefined {
    const llm = this.getLlmService();
    if (!llm) return undefined;

    if (typeof llm.stream === 'function' || typeof llm.prepareCall === 'function') {
      return async (rendered) => {
        const defaultModelSvc = this.ctx.get?.('agentDefaultModel') as
          | DshAgentDefaultModelLike
          | undefined;
        const sel = defaultModelSvc?.currentSelection?.();
        const provider = override?.provider?.trim() || sel?.provider;
        const model = override?.model?.trim() || sel?.model;
        const reasoningEffort = override?.reasoningEffort?.trim() || undefined;
        if (!provider || !model) {
          throw new Error('No host LLM provider/model selected');
        }
        const isReasoningActive = Boolean(
          reasoningEffort && reasoningEffort !== 'none' && reasoningEffort !== 'off',
        );
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 60000);
        let output = '';
        let terminalError: string | null = null;
        let finishKind: string | undefined;
        try {
          let streamFn = llm.stream?.bind(llm);
          let resolvedMaxTokens: number | undefined = rendered.maxOutputTokens;
          let resolvedTemp: number | undefined = isReasoningActive
            ? undefined
            : rendered.temperature;
          let resolvedReasoning: string | undefined = reasoningEffort;

          // Prefer prepareCall so the adapter materializes the model's full supported maxTokens ceiling & validates controls
          if (typeof llm.prepareCall === 'function') {
            try {
              const prepared = await llm.prepareCall(
                {
                  provider,
                  model,
                  ...(reasoningEffort ? { reasoningEffort } : {}),
                },
                ac.signal,
              );
              if (typeof prepared?.stream === 'function') {
                streamFn = prepared.stream.bind(prepared);
              }
              if (typeof prepared?.config?.maxTokens === 'number' && prepared.config.maxTokens > 0) {
                resolvedMaxTokens = prepared.config.maxTokens;
              }
              if (prepared?.config?.reasoningEffort) {
                resolvedReasoning = prepared.config.reasoningEffort;
              }
              if (typeof prepared?.config?.temperature === 'number') {
                resolvedTemp = prepared.config.temperature;
              }
            } catch {
              // Fall back to direct llm.stream with high maxTokens ceiling
            }
          }

          if (typeof streamFn !== 'function') {
            throw new Error('Host LLM stream method unavailable');
          }

          const streamOpts: DshLlmGenerateOptionsLike = {
            provider,
            model,
            ...(resolvedReasoning ? { reasoningEffort: resolvedReasoning } : {}),
            system: rendered.system,
            messages: [
              {
                role: 'user',
                content: [{ type: 'text', text: rendered.user }],
              },
            ],
            ...(typeof resolvedMaxTokens === 'number' ? { maxTokens: resolvedMaxTokens } : {}),
            ...(typeof resolvedTemp === 'number' ? { temperature: resolvedTemp } : {}),
            signal: ac.signal,
          };

          for await (const chunk of streamFn(streamOpts)) {
            if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
              output += chunk.text;
            } else if (chunk.type === 'finish') {
              finishKind = chunk.reason?.kind;
              if (finishKind === 'error' || finishKind === 'aborted') {
                terminalError =
                  chunk.reason?.failure?.message ||
                  chunk.reason?.failure?.code ||
                  `LLM stream finished with ${finishKind}`;
              }
            }
          }
        } finally {
          clearTimeout(timer);
        }
        if (terminalError && output.trim().length === 0) {
          throw new Error(terminalError);
        }
        if (finishKind === 'max-tokens' && output.trim().length === 0) {
          throw new Error('max-tokens reached before text output');
        }
        return output;
      };
    }

    if (typeof llm.complete === 'function') {
      return async (rendered) => {
        const out = await llm.complete!({
          system: rendered.system,
          prompt: rendered.user,
          maxTokens: rendered.maxOutputTokens,
          temperature: rendered.temperature,
        });
        if (typeof out === 'string') return out;
        return out.text ?? '';
      };
    }

    return undefined;
  }
}

function deriveWorkspaceId(workspaceRoot: string): string {
  const normalized = workspaceRoot.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || 'dsh-workspace';
}
