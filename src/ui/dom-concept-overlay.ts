import type { ExtractedConcept } from '../contracts/bridge.schema.js';
import type { CortexStore } from '../core/store.js';

export interface HighlightHitEntry {
  readonly term: string;
  readonly reason: string;
  readonly exists: boolean;
  readonly range: Range;
  readonly containerEl: HTMLElement;
}

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'PRE',
  'CODE',
  'BUTTON',
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'A',
  'SVG',
  'CANVAS',
]);

function shouldSkipTextNode(node: Text): boolean {
  let el = node.parentElement;
  while (el) {
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.classList.contains('cortex-root') || el.classList.contains('global-overlay')) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

export function collectConceptRangesInElement(
  rootEl: HTMLElement,
  concepts: readonly ExtractedConcept[],
  existingNodeIds: ReadonlySet<string>,
  activeNodeId?: string,
): HighlightHitEntry[] {
  const reasonMap = new Map<string, string>();
  const terms: string[] = [];

  for (const c of concepts) {
    const clean = c.term.trim();
    if (clean.length < 2 || clean === activeNodeId) continue;
    if (!reasonMap.has(clean)) {
      reasonMap.set(clean, c.reason);
      terms.push(clean);
    }
  }
  const fullText = rootEl.textContent ?? '';
  for (const id of existingNodeIds) {
    if (id.length < 2 || id === activeNodeId) continue;
    if (!reasonMap.has(id) && fullText.includes(id)) {
      reasonMap.set(id, '点击瞬移至已有节点会话');
      terms.push(id);
    }
  }

  if (terms.length === 0) return [];
  terms.sort((a, b) => b.length - a.length);

  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
  const entries: HighlightHitEntry[] = [];
  let current: Node | null = walker.nextNode();

  while (current) {
    const textNode = current as Text;
    const raw = textNode.nodeValue ?? '';
    if (raw.trim().length >= 2 && !shouldSkipTextNode(textNode)) {
      const occupied = new Uint8Array(raw.length);
      for (const term of terms) {
        let searchFrom = 0;
        while (searchFrom < raw.length) {
          const idx = raw.indexOf(term, searchFrom);
          if (idx === -1) break;
          const end = idx + term.length;
          let overlaps = false;
          for (let i = idx; i < end; i++) {
            if (occupied[i] === 1) {
              overlaps = true;
              break;
            }
          }
          if (!overlaps) {
            for (let i = idx; i < end; i++) occupied[i] = 1;
            const range = document.createRange();
            range.setStart(textNode, idx);
            range.setEnd(textNode, end);
            entries.push({
              term,
              reason: reasonMap.get(term) ?? '',
              exists: existingNodeIds.has(term),
              range,
              containerEl: rootEl,
            });
          }
          searchFrom = end;
        }
      }
    }
    current = walker.nextNode();
  }

  return entries;
}

function pointInRange(range: Range, clientX: number, clientY: number): boolean {
  const rects = range.getClientRects();
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (!r || r.width <= 0 || r.height <= 0) continue;
    if (
      clientX >= r.left - 1 &&
      clientX <= r.right + 1 &&
      clientY >= r.top - 1 &&
      clientY <= r.bottom + 1
    ) {
      return true;
    }
  }
  return false;
}

interface HighlightConstructorLike {
  new (...ranges: AbstractRange[]): unknown;
}

interface CssHighlightsRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean;
}

function getCssHighlightsRegistry(): {
  registry: CssHighlightsRegistryLike;
  HighlightCtor: HighlightConstructorLike;
} | null {
  const g = globalThis as unknown as {
    CSS?: { highlights?: CssHighlightsRegistryLike };
    Highlight?: HighlightConstructorLike;
  };
  if (g.CSS?.highlights && typeof g.Highlight === 'function') {
    return { registry: g.CSS.highlights, HighlightCtor: g.Highlight };
  }
  return null;
}

export class DomConceptHighlightManager {
  private readonly store: CortexStore;
  private readonly onTermClick: (term: string, excerpt: string) => void;

  private enabled = true;
  private readonly messageConcepts = new Map<
    string,
    { els: HTMLElement[]; concepts: ExtractedConcept[] }
  >();
  private entries: HighlightHitEntry[] = [];
  private tooltipEl: HTMLElement | null = null;
  private hoveredEntry: HighlightHitEntry | null = null;
  private unsubscribeStore: (() => void) | null = null;

  private readonly onDocClickBound: (ev: MouseEvent) => void;
  private readonly onDocMouseMoveBound: (ev: MouseEvent) => void;

  constructor(
    store: CortexStore,
    onTermClick: (term: string, excerpt: string) => void,
  ) {
    this.store = store;
    this.onTermClick = onTermClick;

    this.onDocClickBound = (ev) => this.handleDocumentClick(ev);
    this.onDocMouseMoveBound = (ev) => this.handleDocumentMouseMove(ev);

    if (typeof document !== 'undefined') {
      document.addEventListener('click', this.onDocClickBound, true);
      document.addEventListener('mousemove', this.onDocMouseMoveBound, { passive: true });
    }
    this.unsubscribeStore = this.store.subscribe(() => {
      this.rebuildHighlights();
    });
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearHighlights();
      this.hideTooltip();
    } else {
      this.rebuildHighlights();
    }
  }

  registerMessage(
    messageId: string,
    containerEl: HTMLElement | readonly HTMLElement[],
    concepts: readonly ExtractedConcept[],
  ): void {
    const els = Array.isArray(containerEl) ? [...containerEl] : [containerEl];
    this.messageConcepts.set(messageId, { els, concepts: [...concepts] });
    this.rebuildHighlights();
  }

  unregisterMessage(messageId: string): void {
    if (this.messageConcepts.delete(messageId)) {
      this.rebuildHighlights();
    }
  }

  getActiveEntries(): readonly HighlightHitEntry[] {
    return this.entries;
  }

  rebuildHighlights(): void {
    if (!this.enabled) {
      this.clearHighlights();
      return;
    }

    // Prune detached containers
    for (const [mid, item] of this.messageConcepts.entries()) {
      const liveEls = item.els.filter((el) => el.isConnected);
      if (liveEls.length === 0) {
        this.messageConcepts.delete(mid);
      } else {
        item.els = liveEls;
      }
    }

    const existingNodeIds = new Set(this.store.getGraph().nodes.map((n) => n.id));
    const activeNodeId = this.store.getActiveNode().id;
    const allEntries: HighlightHitEntry[] = [];

    for (const item of this.messageConcepts.values()) {
      for (const el of item.els) {
        const found = collectConceptRangesInElement(
          el,
          item.concepts,
          existingNodeIds,
          activeNodeId,
        );
        allEntries.push(...found);
      }
    }

    this.entries = allEntries;

    const api = getCssHighlightsRegistry();
    if (!api) return;

    const existsRanges: Range[] = [];
    const spawnRanges: Range[] = [];
    for (const entry of allEntries) {
      if (entry.exists) existsRanges.push(entry.range);
      else spawnRanges.push(entry.range);
    }

    if (existsRanges.length > 0) {
      api.registry.set('cortex-term-exists', new api.HighlightCtor(...existsRanges));
    } else {
      api.registry.delete('cortex-term-exists');
    }

    if (spawnRanges.length > 0) {
      api.registry.set('cortex-term-spawn', new api.HighlightCtor(...spawnRanges));
    } else {
      api.registry.delete('cortex-term-spawn');
    }
  }

  private clearHighlights(): void {
    this.entries = [];
    const api = getCssHighlightsRegistry();
    if (!api) return;
    api.registry.delete('cortex-term-exists');
    api.registry.delete('cortex-term-spawn');
  }

  private findHitAt(clientX: number, clientY: number): HighlightHitEntry | null {
    for (const entry of this.entries) {
      if (!entry.containerEl.isConnected) continue;
      if (pointInRange(entry.range, clientX, clientY)) {
        return entry;
      }
    }
    return null;
  }

  private handleDocumentMouseMove(ev: MouseEvent): void {
    if (!this.enabled || this.entries.length === 0) {
      this.hideTooltip();
      return;
    }
    const target = ev.target as HTMLElement | null;
    if (target?.closest('.cortex-root, .global-overlay')) {
      this.hideTooltip();
      return;
    }

    const hit = this.findHitAt(ev.clientX, ev.clientY);
    if (hit !== this.hoveredEntry) {
      this.hoveredEntry = hit;
      if (hit) {
        this.showTooltip(hit, ev.clientX, ev.clientY);
      } else {
        this.hideTooltip();
      }
    } else if (hit && this.tooltipEl) {
      this.positionTooltip(ev.clientX, ev.clientY);
    }
  }

  private handleDocumentClick(ev: MouseEvent): void {
    if (!this.enabled || ev.button !== 0 || this.entries.length === 0) return;
    const target = ev.target as HTMLElement | null;
    if (target?.closest('button, a, input, textarea, .cortex-root, .global-overlay')) return;

    // Do not hijack drag text selection
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

    const hit = this.findHitAt(ev.clientX, ev.clientY);
    if (!hit) return;

    ev.preventDefault();
    ev.stopPropagation();
    const excerpt = (hit.range.startContainer.nodeValue ?? hit.term).trim().slice(0, 140);
    this.hideTooltip();
    this.onTermClick(hit.term, excerpt);
  }

  private ensureTooltip(): HTMLElement {
    if (this.tooltipEl && this.tooltipEl.isConnected) return this.tooltipEl;
    const tip = document.createElement('div');
    tip.className = 'cortex-term-tip mono';
    document.body.appendChild(tip);
    this.tooltipEl = tip;
    return tip;
  }

  private showTooltip(entry: HighlightHitEntry, clientX: number, clientY: number): void {
    const tip = this.ensureTooltip();
    const badge = entry.exists ? '已存在节点 · 点击瞬移' : '未衍生概念 · 点击分化新节点';
    const col = entry.exists ? '#2ce6a8' : '#ff334b';
    tip.innerHTML = `<span style="color:${col}; font-weight:900;">[${badge}]</span> ${entry.term}${entry.reason ? ` · ${entry.reason}` : ''}`;
    tip.classList.add('show');
    document.body.style.cursor = 'pointer';
    this.positionTooltip(clientX, clientY);
  }

  private positionTooltip(clientX: number, clientY: number): void {
    if (!this.tooltipEl) return;
    const left = Math.max(10, Math.min(window.innerWidth - 280, clientX + 12));
    const top = Math.max(10, clientY - 32);
    this.tooltipEl.style.left = `${left.toFixed(0)}px`;
    this.tooltipEl.style.top = `${top.toFixed(0)}px`;
  }

  private hideTooltip(): void {
    this.hoveredEntry = null;
    if (this.tooltipEl) {
      this.tooltipEl.classList.remove('show');
    }
    if (typeof document !== 'undefined' && document.body.style.cursor === 'pointer') {
      document.body.style.cursor = '';
    }
  }

  destroy(): void {
    this.unsubscribeStore?.();
    this.clearHighlights();
    this.hideTooltip();
    this.tooltipEl?.remove();
    this.tooltipEl = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('click', this.onDocClickBound, true);
      document.removeEventListener('mousemove', this.onDocMouseMoveBound);
    }
  }
}

function hasProseContent(el: HTMLElement): boolean {
  if (el.querySelector('p, li, h1, h2, h3, h4, blockquote') !== null) return true;
  return (el.textContent ?? '').trim().length >= 40;
}

export function findAssistantMessageContainer(anchorEl: HTMLElement): HTMLElement | null {
  const list = findAssistantMessageContainers(anchorEl);
  return list[0] ?? null;
}

export function findAssistantMessageContainers(anchorEl: HTMLElement): HTMLElement[] {
  // Strategy 1: Walk up from the action button looking for the turn container that encloses prose
  // without spanning multiple finalized assistant turns (which contain >1 action anchors) or composer inputs.
  let cur: HTMLElement | null = anchorEl.parentElement;
  let lastValidRow: HTMLElement | null = null;

  for (let depth = 0; cur && depth < 12; depth++) {
    if (cur.tagName === 'BODY' || cur.tagName === 'HTML') break;
    if (cur.querySelector('textarea') !== null) break;

    const anchorCount = cur.querySelectorAll('[data-cortex-action-anchor="1"]').length;
    if (anchorCount > 1) {
      // We reached the shared chat list container!
      // Collect the row containing our action bar PLUS preceding sibling assistant-step rows
      // belonging to this same turn (stopping at previous turn anchor or user bubble).
      if (lastValidRow) {
        const blocks: HTMLElement[] = [];
        if (hasProseContent(lastValidRow)) blocks.push(lastValidRow);
        let prev = lastValidRow.previousElementSibling as HTMLElement | null;
        let steps = 0;
        while (prev && steps < 6) {
          if (prev.querySelector('[data-cortex-action-anchor="1"]') !== null) break;
          // Heuristic stop at user turn bubble (short right-aligned message without headings/lists)
          const roleAttr = prev.getAttribute('data-role') ?? prev.getAttribute('data-kind') ?? '';
          if (roleAttr.toLowerCase().includes('user')) break;
          if (hasProseContent(prev)) {
            blocks.unshift(prev);
          }
          prev = prev.previousElementSibling as HTMLElement | null;
          steps += 1;
        }
        if (blocks.length > 0) return blocks;
      }
      break;
    }

    lastValidRow = cur;

    // If this single-turn container already directly holds Markdown prose (p/li/h2/h3),
    // check if its immediate preceding sibling is also part of the same assistant turn (e.g. turn-tail after assistant-step).
    if (cur.querySelector('p, li, h1, h2, h3') !== null) {
      return [cur];
    }

    // Check preceding siblings at this level (handles sibling [assistant-step] + [turn-tail] layout!)
    const sibBlocks: HTMLElement[] = [];
    let sib = cur.previousElementSibling as HTMLElement | null;
    let sibSteps = 0;
    while (sib && sibSteps < 4) {
      if (sib.querySelector('[data-cortex-action-anchor="1"]') !== null) break;
      const roleAttr = sib.getAttribute('data-role') ?? sib.getAttribute('data-kind') ?? '';
      if (roleAttr.toLowerCase().includes('user')) break;
      if (sib.querySelector('p, li, h1, h2, h3') !== null) {
        sibBlocks.unshift(sib);
      }
      sib = sib.previousElementSibling as HTMLElement | null;
      sibSteps += 1;
    }
    if (sibBlocks.length > 0) {
      return sibBlocks;
    }

    cur = cur.parentElement;
  }

  return lastValidRow ? [lastValidRow] : [];
}
