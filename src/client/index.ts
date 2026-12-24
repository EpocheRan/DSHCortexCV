import {
  assertValidExtractedConcepts,
  assertValidHostGraphSnapshot,
  type ExtractedConcept,
  type HostGraphSnapshot,
} from '../contracts/bridge.schema.js';
import type { SessionTranscript, WorkspaceGraph } from '../contracts/graph.schema.js';
import { createBlankWorkspace } from '../core/seed.js';
import { CortexStore, extractKnowledgeNodeName } from '../core/store.js';
import { runConceptExtractPrompt } from '../host/prompt-pipeline.js';
import { ConceptBranchController } from '../ui/concept-engine.js';
import { CortexApp } from '../ui/cortex-app.js';
import {
  DomConceptHighlightManager,
  findAssistantMessageContainers,
} from '../ui/dom-concept-overlay.js';

const CORTEX_API_ROUTE = '/api/cortex-cv';

interface SlotRenderProps {
  readonly sessionId?: string;
  readonly messageId?: string;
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
  },
  en: {
    'panel.tab': 'CORTEX.CV',
    'sidebar.guideDescription': 'Graph-based conversation optical topology monitor with isolated branching and macro array.',
    'action.branch': 'CORTEX Graph',
    'action.highlight': 'Highlight',
    'action.selectionBranch': '+ Branch Node ↗',
    'action.selectionRoot': '+ Set as ORIGIN Root',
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

async function fetchHostState(
  sessionId: string | undefined,
  title?: string,
): Promise<HostGraphSnapshot | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'state', sessionId, ...(title ? { title } : {}) }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; snapshot?: unknown };
    if (!data.ok || !data.snapshot) return null;
    return assertValidHostGraphSnapshot(data.snapshot);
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
  parentNodeId?: string;
  sourceExcerpt?: string;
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
        ...(params.parentNodeId ? { parentNodeId: params.parentNodeId } : {}),
        ...(params.sourceExcerpt ? { sourceExcerpt: params.sourceExcerpt } : {}),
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

async function deleteHostSector(
  sessionId: string | undefined,
  clusterId: string,
): Promise<HostGraphSnapshot | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'delete-sector', sessionId, clusterId }),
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

async function resetHostState(sessionId: string | undefined): Promise<HostGraphSnapshot | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'reset', sessionId }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; snapshot?: unknown };
    if (!data.ok || !data.snapshot) return null;
    return assertValidHostGraphSnapshot(data.snapshot);
  } catch {
    return null;
  }
}

async function saveHostState(
  sessionId: string | undefined,
  graph: WorkspaceGraph,
  transcripts: Record<string, SessionTranscript>,
): Promise<void> {
  try {
    await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'save', sessionId, graph, transcripts }),
    });
  } catch {
    // Non-fatal offline fallback
  }
}

async function extractConceptsViaHostOrLocal(params: {
  sessionId?: string;
  nodeId: string;
  currentNodeTitle: string;
  existingNodeIds: readonly string[];
  messageId: string;
  assistantReply: string;
  boldCandidates?: readonly string[];
}): Promise<ExtractedConcept[]> {
  const mergeBoldCandidates = (base: ExtractedConcept[]): ExtractedConcept[] => {
    const out = [...base];
    const seen = new Set(out.map((c) => c.term));
    for (const raw of params.boldCandidates ?? []) {
      if (out.length >= 6) break;
      const clean = raw.trim().replace(/^[0-9.\s]+|[：:·。，,（）()[\]【】“”""]/g, '');
      if (clean.length >= 2 && clean.length <= 12 && !seen.has(clean)) {
        seen.add(clean);
        out.push({ term: clean, reason: '正文核心标题/强调词' });
      }
    }
    return out.slice(0, 6);
  };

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
      if (data.ok && data.result?.concepts) {
        const list = assertValidExtractedConcepts(data.result.concepts);
        if (list.length > 0) return mergeBoldCandidates(list);
      }
    }
  } catch {
    // Fall through to local governed extractor
  }

  const local = await runConceptExtractPrompt({
    currentNodeTitle: params.currentNodeTitle,
    existingNodeIds: params.existingNodeIds,
    assistantReply: params.assistantReply.slice(0, 8000),
  });
  return mergeBoldCandidates(local.concepts);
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
  let highlightEnabled = true;
  let pendingRootPickSessionId: string | null = null;
  let hostDoc: Document | null = null;
  let rootPickBannerEl: HTMLElement | null = null;
  let confirmPopoverEl: HTMLElement | null = null;

  const extractedCache = new Map<string, ExtractedConcept[]>();
  const uiSubscribers = new Set<() => void>();

  const notifyUi = () => {
    for (const fn of uiSubscribers) {
      try {
        fn();
      } catch {
        // ignore subscriber errors
      }
    }
  };

  const subscribeUi = (fn: () => void): (() => void) => {
    uiSubscribers.add(fn);
    return () => {
      uiSubscribers.delete(fn);
    };
  };

  const unsubscribeStoreNotify = store.subscribe(() => {
    notifyUi();
  });

  const openCortexSidebar = () => {
    const sidebarRight = ctx.get?.('sidebarRight') as
      | { openTab?: (kind: string) => void }
      | undefined;
    try {
      sidebarRight?.openTab?.('dsh-cortex-cv');
    } catch {
      // Ignore if sidebar service unavailable
    }
  };

  const switchHostSession = (sessionId: string) => {
    if (!sessionId || sessionId.startsWith('sess-')) return;
    const uiWorkspace = ctx.get?.('uiWorkspace') as
      | { openSession?: (target: { sessionId: string }) => void }
      | undefined;
    try {
      uiWorkspace?.openSession?.({ sessionId });
    } catch {
      // Ignore if session id is local-only
    }
  };

  const closeConfirmPopover = () => {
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

  const syncHighlightManagerState = () => {
    const effective = highlightEnabled || pendingRootPickSessionId !== null;
    domHighlightManager.setEnabled(effective);
  };

  const completeRootCortexify = async (
    sessionId: string,
    rawTerm: string,
    fallbackTitle?: string,
  ): Promise<void> => {
    const clean = extractKnowledgeNodeName(rawTerm) || rawTerm.trim().slice(0, 14) || '未命名主题';
    pendingRootPickSessionId = null;
    removeRootPickBanner();
    syncHighlightManagerState();
    notifyUi();

    const snap = await cortexifyHostSession(sessionId, clean, fallbackTitle ?? activeSessionTitle);
    if (snap) {
      store.hydrate(snap.graph, snap.transcripts);
    } else {
      store.cortexifySession(sessionId, clean, fallbackTitle ?? activeSessionTitle);
      const localSnap = store.getSnapshot();
      void saveHostState(sessionId, localSnap.graph, localSnap.transcripts);
    }
    openCortexSidebar();
    showFloatingNotice(hostDoc, `CORTEX // 已创建知识区 · ORIGIN 【${clean}】`);
  };

  const startRootPickMode = (sessionId: string, doc: Document | null, fallbackTitle?: string) => {
    hostDoc = doc ?? hostDoc;
    closeConfirmPopover();
    pendingRootPickSessionId = sessionId;
    syncHighlightManagerState();
    notifyUi();

    removeRootPickBanner();
    if (!hostDoc || !hostDoc.body) return;

    const banner = hostDoc.createElement('div');
    banner.style.position = 'fixed';
    banner.style.top = '14px';
    banner.style.left = '50%';
    banner.style.transform = 'translateX(-50%)';
    banner.style.zIndex = '99998';
    banner.style.display = 'flex';
    banner.style.alignItems = 'center';
    banner.style.gap = '10px';
    banner.style.padding = '7px 12px';
    banner.style.background = 'rgba(6, 11, 16, 0.97)';
    banner.style.border = '1px solid #c8ff00';
    banner.style.borderLeft = '3px solid #c8ff00';
    banner.style.boxShadow = '0 10px 30px rgba(0,0,0,0.65)';
    banner.style.color = '#e8ece6';
    banner.style.fontSize = '12px';
    banner.style.fontFamily = 'PingFang SC, Microsoft YaHei, sans-serif';

    const label = hostDoc.createElement('span');
    label.textContent = 'CORTEX 建区 // 请点击正文中的高亮名词或划选词语以创建 ORIGIN 根节点';
    label.style.color = '#c8ff00';
    label.style.fontWeight = '700';

    const quickBtn = hostDoc.createElement('button');
    quickBtn.type = 'button';
    quickBtn.textContent = '用当前主题建根';
    quickBtn.style.border = '1px solid #2ce6a8';
    quickBtn.style.background = 'rgba(44, 230, 168, 0.14)';
    quickBtn.style.color = '#2ce6a8';
    quickBtn.style.fontSize = '11px';
    quickBtn.style.fontWeight = '700';
    quickBtn.style.padding = '3px 8px';
    quickBtn.style.cursor = 'pointer';
    quickBtn.onclick = () => {
      const topic = extractKnowledgeNodeName(fallbackTitle ?? activeSessionTitle) || '新主题';
      void completeRootCortexify(sessionId, topic, fallbackTitle ?? activeSessionTitle);
    };

    const cancelBtn = hostDoc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = '取消';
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
    closeConfirmPopover();

    const rect = anchorEl.getBoundingClientRect();
    const pop = doc.createElement('div');
    pop.style.position = 'fixed';
    pop.style.left = `${Math.max(12, Math.min(rect.left, (doc.defaultView?.innerWidth ?? 1200) - 310))}px`;
    pop.style.bottom = `${Math.max(54, (doc.defaultView?.innerHeight ?? 800) - rect.top + 8)}px`;
    pop.style.width = '292px';
    pop.style.zIndex = '99999';
    pop.style.background = 'rgba(7, 12, 17, 0.98)';
    pop.style.border = '1px solid #c8ff00';
    pop.style.borderTop = '2px solid #c8ff00';
    pop.style.boxShadow = '0 14px 36px rgba(0,0,0,0.75)';
    pop.style.padding = '10px 12px';
    pop.style.color = '#e8ece6';
    pop.style.fontFamily = 'PingFang SC, Microsoft YaHei, sans-serif';

    const titleEl = doc.createElement('div');
    titleEl.textContent = '创建 CORTEX 知识区？';
    titleEl.style.fontSize = '12.5px';
    titleEl.style.fontWeight = '800';
    titleEl.style.color = '#c8ff00';
    titleEl.style.marginBottom = '5px';

    const descEl = doc.createElement('div');
    descEl.textContent =
      '确认后请点击正文中的任意词语创建 ORIGIN 根节点。衍生出的子会话将统一挂载在当前根会话下。';
    descEl.style.fontSize = '11px';
    descEl.style.lineHeight = '1.5';
    descEl.style.color = '#a7bac8';
    descEl.style.marginBottom = '10px';

    const btnRow = doc.createElement('div');
    btnRow.style.display = 'flex';
    btnRow.style.justifyContent = 'flex-end';
    btnRow.style.gap = '6px';

    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = '取消';
    cancelBtn.style.border = '1px solid #2e3e4d';
    cancelBtn.style.background = '#0a1016';
    cancelBtn.style.color = '#9bb0c1';
    cancelBtn.style.fontSize = '11px';
    cancelBtn.style.padding = '4px 10px';
    cancelBtn.style.cursor = 'pointer';
    cancelBtn.onclick = () => closeConfirmPopover();

    const confirmBtn = doc.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.textContent = '确认创建区';
    confirmBtn.style.border = '1px solid #c8ff00';
    confirmBtn.style.background = '#c8ff00';
    confirmBtn.style.color = '#050804';
    confirmBtn.style.fontSize = '11px';
    confirmBtn.style.fontWeight = '800';
    confirmBtn.style.padding = '4px 10px';
    confirmBtn.style.cursor = 'pointer';
    confirmBtn.onclick = () => {
      startRootPickMode(sessionId, doc, liveTitle);
    };

    btnRow.appendChild(cancelBtn);
    btnRow.appendChild(confirmBtn);
    pop.appendChild(titleEl);
    pop.appendChild(descEl);
    pop.appendChild(btnRow);
    doc.body.appendChild(pop);
    confirmPopoverEl = pop;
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
    const sourceParent = store.getNodeBySessionId(sid);
    if (!sourceParent) {
      showFloatingNotice(hostDoc, '请先点击输入框下方「CORTEX」确认建区，再选词分化');
      return;
    }

    const parentCluster = store.getCluster(sourceParent.cluster);
    if (parentCluster?.signalLost) {
      showFloatingNotice(hostDoc, 'SIGNAL LOST // 根会话已删除，当前扇区仅支持只读检视');
      return;
    }

    // Existing node -> focus in CORTEX & switch DSH session
    const existing = store.getNode(term.trim());
    if (existing) {
      const existingCl = store.getCluster(existing.cluster);
      openCortexSidebar();
      store.teleportTo(existing.id);
      if (!existingCl?.signalLost) {
        switchHostSession(existing.sessionId);
      } else {
        showFloatingNotice(hostDoc, 'SIGNAL LOST // 目标扇区根会话已删除，无法返回原会话');
      }
      return;
    }

    // Spawn real DSH child session via host route (falls back to local branchController if offline)
    openCortexSidebar();
    const hostSnap = await spawnHostChildNode({
      sessionId: sid,
      term: term.trim(),
      spawnKind,
      parentNodeId: sourceParent.id,
      sourceExcerpt: excerpt,
    });
    if (hostSnap) {
      store.hydrate(hostSnap.graph, hostSnap.transcripts);
      const spawned = store.getNode(term.trim());
      if (spawned) store.teleportTo(spawned.id);
    } else {
      await branchController.branchOrTeleport(term, spawnKind, excerpt, sourceParent.id);
      const snap = store.getSnapshot();
      void saveHostState(sid, snap.graph, snap.transcripts);
    }
  };

  // Non-destructive CSS Custom Highlight manager for direct clicking of concepts inside DSH chat messages
  const domHighlightManager = new DomConceptHighlightManager(
    store,
    (term, excerpt, sourceSessionId) => {
      void handleTermAction(term, '点词分化', excerpt, sourceSessionId);
    },
  );

  const CortexIcon = React
    ? (props?: { color?: string; size?: number }) =>
        React.createElement(
          'svg',
          {
            width: props?.size ?? 14,
            height: props?.size ?? 14,
            viewBox: '0 0 24 24',
            fill: 'none',
            'aria-hidden': 'true',
          },
          React.createElement('rect', {
            x: 2,
            y: 2,
            width: 20,
            height: 20,
            stroke: props?.color ?? 'currentColor',
            strokeWidth: 1.6,
          }),
          React.createElement('rect', {
            x: 5.5,
            y: 5.5,
            width: 4,
            height: 4,
            fill: props?.color ?? 'currentColor',
          }),
          React.createElement('rect', {
            x: 14.5,
            y: 5.5,
            width: 4,
            height: 4,
            fill: props?.color ?? 'currentColor',
          }),
          React.createElement('rect', { x: 14.5, y: 14.5, width: 4, height: 4, fill: '#c8ff00' }),
          React.createElement('path', {
            d: 'M9.5 7.5H14.5M16.5 9.5V14.5',
            stroke: props?.color ?? 'currentColor',
            strokeWidth: 1.5,
          }),
        )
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

  // Right sidebar full optical visor mount
  const SidebarMountComponent = (props: SlotRenderProps) => {
    if (!React) return null;
    const ref = React.useRef<HTMLDivElement | null>(null);
    const sessionIdRef = React.useRef<string | undefined>(props.sessionId);
    let liveTitle: string | undefined;
    try {
      liveTitle = props.useSession?.((s) => (typeof s?.title === 'string' ? s.title : undefined));
    } catch {
      liveTitle = undefined;
    }
    sessionIdRef.current = props.sessionId;
    activeSessionId = props.sessionId;
    activeSessionTitle = liveTitle;

    React.useEffect(() => {
      const el = ref.current;
      if (!el) return;
      hostDoc = el.ownerDocument;
      let saveTimer: ReturnType<typeof setTimeout> | null = null;
      let hydrating = true;

      const app = new CortexApp({
        container: el,
        store,
        mode: 'sidebar-panel',
        onHostSessionSwitch: switchHostSession,
        onArchiveSessions: (sessionIds) => {
          void archiveHostSessions(sessionIdRef.current, sessionIds);
        },
        onDeleteSector: (clusterId) => {
          void deleteHostSector(sessionIdRef.current, clusterId).then((snap) => {
            if (snap) {
              store.hydrate(snap.graph, snap.transcripts);
            } else {
              const removed = store.deleteSector(clusterId);
              if (removed && removed.childSessionIds.length > 0) {
                void archiveHostSessions(sessionIdRef.current, removed.childSessionIds);
              }
            }
          });
        },
        onPowerChange: (enabled) => {
          highlightEnabled = enabled;
          syncHighlightManagerState();
          notifyUi();
        },
        onResetWorkspace: () => {
          void resetHostState(sessionIdRef.current).then((snap) => {
            if (snap) {
              store.hydrate(snap.graph, snap.transcripts);
            } else {
              const fresh = createBlankWorkspace('dsh-live');
              store.hydrate(fresh.graph, fresh.transcripts);
            }
          });
        },
        onPersist: (graph, transcripts) => {
          if (hydrating) return;
          if (saveTimer !== null) clearTimeout(saveTimer);
          saveTimer = setTimeout(() => {
            void saveHostState(sessionIdRef.current, graph, transcripts);
          }, 300);
        },
      });

      void fetchHostState(props.sessionId, liveTitle).then((snap) => {
        if (snap) {
          store.hydrate(snap.graph, snap.transcripts);
        }
        hydrating = false;
      });

      return () => {
        if (saveTimer !== null) clearTimeout(saveTimer);
        app.destroy();
      };
    }, [props.sessionId]);

    return React.createElement('div', {
      ref,
      style: { width: '100%', height: '100%', minHeight: 0, display: 'flex' },
    });
  };

  // Requirement 1, 2, 3: Composer bottom-left CORTEX button (right beside permission / workspace pills)
  const ComposerCortexButton = (props: SlotRenderProps) => {
    if (!React) return null;
    const [, setTick] = React.useState(0);
    const btnRef = React.useRef<HTMLButtonElement | null>(null);
    const sid = props.sessionId;

    let liveTitle: string | undefined;
    try {
      liveTitle = props.useSession?.((s) => (typeof s?.title === 'string' ? s.title : undefined));
    } catch {
      liveTitle = undefined;
    }

    // Track workspace snapshot changes so archival of a root session triggers a fresh host sync
    let wsVersion = '';
    try {
      wsVersion = String(
        props.useWorkspaces?.((snap) => {
          const rec = snap as { workspaces?: readonly { sessionIds?: readonly string[] }[] } | undefined;
          return rec?.workspaces?.map((w) => w.sessionIds?.length ?? 0).join(',') ?? '';
        }) ?? '',
      );
    } catch {
      wsVersion = '';
    }

    activeSessionId = sid;
    activeSessionTitle = liveTitle;

    React.useEffect(() => {
      return subscribeUi(() => setTick((v) => v + 1));
    }, []);

    React.useEffect(() => {
      if (!sid) return;
      if (btnRef.current) hostDoc = btnRef.current.ownerDocument;
      closeConfirmPopover();
      void fetchHostState(sid, liveTitle).then((snap) => {
        if (snap) {
          store.hydrate(snap.graph, snap.transcripts);
        }
      });
    }, [sid, wsVersion]);

    const node = sid ? store.getNodeBySessionId(sid) : undefined;
    const cluster = node ? store.getCluster(node.cluster) : undefined;
    const isCortexified = Boolean(node && cluster);
    const isSignalLost = cluster?.signalLost === true;
    const isPickingRoot = Boolean(sid && pendingRootPickSessionId === sid);

    const borderColor = isSignalLost
      ? 'rgba(255, 51, 75, 0.72)'
      : isPickingRoot || isCortexified
        ? 'rgba(200, 255, 0, 0.65)'
        : 'rgba(130, 151, 168, 0.34)';
    const bgColor = isSignalLost
      ? 'rgba(255, 51, 75, 0.14)'
      : isPickingRoot
        ? 'rgba(200, 255, 0, 0.18)'
        : isCortexified
          ? 'rgba(200, 255, 0, 0.1)'
          : 'transparent';
    const textColor = isSignalLost
      ? '#ff6b7d'
      : isPickingRoot || isCortexified
        ? '#c8ff00'
        : 'inherit';

    const label = isPickingRoot
      ? '请点词定根…'
      : isCortexified && cluster
        ? isSignalLost
          ? `${cluster.code} 丢失信号`
          : `${cluster.code} 图谱`
        : t('action.branch');

    return React.createElement(
      'button',
      {
        ref: btnRef,
        type: 'button',
        title: isCortexified && cluster
          ? `打开 CORTEX 知识区 [${cluster.code} ${cluster.shortName}]`
          : '将当前会话纳入 CORTEX 知识图谱（创建新知识区）',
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
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          height: '26px',
          padding: '0 9px',
          borderRadius: '13px',
          border: `1px solid ${borderColor}`,
          background: bgColor,
          color: textColor,
          fontSize: '12px',
          fontWeight: isCortexified || isPickingRoot ? 700 : 500,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        },
      },
      CortexIcon ? React.createElement(CortexIcon, { color: textColor, size: 13 }) : null,
      React.createElement('span', null, label),
    );
  };

  // Requirement 6: Independent Composer bottom-left Highlight Switch
  const ComposerHighlightToggle = () => {
    if (!React) return null;
    const [, setTick] = React.useState(0);

    React.useEffect(() => {
      return subscribeUi(() => setTick((v) => v + 1));
    }, []);

    const on = highlightEnabled;
    return React.createElement(
      'button',
      {
        type: 'button',
        title: on ? '正文识词高亮与划词分化已开启（点击关闭）' : '正文识词高亮与划词分化已关闭（点击开启）',
        onClick: () => {
          highlightEnabled = !highlightEnabled;
          syncHighlightManagerState();
          notifyUi();
        },
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          height: '26px',
          padding: '0 9px',
          borderRadius: '13px',
          border: on
            ? '1px solid rgba(44, 230, 168, 0.58)'
            : '1px solid rgba(130, 151, 168, 0.28)',
          background: on ? 'rgba(44, 230, 168, 0.12)' : 'transparent',
          color: on ? '#2ce6a8' : '#8297a8',
          fontSize: '11.5px',
          fontWeight: on ? 700 : 500,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        },
      },
      React.createElement('span', {
        style: {
          width: '6px',
          height: '6px',
          borderRadius: '50%',
          background: on ? '#2ce6a8' : '#526372',
          display: 'inline-block',
        },
      }),
      React.createElement('span', null, `${t('action.highlight')} ${on ? 'ON' : 'OFF'}`),
    );
  };

  // Requirement 2: Left workspace sidebar root session child-count badge
  const SidebarSessionChildBadge = (props: SlotRenderProps) => {
    if (!React || !props.sessionId) return null;
    const [, setTick] = React.useState(0);

    React.useEffect(() => {
      return subscribeUi(() => setTick((v) => v + 1));
    }, []);

    const rootInfo = store.getRootSectorForSession(props.sessionId);
    if (!rootInfo) return null;

    const lost = rootInfo.cluster.signalLost === true;
    const badgeCol = lost ? '#ff334b' : '#c8ff00';

    return React.createElement(
      'span',
      {
        title: lost
          ? `CORTEX [${rootInfo.cluster.code}] 信号丢失`
          : `CORTEX [${rootInfo.cluster.code} ${rootInfo.cluster.shortName}] · ${rootInfo.childCount} 个子会话`,
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '3px',
          padding: '1px 5px',
          borderRadius: '9px',
          border: `1px solid ${lost ? 'rgba(255,51,75,0.6)' : 'rgba(200,255,0,0.45)'}`,
          background: lost ? 'rgba(255,51,75,0.14)' : 'rgba(200,255,0,0.1)',
          color: badgeCol,
          fontSize: '10px',
          fontWeight: 800,
          fontFamily: 'JetBrains Mono, Consolas, monospace',
          lineHeight: '14px',
          flexShrink: 0,
        },
      },
      BranchBadgeIcon ? React.createElement(BranchBadgeIcon, { color: badgeCol }) : null,
      React.createElement('span', null, String(rootInfo.childCount)),
    );
  };

  // Zero-footprint assistant message anchor for DOM concept scanning (no visible button clutter!)
  const AssistantHighlightAnchor = (props: SlotRenderProps) => {
    if (!React) return null;
    const anchorRef = React.useRef<HTMLSpanElement | null>(null);
    const msgId = props.messageId ?? '';

    React.useEffect(() => {
      if (props.sessionId) activeSessionId = props.sessionId;
      const anchor = anchorRef.current;
      if (!anchor || !msgId) return;
      hostDoc = anchor.ownerDocument;
      let cancelled = false;
      let retryTimer: ReturnType<typeof setTimeout> | null = null;

      const scanAndHighlight = (attempt: number) => {
        if (cancelled) return;
        const msgEls = findAssistantMessageContainers(anchor);
        const replyText = msgEls
          .map((el) => (el.textContent ?? '').trim())
          .join('\n')
          .trim();

        if (replyText.length < 16) {
          if (attempt < 5) {
            retryTimer = setTimeout(() => scanAndHighlight(attempt + 1), 200);
          }
          return;
        }

        const cached = extractedCache.get(msgId);
        if (cached) {
          domHighlightManager.registerMessage(msgId, msgEls, cached, props.sessionId);
          return;
        }

        const boldCandidates: string[] = [];
        for (const el of msgEls) {
          el.querySelectorAll('strong, b, h2, h3').forEach((b) => {
            const txt = (b.textContent ?? '').trim();
            if (txt.length >= 2 && txt.length <= 16) boldCandidates.push(txt);
          });
        }
        const active = store.getActiveNodeOrNull();
        const existingNodeIds = store.getGraph().nodes.map((n) => n.id);
        const currentTitle = active?.title ?? activeSessionTitle ?? '当前会话';

        // Step 1: Instant governed local extraction (<10ms)
        void runConceptExtractPrompt({
          currentNodeTitle: currentTitle,
          existingNodeIds,
          assistantReply: replyText.slice(0, 8000),
        }).then((instant) => {
          if (cancelled) return;
          const initialList = [...instant.concepts];
          const seen = new Set(initialList.map((c) => c.term));
          for (const raw of boldCandidates) {
            if (initialList.length >= 6) break;
            const clean = raw.trim().replace(/^[0-9.\s]+|[：:·。，,（）()[\]【】“”""]/g, '');
            if (clean.length >= 2 && clean.length <= 12 && !seen.has(clean)) {
              seen.add(clean);
              initialList.push({ term: clean, reason: '正文核心标题/强调词' });
            }
          }
          if (initialList.length > 0) {
            domHighlightManager.registerMessage(
              msgId,
              msgEls,
              initialList.slice(0, 6),
              props.sessionId,
            );
          }
        });

        // Step 2: Async host LLM extraction via cortex.concept-extract
        void extractConceptsViaHostOrLocal({
          ...(props.sessionId ? { sessionId: props.sessionId } : {}),
          nodeId: active?.id ?? 'unassigned',
          currentNodeTitle: currentTitle,
          existingNodeIds,
          messageId: msgId,
          assistantReply: replyText,
          boldCandidates,
        }).then((concepts) => {
          if (cancelled) return;
          extractedCache.set(msgId, concepts);
          domHighlightManager.registerMessage(msgId, msgEls, concepts, props.sessionId);
        });
      };

      scanAndHighlight(0);

      return () => {
        cancelled = true;
        if (retryTimer !== null) clearTimeout(retryTimer);
        domHighlightManager.unregisterMessage(msgId);
      };
    }, [msgId, props.sessionId]);

    return React.createElement('span', {
      ref: anchorRef,
      'data-cortex-action-anchor': '1',
      style: { display: 'none' },
    });
  };

  // Selection action pill component (respects independent highlightEnabled toggle & root-pick mode)
  const SelectionBranchButton = (props: SlotRenderProps) => {
    if (!React) return null;
    const [, setTick] = React.useState(0);

    React.useEffect(() => {
      return subscribeUi(() => setTick((v) => v + 1));
    }, []);

    const sid = props.sessionId ?? activeSessionId;
    const isPickingRoot = Boolean(sid && pendingRootPickSessionId === sid);
    if (!highlightEnabled && !isPickingRoot) return null;

    return React.createElement(
      'button',
      {
        type: 'button',
        onClick: () => {
          const raw = props.readText?.()?.trim() ?? '';
          props.clearSelection?.();
          props.dismiss?.();
          if (raw.length < 2) return;
          const term = raw.length > 10 ? raw.slice(0, 10) : raw;
          void handleTermAction(term, '划词分化', raw.slice(0, 120), sid);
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

  const SIDEBAR_TAB_ID = 'dsh-explore';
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
          priority: 'main',
          keepMounted: true,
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
      () => (React ? React.createElement(ComposerHighlightToggle, null) : null),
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
