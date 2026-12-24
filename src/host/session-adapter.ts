import type { HostGraphSnapshot } from '../contracts/bridge.schema.js';
import type { SessionTranscript, WorkspaceGraph } from '../contracts/graph.schema.js';
import { createBlankWorkspace, createEmptyWorkspace, createSeedWorkspace } from '../core/seed.js';
import {
  loadSessionTranscripts,
  loadWorkspaceGraph,
  saveSessionTranscripts,
  saveWorkspaceGraph,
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
}

export interface DshSessionHostAdapter {
  readonly workspaceRoot: string;
  readonly capabilities: DshSessionHostCapabilities;
  loadSnapshot(): Promise<HostGraphSnapshot>;
  persistSnapshot(
    graph: WorkspaceGraph,
    transcripts: Readonly<Record<string, SessionTranscript>>,
  ): Promise<void>;
  createChildSession(params: CreateChildSessionParams): Promise<{ sessionId: string }>;
  switchSession(sessionId: string): Promise<void>;
  archiveSessions(sessionIds: readonly string[]): Promise<string[]>;
  getLlmInvoker(): LlmInvokeFn | undefined;
}

export interface CordisHostContextLike {
  get?(serviceName: string): unknown;
  on?(eventName: string, listener: (...args: unknown[]) => unknown): (() => void) | void;
}

interface DshSessionControllerLike {
  fork?(request: {
    sessionId: string;
    atSeq?: number;
    origin?: 'side';
  }): Promise<{ sessionId?: string }>;
  create?(request: { workspaceId?: string; cwd?: string }): Promise<{ sessionId?: string }>;
  rename?(request: { sessionId: string; title: string }): Promise<unknown>;
}

interface DshWorkspaceRegistryLike {
  archiveSession?(
    sessionId: string,
    options?: { stopActivity?: boolean },
  ): Promise<void>;
  resolveByPath?(path: string): Promise<{ id?: string } | undefined>;
}

interface DshSessionsServiceLike {
  create?(options: { title?: string; cwd?: string }): Promise<{ id?: string } | string> | { id?: string } | string;
  select?(sessionId: string): Promise<void> | void;
  get?(sessionId: string): { header?: { cwd?: string } } | undefined;
}

interface DshLlmStreamChunkLike {
  readonly type?: string;
  readonly text?: string;
}

interface DshLlmServiceLike {
  complete?(req: {
    system: string;
    prompt: string;
    maxTokens?: number;
    temperature?: number;
  }): Promise<{ text?: string } | string>;
  stream?(options: {
    provider: string;
    model: string;
    system: string;
    messages: readonly {
      id: string;
      role: 'user';
      content: readonly { type: 'text'; text: string }[];
      source: { kind: 'user' };
    }[];
    maxTokens: number;
    temperature: number;
    signal?: AbortSignal;
  }): AsyncIterable<DshLlmStreamChunkLike>;
}

interface DshAgentDefaultModelLike {
  currentSelection?(): { provider?: string; model?: string } | undefined;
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
  private memoryGraph: WorkspaceGraph | null = null;
  private memoryTranscripts: Record<string, SessionTranscript> = {};
  private sessionSeq = 1;

  constructor(
    workspaceRoot: string,
    options?: { persistToDisk?: boolean; seedMode?: 'demo' | 'empty' | 'blank' },
  ) {
    this.workspaceRoot = workspaceRoot;
    this.persistToDisk = options?.persistToDisk ?? true;
    this.seedMode = options?.seedMode ?? 'demo';
  }

  async loadSnapshot(): Promise<HostGraphSnapshot> {
    if (this.persistToDisk) {
      const diskGraph = await loadWorkspaceGraph(this.workspaceRoot);
      if (diskGraph) {
        const diskTranscripts = await loadSessionTranscripts(this.workspaceRoot);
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
      await saveWorkspaceGraph(this.workspaceRoot, graph);
      await saveSessionTranscripts(this.workspaceRoot, transcripts);
    }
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

  getLlmInvoker(): LlmInvokeFn | undefined {
    return undefined;
  }
}

export class CordisDshHostAdapter extends LocalFallbackHostAdapter {
  private readonly ctx: CordisHostContextLike;
  override readonly capabilities: DshSessionHostCapabilities;

  constructor(ctx: CordisHostContextLike, workspaceRoot: string) {
    super(workspaceRoot, { persistToDisk: true, seedMode: 'blank' });
    this.ctx = ctx;
    const sessions = this.getSessionsService();
    const sessionCtrl = this.getSessionController();
    const llm = this.getLlmService();
    this.capabilities = {
      nativeSessionApi:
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
      if (isRealParent && typeof ctrl.fork === 'function') {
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
          const registry = this.getWorkspaceRegistry();
          const ws = await registry?.resolveByPath?.(this.workspaceRoot).catch(() => undefined);
          const created = await ctrl.create({
            cwd: this.workspaceRoot,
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

  override getLlmInvoker(): LlmInvokeFn | undefined {
    const llm = this.getLlmService();
    if (!llm) return undefined;

    if (typeof llm.stream === 'function') {
      return async (rendered) => {
        const defaultModelSvc = this.ctx.get?.('agentDefaultModel') as
          | DshAgentDefaultModelLike
          | undefined;
        const sel = defaultModelSvc?.currentSelection?.();
        if (!sel?.provider || !sel?.model) return '';
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 12000);
        let output = '';
        try {
          for await (const chunk of llm.stream!({
            provider: sel.provider,
            model: sel.model,
            system: rendered.system,
            messages: [
              {
                id: `cortex-${rendered.id}-${Date.now()}`,
                role: 'user',
                content: [{ type: 'text', text: rendered.user }],
                source: { kind: 'user' },
              },
            ],
            maxTokens: rendered.maxOutputTokens,
            temperature: rendered.temperature,
            signal: ac.signal,
          })) {
            if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
              output += chunk.text;
            }
          }
        } finally {
          clearTimeout(timer);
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
