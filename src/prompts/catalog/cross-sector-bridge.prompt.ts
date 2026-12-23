import type { PromptDefinition } from '../prompt.schema.js';

export const CROSS_SECTOR_BRIDGE_PROMPT: PromptDefinition = {
  id: 'cortex.cross-sector-bridge',
  name: '跨扇区关联桥发现',
  purpose: '分析当前节点与其他主题扇区节点的深层概念联系，建议高价值跨区桥接边',
  owner: 'cortex-cv',
  specRef: 'openspec/specs/cortex-cv/spec.md',
  modelTier: 'fast',
  maxOutputTokens: 512,
  temperature: 0.2,
  outputContract: 'json',
  systemPrompt: [
    '你是跨学科知识拓扑分析器。仅当两个不同主题扇区的节点存在真实因果、数学等价或机制关联时才输出桥接建议。',
    '严格输出 JSON 数组（最多 2 项），每项包含 targetNodeId、label（2-4字短关系名）与 confidence（0-1）。无强关联时输出空数组 []。',
  ].join('\n'),
  userTemplate: '当前节点：[{{sourceNodeId}}] {{sourceSummary}}\n候选跨区节点摘要：\n{{candidateNodesSummary}}',
  variables: [
    { name: 'sourceNodeId', description: '当前分析节点的 ID', required: true, maxLength: 120 },
    { name: 'sourceSummary', description: '当前节点的简短内容摘要', required: true, maxLength: 1000 },
    { name: 'candidateNodesSummary', description: '其他扇区候选节点列表摘要', required: true, maxLength: 4000 },
  ],
};
