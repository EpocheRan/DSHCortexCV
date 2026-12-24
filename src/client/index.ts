import {
  assertValidExtractedConcepts,
  assertValidHostGraphSnapshot,
  type ExtractedConcept,
  type HostGraphSnapshot,
} from '../contracts/bridge.schema.js';
import type { SessionTranscript, WorkspaceGraph } from '../contracts/graph.schema.js';
import { createEmptyWorkspace } from '../core/seed.js';
import { CortexStore, extractKnowledgeNodeName, isGenericNodeName } from '../core/store.js';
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
}

declare const require: ((id: string) => unknown) | undefined;

const LOCALES: Record<string, Record<string, string>> = {
  zh: {
    'panel.tab': 'CORTEX.CV',
    'sidebar.guideDescription': '图状会话光学拓扑监视器：分支深挖、上下文隔离、8×8 晶圆寻址与全屏星域阵列。',
    'action.branch': 'CORTEX 图谱',
    'action.selectionBranch': '+ 划词分化新节点 ↗',
  },
  en: {
    'panel.tab': 'CORTEX.CV',
    'sidebar.guideDescription': 'Graph-based conversation optical topology monitor with isolated branching and macro array.',
    'action.branch': 'CORTEX Graph',
    'action.selectionBranch': '+ Branch Node ↗',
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

async function resetHostState(
  sessionId: string | undefined,
  title?: string,
): Promise<HostGraphSnapshot | null> {
  try {
    const res = await fetch(CORTEX_API_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'reset', sessionId, ...(title ? { title } : {}) }),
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
    // Non-fatal in offline/degraded mode
  }
}

async function extractConceptsViaHostOrLocal(params: {
  sessionId?: string;
  nodeId: string;
  currentNodeTitle: string;
  existingNodeIds: readonly string[];
  messageId: string;
  assistantReply: string;
  boldCandidates: readonly string[];
}): Promise<ExtractedConcept[]> {
  let concepts: ExtractedConcept[] = [];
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
      const data = (await res.json()) as { ok?: boolean; result?: { concepts?: unknown } };
      if (data.ok && data.result?.concepts) {
        concepts = assertValidExtractedConcepts(data.result.concepts);
      }
    }
  } catch {
    // Fall back to governed client-side extraction
  }

  if (concepts.length === 0) {
    const localOut = await runConceptExtractPrompt({
      currentNodeTitle: params.currentNodeTitle,
      existingNodeIds: params.existingNodeIds,
      assistantReply: params.assistantReply.slice(0, 8000),
    });
    concepts = localOut.concepts;
  }

  // Supplement with concise bold nouns rendered in the finalized message (up to 6 total)
  const seen = new Set(concepts.map((c) => c.term));
  for (const raw of params.boldCandidates) {
    if (concepts.length >= 6) break;
    const clean = raw.trim().replace(/[：:·。，,（）()[\]【】]/g, '');
    if (clean.length >= 2 && clean.length <= 14 && !seen.has(clean)) {
      seen.add(clean);
      concepts.push({ term: clean, reason: '正文加粗关键概念' });
    }
  }

  return concepts.slice(0, 6);
}

export const name = 'dsh-cortex-cv';
export const inject = ['slots', 'locale', 'connection'] as const;

export function apply(ctx: DshClientContextLike): void {
  const disposeLocale = ctx.locale?.register?.('dsh-cortex-cv', LOCALES);
  const t = ctx.locale?.bind?.('dsh-cortex-cv') ?? ((k: string) => LOCALES.zh?.[k] ?? k);
  const seed = createEmptyWorkspace('dsh-live');
  const store = new CortexStore(seed.graph, seed.transcripts);
  const branchController = new ConceptBranchController(store);
  const React = tryLoadReact();

  let activeSessionId: string | undefined;
  const extractedCache = new Map<string, ExtractedConcept[]>();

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

  // Non-destructive CSS Custom Highlight manager for direct clicking of concepts inside DSH chat messages
  const domHighlightManager = new DomConceptHighlightManager(
    store,
    (term, excerpt, sourceSessionId) => {
      openCortexSidebar();
      const sid = sourceSessionId ?? activeSessionId;
      const sourceParent = sid ? store.getNodeBySessionId(sid) : undefined;
      void branchController
        .branchOrTeleport(term, '点词分化', excerpt, sourceParent?.id)
        .then(() => {
          const snap = store.getSnapshot();
          void saveHostState(activeSessionId, snap.graph, snap.transcripts);
        });
    },
  );

  const CortexIcon = React
    ? () =>
        React.createElement(
          'svg',
          {
            width: 15,
            height: 15,
            viewBox: '0 0 24 24',
            fill: 'none',
            'aria-hidden': 'true',
          },
          React.createElement('rect', {
            x: 2,
            y: 2,
            width: 20,
            height: 20,
            stroke: 'currentColor',
            strokeWidth: 1.5,
          }),
          React.createElement('rect', { x: 5.5, y: 5.5, width: 4, height: 4, fill: 'currentColor' }),
          React.createElement('rect', { x: 14.5, y: 5.5, width: 4, height: 4, fill: 'currentColor' }),
          React.createElement('rect', { x: 14.5, y: 14.5, width: 4, height: 4, fill: '#c8ff00' }),
          React.createElement('path', {
            d: 'M9.5 7.5H14.5M16.5 9.5V14.5',
            stroke: 'currentColor',
            strokeWidth: 1.5,
          }),
        )
    : undefined;

  const SidebarMountComponent = (props: {
    sessionId?: string;
    useSession?: <T>(selector: (snap: { title?: string } | undefined) => T) => T;
  }) => {
    if (!React) return null;
    const ref = React.useRef<HTMLDivElement | null>(null);
    const sessionIdRef = React.useRef<string | undefined>(props.sessionId);
    let liveTitle: string | undefined;
    try {
      liveTitle = props.useSession?.((s) => (typeof s?.title === 'string' ? s.title : undefined));
    } catch {
      liveTitle = undefined;
    }
    const titleRef = React.useRef<string | undefined>(liveTitle);
    sessionIdRef.current = props.sessionId;
    titleRef.current = liveTitle;
    activeSessionId = props.sessionId;

    React.useEffect(() => {
      const el = ref.current;
      if (!el) return;
      let saveTimer: ReturnType<typeof setTimeout> | null = null;
      let hydrating = true;

      const app = new CortexApp({
        container: el,
        store,
        mode: 'sidebar-panel',
        onHostSessionSwitch: switchHostSession,
        onPowerChange: (enabled) => {
          domHighlightManager.setEnabled(enabled);
        },
        onResetWorkspace: () => {
          void resetHostState(sessionIdRef.current, titleRef.current).then((snap) => {
            if (snap) {
              store.hydrate(snap.graph, snap.transcripts);
            } else {
              const blank = createEmptyWorkspace('dsh-live', {
                ...(sessionIdRef.current ? { sessionId: sessionIdRef.current } : {}),
                ...(titleRef.current ? { title: titleRef.current } : {}),
              });
              store.hydrate(blank.graph, blank.transcripts);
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

      void fetchHostState(props.sessionId, titleRef.current).then((snap) => {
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

    React.useEffect(() => {
      if (!props.sessionId || !liveTitle) return;
      const knowledgeName = extractKnowledgeNodeName(liveTitle);
      if (!knowledgeName) return;
      const node = store.getNodeBySessionId(props.sessionId);
      if (node && isGenericNodeName(node.id)) {
        store.renameNode(node.id, knowledgeName, liveTitle);
      }
    }, [props.sessionId, liveTitle]);

    return React.createElement('div', {
      ref,
      style: { width: '100%', height: '100%', minHeight: 0, display: 'flex' },
    });
  };

  const AssistantActionComponent = (props: SlotRenderProps) => {
    if (!React) return null;
    const btnRef = React.useRef<HTMLButtonElement | null>(null);
    const msgId = props.messageId ?? '';

    React.useEffect(() => {
      if (props.sessionId) activeSessionId = props.sessionId;
      const btn = btnRef.current;
      if (!btn || !msgId) return;
      let cancelled = false;
      let retryTimer: ReturnType<typeof setTimeout> | null = null;

      const scanAndHighlight = (attempt: number) => {
        if (cancelled) return;
        const msgEls = findAssistantMessageContainers(btn);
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
          btn.setAttribute('data-cortex-terms', String(cached.length));
          return;
        }

        const boldCandidates: string[] = [];
        for (const el of msgEls) {
          el.querySelectorAll('strong, b, h2, h3').forEach((b) => {
            const txt = (b.textContent ?? '').trim();
            if (txt.length >= 2 && txt.length <= 16) boldCandidates.push(txt);
          });
        }
        const active = store.getActiveNode();
        const existingNodeIds = store.getGraph().nodes.map((n) => n.id);

        // Helper: promote generic placeholder ORIGIN node to real knowledge concept name
        const promoteOriginIfGeneric = (concepts: readonly ExtractedConcept[]) => {
          if (!props.sessionId) return;
          const topTerm = concepts[0]?.term;
          const curOrigin =
            store.getNodeBySessionId(props.sessionId) ?? store.getActiveNode();
          if (curOrigin && isGenericNodeName(curOrigin.id) && topTerm) {
            const cleanTopic = extractKnowledgeNodeName(topTerm) || topTerm;
            store.renameNode(curOrigin.id, cleanTopic);
            const snap = store.getSnapshot();
            void saveHostState(props.sessionId, snap.graph, snap.transcripts);
          }
        };

        // Step 1: Instant governed local extraction (<10ms) so underlined nouns appear immediately
        void runConceptExtractPrompt({
          currentNodeTitle: active.title,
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
            const finalInit = initialList.slice(0, 6);
            promoteOriginIfGeneric(finalInit);
            domHighlightManager.registerMessage(msgId, msgEls, finalInit, props.sessionId);
            btn.setAttribute('data-cortex-terms', String(finalInit.length));
          }
        });

        // Step 2: Async host LLM extraction (llm.stream via cortex.concept-extract) upgrades highlights when ready
        void extractConceptsViaHostOrLocal({
          ...(props.sessionId ? { sessionId: props.sessionId } : {}),
          nodeId: active.id,
          currentNodeTitle: active.title,
          existingNodeIds,
          messageId: msgId,
          assistantReply: replyText,
          boldCandidates,
        }).then((concepts) => {
          if (cancelled) return;
          extractedCache.set(msgId, concepts);
          promoteOriginIfGeneric(concepts);
          domHighlightManager.registerMessage(msgId, msgEls, concepts, props.sessionId);
          btn.setAttribute('data-cortex-terms', String(concepts.length));
        });
      };

      scanAndHighlight(0);

      return () => {
        cancelled = true;
        if (retryTimer !== null) clearTimeout(retryTimer);
        domHighlightManager.unregisterMessage(msgId);
      };
    }, [msgId, props.sessionId]);

    return React.createElement(
      'button',
      {
        ref: btnRef,
        type: 'button',
        'data-cortex-action-anchor': '1',
        title: t('action.branch'),
        onClick: openCortexSidebar,
        style: {
          border: '1px solid #263644',
          background: '#0a0f14',
          color: '#c8ff00',
          fontSize: '11px',
          padding: '2px 7px',
          cursor: 'pointer',
        },
      },
      t('action.branch'),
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
          priority: 'extension',
          keepMounted: true,
          title: () => t('panel.tab'),
          guide: [
            {
              id: 'cortex-cv',
              order: 25,
              title: () => t('panel.tab'),
              description: () => t('sidebar.guideDescription'),
              ...(CortexIcon ? { icon: CortexIcon } : {}),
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

  let sidebarDispose = registerSidebar(ctx);
  ctx.inject?.(['sidebarRightTabs'], (readyCtx) => {
    sidebarDispose?.();
    sidebarDispose = registerSidebar(readyCtx);
  });

  // Native DSH floating selection pill action right next to "Quote text"
  const selectionSlotDispose = ctx.slots?.inject?.('conversation.chat.selection-actions', () =>
    ctx.slots?.register?.(
      {
        name: 'conversation.chat.selection-actions',
        id: 'cortex-cv-selection-branch',
        order: 20,
        locale: 'dsh-cortex-cv',
      },
      (props) => {
        if (!React) return null;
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
              openCortexSidebar();
              const sid = props.sessionId ?? activeSessionId;
              const sourceParent = sid ? store.getNodeBySessionId(sid) : undefined;
              void branchController
                .branchOrTeleport(term, '划词分化', raw.slice(0, 120), sourceParent?.id)
                .then(() => {
                  const snap = store.getSnapshot();
                  void saveHostState(props.sessionId, snap.graph, snap.transcripts);
                });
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
          t('action.selectionBranch'),
        );
      },
    ),
  );

  // Finalized assistant message hook: attaches non-destructive CSS.highlights clickable concepts + quick launcher
  const assistantSlotDispose = ctx.slots?.inject?.('conversation.chat.assistant-actions', () =>
    ctx.slots?.register?.(
      {
        name: 'conversation.chat.assistant-actions',
        id: 'cortex-cv-branch',
        order: 35,
        locale: 'dsh-cortex-cv',
      },
      (props) =>
        React
          ? React.createElement(AssistantActionComponent, {
              sessionId: props?.sessionId,
              messageId: props?.messageId,
            })
          : null,
    ),
  );

  ctx.effect?.(() => () => {
    domHighlightManager.destroy();
    sidebarDispose?.();
    if (typeof selectionSlotDispose === 'function') selectionSlotDispose();
    if (typeof assistantSlotDispose === 'function') assistantSlotDispose();
    if (typeof disposeLocale === 'function') disposeLocale();
  }, 'dsh-cortex-cv: lifecycle');
}
