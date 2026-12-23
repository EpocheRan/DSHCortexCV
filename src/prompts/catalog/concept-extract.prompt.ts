import type { PromptDefinition } from '../prompt.schema.js';

export const CONCEPT_EXTRACT_PROMPT: PromptDefinition = {
  id: 'cortex.concept-extract',
  name: '对话正文异步识词提取',
  purpose: '在 AI 回复结束后由快模型异步提取值得下钻的概念词，供正文下划线高亮与一键分化',
  owner: 'cortex-cv',
  specRef: 'openspec/specs/cortex-cv/spec.md',
  modelTier: 'fast',
  maxOutputTokens: 512,
  temperature: 0.1,
  outputContract: 'json',
  systemPrompt: [
    '你是轻量级概念提取器。从给定回复文本中挑出最值得独立开分支深挖的 3 至 6 个核心术语。',
    '严格输出 JSON 数组，每项包含 term（原文精确子串）与 reason（不超过 20 字）。禁止输出 Markdown 代码围栏与额外解释。',
  ].join('\n'),
  userTemplate: '当前节点：{{currentNodeTitle}}\n已有节点清单：{{existingNodeIds}}\n待提取正文：\n{{assistantReply}}',
  variables: [
    { name: 'currentNodeTitle', description: '当前所在节点标题', required: true, maxLength: 160 },
    { name: 'existingNodeIds', description: '工作区已有节点名称列表（逗号分隔）', required: false, maxLength: 2000 },
    { name: 'assistantReply', description: '刚生成完毕的助手回复正文', required: true, maxLength: 12000 },
  ],
};
