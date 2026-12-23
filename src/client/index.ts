import { createSeedWorkspace } from '../core/seed.js';
import { CortexStore } from '../core/store.js';

interface DshClientContextLike {
  get?(serviceName: string): unknown;
  effect?(cb: () => (() => void) | void, label?: string): void;
  inject?(deps: readonly string[], cb: (ctx: DshClientContextLike) => void): void;
  locale?: {
    register?(ns: string, dict: Record<string, Record<string, string>>): (() => void) | void;
    bind?(ns: string): (key: string) => string;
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

const LOCALES: Record<string, Record<string, string>> = {
  zh: {
    'panel.tab': 'CORTEX.CV',
    'sidebar.guideDescription': '图状会话光学拓扑监视器：分支深挖、上下文隔离与全屏星域阵列。',
  },
  en: {
    'panel.tab': 'CORTEX.CV',
    'sidebar.guideDescription': 'Graph-based conversation optical topology monitor and macro array.',
  },
};

export const name = 'dsh-cortex-cv';
export const inject = ['slots', 'locale', 'connection'] as const;

export function apply(ctx: DshClientContextLike): void {
  const disposeLocale = ctx.locale?.register?.('dsh-cortex-cv', LOCALES);
  const t = ctx.locale?.bind?.('dsh-cortex-cv') ?? ((k: string) => LOCALES.zh?.[k] ?? k);
  const seed = createSeedWorkspace('dsh-live');
  const store = new CortexStore(seed.graph, seed.transcripts);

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
      () => {
        const active = store.getActiveNode();
        return `CORTEX.CV // ${active.code} ${active.id}`;
      },
    );
    return typeof dispose === 'function' ? dispose : undefined;
  };

  let sidebarDispose = registerSidebar(ctx);
  ctx.inject?.(['sidebarRightTabs'], (readyCtx) => {
    sidebarDispose?.();
    sidebarDispose = registerSidebar(readyCtx);
  });

  ctx.effect?.(() => () => {
    sidebarDispose?.();
    if (typeof disposeLocale === 'function') disposeLocale();
  }, 'dsh-cortex-cv: lifecycle');
}
