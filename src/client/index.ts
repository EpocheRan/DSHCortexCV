import { createSeedWorkspace } from '../core/seed.js';
import { CortexStore } from '../core/store.js';
import { CortexApp } from '../ui/cortex-app.js';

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
      descriptor: { name: string; id: string; order: number; locale?: string },
      render: (props: { sessionId?: string }) => unknown,
    ): (() => void) | void;
  };
}

interface SidebarRightTabsLike {
  register?(
    descriptor: {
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
      }[];
    },
    render: (props: { sessionId?: string }) => unknown,
  ): (() => void) | void;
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
    'action.branch': 'CORTEX 分化',
  },
  en: {
    'panel.tab': 'CORTEX.CV',
    'sidebar.guideDescription': 'Graph-based conversation optical topology monitor with isolated branching and macro array.',
    'action.branch': 'CORTEX Branch',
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

export const name = 'dsh-cortex-cv';
export const inject = ['slots', 'locale', 'connection'] as const;

export function apply(ctx: DshClientContextLike): void {
  const disposeLocale = ctx.locale?.register?.('dsh-cortex-cv', LOCALES);
  const t = ctx.locale?.bind?.('dsh-cortex-cv') ?? ((k: string) => LOCALES.zh?.[k] ?? k);
  const seed = createSeedWorkspace('dsh-live');
  const store = new CortexStore(seed.graph, seed.transcripts);
  const React = tryLoadReact();

  const switchHostSession = (sessionId: string) => {
    const sessions = ctx.get?.('sessions') as { select?: (id: string) => void } | undefined;
    try {
      sessions?.select?.(sessionId);
    } catch {
      // Ignore if host session switch API is unavailable
    }
  };

  const SidebarMountComponent = () => {
    if (!React) return null;
    const ref = React.useRef<HTMLDivElement | null>(null);
    React.useEffect(() => {
      const el = ref.current;
      if (!el) return;
      const app = new CortexApp({
        container: el,
        store,
        mode: 'sidebar-panel',
        onHostSessionSwitch: switchHostSession,
      });
      return () => app.destroy();
    }, []);
    return React.createElement('div', {
      ref,
      style: { width: '100%', height: '100%', minHeight: 0, display: 'flex' },
    });
  };

  const registerSidebar = (hostCtx: DshClientContextLike): (() => void) | undefined => {
    const tabs = hostCtx.get?.('sidebarRightTabs') as SidebarRightTabsLike | undefined;
    if (!tabs || typeof tabs.register !== 'function') return undefined;
    const dispose = tabs.register(
      {
        id: 'dsh-explore',
        kind: 'dsh-cortex-cv',
        priority: 'extension',
        keepMounted: true,
        title: () => t('panel.tab'),
        guide: [
          {
            id: 'cortex-cv',
            order: 25,
            title: () => t('panel.tab'),
            description: () => t('sidebar.guideDescription'),
          },
        ],
      },
      () => (React ? React.createElement(SidebarMountComponent, null) : null),
    );
    return typeof dispose === 'function' ? dispose : undefined;
  };

  let sidebarDispose = registerSidebar(ctx);
  ctx.inject?.(['sidebarRightTabs'], (readyCtx) => {
    sidebarDispose?.();
    sidebarDispose = registerSidebar(readyCtx);
  });

  // Register a clean quick-branch action on assistant messages if DSH slot exists
  const assistantSlotDispose = ctx.slots?.inject?.('conversation.chat.assistant-actions', () =>
    ctx.slots?.register?.(
      {
        name: 'conversation.chat.assistant-actions',
        id: 'cortex-cv-branch',
        order: 35,
        locale: 'dsh-cortex-cv',
      },
      () => {
        if (!React) return null;
        return React.createElement(
          'button',
          {
            type: 'button',
            title: t('action.branch'),
            onClick: () => {
              const sidebarRight = ctx.get?.('sidebarRight') as
                | { openTab?: (kind: string) => void }
                | undefined;
              sidebarRight?.openTab?.('dsh-cortex-cv');
            },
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
      },
    ),
  );

  ctx.effect?.(() => () => {
    sidebarDispose?.();
    if (typeof assistantSlotDispose === 'function') assistantSlotDispose();
    if (typeof disposeLocale === 'function') disposeLocale();
  }, 'dsh-cortex-cv: lifecycle');
}
