import type { MacroTopologyMode } from '../contracts/bridge.schema.js';
import type { SectorCluster } from '../contracts/graph.schema.js';
import { buildGraphExportPayload, type GraphExportFormat } from '../core/graph-export.js';
import {
  COLLAPSED_CLUSTER_H,
  COLLAPSED_CLUSTER_W,
  computeAutoFitCamera,
  computeGlobalLayoutTargets,
  computeMacroClusterGeometry,
  type ClusterPositionTarget,
} from '../core/layout.js';
import type { CortexStore } from '../core/store.js';
import { clusterHasBridge, getClusterBridgePartners } from '../core/wafer.js';
import type { GlobalOpticSource } from './optical-field.js';
import {
  formatSignalLostNotice,
  normalizeSessionAliveResult,
  type SessionAliveProbe,
} from './session-probe.js';
import { bridgeIconHtml, bridgeIconSvgShapes, escapeHtml } from './svg-icons.js';

export const MACRO_BEACON_LOD_THRESHOLD = 0.52;

export function isMacroBeaconMode(k: number): boolean {
  return k < MACRO_BEACON_LOD_THRESHOLD;
}

export interface MacroArrayCallbacks {
  readonly onTeleportClose: (nodeId: string, resolvedSessionId?: string) => void;
  readonly onVerifySessionAlive?: SessionAliveProbe;
  readonly onDeleteSector?: (clusterId: string) => void;
  readonly onToast: (msg: string, tone?: 'info' | 'warn') => void;
  readonly onInteract: () => void;
}

export class MacroArrayView implements GlobalOpticSource {
  private readonly overlayEl: HTMLElement;
  private readonly store: CortexStore;
  private readonly callbacks: MacroArrayCallbacks;

  private topologyMode: MacroTopologyMode = 'matrix';
  private filterMode: 'all' | 'bridge' = 'all';
  private selectedNodeId: string;
  private pendingDeleteClusterId: string | null = null;
  private hoveredClusterId: string | null = null;
  private lastClickedNodeId: string | null = null;
  private lastClickedNodeMs = 0;
  private teleportVerifySeq = 0;
  private lastTeleportAttemptNodeId: string | null = null;
  private lastTeleportAttemptMs = 0;
  private activeNotebookClusterId: string | null = null;
  private activeNotebookNodeId: string | null = null;
  private notebookCollapsed = false;
  private notebookEditing = false;
  private pendingDeleteNoteNodeId: string | null = null;
  private sweepStartTime = -1;
  private morphActive = false;
  private waveTimers: ReturnType<typeof setTimeout>[] = [];

  private readonly centers = new Map<string, { cx: number; cy: number }>();
  private targets = new Map<string, ClusterPositionTarget>();

  private readonly vp = {
    tx: 40,
    ty: 40,
    k: 0.72,
    targetTx: 40,
    targetTy: 40,
    targetK: 0.72,
    animating: false,
  };

  private dragging = false;
  private dragLastX = 0;
  private dragLastY = 0;
  private mounted = false;
  private exportMenuOpen = false;
  private readonly onWindowMouseUpBound: () => void;
  private readonly onDocMouseDownBound: (ev: MouseEvent) => void;
  private readonly onKeyDownBound: (ev: KeyboardEvent) => void;

  constructor(overlayEl: HTMLElement, store: CortexStore, callbacks: MacroArrayCallbacks) {
    this.overlayEl = overlayEl;
    this.store = store;
    this.callbacks = callbacks;
    this.selectedNodeId = store.getActiveNodeOrNull()?.id ?? '';

    this.onWindowMouseUpBound = () => {
      this.dragging = false;
    };
    this.onDocMouseDownBound = (ev) => {
      if (!this.exportMenuOpen) return;
      const target = ev.target as Element | null;
      if (target?.closest('.gl-export-wrap')) return;
      this.setExportMenuOpen(false);
    };
    this.onKeyDownBound = (ev) => {
      if (ev.key === 'Escape' && this.isOpen()) {
        if (this.exportMenuOpen) {
          this.setExportMenuOpen(false);
          return;
        }
        if (this.pendingDeleteClusterId) {
          this.pendingDeleteClusterId = null;
          this.renderDeleteModal();
          return;
        }
        if (this.notebookEditing) {
          this.notebookEditing = false;
          this.renderNotebook(true);
          return;
        }
        if (this.pendingDeleteNoteNodeId) {
          this.pendingDeleteNoteNodeId = null;
          this.renderNotebook(true);
          return;
        }
        this.close();
      }
    };
  }

  private ensureMounted(): void {
    if (this.mounted) return;
    this.mounted = true;
    this.mountSkeleton();
    this.recomputeLayout(true);
    this.bindEvents();
  }

  isOpen(): boolean {
    return this.mounted && this.overlayEl.classList.contains('open');
  }

  getCanvas(): HTMLCanvasElement | null {
    if (!this.mounted) return null;
    return this.overlayEl.querySelector<HTMLCanvasElement>('.global-optic-canvas');
  }

  getViewport(): { tx: number; ty: number; k: number } {
    return { tx: this.vp.tx, ty: this.vp.ty, k: this.vp.k };
  }

  getTopologyMode(): MacroTopologyMode {
    return this.topologyMode;
  }

  getClusterCenter(clusterId: string): { cx: number; cy: number } {
    const cur = this.centers.get(clusterId);
    if (cur) return cur;
    const t = this.targets.get(clusterId);
    if (t) return { cx: t.tx, cy: t.ty };
    return { cx: 200, cy: 200 };
  }

  getSweepStartTime(): number {
    return this.sweepStartTime;
  }

  clearSweepIfExpired(nowMs: number): void {
    if (this.sweepStartTime > 0 && nowMs - this.sweepStartTime > 2200) {
      this.sweepStartTime = -1;
      this.overlayEl.querySelector('[data-gl-act="sweep"]')?.classList.remove('sweeping');
    }
  }

  open(expandAllImmediately = false): void {
    this.ensureMounted();
    this.callbacks.onInteract();
    this.selectedNodeId = this.store.getActiveNodeOrNull()?.id ?? '';
    this.pendingDeleteClusterId = null;
    this.setExportMenuOpen(false);
    this.overlayEl.classList.add('open');
    this.recomputeLayout(true);
    requestAnimationFrame(() => {
      if (expandAllImmediately) {
        this.triggerWaveExpandAll();
      } else {
        this.autoFitCamera(false);
        this.render();
      }
    });
  }

  close(): void {
    this.clearWaveTimers();
    this.setExportMenuOpen(false);
    this.overlayEl.classList.remove('open');
  }

  private clearWaveTimers(): void {
    for (const t of this.waveTimers) clearTimeout(t);
    this.waveTimers = [];
  }

  private mountSkeleton(): void {
    this.overlayEl.innerHTML = `
      <div class="global-glass">
        <div class="gl-top">
          <div class="gl-brand disp">
            <span>▣</span>
            <span>CORTEX.CV // MACRO ARRAY</span>
          </div>
          <div class="gl-mid">
            <div class="gl-mid-btns mono">
              <input class="gl-search-inp mono" type="text" placeholder="⌕ 检索扇区 / 节点…" />
              <button type="button" class="gl-tool-btn act" data-gl-flt="all">全部</button>
              <button type="button" class="gl-tool-btn" data-gl-flt="bridge">${bridgeIconHtml()}<span>跨区关联簇</span></button>
              <span class="gl-divider"></span>
              <button type="button" class="gl-tool-btn em-expand" data-gl-act="expand-all">[+] 展开全部</button>
              <button type="button" class="gl-tool-btn" data-gl-act="collapse-all">[−] 全部封装</button>
              <span class="gl-divider"></span>
              <button type="button" class="gl-tool-btn act" data-gl-topo="matrix">芯片矩阵</button>
              <button type="button" class="gl-tool-btn" data-gl-topo="constellation">引力星团</button>
              <button type="button" class="gl-tool-btn em-sweep" data-gl-act="sweep">◈ 跨区脉冲巡检</button>
              <button type="button" class="gl-tool-btn" data-gl-act="fit">适屏</button>
              <span class="gl-divider"></span>
              <div class="gl-export-wrap" data-interactive="1">
                <button type="button" class="gl-tool-btn em-export" data-gl-act="export-toggle" aria-haspopup="menu" aria-expanded="false" title="导出宏观星域图谱 (GraphML / JSON Canvas)">导出 ▾</button>
                <div class="gl-export-menu" role="menu" hidden>
                  <button type="button" class="gl-export-item mono" role="menuitem" data-gl-export="graphml">
                    <span class="gl-export-item-title">GraphML</span>
                    <span class="gl-export-item-ext">.graphml</span>
                  </button>
                  <button type="button" class="gl-export-item mono" role="menuitem" data-gl-export="json-canvas">
                    <span class="gl-export-item-title">JSON Canvas</span>
                    <span class="gl-export-item-ext">.canvas</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div class="gl-top-right mono">
            <span class="gl-top-stats"></span>
            <button type="button" class="gl-close-btn mono" data-gl-act="close">[关闭 ESC]</button>
          </div>
        </div>

        <div class="gl-stage">
          <canvas class="optic-canvas global-optic-canvas"></canvas>
          <svg class="global-graph-svg"></svg>
          <div class="gl-cursor-probe mono">GLOBAL_XY [0000, 0000] · SCALE 72%</div>

          <div class="gl-right-hud-stack">
            <div class="gl-notebook-panel" data-interactive="1" hidden></div>
            <div class="gl-inspector-dock" data-interactive="1">
              <div class="gl-insp-head mono">
                <span class="gl-insp-code"></span>
                <span class="gl-turns-lbl"></span>
              </div>
              <div class="gl-insp-card"></div>
              <div class="gl-insp-msg-scroll"></div>
            </div>
          </div>
        </div>

        <div class="gl-del-modal-backdrop" hidden></div>
      </div>
    `;
  }

  private bindEvents(): void {
    this.overlayEl.addEventListener('click', (ev) => {
      const target = ev.target as Element | null;
      if (!target) return;

      if (this.exportMenuOpen && !target.closest('.gl-export-wrap')) {
        this.setExportMenuOpen(false);
      }

      const exportEl = target.closest<HTMLElement>('[data-gl-export]');
      if (exportEl) {
        const fmt = exportEl.dataset.glExport;
        this.setExportMenuOpen(false);
        if (fmt === 'graphml' || fmt === 'json-canvas') {
          this.exportGraph(fmt);
        }
        return;
      }

      const actEl = target.closest<HTMLElement>('[data-gl-act]');
      if (actEl) {
        const act = actEl.dataset.glAct;
        if (act === 'close') this.close();
        else if (act === 'expand-all') this.triggerWaveExpandAll();
        else if (act === 'collapse-all') this.triggerWaveCollapseAll();
        else if (act === 'sweep') this.triggerNeuralSweep();
        else if (act === 'fit') this.autoFitCamera(true);
        else if (act === 'export-toggle') this.setExportMenuOpen(!this.exportMenuOpen);
        else if (act === 'teleport') {
          this.tryTeleportNode(this.selectedNodeId);
        }
        return;
      }

      const fltEl = target.closest<HTMLElement>('[data-gl-flt]');
      if (fltEl) {
        const mode = fltEl.dataset.glFlt;
        if (mode === 'all' || mode === 'bridge') {
          this.filterMode = mode;
          this.overlayEl.querySelectorAll<HTMLElement>('[data-gl-flt]').forEach((b) => {
            b.classList.toggle('act', b.dataset.glFlt === mode);
          });
          this.recomputeLayout(false);
          this.autoFitCamera(true);
          this.render();
        }
        return;
      }

      const topoEl = target.closest<HTMLElement>('[data-gl-topo]');
      if (topoEl) {
        const mode = topoEl.dataset.glTopo;
        if (mode === 'matrix' || mode === 'constellation') {
          this.setTopologyMode(mode);
        }
        return;
      }

      const delReqEl = target.closest<Element>('[data-gl-del-req]');
      if (delReqEl) {
        const cid = delReqEl.getAttribute('data-gl-del-req');
        if (cid) {
          const cl = this.store.getCluster(cid);
          if (cl) {
            this.pendingDeleteClusterId = cid;
            this.renderDeleteModal();
          }
        }
        return;
      }

      const delConfirmEl = target.closest<Element>('[data-gl-del-confirm]');
      if (delConfirmEl) {
        const cid = delConfirmEl.getAttribute('data-gl-del-confirm');
        if (cid) {
          const cl = this.store.getCluster(cid);
          this.pendingDeleteClusterId = null;
          this.renderDeleteModal();
          if (this.callbacks.onDeleteSector) {
            this.callbacks.onDeleteSector(cid);
          } else {
            this.store.deleteSector(cid);
          }
          this.selectedNodeId = this.store.getActiveNodeOrNull()?.id ?? '';
          this.recomputeLayout(false);
          this.autoFitCamera(true);
          this.render();
          this.callbacks.onToast(`DELETED // 已删除扇区 [${cl?.code ?? cid}]`);
        }
        return;
      }

      const nbSelEl = target.closest<HTMLElement>('[data-gl-nb-select]');
      if (nbSelEl?.dataset.glNbSelect) {
        const nid = nbSelEl.dataset.glNbSelect;
        this.activeNotebookNodeId = nid;
        this.notebookEditing = false;
        this.pendingDeleteNoteNodeId = null;
        this.selectedNodeId = nid;
        this.syncSelectedNodeHighlight();
        this.renderInspector();
        return;
      }

      const nbActEl = target.closest<HTMLElement>('[data-gl-nb-act]');
      if (nbActEl?.dataset.glNbAct) {
        const act = nbActEl.dataset.glNbAct;
        const nid = this.activeNotebookNodeId;
        if (act === 'toggle-collapse') {
          this.notebookCollapsed = !this.notebookCollapsed;
          if (this.notebookCollapsed) {
            this.notebookEditing = false;
            this.pendingDeleteNoteNodeId = null;
          }
          this.renderNotebook(true);
        } else if (act === 'edit' && nid) {
          this.notebookCollapsed = false;
          this.notebookEditing = true;
          this.pendingDeleteNoteNodeId = null;
          this.renderNotebook(true);
          this.focusNotebookTextarea();
        } else if (act === 'cancel') {
          this.notebookEditing = false;
          this.pendingDeleteNoteNodeId = null;
          this.renderNotebook(true);
        } else if (act === 'save' && nid) {
          this.saveActiveNotebookEdit();
        } else if (act === 'del-req' && nid) {
          this.notebookEditing = false;
          this.pendingDeleteNoteNodeId = nid;
          this.renderNotebook(true);
        } else if (act === 'del-cancel') {
          this.pendingDeleteNoteNodeId = null;
          this.renderNotebook(true);
        } else if (act === 'del-confirm' && nid) {
          this.pendingDeleteNoteNodeId = null;
          this.notebookEditing = false;
          this.store.setNodeNote(nid, '');
          this.activeNotebookNodeId = null;
          this.render();
          this.callbacks.onToast(`NOTE_DELETED // 已删除【${nid}】笔记`);
        }
        return;
      }

      const delCancelEl = target.closest<Element>('[data-gl-del-cancel]');
      if (delCancelEl || target.classList.contains('gl-del-modal-backdrop')) {
        this.pendingDeleteClusterId = null;
        this.renderDeleteModal();
        return;
      }

      const foldBtn = target.closest<Element>('[data-gl-fold]');
      if (foldBtn) {
        const cid = foldBtn.getAttribute('data-gl-fold');
        if (cid) {
          const cl = this.store.getCluster(cid);
          if (cl) this.selectedNodeId = cl.rootId;
          this.pendingDeleteClusterId = null;
          this.toggleSectorFold(cid);
        }
        return;
      }

      const nodeEl = target.closest<Element>('[data-gl-node]');
      if (nodeEl) {
        const nid = nodeEl.getAttribute('data-gl-node');
        if (nid) {
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const isRapidDbl =
            ev.detail >= 2 || (this.lastClickedNodeId === nid && now - this.lastClickedNodeMs < 400);
          if (isRapidDbl) {
            this.lastClickedNodeId = null;
            this.lastClickedNodeMs = 0;
            this.tryTeleportNode(nid);
            return;
          }
          this.lastClickedNodeId = nid;
          this.lastClickedNodeMs = now;
          this.selectedNodeId = nid;
          this.pendingDeleteClusterId = null;
          // Update selection highlight & inspector in-place without tearing down SVG DOM
          // so native dblclick and hover resonance stay 100% intact!
          this.syncSelectedNodeHighlight();
          this.renderInspector();
        }
      }
    });

    this.overlayEl.addEventListener('dblclick', (ev) => {
      const target = ev.target as Element | null;
      if (target?.closest('.gl-nb-text')) {
        if (this.activeNotebookNodeId) {
          this.notebookEditing = true;
          this.pendingDeleteNoteNodeId = null;
          this.renderNotebook(true);
          this.focusNotebookTextarea();
        }
        return;
      }
      const nodeEl = target?.closest<Element>('[data-gl-node]');
      if (!nodeEl) return;
      const nid = nodeEl.getAttribute('data-gl-node');
      if (!nid) return;
      this.lastClickedNodeId = null;
      this.lastClickedNodeMs = 0;
      this.tryTeleportNode(nid);
    });

    this.overlayEl.addEventListener('keydown', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target?.classList.contains('gl-nb-textarea')) return;
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        this.saveActiveNotebookEdit();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.notebookEditing = false;
        this.renderNotebook(true);
      }
    });

    this.overlayEl
      .querySelector<HTMLInputElement>('.gl-search-inp')
      ?.addEventListener('input', () => this.render());

    const stageEl = this.overlayEl.querySelector<HTMLElement>('.gl-stage');
    if (stageEl) {
      stageEl.addEventListener(
        'wheel',
        (ev) => {
          if ((ev.target as Element | null)?.closest('.gl-right-hud-stack')) {
            ev.stopPropagation();
            return;
          }
          ev.preventDefault();
          this.callbacks.onInteract();
          this.vp.animating = false;
          const rect = stageEl.getBoundingClientRect();
          const mx = ev.clientX - rect.left;
          const my = ev.clientY - rect.top;
          const wx = (mx - this.vp.tx) / this.vp.k;
          const wy = (my - this.vp.ty) / this.vp.k;
          const newK = Math.max(0.24, Math.min(2.5, this.vp.k * (ev.deltaY < 0 ? 1.13 : 0.885)));
          this.vp.tx = mx - wx * newK;
          this.vp.ty = my - wy * newK;
          this.vp.k = newK;
          this.applyTransformOnly();
        },
        { passive: false },
      );

      stageEl.addEventListener('mousedown', (ev) => {
        if ((ev.target as Element | null)?.closest('[data-interactive]')) return;
        this.callbacks.onInteract();
        this.vp.animating = false;
        this.dragging = true;
        this.dragLastX = ev.clientX;
        this.dragLastY = ev.clientY;
      });

      stageEl.addEventListener('mousemove', (ev) => {
        this.callbacks.onInteract();
        const rect = stageEl.getBoundingClientRect();
        if (this.dragging) {
          this.vp.tx += ev.clientX - this.dragLastX;
          this.vp.ty += ev.clientY - this.dragLastY;
          this.dragLastX = ev.clientX;
          this.dragLastY = ev.clientY;
          this.applyTransformOnly();
        }
        const gx = Math.round((ev.clientX - rect.left - this.vp.tx) / this.vp.k);
        const gy = Math.round((ev.clientY - rect.top - this.vp.ty) / this.vp.k);
        const target = ev.target as Element | null;
        const sectorG = target?.closest<Element>('.gl-sector-g[data-cid]');
        this.applySectorHoverResonance(sectorG?.getAttribute('data-cid') ?? null);

        const probeEl = this.overlayEl.querySelector('.gl-cursor-probe');
        if (probeEl) {
          const tip =
            target?.closest('[data-probe]')?.getAttribute('data-probe') ??
            'MACRO_ARRAY // 点「[+] 展开全部」波浪解封 · 悬停扇区点亮跨区共振';
          const lodTag = isMacroBeaconMode(this.vp.k) ? ' [BEACON LOD]' : '';
          probeEl.innerHTML = `GLOBAL_XY <span style="color:var(--ch-acid)">[${String(gx).padStart(4, '0')}, ${String(gy).padStart(4, '0')}]</span> · SCALE ${Math.round(this.vp.k * 100)}%${lodTag} // ${escapeHtml(tip)}`;
        }
      });

      stageEl.addEventListener('mouseleave', () => {
        this.applySectorHoverResonance(null);
      });
    }

    const doc = this.overlayEl.ownerDocument;
    const win = doc.defaultView ?? window;
    win.addEventListener('mouseup', this.onWindowMouseUpBound);
    doc.addEventListener('mousedown', this.onDocMouseDownBound);
    doc.addEventListener('keydown', this.onKeyDownBound);
  }

  private syncSelectedNodeHighlight(): void {
    const svg = this.overlayEl.querySelector<SVGSVGElement>('.global-graph-svg');
    if (!svg) return;
    svg.querySelectorAll<Element>('.gl-chip-g[data-gl-node]').forEach((el) => {
      el.classList.toggle('is-gl-selected', el.getAttribute('data-gl-node') === this.selectedNodeId);
    });
  }

  private applySectorHoverResonance(cid: string | null): void {
    this.hoveredClusterId = cid;
    const svg = this.overlayEl.querySelector<SVGSVGElement>('.global-graph-svg');
    if (!svg) return;
    if (!cid) {
      svg.classList.remove('has-gl-hover');
      svg.querySelectorAll('.gl-hl').forEach((el) => el.classList.remove('gl-hl'));
      return;
    }
    const graph = this.store.getGraph();
    const partners = getClusterBridgePartners(cid, graph.nodes, graph.edges);
    partners.add(cid);
    svg.classList.add('has-gl-hover');
    svg.querySelectorAll<Element>('.gl-sector-g').forEach((g) => {
      const gCid = g.getAttribute('data-cid') ?? '';
      g.classList.toggle('gl-hl', partners.has(gCid));
    });
    svg.querySelectorAll<Element>('.gl-cross-g').forEach((cg) => {
      const ca = cg.getAttribute('data-ca') ?? '';
      const cb = cg.getAttribute('data-cb') ?? '';
      cg.classList.toggle('gl-hl', ca === cid || cb === cid);
    });
  }

  setTopologyMode(mode: MacroTopologyMode): void {
    this.topologyMode = mode;
    this.overlayEl.querySelectorAll<HTMLElement>('[data-gl-topo]').forEach((b) => {
      b.classList.toggle('act', b.dataset.glTopo === mode);
    });
    this.recomputeLayout(false);
    this.autoFitCamera(true);
    this.callbacks.onToast(
      mode === 'constellation'
        ? 'CONSTELLATION_MORPH // 引力星团拓扑：跨区核心枢纽向内聚拢，独立课题双环排布'
        : 'DIE_MATRIX_MORPH // 芯片阵列拓扑：6 列弹性行列防重叠对齐',
    );
  }

  triggerWaveExpandAll(): void {
    this.clearWaveTimers();
    const clusters = this.store.getClusters();
    const alreadyOpen = new Set(clusters.filter((c) => !c.collapsed).map((c) => c.id));
    for (const c of clusters) this.store.setClusterCollapsed(c.id, false);
    this.recomputeLayout(false);
    this.autoFitCamera(true);

    for (const c of clusters) {
      if (!alreadyOpen.has(c.id)) this.store.setClusterCollapsed(c.id, true);
    }
    clusters.forEach((cl, i) => {
      const delay = ((i % 6) + Math.floor(i / 6)) * 28;
      this.waveTimers.push(
        setTimeout(() => {
          this.store.setClusterCollapsed(cl.id, false);
          this.recomputeLayout(false);
          this.callbacks.onInteract();
          this.render();
        }, delay),
      );
    });

    this.syncExpandButtons(true);
    this.callbacks.onToast(
      `FULL_ARRAY_UNSEALED // 波浪级联解封全部 ${clusters.length} 个扇区 (${this.store.getGraph().nodes.length} 节点在线)`,
    );
  }

  triggerWaveCollapseAll(): void {
    this.clearWaveTimers();
    const clusters = this.store.getClusters();
    clusters.forEach((cl, i) => {
      const delay = Math.max(0, (5 - (i % 6) + (5 - Math.floor(i / 6))) * 18);
      this.waveTimers.push(
        setTimeout(() => {
          this.store.setClusterCollapsed(cl.id, true);
          this.recomputeLayout(false);
          if (i === 0) this.autoFitCamera(true);
          this.callbacks.onInteract();
          this.render();
        }, delay),
      );
    });
    this.syncExpandButtons(false);
    this.callbacks.onToast(`ALL_SEALED // 已将全部 ${clusters.length} 个扇区封装回记忆卡匣`);
  }

  triggerNeuralSweep(): void {
    this.sweepStartTime = performance.now();
    this.callbacks.onInteract();
    this.overlayEl.querySelector('[data-gl-act="sweep"]')?.classList.add('sweeping');
    const brCnt = this.store.getGraph().edges.filter((e) => e.cross).length;
    this.callbacks.onToast(`NEURAL_SWEEP // 声呐扫描脉冲发射，正在巡检 ${brCnt} 条跨扇区通路…`);
  }

  private toggleSectorFold(cid: string): void {
    this.callbacks.onInteract();
    this.store.toggleClusterFold(cid);
    const clusters = this.store.getClusters();
    const allOpen = clusters.every((c) => !c.collapsed);
    this.syncExpandButtons(allOpen);
    this.recomputeLayout(false);
    this.render();
  }

  private syncExpandButtons(allOpen: boolean): void {
    this.overlayEl.querySelector('[data-gl-act="expand-all"]')?.classList.toggle('act', allOpen);
    this.overlayEl.querySelector('[data-gl-act="collapse-all"]')?.classList.toggle('act', !allOpen);
  }

  recomputeLayout(snapImmediate: boolean): void {
    this.store.syncAllClusterMacroGeometry();
    const graph = this.store.getGraph();
    const clusters = this.store.getClusters();
    this.targets = computeGlobalLayoutTargets(clusters, graph.nodes, graph.edges, this.topologyMode);
    for (const cl of clusters) {
      const t = this.targets.get(cl.id);
      if (!t) continue;
      if (snapImmediate || !this.centers.has(cl.id)) {
        this.centers.set(cl.id, { cx: t.tx, cy: t.ty });
      }
    }
    if (!snapImmediate) {
      this.morphActive = true;
      this.callbacks.onInteract();
    }
  }

  autoFitCamera(animate: boolean): void {
    const stageEl = this.overlayEl.querySelector<HTMLElement>('.gl-stage');
    if (!stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const visible = this.getVisibleClusters();
    const fit = computeAutoFitCamera(visible, this.targets, rect.width, rect.height);
    if (animate) {
      this.vp.targetK = fit.k;
      this.vp.targetTx = fit.tx;
      this.vp.targetTy = fit.ty;
      this.vp.animating = true;
      this.morphActive = true;
      this.callbacks.onInteract();
    } else {
      this.vp.k = fit.k;
      this.vp.tx = fit.tx;
      this.vp.ty = fit.ty;
      this.vp.animating = false;
      this.applyTransformOnly();
    }
  }

  stepMorphIfNeeded(): boolean {
    if (!this.morphActive) return false;
    let moving = false;
    for (const cl of this.store.getClusters()) {
      const target = this.targets.get(cl.id);
      const cur = this.centers.get(cl.id);
      if (!target || !cur) continue;
      const dx = target.tx - cur.cx;
      const dy = target.ty - cur.cy;
      if (Math.abs(dx) > 0.4 || Math.abs(dy) > 0.4) {
        cur.cx += dx * 0.22;
        cur.cy += dy * 0.22;
        moving = true;
      } else {
        cur.cx = target.tx;
        cur.cy = target.ty;
      }
    }

    if (this.vp.animating) {
      const dk = this.vp.targetK - this.vp.k;
      const dtx = this.vp.targetTx - this.vp.tx;
      const dty = this.vp.targetTy - this.vp.ty;
      if (Math.abs(dk) > 0.002 || Math.abs(dtx) > 0.5 || Math.abs(dty) > 0.5) {
        this.vp.k += dk * 0.2;
        this.vp.tx += dtx * 0.2;
        this.vp.ty += dty * 0.2;
        moving = true;
      } else {
        this.vp.k = this.vp.targetK;
        this.vp.tx = this.vp.targetTx;
        this.vp.ty = this.vp.targetTy;
        this.vp.animating = false;
      }
    }

    this.render();
    if (!moving) this.morphActive = false;
    return moving;
  }

  private getVisibleClusters(): SectorCluster[] {
    const graph = this.store.getGraph();
    const activeCl = this.store.getActiveNodeOrNull()?.cluster ?? '';
    return this.store.getClusters().filter((cl) => {
      if (this.filterMode === 'bridge') {
        return cl.id === activeCl || clusterHasBridge(cl.id, graph.nodes, graph.edges);
      }
      return true;
    });
  }

  private applyTransformOnly(): void {
    const vpG = this.overlayEl.querySelector<SVGGElement>('.global-viewport-g');
    if (vpG) {
      vpG.setAttribute(
        'transform',
        `translate(${this.vp.tx.toFixed(1)}, ${this.vp.ty.toFixed(1)}) scale(${this.vp.k.toFixed(3)})`,
      );
    }
    const prevBeacon = this.overlayEl.dataset.beaconLod === '1';
    const nextBeacon = isMacroBeaconMode(this.vp.k);
    if (prevBeacon !== nextBeacon) {
      this.render();
    }
  }

  private getGlobalEndpoint(nodeId: string): { x: number; y: number } {
    const node = this.store.getNode(nodeId);
    if (!node) return { x: 0, y: 0 };
    const cl = this.store.getCluster(node.cluster);
    const pos = this.getClusterCenter(node.cluster);
    if (!cl || cl.collapsed) return { x: pos.cx, y: pos.cy };
    return { x: pos.cx + node.relGX, y: pos.cy + node.relGY };
  }

  render(): void {
    const stageEl = this.overlayEl.querySelector<HTMLElement>('.gl-stage');
    const svg = this.overlayEl.querySelector<SVGSVGElement>('.global-graph-svg');
    if (!stageEl || !svg) return;

    const rect = stageEl.getBoundingClientRect();
    if (rect.width && rect.height) {
      svg.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
    }

    const beaconMode = isMacroBeaconMode(this.vp.k);
    this.overlayEl.dataset.beaconLod = beaconMode ? '1' : '0';

    const q = (this.overlayEl.querySelector<HTMLInputElement>('.gl-search-inp')?.value ?? '')
      .trim()
      .toLowerCase();

    const graph = this.store.getGraph();
    const activeNode = this.store.getActiveNodeOrNull();
    const allClusters = this.store.getClusters();
    const unsealedCount = allClusters.filter((c) => !c.collapsed).length;
    const crossEdges = graph.edges.filter((e) => e.cross);

    const fltAllBtn = this.overlayEl.querySelector('[data-gl-flt="all"]');
    if (fltAllBtn) fltAllBtn.textContent = `全部 (${allClusters.length})`;
    const statsEl = this.overlayEl.querySelector('.gl-top-stats');
    if (statsEl) {
      statsEl.textContent = `${allClusters.length} SECTORS (${unsealedCount} OPEN) · ${graph.nodes.length} NODES · ${crossEdges.length} BRIDGES`;
    }

    if (allClusters.length === 0 || !activeNode) {
      svg.innerHTML = `<text x="50%" y="50%" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="12" font-weight="800" fill="#8297a8">NO SECTORS // 当前工作区尚无 CORTEX 知识区</text>`;
      this.renderInspector();
      return;
    }

    const visibleClusters = this.getVisibleClusters();
    const visSet = new Set(visibleClusters.map((c) => c.id));

    const parts: string[] = [
      `<defs>
        <pattern id="gAcidScan" width="6" height="2" patternUnits="userSpaceOnUse"><rect width="6" height="2" fill="#c8ff00"/><rect width="6" height="0.7" y="1.3" fill="#9ecc00"/></pattern>
        <pattern id="gBoneScan" width="6" height="2" patternUnits="userSpaceOnUse"><rect width="6" height="2" fill="#e8ece6"/><rect width="6" height="0.7" y="1.3" fill="#cfd6cd"/></pattern>
      </defs>
      <g class="global-viewport-g" transform="translate(${this.vp.tx.toFixed(1)}, ${this.vp.ty.toFixed(1)}) scale(${this.vp.k.toFixed(3)})">`,
    ];

    // 1. Cross-sector amber telemetry buses
    for (const e of crossEdges) {
      const aNode = this.store.getNode(e.from);
      const bNode = this.store.getNode(e.to);
      if (!aNode || !bNode) continue;
      if (!visSet.has(aNode.cluster) || !visSet.has(bNode.cluster)) continue;
      const pA = this.getGlobalEndpoint(e.from);
      const pB = this.getGlobalEndpoint(e.to);
      const mx = (pA.x + pB.x) * 0.5;
      const my = (pA.y + pB.y) * 0.5;
      const k1x = pA.x + (pB.x - pA.x) * 0.25;
      const k2x = pA.x + (pB.x - pA.x) * 0.75;
      const tagW = Math.max(82, e.label.length * 11 + 26);

      parts.push(`
        <g class="gl-cross-g" data-ca="${escapeHtml(aNode.cluster)}" data-cb="${escapeHtml(bNode.cluster)}">
          <path d="M ${pA.x.toFixed(1)} ${pA.y.toFixed(1)} L ${k1x.toFixed(1)} ${pA.y.toFixed(1)} L ${k2x.toFixed(1)} ${pB.y.toFixed(1)} L ${pB.x.toFixed(1)} ${pB.y.toFixed(1)}"
                fill="none" stroke="#ff881a" stroke-width="${beaconMode ? 2.6 : 1.6}" stroke-dasharray="12 3" opacity="0.88"/>
          <rect x="${(k1x - 2).toFixed(1)}" y="${(pA.y - 2).toFixed(1)}" width="4" height="4" fill="#ff881a"/>
          <rect x="${(k2x - 2).toFixed(1)}" y="${(pB.y - 2).toFixed(1)}" width="4" height="4" fill="#ff881a"/>
          ${
            beaconMode
              ? ''
              : `<rect x="${(mx - tagW * 0.5).toFixed(1)}" y="${(my - 10).toFixed(1)}" width="${tagW}" height="20" fill="#080d12" stroke="#ff881a" stroke-width="1.2"/>
                 <rect x="${(mx - tagW * 0.5).toFixed(1)}" y="${(my - 10).toFixed(1)}" width="3" height="20" fill="#ff881a"/>
                 ${bridgeIconSvgShapes(mx - tagW * 0.5 + 8, my, '#ff881a')}
                 <text x="${(mx + 6).toFixed(1)}" y="${(my + 3.2).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.4" font-weight="900" fill="#ff881a">${escapeHtml(e.label)}</text>`
          }
        </g>
      `);
    }

    // 2. Sectors (collapsed cassette OR expanded circuit board)
    for (const cl of visibleClusters) {
      const pos = this.getClusterCenter(cl.id);
      const cNodes = this.store.getClusterNodes(cl.id);
      const isCurCluster = cl.id === activeNode.cluster;
      const brCnt = getClusterBridgePartners(cl.id, graph.nodes, graph.edges).size;
      const matchesQuery =
        !q ||
        cl.code.toLowerCase().includes(q) ||
        cl.shortName.toLowerCase().includes(q) ||
        (cl.workspaceTitle?.toLowerCase().includes(q) ?? false) ||
        cNodes.some((n) => n.id.toLowerCase().includes(q));
      const dimOp = matchesQuery ? 1 : 0.18;

      const isSignalLost = cl.signalLost === true;

      if (cl.collapsed) {
        const w = COLLAPSED_CLUSTER_W;
        const h = COLLAPSED_CLUSTER_H;
        const x0 = pos.cx - w * 0.5;
        const y0 = pos.cy - h * 0.5;
        const borderCol = isSignalLost
          ? '#ff334b'
          : isCurCluster
            ? '#c8ff00'
            : brCnt > 0
              ? '#ff881a'
              : '#2c4152';
        const segW = Math.min(18, Math.floor((w - 22) / Math.max(1, cNodes.length)) - 2);

        const pixelBar = cNodes
          .map((n, idx) => {
            const m = this.store.getNodeMetrics(n.id);
            const col = isSignalLost
              ? '#ff334b'
              : n.id === activeNode.id
                ? '#c8ff00'
                : n.isRoot
                  ? '#e8ece6'
                  : m.ephemeral
                    ? '#ff334b'
                    : '#2ce6a8';
            return `<rect x="${(x0 + 11 + idx * (segW + 2)).toFixed(1)}" y="${(y0 + h - 13).toFixed(1)}" width="${Math.max(4, segW)}" height="5" fill="${col}"/>`;
          })
          .join('');

        parts.push(`
          <g class="gl-sector-g" data-cid="${escapeHtml(cl.id)}" opacity="${dimOp}">
            <g data-interactive="1" data-gl-fold="${escapeHtml(cl.id)}" data-probe="CASSETTE [${escapeHtml(cl.code)} ${escapeHtml(cl.shortName)}]${isSignalLost ? ' · SIGNAL LOST (根会话已归档或删除)' : ''} · 点击解封展开内部 ${cNodes.length} 个节点" style="cursor:pointer;">
              <rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${w}" height="${h}" fill="${isSignalLost ? '#16090d' : '#091017'}" stroke="${borderCol}" stroke-width="${isCurCluster || isSignalLost ? 2 : 1.2}" ${isSignalLost ? 'stroke-dasharray="8 3"' : ''}/>
              <rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="4" height="${h}" fill="${borderCol}"/>
              <text x="${(x0 + 11).toFixed(1)}" y="${(y0 + 17).toFixed(1)}" font-family="JetBrains Mono, monospace" font-size="9" font-weight="900" fill="${isSignalLost ? '#ff334b' : isCurCluster ? '#c8ff00' : '#e8ece6'}">${escapeHtml(cl.code)} // ${isSignalLost ? 'SIGNAL LOST' : escapeHtml(cl.enTag)}</text>
              <text x="${(x0 + w - 12).toFixed(1)}" y="${(y0 + 17).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="8.2" font-weight="900" fill="${isSignalLost ? '#ff6b7d' : '#2ce6a8'}">[+] ${cNodes.length}N</text>
              <text x="${(x0 + 11).toFixed(1)}" y="${(y0 + 38).toFixed(1)}" font-family="Bahnschrift, PingFang SC, Microsoft YaHei" font-size="14" font-weight="900" fill="${isSignalLost ? '#ffd0d6' : '#e8ece6'}">${escapeHtml(cl.shortName)}</text>
              ${
                beaconMode
                  ? ''
                  : `<text x="${(x0 + 11).toFixed(1)}" y="${(y0 + 56).toFixed(1)}" font-family="JetBrains Mono, monospace" font-size="8.2" fill="${isSignalLost ? '#ff6b7d' : '#8297a8'}">${isSignalLost ? '丢失信号 · 根会话已归档或删除' : `ORIGIN: ${escapeHtml(cl.rootId)}`}</text>`
              }
              ${
                brCnt > 0
                  ? `<g transform="translate(${(x0 + w - 42).toFixed(1)}, ${(y0 + 44).toFixed(1)})">${bridgeIconSvgShapes(0, 4, '#ff881a')}<text x="14" y="7" font-family="JetBrains Mono, monospace" font-size="8.2" font-weight="900" fill="#ff881a">${brCnt}</text></g>`
                  : ''
              }
              ${pixelBar}
            </g>
          </g>
        `);
        continue;
      }

      // Expanded sector: clean industrial editorial card with integrated ORIGIN hero + branch-grouped blocks
      const geom = computeMacroClusterGeometry(cNodes, cl.rootId);
      const w = geom.w;
      const h = geom.h;
      const x0 = pos.cx - w * 0.5;
      const y0 = pos.cy - h * 0.5;
      const accentCol = isSignalLost
        ? '#ff334b'
        : isCurCluster
          ? '#c8ff00'
          : brCnt > 0
            ? '#ff881a'
            : '#2ce6a8';
      const frameStroke = isSignalLost
        ? 'rgba(255, 51, 75, 0.72)'
        : isCurCluster
          ? 'rgba(200, 255, 0, 0.52)'
          : '#1c2b38';
      const innerParts: string[] = [
        `<g class="gl-sector-g" data-cid="${escapeHtml(cl.id)}" opacity="${dimOp}">`,
        `<rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${w}" height="${h}" rx="2" fill="${isSignalLost ? 'rgba(22, 9, 13, 0.96)' : 'rgba(8, 14, 20, 0.96)'}" stroke="${frameStroke}" stroke-width="${isCurCluster || isSignalLost ? 1.4 : 1}"/>`,
        `<rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${w}" height="2.2" fill="${accentCol}"/>`,
      ];

      // Optional eyebrow above standalone L1 leaf chips
      if (geom.leafStripY !== null && !beaconMode) {
        innerParts.push(
          `<text x="${(x0 + 16).toFixed(1)}" y="${(pos.cy + geom.leafStripY).toFixed(1)}" font-family="JetBrains Mono, monospace" font-size="7.4" font-weight="800" fill="#5b7285" letter-spacing="0.4">L1 // 独立分支</text>`,
        );
      }

      // Recessed branch sub-panel frames (drawn beneath branch headers & chips)
      for (const grp of geom.branchGroups) {
        const gx = pos.cx + grp.x;
        const gy = pos.cy + grp.y;
        innerParts.push(
          `<rect x="${gx.toFixed(1)}" y="${gy.toFixed(1)}" width="${grp.w}" height="${grp.h}" rx="2" fill="#0b131b" stroke="#172531" stroke-width="1"/>`,
          `<rect x="${gx.toFixed(1)}" y="${gy.toFixed(1)}" width="2" height="${grp.h}" fill="#23574c"/>`,
        );
      }

      // Render integrated ORIGIN hero, branch headers, and compact single-line node chips
      for (const rect of geom.nodeRects) {
        const n = this.store.getNode(rect.id);
        if (!n) continue;
        const ngx = pos.cx + rect.relGX;
        const ngy = pos.cy + rect.relGY;
        const nx0 = ngx - rect.w * 0.5;
        const ny0 = ngy - rect.h * 0.5;
        const isSel = n.id === this.selectedNodeId;
        const isAct = n.id === activeNode.id;
        const m = this.store.getNodeMetrics(n.id);
        const hasNote = Boolean(n.note && n.note.trim().length > 0);

        if (rect.kind === 'root-hero') {
          const heroFill = isAct
            ? '#c8ff00'
            : isSignalLost
              ? '#1a0a0f'
              : '#0e1720';
          const titleCol = isAct ? '#050804' : isSignalLost ? '#ffd0d6' : '#eff4f8';
          const metaCol = isAct ? '#2a3600' : isSignalLost ? '#ff6b7d' : '#73899b';
          const heroTitle =
            cl.shortName.length > 16 ? `${cl.shortName.slice(0, 16)}…` : cl.shortName;
          const foldBtnX = nx0 + rect.w - 36;
          const foldBtnY = ny0 + 15;
          const foldCx = foldBtnX + 12;
          const foldCy = foldBtnY + 12;
          const foldIconCol = isAct ? '#050804' : '#9bb4c7';
          innerParts.push(`
            <g class="gl-chip-g ${isSel ? 'is-gl-selected' : ''}" data-interactive="1" data-gl-node="${escapeHtml(n.id)}" data-probe="ORIGIN [${escapeHtml(cl.code)} ${escapeHtml(n.id)}] · 单击预览 · 双击迁入根会话" style="cursor:pointer;">
              <rect x="${(nx0 + 1).toFixed(1)}" y="${(ny0 + 2.2).toFixed(1)}" width="${(rect.w - 2).toFixed(1)}" height="${(rect.h - 2.2).toFixed(1)}" fill="${heroFill}"/>
              <line x1="${nx0.toFixed(1)}" y1="${(ny0 + rect.h).toFixed(1)}" x2="${(nx0 + rect.w).toFixed(1)}" y2="${(ny0 + rect.h).toFixed(1)}" stroke="${isAct ? '#a3cf00' : '#1b2c3a'}" stroke-width="1"/>
              <rect class="gl-sel-ring" x="${(nx0 + 2).toFixed(1)}" y="${(ny0 + 3).toFixed(1)}" width="${(rect.w - 4).toFixed(1)}" height="${(rect.h - 4).toFixed(1)}" fill="none" stroke="${isAct ? '#050804' : '#c8ff00'}" stroke-width="1.5"/>
              <text x="${(nx0 + 16).toFixed(1)}" y="${(ny0 + 18).toFixed(1)}" font-family="JetBrains Mono, monospace" font-size="7.8" font-weight="800" fill="${metaCol}">${escapeHtml(cl.code)} // ORIGIN · ${cNodes.length} 节点${brCnt > 0 ? ` · ${brCnt} 跨区` : ''}${isSignalLost ? ' · 丢失信号' : ''}</text>
              <text x="${(nx0 + 16).toFixed(1)}" y="${(ny0 + 40).toFixed(1)}" font-family="Bahnschrift, PingFang SC, Microsoft YaHei" font-size="16" font-weight="900" fill="${titleCol}">${escapeHtml(heroTitle)}</text>
            </g>
            <g class="gl-head-btn" data-interactive="1" data-gl-fold="${escapeHtml(cl.id)}" data-probe="收起 ${escapeHtml(cl.code)} 为记忆卡匣" style="cursor:pointer;">
              <rect x="${foldBtnX.toFixed(1)}" y="${foldBtnY.toFixed(1)}" width="24" height="24" rx="2" fill="${isAct ? 'rgba(5,8,4,0.14)' : '#121e29'}" stroke="${isAct ? 'rgba(5,8,4,0.36)' : '#253849'}" stroke-width="0.95"/>
              <path d="M ${(foldCx - 4.5).toFixed(1)} ${(foldCy - 3.6).toFixed(1)} L ${(foldCx + 4.5).toFixed(1)} ${(foldCy - 3.6).toFixed(1)} M ${(foldCx - 4.2).toFixed(1)} ${(foldCy + 2.8).toFixed(1)} L ${foldCx.toFixed(1)} ${(foldCy - 1.2).toFixed(1)} L ${(foldCx + 4.2).toFixed(1)} ${(foldCy + 2.8).toFixed(1)}" fill="none" stroke="${foldIconCol}" stroke-width="1.45" stroke-linecap="square" stroke-linejoin="miter"/>
            </g>
          `);
          continue;
        }

        if (rect.kind === 'branch-head') {
          const headFill = isAct
            ? '#c8ff00'
            : m.ephemeral
              ? '#1c0b10'
              : '#101b25';
          const barCol = isAct ? '#050804' : m.ephemeral ? '#ff334b' : '#2ce6a8';
          const txtCol = isAct ? '#050804' : m.ephemeral ? '#ffd0d6' : '#ebf2f7';
          const subCol = isAct ? '#2a3600' : '#6f879a';
          const maxChars = rect.w >= 260 ? 13 : 8;
          const labelName = n.id.length > maxChars ? `${n.id.slice(0, maxChars)}…` : n.id;
          const rightMeta = `${rect.childCount + 1}N`;
          innerParts.push(`
            <g class="gl-chip-g ${isSel ? 'is-gl-selected' : ''}" data-interactive="1" data-gl-node="${escapeHtml(n.id)}" data-probe="BRANCH [${escapeHtml(cl.code)} · ${escapeHtml(n.code)} ${escapeHtml(n.id)}] · 含 ${rect.childCount} 个下级节点 · 单击预览 · 双击迁入" style="cursor:pointer;">
              <rect x="${(nx0 + 1).toFixed(1)}" y="${(ny0 + 1).toFixed(1)}" width="${(rect.w - 2).toFixed(1)}" height="${(rect.h - 1).toFixed(1)}" fill="${headFill}"/>
              <rect x="${nx0.toFixed(1)}" y="${ny0.toFixed(1)}" width="2.5" height="${rect.h}" fill="${barCol}"/>
              <line x1="${nx0.toFixed(1)}" y1="${(ny0 + rect.h).toFixed(1)}" x2="${(nx0 + rect.w).toFixed(1)}" y2="${(ny0 + rect.h).toFixed(1)}" stroke="#1c2f3e" stroke-width="1"/>
              <rect class="gl-sel-ring" x="${(nx0 + 1).toFixed(1)}" y="${(ny0 + 1).toFixed(1)}" width="${(rect.w - 2).toFixed(1)}" height="${(rect.h - 2).toFixed(1)}" fill="none" stroke="${isAct ? '#050804' : '#c8ff00'}" stroke-width="1.5"/>
              <text x="${(nx0 + 10).toFixed(1)}" y="${(ny0 + 19).toFixed(1)}" font-family="Bahnschrift, PingFang SC, Microsoft YaHei" font-size="12" font-weight="900" fill="${txtCol}">${escapeHtml(labelName)}</text>
              ${
                beaconMode
                  ? ''
                  : `<text x="${(nx0 + rect.w - 9).toFixed(1)}" y="${(ny0 + 18.5).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="7.6" font-weight="800" fill="${subCol}">${escapeHtml(rightMeta)}</text>`
              }
            </g>
          `);
          continue;
        }

        // Compact single-line chip ('chip' or 'leaf-chip')
        const chipFill = isAct
          ? '#c8ff00'
          : m.ephemeral
            ? '#1a0a0f'
            : '#101a24';
        const chipStroke = isAct
          ? '#c8ff00'
          : m.ephemeral
            ? 'rgba(255, 51, 75, 0.55)'
            : '#203242';
        const barCol = isAct ? '#050804' : m.ephemeral ? '#ff334b' : '#2ce6a8';
        const txtCol = isAct ? '#050804' : m.ephemeral ? '#ffd0d6' : '#e2edf5';
        const tagCol = isAct ? '#2a3600' : m.ephemeral ? '#ff6b7c' : '#6c8599';
        const maxChars = rect.w >= 156 ? 8 : 6;
        const shortName = n.id.length > maxChars ? `${n.id.slice(0, maxChars)}…` : n.id;
        const rightTag = m.ephemeral ? '0T' : `L${rect.depth}`;
        innerParts.push(`
          <g class="gl-chip-g ${isSel ? 'is-gl-selected' : ''}" data-interactive="1" data-gl-node="${escapeHtml(n.id)}" data-probe="NODE [${escapeHtml(cl.code)} · ${escapeHtml(n.code)} ${escapeHtml(n.id)}] · L${rect.depth}${hasNote ? ' · 含笔记' : ''} · 单击预览 · 双击迁入会话" style="cursor:pointer;">
            <rect class="gl-chip-bg" x="${nx0.toFixed(1)}" y="${ny0.toFixed(1)}" width="${rect.w}" height="${rect.h}" rx="1.5" fill="${chipFill}" stroke="${chipStroke}" stroke-width="0.95"/>
            <rect x="${nx0.toFixed(1)}" y="${(ny0 + 0.5).toFixed(1)}" width="2.4" height="${(rect.h - 1).toFixed(1)}" fill="${barCol}"/>
            <text x="${(nx0 + 9).toFixed(1)}" y="${(ny0 + 19).toFixed(1)}" font-family="Bahnschrift, PingFang SC, Microsoft YaHei" font-size="11.5" font-weight="800" fill="${txtCol}">${escapeHtml(shortName)}</text>
            ${
              beaconMode
                ? ''
                : `${hasNote ? `<rect x="${(nx0 + rect.w - 30).toFixed(1)}" y="${(ny0 + 12.5).toFixed(1)}" width="4.5" height="4.5" fill="${isAct ? '#050804' : '#2ce6a8'}"/>` : ''}<text x="${(nx0 + rect.w - 7).toFixed(1)}" y="${(ny0 + 18.5).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="7.4" font-weight="800" fill="${tagCol}">${rightTag}</text>`
            }
          </g>
        `);
      }

      innerParts.push('</g>');
      parts.push(innerParts.join(''));
    }

    parts.push('</g>');
    svg.innerHTML = parts.join('');
    this.applySectorHoverResonance(this.hoveredClusterId);
    this.renderInspector();
  }

  private renderInspector(): void {
    const node = this.store.getNode(this.selectedNodeId) ?? this.store.getActiveNodeOrNull();
    const codeEl = this.overlayEl.querySelector<HTMLElement>('.gl-insp-code');
    const cardEl = this.overlayEl.querySelector<HTMLElement>('.gl-insp-card');
    const turnsEl = this.overlayEl.querySelector<HTMLElement>('.gl-turns-lbl');
    const scrollEl = this.overlayEl.querySelector<HTMLElement>('.gl-insp-msg-scroll');

    if (!node) {
      if (codeEl) codeEl.textContent = 'STANDBY // 0 SECTORS';
      if (cardEl) {
        cardEl.innerHTML = `<div class="mono" style="font-size:10px; color:var(--cv-ink-muted);">暂无扇区，点击输入框下方「CORTEX 图谱」创建首个知识区。</div>`;
      }
      if (turnsEl) turnsEl.textContent = '0 MSGS';
      if (scrollEl) {
        scrollEl.hidden = true;
        scrollEl.innerHTML = '';
      }
      this.renderNotebook(false);
      this.renderDeleteModal();
      return;
    }

    const cl = this.store.getCluster(node.cluster);
    if (!cl) return;
    const m = this.store.getNodeMetrics(node.id);
    const tr = this.store.getTranscript(node.sessionId);
    const isSignalLost = cl.signalLost === true;

    if (codeEl) {
      codeEl.textContent = `${cl.code} (${cl.idx}/${this.store.getClusters().length}) // ${node.code}${isSignalLost ? ' · SIGNAL LOST' : ''}`;
    }
    if (turnsEl) {
      turnsEl.textContent = `${node.userTurns}T`;
      turnsEl.classList.remove('is-note');
    }
    if (cardEl) {
      const primaryBtn = isSignalLost
        ? `<span class="gls-signal-lost-pill mono">SIGNAL LOST · 根会话已归档或删除</span>`
        : `<button type="button" class="gls-teleport-btn mono" data-gl-act="teleport">迁入此独立会话 ↗</button>`;
      const deleteBtn = `<button type="button" class="gls-del-btn mono" data-gl-del-req="${escapeHtml(cl.id)}">删除此区</button>`;

      cardEl.innerHTML = `
        <div class="gl-insp-title disp" style="color:${isSignalLost ? '#ffd0d6' : 'var(--ch-bone)'};">${escapeHtml(node.id)}</div>
        <div class="gl-insp-meta mono" style="color:${isSignalLost || m.ephemeral ? 'var(--ch-decay)' : 'var(--ch-bio)'};">
          ${escapeHtml(cl.code)} ${escapeHtml(cl.shortName)}${cl.workspaceTitle ? ` · @${escapeHtml(cl.workspaceTitle)}` : ''} · ${node.isRoot ? 'ORIGIN (L0)' : `L${m.depth}`} · 下级:${m.childrenCount} · 跨区:${m.crossCount}${isSignalLost ? ' · 丢失信号' : ''}
        </div>
        <div class="gls-insp-actions">
          ${primaryBtn}
          ${deleteBtn}
        </div>
      `;
    }

    if (scrollEl) {
      if (tr.messages.length > 0) {
        scrollEl.hidden = false;
        scrollEl.innerHTML = tr.messages
          .slice(-2)
          .map(
            (msg) => `
            <div class="gl-insp-msg-row">
              <span class="mono" style="font-size:8px; color:${msg.role === 'user' ? 'var(--ch-acid)' : 'var(--ch-bio)'}; margin-right:6px;">${msg.role.toUpperCase()}</span>
              <span>${escapeHtml(msg.text)}</span>
            </div>
          `,
          )
          .join('');
      } else {
        scrollEl.hidden = true;
        scrollEl.innerHTML = '';
      }
    }

    this.renderNotebook(false);
    this.renderDeleteModal();
  }

  private focusNotebookTextarea(): void {
    const ta = this.overlayEl.querySelector<HTMLTextAreaElement>('.gl-nb-textarea');
    if (!ta) return;
    ta.focus();
    const len = ta.value.length;
    ta.setSelectionRange(len, len);
  }

  private saveActiveNotebookEdit(): void {
    const nid = this.activeNotebookNodeId;
    if (!nid) return;
    const ta = this.overlayEl.querySelector<HTMLTextAreaElement>('.gl-nb-textarea');
    const raw = ta ? ta.value : '';
    const trimmed = raw.trim();
    this.notebookEditing = false;
    this.pendingDeleteNoteNodeId = null;
    this.store.setNodeNote(nid, raw);
    if (!trimmed) {
      this.activeNotebookNodeId = null;
    }
    this.render();
    this.callbacks.onToast(
      trimmed ? `NOTE_SAVED // 已保存【${nid}】笔记` : `NOTE_DELETED // 已清空【${nid}】笔记`,
    );
  }

  private renderNotebook(forceRedraw: boolean): void {
    const stackEl = this.overlayEl.querySelector<HTMLElement>('.gl-right-hud-stack');
    const panelEl = this.overlayEl.querySelector<HTMLElement>('.gl-notebook-panel');
    if (!panelEl) return;

    const selectedNode = this.store.getNode(this.selectedNodeId) ?? this.store.getActiveNodeOrNull();
    const cl = selectedNode ? this.store.getCluster(selectedNode.cluster) : undefined;
    if (!selectedNode || !cl) {
      panelEl.hidden = true;
      panelEl.innerHTML = '';
      panelEl.classList.remove('is-collapsed');
      stackEl?.classList.remove('has-notebook', 'is-nb-collapsed');
      this.activeNotebookClusterId = null;
      this.activeNotebookNodeId = null;
      this.notebookEditing = false;
      this.pendingDeleteNoteNodeId = null;
      return;
    }

    const notedNodes = this.store
      .getClusterNodes(cl.id)
      .filter((n) => Boolean(n.note && n.note.trim().length > 0));

    if (notedNodes.length === 0) {
      panelEl.hidden = true;
      panelEl.innerHTML = '';
      panelEl.classList.remove('is-collapsed');
      stackEl?.classList.remove('has-notebook', 'is-nb-collapsed');
      this.activeNotebookClusterId = cl.id;
      this.activeNotebookNodeId = null;
      this.notebookEditing = false;
      this.pendingDeleteNoteNodeId = null;
      return;
    }

    const clusterSwitched = this.activeNotebookClusterId !== cl.id;
    this.activeNotebookClusterId = cl.id;
    if (clusterSwitched) {
      this.notebookEditing = false;
      this.pendingDeleteNoteNodeId = null;
    }

    // If user clicked a noted node in this sector, focus its note directly; otherwise keep current or fall back to first
    if (selectedNode.note && selectedNode.note.trim().length > 0 && !this.notebookEditing) {
      this.activeNotebookNodeId = selectedNode.id;
    }
    if (
      !this.activeNotebookNodeId ||
      !notedNodes.some((n) => n.id === this.activeNotebookNodeId)
    ) {
      this.activeNotebookNodeId = notedNodes[0]!.id;
      this.notebookEditing = false;
      this.pendingDeleteNoteNodeId = null;
    }

    const curNoteNode = notedNodes.find((n) => n.id === this.activeNotebookNodeId) ?? notedNodes[0]!;
    const preserveEditor =
      !forceRedraw &&
      !clusterSwitched &&
      this.notebookEditing &&
      panelEl.dataset.nbNodeId === curNoteNode.id &&
      Boolean(panelEl.querySelector('.gl-nb-textarea'));

    panelEl.hidden = false;
    panelEl.dataset.nbNodeId = curNoteNode.id;
    panelEl.classList.toggle('is-collapsed', this.notebookCollapsed);
    stackEl?.classList.add('has-notebook');
    stackEl?.classList.toggle('is-nb-collapsed', this.notebookCollapsed);

    if (preserveEditor) return;

    const noteContent = (curNoteNode.note ?? '').trim();
    const confirmingDel = this.pendingDeleteNoteNodeId === curNoteNode.id;

    const iconEditSvg =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M11.2 2.4L13.6 4.8L5.6 12.8H3.2V10.4L11.2 2.4Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="miter"/><path d="M9.6 4L12 6.4" stroke="currentColor" stroke-width="1.35"/></svg>';
    const iconTrashSvg =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 4.5H13M6 4.5V3H10V4.5M4.5 4.5L5 13H11L11.5 4.5M7 7V10.8M9 7V10.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="square"/></svg>';
    const iconCheckSvg =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" stroke-linejoin="miter"/></svg>';
    const iconCloseSvg =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>';
    const iconFoldDownSvg =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 6L8 10.5L12.5 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter"/></svg>';
    const iconExpandUpSvg =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 10L8 5.5L12.5 10" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter"/></svg>';

    const collapseBtn = `<button type="button" class="gl-nb-icon-btn" data-gl-nb-act="toggle-collapse" title="${this.notebookCollapsed ? '向上展开笔记' : '向下折叠笔记'}" aria-label="${this.notebookCollapsed ? '向上展开笔记' : '向下折叠笔记'}">${this.notebookCollapsed ? iconExpandUpSvg : iconFoldDownSvg}</button>`;

    const headControls = this.notebookCollapsed
      ? collapseBtn
      : this.notebookEditing
        ? `
          <button type="button" class="gl-nb-icon-btn" data-gl-nb-act="cancel" title="取消编辑 (Esc)" aria-label="取消编辑">${iconCloseSvg}</button>
          <button type="button" class="gl-nb-icon-btn is-primary" data-gl-nb-act="save" title="保存笔记 (Ctrl+Enter)" aria-label="保存笔记">${iconCheckSvg}</button>
          ${collapseBtn}
        `
        : confirmingDel
          ? `
            <button type="button" class="gl-nb-icon-btn" data-gl-nb-act="del-cancel" title="取消删除 (Esc)" aria-label="取消删除">${iconCloseSvg}</button>
            <button type="button" class="gl-nb-icon-btn is-danger-solid" data-gl-nb-act="del-confirm" title="确认删除此笔记" aria-label="确认删除此笔记">${iconCheckSvg}</button>
            ${collapseBtn}
          `
          : `
            <button type="button" class="gl-nb-icon-btn" data-gl-nb-act="edit" title="编辑笔记" aria-label="编辑笔记">${iconEditSvg}</button>
            <button type="button" class="gl-nb-icon-btn is-danger" data-gl-nb-act="del-req" title="删除笔记" aria-label="删除笔记">${iconTrashSvg}</button>
            ${collapseBtn}
          `;

    const listHtml = notedNodes
      .map((n) => {
        const isActItem = n.id === curNoteNode.id;
        return `
          <button type="button" class="gl-nb-item ${isActItem ? 'act' : ''}" data-gl-nb-select="${escapeHtml(n.id)}" title="${escapeHtml(n.id)}">
            <span class="gl-nb-item-name">${escapeHtml(n.id)}</span>
            <span class="gl-nb-item-code mono">${escapeHtml(n.code)}</span>
          </button>
        `;
      })
      .join('');

    const rightBodyHtml = this.notebookEditing
      ? `
          <textarea class="gl-nb-textarea" placeholder="编辑节点笔记（Ctrl+Enter 保存，Esc 取消）…">${escapeHtml(curNoteNode.note ?? '')}</textarea>
          <div class="gl-nb-foot mono">CTRL+ENTER 保存 · ESC 取消</div>
        `
      : `
          <div class="gl-nb-text" title="双击进入编辑">${escapeHtml(noteContent)}</div>
        `;

    panelEl.innerHTML = `
      <div class="gl-nb-head">
        <button type="button" class="gl-nb-title gl-nb-title-btn mono" data-gl-nb-act="toggle-collapse" title="${this.notebookCollapsed ? '点击向上展开笔记' : '点击向下折叠笔记'}">NOTEBOOK // ${escapeHtml(cl.code)} 笔记 (${notedNodes.length})</button>
        <div class="gl-nb-actions">${headControls}</div>
      </div>
      <div class="gl-nb-split">
        <div class="gl-nb-list">${listHtml}</div>
        <div class="gl-nb-pane">
          <div class="gl-nb-pane-meta mono">
            <span class="gl-nb-pane-name">${escapeHtml(curNoteNode.id)}</span>
            <span class="gl-nb-pane-len">${noteContent.length}字</span>
          </div>
          ${rightBodyHtml}
        </div>
      </div>
    `;
  }

  private tryTeleportNode(nid: string): void {
    const node = this.store.getNode(nid);
    if (!node) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.lastTeleportAttemptNodeId === nid && now - this.lastTeleportAttemptMs < 260) {
      return;
    }
    this.lastTeleportAttemptNodeId = nid;
    this.lastTeleportAttemptMs = now;

    const cl = this.store.getCluster(node.cluster);
    if (cl?.signalLost) {
      this.selectedNodeId = nid;
      this.syncSelectedNodeHighlight();
      this.renderInspector();
      this.callbacks.onToast(
        formatSignalLostNotice(node.id),
        'warn',
      );
      return;
    }

    const verify = this.callbacks.onVerifySessionAlive;
    if (!verify) {
      this.close();
      this.callbacks.onTeleportClose(nid);
      return;
    }

    const seq = ++this.teleportVerifySeq;
    void Promise.resolve(verify(node.sessionId))
      .then((result) => {
        if (seq !== this.teleportVerifySeq || !this.isOpen()) return;
        const probe = normalizeSessionAliveResult(result);
        if (!probe.alive) {
          this.selectedNodeId = nid;
          this.render();
          this.callbacks.onToast(formatSignalLostNotice(node.id, probe.reason), 'warn');
          return;
        }
        this.close();
        this.callbacks.onTeleportClose(nid, probe.sessionId);
      })
      .catch(() => {
        if (seq !== this.teleportVerifySeq || !this.isOpen()) return;
        this.close();
        this.callbacks.onTeleportClose(nid);
      });
  }

  private renderDeleteModal(): void {
    const backdrop = this.overlayEl.querySelector<HTMLElement>('.gl-del-modal-backdrop');
    if (!backdrop) return;
    const cid = this.pendingDeleteClusterId;
    if (!cid) {
      backdrop.hidden = true;
      backdrop.innerHTML = '';
      return;
    }
    const cl = this.store.getCluster(cid);
    if (!cl) {
      this.pendingDeleteClusterId = null;
      backdrop.hidden = true;
      backdrop.innerHTML = '';
      return;
    }
    const cNodes = this.store.getClusterNodes(cl.id);
    const childCount = cNodes.filter((n) => !n.isRoot).length;
    backdrop.hidden = false;
    backdrop.innerHTML = `
      <div class="gl-del-modal" role="dialog" aria-modal="true" data-interactive="1">
        <div class="gl-del-modal-title mono">! CONFIRM_DELETE // 删除当前分区确认</div>
        <div class="gl-del-modal-body">
          确定删除分区「<strong>${escapeHtml(cl.code)} ${escapeHtml(cl.shortName)}</strong>」（共 ${cNodes.length} 个节点）吗？将仅移除本分区并归档其 ${childCount} 个衍生子会话，不影响其他分区（删除前自动备份至 graph.backup.json）。
        </div>
        <div class="gl-del-modal-actions">
          <button type="button" class="gl-del-modal-cancel mono" data-gl-del-cancel="1">取消</button>
          <button type="button" class="gl-del-modal-confirm mono" data-gl-del-confirm="${escapeHtml(cl.id)}">确认删除 [${escapeHtml(cl.code)}]</button>
        </div>
      </div>
    `;
  }

  private setExportMenuOpen(open: boolean): void {
    this.exportMenuOpen = open;
    const toggleBtn = this.overlayEl.querySelector<HTMLButtonElement>('[data-gl-act="export-toggle"]');
    const menuEl = this.overlayEl.querySelector<HTMLElement>('.gl-export-menu');
    if (toggleBtn) {
      toggleBtn.classList.toggle('act', open);
      toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (menuEl) {
      menuEl.hidden = !open;
    }
  }

  exportGraph(format: GraphExportFormat): void {
    this.callbacks.onInteract();
    this.store.syncAllClusterMacroGeometry();
    const graph = this.store.getGraph();
    const clusterCount = Object.keys(graph.clusters).length;
    if (graph.nodes.length === 0 && clusterCount === 0) {
      this.callbacks.onToast('EXPORT_EMPTY // 当前星域图谱为空，暂无数据可导出', 'warn');
      return;
    }

    const payload = buildGraphExportPayload(graph, format, {
      topologyMode: this.topologyMode,
    });

    const doc = this.overlayEl.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    const win = doc?.defaultView ?? (typeof window !== 'undefined' ? window : null);
    const urlApi = win?.URL ?? (typeof URL !== 'undefined' ? URL : null);
    const BlobCtor = win?.Blob ?? (typeof Blob !== 'undefined' ? Blob : null);

    if (!doc || !urlApi || !BlobCtor || typeof urlApi.createObjectURL !== 'function') {
      this.callbacks.onToast('EXPORT_FAILED // 当前宿主环境暂不支持触发文件下载', 'warn');
      return;
    }

    try {
      const blob = new BlobCtor([payload.content], { type: payload.mimeType });
      const objectUrl = urlApi.createObjectURL(blob);
      const link = doc.createElement('a');
      link.href = objectUrl;
      link.download = payload.filename;
      link.rel = 'noopener';
      link.style.display = 'none';
      const hostParent = doc.body ?? doc.documentElement;
      hostParent?.appendChild(link);
      link.click();
      link.remove();
      const schedule = win?.setTimeout ?? setTimeout;
      schedule(() => {
        try {
          urlApi.revokeObjectURL(objectUrl);
        } catch {
          // Ignore revocation errors if host window has detached
        }
      }, 1000);
    } catch {
      this.callbacks.onToast('EXPORT_FAILED // 当前宿主环境暂不支持触发文件下载', 'warn');
      return;
    }

    const fmtLabel = format === 'graphml' ? 'GraphML (.graphml)' : 'JSON Canvas (.canvas)';
    const bridgeInfo =
      payload.stats.crossEdgeCount > 0 ? ` · ${payload.stats.crossEdgeCount} 跨区桥` : '';
    this.callbacks.onToast(
      `EXPORT_DONE // 已导出 ${fmtLabel} · ${payload.stats.clusterCount} 扇区 / ${payload.stats.nodeCount} 节点 / ${payload.stats.edgeCount} 连线${bridgeInfo}`,
    );
  }

  destroy(): void {
    this.clearWaveTimers();
    if (!this.mounted) return;
    const doc = this.overlayEl.ownerDocument;
    const win = doc.defaultView ?? window;
    win.removeEventListener('mouseup', this.onWindowMouseUpBound);
    doc.removeEventListener('mousedown', this.onDocMouseDownBound);
    doc.removeEventListener('keydown', this.onKeyDownBound);
  }
}
