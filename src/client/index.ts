import {
  assertValidCortexSettings,
  assertValidExtractedConcepts,
  assertValidHostGraphSnapshot,
  assertValidHostModelCatalog,
  DEFAULT_CORTEX_SETTINGS,
  type CortexSettings,
  type ExtractedConcept,
  type ExtractLlmMode,
  type HostGraphSnapshot,
  type HostModelCatalog,
} from '../contracts/bridge.schema.js';
import type { SessionTranscript, WorkspaceGraph } from '../contracts/graph.schema.js';
import { createBlankWorkspace } from '../core/seed.js';
import { CortexStore, extractKnowledgeNodeName } from '../core/store.js';
import { inferEdgeRelations, runConceptExtractPrompt } from '../host/prompt-pipeline.js';
import { ConceptBranchController } from '../ui/concept-engine.js';
import { CortexApp } from '../ui/cortex-app.js';
import {
  DomConceptHighlightManager,
  findAssistantMessageContainers,
} from '../ui/dom-concept-overlay.js';
import {
  SidebarWidthSyncController,
  type SidebarRightWidthApiLike,
} from '../ui/sidebar-width-sync.js';
import { observeComposerCompact } from '../ui/composer-compact.js';
import { ensureCortexStylesInjected } from '../ui/styles.js';

const CORTEX_API_ROUTE = '/api/cortex-cv';

interface SlotRenderProps {
  readonly sessionId?: string;
  readonly messageId?: string;
  readonly size?: number;
  readonly active?: boolean;
  readonly close?: () => void;
  readonly readText?: () => string | null;
  readonly clearSelection?: () => void;
  readonly dismiss?: () => void;
  readonly useSession?: <T>(selector: (snap: { title?: string } | undefined) => T) => T;
  readonly useWorkspaces?: <T>(selector: (snap: unknown) => T) => T;
}

interface DshClientContextLike {
  get?(serviceName: string): unknown;
  effect?(cb: () => (() => void) | void, label?: string): void;
  inject?(deps: readonly string[], cb: (ctx: DshClientContextLike) => void): void;
  locale?: {
    register?(ns: string, dict: Record<string, Record<string, string>>): (() => void) | void;
    bind?(ns: string): (key: string) => string;
  };
  slots?: {
    inject?(slotName: string, registerFn: () => (() => void) | void): (() => void) | void;
    register?(
      descriptor: {
        name: string;
        id?: string;
        key?: string;
        order?: number;
        label?: string | (() => string);
        locale?: string;
      },
      render: (props: SlotRenderProps) => unknown,
    ): (() => void) | void;
  };
}

interface SidebarRightTabsLike {
  register?(descriptor: {
    id: string;
    kind: string;
    priority: string;
    keepMounted: boolean;
    title: () => string;
    guide: readonly {
      id: string;
      order: number;
      title: () => string;
      description: () => string;
      icon?: unknown;
    }[];
  }): (() => void) | void;
}

interface ReactLike {
  createElement(
    type: unknown,
    props: Record<string, unknown> | null,
    ...children: unknown[]
  ): unknown;
  useEffect(effect: () => (() => void) | void, deps?: readonly unknown[]): void;
  useRef<T>(initial: T): { current: T };
  useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void];
}

declare const require: ((id: string) => unknown) | undefined;

const LOCALES: Record<string, Record<string, string>> = {
  zh: {
    'panel.tab': 'CORTEX.CV',
    'sidebar.guideDescription': '图状会话光学拓扑监视器：分支深挖、上下文隔离、8×8 晶圆寻址与全屏星域阵列。',
    'action.branch': 'CORTEX 图谱',
    'action.highlight': '画词',
    'action.selectionBranch': '+ 划词分化新节点 ↗',
    'action.selectionRoot': '+ 设为 ORIGIN 根节点',
    'action.selectionNote': '+ 添加笔记',
  },
  en: {
    'panel.tab': 'CORTEX.CV',
    'sidebar.guideDescription': 'Graph-based conversation optical topology monitor with isolated branching and macro array.',
    'action.branch': 'CORTEX Graph',
    'action.highlight': 'Highlight',
    'action.selectionBranch': '+ Branch Node ↗',
    'action.selectionRoot': '+ Set as ORIGIN Root',
    'action.selectionNote': '+ Add Note',
  },
};

function tryLoadReact(): ReactLike | null {
  try {
    if (typeof require === 'function') {
      const mod = require('react') as ReactLike | undefined;
      if (mod && typeof mod.createElement === 'function') return mod;
    }
  } catch {
    // Non-React test environment
  }
  return null;
}

interface HostStateResponse {
  readonly snapshot: HostGraphSnapshot;
  readonly isChildSession: boolean;
  readonly cachedConcepts?: Record<string, ExtractedConcept[]>;
}

function parseConceptRecordMap(raw: unknown): Record<string, ExtractedConcept[]> {
  const out: Record<string, ExtractedConcept[]> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [mid, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!mid || !Array.isArray(val)) continue;
    try {
      out[mid] = assertValidExtractedConcepts(val);
    } catch {
      // Skip malformed entry
    }
  }
  return out;
}

async function fetchHostState(
  sessionId: string | undefined,
  title?: string,
): Promise<HostStateResponse | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'state',
        sessionId,
        lightweight: true,
        ...(title ? { title } : {}),
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      isChildSession?: boolean;
      snapshot?: unknown;
      cachedConcepts?: unknown;
    };
    if (!data.ok || !data.snapshot) return null;
    return {
      snapshot: assertValidHostGraphSnapshot(data.snapshot),
      isChildSession: data.isChildSession === true,
      ...(data.cachedConcepts !== undefined
        ? { cachedConcepts: parseConceptRecordMap(data.cachedConcepts) }
        : {}),
    };
  } catch {
    return null;
  }
}

async function fetchHostSessionConceptCache(
  sessionId: string,
): Promise<Record<string, ExtractedConcept[]> | null> {
  if (!sessionId) return null;
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'concepts-get', sessionId }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; messages?: unknown };
    if (!data.ok) return null;
    return parseConceptRecordMap(data.messages);
  } catch {
    return null;
  }
}

async function clearHostConceptCache(
  sessionId?: string,
): Promise<{ clearedSessions: number; clearedMessages: number } | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(
        sessionId
          ? { action: 'concepts-clear', sessionId }
          : { action: 'concepts-clear', all: true },
      ),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      clearedSessions?: number;
      clearedMessages?: number;
    };
    if (!data.ok) return null;
    return {
      clearedSessions: typeof data.clearedSessions === 'number' ? data.clearedSessions : 0,
      clearedMessages: typeof data.clearedMessages === 'number' ? data.clearedMessages : 0,
    };
  } catch {
    return null;
  }
}

async function cortexifyHostSession(
  sessionId: string,
  rootTerm: string,
  title?: string,
): Promise<HostGraphSnapshot | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'cortexify',
        sessionId,
        rootTerm,
        lightweight: true,
        ...(title ? { title } : {}),
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; result?: { snapshot?: unknown } };
    if (!data.ok || !data.result?.snapshot) return null;
    return assertValidHostGraphSnapshot(data.result.snapshot);
  } catch {
    return null;
  }
}

async function spawnHostChildNode(params: {
  sessionId?: string;
  term: string;
  spawnKind: string;
  edgeLabel?: string;
  parentNodeId?: string;
  sourceExcerpt?: string;
  childSessionId?: string;
}): Promise<HostGraphSnapshot | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'spawn',
        sessionId: params.sessionId,
        term: params.term,
        spawnKind: params.spawnKind,
        lightweight: true,
        ...(params.edgeLabel ? { edgeLabel: params.edgeLabel } : {}),
        ...(params.parentNodeId ? { parentNodeId: params.parentNodeId } : {}),
        ...(params.sourceExcerpt ? { sourceExcerpt: params.sourceExcerpt } : {}),
        ...(params.childSessionId ? { childSessionId: params.childSessionId } : {}),
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; result?: { snapshot?: unknown } };
    if (!data.ok || !data.result?.snapshot) return null;
    return assertValidHostGraphSnapshot(data.result.snapshot);
  } catch {
    return null;
  }
}

interface HostInferEdgeRelationsPayload {
  readonly updatedCount: number;
  readonly totalEdges: number;
  readonly usedFallback: boolean;
  readonly fallbackReason?: string;
  readonly snapshot?: HostGraphSnapshot;
}

async function inferHostEdgeRelations(
  sessionId: string | undefined,
  clusterId: string,
): Promise<HostInferEdgeRelationsPayload | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'infer-edge-relations',
        sessionId,
        clusterId,
        lightweight: true,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      result?: {
        updatedCount?: number;
        totalEdges?: number;
        usedFallback?: boolean;
        fallbackReason?: string;
        snapshot?: unknown;
      };
    };
    if (!data.ok || !data.result) return null;
    const snapshot = data.result.snapshot
      ? assertValidHostGraphSnapshot(data.result.snapshot)
      : undefined;
    return {
      updatedCount: typeof data.result.updatedCount === 'number' ? data.result.updatedCount : 0,
      totalEdges: typeof data.result.totalEdges === 'number' ? data.result.totalEdges : 0,
      usedFallback: data.result.usedFallback === true,
      ...(typeof data.result.fallbackReason === 'string' && data.result.fallbackReason
        ? { fallbackReason: data.result.fallbackReason }
        : {}),
      ...(snapshot ? { snapshot } : {}),
    };
  } catch {
    return null;
  }
}

async function deleteHostSector(
  sessionId: string | undefined,
  clusterId: string,
): Promise<HostGraphSnapshot | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'delete-sector', sessionId, clusterId, lightweight: true }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; result?: { snapshot?: unknown } };
    if (!data.ok || !data.result?.snapshot) return null;
    return assertValidHostGraphSnapshot(data.result.snapshot);
  } catch {
    return null;
  }
}

async function archiveHostSessions(
  sessionId: string | undefined,
  sessionIds: readonly string[],
): Promise<void> {
  if (sessionIds.length === 0) return;
  try {
    await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'archive-sessions', sessionId, sessionIds }),
    });
  } catch {
    // Non-fatal archival sync
  }
}

async function checkHostSessionAlive(
  targetSessionId: string,
): Promise<{
  readonly alive: boolean;
  readonly sessionId?: string;
  readonly reason?: 'archived' | 'missing';
  readonly snapshot?: HostGraphSnapshot;
}> {
  if (!targetSessionId || targetSessionId.startsWith('sess-')) {
    return { alive: true };
  }
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'check-session',
        sessionId: targetSessionId,
        targetSessionId,
        lightweight: true,
      }),
    });
    if (!res.ok) return { alive: true };
    const data = (await res.json()) as {
      ok?: boolean;
      alive?: boolean;
      sessionId?: string;
      reason?: string;
      snapshot?: HostGraphSnapshot;
    };
    if (data.ok) {
      const sessionId =
        typeof data.sessionId === 'string' && data.sessionId.trim().length > 0
          ? data.sessionId
          : undefined;
      const reason =
        data.reason === 'archived' || data.reason === 'missing' ? data.reason : undefined;
      return {
        alive: data.alive !== false,
        ...(sessionId ? { sessionId } : {}),
        ...(reason ? { reason } : {}),
        ...(data.snapshot ? { snapshot: data.snapshot } : {}),
      };
    }
    return { alive: true };
  } catch {
    return { alive: true };
  }
}

async function sendHostInitialPrompt(targetSessionId: string, text: string): Promise<boolean> {
  if (!targetSessionId || !text.trim()) return false;
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'prompt',
        sessionId: targetSessionId,
        targetSessionId,
        text: text.trim(),
      }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return data.ok === true;
  } catch {
    return false;
  }
}

async function saveHostState(
  sessionId: string | undefined,
  graph: WorkspaceGraph,
  _transcripts?: Record<string, SessionTranscript>,
): Promise<void> {
  try {
    await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'save', sessionId, graph, graphOnly: true }),
    });
  } catch {
    // Non-fatal offline fallback
  }
}

interface HostSettingsPayload {
  readonly settings: CortexSettings;
  readonly catalog: HostModelCatalog;
  readonly effectiveSelection: {
    readonly mode: ExtractLlmMode;
    readonly provider?: string;
    readonly model?: string;
    readonly reasoningEffort?: string;
  };
}

interface HostExtractTestPayload {
  readonly ok: boolean;
  readonly usedFallback: boolean;
  readonly mode: ExtractLlmMode;
  readonly provider?: string;
  readonly model?: string;
  readonly latencyMs: number;
  readonly concepts: ExtractedConcept[];
  readonly error?: string;
}

async function fetchHostSettings(): Promise<HostSettingsPayload | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'settings-get' }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      settings?: unknown;
      catalog?: unknown;
      effectiveSelection?: HostSettingsPayload['effectiveSelection'];
    };
    if (!data.ok || !data.settings || !data.catalog) return null;
    return {
      settings: assertValidCortexSettings(data.settings),
      catalog: assertValidHostModelCatalog(data.catalog),
      effectiveSelection: data.effectiveSelection ?? { mode: 'follow-default' },
    };
  } catch {
    return null;
  }
}

async function saveHostSettings(
  next: CortexSettings,
): Promise<{ settings: CortexSettings; effectiveSelection: HostSettingsPayload['effectiveSelection'] } | null> {
  try {
    const validated = assertValidCortexSettings(next);
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'settings-save', settings: validated }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      settings?: unknown;
      effectiveSelection?: HostSettingsPayload['effectiveSelection'];
    };
    if (!data.ok || !data.settings) return null;
    return {
      settings: assertValidCortexSettings(data.settings),
      effectiveSelection: data.effectiveSelection ?? { mode: validated.extractLlmMode },
    };
  } catch {
    return null;
  }
}

async function testHostExtractLlm(
  draft: CortexSettings,
  sampleText?: string,
): Promise<HostExtractTestPayload | null> {
  try {
    const validated = assertValidCortexSettings(draft);
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'settings-test',
        settings: validated,
        ...(sampleText ? { sampleText } : {}),
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; result?: HostExtractTestPayload };
    if (!data.ok || !data.result) return null;
    return data.result;
  } catch {
    return null;
  }
}

async function extractConceptsViaHostOrLocal(params: {
  sessionId?: string;
  nodeId: string;
  currentNodeTitle: string;
  sectorSlogan?: string;
  existingNodeIds: readonly string[];
  messageId: string;
  assistantReply: string;
}): Promise<ExtractedConcept[]> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'extract',
        sessionId: params.sessionId,
        nodeId: params.nodeId,
        messageId: params.messageId,
        assistantReply: params.assistantReply.slice(0, 8000),
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        ok?: boolean;
        result?: { concepts?: unknown };
      };
      if (data.ok && Array.isArray(data.result?.concepts)) {
        // Respect intentional empty array [] from the host LLM (zero-noise "宁缺毋滥")
        return assertValidExtractedConcepts(data.result.concepts);
      }
    }
  } catch {
    // Fall through to local governed extractor
  }

  const local = await runConceptExtractPrompt({
    currentNodeTitle: params.currentNodeTitle,
    ...(params.sectorSlogan ? { sectorSlogan: params.sectorSlogan } : {}),
    existingNodeIds: params.existingNodeIds,
    assistantReply: params.assistantReply.slice(0, 8000),
  });
  return local.concepts;
}

function showFloatingNotice(doc: Document | null, message: string): void {
  if (!doc || !doc.body) return;
  const el = doc.createElement('div');
  el.textContent = message;
  el.style.position = 'fixed';
  el.style.bottom = '22px';
  el.style.left = '50%';
  el.style.transform = 'translateX(-50%)';
  el.style.zIndex = '99999';
  el.style.background = 'rgba(6, 10, 14, 0.96)';
  el.style.border = '1px solid #c8ff00';
  el.style.color = '#c8ff00';
  el.style.padding = '6px 14px';
  el.style.fontSize = '11px';
  el.style.fontWeight = '800';
  el.style.fontFamily = 'JetBrains Mono, Consolas, monospace';
  el.style.pointerEvents = 'none';
  doc.body.appendChild(el);
  const win = doc.defaultView ?? globalThis;
  win.setTimeout(() => {
    el.remove();
  }, 2400);
}

export const name = 'dsh-cortex-cv';
export const inject = ['slots', 'locale', 'connection'] as const;

export function apply(ctx: DshClientContextLike): void {
  const disposeLocale = ctx.locale?.register?.('dsh-cortex-cv', LOCALES);
  const t =
    ctx.locale?.bind?.('dsh-cortex-cv') ??
    ((key: string) => LOCALES.zh?.[key] ?? key);

  const blank = createBlankWorkspace('dsh-live');
  const store = new CortexStore(blank.graph, blank.transcripts);
  const branchController = new ConceptBranchController(store);
  const React = tryLoadReact();

  let activeSessionId: string | undefined;
  let activeSessionTitle: string | undefined;
  // Per-session highlight switch overrides:
  // - Un-cortexified ordinary sessions default to OFF (0 token cost)
  // - Cortexified root sessions and all derived child sessions default to ON
  // - Toggling in one session never mutates other sessions' switch state or cache
  const sessionHighlightOverrides = new Map<string, boolean>();
  let pendingRootPickSessionId: string | null = null;

  const isHighlightEnabledForSession = (sid?: string): boolean => {
    const targetSid = sid ?? activeSessionId;
    if (!targetSid) return false;
    if (pendingRootPickSessionId === targetSid) return true;
    const override = sessionHighlightOverrides.get(targetSid);
    if (override !== undefined) return override;
    return Boolean(store.getNodeBySessionId(targetSid));
  };
  let hostDoc: Document | null = null;
  let rootPickBannerEl: HTMLElement | null = null;
  let confirmPopoverEl: HTMLElement | null = null;

  interface CachedExtractRecord {
    readonly sessionId?: string;
    readonly concepts: ExtractedConcept[];
  }

  // Two-tier concept cache: host disk shards (~/.dsh/cortex-cv/cache/concepts/<sessionId>.json) + 0ms client memory mirror
  const extractedCache = new Map<string, CachedExtractRecord>();
  const loadedConceptSessions = new Set<string>();
  const inFlightSessionCacheLoads = new Map<string, Promise<void>>();

  const hydrateSessionConceptsIntoMemory = (
    sessionId: string,
    messages: Readonly<Record<string, ExtractedConcept[]>>,
  ) => {
    if (!sessionId) return;
    loadedConceptSessions.add(sessionId);
    for (const [mid, concepts] of Object.entries(messages)) {
      extractedCache.set(`${sessionId}:${mid}`, {
        sessionId,
        concepts: [...concepts],
      });
    }
  };

  const ensureSessionConceptCacheLoaded = (sessionId: string): Promise<void> => {
    if (!sessionId || loadedConceptSessions.has(sessionId)) {
      return Promise.resolve();
    }
    const existing = inFlightSessionCacheLoads.get(sessionId);
    if (existing) return existing;
    const p = fetchHostSessionConceptCache(sessionId)
      .then((messages) => {
        if (messages) {
          hydrateSessionConceptsIntoMemory(sessionId, messages);
        } else {
          loadedConceptSessions.add(sessionId);
        }
      })
      .finally(() => {
        inFlightSessionCacheLoads.delete(sessionId);
      });
    inFlightSessionCacheLoads.set(sessionId, p);
    return p;
  };

  const saveExtractedCache = (
    cacheKey: string,
    list: ExtractedConcept[],
    sessionId?: string,
  ) => {
    if (sessionId) loadedConceptSessions.add(sessionId);
    extractedCache.set(cacheKey, {
      ...(sessionId ? { sessionId } : {}),
      concepts: [...list],
    });
  };

  let extractSettingsRevision = 0;
  const sessionRescanRevision = new Map<string, number>();
  const settingsListeners = new Set<() => void>();
  const notifyRescanListeners = () => {
    for (const fn of settingsListeners) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  };

  const clearAllExtractedCacheAndRescan = async (): Promise<{
    clearedSessions: number;
    clearedMessages: number;
  }> => {
    const localCount = extractedCache.size;
    extractSettingsRevision += 1;
    extractedCache.clear();
    loadedConceptSessions.clear();
    inFlightSessionCacheLoads.clear();
    const hostRes = await clearHostConceptCache(undefined);
    notifyRescanListeners();
    return {
      clearedSessions: hostRes?.clearedSessions ?? 0,
      clearedMessages: hostRes ? hostRes.clearedMessages : localCount,
    };
  };

  const clearSessionExtractedCacheAndRescan = (targetSid?: string) => {
    if (targetSid) {
      for (const [k, rec] of [...extractedCache.entries()]) {
        if (!rec.sessionId || rec.sessionId === targetSid) {
          extractedCache.delete(k);
        }
      }
      // Keep marked loaded so we rescan fresh instead of re-reading the shard being deleted
      loadedConceptSessions.add(targetSid);
      sessionRescanRevision.set(targetSid, (sessionRescanRevision.get(targetSid) ?? 0) + 1);
      void clearHostConceptCache(targetSid).finally(() => {
        notifyRescanListeners();
      });
    } else {
      void clearAllExtractedCacheAndRescan();
    }
  };

  const extractingCountBySession = new Map<string, number>();
  const inFlightExtractPromises = new Map<string, Promise<ExtractedConcept[]>>();
  const sessionAnchorWakers = new Map<string, Set<() => void>>();

  const registerSessionAnchorWaker = (sid: string | undefined, fn: () => void): (() => void) => {
    const key = sid ?? '__global__';
    let set = sessionAnchorWakers.get(key);
    if (!set) {
      set = new Set();
      sessionAnchorWakers.set(key, set);
    }
    set.add(fn);
    return () => {
      set?.delete(fn);
      if (set && set.size === 0) sessionAnchorWakers.delete(key);
    };
  };

  const wakeSessionAnchors = (sid: string | undefined): void => {
    if (!sid) return;
    const wakers = sessionAnchorWakers.get(sid);
    if (wakers && wakers.size > 0) {
      for (const fn of wakers) {
        try {
          fn();
        } catch {
          // ignore
        }
      }
    }
  };

  const activateSessionForHighlights = (sid: string | undefined): void => {
    if (sid) activeSessionId = sid;
    syncHighlightManagerState(sid);
    domHighlightManager.setActiveSessionId(sid);
    wakeSessionAnchors(sid);
  };

  const isSessionExtracting = (sid?: string): boolean => {
    const key = sid ?? activeSessionId ?? '__global__';
    return (extractingCountBySession.get(key) ?? 0) > 0;
  };
  const beginSessionExtract = (sid?: string): void => {
    const key = sid ?? activeSessionId ?? '__global__';
    extractingCountBySession.set(key, (extractingCountBySession.get(key) ?? 0) + 1);
    notifyUi();
  };
  const endSessionExtract = (sid?: string): void => {
    const key = sid ?? activeSessionId ?? '__global__';
    const next = Math.max(0, (extractingCountBySession.get(key) ?? 1) - 1);
    if (next === 0) extractingCountBySession.delete(key);
    else extractingCountBySession.set(key, next);
    notifyUi();
  };

  // Serialize host LLM concept extraction (max 1 in-flight) so switching into long sessions never storms HTTP/disk
  let hostExtractChain: Promise<void> = Promise.resolve();
  const enqueueHostExtract = <T>(task: () => Promise<T>): Promise<T> => {
    const run = hostExtractChain.then(task, task);
    hostExtractChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const uiSubscribers = new Set<() => void>();
  let notifyScheduled = false;
  let hasHydratedOnce = false;
  let lastSyncedWsVersion = '';
  let lastSyncedWsTotal = 0;
  const checkedNonCortexSessions = new Set<string>();
  const inflightStateFetches = new Map<string, Promise<HostStateResponse | null>>();

  const isSameGraphStructure = (a: WorkspaceGraph, b: WorkspaceGraph): boolean => {
    if (
      a.nodes.length !== b.nodes.length ||
      a.edges.length !== b.edges.length ||
      Object.keys(a.clusters).length !== Object.keys(b.clusters).length
    ) {
      return false;
    }
    for (let i = 0; i < a.nodes.length; i++) {
      const n = a.nodes[i]!;
      const m = b.nodes[i];
      if (
        !m ||
        m.id !== n.id ||
        m.sessionId !== n.sessionId ||
        m.userTurns !== n.userTurns ||
        m.pinned !== n.pinned ||
        m.folded !== n.folded ||
        (m.note ?? '') !== (n.note ?? '')
      ) {
        return false;
      }
    }
    for (let i = 0; i < a.edges.length; i++) {
      const e = a.edges[i]!;
      const f = b.edges[i];
      if (!f || f.id !== e.id || f.from !== e.from || f.to !== e.to || f.label !== e.label || f.cross !== e.cross) {
        return false;
      }
    }
    for (const c of Object.values(a.clusters)) {
      const other = b.clusters[c.id];
      if (
        !other ||
        other.signalLost !== c.signalLost ||
        (other.workspaceTitle ?? '') !== (c.workspaceTitle ?? '')
      ) {
        return false;
      }
    }
    return true;
  };

  const notifyUi = () => {
    if (notifyScheduled) return;
    notifyScheduled = true;
    queueMicrotask(() => {
      notifyScheduled = false;
      for (const fn of uiSubscribers) {
        try {
          fn();
        } catch {
          // ignore subscriber errors
        }
      }
    });
  };

  const fetchHostStateDedup = (
    sid: string | undefined,
    title?: string,
  ): Promise<HostStateResponse | null> => {
    const key = sid ?? '__default__';
    const existing = inflightStateFetches.get(key);
    if (existing) return existing;
    const p = fetchHostState(sid, title)
      .then((res) => {
        if (res && sid && res.cachedConcepts) {
          hydrateSessionConceptsIntoMemory(sid, res.cachedConcepts);
        }
        return res;
      })
      .finally(() => {
        inflightStateFetches.delete(key);
      });
    inflightStateFetches.set(key, p);
    return p;
  };

  const subscribeUi = (fn: () => void): (() => void) => {
    uiSubscribers.add(fn);
    return () => {
      uiSubscribers.delete(fn);
    };
  };

  let lastActiveHighlightEnabled: boolean | null = null;
  const unsubscribeStoreNotify = store.subscribe(() => {
    if (activeSessionId) {
      const nowEnabled = isHighlightEnabledForSession(activeSessionId);
      syncHighlightManagerState(activeSessionId);
      if (nowEnabled && lastActiveHighlightEnabled === false) {
        wakeSessionAnchors(activeSessionId);
      }
      lastActiveHighlightEnabled = nowEnabled;
    }
    notifyUi();
  });

  const sidebarWidthSync = new SidebarWidthSyncController();
  const autoOpenedSessionIds = new Set<string>();
  const autoPromptedSessionIds = new Set<string>();
  let pendingAutoOpenSid: string | null = null;

  let singletonHostEl: HTMLDivElement | null = null;
  let singletonApp: CortexApp | null = null;
  let singletonDoc: Document | null = null;
  let inFlightSavePromise: Promise<void> = Promise.resolve();
  let singletonOwnerEl: HTMLDivElement | null = null;
  let singletonSuspendRafId: number | null = null;
  const singletonSessionIdRef: { current: string | undefined } = { current: undefined };

  const openCortexSidebar = () => {
    const sidebarRight = ctx.get?.('sidebarRight') as
      | { openTab?: (kind: string) => void; isExpanded?: () => boolean }
      | undefined;
    try {
      sidebarRight?.openTab?.('dsh-cortex-cv');
    } catch {
      // Ignore if sidebar service unavailable
    }
  };

  const ensureCortexSidebarOpenForSession = (targetSid: string) => {
    const isAlreadyShowingForTarget = () => {
      if (singletonOwnerEl?.isConnected && singletonSessionIdRef.current === targetSid) {
        return true;
      }
      const sidebarRight = ctx.get?.('sidebarRight') as
        | { isExpanded?: () => boolean }
        | undefined;
      return typeof sidebarRight?.isExpanded === 'function' && sidebarRight.isExpanded() && Boolean(singletonOwnerEl?.isConnected);
    };

    if (!isAlreadyShowingForTarget()) {
      openCortexSidebar();
    }
    const retryOpen = () => {
      if (activeSessionId !== targetSid || isAlreadyShowingForTarget()) return;
      openCortexSidebar();
    };
    setTimeout(retryOpen, 120);
  };

  const knownChildSessionIds = new Set<string>();
  const spawningTerms = new Set<string>();

  const switchHostSession = (sessionId: string) => {
    if (!sessionId || sessionId.startsWith('sess-')) return;
    // Mark destination session to auto-open CORTEX rightbar once it activates
    pendingAutoOpenSid = sessionId;
    autoOpenedSessionIds.delete(sessionId);
    // DSH uiWorkspace.openSession accepts SessionTarget = SessionId (string) | SubagentAddress
    const uiWorkspace = ctx.get?.('uiWorkspace') as
      | { openSession?: (target: string) => void }
      | undefined;
    try {
      uiWorkspace?.openSession?.(sessionId);
    } catch {
      // Ignore if session id is local-only
    }
  };

  const sendInitialQuestionToSession = async (
    targetSessionId: string,
    conceptTerm: string,
  ): Promise<void> => {
    const clean = conceptTerm.trim();
    if (!targetSessionId || targetSessionId.startsWith('sess-') || !clean) return;
    if (autoPromptedSessionIds.has(targetSessionId)) return;
    autoPromptedSessionIds.add(targetSessionId);

    const question = `什么是${clean}？`;

    const sessionsSvc = ctx.get?.('sessions') as
      | {
          using?<T>(
            target: string,
            options: { source: 'controllerOperation' },
            op: (ref: {
              readonly ready: Promise<{
                readonly session: {
                  beginSubmission?(input: {
                    mode: 'queue' | 'steer';
                    text: string;
                    attachments: readonly unknown[];
                  }): { requestId: string; abandon(): void };
                  prompt(
                    content: readonly { type: 'text'; text: string }[],
                    mode: 'queue' | 'steer',
                    signal?: AbortSignal,
                    requestId?: string,
                  ): Promise<{ ok?: boolean }>;
                };
              }>;
            }) => Promise<T>,
          ): Promise<T>;
        }
      | undefined;

    if (typeof sessionsSvc?.using === 'function') {
      try {
        const sent = await sessionsSvc.using(
          targetSessionId,
          { source: 'controllerOperation' },
          async (ref) => {
            const binding = await ref.ready;
            const sub = binding.session.beginSubmission?.({
              mode: 'queue',
              text: question,
              attachments: [],
            });
            const res = await binding.session.prompt(
              [{ type: 'text', text: question }],
              'queue',
              undefined,
              sub?.requestId,
            );
            if (res && res.ok === false) {
              sub?.abandon();
              return false;
            }
            return true;
          },
        );
        if (sent) return;
      } catch {
        // Fall through to host sessionController.prompt fallback
      }
    }

    await sendHostInitialPrompt(targetSessionId, question);
  };

  let closePopoverCleanup: (() => void) | null = null;

  const closeConfirmPopover = () => {
    if (closePopoverCleanup) {
      closePopoverCleanup();
      closePopoverCleanup = null;
    }
    if (confirmPopoverEl) {
      confirmPopoverEl.remove();
      confirmPopoverEl = null;
    }
  };

  const removeRootPickBanner = () => {
    if (rootPickBannerEl) {
      rootPickBannerEl.remove();
      rootPickBannerEl = null;
    }
  };

  const syncHighlightManagerState = (sid?: string) => {
    const targetSid = sid ?? activeSessionId;
    const effective = isHighlightEnabledForSession(targetSid);
    domHighlightManager.setEnabled(effective);
    if (targetSid && targetSid === activeSessionId) {
      lastActiveHighlightEnabled = effective;
    }
  };

  const completeRootCortexify = async (
    sessionId: string,
    rawTerm: string,
    fallbackTitle?: string,
  ): Promise<void> => {
    const clean = extractKnowledgeNodeName(rawTerm) || rawTerm.trim().slice(0, 14) || '未命名主题';
    checkedNonCortexSessions.delete(sessionId);
    pendingRootPickSessionId = null;
    // Automatically enable highlight for this newly cortexified root session (and its future children default ON)
    sessionHighlightOverrides.set(sessionId, true);
    removeRootPickBanner();
    syncHighlightManagerState(sessionId);
    notifyUi();

    const snap = await cortexifyHostSession(sessionId, clean, fallbackTitle ?? activeSessionTitle);
    if (snap) {
      store.hydrate(snap.graph, snap.transcripts);
    } else {
      store.cortexifySession(sessionId, clean, fallbackTitle ?? activeSessionTitle);
      const localSnap = store.getSnapshot();
      void saveHostState(sessionId, localSnap.graph, localSnap.transcripts);
    }
    syncHighlightManagerState(sessionId);
    wakeSessionAnchors(sessionId);
    openCortexSidebar();
    showFloatingNotice(hostDoc, `CORTEX // 已创建知识区 · ORIGIN 【${clean}】`);
  };

  const startRootPickMode = (sessionId: string, doc: Document | null, fallbackTitle?: string) => {
    hostDoc = doc ?? hostDoc;
    closeConfirmPopover();
    pendingRootPickSessionId = sessionId;
    syncHighlightManagerState(sessionId);
    wakeSessionAnchors(sessionId);
    notifyUi();

    removeRootPickBanner();
    if (!hostDoc || !hostDoc.body) return;
    ensureCortexStylesInjected(hostDoc);

    const banner = hostDoc.createElement('div');
    banner.className = 'cv-hud-banner';

    const led = hostDoc.createElement('span');
    led.style.width = '7px';
    led.style.height = '7px';
    led.style.background = '#c8ff00';
    led.style.boxShadow = '0 0 8px #c8ff00';
    led.style.flexShrink = '0';

    const label = hostDoc.createElement('span');
    label.textContent = 'TARGET_LOCK // 点击对话正文高亮名词或划选词语定为 ORIGIN 根节点';
    label.style.color = '#c8ff00';
    label.style.fontWeight = '800';

    const quickBtn = hostDoc.createElement('button');
    quickBtn.type = 'button';
    quickBtn.textContent = '◈ 用当前主题建根';
    quickBtn.style.border = '1px solid #2ce6a8';
    quickBtn.style.background = 'rgba(44, 230, 168, 0.14)';
    quickBtn.style.color = '#2ce6a8';
    quickBtn.style.fontSize = '11px';
    quickBtn.style.fontWeight = '800';
    quickBtn.style.padding = '3px 9px';
    quickBtn.style.cursor = 'pointer';
    quickBtn.onclick = () => {
      const topic = extractKnowledgeNodeName(fallbackTitle ?? activeSessionTitle) || '新主题';
      void completeRootCortexify(sessionId, topic, fallbackTitle ?? activeSessionTitle);
    };

    const cancelBtn = hostDoc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = '× 取消';
    cancelBtn.style.border = '1px solid #354656';
    cancelBtn.style.background = '#0a1016';
    cancelBtn.style.color = '#9bb0c1';
    cancelBtn.style.fontSize = '11px';
    cancelBtn.style.padding = '3px 8px';
    cancelBtn.style.cursor = 'pointer';
    cancelBtn.onclick = () => {
      pendingRootPickSessionId = null;
      removeRootPickBanner();
      syncHighlightManagerState();
      notifyUi();
    };

    banner.appendChild(led);
    banner.appendChild(label);
    banner.appendChild(quickBtn);
    banner.appendChild(cancelBtn);
    hostDoc.body.appendChild(banner);
    rootPickBannerEl = banner;
  };

  const openConfirmCortexifyPopover = (
    anchorEl: HTMLElement,
    sessionId: string,
    liveTitle?: string,
  ) => {
    const doc = anchorEl.ownerDocument;
    hostDoc = doc;
    ensureCortexStylesInjected(doc);
    closeConfirmPopover();

    const rect = anchorEl.getBoundingClientRect();
    const pop = doc.createElement('div');
    pop.className = 'cv-hud-popover';
    pop.style.left = `${Math.max(12, Math.min(rect.left, (doc.defaultView?.innerWidth ?? 1200) - 322))}px`;
    pop.style.bottom = `${Math.max(54, (doc.defaultView?.innerHeight ?? 800) - rect.top + 10)}px`;

    const headStrip = doc.createElement('div');
    headStrip.style.display = 'flex';
    headStrip.style.alignItems = 'center';
    headStrip.style.justifyContent = 'space-between';
    headStrip.style.padding = '5px 11px';
    headStrip.style.background = 'rgba(200, 255, 0, 0.1)';
    headStrip.style.borderBottom = '1px solid rgba(200, 255, 0, 0.25)';
    headStrip.style.fontFamily = 'JetBrains Mono, Consolas, monospace';
    headStrip.style.fontSize = '9.5px';
    headStrip.style.fontWeight = '900';
    headStrip.style.color = '#c8ff00';
    headStrip.textContent = 'CORTEX.CV // SECTOR_INIT';

    const bodyWrap = doc.createElement('div');
    bodyWrap.style.padding = '10px 12px 11px';

    const titleEl = doc.createElement('div');
    titleEl.textContent = '将当前会话纳入 CORTEX 知识区？';
    titleEl.style.fontSize = '12.5px';
    titleEl.style.fontWeight = '800';
    titleEl.style.color = '#e8ece6';
    titleEl.style.marginBottom = '6px';

    const descEl = doc.createElement('div');
    descEl.textContent =
      '确认后点击正文任意高亮名词即可建立 ORIGIN 根节点；后续衍生子会话将统一挂载在此根会话下。';
    descEl.style.fontSize = '11px';
    descEl.style.lineHeight = '1.55';
    descEl.style.color = '#93a9ba';
    descEl.style.marginBottom = '11px';

    const btnRow = doc.createElement('div');
    btnRow.style.display = 'flex';
    btnRow.style.justifyContent = 'flex-end';
    btnRow.style.gap = '7px';

    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'ESC 取消';
    cancelBtn.style.border = '1px solid #2e3e4d';
    cancelBtn.style.background = '#0a1016';
    cancelBtn.style.color = '#9bb0c1';
    cancelBtn.style.fontFamily = 'JetBrains Mono, Consolas, PingFang SC, sans-serif';
    cancelBtn.style.fontSize = '10.5px';
    cancelBtn.style.fontWeight = '700';
    cancelBtn.style.padding = '4px 10px';
    cancelBtn.style.cursor = 'pointer';
    cancelBtn.onclick = () => closeConfirmPopover();

    const confirmBtn = doc.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.textContent = '▸ 确认建区';
    confirmBtn.style.border = '1px solid #c8ff00';
    confirmBtn.style.background = '#c8ff00';
    confirmBtn.style.color = '#050804';
    confirmBtn.style.fontFamily = 'JetBrains Mono, Consolas, PingFang SC, sans-serif';
    confirmBtn.style.fontSize = '10.5px';
    confirmBtn.style.fontWeight = '900';
    confirmBtn.style.padding = '4px 12px';
    confirmBtn.style.cursor = 'pointer';
    confirmBtn.onclick = () => {
      startRootPickMode(sessionId, doc, liveTitle);
    };

    btnRow.appendChild(cancelBtn);
    btnRow.appendChild(confirmBtn);
    bodyWrap.appendChild(titleEl);
    bodyWrap.appendChild(descEl);
    bodyWrap.appendChild(btnRow);
    pop.appendChild(headStrip);
    pop.appendChild(bodyWrap);
    doc.body.appendChild(pop);
    confirmPopoverEl = pop;

    const onOutsideClick = (ev: MouseEvent) => {
      const tgt = ev.target as Node | null;
      if (tgt && (pop.contains(tgt) || anchorEl.contains(tgt))) return;
      closeConfirmPopover();
    };
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') closeConfirmPopover();
    };
    doc.addEventListener('mousedown', onOutsideClick, true);
    doc.addEventListener('keydown', onEsc, true);
    closePopoverCleanup = () => {
      doc.removeEventListener('mousedown', onOutsideClick, true);
      doc.removeEventListener('keydown', onEsc, true);
    };
  };

  const handleTermAction = async (
    term: string,
    spawnKind: string,
    excerpt: string,
    sourceSessionId?: string,
  ): Promise<void> => {
    const sid = sourceSessionId ?? activeSessionId;
    if (!sid) return;

    // Mode 1: Waiting for user to click a term to create the sector ORIGIN root
    if (pendingRootPickSessionId === sid) {
      await completeRootCortexify(sid, term, activeSessionTitle);
      return;
    }

    // Mode 2: Session not cortexified yet — never silently create a sector
    const sourceParent =
      store.getNodeBySessionId(sid) ??
      (activeSessionId ? store.getNodeBySessionId(activeSessionId) : undefined);
    if (!sourceParent) {
      showFloatingNotice(hostDoc, '请先点击输入框下方「CORTEX」确认建区，再选词分化');
      return;
    }

    const parentCluster = store.getCluster(sourceParent.cluster);
    if (parentCluster?.signalLost) {
      showFloatingNotice(hostDoc, 'SIGNAL LOST // 根会话已归档或删除，当前扇区仅支持只读检视');
      return;
    }

    // Existing node -> focus in CORTEX & switch DSH session immediately (NEVER spawn duplicate!)
    const cleanTerm = term.trim();
    const existing = store.getNode(cleanTerm);
    if (existing) {
      const existingCl = store.getCluster(existing.cluster);
      store.teleportTo(existing.id);
      if (!existingCl?.signalLost) {
        if (existing.sessionId === activeSessionId) {
          openCortexSidebar();
        } else {
          switchHostSession(existing.sessionId);
        }
      } else {
        openCortexSidebar();
        showFloatingNotice(hostDoc, 'SIGNAL LOST // 目标扇区根会话已归档或删除，无法返回原会话');
      }
      return;
    }

    if (spawningTerms.has(cleanTerm)) return;
    spawningTerms.add(cleanTerm);
    try {
      // Always create derived child sessions through the Host (`sessionController.forkSession` with
      // `meta: { origin: 'side', parentSession }` in DSH 0.4+). Client `ctx.sessions.fork` strips `origin`
      // since DSH 0.3.0-rc.3 and would leak child sessions as top-level rows in the left sidebar.
      // Host creation also registers the child node + sourceExcerpt atomically BEFORE turn 1.
      const hostSnap = await spawnHostChildNode({
        sessionId: sid,
        term: cleanTerm,
        spawnKind,
        parentNodeId: sourceParent.id,
        sourceExcerpt: excerpt,
      });
      if (hostSnap) {
        store.hydrate(hostSnap.graph, hostSnap.transcripts);
        const spawned = store.getNode(cleanTerm);
        if (spawned) {
          knownChildSessionIds.add(spawned.sessionId);
          store.teleportTo(spawned.id);
          const sessionsSvc = ctx.get?.('sessions') as
            | { refreshProjections?(id: string): Promise<void> }
            | undefined;
          await sessionsSvc?.refreshProjections?.(spawned.sessionId).catch(() => undefined);
          switchHostSession(spawned.sessionId);
          void sendInitialQuestionToSession(spawned.sessionId, cleanTerm);
        }
      } else {
        await branchController.branchOrTeleport(cleanTerm, spawnKind, excerpt, sourceParent.id);
        const snap = store.getSnapshot();
        void saveHostState(sid, snap.graph, snap.transcripts);
      }
    } finally {
      spawningTerms.delete(cleanTerm);
    }
  };

  // Non-destructive CSS Custom Highlight manager for direct clicking of concepts inside DSH chat messages
  const domHighlightManager = new DomConceptHighlightManager(
    store,
    (term, excerpt, sourceSessionId) => {
      void handleTermAction(term, '点词分化', excerpt, sourceSessionId);
    },
  );
  domHighlightManager.setEnabled(false);

  const CortexIcon = React
    ? (props?: { color?: string; accent?: string; size?: number }) => {
        const stroke = props?.color && props.color !== 'inherit' ? props.color : '#dce4ea';
        const accent = props?.accent ?? '#c8ff00';
        return React.createElement(
          'svg',
          {
            width: props?.size ?? 14,
            height: props?.size ?? 14,
            viewBox: '0 0 24 24',
            fill: 'none',
            'aria-hidden': 'true',
          },
          // Corner viewfinder L-brackets
          React.createElement('path', {
            d: 'M2 7V2H7M17 2H22V7M22 17V22H17M7 22H2V17',
            stroke,
            strokeWidth: 1.9,
          }),
          // Internal 45-deg topology circuit
          React.createElement('path', {
            d: 'M8 8H12.5L16 11.5V16M8 16H11.5',
            stroke,
            strokeWidth: 1.5,
            opacity: 0.85,
          }),
          // Origin + child nodes + glowing active core
          React.createElement('rect', { x: 5.5, y: 5.5, width: 4, height: 4, fill: stroke }),
          React.createElement('rect', { x: 5.5, y: 14.5, width: 3.5, height: 3.5, fill: '#2ce6a8' }),
          React.createElement('rect', { x: 14, y: 14, width: 4.5, height: 4.5, fill: accent }),
        );
      }
    : undefined;

  const BranchBadgeIcon = React
    ? (props?: { color?: string }) =>
        React.createElement(
          'svg',
          {
            width: 11,
            height: 11,
            viewBox: '0 0 16 16',
            fill: 'none',
            'aria-hidden': 'true',
          },
          React.createElement('circle', {
            cx: 4,
            cy: 3.5,
            r: 2,
            stroke: props?.color ?? '#c8ff00',
            strokeWidth: 1.4,
          }),
          React.createElement('circle', {
            cx: 4,
            cy: 12.5,
            r: 2,
            stroke: props?.color ?? '#c8ff00',
            strokeWidth: 1.4,
          }),
          React.createElement('circle', {
            cx: 12,
            cy: 8,
            r: 2,
            fill: props?.color ?? '#c8ff00',
          }),
          React.createElement('path', {
            d: 'M4 5.5V10.5M6 4.5L10 7',
            stroke: props?.color ?? '#c8ff00',
            strokeWidth: 1.3,
          }),
        )
    : undefined;

  // Right sidebar full optical visor mount — reuses ONE singleton CortexApp DOM subtree across session switches (<0.1ms reparent)
  const SidebarMountComponent = (props: SlotRenderProps) => {
    if (!React) return null;
    const ref = React.useRef<HTMLDivElement | null>(null);
    let liveTitle: string | undefined;
    try {
      liveTitle = props.useSession?.((s) => (typeof s?.title === 'string' ? s.title : undefined));
    } catch {
      liveTitle = undefined;
    }
    singletonSessionIdRef.current = props.sessionId;
    activeSessionId = props.sessionId;
    activeSessionTitle = liveTitle;

    React.useEffect(() => {
      const el = ref.current;
      if (!el) return;
      const doc = el.ownerDocument;
      const win = doc.defaultView ?? globalThis;
      hostDoc = doc;

      if (singletonSuspendRafId !== null && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(singletonSuspendRafId);
        singletonSuspendRafId = null;
      }

      if (!singletonApp || !singletonHostEl || singletonDoc !== doc) {
        singletonApp?.destroy();
        singletonHostEl?.remove();
        singletonHostEl = doc.createElement('div');
        singletonHostEl.style.width = '100%';
        singletonHostEl.style.height = '100%';
        singletonHostEl.style.minHeight = '0';
        singletonHostEl.style.display = 'flex';
        singletonDoc = doc;
        el.appendChild(singletonHostEl);

        singletonApp = new CortexApp({
          container: singletonHostEl,
          store,
          mode: 'sidebar-panel',
          onVerifySessionAlive: async (targetSessionId) => {
            const res = await checkHostSessionAlive(targetSessionId);
            if (res.snapshot) {
              store.hydrate(res.snapshot.graph, res.snapshot.transcripts);
            }
            return {
              alive: res.alive,
              ...(res.sessionId ? { sessionId: res.sessionId } : {}),
              ...(res.reason ? { reason: res.reason } : {}),
            };
          },
          onHostSessionSwitch: switchHostSession,
          onArchiveSessions: (sessionIds) => {
            const anchorSid = store.getActiveNodeOrNull()?.sessionId;
            const reqSid =
              anchorSid && !anchorSid.startsWith('sess-')
                ? anchorSid
                : singletonSessionIdRef.current;
            void inFlightSavePromise.finally(() => archiveHostSessions(reqSid, sessionIds));
          },
          onDeleteSector: (clusterId) => {
            void deleteHostSector(singletonSessionIdRef.current, clusterId).then((snap) => {
              if (snap) {
                store.hydrate(snap.graph, snap.transcripts);
              } else {
                const removed = store.deleteSector(clusterId);
                if (removed && removed.childSessionIds.length > 0) {
                  void archiveHostSessions(singletonSessionIdRef.current, removed.childSessionIds);
                }
              }
            });
          },
          onPowerChange: (enabled) => {
            const targetSid = singletonSessionIdRef.current ?? activeSessionId;
            if (targetSid) {
              sessionHighlightOverrides.set(targetSid, enabled);
            }
            syncHighlightManagerState(targetSid);
            if (enabled) wakeSessionAnchors(targetSid);
            notifyUi();
          },
          onManualCreateNode: async ({ parentNodeId, term, edgeLabel }) => {
            const cleanTerm = term.trim();
            const parentNode = store.getNode(parentNodeId) ?? store.getActiveNodeOrNull();
            if (!parentNode) return { created: false, error: '当前尚未进入有效知识区' };
            const parentCl = store.getCluster(parentNode.cluster);
            if (parentCl?.signalLost) {
              return { created: false, error: '只读扇区不可新增节点' };
            }
            if (store.getNode(cleanTerm)) {
              return { created: false, error: `已存在同名节点「${cleanTerm}」` };
            }
            if (spawningTerms.has(cleanTerm)) {
              return { created: false, error: '节点正在创建中' };
            }
            spawningTerms.add(cleanTerm);
            try {
              await inFlightSavePromise.catch(() => undefined);
              const reqSid =
                parentNode.sessionId && !parentNode.sessionId.startsWith('sess-')
                  ? parentNode.sessionId
                  : singletonSessionIdRef.current;
              const hostSnap = await spawnHostChildNode({
                ...(reqSid ? { sessionId: reqSid } : {}),
                term: cleanTerm,
                spawnKind: 'manual',
                edgeLabel,
                parentNodeId: parentNode.id,
              });
              if (hostSnap) {
                store.hydrate(hostSnap.graph, hostSnap.transcripts);
                const spawned = store.getNode(cleanTerm);
                if (spawned) {
                  knownChildSessionIds.add(spawned.sessionId);
                  store.teleportTo(spawned.id);
                  const sessionsSvc = ctx.get?.('sessions') as
                    | { refreshProjections?(id: string): Promise<void> }
                    | undefined;
                  await sessionsSvc?.refreshProjections?.(spawned.sessionId).catch(() => undefined);
                  switchHostSession(spawned.sessionId);
                  return { created: true, nodeId: spawned.id };
                }
              }
              const localRes = store.spawnOrTeleport({
                term: cleanTerm,
                spawnKind: 'manual',
                edgeLabel,
                parentNodeId: parentNode.id,
              });
              if (localRes.created) {
                const snap = store.getSnapshot();
                const saveP = saveHostState(reqSid, snap.graph, snap.transcripts);
                inFlightSavePromise = saveP;
                void saveP;
                return { created: true, nodeId: localRes.node.id };
              }
              return { created: false, error: '创建节点失败' };
            } finally {
              spawningTerms.delete(cleanTerm);
            }
          },
          onInferEdgeRelations: async (clusterId) => {
            const anchorSid = store.getActiveNodeOrNull()?.sessionId;
            const reqSid =
              anchorSid && !anchorSid.startsWith('sess-')
                ? anchorSid
                : singletonSessionIdRef.current;
            const flushP = saveHostState(reqSid, store.getGraphSnapshot(), {});
            inFlightSavePromise = flushP;
            await flushP.catch(() => undefined);

            const hostRes = await inferHostEdgeRelations(reqSid, clusterId);
            if (hostRes) {
              if (hostRes.snapshot) {
                store.hydrate(hostRes.snapshot.graph, hostRes.snapshot.transcripts);
              }
              return {
                updatedCount: hostRes.updatedCount,
                totalEdges: hostRes.totalEdges,
                usedFallback: hostRes.usedFallback,
                ...(hostRes.fallbackReason ? { fallbackReason: hostRes.fallbackReason } : {}),
              };
            }

            const cl = store.getCluster(clusterId);
            const clusterNodes = store.getClusterNodes(clusterId);
            const nodeIds = new Set(clusterNodes.map((n) => n.id));
            const edges = store
              .getGraph()
              .edges.filter((e) => !e.cross && nodeIds.has(e.from) && nodeIds.has(e.to));
            const orderedNodes = [...clusterNodes].sort((a, b) =>
              a.id === cl?.rootId ? -1 : b.id === cl?.rootId ? 1 : 0,
            );
            const out = await inferEdgeRelations({
              sectorSlogan: cl?.slogan ?? clusterId,
              nodes: orderedNodes.map((n) => ({
                id: n.id,
                title: n.title,
                ...(n.note ? { note: n.note } : {}),
                ...(n.sourceExcerpt ? { sourceExcerpt: n.sourceExcerpt } : {}),
              })),
              edges: edges.map((e) => ({
                edgeId: e.id,
                from: e.from,
                to: e.to,
                currentLabel: e.label,
              })),
            });
            const updated = store.updateEdgeLabelsBatch(out.relations);
            return {
              updatedCount: updated.length,
              totalEdges: edges.length,
              usedFallback: out.usedFallback,
              ...(out.fallbackReason ? { fallbackReason: out.fallbackReason } : {}),
            };
          },
          onPersist: (graph, transcripts) => {
            const anchorSid = store.getActiveNodeOrNull()?.sessionId;
            const reqSid =
              anchorSid && !anchorSid.startsWith('sess-')
                ? anchorSid
                : singletonSessionIdRef.current;
            const saveP = saveHostState(reqSid, graph, transcripts);
            inFlightSavePromise = saveP;
            void saveP;
          },
        });
      } else if (singletonHostEl.parentElement !== el) {
        el.appendChild(singletonHostEl);
      }

      singletonOwnerEl = el;
      singletonApp.setSuspended(false);

      const detachWidthSync = sidebarWidthSync.attach(
        el,
        ctx.get?.('sidebarRight') as SidebarRightWidthApiLike | undefined,
      );

      return () => {
        detachWidthSync();
        if (singletonOwnerEl === el) {
          // Defer suspend by 1 frame: if another session claims the singleton in the same commit, zero teardown occurs
          if (typeof win.requestAnimationFrame === 'function') {
            singletonSuspendRafId = win.requestAnimationFrame(() => {
              singletonSuspendRafId = null;
              if (singletonOwnerEl === el && !el.isConnected) {
                singletonOwnerEl = null;
                singletonApp?.setSuspended(true);
              }
            });
          } else {
            singletonOwnerEl = null;
            singletonApp?.setSuspended(true);
          }
        }
      };
    }, []);

    React.useEffect(() => {
      const sid = props.sessionId;
      if (!sid) return;
      singletonSessionIdRef.current = sid;
      activateSessionForHighlights(sid);
      autoOpenedSessionIds.add(sid);
      if (pendingAutoOpenSid === sid) {
        pendingAutoOpenSid = null;
      }
      const existingNode = store.getNodeBySessionId(sid);
      if (existingNode) {
        if (store.getActiveNodeOrNull()?.id !== existingNode.id) {
          store.teleportTo(existingNode.id);
        }
        return;
      }
      if (!hasHydratedOnce) {
        void fetchHostStateDedup(sid, liveTitle).then((res) => {
          if (res) {
            hasHydratedOnce = true;
            if (res.isChildSession) knownChildSessionIds.add(sid);
            store.hydrate(res.snapshot.graph, res.snapshot.transcripts);
          }
        });
      }
    }, [props.sessionId]);

    return React.createElement('div', {
      ref,
      style: { width: '100%', height: '100%', minHeight: 0, display: 'flex' },
    });
  };

  // Requirement 1, 2, 3: Composer bottom-left CORTEX button (right beside permission / workspace pills)
  const ComposerCortexButton = (props: SlotRenderProps) => {
    if (!React) return null;
    const [compact, setCompact] = React.useState(false);
    const [checkedSid, setCheckedSid] = React.useState<string | null>(null);
    const [btnEl, setBtnEl] = React.useState<HTMLButtonElement | null>(null);
    const btnRef = React.useRef<HTMLButtonElement | null>(null);
    const attachBtnRef = React.useRef((el: HTMLButtonElement | null) => {
      btnRef.current = el;
      setBtnEl((prev) => (prev === el ? prev : el));
    });
    const sid = props.sessionId;

    let liveTitle: string | undefined;
    let isSubagentSession = false;
    try {
      liveTitle = props.useSession?.((s) => (typeof s?.title === 'string' ? s.title : undefined));
      isSubagentSession = Boolean(
        props.useSession?.((s) => (s as { subagent?: unknown } | undefined)?.subagent),
      );
    } catch {
      liveTitle = undefined;
    }

    // Track workspace snapshot changes so archival of a root session triggers a fresh host sync
    let wsVersion = '';
    let wsTotal = 0;
    try {
      const wsInfo = props.useWorkspaces?.((snap) => {
        const rec = snap as { workspaces?: readonly { sessionIds?: readonly string[] }[] } | undefined;
        const counts = rec?.workspaces?.map((w) => w.sessionIds?.length ?? 0) ?? [];
        const total = counts.reduce((acc, c) => acc + c, 0);
        return `${counts.join(',')}|${total}`;
      });
      if (typeof wsInfo === 'string' && wsInfo.includes('|')) {
        const [ver, tot] = wsInfo.split('|');
        wsVersion = ver ?? '';
        wsTotal = Number(tot) || 0;
      }
    } catch {
      wsVersion = '';
      wsTotal = 0;
    }

    activeSessionId = sid;
    activeSessionTitle = liveTitle;

    const readComposerSig = () => {
      const n = sid ? store.getNodeBySessionId(sid) : undefined;
      const cl = n ? store.getCluster(n.cluster) : undefined;
      const cnt = cl ? store.getClusterNodes(cl.id).length : 0;
      const picking = sid && pendingRootPickSessionId === sid ? 1 : 0;
      const extChild =
        !n && Boolean(isSubagentSession || (sid && knownChildSessionIds.has(sid))) ? 1 : 0;
      return `${n?.id ?? ''}:${cl?.code ?? ''}:${cl?.signalLost ? 1 : 0}:${cnt}:${picking}:${extChild}`;
    };
    const [, setBtnSig] = React.useState(readComposerSig);

    React.useEffect(() => {
      return subscribeUi(() => {
        const next = readComposerSig();
        setBtnSig((prev) => (prev === next ? prev : next));
      });
    }, [sid]);

    React.useEffect(() => {
      if (!btnEl) return;
      hostDoc = btnEl.ownerDocument;
      ensureCortexStylesInjected(hostDoc);
      return observeComposerCompact(btnEl, setCompact);
    }, [btnEl]);

    React.useEffect(() => {
      if (btnRef.current) {
        hostDoc = btnRef.current.ownerDocument;
        ensureCortexStylesInjected(hostDoc);
      }
      if (!sid) return;
      activateSessionForHighlights(sid);
      closeConfirmPopover();

      const wsChanged = wsVersion !== lastSyncedWsVersion;
      const wsDecreased = wsTotal < lastSyncedWsTotal;
      if (wsChanged) {
        checkedNonCortexSessions.clear();
      }
      const knownNode = store.getNodeBySessionId(sid);

      // Fast zero-HTTP path: graph already hydrated & switching to a known CORTEX node (even right after spawning a new child!)
      // Only force a host re-sync when workspace session count actually decreased (e.g. a root session was archived/deleted).
      if (hasHydratedOnce && (!wsChanged || (knownNode && !wsDecreased))) {
        if (wsChanged) {
          lastSyncedWsVersion = wsVersion;
          lastSyncedWsTotal = wsTotal;
        }
        if (knownNode) {
          if (store.getActiveNodeOrNull()?.id !== knownNode.id) {
            store.teleportTo(knownNode.id);
          }
          return;
        }
        if (checkedNonCortexSessions.has(sid)) {
          setCheckedSid(sid);
          return;
        }
      }

      let cancelled = false;
      void fetchHostStateDedup(sid, liveTitle).then((res) => {
        if (cancelled) return;
        if (res) {
          hasHydratedOnce = true;
          lastSyncedWsVersion = wsVersion;
          lastSyncedWsTotal = wsTotal;
          if (res.isChildSession) {
            knownChildSessionIds.add(sid);
          }
          if (!res.snapshot.graph.nodes.some((n) => n.sessionId === sid)) {
            checkedNonCortexSessions.add(sid);
          }
          const sameTopology = isSameGraphStructure(store.getGraph(), res.snapshot.graph);
          if (!sameTopology) {
            store.hydrate(res.snapshot.graph, res.snapshot.transcripts);
          } else if (knownNode && store.getActiveNodeOrNull()?.id !== knownNode.id) {
            store.teleportTo(knownNode.id);
          }
        }
        setCheckedSid(sid);
      });
      return () => {
        cancelled = true;
      };
    }, [sid, wsVersion]);

    const node = sid ? store.getNodeBySessionId(sid) : undefined;
    const cluster = node ? store.getCluster(node.cluster) : undefined;
    const isCortexified = Boolean(node && cluster);
    const isSignalLost = cluster?.signalLost === true;
    const isPickingRoot = Boolean(sid && pendingRootPickSessionId === sid);
    const isExternalChild =
      !isCortexified && Boolean(isSubagentSession || (sid && knownChildSessionIds.has(sid)));

    // Item 2: Automatically open CORTEX right sidebar whenever entering a CORTEX child session or navigating via CORTEX
    const nodeIsRoot = node?.isRoot;
    React.useEffect(() => {
      if (!sid || !isCortexified) return;
      const shouldAutoOpen = nodeIsRoot === false || pendingAutoOpenSid === sid;
      if (!shouldAutoOpen || autoOpenedSessionIds.has(sid)) return;
      autoOpenedSessionIds.add(sid);
      if (pendingAutoOpenSid === sid) {
        pendingAutoOpenSid = null;
      }
      ensureCortexSidebarOpenForSession(sid);
    }, [sid, isCortexified, nodeIsRoot]);

    // Item 1: Child sessions never create a new sector; wait for session role check before showing create
    if (isExternalChild || (!isCortexified && sid && checkedSid !== sid)) {
      return null;
    }

    const sectorNodeCount = cluster ? store.getClusterNodes(cluster.id).length : 0;

    const btnClass = [
      'cv-composer-btn',
      compact ? 'is-compact' : '',
      isSignalLost ? 'is-lost' : isPickingRoot ? 'is-picking' : isCortexified ? 'is-active' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return React.createElement(
      'button',
      {
        ref: attachBtnRef.current,
        type: 'button',
        className: btnClass,
        title:
          isCortexified && cluster
            ? `打开 CORTEX.CV 光学监视腔 [${cluster.code} ${cluster.shortName} · ${node?.id ?? ''}]`
            : '将当前会话纳入 CORTEX.CV 知识图谱（创建新知识区）',
        onClick: () => {
          if (!sid) return;
          if (isPickingRoot) {
            pendingRootPickSessionId = null;
            removeRootPickBanner();
            syncHighlightManagerState();
            notifyUi();
            return;
          }
          if (isCortexified && node) {
            closeConfirmPopover();
            store.teleportTo(node.id);
            openCortexSidebar();
            return;
          }
          if (btnRef.current) {
            openConfirmCortexifyPopover(btnRef.current, sid, liveTitle);
          }
        },
      },
      React.createElement(
        'svg',
        {
          className: 'cv-composer-glyph',
          viewBox: '0 0 12 12',
          width: 12,
          height: 12,
          fill: 'none',
          'aria-hidden': 'true',
        },
        React.createElement('rect', { x: 4.5, y: 1, width: 3, height: 3, fill: 'currentColor' }),
        React.createElement('path', {
          d: 'M6 4V6.5M2.5 6.5H9.5M2.5 6.5V8.5M9.5 6.5V8.5',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          opacity: 0.6,
        }),
        React.createElement('rect', { x: 1.25, y: 8.5, width: 2.5, height: 2.5, fill: 'currentColor' }),
        React.createElement('rect', { x: 8.25, y: 8.5, width: 2.5, height: 2.5, fill: 'currentColor' }),
      ),
      isCortexified && cluster
        ? React.createElement('span', { className: 'cv-composer-code-pill' }, cluster.code)
        : null,
      React.createElement(
        'span',
        { className: 'cv-composer-full-txt' },
        isPickingRoot
          ? 'LOCK // 点词定根'
          : isCortexified
            ? isSignalLost
              ? 'SIGNAL LOST'
              : 'CORTEX'
            : 'CORTEX',
      ),
      !isPickingRoot && !isSignalLost
        ? React.createElement(
            'span',
            { className: 'cv-composer-sub' },
            isCortexified ? `·${sectorNodeCount}N` : '// 建区',
          )
        : null,
    );
  };

  // Requirement 6: Independent Composer bottom-left Tactical Optical Scanner Switch (per-session state!)
  const ComposerHighlightToggle = (props: SlotRenderProps) => {
    if (!React) return null;
    const sid = props.sessionId;
    const readToggleSig = () =>
      `${isHighlightEnabledForSession(sid) ? 1 : 0}:${isSessionExtracting(sid) ? 1 : 0}`;
    const [, setToggleSig] = React.useState(readToggleSig);
    const [compact, setCompact] = React.useState(false);
    const [btnEl, setBtnEl] = React.useState<HTMLButtonElement | null>(null);
    const attachBtnRef = React.useRef((el: HTMLButtonElement | null) => {
      setBtnEl((prev) => (prev === el ? prev : el));
    });

    React.useEffect(() => {
      if (!btnEl) return;
      ensureCortexStylesInjected(btnEl.ownerDocument);
      return observeComposerCompact(btnEl, setCompact);
    }, [btnEl]);

    React.useEffect(() => {
      return subscribeUi(() => {
        const next = readToggleSig();
        setToggleSig((prev) => (prev === next ? prev : next));
      });
    }, [sid]);

    const on = isHighlightEnabledForSession(sid);
    const busy = on && isSessionExtracting(sid);
    return React.createElement(
      'button',
      {
        ref: attachBtnRef.current,
        type: 'button',
        className: `cv-scan-btn ${on ? 'is-on' : ''} ${busy ? 'is-busy' : ''} ${compact ? 'is-compact' : ''}`,
        title: busy
          ? 'OPTIC_SCAN // 当前会话正在调用宿主 LLM 识别领域概念…（点击关闭）'
          : on
            ? 'OPTIC_SCAN // 当前会话画词已开启（仅作用于本会话；关闭后重开可重识本页）'
            : 'OPTIC_SCAN // 当前会话画词已关闭（仅作用于本会话；点击开启并识别本页）',
        onClick: () => {
          const targetSid = sid ?? activeSessionId;
          const nextOn = !isHighlightEnabledForSession(targetSid);
          if (targetSid) {
            sessionHighlightOverrides.set(targetSid, nextOn);
          }
          syncHighlightManagerState(targetSid);
          if (nextOn) {
            // Turning highlight OFF -> ON rescans ONLY this session
            clearSessionExtractedCacheAndRescan(targetSid);
          }
          notifyUi();
        },
      },
      React.createElement('span', { className: 'cv-scan-lbl' }, t('action.highlight')),
      busy
        ? React.createElement('span', { className: 'cv-scan-spinner', 'aria-hidden': 'true' })
        : React.createElement('i', { className: 'cv-scan-led' }),
      !busy
        ? React.createElement(
            'svg',
            {
              className: 'cv-scan-glyph',
              viewBox: '0 0 12 12',
              width: 12,
              height: 12,
              fill: 'none',
              'aria-hidden': 'true',
            },
            React.createElement('path', {
              d: 'M3.2 2H1.5V10H3.2M8.8 2H10.5V10H8.8',
              stroke: 'currentColor',
              strokeWidth: 1.2,
              opacity: 0.58,
            }),
            React.createElement('rect', { x: 4.5, y: 4.5, width: 3, height: 3, fill: 'currentColor' }),
          )
        : null,
      React.createElement('span', { className: 'cv-scan-state' }, on ? 'ON' : 'OFF'),
    );
  };

  // Requirement 2: Left workspace sidebar root session child-session count badge (re-renders ONLY when THIS row's badge changes!)
  const SidebarSessionChildBadge = (props: SlotRenderProps) => {
    if (!React || !props.sessionId) return null;
    const rowSid = props.sessionId;
    const readSig = () => {
      const info = store.getRootSectorForSession(rowSid);
      if (!info) return '';
      return `${info.cluster.code}:${info.cluster.shortName}:${info.childCount}:${info.cluster.signalLost === true ? 1 : 0}`;
    };
    const [, setRowSig] = React.useState(readSig);
    const badgeRef = React.useRef<HTMLSpanElement | null>(null);

    React.useEffect(() => {
      if (badgeRef.current) {
        ensureCortexStylesInjected(badgeRef.current.ownerDocument);
      }
      return subscribeUi(() => {
        const next = readSig();
        setRowSig((prev) => (prev === next ? prev : next));
      });
    }, [rowSid]);

    const rootInfo = store.getRootSectorForSession(rowSid);
    if (!rootInfo) return null;

    const lost = rootInfo.cluster.signalLost === true;
    const badgeCol = lost ? '#ff6b7d' : '#c8ff00';

    return React.createElement(
      'span',
      {
        ref: badgeRef,
        className: `cv-row-badge ${lost ? 'is-lost' : ''}`,
        title: lost
          ? `CORTEX [${rootInfo.cluster.code}] 信号丢失`
          : `CORTEX [${rootInfo.cluster.code} ${rootInfo.cluster.shortName}] · ${rootInfo.childCount} 个衍生子会话`,
      },
      BranchBadgeIcon ? React.createElement(BranchBadgeIcon, { color: badgeCol }) : null,
      React.createElement('span', null, String(rootInfo.childCount)),
    );
  };

  // Zero-footprint assistant message anchor for DOM concept scanning (instant cache hit, spinner during LLM scan!)
  const AssistantHighlightAnchor = (props: SlotRenderProps) => {
    if (!React) return null;
    const anchorRef = React.useRef<HTMLSpanElement | null>(null);
    const msgId = props.messageId ?? '';
    const sid = props.sessionId;
    const readRescanKey = () =>
      `${extractSettingsRevision}:${sid ? (sessionRescanRevision.get(sid) ?? 0) : 0}`;
    const [rev, setRev] = React.useState(readRescanKey);

    React.useEffect(() => {
      const onRev = () => setRev(readRescanKey());
      settingsListeners.add(onRev);
      return () => {
        settingsListeners.delete(onRev);
      };
    }, [sid]);

    React.useEffect(() => {
      if (sid) activeSessionId = sid;
      const anchor = anchorRef.current;
      if (!anchor || !msgId) return;
      hostDoc = anchor.ownerDocument;
      const win = hostDoc.defaultView as
        | (Window & {
            requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
            cancelIdleCallback?: (id: number) => void;
          })
        | null;
      let cancelled = false;
      let retryTimer: ReturnType<typeof setTimeout> | null = null;
      let idleId: number | null = null;
      let rafId: number | null = null;

      const mergeWithExistingNodes = (
        baseConcepts: readonly ExtractedConcept[],
        replyText: string,
        activeNodeId: string | undefined,
      ): ExtractedConcept[] => {
        const merged: ExtractedConcept[] = [...baseConcepts];
        const seen = new Set(merged.map((c) => c.term));
        for (const node of store.getGraph().nodes) {
          if (node.id === activeNodeId) continue;
          if (!seen.has(node.id) && replyText.includes(node.id)) {
            seen.add(node.id);
            merged.push({ term: node.id, reason: '工作区已存在对应独立节点' });
          }
        }
        return merged;
      };

      const scanAndHighlight = (attempt: number) => {
        if (cancelled) return;
        // Skip scanning if this anchor belongs to a background/inactive session
        if (sid && activeSessionId && sid !== activeSessionId) return;

        const msgEls = findAssistantMessageContainers(anchor);
        const replyText = msgEls
          .map((el) => (el.textContent ?? '').trim())
          .join('\n')
          .trim();

        if (replyText.length < 16) {
          if (attempt < 5) {
            retryTimer = setTimeout(() => scanAndHighlight(attempt + 1), 240);
          }
          return;
        }

        // Stabilize 0T_PENDING child node automatically once a real assistant reply lands in its session
        if (sid && store.markSessionTurnActive(sid)) {
          const snap = store.getSnapshot();
          void saveHostState(sid, snap.graph, snap.transcripts);
        }

        // Do not read disk cache or invoke LLM while this session's highlight switch is OFF
        if (!isHighlightEnabledForSession(sid)) {
          return;
        }

        const active = store.getActiveNodeOrNull();
        const cacheKey = `${sid ?? ''}:${msgId}`;

        // Fast-path: if this message is already in the memory mirror, apply immediately (0ms, zero LLM call!)
        const cached = extractedCache.get(cacheKey);
        if (cached) {
          const merged = mergeWithExistingNodes(cached.concepts, replyText, active?.id);
          domHighlightManager.registerMessage(msgId, msgEls, merged, sid);
          return;
        }

        // Hydrate this session's disk shard (~/.dsh/cortex-cv/cache/concepts/<sid>.json) once before considering LLM extraction
        if (sid && !loadedConceptSessions.has(sid)) {
          const existingHits = mergeWithExistingNodes([], replyText, active?.id);
          if (existingHits.length > 0) {
            domHighlightManager.registerMessage(msgId, msgEls, existingHits, sid);
          }
          void ensureSessionConceptCacheLoaded(sid).then(() => {
            if (!cancelled) {
              scanAndHighlight(0);
            }
          });
          return;
        }

        // Step 1 (0ms, zero-noise): immediately highlight ONLY verbatim existing workspace nodes for instant teleport
        const existingHits = mergeWithExistingNodes([], replyText, active?.id);
        if (existingHits.length > 0) {
          domHighlightManager.registerMessage(msgId, msgEls, existingHits, sid);
        }

        // If an extraction for this message is already in flight (e.g. user switched away and back),
        // attach directly to its promise so this remounted anchor paints the results as soon as it resolves!
        const existingPromise = inFlightExtractPromises.get(cacheKey);
        if (existingPromise) {
          void existingPromise.then((concepts) => {
            if (cancelled) return;
            const liveEls = findAssistantMessageContainers(anchor);
            const liveText = liveEls
              .map((el) => (el.textContent ?? '').trim())
              .join('\n')
              .trim();
            const merged = mergeWithExistingNodes(
              concepts,
              liveText || replyText,
              store.getActiveNodeOrNull()?.id,
            );
            domHighlightManager.registerMessage(msgId, liveEls.length > 0 ? liveEls : msgEls, merged, sid);
          });
          return;
        }

        const cluster = active ? store.getCluster(active.cluster) : undefined;
        const existingNodeIds = store.getGraph().nodes.map((n) => n.id);
        const currentTitle = active?.title ?? activeSessionTitle ?? '当前会话';

        beginSessionExtract(sid);
        // Step 2: Serialized semantic extraction via configured host LLM.
        // Never abort mid-flight if the user briefly switches tabs — let it finish & cache so switching back is instant!
        const extractPromise = enqueueHostExtract(async () => {
          try {
            const concepts = await extractConceptsViaHostOrLocal({
              ...(sid ? { sessionId: sid } : {}),
              nodeId: active?.id ?? 'unassigned',
              currentNodeTitle: currentTitle,
              ...(cluster?.slogan ? { sectorSlogan: cluster.slogan } : {}),
              existingNodeIds,
              messageId: msgId,
              assistantReply: replyText,
            });
            saveExtractedCache(cacheKey, concepts, sid);
            return concepts;
          } finally {
            inFlightExtractPromises.delete(cacheKey);
            endSessionExtract(sid);
          }
        });
        inFlightExtractPromises.set(cacheKey, extractPromise);

        void extractPromise.then((concepts) => {
          if (cancelled) return;
          const liveEls = findAssistantMessageContainers(anchor);
          const liveText = liveEls
            .map((el) => (el.textContent ?? '').trim())
            .join('\n')
            .trim();
          const merged = mergeWithExistingNodes(
            concepts,
            liveText || replyText,
            store.getActiveNodeOrNull()?.id,
          );
          domHighlightManager.registerMessage(msgId, liveEls.length > 0 ? liveEls : msgEls, merged, sid);
        });
      };

      const unregisterWaker = registerSessionAnchorWaker(sid, () => {
        if (!cancelled) {
          scanAndHighlight(0);
        }
      });

      // Fast-path immediate restore if already cached in localStorage; otherwise defer past switch paint window
      const immediateCacheKey = `${sid ?? ''}:${msgId}`;
      if (extractedCache.has(immediateCacheKey)) {
        if (typeof win?.requestAnimationFrame === 'function') {
          rafId = win.requestAnimationFrame(() => {
            rafId = null;
            scanAndHighlight(0);
          });
        } else {
          scanAndHighlight(0);
        }
      } else if (typeof win?.requestIdleCallback === 'function') {
        idleId = win.requestIdleCallback(() => {
          idleId = null;
          scanAndHighlight(0);
        }, { timeout: 220 });
      } else {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          scanAndHighlight(0);
        }, 100);
      }

      return () => {
        cancelled = true;
        unregisterWaker();
        if (idleId !== null) win?.cancelIdleCallback?.(idleId);
        if (rafId !== null) win?.cancelAnimationFrame?.(rafId);
        if (retryTimer !== null) clearTimeout(retryTimer);
        domHighlightManager.unregisterMessage(msgId);
      };
    }, [msgId, sid, rev]);

    return React.createElement('span', {
      ref: anchorRef,
      'data-cortex-action-anchor': '1',
      style: { display: 'none' },
    });
  };

  // Selection action pill component (respects per-session highlight toggle & root-pick mode)
  const SelectionBranchButton = (props: SlotRenderProps) => {
    if (!React) return null;
    const sid = props.sessionId ?? activeSessionId;
    const readSelKey = () =>
      `${isHighlightEnabledForSession(sid) ? 1 : 0}:${sid && pendingRootPickSessionId === sid ? 1 : 0}`;
    const [, setSelKey] = React.useState(readSelKey);

    React.useEffect(() => {
      return subscribeUi(() => {
        const next = readSelKey();
        setSelKey((prev) => (prev === next ? prev : next));
      });
    }, [sid]);
    const isPickingRoot = Boolean(sid && pendingRootPickSessionId === sid);
    if (!isHighlightEnabledForSession(sid) && !isPickingRoot) return null;

    return React.createElement(
      'button',
      {
        type: 'button',
        onClick: () => {
          const raw = props.readText?.()?.trim() ?? '';
          let excerpt = raw.slice(0, 220);
          try {
            const sel = hostDoc?.defaultView?.getSelection?.();
            if (sel && sel.rangeCount > 0) {
              const anchor = sel.getRangeAt(0).startContainer;
              const anchorEl = anchor.nodeType === 1 ? (anchor as HTMLElement) : anchor.parentElement;
              const blockEl = anchorEl?.closest?.('li, p, blockquote, td, dd, div') as HTMLElement | null;
              const blockText = (blockEl?.textContent ?? '').replace(/\s+/g, ' ').trim();
              if (blockText.length > raw.length) {
                const idx = blockText.indexOf(raw);
                if (idx >= 0) {
                  const s = Math.max(0, idx - 80);
                  const e = Math.min(blockText.length, idx + raw.length + 120);
                  excerpt = `${s > 0 ? '…' : ''}${blockText.slice(s, e)}${e < blockText.length ? '…' : ''}`;
                } else {
                  excerpt = blockText.slice(0, 220);
                }
              }
            }
          } catch {
            // Fall back to selected text
          }
          props.clearSelection?.();
          props.dismiss?.();
          if (raw.length < 2) return;
          const term = raw.length > 10 ? raw.slice(0, 10) : raw;
          void handleTermAction(term, '划词分化', excerpt, sid);
        },
        style: {
          border: 'none',
          borderLeft: '1px solid #2e333d',
          background: '#0c1116',
          color: '#c8ff00',
          fontSize: '11px',
          fontWeight: 800,
          padding: '4px 10px',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        },
      },
      isPickingRoot ? t('action.selectionRoot') : t('action.selectionBranch'),
    );
  };

  const handleSelectionAddNote = (selectedText: string, sourceSessionId?: string) => {
    const cleaned = selectedText.replace(/\r\n/g, '\n').trim();
    if (!cleaned) return;
    const targetSid = sourceSessionId ?? activeSessionId;
    const targetNode =
      (targetSid ? store.getNodeBySessionId(targetSid) : undefined) ??
      store.getActiveNodeOrNull();
    if (!targetNode) return;

    const updated = store.appendNodeNote(targetNode.id, cleaned);
    if (!updated) return;

    if (singletonApp) {
      if (store.getActiveNodeOrNull()?.id !== targetNode.id) {
        store.teleportTo(targetNode.id);
      }
      singletonApp.revealActiveNodeNote(`NOTE_ADDED // 已添加笔记到【${targetNode.id}】`);
    } else {
      // Sidebar not yet mounted: persist directly to host so the note is safely written to disk
      const reqSid =
        targetNode.sessionId && !targetNode.sessionId.startsWith('sess-')
          ? targetNode.sessionId
          : targetSid;
      const saveP = saveHostState(reqSid, store.getGraphSnapshot());
      inFlightSavePromise = saveP;
      void saveP;
    }
    notifyUi();
  };

  const SelectionNoteButton = (props: SlotRenderProps) => {
    if (!React) return null;
    const sid = props.sessionId ?? activeSessionId;
    const readNoteKey = () => {
      const node = sid ? store.getNodeBySessionId(sid) : undefined;
      const cl = node ? store.getCluster(node.cluster) : undefined;
      const picking = Boolean(sid && pendingRootPickSessionId === sid);
      return `${node && !cl?.signalLost ? node.id : ''}:${picking ? 1 : 0}`;
    };
    const [, setNoteKey] = React.useState(readNoteKey);

    React.useEffect(() => {
      const unsubUi = subscribeUi(() => {
        const next = readNoteKey();
        setNoteKey((prev) => (prev === next ? prev : next));
      });
      const unsubStore = store.subscribe(() => {
        const next = readNoteKey();
        setNoteKey((prev) => (prev === next ? prev : next));
      });
      return () => {
        unsubUi();
        unsubStore();
      };
    }, [sid]);

    const isPickingRoot = Boolean(sid && pendingRootPickSessionId === sid);
    const node = sid ? store.getNodeBySessionId(sid) : undefined;
    const cl = node ? store.getCluster(node.cluster) : undefined;
    if (!node || cl?.signalLost || isPickingRoot) return null;

    return React.createElement(
      'button',
      {
        type: 'button',
        onClick: () => {
          const raw = props.readText?.()?.trim() ?? '';
          props.clearSelection?.();
          props.dismiss?.();
          if (raw.length < 1) return;
          handleSelectionAddNote(raw, sid);
        },
        style: {
          border: 'none',
          borderLeft: '1px solid #2e333d',
          background: '#0c1116',
          color: '#2ce6a8',
          fontSize: '11px',
          fontWeight: 800,
          padding: '4px 10px',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        },
      },
      t('action.selectionNote'),
    );
  };

  const SIDEBAR_TAB_ID = 'dsh-cortex-cv';
  const SIDEBAR_TAB_KIND = 'dsh-cortex-cv';

  const registerSidebar = (hostCtx: DshClientContextLike): (() => void) | undefined => {
    const tabs = hostCtx.get?.('sidebarRightTabs') as SidebarRightTabsLike | undefined;
    if (!tabs || typeof tabs.register !== 'function') return undefined;

    const disposers: (() => void)[] = [];
    const pushDisposer = (fn: unknown) => {
      if (typeof fn === 'function') disposers.push(fn as () => void);
    };

    try {
      pushDisposer(
        tabs.register({
          id: SIDEBAR_TAB_ID,
          kind: SIDEBAR_TAB_KIND,
          priority: 'extension',
          keepMounted: false,
          title: () => t('panel.tab'),
          guide: [
            {
              id: 'cortex-cv-guide',
              order: 1,
              title: () => t('panel.tab'),
              description: () => t('sidebar.guideDescription'),
              icon: CortexIcon,
            },
          ],
        }),
      );

      pushDisposer(
        hostCtx.slots?.inject?.('sidebar.right.pane.tab', () =>
          hostCtx.slots?.register?.(
            {
              name: 'sidebar.right.pane.tab',
              key: SIDEBAR_TAB_ID,
              locale: 'dsh-cortex-cv',
            },
            (props) =>
              React
                ? React.createElement(SidebarMountComponent, {
                    sessionId: props?.sessionId,
                    useSession: props?.useSession,
                  })
                : null,
          ),
        ),
      );

      pushDisposer(
        hostCtx.slots?.inject?.('sidebar.right.pane.tab.title', () =>
          hostCtx.slots?.register?.(
            {
              name: 'sidebar.right.pane.tab.title',
              key: SIDEBAR_TAB_ID,
            },
            () => {
              if (!React) return null;
              return React.createElement(
                'span',
                { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
                CortexIcon ? React.createElement(CortexIcon, null) : null,
                React.createElement('span', null, t('panel.tab')),
              );
            },
          ),
        ),
      );
    } catch {
      for (const d of [...disposers].reverse()) {
        try {
          d();
        } catch {
          // ignore
        }
      }
      return undefined;
    }

    return () => {
      for (const d of [...disposers].reverse()) {
        try {
          d();
        } catch {
          // ignore
        }
      }
    };
  };

  let sidebarDispose: (() => void) | undefined;
  try {
    sidebarDispose = registerSidebar(ctx);
    ctx.inject?.(['sidebarRightTabs'], (readyCtx) => {
      try {
        sidebarDispose?.();
        sidebarDispose = registerSidebar(readyCtx);
      } catch (err) {
        console.error('[dsh-cortex-cv] sidebarRightTabs inject failed:', err);
      }
    });
  } catch (err) {
    console.error('[dsh-cortex-cv] registerSidebar failed:', err);
  }

  const safeSlotDisposers: (() => void)[] = [];
  const safeInjectSlot = (
    slotName: string,
    registerFn: () => (() => void) | readonly ((() => void) | void)[] | void,
  ): void => {
    try {
      const dispose = ctx.slots?.inject?.(slotName, () => {
        try {
          const res = registerFn();
          if (Array.isArray(res)) {
            const valid = res.filter((d): d is () => void => typeof d === 'function');
            return () => {
              for (const d of [...valid].reverse()) {
                try {
                  d();
                } catch {
                  // ignore
                }
              }
            };
          }
          return typeof res === 'function' ? res : () => {};
        } catch (err) {
          console.error(`[dsh-cortex-cv] slot register failed (${slotName}):`, err);
          return () => {};
        }
      });
      if (typeof dispose === 'function') safeSlotDisposers.push(dispose);
    } catch (err) {
      console.error(`[dsh-cortex-cv] slot inject failed (${slotName}):`, err);
    }
  };

  // Requirement 1, 2, 3, 6: Composer bottom-left CORTEX button + independent Highlight toggle
  safeInjectSlot('conversation.input.left', () => [
    ctx.slots?.register?.(
      {
        name: 'conversation.input.left',
        id: 'cortex-cv-graph-btn',
        order: 110,
        locale: 'dsh-cortex-cv',
      },
      (props) =>
        React
          ? React.createElement(ComposerCortexButton, {
              sessionId: props?.sessionId,
              useSession: props?.useSession,
              useWorkspaces: props?.useWorkspaces,
            })
          : null,
    ),
    ctx.slots?.register?.(
      {
        name: 'conversation.input.left',
        id: 'cortex-cv-highlight-toggle',
        order: 120,
        locale: 'dsh-cortex-cv',
      },
      (props) =>
        React ? React.createElement(ComposerHighlightToggle, { sessionId: props?.sessionId }) : null,
    ),
  ]);

  // Requirement 2: Left workspace sidebar root session child-session count badge
  safeInjectSlot('sidebar.session.row.trailing', () =>
    ctx.slots?.register?.(
      {
        name: 'sidebar.session.row.trailing',
        id: 'cortex-cv-session-badge',
        order: 20,
        locale: 'dsh-cortex-cv',
      },
      (props) =>
        React
          ? React.createElement(SidebarSessionChildBadge, { sessionId: props?.sessionId })
          : null,
    ),
  );

  // Native DSH floating selection pill action right next to "Quote text"
  safeInjectSlot('conversation.chat.selection-actions', () =>
    ctx.slots?.register?.(
      {
        name: 'conversation.chat.selection-actions',
        id: 'cortex-cv-selection-branch',
        order: 20,
        locale: 'dsh-cortex-cv',
      },
      (props) =>
        React
          ? React.createElement(SelectionBranchButton, {
              sessionId: props?.sessionId,
              readText: props?.readText,
              clearSelection: props?.clearSelection,
              dismiss: props?.dismiss,
            })
          : null,
    ),
  );

  // Native DSH floating selection pill action: append highlighted text as a node note
  safeInjectSlot('conversation.chat.selection-actions', () =>
    ctx.slots?.register?.(
      {
        name: 'conversation.chat.selection-actions',
        id: 'cortex-cv-selection-note',
        order: 21,
        locale: 'dsh-cortex-cv',
      },
      (props) =>
        React
          ? React.createElement(SelectionNoteButton, {
              sessionId: props?.sessionId,
              readText: props?.readText,
              clearSelection: props?.clearSelection,
              dismiss: props?.dismiss,
            })
          : null,
    ),
  );

  // DSH Native Settings Section: CORTEX.CV (choose host LLM for semantic concept extraction)
  const CortexSettingsIcon = (props: SlotRenderProps) => {
    if (!React) return null;
    const sz = typeof props.size === 'number' && props.size > 0 ? props.size : 16;
    return React.createElement(
      'svg',
      {
        width: sz,
        height: sz,
        viewBox: '0 0 18 18',
        fill: 'none',
        'aria-hidden': 'true',
      },
      React.createElement('circle', {
        cx: 9,
        cy: 4.5,
        r: 2.2,
        stroke: 'currentColor',
        strokeWidth: 1.5,
      }),
      React.createElement('circle', {
        cx: 4.2,
        cy: 13.2,
        r: 2.1,
        stroke: 'currentColor',
        strokeWidth: 1.5,
      }),
      React.createElement('circle', {
        cx: 13.8,
        cy: 13.2,
        r: 2.1,
        stroke: 'currentColor',
        strokeWidth: 1.5,
      }),
      React.createElement('path', {
        d: 'M7.8 6.4L5.2 11.3M10.2 6.4L12.8 11.3M6.4 13.2H11.6',
        stroke: 'currentColor',
        strokeWidth: 1.35,
        strokeLinecap: 'round',
      }),
    );
  };

  const CortexSettingsSection = () => {
    if (!React) return null;
    const rootRef = React.useRef<HTMLDivElement | null>(null);
    const [loading, setLoading] = React.useState(true);
    const [saving, setSaving] = React.useState(false);
    const [testing, setTesting] = React.useState(false);
    const [settings, setSettings] = React.useState<CortexSettings>({ ...DEFAULT_CORTEX_SETTINGS });
    const [catalog, setCatalog] = React.useState<HostModelCatalog>({ groups: [] });
    const [effective, setEffective] = React.useState<HostSettingsPayload['effectiveSelection']>({
      mode: 'follow-default',
    });
    const [notice, setNotice] = React.useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(
      null,
    );
    const [testResult, setTestResult] = React.useState<HostExtractTestPayload | null>(null);

    const loadAll = async () => {
      setLoading(true);
      setNotice(null);
      const data = await fetchHostSettings();
      if (data) {
        setSettings(data.settings);
        setCatalog(data.catalog);
        setEffective(data.effectiveSelection);
      } else {
        setNotice({ kind: 'err', text: '无法从 DSH 宿主加载 CORTEX 配置与模型目录' });
      }
      setLoading(false);
    };

    React.useEffect(() => {
      if (rootRef.current) {
        ensureCortexStylesInjected(rootRef.current.ownerDocument);
      }
      void loadAll();
    }, []);

    const selectedModelValue =
      settings.extractProvider && settings.extractModel
        ? `${settings.extractProvider}::${settings.extractModel}`
        : '';

    const selectedModelMeta = (() => {
      if (!settings.extractProvider || !settings.extractModel) return undefined;
      const g = catalog.groups.find((gr) => gr.id === settings.extractProvider);
      return g?.models.find((m) => m.id === settings.extractModel);
    })();

    const handleModeChange = (mode: ExtractLlmMode) => {
      setNotice(null);
      setSettings((prev) => {
        if (mode !== 'custom') {
          return { ...prev, extractLlmMode: mode };
        }
        if (prev.extractProvider && prev.extractModel) {
          return { ...prev, extractLlmMode: 'custom' };
        }
        const firstGroup = catalog.groups[0];
        const firstModel = firstGroup?.models[0];
        const defProvider = catalog.defaultProvider ?? firstGroup?.id;
        const defModel = catalog.defaultModel ?? firstModel?.id;
        return {
          ...prev,
          extractLlmMode: 'custom',
          ...(defProvider ? { extractProvider: defProvider } : {}),
          ...(defModel ? { extractModel: defModel } : {}),
        };
      });
    };

    const handleModelSelect = (encoded: string) => {
      setNotice(null);
      const sep = encoded.indexOf('::');
      if (sep <= 0) return;
      const provider = encoded.slice(0, sep);
      const model = encoded.slice(sep + 2);
      setSettings((prev) => {
        const next: CortexSettings = {
          version: 1,
          extractLlmMode: 'custom',
          extractProvider: provider,
          extractModel: model,
          maxConceptsPerMessage: prev.maxConceptsPerMessage,
          strictDomainFilter: prev.strictDomainFilter,
        };
        return next;
      });
    };

    const buildNormalizedDraft = (): CortexSettings => {
      const base: CortexSettings = {
        version: 1,
        extractLlmMode: settings.extractLlmMode,
        maxConceptsPerMessage: settings.maxConceptsPerMessage,
        strictDomainFilter: settings.strictDomainFilter,
        ...(settings.extractLlmMode === 'custom' && settings.extractProvider
          ? { extractProvider: settings.extractProvider }
          : {}),
        ...(settings.extractLlmMode === 'custom' && settings.extractModel
          ? { extractModel: settings.extractModel }
          : {}),
        ...(settings.extractLlmMode !== 'offline' && settings.extractReasoningEffort
          ? { extractReasoningEffort: settings.extractReasoningEffort }
          : {}),
      };
      return base;
    };

    const handleSave = async () => {
      if (
        settings.extractLlmMode === 'custom' &&
        (!settings.extractProvider || !settings.extractModel)
      ) {
        setNotice({ kind: 'warn', text: '请先在下方选择一个宿主模型，或切换为跟随默认模型' });
        return;
      }
      setSaving(true);
      setNotice(null);
      const draft = buildNormalizedDraft();
      const saved = await saveHostSettings(draft);
      setSaving(false);
      if (saved) {
        setSettings(saved.settings);
        setEffective(saved.effectiveSelection);
        setNotice({
          kind: 'ok',
          text: '配置已保存并生效（已有页面的识词缓存已保留；如需重识历史页面，请点击「清除缓存」）。',
        });
      } else {
        setNotice({ kind: 'err', text: '保存失败，请检查宿主连接后重试。' });
      }
    };

    const handleClearCache = async () => {
      setNotice(null);
      const res = await clearAllExtractedCacheAndRescan();
      setNotice({
        kind: 'ok',
        text:
          res.clearedSessions > 0 || res.clearedMessages > 0
            ? `已清除全部识词缓存（${res.clearedSessions} 个会话 · ${res.clearedMessages} 条消息），当前页面将按最新配置重新识别。`
            : '当前没有已保存的识词缓存。',
      });
    };

    const handleTest = async () => {
      setTesting(true);
      setNotice(null);
      setTestResult(null);
      const draft = buildNormalizedDraft();
      const res = await testHostExtractLlm(draft);
      setTesting(false);
      if (res) {
        setTestResult(res);
      } else {
        setNotice({ kind: 'err', text: '测试请求失败，宿主接口未响应。' });
      }
    };

    const effectiveLabel =
      effective.mode === 'offline'
        ? 'OFFLINE // 本地 Intl.Segmenter'
        : effective.provider && effective.model
          ? `${effective.mode === 'custom' ? 'CUSTOM' : 'DEFAULT'} // ${effective.provider} / ${effective.model}`
          : 'UNCONFIGURED // 未检测到默认宿主模型';

    return React.createElement(
      'div',
      { ref: rootRef, className: 'cv-set-root' },
      React.createElement(
        'div',
        { className: 'cv-set-header' },
        React.createElement(
          'div',
          null,
          React.createElement('h2', { className: 'cv-set-title' }, 'CORTEX.CV 语义概念提取'),
          React.createElement(
            'p',
            { className: 'cv-set-sub' },
            '配置对话正文自动识词（红/青下划线高亮）所使用的 DSH 宿主 LLM 与过滤策略，推荐选用低延迟快模型。',
          ),
        ),
        React.createElement('span', { className: 'cv-set-badge' }, effectiveLabel),
      ),

      React.createElement(
        'div',
        { className: 'cv-set-card' },
        React.createElement(
          'div',
          { className: 'cv-set-card-head' },
          React.createElement('span', { className: 'cv-set-card-title' }, '语义提取引擎'),
          React.createElement(
            'button',
            {
              type: 'button',
              className: 'cv-set-btn',
              disabled: loading,
              onClick: () => void loadAll(),
            },
            loading ? '加载中…' : '刷新宿主模型列表',
          ),
        ),
        React.createElement(
          'div',
          { className: 'cv-set-modes' },
          React.createElement(
            'button',
            {
              type: 'button',
              className: `cv-set-mode-btn ${settings.extractLlmMode === 'follow-default' ? 'is-active' : ''}`,
              onClick: () => handleModeChange('follow-default'),
            },
            React.createElement('span', { className: 'cv-set-mode-name' }, '跟随 DSH 默认模型'),
            React.createElement(
              'span',
              { className: 'cv-set-mode-desc' },
              catalog.defaultProvider && catalog.defaultModel
                ? `当前：${catalog.defaultProvider} / ${catalog.defaultModel}`
                : '自动使用 DSH 全局默认模型',
            ),
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              className: `cv-set-mode-btn ${settings.extractLlmMode === 'custom' ? 'is-active' : ''}`,
              onClick: () => handleModeChange('custom'),
            },
            React.createElement('span', { className: 'cv-set-mode-name' }, '指定宿主 LLM'),
            React.createElement(
              'span',
              { className: 'cv-set-mode-desc' },
              '从已配置的宿主模型目录单独指定一个快模型用于识词',
            ),
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              className: `cv-set-mode-btn ${settings.extractLlmMode === 'offline' ? 'is-active' : ''}`,
              onClick: () => handleModeChange('offline'),
            },
            React.createElement('span', { className: 'cv-set-mode-name' }, '仅本地离线分词'),
            React.createElement(
              'span',
              { className: 'cv-set-mode-desc' },
              '使用 Intl.Segmenter + 名词守门器，零 Token 消耗',
            ),
          ),
        ),

        settings.extractLlmMode === 'custom'
          ? React.createElement(
              'div',
              { className: 'cv-set-row' },
              React.createElement(
                'div',
                { className: 'cv-set-field' },
                React.createElement('label', { className: 'cv-set-label' }, '宿主 LLM 模型'),
                React.createElement(
                  'select',
                  {
                    className: 'cv-set-select',
                    value: selectedModelValue,
                    disabled: loading || catalog.groups.length === 0,
                    onChange: (ev: Event) => {
                      const v = (ev.target as HTMLSelectElement | null)?.value ?? '';
                      handleModelSelect(v);
                    },
                  },
                  catalog.groups.length === 0
                    ? React.createElement(
                        'option',
                        { value: '' },
                        '未检测到可用宿主模型（请先在「模型」设置中配置）',
                      )
                    : [
                        React.createElement(
                          'option',
                          { key: '__empty__', value: '' },
                          '请选择宿主 Provider / 模型…',
                        ),
                        ...catalog.groups.map((g) =>
                          React.createElement(
                            'optgroup',
                            { key: g.id, label: `${g.name} (${g.id})` },
                            g.models.map((m) =>
                              React.createElement(
                                'option',
                                { key: `${g.id}::${m.id}`, value: `${g.id}::${m.id}` },
                                `${m.name} (${m.id})`,
                              ),
                            ),
                          ),
                        ),
                      ],
                ),
              ),
              selectedModelMeta?.reasoningEfforts && selectedModelMeta.reasoningEfforts.length > 0
                ? React.createElement(
                    'div',
                    { className: 'cv-set-field', style: { maxWidth: '180px' } },
                    React.createElement(
                      'label',
                      { className: 'cv-set-label' },
                      '思考档位（可选）',
                    ),
                    React.createElement(
                      'select',
                      {
                        className: 'cv-set-select',
                        value: settings.extractReasoningEffort ?? '',
                        onChange: (ev: Event) => {
                          const v = (ev.target as HTMLSelectElement | null)?.value ?? '';
                          setSettings((prev) => {
                            const next: CortexSettings = {
                              version: 1,
                              extractLlmMode: prev.extractLlmMode,
                              ...(prev.extractProvider ? { extractProvider: prev.extractProvider } : {}),
                              ...(prev.extractModel ? { extractModel: prev.extractModel } : {}),
                              ...(v ? { extractReasoningEffort: v } : {}),
                              maxConceptsPerMessage: prev.maxConceptsPerMessage,
                              strictDomainFilter: prev.strictDomainFilter,
                            };
                            return next;
                          });
                        },
                      },
                      React.createElement('option', { value: '' }, '模型默认'),
                      ...selectedModelMeta.reasoningEfforts.map((eff) =>
                        React.createElement('option', { key: eff, value: eff }, eff),
                      ),
                    ),
                  )
                : null,
            )
          : null,
      ),

      React.createElement(
        'div',
        { className: 'cv-set-card' },
        React.createElement(
          'div',
          { className: 'cv-set-card-head' },
          React.createElement('span', { className: 'cv-set-card-title' }, '精准度与过滤策略'),
        ),
        React.createElement(
          'div',
          { className: 'cv-set-row' },
          React.createElement(
            'label',
            { className: 'cv-set-toggle' },
            React.createElement('input', {
              type: 'checkbox',
              checked: settings.strictDomainFilter,
              onChange: (ev: Event) => {
                const checked = Boolean((ev.target as HTMLInputElement | null)?.checked);
                setSettings((prev) => ({ ...prev, strictDomainFilter: checked }));
              },
            }),
            React.createElement(
              'span',
              null,
              '启用严格名词守门器（拦截动宾短句、流程标题、泛化虚词与代码变量）',
            ),
          ),
          React.createElement(
            'div',
            { className: 'cv-set-field', style: { maxWidth: '170px', minWidth: '150px' } },
            React.createElement('label', { className: 'cv-set-label' }, '单条回复最大提取词数'),
            React.createElement(
              'select',
              {
                className: 'cv-set-select',
                value: String(settings.maxConceptsPerMessage),
                onChange: (ev: Event) => {
                  const n = Number((ev.target as HTMLSelectElement | null)?.value ?? 6);
                  setSettings((prev) => ({
                    ...prev,
                    maxConceptsPerMessage: Math.max(3, Math.min(8, Number.isFinite(n) ? n : 6)),
                  }));
                },
              },
              ...[3, 4, 5, 6, 7, 8].map((n) =>
                React.createElement('option', { key: String(n), value: String(n) }, `${n} 个`),
              ),
            ),
          ),
        ),
      ),

      React.createElement(
        'div',
        { className: 'cv-set-actions' },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'cv-set-btn primary',
            disabled: saving || loading,
            onClick: () => void handleSave(),
          },
          saving ? '保存中…' : '保存',
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'cv-set-btn',
            disabled: loading,
            onClick: () => void handleClearCache(),
          },
          '清除缓存',
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'cv-set-btn',
            disabled: testing || loading,
            onClick: () => void handleTest(),
          },
          testing ? '正在实测…' : '测试当前模型识词',
        ),
      ),

      notice
        ? React.createElement(
            'div',
            { className: `cv-set-status ${notice.kind}` },
            React.createElement('span', null, notice.text),
          )
        : null,

      testResult
        ? React.createElement(
            'div',
            { className: `cv-set-status ${testResult.ok ? 'ok' : 'warn'}` },
            React.createElement(
              'span',
              null,
              testResult.mode === 'offline'
                ? `离线分词测试通过 · 耗时 ${testResult.latencyMs}ms · 命中 ${testResult.concepts.length} 个领域概念`
                : testResult.ok
                  ? `宿主 LLM 语义提取成功 (${testResult.provider}/${testResult.model}) · 耗时 ${testResult.latencyMs}ms · 命中 ${testResult.concepts.length} 个领域概念`
                  : `宿主 LLM 未命中（${testResult.error ?? '已降级离线分词'}）· 耗时 ${testResult.latencyMs}ms`,
            ),
            React.createElement(
              'div',
              { className: 'cv-set-chips' },
              testResult.concepts.length > 0
                ? testResult.concepts.map((c) =>
                    React.createElement(
                      'span',
                      { key: c.term, className: 'cv-set-chip', title: c.reason },
                      `${c.term} · ${c.reason}`,
                    ),
                  )
                : React.createElement('span', { className: 'cv-set-label' }, '（返回空数组：无高价值领域概念）'),
            ),
          )
        : null,
    );
  };

  // Register native DSH Settings page & navigation icon for CORTEX.CV
  safeInjectSlot('settings.section', () =>
    ctx.slots?.register?.(
      {
        name: 'settings.section',
        id: 'cortex-cv',
        order: 28,
        label: () => 'CORTEX.CV',
        locale: 'dsh-cortex-cv',
      },
      () => (React ? React.createElement(CortexSettingsSection, null) : null),
    ),
  );

  safeInjectSlot('settings.section.icon', () =>
    ctx.slots?.register?.(
      {
        name: 'settings.section.icon',
        id: 'cortex-cv',
        order: 28,
        locale: 'dsh-cortex-cv',
      },
      (props) =>
        React
          ? React.createElement(CortexSettingsIcon, {
              size: props?.size,
              active: props?.active,
            })
          : null,
    ),
  );

  // Silent assistant message anchor for DOM concept scanning (no visible button clutter!)
  safeInjectSlot('conversation.chat.assistant-actions', () =>
    ctx.slots?.register?.(
      {
        name: 'conversation.chat.assistant-actions',
        id: 'cortex-cv-highlight-anchor',
        order: 95,
        locale: 'dsh-cortex-cv',
      },
      (props) =>
        React
          ? React.createElement(AssistantHighlightAnchor, {
              sessionId: props?.sessionId,
              messageId: props?.messageId,
            })
          : null,
    ),
  );

  ctx.effect?.(() => () => {
    unsubscribeStoreNotify();
    if (singletonSuspendRafId !== null && singletonDoc?.defaultView?.cancelAnimationFrame) {
      singletonDoc.defaultView.cancelAnimationFrame(singletonSuspendRafId);
      singletonSuspendRafId = null;
    }
    singletonApp?.destroy();
    singletonApp = null;
    singletonHostEl?.remove();
    singletonHostEl = null;
    singletonOwnerEl = null;
    singletonDoc = null;
    closeConfirmPopover();
    removeRootPickBanner();
    domHighlightManager.destroy();
    sidebarDispose?.();
    for (const d of [...safeSlotDisposers].reverse()) {
      try {
        d();
      } catch {
        // ignore
      }
    }
    if (typeof disposeLocale === 'function') disposeLocale();
  }, 'dsh-cortex-cv: lifecycle');
}
