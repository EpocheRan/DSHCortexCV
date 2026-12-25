import type { ExtractedConcept } from '../contracts/bridge.schema.js';
import type { CortexStore } from '../core/store.js';
import { ensureCortexStylesInjected } from './styles.js';
import { escapeHtml } from './svg-icons.js';

export interface HighlightHitEntry {
  readonly term: string;
  readonly reason: string;
  readonly exists: boolean;
  readonly range: Range;
  readonly containerEl: HTMLElement;
  readonly sessionId?: string;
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

function extractSurroundingExcerpt(range: Range, term: string, boundEl: HTMLElement): string {
  const directText = (range.startContainer.nodeValue ?? '').replace(/\s+/g, ' ').trim();
  let sourceText = directText;

  // Bold/inline tags like <strong>定根</strong> only contain the 2-char term itself;
  // climb to the nearest paragraph/list-item block inside boundEl for real sentence context.
  if (sourceText.length < 28) {
    const startEl =
      range.startContainer.nodeType === 1
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement;
    const blockEl = startEl?.closest?.('li, p, blockquote, td, dd, h1, h2, h3, h4, div') as HTMLElement | null;
    const candidate =
      blockEl && (blockEl === boundEl || boundEl.contains(blockEl)) ? blockEl : boundEl;
    const blockText = (candidate.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (blockText.length > sourceText.length) {
      sourceText = blockText;
    }
  }

  if (!sourceText) return term;
  if (sourceText.length <= 220) return sourceText;
  const idx = sourceText.indexOf(term);
  if (idx === -1) return sourceText.slice(0, 220);
  const start = Math.max(0, idx - 80);
  const end = Math.min(sourceText.length, idx + term.length + 120);
  return `${start > 0 ? '…' : ''}${sourceText.slice(start, end)}${end < sourceText.length ? '…' : ''}`;
}

function shouldSkipTextNode(node: Text, stopAt: HTMLElement): boolean {
  let el = node.parentElement;
  while (el) {
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.classList.contains('cortex-root') || el.classList.contains('global-overlay')) {
      return true;
    }
    if (el === stopAt) break;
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
  const ownerDoc = rootEl.ownerDocument;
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

  const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const asciiTermSet = new Set<string>();
  for (const term of terms) {
    if (/^[A-Za-z0-9._-]+$/.test(term)) {
      asciiTermSet.add(term);
    }
  }
  // Single-pass compiled alternation regex (longest terms first) replaces O(textNodes * terms) indexOf loops
  const combinedRe = new RegExp(terms.map(escapeRe).join('|'), 'g');

  const walker = ownerDoc.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
  const entries: HighlightHitEntry[] = [];
  let current: Node | null = walker.nextNode();

  while (current) {
    const textNode = current as Text;
    const raw = textNode.nodeValue ?? '';
    if (raw.trim().length >= 2 && !shouldSkipTextNode(textNode, rootEl)) {
      combinedRe.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = combinedRe.exec(raw)) !== null) {
        const term = match[0];
        const idx = match.index;
        const end = idx + term.length;
        if (asciiTermSet.has(term)) {
          const leftChar = idx > 0 ? (raw[idx - 1] ?? '') : '';
          const rightChar = end < raw.length ? (raw[end] ?? '') : '';
          if (/[A-Za-z0-9_]/.test(leftChar) || /[A-Za-z0-9_]/.test(rightChar)) {
            continue;
          }
        }
        const range = ownerDoc.createRange();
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
      clientX >= r.left - 2 &&
      clientX <= r.right + 2 &&
      clientY >= r.top - 2 &&
      clientY <= r.bottom + 2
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

function getCssHighlightsRegistryForDoc(doc: Document | null): {
  registry: CssHighlightsRegistryLike;
  HighlightCtor: HighlightConstructorLike;
} | null {
  const win = (doc?.defaultView ?? globalThis) as unknown as {
    CSS?: { highlights?: CssHighlightsRegistryLike };
    Highlight?: HighlightConstructorLike;
  };
  if (win.CSS?.highlights && typeof win.Highlight === 'function') {
    return { registry: win.CSS.highlights, HighlightCtor: win.Highlight };
  }
  return null;
}

export class DomConceptHighlightManager {
  private readonly store: CortexStore;
  private readonly onTermClick: (term: string, excerpt: string, sourceSessionId?: string) => void;

  private enabled = true;
  private activeSessionId: string | null = null;
  private targetDoc: Document | null = null;
  private readonly messageConcepts = new Map<
    string,
    { els: HTMLElement[]; concepts: ExtractedConcept[]; sessionId?: string }
  >();
  private entries: HighlightHitEntry[] = [];
  private tooltipEl: HTMLElement | null = null;
  private hoveredEntry: HighlightHitEntry | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private rebuildRafId: number | null = null;
  private rebuildTimerId: ReturnType<typeof setTimeout> | null = null;
  private layoutRetryTimerId: ReturnType<typeof setTimeout> | null = null;
  private layoutRetryCount = 0;
  private lastStoreSig = '';
  private lastMouseMoveTs = 0;

  private readonly onDocClickBound: (ev: MouseEvent) => void;
  private readonly onDocMouseMoveBound: (ev: MouseEvent) => void;

  constructor(
    store: CortexStore,
    onTermClick: (term: string, excerpt: string, sourceSessionId?: string) => void,
  ) {
    this.store = store;
    this.onTermClick = onTermClick;

    this.onDocClickBound = (ev) => this.handleDocumentClick(ev);
    this.onDocMouseMoveBound = (ev) => this.handleDocumentMouseMove(ev);

    this.unsubscribeStore = this.store.subscribe(() => {
      if (this.messageConcepts.size === 0) return;
      const g = this.store.getGraph();
      const sig = `${g.activeNodeId}::${g.nodes.map((n) => n.id).join('\0')}`;
      if (sig === this.lastStoreSig) return;
      this.lastStoreSig = sig;
      this.scheduleRebuild(true);
    });
  }

  setActiveSessionId(sessionId: string | undefined): void {
    const next = sessionId ?? null;
    if (this.activeSessionId === next) return;
    this.activeSessionId = next;
    this.layoutRetryCount = 0;
    if (this.layoutRetryTimerId !== null) {
      clearTimeout(this.layoutRetryTimerId);
      this.layoutRetryTimerId = null;
    }
    if (this.messageConcepts.size > 0) {
      this.scheduleRebuild(true);
    }
  }

  private scheduleRebuild(defer = false): void {
    const win = this.targetDoc?.defaultView;
    if (!win || typeof win.requestAnimationFrame !== 'function') {
      this.rebuildHighlights();
      return;
    }
    if (defer) {
      if (this.rebuildTimerId !== null) clearTimeout(this.rebuildTimerId);
      this.rebuildTimerId = setTimeout(() => {
        this.rebuildTimerId = null;
        this.scheduleRebuild(false);
      }, 150);
      return;
    }
    if (this.rebuildRafId !== null) return;
    this.rebuildRafId = win.requestAnimationFrame(() => {
      this.rebuildRafId = null;
      this.rebuildHighlights();
    });
  }

  private bindDocumentIfNeeded(doc: Document): void {
    if (this.targetDoc === doc) return;
    this.detachDocument();
    this.targetDoc = doc;
    ensureCortexStylesInjected(doc);
    doc.addEventListener('click', this.onDocClickBound, true);
    doc.addEventListener('mousemove', this.onDocMouseMoveBound, { passive: true });
  }

  private detachDocument(): void {
    if (!this.targetDoc) return;
    if (this.rebuildTimerId !== null) {
      clearTimeout(this.rebuildTimerId);
      this.rebuildTimerId = null;
    }
    if (this.layoutRetryTimerId !== null) {
      clearTimeout(this.layoutRetryTimerId);
      this.layoutRetryTimerId = null;
    }
    if (this.rebuildRafId !== null) {
      this.targetDoc.defaultView?.cancelAnimationFrame?.(this.rebuildRafId);
      this.rebuildRafId = null;
    }
    this.clearHighlights();
    this.hideTooltip();
    this.tooltipEl?.remove();
    this.tooltipEl = null;
    this.targetDoc.removeEventListener('click', this.onDocClickBound, true);
    this.targetDoc.removeEventListener('mousemove', this.onDocMouseMoveBound);
    this.targetDoc = null;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearHighlights();
      this.hideTooltip();
    } else {
      this.scheduleRebuild();
    }
  }

  registerMessage(
    messageId: string,
    containerEl: HTMLElement | readonly HTMLElement[],
    concepts: readonly ExtractedConcept[],
    sessionId?: string,
  ): void {
    const els = Array.isArray(containerEl) ? [...containerEl] : [containerEl];
    const firstEl = els[0];
    if (firstEl) {
      this.bindDocumentIfNeeded(firstEl.ownerDocument);
    }
    this.messageConcepts.set(messageId, {
      els,
      concepts: [...concepts],
      ...(sessionId ? { sessionId } : {}),
    });
    this.scheduleRebuild(true);
  }

  unregisterMessage(messageId: string): void {
    if (this.messageConcepts.delete(messageId)) {
      this.scheduleRebuild(true);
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

    for (const [mid, item] of this.messageConcepts.entries()) {
      const liveEls = item.els.filter((el) => el.isConnected);
      if (liveEls.length === 0) {
        this.messageConcepts.delete(mid);
      } else {
        item.els = liveEls;
      }
    }

    const activeNode =
      (this.activeSessionId ? this.store.getNodeBySessionId(this.activeSessionId) : undefined) ??
      this.store.getActiveNodeOrNull();
    const activeNodeId = activeNode?.id;
    // Scope existing-node cyan highlights to the active sector + directly bridged partner sectors
    const existingNodeIds = new Set<string>();
    if (activeNode) {
      for (const n of this.store.getClusterNodes(activeNode.cluster)) {
        existingNodeIds.add(n.id);
      }
      for (const partnerId of this.store.getBridgePartnerClusterIds(activeNode.cluster)) {
        for (const n of this.store.getClusterNodes(partnerId)) {
          existingNodeIds.add(n.id);
        }
      }
    }
    const allEntries: HighlightHitEntry[] = [];
    const hasRealLayout =
      (this.targetDoc?.body?.clientWidth ?? 0) > 0 &&
      (this.targetDoc?.defaultView?.innerWidth ?? 0) > 0;

    let skippedZeroLayoutForActive = false;
    for (const item of this.messageConcepts.values()) {
      // Only scan the currently visible/active session — never re-walk hidden background sessions
      if (this.activeSessionId && item.sessionId && item.sessionId !== this.activeSessionId) {
        continue;
      }
      for (const el of item.els) {
        if (hasRealLayout && el.clientWidth === 0 && el.clientHeight === 0) {
          if (item.concepts.length > 0) skippedZeroLayoutForActive = true;
          continue;
        }
        const found = collectConceptRangesInElement(
          el,
          item.concepts,
          existingNodeIds,
          activeNodeId,
        );
        if (item.sessionId) {
          for (const entry of found) {
            allEntries.push({ ...entry, sessionId: item.sessionId });
          }
        } else {
          allEntries.push(...found);
        }
      }
    }

    if (skippedZeroLayoutForActive && allEntries.length === 0 && this.layoutRetryCount < 3) {
      this.layoutRetryCount += 1;
      if (this.layoutRetryTimerId !== null) clearTimeout(this.layoutRetryTimerId);
      this.layoutRetryTimerId = setTimeout(() => {
        this.layoutRetryTimerId = null;
        this.scheduleRebuild(false);
      }, 180);
    } else if (allEntries.length > 0) {
      this.layoutRetryCount = 0;
    }

    this.entries = allEntries;

    const api = getCssHighlightsRegistryForDoc(this.targetDoc);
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
    const api = getCssHighlightsRegistryForDoc(this.targetDoc);
    if (!api) return;
    api.registry.delete('cortex-term-exists');
    api.registry.delete('cortex-term-spawn');
  }

  private isTargetInsideAnyMessage(target: Node | null): boolean {
    if (!target) return false;
    for (const item of this.messageConcepts.values()) {
      for (const el of item.els) {
        if (el.isConnected && el.contains(target)) return true;
      }
    }
    return false;
  }

  private findHitAt(clientX: number, clientY: number, target?: Node | null): HighlightHitEntry | null {
    let fallback: HighlightHitEntry | null = null;
    for (const entry of this.entries) {
      const el = entry.containerEl;
      if (!el.isConnected || (el.clientWidth === 0 && el.clientHeight === 0)) continue;
      if (target && !el.contains(target)) continue;
      if (!pointInRange(entry.range, clientX, clientY)) continue;
      return entry;
    }
    if (target) {
      for (const entry of this.entries) {
        const el = entry.containerEl;
        if (!el.isConnected || (el.clientWidth === 0 && el.clientHeight === 0)) continue;
        if (pointInRange(entry.range, clientX, clientY)) {
          fallback = entry;
          break;
        }
      }
    }
    return fallback;
  }

  private handleDocumentMouseMove(ev: MouseEvent): void {
    if (!this.enabled || this.entries.length === 0) {
      if (this.hoveredEntry) this.hideTooltip();
      return;
    }
    const now = performance.now();
    if (now - this.lastMouseMoveTs < 48) return;
    this.lastMouseMoveTs = now;

    const target = ev.target as HTMLElement | null;
    if (!this.isTargetInsideAnyMessage(target)) {
      if (this.hoveredEntry) this.hideTooltip();
      return;
    }
    if (target?.closest('.cortex-root, .global-overlay')) {
      if (this.hoveredEntry) this.hideTooltip();
      return;
    }

    const hit = this.findHitAt(ev.clientX, ev.clientY, target);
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

    const targetWin = this.targetDoc?.defaultView ?? window;
    const sel = targetWin.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

    const hit = this.findHitAt(ev.clientX, ev.clientY, target);
    if (!hit) return;

    ev.preventDefault();
    ev.stopPropagation();
    const excerpt = extractSurroundingExcerpt(hit.range, hit.term, hit.containerEl);
    this.hideTooltip();
    this.onTermClick(hit.term, excerpt, hit.sessionId);
  }

  private ensureTooltip(): HTMLElement | null {
    const doc = this.targetDoc;
    if (!doc || !doc.body) return null;
    if (this.tooltipEl && this.tooltipEl.isConnected) return this.tooltipEl;
    const tip = doc.createElement('div');
    tip.className = 'cortex-term-tip mono';
    // Defensive inline fixed positioning so tooltip can NEVER enter document flow
    tip.style.position = 'fixed';
    tip.style.zIndex = '99999';
    tip.style.pointerEvents = 'none';
    tip.style.display = 'none';
    tip.style.background = 'rgba(6, 10, 14, 0.96)';
    tip.style.border = '1px solid #263644';
    tip.style.borderLeft = '2px solid #c8ff00';
    tip.style.color = '#e8ece6';
    tip.style.padding = '4px 8px';
    tip.style.fontSize = '11px';
    tip.style.maxWidth = '320px';
    tip.style.whiteSpace = 'nowrap';
    tip.style.overflow = 'hidden';
    tip.style.textOverflow = 'ellipsis';
    doc.body.appendChild(tip);
    this.tooltipEl = tip;
    return tip;
  }

  private showTooltip(entry: HighlightHitEntry, clientX: number, clientY: number): void {
    const tip = this.ensureTooltip();
    if (!tip) return;
    const badge = entry.exists ? '已存在节点 · 点击瞬移' : '未衍生概念 · 点击分化新节点';
    const col = entry.exists ? '#2ce6a8' : '#ff334b';
    tip.innerHTML = `<span style="color:${col}; font-weight:900;">[${badge}]</span> ${escapeHtml(entry.term)}${entry.reason ? ` · ${escapeHtml(entry.reason)}` : ''}`;
    tip.style.display = 'block';
    tip.classList.add('show');
    if (this.targetDoc?.body) {
      this.targetDoc.body.style.cursor = 'pointer';
    }
    this.positionTooltip(clientX, clientY);
  }

  private positionTooltip(clientX: number, clientY: number): void {
    if (!this.tooltipEl) return;
    const winW = this.targetDoc?.defaultView?.innerWidth ?? 1280;
    const left = Math.max(10, Math.min(winW - 330, clientX + 12));
    const top = Math.max(10, clientY - 34);
    this.tooltipEl.style.left = `${left.toFixed(0)}px`;
    this.tooltipEl.style.top = `${top.toFixed(0)}px`;
  }

  private hideTooltip(): void {
    this.hoveredEntry = null;
    if (this.tooltipEl) {
      this.tooltipEl.style.display = 'none';
      this.tooltipEl.classList.remove('show');
    }
    if (this.targetDoc?.body && this.targetDoc.body.style.cursor === 'pointer') {
      this.targetDoc.body.style.cursor = '';
    }
  }

  destroy(): void {
    this.unsubscribeStore?.();
    this.detachDocument();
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

function hasMoreThanOneAnchor(root: HTMLElement, selfAnchor: HTMLElement): boolean {
  const first = root.querySelector('[data-cortex-action-anchor="1"]');
  if (first && first !== selfAnchor) return true;
  if (root.children.length > 24) return true;
  return root.querySelectorAll('[data-cortex-action-anchor="1"]').length > 1;
}

export function findAssistantMessageContainers(anchorEl: HTMLElement): HTMLElement[] {
  let cur: HTMLElement | null = anchorEl.parentElement;
  let lastValidRow: HTMLElement | null = null;

  for (let depth = 0; cur && depth < 12; depth++) {
    if (cur.tagName === 'BODY' || cur.tagName === 'HTML') break;
    if (cur.querySelector('textarea') !== null) break;

    if (hasMoreThanOneAnchor(cur, anchorEl)) {
      if (lastValidRow) {
        const blocks: HTMLElement[] = [];
        if (hasProseContent(lastValidRow)) blocks.push(lastValidRow);
        let prev = lastValidRow.previousElementSibling as HTMLElement | null;
        let steps = 0;
        while (prev && steps < 6) {
          if (prev.querySelector('[data-cortex-action-anchor="1"]') !== null) break;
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

    if (cur.querySelector('p, li, h1, h2, h3') !== null) {
      return [cur];
    }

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
