import type {
  CrossSectorBridgeSuggestion,
  ExtractedConcept,
} from '../contracts/bridge.schema.js';
import type { CortexStore } from '../core/store.js';
import {
  runConceptExtractPrompt,
  runCrossSectorBridgePrompt,
  runOriginAnchorPrompt,
  type LlmInvokeFn,
} from '../host/prompt-pipeline.js';
import { escapeHtml } from './svg-icons.js';

export interface HighlightSegment {
  readonly kind: 'text' | 'exists' | 'spawn';
  readonly text: string;
  readonly term?: string;
  readonly reason?: string;
}

export function segmentHighlightedText(
  rawText: string,
  concepts: readonly ExtractedConcept[],
  existingNodeIds: ReadonlySet<string>,
  activeNodeId?: string,
): HighlightSegment[] {
  if (!rawText) return [];

  // Merge explicit extracted concepts + any existing workspace node IDs mentioned verbatim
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
  for (const nodeId of existingNodeIds) {
    if (nodeId.length < 2 || nodeId === activeNodeId) continue;
    if (!reasonMap.has(nodeId) && rawText.includes(nodeId)) {
      reasonMap.set(nodeId, '点击瞬移至已有节点会话');
      terms.push(nodeId);
    }
  }

  if (terms.length === 0) {
    return [{ kind: 'text', text: rawText }];
  }

  // Sort longest first so multi-char terms win over substrings
  terms.sort((a, b) => b.length - a.length);

  interface MatchSpan {
    start: number;
    end: number;
    term: string;
  }

  const matches: MatchSpan[] = [];
  const occupied = new Uint8Array(rawText.length);

  for (const term of terms) {
    let fromIdx = 0;
    while (fromIdx < rawText.length) {
      const idx = rawText.indexOf(term, fromIdx);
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
        matches.push({ start: idx, end, term });
      }
      fromIdx = end;
    }
  }

  if (matches.length === 0) {
    return [{ kind: 'text', text: rawText }];
  }

  matches.sort((a, b) => a.start - b.start);

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const m of matches) {
    if (m.start > cursor) {
      segments.push({ kind: 'text', text: rawText.slice(cursor, m.start) });
    }
    const isExisting = existingNodeIds.has(m.term);
    segments.push({
      kind: isExisting ? 'exists' : 'spawn',
      text: rawText.slice(m.start, m.end),
      term: m.term,
      reason: reasonMap.get(m.term) ?? '',
    });
    cursor = m.end;
  }
  if (cursor < rawText.length) {
    segments.push({ kind: 'text', text: rawText.slice(cursor) });
  }
  return segments;
}

export function renderHighlightedTextHtml(
  rawText: string,
  concepts: readonly ExtractedConcept[],
  existingNodeIds: ReadonlySet<string>,
  activeNodeId?: string,
): string {
  const segments = segmentHighlightedText(rawText, concepts, existingNodeIds, activeNodeId);
  return segments
    .map((seg) => {
      if (seg.kind === 'text') return escapeHtml(seg.text);
      const cls = seg.kind === 'exists' ? 'term term-exists' : 'term term-spawn';
      const tip =
        seg.kind === 'exists'
          ? `已存在节点 · 点击瞬移 (${seg.reason ?? ''})`
          : `未衍生概念 · 点击创建0轮分支 (${seg.reason ?? ''})`;
      return `<span class="${cls}" data-term="${escapeHtml(seg.term ?? seg.text)}" title="${escapeHtml(tip)}">${escapeHtml(seg.text)}</span>`;
    })
    .join('');
}

export interface ConceptBranchResult {
  readonly created: boolean;
  readonly nodeId: string;
  readonly prevNodeId: string;
  readonly promptId?: string;
}

export class ConceptBranchController {
  private readonly store: CortexStore;
  private readonly invokeLlm: LlmInvokeFn | undefined;

  constructor(store: CortexStore, invokeLlm?: LlmInvokeFn) {
    this.store = store;
    this.invokeLlm = invokeLlm;
  }

  async branchOrTeleport(
    rawTerm: string,
    spawnKind: string,
    sourceExcerpt?: string,
    parentNodeId?: string,
  ): Promise<ConceptBranchResult> {
    const clean = rawTerm.trim();
    const parent =
      (parentNodeId ? this.store.getNode(parentNodeId) : undefined) ?? this.store.getActiveNode();
    if (!clean) {
      return { created: false, nodeId: parent.id, prevNodeId: parent.id };
    }

    const existing = this.store.getNode(clean);
    if (existing) {
      this.store.teleportTo(existing.id);
      return { created: false, nodeId: existing.id, prevNodeId: parent.id };
    }

    const cluster = this.store.getCluster(parent.cluster);
    const anchor = await runOriginAnchorPrompt(
      {
        parentNodeTitle: parent.title,
        sectorSlogan: cluster?.slogan ?? parent.cluster,
        conceptTerm: clean,
        ...(sourceExcerpt ? { sourceExcerpt } : {}),
      },
      this.invokeLlm,
    );

    const spawned = this.store.spawnOrTeleport({
      term: clean,
      spawnKind,
      parentNodeId: parent.id,
      initialAssistantText: anchor.responseText,
      concepts: [{ term: parent.id, reason: '返回来源父节点' }],
    });

    return {
      created: spawned.created,
      nodeId: spawned.node.id,
      prevNodeId: spawned.prevNodeId,
      promptId: anchor.rendered.id,
    };
  }

  async extractConceptsAsync(
    nodeId: string,
    messageId: string,
    assistantReply: string,
  ): Promise<{ concepts: ExtractedConcept[]; promptId: string; usedFallback: boolean }> {
    const node = this.store.getNode(nodeId) ?? this.store.getActiveNode();
    const existingNodeIds = this.store.getGraph().nodes.map((n) => n.id);
    const result = await runConceptExtractPrompt(
      {
        currentNodeTitle: node.title,
        existingNodeIds,
        assistantReply,
      },
      this.invokeLlm,
    );
    this.store.attachAssistantConcepts(node.id, messageId, result.concepts);
    return {
      concepts: result.concepts,
      promptId: result.rendered.id,
      usedFallback: result.usedFallback,
    };
  }

  async discoverCrossSectorBridges(
    nodeId: string,
  ): Promise<{ suggestions: CrossSectorBridgeSuggestion[]; promptId: string; usedFallback: boolean }> {
    const node = this.store.getNode(nodeId) ?? this.store.getActiveNode();
    const tr = this.store.getTranscript(node.sessionId);
    const summary = tr.messages
      .map((m) => m.text)
      .join(' ')
      .slice(0, 900);
    const candidates = this.store
      .getGraph()
      .nodes.filter((n) => n.cluster !== node.cluster);

    const res = await runCrossSectorBridgePrompt(
      {
        sourceNodeId: node.id,
        sourceSummary: summary || node.title,
        candidateNodes: candidates,
      },
      this.invokeLlm,
    );
    return {
      suggestions: res.suggestions,
      promptId: res.rendered.id,
      usedFallback: res.usedFallback,
    };
  }
}

export interface SelectionPillController {
  readonly hide: () => void;
  readonly destroy: () => void;
}

export function bindSelectionActionPill(options: {
  readonly streamEl: HTMLElement;
  readonly containerEl: HTMLElement;
  readonly pillEl: HTMLElement;
  readonly isPluginEnabled: () => boolean;
  readonly onQuote: (selectedText: string) => void;
  readonly onBranch: (term: string, excerpt: string) => void;
  readonly onAddNote?: (selectedText: string) => void;
}): SelectionPillController {
  let cachedText = '';

  const hide = () => {
    options.pillEl.classList.remove('show');
  };

  const onMouseUp = () => {
    const sel = window.getSelection();
    const txt = sel ? sel.toString().trim() : '';
    if (txt.length >= 2 && sel && sel.rangeCount > 0) {
      cachedText = txt.slice(0, 1200);
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      const mRect = options.containerEl.getBoundingClientRect();
      const left = Math.max(
        14,
        Math.min(mRect.width - 340, rect.left - mRect.left + rect.width / 2 - 145),
      );
      const top = Math.max(54, rect.top - mRect.top - 42);
      options.pillEl.style.left = `${left.toFixed(0)}px`;
      options.pillEl.style.top = `${top.toFixed(0)}px`;
      options.pillEl.classList.add('show');
    } else {
      hide();
    }
  };

  const onPillClick = (ev: MouseEvent) => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-sel-act]');
    if (!btn) return;
    const act = btn.dataset.selAct;
    const full = cachedText || '新概念';
    hide();
    window.getSelection()?.removeAllRanges();
    if (act === 'quote') {
      options.onQuote(full.slice(0, 40));
    } else if (act === 'branch' && options.isPluginEnabled()) {
      const shortTerm = full.length > 10 ? full.slice(0, 10) : full;
      options.onBranch(shortTerm, full.slice(0, 220));
    } else if (act === 'note' && options.isPluginEnabled()) {
      options.onAddNote?.(full);
    }
  };

  options.streamEl.addEventListener('mouseup', onMouseUp);
  options.pillEl.addEventListener('click', onPillClick);

  return {
    hide,
    destroy: () => {
      options.streamEl.removeEventListener('mouseup', onMouseUp);
      options.pillEl.removeEventListener('click', onPillClick);
    },
  };
}
