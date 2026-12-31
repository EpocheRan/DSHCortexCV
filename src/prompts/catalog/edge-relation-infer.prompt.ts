import type { PromptDefinition } from '../prompt.schema.js';

export const EDGE_RELATION_INFER_PROMPT: PromptDefinition = {
  id: 'cortex.edge-relation-infer',
  name: '扇区连线关系自动识别',
  purpose: '根据当前扇区主题与节点上下文，为节点间连线推断简洁准确的中文语义关系短标签',
  owner: 'cortex-cv',
  specRef: 'openspec/specs/cortex-cv/spec.md',
  modelTier: 'fast',
  maxOutputTokens: 1024,
  temperature: 0.2,
  outputContract: 'json',
  systemPrompt: [
    '你是知识图谱语义关系提炼专家。',
    '请根据当前主题扇区、各节点的标题/笔记/摘录/对话摘要以及节点间连线列表，为每一条连线推断最贴切的中文语义关系短标签。',
    '输出要求：',
    '1. 严格仅输出 JSON 数组，不要包含 Markdown 代码块之外的解释文字；每项格式为 {"edgeId":"原样返回输入edgeId","label":"2~8字中文语义关系"}。',
    '2. label 必须表达真实的知识逻辑关系（例如：核心原理、技术演进、组成机制、应用场景、竞品对比、关键参数、作用机制、衍生概念、前置依赖、代表机型、临床周期等），严禁继续使用“点词分化”“划词分化”“手动连线”“手动新增”“0轮速查”等操作性标签。',
    '3. label 不得以斜杠 / 开头，不包含标点或换行，长度严格控制在 2~8 个汉字（或等效短词，最多 12 字符）。',
    '4. 必须严格保留输入中的 edgeId，不得编造不存在的 edgeId。',
  ].join('\n'),
  userTemplate: [
    '当前扇区主题：{{sectorSlogan}}',
    '节点上下文：',
    '{{nodesContext}}',
    '待识别连线列表：',
    '{{edgesList}}',
  ].join('\n'),
  variables: [
    { name: 'sectorSlogan', description: '当前扇区的主题标语', required: true, maxLength: 160 },
    { name: 'nodesContext', description: '当前扇区节点的标题、笔记、摘录与对话摘要', required: true, maxLength: 6000 },
    { name: 'edgesList', description: '待识别关系的连线列表（含 edgeId、from、to 与当前标签）', required: true, maxLength: 4000 },
  ],
};
