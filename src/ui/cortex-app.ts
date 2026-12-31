import type { ResponsiveTier } from '../contracts/bridge.schema.js';
import type { SessionTranscript, WorkspaceGraph } from '../contracts/graph.schema.js';
import type { CortexStore } from '../core/store.js';
import { inferEdgeRelations, type LlmInvokeFn } from '../host/prompt-pipeline.js';
import {
  bindSelectionActionPill,
  ConceptBranchController,
  renderHighlightedTextHtml,
  type SelectionPillController,
} from './concept-engine.js';
import {
  LocalVisorView,
  type EdgeRelationInferActionResult,
  type ManualNodeCreateRequest,
  type ManualNodeCreateResult,
} from './local-visor.js';
import { MacroArrayView } from './macro-array.js';
import { OpticalFieldEngine } from './optical-field.js';
import { mountFluidSplitters, type SplitterController } from './shell-splitters.js';
import {
  formatSignalLostNotice,
  normalizeSessionAliveResult,
  type SessionAliveProbe,
} from './session-probe.js';
import { ensureCortexStylesInjected } from './styles.js';
import { escapeHtml } from './svg-icons.js';

export interface CortexAppOptions {
  readonly container: HTMLElement;
  readonly store: CortexStore;
  readonly mode: 'workbench' | 'sidebar-panel';
  readonly invokeLlm?: LlmInvokeFn;
  readonly onPersist?: (
    graph: WorkspaceGraph,
    transcripts: Record<string, SessionTranscript>,
  ) => void;
  readonly onHostSessionSwitch?: (sessionId: string) => void;
  readonly onVerifySessionAlive?: SessionAliveProbe;
  readonly onArchiveSessions?: (sessionIds: readonly string[]) => void;
  readonly onDeleteSector?: (clusterId: string) => void;
  readonly onPowerChange?: (enabled: boolean) => void;
  readonly onManualCreateNode?: (
    req: ManualNodeCreateRequest,
  ) => Promise<ManualNodeCreateResult>;
  readonly onInferEdgeRelations?: (
    clusterId: string,
  ) => Promise<EdgeRelationInferActionResult>;
}

export class CortexApp {
  private readonly container: HTMLElement;
  private readonly store: CortexStore;
  private readonly mode: 'workbench' | 'sidebar-panel';
  private readonly options: CortexAppOptions;

  private monitorOn = true;
  private suspended = false;
  private dirtyWhileSuspended = false;
  private localVisor!: LocalVisorView;
  private macroArray!: MacroArrayView;
  private opticalField!: OpticalFieldEngine;
  private branchController: ConceptBranchController;
  private splitters: SplitterController | null = null;
  private selectionPill: SelectionPillController | null = null;
  private overlayEl!: HTMLElement;
  private toastEl!: HTMLElement;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private deleteSectorConfirmEl: HTMLElement | null = null;
  private deleteSectorConfirmCleanup: (() => void) | null = null;
  private unsubscribeStore: (() => void) | null = null;

  constructor(options: CortexAppOptions) {
    this.container = options.container;
    this.store = options.store;
    this.mode = options.mode;
    this.options = options;
    this.branchController = new ConceptBranchController(options.store, options.invokeLlm);

    const doc = options.container.ownerDocument;
    ensureCortexStylesInjected(doc);
    this.mount();
  }

  private mount(): void {
    const doc = this.container.ownerDocument;
    this.toastEl = doc.createElement('div');
    this.toastEl.className = 'crt-toast mono';
    doc.body.appendChild(this.toastEl);

    this.overlayEl = doc.createElement('div');
    this.overlayEl.className = 'global-overlay';
    doc.body.appendChild(this.overlayEl);

    let rightPanelEl: HTMLElement;

    if (this.mode === 'workbench') {
      this.container.innerHTML = `
        <div class="dsh-app cortex-root kb-on">
          <header class="dsh-menubar">
            <div class="mb-left">
              <span class="mb-brand">DeepSeek Harness</span>
              <span class="mb-menu">文件</span>
              <span class="mb-menu">编辑</span>
              <span class="mb-menu">视图</span>
              <span class="mb-menu">工作区</span>
            </div>
            <div class="mb-right">
              <button type="button" class="mon-power-btn mono on" data-wb-act="toggle-power" title="一键开关 CORTEX.CV（关闭即 0% 渲染开销并隐藏正文高亮）">
                <i class="mps-led"></i>
                <span>CORTEX.CV</span>
                <span class="mps-val">[ON]</span>
              </button>
            </div>
          </header>

          <div class="resize-hud mono"></div>

          <div class="dsh-grid">
            <aside class="dsh-left">
              <div class="left-head">
                <div class="left-head-row">
                  <span>ORIGIN 会话</span>
                  <span class="left-origin-badge mono left-root-total">32</span>
                </div>
                <input class="left-filter-inp mono" type="text" placeholder="⌕ 过滤 ORIGIN / C-编号…" />
              </div>
              <div class="left-root-list"></div>
            </aside>

            <div class="pane-splitter left-splitter" title="拖动调整左侧会话栏宽度"></div>

            <main class="dsh-center">
              <div class="chat-head">
                <div class="chat-head-title"></div>
                <div class="chat-head-meta mono"></div>
              </div>
              <div class="sel-pill">
                <button type="button" class="sel-native" data-sel-act="quote">引用</button>
                <button type="button" class="sel-crt-cell mono" data-sel-act="branch">[+ 划词分化新节点 ↗]</button>
                <button type="button" class="sel-crt-note mono" data-sel-act="note">[+ 添加笔记]</button>
              </div>
              <div class="chat-stream">
                <div class="stream-inner"></div>
              </div>
              <div class="dsh-composer-wrap">
                <div class="dsh-composer-inner">
                  <div class="dsh-composer-card">
                    <textarea class="dsh-textarea" placeholder="在当前独立节点会话中继续追问（Enter 发送，Shift+Enter 换行）…"></textarea>
                    <div class="dsh-comp-footer">
                      <div class="comp-left">
                        <span class="comp-ws-pill mono">GLOBAL // ~/.dsh/cortex-cv</span>
                        <button type="button" class="comp-quick-pill" data-wb-act="quick-ask">一键追问示例</button>
                      </div>
                      <button type="button" class="comp-send" data-wb-act="send" title="发送追问">↑</button>
                    </div>
                  </div>
                </div>
              </div>
            </main>

            <div class="pane-splitter right-splitter" title="拖动调整光学腔宽度（<150px 吸附 48px 脊柱，双击切换）"></div>

            <aside class="dsh-right" data-tier="md"></aside>
          </div>
        </div>
      `;

      const appEl = this.container.querySelector<HTMLElement>('.dsh-app')!;
      rightPanelEl = this.container.querySelector<HTMLElement>('.dsh-right')!;
      const leftSplitter = this.container.querySelector<HTMLElement>('.left-splitter')!;
      const rightSplitter = this.container.querySelector<HTMLElement>('.right-splitter')!;
      const hudEl = this.container.querySelector<HTMLElement>('.resize-hud');

      this.splitters = mountFluidSplitters({
        rootEl: appEl,
        rightPanelEl,
        leftSplitterEl: leftSplitter,
        rightSplitterEl: rightSplitter,
        hudEl,
        onTierChange: (tier: ResponsiveTier) => {
          this.localVisor?.setTier(tier);
          this.opticalField?.markInteractiveWake();
        },
        onResizeEnd: () => {
          this.localVisor?.applyTransform();
          this.opticalField?.markInteractiveWake();
        },
      });
    } else {
      this.container.innerHTML = `
        <div class="cortex-root kb-on" style="height:100%; width:100%; display:flex; flex-direction:column; overflow:hidden;">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; padding:4px 8px; background:#090d12; border-bottom:1px solid #18232c; flex-shrink:0;">
            <span class="mono" style="font-size:9px; font-weight:900; color:var(--ch-bone);">CORTEX.CV // LIVE</span>
            <div style="display:flex; align-items:center; gap:6px;">
              ${this.options.onDeleteSector ? '<button type="button" class="mon-power-btn mono" data-wb-act="delete-sector" title="删除当前分区（需二次确认）">删区</button>' : ''}
              <button type="button" class="mon-power-btn mono on" data-wb-act="toggle-power">
                <i class="mps-led"></i>
                <span class="mps-val">[ON]</span>
              </button>
            </div>
          </div>
          <aside class="dsh-right" data-tier="md" style="flex:1; min-height:0;"></aside>
        </div>
      `;
      rightPanelEl = this.container.querySelector<HTMLElement>('.dsh-right')!;
    }

    this.localVisor = new LocalVisorView(rightPanelEl, this.store, {
      onOpenGlobal: (expandAll) => this.macroArray.open(expandAll),
      onExpandFromSpine: () => this.splitters?.toggleSpineCollapse(),
      onWakeFromNative: () => this.setPowerEnabled(true),
      onToast: (msg) => this.showToast(msg),
      onInteract: () => this.opticalField?.markInteractiveWake(),
      onSessionsArchived: (sessionIds) => this.options.onArchiveSessions?.(sessionIds),
      onNodeActivated: (nodeId) => {
        const node = this.store.getNode(nodeId);
        const cl = node ? this.store.getCluster(node.cluster) : undefined;
        if (node && !cl?.signalLost) {
          this.switchHostSessionIfAlive(node.sessionId, node.id);
        }
        this.renderWorkbenchChrome(true);
      },
      onManualCreateNode: async (req) => {
        if (this.options.onManualCreateNode) {
          const res = await this.options.onManualCreateNode(req);
          if (res.created) {
            this.renderWorkbenchChrome(true);
          }
          return res;
        }
        const res = this.store.spawnOrTeleport({
          term: req.term,
          spawnKind: 'manual',
          edgeLabel: req.edgeLabel,
          parentNodeId: req.parentNodeId,
        });
        if (res.created) {
          this.renderWorkbenchChrome(true);
          return { created: true, nodeId: res.node.id };
        }
        return { created: false, error: `节点「${req.term}」已存在或当前扇区不可写入` };
      },
      onInferEdgeRelations: async (clusterId) => {
        if (this.options.onInferEdgeRelations) {
          return this.options.onInferEdgeRelations(clusterId);
        }
        const cl = this.store.getCluster(clusterId);
        const clusterNodes = this.store.getClusterNodes(clusterId);
        const nodeIds = new Set(clusterNodes.map((n) => n.id));
        const edges = this.store
          .getGraph()
          .edges.filter((e) => !e.cross && nodeIds.has(e.from) && nodeIds.has(e.to));
        if (edges.length === 0) {
          return { updatedCount: 0, totalEdges: 0, usedFallback: false };
        }
        const orderedNodes = [...clusterNodes].sort((a, b) =>
          a.id === cl?.rootId ? -1 : b.id === cl?.rootId ? 1 : 0,
        );
        const out = await inferEdgeRelations(
          {
            sectorSlogan: cl?.slogan ?? clusterId,
            nodes: orderedNodes.map((n) => {
              const tr = this.store.getTranscript(n.sessionId);
              const summary = tr.messages
                .slice(-4)
                .map((m) => m.text.trim())
                .filter(Boolean)
                .join(' ')
                .slice(0, 180);
              return {
                id: n.id,
                title: n.title,
                ...(n.note ? { note: n.note } : {}),
                ...(n.sourceExcerpt ? { sourceExcerpt: n.sourceExcerpt } : {}),
                ...(summary ? { summary } : {}),
              };
            }),
            edges: edges.map((e) => ({
              edgeId: e.id,
              from: e.from,
              to: e.to,
              currentLabel: e.label,
            })),
          },
          this.options.invokeLlm,
        );
        const updated = this.store.updateEdgeLabelsBatch(out.relations);
        return {
          updatedCount: updated.length,
          totalEdges: edges.length,
          usedFallback: out.usedFallback,
          ...(out.fallbackReason ? { fallbackReason: out.fallbackReason } : {}),
        };
      },
    });

    this.macroArray = new MacroArrayView(this.overlayEl, this.store, {
      ...(this.options.onVerifySessionAlive
        ? { onVerifySessionAlive: this.options.onVerifySessionAlive }
        : {}),
      onTeleportClose: (nodeId, resolvedSessionId) => {
        const prev = this.store.getActiveNodeOrNull();
        const res = this.store.teleportTo(nodeId);
        if (res.switchedCluster) {
          this.localVisor.vp.tx = 0;
          this.localVisor.vp.ty = 0;
        }
        const next = this.store.getActiveNodeOrNull();
        if (!next) return;
        const cl = this.store.getCluster(next.cluster);
        if (!cl?.signalLost) {
          this.options.onHostSessionSwitch?.(resolvedSessionId ?? next.sessionId);
        }
        this.localVisor.render(true);
        this.localVisor.launchReticleTo(prev, next);
        this.renderWorkbenchChrome(true);
        this.showToast(
          cl?.signalLost
            ? formatSignalLostNotice(next.id)
            : `TELEPORTED // 已从星域迁入 【${next.id}】`,
          cl?.signalLost ? 'warn' : 'info',
        );
      },
      onDeleteSector: (clusterId) => {
        if (this.options.onDeleteSector) {
          this.options.onDeleteSector(clusterId);
        } else {
          const removed = this.store.deleteSector(clusterId);
          if (removed && removed.childSessionIds.length > 0) {
            this.options.onArchiveSessions?.(removed.childSessionIds);
          }
        }
      },
      onToast: (msg, tone) => this.showToast(msg, tone),
      onInteract: () => this.opticalField?.markInteractiveWake(),
    });

    this.opticalField = new OpticalFieldEngine(this.store, this.localVisor, this.macroArray);
    this.opticalField.start();

    this.unsubscribeStore = this.store.subscribe((ev) => {
      // Never deep-clone/serialize or persist back to host during hydrate, pure teleport, or host-persisted spawn
      if (this.options.onPersist && !ev.skipPersist && ev.kind !== 'hydrate' && ev.kind !== 'teleport') {
        if (this.persistTimer !== null) clearTimeout(this.persistTimer);
        const flushPersist = () => {
          if (this.mode === 'sidebar-panel') {
            this.options.onPersist?.(this.store.getGraphSnapshot(), {});
          } else {
            const snap = this.store.getSnapshot();
            this.options.onPersist?.(snap.graph, snap.transcripts);
          }
        };
        if (ev.kind === 'prune' || ev.kind === 'gc' || ev.kind === 'note' || ev.kind === 'edge') {
          this.persistTimer = null;
          flushPersist();
        } else {
          this.persistTimer = setTimeout(() => {
            this.persistTimer = null;
            flushPersist();
          }, 450);
        }
      }

      if (this.suspended) {
        this.dirtyWhileSuspended = true;
        return;
      }

      // Skip DOM/SVG redraws while this sidebar pane is collapsed/hidden
      const isHidden =
        this.mode === 'sidebar-panel' &&
        (!this.container.isConnected ||
          (this.container.clientWidth === 0 || this.container.clientHeight === 0)) &&
        !this.macroArray.isOpen();
      if (isHidden) {
        this.dirtyWhileSuspended = true;
        return;
      }

      if (
        ev.kind === 'spawn' ||
        ev.kind === 'teleport' ||
        ((ev.kind === 'prune' || ev.kind === 'gc') && ev.prevNodeId)
      ) {
        this.opticalField.markSessionSwitchCooldown(160);
      }
      this.localVisor.render(ev.kind === 'spawn' || ev.kind === 'teleport' || ev.kind === 'prune');
      if (ev.kind === 'spawn' || ev.kind === 'teleport') {
        const next = this.store.getActiveNodeOrNull();
        const prev = ev.prevNodeId ? (this.store.getNode(ev.prevNodeId) ?? null) : null;
        if (next) this.localVisor.launchReticleTo(prev, next);
      }
      if (
        !ev.preserveCamera &&
        (ev.kind === 'spawn' ||
          ev.kind === 'edge' ||
          ev.kind === 'fold' ||
          ev.kind === 'prune' ||
          ev.kind === 'gc' ||
          ev.kind === 'sector-create')
      ) {
        this.localVisor.frameClusterSmooth();
      }
      if (this.macroArray.isOpen()) {
        this.macroArray.render();
      }
      this.renderWorkbenchChrome(false);
    });

    this.bindChromeEvents();
    this.renderWorkbenchChrome(false);
  }

  private bindChromeEvents(): void {
    this.container.addEventListener('click', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      const wbAct = target.closest<HTMLElement>('[data-wb-act]')?.dataset.wbAct;
      if (wbAct === 'toggle-power') {
        this.setPowerEnabled(!this.monitorOn);
        return;
      }
      if (wbAct === 'delete-sector') {
        const anchorBtn = target.closest<HTMLElement>('[data-wb-act="delete-sector"]');
        if (anchorBtn) {
          this.toggleDeleteSectorPopover(anchorBtn);
        }
        return;
      }
      if (wbAct === 'send') {
        void this.sendComposerMessage();
        return;
      }
      if (wbAct === 'quick-ask') {
        const cur = this.store.getActiveNode();
        const tr = this.store.getTranscript(cur.sessionId);
        const ta = this.container.querySelector<HTMLTextAreaElement>('.dsh-textarea');
        if (ta) {
          ta.value = tr.quickAsk ?? `请进一步展开「${cur.id}」的关键推导。`;
          void this.sendComposerMessage();
        }
        return;
      }

      const rootItem = target.closest<HTMLElement>('.root-item[data-root-id]');
      if (rootItem?.dataset.rootId) {
        this.teleportFromChrome(rootItem.dataset.rootId);
        return;
      }

      const backBtn = target.closest<HTMLElement>('[data-back-parent]');
      if (backBtn?.dataset.backParent) {
        this.teleportFromChrome(backBtn.dataset.backParent);
        return;
      }

      const termEl = target.closest<HTMLElement>('.term[data-term]');
      if (termEl?.dataset.term && this.monitorOn) {
        void this.handleTermBranchOrTeleport(termEl.dataset.term, '点词分化');
      }
    });

    if (this.mode === 'workbench') {
      const filterInp = this.container.querySelector<HTMLInputElement>('.left-filter-inp');
      filterInp?.addEventListener('input', () => this.renderLeftRoots());

      const ta = this.container.querySelector<HTMLTextAreaElement>('.dsh-textarea');
      ta?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          void this.sendComposerMessage();
        }
      });

      const streamEl = this.container.querySelector<HTMLElement>('.chat-stream');
      const centerEl = this.container.querySelector<HTMLElement>('.dsh-center');
      const pillEl = this.container.querySelector<HTMLElement>('.sel-pill');
      if (streamEl && centerEl && pillEl) {
        this.selectionPill = bindSelectionActionPill({
          streamEl,
          containerEl: centerEl,
          pillEl,
          isPluginEnabled: () => this.monitorOn,
          onQuote: (txt) => {
            if (ta) {
              ta.value = `针对“${txt}”，能再展开解释一下吗？`;
              ta.focus();
            }
          },
          onBranch: (term, excerpt) => {
            void this.handleTermBranchOrTeleport(term, '划词分化', excerpt);
          },
          onAddNote: (txt) => {
            const cur = this.store.getActiveNodeOrNull();
            if (!cur) return;
            if (this.store.appendNodeNote(cur.id, txt)) {
              this.revealActiveNodeNote(`NOTE_ADDED // 已添加笔记到【${cur.id}】`);
            }
          },
        });
      }
    }
  }

  revealActiveNodeNote(toastMessage?: string): void {
    this.localVisor.revealActiveNodeNote(false);
    if (toastMessage) {
      this.showToast(toastMessage);
    }
  }

  setSuspended(suspended: boolean): void {
    if (this.suspended === suspended) return;
    this.suspended = suspended;
    if (suspended) {
      this.opticalField.stop();
      return;
    }
    if (this.monitorOn) {
      this.opticalField.markInteractiveWake();
      this.opticalField.start();
    }
    if (this.dirtyWhileSuspended) {
      this.dirtyWhileSuspended = false;
      this.localVisor.render(false);
      if (this.macroArray.isOpen()) {
        this.macroArray.render();
      }
    }
  }

  setPowerEnabled(enabled: boolean): void {
    this.monitorOn = enabled;
    const rootEl = this.container.querySelector<HTMLElement>('.cortex-root');
    const gridEl = this.container.querySelector<HTMLElement>('.dsh-grid');
    const btn = this.container.querySelector<HTMLElement>('[data-wb-act="toggle-power"]');
    const val = btn?.querySelector('.mps-val');

    rootEl?.classList.toggle('kb-on', enabled);
    rootEl?.classList.toggle('kb-off', !enabled);
    gridEl?.classList.toggle('right-native', !enabled);
    btn?.classList.toggle('on', enabled);
    if (val) val.textContent = enabled ? '[ON]' : '[OFF]';

    if (!enabled) {
      this.macroArray.close();
      this.selectionPill?.hide();
    }
    this.localVisor.setMonitorEnabled(enabled);
    this.opticalField.setMonitorEnabled(enabled);
    this.options.onPowerChange?.(enabled);
    this.showToast(
      enabled
        ? 'CORTEX.CV // 光学监视腔与正文识词已激活'
        : 'CORTEX.CV // 已完整撤退休眠 (0% 渲染开销)',
    );
  }

  getRightWidth(): number {
    return this.splitters?.getRightWidth() ?? 496;
  }

  setRightWidth(widthPx: number): void {
    this.splitters?.setRightWidth(widthPx);
  }

  openMacroArray(expandAll = false): void {
    this.macroArray.open(expandAll);
  }

  private switchHostSessionIfAlive(sessionId: string, nodeLabel: string): void {
    const verify = this.options.onVerifySessionAlive;
    if (!verify) {
      this.options.onHostSessionSwitch?.(sessionId);
      return;
    }
    void Promise.resolve(verify(sessionId))
      .then((result) => {
        const probe = normalizeSessionAliveResult(result);
        if (!probe.alive) {
          this.localVisor.render(true);
          if (this.macroArray.isOpen()) this.macroArray.render();
          this.showToast(formatSignalLostNotice(nodeLabel, probe.reason), 'warn');
          return;
        }
        this.options.onHostSessionSwitch?.(probe.sessionId ?? sessionId);
      })
      .catch(() => {
        this.options.onHostSessionSwitch?.(sessionId);
      });
  }

  private teleportFromChrome(targetId: string): void {
    const prev = this.store.getActiveNode();
    const res = this.store.teleportTo(targetId);
    if (res.switchedCluster) {
      this.localVisor.vp.tx = 0;
      this.localVisor.vp.ty = 0;
    }
    const next = this.store.getActiveNode();
    const cl = this.store.getCluster(next.cluster);
    if (cl?.signalLost) {
      this.showToast(formatSignalLostNotice(next.id), 'warn');
    } else {
      this.switchHostSessionIfAlive(next.sessionId, next.id);
    }
    this.localVisor.render(true);
    this.localVisor.launchReticleTo(prev, next);
    this.renderWorkbenchChrome(true);
  }

  private async handleTermBranchOrTeleport(
    term: string,
    spawnKind: string,
    excerpt?: string,
  ): Promise<void> {
    if (!this.monitorOn) this.setPowerEnabled(true);
    const prev = this.store.getActiveNode();
    const res = await this.branchController.branchOrTeleport(term, spawnKind, excerpt);
    const next = this.store.getActiveNode();
    if (prev.cluster !== next.cluster) {
      this.localVisor.vp.tx = 0;
      this.localVisor.vp.ty = 0;
    }
    this.options.onHostSessionSwitch?.(next.sessionId);
    this.localVisor.render(true);
    this.localVisor.launchReticleTo(prev, next);
    this.renderWorkbenchChrome(true);
    this.showToast(
      res.created
        ? `SPAWNED // 已通过 [${res.promptId}] 隔离创建 0 轮节点【${res.nodeId}】`
        : `TELEPORTED // 已瞬移切入【${res.nodeId}】`,
    );
  }

  private async sendComposerMessage(): Promise<void> {
    const ta = this.container.querySelector<HTMLTextAreaElement>('.dsh-textarea');
    if (!ta) return;
    const text = ta.value.trim();
    if (!text) return;

    const cur = this.store.getActiveNode();
    const cl = this.store.getCluster(cur.cluster);
    ta.value = '';

    const reply = `收到！在 [${cl?.code ?? cur.cluster}]【${cur.id}】的独立会话中继续推演“${text}”：当前上下文与其他扇区严格隔离。相关核心概念可进一步下钻至「事件视界」、测地线或跨区对照全息原理与信息熵。`;
    const turn = this.store.recordUserTurn(cur.id, text, reply);
    this.opticalField.markInteractiveWake();
    this.localVisor.render(false);
    this.renderWorkbenchChrome(false);

    if (turn.stabilized) {
      this.showToast(`STABILIZED // 【${cur.id}】已转为存活节点`);
    }

    // Stage 3 async post-reply concept extraction via controlled prompt pipeline
    const extracted = await this.branchController.extractConceptsAsync(
      cur.id,
      turn.assistantMessageId,
      reply,
    );
    if (extracted.concepts.length > 0) {
      this.renderCenterChat(false);
    }
  }

  private renderWorkbenchChrome(animateChat: boolean): void {
    if (this.mode !== 'workbench') return;
    this.renderLeftRoots();
    this.renderCenterChat(animateChat);
  }

  private renderLeftRoots(): void {
    const totalEl = this.container.querySelector('.left-root-total');
    const listEl = this.container.querySelector('.left-root-list');
    if (!listEl) return;

    const query = this.container.querySelector<HTMLInputElement>('.left-filter-inp')?.value ?? '';
    const allRoots = this.store.getRootNodes();
    const filtered = this.store.getRootNodes(query);
    if (totalEl) totalEl.textContent = String(allRoots.length);

    const active = this.store.getActiveNode();
    listEl.innerHTML = filtered
      .map((r) => {
        const cl = this.store.getCluster(r.cluster);
        const cnt = this.store.getClusterNodes(r.cluster).length;
        const isAct = active.cluster === r.cluster;
        return `
          <div class="root-item ${isAct ? 'active' : ''}" data-root-id="${escapeHtml(r.id)}" title="[${escapeHtml(cl?.code ?? r.cluster)}] ${escapeHtml(r.title)}">
            <span class="root-title">
              <span class="mono" style="font-size:10px; color:#6d7888;">${escapeHtml(cl?.code ?? '')}</span>
              <span>${escapeHtml(r.id)}</span>
            </span>
            <span class="root-cnt mono">${cnt}</span>
          </div>
        `;
      })
      .join('');
  }

  private renderCenterChat(animateChat: boolean): void {
    const cur = this.store.getActiveNodeOrNull();
    if (!cur) return;
    const cl = this.store.getCluster(cur.cluster);
    const m = this.store.getNodeMetrics(cur.id);
    const tr = this.store.getTranscript(cur.sessionId);

    const headTitle = this.container.querySelector('.chat-head-title');
    const headMeta = this.container.querySelector('.chat-head-meta');
    if (headTitle) headTitle.textContent = cur.title;
    if (headMeta) {
      headMeta.textContent = `${cl?.code ?? cur.cluster} // ${cur.code} · SESSION ${cur.sessionId.slice(0, 18)}`;
    }

    const inner = this.container.querySelector<HTMLElement>('.stream-inner');
    if (!inner) return;
    if (animateChat) {
      inner.classList.remove('teleport-swap');
      void inner.offsetWidth;
      inner.classList.add('teleport-swap');
    }

    const existingNodeIds = new Set(this.store.getGraph().nodes.map((n) => n.id));
    const originStrip = !cur.isRoot && cur.parent
      ? `<div class="session-origin-strip ${m.ephemeral ? 'ephem' : ''} mono">
           <span>${m.ephemeral ? `◌ 0轮待定节点 · 分化自【${escapeHtml(cur.parent)}】` : `▣ 存活分支会话 · 分化自【${escapeHtml(cur.parent)}】(~${m.tokenEstimate} tok)`}</span>
           <button type="button" class="origin-back-btn mono" data-back-parent="${escapeHtml(cur.parent)}">← 返回【${escapeHtml(cur.parent)}】</button>
         </div>`
      : '';

    const msgHtml = tr.messages
      .map((msg) => {
        if (msg.role === 'user') {
          return `<div class="user-turn"><div class="user-bubble">${escapeHtml(msg.text)}</div><div class="user-time">刚刚</div></div>`;
        }
        const highlighted = renderHighlightedTextHtml(
          msg.text,
          msg.concepts ?? [],
          existingNodeIds,
          cur.id,
        );
        return `
          <div class="ai-turn">
            <div class="ai-status-row">
              <span>已完成 ⌄</span>
              <span class="mono" style="font-size:10px; color:#687280;">点击青/红词瞬移或衍生 · 划词可一键开分支</span>
            </div>
            <p>${highlighted}</p>
          </div>
        `;
      })
      .join('');

    inner.innerHTML = originStrip + msgHtml;
    const stream = this.container.querySelector<HTMLElement>('.chat-stream');
    if (stream) stream.scrollTop = stream.scrollHeight;
  }

  private closeDeleteSectorPopover(): void {
    if (this.deleteSectorConfirmCleanup) {
      this.deleteSectorConfirmCleanup();
      this.deleteSectorConfirmCleanup = null;
    }
    if (this.deleteSectorConfirmEl) {
      this.deleteSectorConfirmEl.remove();
      this.deleteSectorConfirmEl = null;
    }
  }

  private toggleDeleteSectorPopover(anchorBtn: HTMLElement): void {
    if (this.deleteSectorConfirmEl) {
      this.closeDeleteSectorPopover();
      return;
    }
    const curNode = this.store.getActiveNodeOrNull();
    const curCluster = curNode ? this.store.getCluster(curNode.cluster) : undefined;
    if (!curCluster) {
      this.showToast('STANDBY // 当前没有可删除的分区');
      return;
    }

    const doc = this.container.ownerDocument;
    const win = doc.defaultView;
    const curNodes = this.store.getClusterNodes(curCluster.id);
    const curClusterNodes = curNodes.length;
    const childCount = curNodes.filter((n) => !n.isRoot).length;
    const sectorTitle = curCluster.shortName || curCluster.rootId;

    const pop = doc.createElement('div');
    pop.className = 'cortex-reset-confirm-pop';
    const rect = anchorBtn.getBoundingClientRect();
    const popW = 296;
    const left = Math.max(
      12,
      Math.min((win?.innerWidth ?? 1280) - popW - 12, rect.right - popW),
    );
    const top = Math.min((win?.innerHeight ?? 800) - 180, rect.bottom + 8);
    pop.style.position = 'fixed';
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    pop.style.width = `${popW}px`;
    pop.style.zIndex = '100000';
    pop.style.background = '#080c10';
    pop.style.border = '1px solid #ff334b';
    pop.style.borderTop = '2px solid #ff334b';
    pop.style.boxShadow = '0 14px 36px rgba(0, 0, 0, 0.88)';
    pop.style.padding = '10px 12px';
    pop.style.color = '#e8ece6';
    pop.style.fontFamily = 'PingFang SC, Microsoft YaHei, sans-serif';

    const head = doc.createElement('div');
    head.className = 'mono';
    head.style.fontSize = '10px';
    head.style.fontWeight = '900';
    head.style.color = '#ff334b';
    head.style.letterSpacing = '0.06em';
    head.style.marginBottom = '6px';
    head.textContent = '! CONFIRM_DELETE // 删除当前分区确认';

    const desc = doc.createElement('div');
    desc.style.fontSize = '11.5px';
    desc.style.lineHeight = '1.5';
    desc.style.color = '#c7d3dc';
    desc.style.marginBottom = '10px';
    desc.textContent =
      childCount > 0
        ? `确定删除当前分区「${curCluster.code} ${sectorTitle}」（共 ${curClusterNodes} 个节点）吗？将仅移除本分区并归档其 ${childCount} 个衍生子会话，不影响其他分区（删除前自动备份至 graph.backup.json）。`
        : `确定删除当前分区「${curCluster.code} ${sectorTitle}」（仅根节点）吗？将仅移除本分区，不影响其他分区（删除前自动备份至 graph.backup.json）。`;

    const actions = doc.createElement('div');
    actions.style.display = 'flex';
    actions.style.flexWrap = 'wrap';
    actions.style.justifyContent = 'flex-end';
    actions.style.gap = '6px';

    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = '取消';
    cancelBtn.style.cssText =
      'padding:4px 10px; border:1px solid #2b3946; background:#0c1218; color:#9eb0bd; font-size:11px; font-weight:700; cursor:pointer;';
    cancelBtn.addEventListener('click', () => this.closeDeleteSectorPopover());

    const confirmBtn = doc.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.textContent = `确认删除 [${curCluster.code}]`;
    confirmBtn.style.cssText =
      'padding:4px 10px; border:1px solid #ff334b; background:#ff334b; color:#090507; font-size:11px; font-weight:900; cursor:pointer;';
    confirmBtn.addEventListener('click', () => {
      const cid = curCluster.id;
      const code = curCluster.code;
      this.closeDeleteSectorPopover();
      if (this.options.onDeleteSector) {
        this.options.onDeleteSector(cid);
      } else {
        const removed = this.store.deleteSector(cid);
        if (removed && removed.childSessionIds.length > 0) {
          this.options.onArchiveSessions?.(removed.childSessionIds);
        }
      }
      this.showToast(`DELETED // 已删除分区 ${code}`);
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(confirmBtn);
    pop.appendChild(head);
    pop.appendChild(desc);
    pop.appendChild(actions);
    doc.body.appendChild(pop);
    this.deleteSectorConfirmEl = pop;

    const onOutside = (ev: MouseEvent) => {
      const tgt = ev.target as Node | null;
      if (tgt && (pop.contains(tgt) || anchorBtn.contains(tgt))) return;
      this.closeDeleteSectorPopover();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') this.closeDeleteSectorPopover();
    };
    doc.addEventListener('mousedown', onOutside, true);
    doc.addEventListener('keydown', onKey, true);
    this.deleteSectorConfirmCleanup = () => {
      doc.removeEventListener('mousedown', onOutside, true);
      doc.removeEventListener('keydown', onKey, true);
    };
  }

  private showToast(msg: string, tone: 'info' | 'warn' = 'info'): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.toggle('is-warn', tone === 'warn');
    this.toastEl.classList.add('show');
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(
      () => {
        this.toastEl.classList.remove('show');
      },
      tone === 'warn' ? 3600 : 2600,
    );
  }

  destroy(): void {
    this.closeDeleteSectorPopover();
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    if (this.persistTimer !== null) clearTimeout(this.persistTimer);
    this.unsubscribeStore?.();
    this.selectionPill?.destroy();
    this.splitters?.destroy();
    this.opticalField.stop();
    this.localVisor.destroy();
    this.macroArray.destroy();
    this.overlayEl.remove();
    this.toastEl.remove();
  }
}
