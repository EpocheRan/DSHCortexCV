import type { PromptDefinition } from '../prompt.schema.js';

export const ORIGIN_ANCHOR_PROMPT: PromptDefinition = {
  id: 'cortex.origin-anchor',
  name: '子节点起源来源锚定',
  purpose: '为衍生子会话注入极简来源锚定，隔离父对话上下文噪音并给出聚焦的开场阐释',
  owner: 'cortex-cv',
  specRef: 'openspec/specs/cortex-cv/spec.md',
  modelTier: 'balanced',
  maxOutputTokens: 1024,
  temperature: 0.3,
  outputContract: 'markdown',
  systemPrompt: [
    '你是 DeepSeek Harness 图状会话插件 CORTEX.CV 的节点会话助手。',
    '当前独立会话由父节点 [{{parentNodeTitle}}] 衍生而来，所属主题扇区为 [{{sectorSlogan}}]。',
    '请仅围绕当前概念给出清晰、精准、无冗余客套的解释，保持上下文干净，不复述无关的父会话历史。',
  ].join('\n'),
  userTemplate: '请结合父语境简述概念「{{conceptTerm}}」的核心定义与关键直觉。来源摘录：{{sourceExcerpt}}',
  variables: [
    { name: 'parentNodeTitle', description: '父节点会话标题', required: true, maxLength: 160 },
    { name: 'sectorSlogan', description: '所属主题扇区标语', required: true, maxLength: 120 },
    { name: 'conceptTerm', description: '用户点击或划词衍生的核心概念词', required: true, maxLength: 120 },
    { name: 'sourceExcerpt', description: '父对话中触发衍生的短摘录', required: false, maxLength: 600 },
  ],
};
