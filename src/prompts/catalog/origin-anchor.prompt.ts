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
    '当前独立子会话聚焦概念「{{conceptTerm}}」，衍生自父节点 [{{parentNodeTitle}}]，所属知识扇区 [{{sectorSlogan}}]，概念演进路径：{{ancestorPath}}。',
    '父对话来源摘录：{{sourceExcerpt}}',
    '领域锚定与防工作区污染规则：',
    '1. 必须严格沿着上述扇区主题、演进路径与来源摘录所属的学科/业务领域来解释「{{conceptTerm}}」，切勿脱离原语境另作他解。',
    '2. 除非扇区主题、父语境或用户当前提问明确指向本地代码仓库，严禁将概念强行解释为当前工作区代码、文档或 AGENTS.md 中的同名术语，也不要调用文件检索或读取工具去扫描本地项目仓库。',
    '3. 保持解释清晰、精准、直击本质，不复述无关历史。',
  ].join('\n'),
  userTemplate: '请结合父语境简述概念「{{conceptTerm}}」的核心定义与关键直觉。',
  variables: [
    { name: 'parentNodeTitle', description: '父节点会话标题', required: true, maxLength: 160 },
    { name: 'sectorSlogan', description: '所属主题扇区标语', required: true, maxLength: 120 },
    { name: 'conceptTerm', description: '用户点击或划词衍生的核心概念词', required: true, maxLength: 120 },
    { name: 'ancestorPath', description: '从起源节点到当前节点的完整概念演进路径', required: false, maxLength: 400 },
    { name: 'sourceExcerpt', description: '父对话中触发衍生的短摘录', required: false, maxLength: 600 },
  ],
};
