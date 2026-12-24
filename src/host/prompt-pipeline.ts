import {
  assertValidBridgeSuggestions,
  assertValidExtractedConcepts,
  type CrossSectorBridgeSuggestion,
  type ExtractedConcept,
} from '../contracts/bridge.schema.js';
import type { GraphNode } from '../contracts/graph.schema.js';
import { getPromptById } from '../prompts/registry.js';
import { renderPrompt, type RenderedPrompt } from '../prompts/render.js';

export type LlmInvokeFn = (rendered: RenderedPrompt) => Promise<string>;

export interface OriginAnchorInput {
  readonly parentNodeTitle: string;
  readonly sectorSlogan: string;
  readonly conceptTerm: string;
  readonly sourceExcerpt?: string;
}

export interface OriginAnchorOutput {
  readonly rendered: RenderedPrompt;
  readonly responseText: string;
  readonly usedFallback: boolean;
}

export interface ConceptExtractInput {
  readonly currentNodeTitle: string;
  readonly existingNodeIds: readonly string[];
  readonly assistantReply: string;
}

export interface ConceptExtractOutput {
  readonly rendered: RenderedPrompt;
  readonly concepts: ExtractedConcept[];
  readonly usedFallback: boolean;
}

export interface CrossSectorBridgeInput {
  readonly sourceNodeId: string;
  readonly sourceSummary: string;
  readonly candidateNodes: readonly Pick<GraphNode, 'id' | 'cluster' | 'title'>[];
}

export interface CrossSectorBridgeOutput {
  readonly rendered: RenderedPrompt;
  readonly suggestions: CrossSectorBridgeSuggestion[];
  readonly usedFallback: boolean;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match?.[1]?.trim() ?? trimmed;
}

const KNOWN_DOMAIN_TERMS: readonly { term: string; reason: string }[] = [
  { term: '事件视界', reason: '因果单向边界与逃逸速度阈值' },
  { term: '测地线', reason: '弯曲时空中的惯性运动轨迹' },
  { term: '霍金辐射', reason: '视界量子涨落与黑洞蒸发' },
  { term: '全息原理', reason: '体积信息编码于边界表面积' },
  { term: '黎曼曲率张量', reason: '潮汐引力与平行移动偏转度量' },
  { term: '奇点定理', reason: '俘获面导致的测地线不完备' },
  { term: '朗道尔原理', reason: '信息擦除的最小热力学耗散' },
  { term: '玻尔兹曼熵', reason: '宏观态对应的微观相空间体积' },
  { term: '信息熵', reason: '随机变量平均不确定性度量' },
  { term: '量子纠缠', reason: '复合量子态不可分非定域关联' },
  { term: '贝尔不等式', reason: '定域隐变量理论的实验证伪界' },
  { term: '史瓦西半径', reason: '静态球对称黑洞的视界临界半径' },
  { term: '黑洞信息悖论', reason: '幺正演化与热谱蒸发的深层冲突' },
  { term: '里奇张量', reason: '曲率缩并与能动张量直接耦合' },
  { term: '韦尔张量', reason: '真空引力波与纯潮汐拉伸分量' },
  { term: '相空间', reason: '系统广义坐标与动量的完整态空间' },
  { term: '幺正演化', reason: '封闭量子系统概率守恒的时间演化' },
  { term: '纠缠熵', reason: '子系统约化密度矩阵的冯诺依曼熵' },
];

export function fallbackExtractConcepts(input: ConceptExtractInput): ExtractedConcept[] {
  const text = input.assistantReply;
  const found: ExtractedConcept[] = [];
  const seen = new Set<string>();

  const pushTerm = (term: string, reason: string) => {
    const clean = term.trim();
    if (clean.length < 2 || clean.length > 32) return;
    if (seen.has(clean)) return;
    if (!text.includes(clean)) return;
    seen.add(clean);
    found.push({ term: clean, reason });
  };

  // 1. Prioritize existing workspace nodes mentioned verbatim in reply (enables instant teleport / cross-sector link)
  for (const nodeId of input.existingNodeIds) {
    if (nodeId === input.currentNodeTitle) continue;
    if (text.includes(nodeId)) {
      pushTerm(nodeId, '工作区已存在对应独立节点');
    }
    if (found.length >= 6) return found;
  }

  // 2. Known conceptual terms appearing verbatim in text
  for (const item of KNOWN_DOMAIN_TERMS) {
    if (found.length >= 6) return found;
    pushTerm(item.term, item.reason);
  }

  // 3. Extract quoted concepts 「...」 / “...” / 『...』
  for (const m of text.matchAll(/[「『“]([^「」『』“”\s]{2,14})[」』”]/g)) {
    if (found.length >= 6) break;
    const term = m[1];
    if (term && !term.includes('—') && !term.includes('，')) {
      pushTerm(term, '正文强调的核心概念');
    }
  }

  // 4. Extract bullet/definition lead terms before colon (e.g. "规模化奶牛场：...")
  for (const m of text.matchAll(/(?:^|[\n•·\-]\s*)([\u4e00-\u9fa5A-Za-z0-9]{2,12})[：:]/gm)) {
    if (found.length >= 6) break;
    const term = m[1];
    if (term && !/^(?:例如|比如|常见|包括|具体|注意|说明|总结|原因|方式|步骤)$/.test(term)) {
      pushTerm(term, '定义/分项核心概念');
    }
  }

  // 5. Extract enumerated Chinese noun phrases separated by "、" (e.g. "苜蓿青贮、燕麦青贮、高粱青贮")
  for (const m of text.matchAll(/([\u4e00-\u9fa5]{2,8})、([\u4e00-\u9fa5]{2,8})/g)) {
    if (found.length >= 6) break;
    if (m[1]) pushTerm(m[1], '并列专业概念');
    if (found.length < 6 && m[2]) pushTerm(m[2], '并列专业概念');
  }

  // 6. Extract Chinese technical/domain noun compounds
  const cnConceptRe =
    /([\u4e00-\u9fa5]{2,6}(?:原理|定理|引擎|架构|协议|算法|模型|机制|模式|契约|接口|组件|插件|图谱|矩阵|准星|视口|拓扑|管线|框架|策略|通道|缓存|索引|网关|路由|容器|内核|闭包|渲染|布局|扇区|节点|分支|持久化|分布|网络|系统|结构|效应|定律|方程|张量|空间|变换|函数|量子|视界|辐射|引力|熵|牧场|青贮|饲料|畜牧业|体系|规模化|标准|设施|链条))/g;
  for (const m of text.matchAll(cnConceptRe)) {
    if (found.length >= 6) break;
    const term = m[1];
    if (term) pushTerm(term, '正文识别的核心术语');
  }

  // 7. Extract technical Latin identifiers (CamelCase / dotted / acronyms)
  for (const m of text.matchAll(/\b([A-Z][A-Za-z0-9._/=-]{2,22})\b/g)) {
    if (found.length >= 6) break;
    const term = m[1];
    if (
      term &&
      term !== 'ORIGIN' &&
      term !== 'ACTIVE' &&
      term !== 'HTTP' &&
      term !== 'JSON' &&
      term !== 'HTML' &&
      term !== 'TRUE' &&
      term !== 'FALSE'
    ) {
      pushTerm(term, '关键技术概念标识');
    }
  }

  return assertValidExtractedConcepts(found.slice(0, 6));
}

export async function runOriginAnchorPrompt(
  input: OriginAnchorInput,
  invokeLlm?: LlmInvokeFn,
): Promise<OriginAnchorOutput> {
  const def = getPromptById('cortex.origin-anchor');
  const vars: Record<string, string | undefined> = {
    parentNodeTitle: input.parentNodeTitle.slice(0, 160),
    sectorSlogan: input.sectorSlogan.slice(0, 120),
    conceptTerm: input.conceptTerm.slice(0, 120),
    ...(input.sourceExcerpt ? { sourceExcerpt: input.sourceExcerpt.slice(0, 600) } : {}),
  };
  const rendered = renderPrompt(def, vars);

  if (invokeLlm) {
    try {
      const responseText = (await invokeLlm(rendered)).trim();
      if (responseText.length > 0) {
        return { rendered, responseText, usedFallback: false };
      }
    } catch {
      // Fall through cleanly to deterministic anchor
    }
  }

  const excerptHint = input.sourceExcerpt
    ? `（来源摘录：${input.sourceExcerpt.slice(0, 80)}）`
    : '';
  const responseText = `【全新独立会话 · 0轮待定】已围绕「${input.conceptTerm}」隔离出独立上下文（衍生自 [${input.parentNodeTitle}] · ${input.sectorSlogan}）${excerptHint}。该概念在此分支中独立推演，不污染父会话历史；继续追问一次即可自动固化为存活节点。`;

  return { rendered, responseText, usedFallback: true };
}

export async function runConceptExtractPrompt(
  input: ConceptExtractInput,
  invokeLlm?: LlmInvokeFn,
): Promise<ConceptExtractOutput> {
  const def = getPromptById('cortex.concept-extract');
  const existingCsv = input.existingNodeIds.join(',').slice(0, 2000);
  const vars: Record<string, string | undefined> = {
    currentNodeTitle: input.currentNodeTitle.slice(0, 160),
    ...(existingCsv.length > 0 ? { existingNodeIds: existingCsv } : {}),
    assistantReply: input.assistantReply.slice(0, 12000),
  };
  const rendered = renderPrompt(def, vars);

  if (invokeLlm) {
    try {
      const raw = await invokeLlm(rendered);
      const parsed: unknown = JSON.parse(stripJsonFences(raw));
      const validated = assertValidExtractedConcepts(parsed).filter((item) =>
        input.assistantReply.includes(item.term),
      );
      if (validated.length > 0) {
        return { rendered, concepts: validated, usedFallback: false };
      }
    } catch {
      // Fall back to deterministic extraction
    }
  }

  return {
    rendered,
    concepts: fallbackExtractConcepts(input),
    usedFallback: true,
  };
}

export async function runCrossSectorBridgePrompt(
  input: CrossSectorBridgeInput,
  invokeLlm?: LlmInvokeFn,
): Promise<CrossSectorBridgeOutput> {
  const def = getPromptById('cortex.cross-sector-bridge');
  const summaryLines = input.candidateNodes
    .slice(0, 30)
    .map((c) => `- [${c.cluster}] ${c.id}: ${c.title}`)
    .join('\n')
    .slice(0, 4000);

  const vars: Record<string, string | undefined> = {
    sourceNodeId: input.sourceNodeId.slice(0, 120),
    sourceSummary: input.sourceSummary.slice(0, 1000),
    candidateNodesSummary: summaryLines || '(none)',
  };
  const rendered = renderPrompt(def, vars);

  if (invokeLlm && input.candidateNodes.length > 0) {
    try {
      const raw = await invokeLlm(rendered);
      const parsed: unknown = JSON.parse(stripJsonFences(raw));
      const validIds = new Set(input.candidateNodes.map((c) => c.id));
      const validated = assertValidBridgeSuggestions(parsed).filter((s) =>
        validIds.has(s.targetNodeId),
      );
      return { rendered, suggestions: validated, usedFallback: false };
    } catch {
      // Fall back cleanly
    }
  }

  // Deterministic keyword overlap fallback for offline environments
  const suggestions: CrossSectorBridgeSuggestion[] = [];
  for (const cand of input.candidateNodes) {
    if (input.sourceSummary.includes(cand.id)) {
      suggestions.push({
        targetNodeId: cand.id,
        label: '概念共振',
        confidence: 0.78,
      });
      if (suggestions.length >= 2) break;
    }
  }

  return {
    rendered,
    suggestions: assertValidBridgeSuggestions(suggestions),
    usedFallback: true,
  };
}
