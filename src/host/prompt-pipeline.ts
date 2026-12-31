import {
  assertValidBridgeSuggestions,
  assertValidExtractedConcepts,
  assertValidInferredEdgeRelations,
  type CrossSectorBridgeSuggestion,
  type ExtractedConcept,
  type InferredEdgeRelation,
} from '../contracts/bridge.schema.js';
import type { GraphNode } from '../contracts/graph.schema.js';
import { sanitizeEdgeLabel } from '../core/store.js';
import { getPromptById } from '../prompts/registry.js';
import { renderPrompt, type RenderedPrompt } from '../prompts/render.js';

export type LlmInvokeFn = (rendered: RenderedPrompt) => Promise<string>;

export interface OriginAnchorInput {
  readonly parentNodeTitle: string;
  readonly sectorSlogan: string;
  readonly conceptTerm: string;
  readonly ancestorPath?: string;
  readonly sourceExcerpt?: string;
}

export interface OriginAnchorOutput {
  readonly rendered: RenderedPrompt;
  readonly responseText: string;
  readonly usedFallback: boolean;
}

export interface ConceptExtractInput {
  readonly currentNodeTitle: string;
  readonly sectorSlogan?: string;
  readonly existingNodeIds: readonly string[];
  readonly assistantReply: string;
  readonly maxConcepts?: number;
  readonly strictDomainFilter?: boolean;
}

export interface ConceptExtractOutput {
  readonly rendered: RenderedPrompt;
  readonly concepts: ExtractedConcept[];
  readonly usedFallback: boolean;
  readonly fallbackReason?: string;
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

export interface EdgeRelationNodeContext {
  readonly id: string;
  readonly title: string;
  readonly note?: string;
  readonly sourceExcerpt?: string;
  readonly summary?: string;
}

export interface EdgeRelationItemInput {
  readonly edgeId: string;
  readonly from: string;
  readonly to: string;
  readonly currentLabel: string;
}

export interface EdgeRelationInferInput {
  readonly sectorSlogan: string;
  readonly nodes: readonly EdgeRelationNodeContext[];
  readonly edges: readonly EdgeRelationItemInput[];
}

export interface EdgeRelationInferOutput {
  readonly rendered: RenderedPrompt;
  readonly relations: InferredEdgeRelation[];
  readonly usedFallback: boolean;
  readonly fallbackReason?: string;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  if (match?.[1]) return match[1].trim();
  return trimmed;
}

function extractJsonArrayText(raw: string): string {
  const cleaned = stripJsonFences(raw);
  if (cleaned.startsWith('[') && cleaned.endsWith(']')) return cleaned;
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start !== -1 && end > start) {
    return cleaned.slice(start, end + 1).trim();
  }
  return cleaned;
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

const GENERIC_CN_STOPWORDS = new Set([
  '系统', '数据', '内容', '方式', '方法', '效果', '问题', '情况', '结果', '过程',
  '状态', '功能', '模块', '部分', '地方', '方面', '特点', '优势', '缺点', '原因',
  '作用', '意义', '价值', '策略', '方案', '解决方案', '注意事项', '核心功能', '主要特点',
  '工作原理', '使用方法', '常见问题', '最佳实践', '基本概念', '相关概念', '关键点',
  '总结', '示例', '说明', '提示', '建议', '注意', '例如', '比如', '包括', '以下',
  '以上', '当前', '默认', '本地', '全局', '正文', '原文', '文本', '消息', '回复',
  '设置', '配置', '参数', '选项', '按钮', '页面', '界面', '面板', '列表', '历史',
  '记录', '目录', '文件', '路径', '代码', '规则', '逻辑', '流程', '操作', '步骤',
  '阶段', '环节', '场景', '需求', '目标', '范围', '长度', '数量', '大小', '时间',
  '速度', '性能', '效率', '质量', '精度', '准确度', '稳定性', '兼容性', '安全性',
  '可靠性', '核心术语', '核心概念', '专业概念', '领域概念', '关键词', '概念词',
]);

const GENERIC_ASCII_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'true', 'false', 'null',
  'undefined', 'return', 'const', 'let', 'var', 'function', 'async', 'await',
  'import', 'export', 'class', 'interface', 'type', 'string', 'number', 'boolean',
  'object', 'array', 'void', 'error', 'status', 'data', 'value', 'index', 'item',
  'list', 'name', 'text', 'node', 'edge', 'json', 'http', 'https', 'html', 'css',
  'svg', 'dom', 'api', 'url', 'utf', 'nan', 'origin', 'active', 'pending', 'ok',
  'get', 'post', 'put', 'delete', 'info', 'warn', 'debug', 'test', 'demo',
]);

const ORDINAL_PHASE_RE =
  /^(?:第[一二三四五六七八九十百0-9]+(?:步|阶段|层|点|类|种|条|项|部分|章|节|轮|次)|(?:步骤|阶段|层面|方案|规则|选项)[一二三四五六七八九十0-9]+)$/;

const CLAUSE_PREFIX_RE =
  /^(?:是指|装入|切碎|压实|在|对|把|将|被|由|从|向|往|为|给|按|据|经|凭|通过|根据|由于|因为|如果|若|当|只要|只有|虽然|尽管|无论|可以|能够|需要|必须|应该|应当|建议|尽量|不要|不能|无法|不会|没有|不是|已经|正在|即将|刚刚|自动|手动|直接|立即|先|再|然后|接着|同时|并且|而且|或者|以及|用于|用来|进行|实现|支持|提供|完成|执行|触发|调用|返回|激活|切换|打开|关闭|创建|删除|切除|移除|保留|保持|避免|防止|确保|保证|检查|验证|过滤|拦截|提取|识别|匹配|渲染|高亮|显示|展示|隐藏|加载|读取|写入|保存|更新|修改|升级|优化|解决|修复|处理|控制|管理|使用|采用|基于|针对|关于|有关|所有|全部|每个|各个|任何|某些|这种|那种|这个|那个|这些|那些|以下|以上|上述|如下|当前|目前|现在|之前|之后|此时|如何|怎么|什么|为什么|是否)/;

const CLAUSE_SUFFIX_RE =
  /(?:出现|存在|发生|进行|开始|结束|完成|生效|失效|失败|成功|运行|执行|触发|返回|切换|打开|关闭|保存|落盘|归档|删除|移除|清空|覆盖|污染|阻塞|卡顿|闪屏|崩溃|报错|为止|之后|之前|期间|左右|以上|以下|以内|以外|即可|而已|罢了|的话|时候|的时候|为止|中出现|中使用|中运行)$/;

const CLAUSE_INNER_PARTICLE_RE =
  /[的了着过吗呢吧啊把被给让使令并且但却而则就都也还很更最太挺或]|(?:必须|应该|可以|不能|无法|不会|不是|没有|是否|如何|怎么|什么|为什么|非常|十分|原文|正文|装入|是指|用于)/;

const CODE_NOISE_RE = /(?:=>|::|[(){}[\]<>$\\]|https?:\/\/|\.(?:ts|tsx|js|mjs|cjs|json|md|css|html|yml|yaml|png|jpg|svg)\b)/i;

/**
 * Lightweight deterministic noun gatekeeper shared by both LLM and offline extractors.
 * Rejects predicate/prepositional clauses (e.g. "在正文中原文出现"), meta headings ("第一阶段"),
 * generic fillers, and local code identifiers while preserving genuine domain terminology.
 */
export function isValidDomainTerm(term: string, currentNodeTitle?: string): boolean {
  const clean = term.trim();
  if (clean.length < 2 || clean.length > 28) return false;
  if (/[\s，。！？；：、,.!?;:"'""''`~|]/.test(clean)) return false;
  if (CODE_NOISE_RE.test(clean)) return false;
  if (/^[0-9.%+-]+$/.test(clean)) return false;
  if (ORDINAL_PHASE_RE.test(clean)) return false;

  if (currentNodeTitle) {
    const normTitle = currentNodeTitle.trim().replace(/（.*?）|\(.*?\)/g, '').trim();
    if (normTitle && (clean === normTitle || clean === currentNodeTitle.trim())) {
      return false;
    }
  }

  const hasChinese = /[\u4e00-\u9fa5]/.test(clean);
  if (hasChinese) {
    const pureChinese = /^[\u4e00-\u9fa5]+$/.test(clean);
    if (pureChinese && clean.length > 8) return false;
    if (!pureChinese && clean.length > 16) return false;
    if (GENERIC_CN_STOPWORDS.has(clean)) return false;
    if (CLAUSE_PREFIX_RE.test(clean)) return false;
    if (CLAUSE_SUFFIX_RE.test(clean)) return false;
    if (CLAUSE_INNER_PARTICLE_RE.test(clean)) return false;
    return true;
  }

  // Pure Latin / technical identifier path
  if (!/[A-Za-z]/.test(clean)) return false;
  if (clean.length < 2 || clean.length > 24) return false;
  if (GENERIC_ASCII_STOPWORDS.has(clean.toLowerCase())) return false;
  // Reject JS local camelCase function/variable names (e.g. fallbackExtractConcepts) & snake_case vars
  if (/^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(clean)) return false;
  if (/^[a-z0-9]+_[a-z0-9_]+$/.test(clean)) return false;
  // Require at least one uppercase letter for standalone Latin technical terms (PascalCase / acronyms)
  if (!/[A-Z]/.test(clean)) return false;
  return true;
}

const COMPOUND_SUFFIX_RE =
  /(?:原理|定理|定律|方程|悖论|辐射|视界|张量|效应|算法|协议|架构|引擎|契约|拓扑|矩阵|牧场|青贮|饲料|奶牛场|畜牧业|发酵|日粮|体系|链条|微积分|光谱|量子|引力|纠缠|曲面|流形|算子|神经网络|编译器|解释器|虚拟机|数据库|中间件|微服务|区块链|密码学)$/;

function segmentChineseWords(text: string): string[] {
  const SegCtor = (
    Intl as unknown as {
      Segmenter?: new (
        locale: string,
        opts: { granularity: 'word' },
      ) => { segment(input: string): Iterable<{ segment: string; isWordLike?: boolean }> };
    }
  ).Segmenter;
  if (typeof SegCtor !== 'function') return [];
  const seg = new SegCtor('zh-CN', { granularity: 'word' });
  const words: string[] = [];
  for (const part of seg.segment(text)) {
    if (part.isWordLike) words.push(part.segment);
  }
  return words;
}

export function fallbackExtractConcepts(input: ConceptExtractInput): ExtractedConcept[] {
  const text = input.assistantReply;
  const maxConcepts = Math.max(1, Math.min(8, input.maxConcepts ?? 6));
  const strict = input.strictDomainFilter !== false;
  const found: ExtractedConcept[] = [];
  const seen = new Set<string>();

  const pushTerm = (term: string, reason: string, bypassGatekeeper = false) => {
    const clean = term.trim();
    if (clean.length < 2 || clean.length > 28) return;
    if (seen.has(clean)) return;
    if (!text.includes(clean)) return;
    if (!bypassGatekeeper && strict && !isValidDomainTerm(clean, input.currentNodeTitle)) return;
    seen.add(clean);
    found.push({ term: clean, reason });
  };

  // 1. Existing workspace nodes mentioned verbatim in reply (always allowed for instant teleport)
  for (const nodeId of input.existingNodeIds) {
    if (nodeId === input.currentNodeTitle) continue;
    if (text.includes(nodeId)) {
      pushTerm(nodeId, '工作区已存在对应独立节点', true);
    }
    if (found.length >= maxConcepts) return found;
  }

  // 2. Known reference domain terms appearing verbatim in text
  for (const item of KNOWN_DOMAIN_TERMS) {
    if (found.length >= maxConcepts) return found;
    pushTerm(item.term, item.reason);
  }

  // 3. Bilingual parenthetical definitions: e.g. "事件视界（Event Horizon）" or "反刍动物(Ruminant)"
  for (const m of text.matchAll(/([\u4e00-\u9fa5]{2,8})\s*[（(][A-Za-z][A-Za-z0-9\s-]{2,32}[）)]/g)) {
    if (found.length >= maxConcepts) break;
    if (m[1]) pushTerm(m[1], '中英对照定义术语');
  }

  // 4. Quoted or book-titled proper nouns passing noun gatekeeper
  for (const m of text.matchAll(/[「『“《]([^「」『』“”《》\s]{2,10})[」』”》]/g)) {
    if (found.length >= maxConcepts) break;
    if (m[1]) pushTerm(m[1], '正文引述专有概念');
  }

  // 5. Bullet/definition lead nouns before colon (strictly gated so clauses & phase titles are rejected)
  for (const m of text.matchAll(/(?:^|[\n•·\-]\s*)([\u4e00-\u9fa5A-Za-z0-9]{2,8})[：:]/gm)) {
    if (found.length >= maxConcepts) break;
    if (m[1]) pushTerm(m[1], '定义/分项领域名词');
  }

  // 6. Intl.Segmenter real Chinese word segmentation + adjacent compound noun merging (zero mid-word slicing!)
  if (found.length < maxConcepts) {
    const words = segmentChineseWords(text.slice(0, 6000));
    const freq = new Map<string, number>();
    for (let i = 0; i < words.length; i++) {
      const w = words[i] ?? '';
      if (/^[\u4e00-\u9fa5]{2,6}$/.test(w) && isValidDomainTerm(w, input.currentNodeTitle)) {
        freq.set(w, (freq.get(w) ?? 0) + 1);
      }
      const next = words[i + 1] ?? '';
      const pair = `${w}${next}`;
      if (
        w.length >= 2 &&
        next.length >= 2 &&
        /^[\u4e00-\u9fa5]{4,8}$/.test(pair) &&
        COMPOUND_SUFFIX_RE.test(pair) &&
        text.includes(pair) &&
        isValidDomainTerm(pair, input.currentNodeTitle)
      ) {
        freq.set(pair, (freq.get(pair) ?? 0) + 3);
      }
    }
    const ranked = [...freq.entries()]
      .filter(([term, count]) => count >= 2 || COMPOUND_SUFFIX_RE.test(term))
      .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);
    for (const [term] of ranked) {
      if (found.length >= maxConcepts) break;
      pushTerm(term, '正文高频领域名词');
    }
  }

  // 8. PascalCase / Acronym technical proper nouns (e.g. TypeBox, TreeWalker, TMR)
  for (const m of text.matchAll(/\b([A-Z][A-Za-z0-9]{1,20})\b/g)) {
    if (found.length >= maxConcepts) break;
    if (m[1]) pushTerm(m[1], '专业技术专有名词');
  }

  return assertValidExtractedConcepts(found.slice(0, maxConcepts));
}

function sanitizePromptVar(raw: string, maxLen: number): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function buildOriginAnchorVars(input: OriginAnchorInput): Record<string, string | undefined> {
  const parentNodeTitle = sanitizePromptVar(input.parentNodeTitle, 160) || '父节点';
  const sectorSlogan = sanitizePromptVar(input.sectorSlogan, 120) || '主题扇区';
  const conceptTerm = sanitizePromptVar(input.conceptTerm, 120) || '概念';
  const ancestorPath = sanitizePromptVar(
    input.ancestorPath?.trim() || `${parentNodeTitle} -> ${conceptTerm}`,
    400,
  );
  const sourceExcerpt = sanitizePromptVar(
    input.sourceExcerpt?.trim() || '（无摘录，请严格按所属扇区与概念演进路径所属领域作答）',
    600,
  );
  return {
    parentNodeTitle,
    sectorSlogan,
    conceptTerm,
    ancestorPath,
    sourceExcerpt,
  };
}

export function renderOriginAnchorSystemContext(input: OriginAnchorInput): string {
  const def = getPromptById('cortex.origin-anchor');
  return renderPrompt(def, buildOriginAnchorVars(input)).system;
}

export async function runOriginAnchorPrompt(
  input: OriginAnchorInput,
  invokeLlm?: LlmInvokeFn,
): Promise<OriginAnchorOutput> {
  const def = getPromptById('cortex.origin-anchor');
  const rendered = renderPrompt(def, buildOriginAnchorVars(input));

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
  const maxConcepts = Math.max(1, Math.min(8, input.maxConcepts ?? 6));
  const strict = input.strictDomainFilter !== false;
  const existingCsv = input.existingNodeIds.join(',').slice(0, 2000);
  const existingSet = new Set(input.existingNodeIds);
  const vars: Record<string, string | undefined> = {
    ...(input.sectorSlogan ? { sectorSlogan: input.sectorSlogan.slice(0, 120) } : {}),
    currentNodeTitle: input.currentNodeTitle.slice(0, 160),
    ...(existingCsv.length > 0 ? { existingNodeIds: existingCsv } : {}),
    assistantReply: input.assistantReply.slice(0, 12000),
  };
  const rendered = renderPrompt(def, vars);

  let fallbackReason: string | undefined;
  if (invokeLlm) {
    try {
      const raw = await invokeLlm(rendered);
      if (raw.trim().length > 0) {
        const parsed: unknown = JSON.parse(extractJsonArrayText(raw));
        const validated = assertValidExtractedConcepts(parsed)
          .filter((item) => input.assistantReply.includes(item.term))
          .filter(
            (item) =>
              existingSet.has(item.term) ||
              !strict ||
              isValidDomainTerm(item.term, input.currentNodeTitle),
          )
          .slice(0, maxConcepts);
        // Respect intentional empty array [] from the LLM (zero-noise "宁缺毋滥")
        return { rendered, concepts: validated, usedFallback: false };
      }
      fallbackReason = '宿主 LLM 返回空文本';
    } catch (err) {
      fallbackReason = err instanceof Error ? err.message : String(err);
    }
  } else {
    fallbackReason = '未配置宿主 LLM 或已切换离线模式';
  }

  return {
    rendered,
    concepts: fallbackExtractConcepts(input),
    usedFallback: true,
    ...(fallbackReason ? { fallbackReason } : {}),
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

const OPERATIONAL_EDGE_LABELS = new Set([
  '点词分化',
  '划词分化',
  '手动连线',
  '手动新增',
  'manual',
  '0轮速查',
  '点词固化',
  '钉住留存',
]);

function inferDeterministicRelationLabel(
  edge: EdgeRelationItemInput,
  fromNode: EdgeRelationNodeContext | undefined,
  toNode: EdgeRelationNodeContext | undefined,
  rootNodeId: string | undefined,
): string {
  const current = sanitizeEdgeLabel(edge.currentLabel);
  if (current && !OPERATIONAL_EDGE_LABELS.has(current)) {
    return current;
  }

  const targetCorpus = [
    toNode?.id ?? edge.to,
    toNode?.title ?? '',
    toNode?.note ?? '',
    toNode?.sourceExcerpt ?? '',
    toNode?.summary ?? '',
  ].join(' ');

  if (/(?:原理|机制|射频|效应|热力学|定理|定律|方程|公式|算法)/.test(targetCorpus)) {
    return '核心原理';
  }
  if (/(?:演进|历史|代际|迭代|版本|升级|发展|FLX|CPT|\bv\d+)/i.test(targetCorpus)) {
    return '技术演进';
  }
  if (/(?:对比|比较|竞品|差异|优缺点|区别|替代|优玛吉)/.test(targetCorpus)) {
    return '竞品对比';
  }
  if (/(?:应用|场景|临床|案例|实践|方案|治疗|紧致|抗衰|部署)/.test(targetCorpus)) {
    return '应用场景';
  }
  if (/(?:周期|代谢|参数|阈值|指标|半径|频率|温度|能量|量化)/.test(targetCorpus)) {
    return '关键机制';
  }
  if (/(?:医疗|公司|厂商|品牌|机构|平台|生态|企业)/.test(targetCorpus)) {
    return '关联主体';
  }
  if (/(?:组成|结构|模块|组件|架构|体系|分层|构成)/.test(targetCorpus)) {
    return '组成结构';
  }
  if (/(?:问题|风险|局限|副作用|悖论|故障|冲突|挑战)/.test(targetCorpus)) {
    return '衍生问题';
  }
  if (
    fromNode &&
    ((toNode?.sourceExcerpt && toNode.sourceExcerpt.includes(fromNode.id)) ||
      (toNode?.note && toNode.note.includes(fromNode.id)))
  ) {
    return '细分延展';
  }
  if (rootNodeId && edge.from === rootNodeId) {
    return '核心分支';
  }
  return '概念关联';
}

export function fallbackInferEdgeRelations(
  input: EdgeRelationInferInput,
): InferredEdgeRelation[] {
  const nodeMap = new Map(input.nodes.map((n) => [n.id, n]));
  const rootNodeId = input.nodes[0]?.id;
  const out: InferredEdgeRelation[] = [];
  for (const edge of input.edges) {
    const label = sanitizeEdgeLabel(
      inferDeterministicRelationLabel(
        edge,
        nodeMap.get(edge.from),
        nodeMap.get(edge.to),
        rootNodeId,
      ),
    );
    if (!label) continue;
    out.push({ edgeId: edge.edgeId, label });
  }
  return assertValidInferredEdgeRelations(out);
}

export async function inferEdgeRelations(
  input: EdgeRelationInferInput,
  invokeLlm?: LlmInvokeFn,
): Promise<EdgeRelationInferOutput> {
  const def = getPromptById('cortex.edge-relation-infer');
  const nodesContext =
    input.nodes
      .slice(0, 40)
      .map((n) => {
        const parts: string[] = [`- [${n.id}] ${n.title}`];
        if (n.note?.trim()) parts.push(`笔记: ${n.note.trim().replace(/\s+/g, ' ').slice(0, 120)}`);
        if (n.sourceExcerpt?.trim()) {
          parts.push(`摘录: ${n.sourceExcerpt.trim().replace(/\s+/g, ' ').slice(0, 100)}`);
        }
        if (n.summary?.trim()) {
          parts.push(`摘要: ${n.summary.trim().replace(/\s+/g, ' ').slice(0, 140)}`);
        }
        return parts.join(' | ');
      })
      .join('\n')
      .slice(0, 6000) || '(none)';

  const edgesList =
    input.edges
      .slice(0, 80)
      .map((e) => `- edgeId=${e.edgeId} | ${e.from} -> ${e.to} | 当前标签=${e.currentLabel}`)
      .join('\n')
      .slice(0, 4000) || '(none)';

  const rendered = renderPrompt(def, {
    sectorSlogan: (input.sectorSlogan || '当前知识扇区').slice(0, 160),
    nodesContext,
    edgesList,
  });

  if (input.edges.length === 0) {
    return { rendered, relations: [], usedFallback: false };
  }

  let fallbackReason: string | undefined;
  if (invokeLlm) {
    try {
      const raw = await invokeLlm(rendered);
      if (raw.trim().length > 0) {
        const parsed: unknown = JSON.parse(extractJsonArrayText(raw));
        const validated = assertValidInferredEdgeRelations(parsed);
        const validEdgeIds = new Set(input.edges.map((e) => e.edgeId));
        const seen = new Set<string>();
        const cleaned: InferredEdgeRelation[] = [];
        for (const item of validated) {
          if (!validEdgeIds.has(item.edgeId) || seen.has(item.edgeId)) continue;
          const label = sanitizeEdgeLabel(item.label);
          if (!label) continue;
          seen.add(item.edgeId);
          cleaned.push({ edgeId: item.edgeId, label });
        }
        if (cleaned.length > 0) {
          return {
            rendered,
            relations: assertValidInferredEdgeRelations(cleaned),
            usedFallback: false,
          };
        }
        fallbackReason = '宿主 LLM 未返回可匹配的连线关系';
      } else {
        fallbackReason = '宿主 LLM 返回空文本';
      }
    } catch (err) {
      fallbackReason = err instanceof Error ? err.message : String(err);
    }
  } else {
    fallbackReason = '未配置宿主 LLM 或已切换离线模式';
  }

  return {
    rendered,
    relations: fallbackInferEdgeRelations(input),
    usedFallback: true,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}
