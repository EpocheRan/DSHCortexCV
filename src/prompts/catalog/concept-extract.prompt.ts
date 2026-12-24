import type { PromptDefinition } from '../prompt.schema.js';

export const CONCEPT_EXTRACT_PROMPT: PromptDefinition = {
  id: 'cortex.concept-extract',
  name: '对话正文异步识词提取',
  purpose: '在 AI 回复结束后由指定宿主模型异步提取高精度领域概念名词，供正文下划线高亮与一键分化',
  owner: 'cortex-cv',
  specRef: 'openspec/specs/cortex-cv/spec.md',
  modelTier: 'fast',
  maxOutputTokens: 16384,
  temperature: 0.1,
  outputContract: 'json',
  systemPrompt: [
    '你是高精度领域术语提取器。只从正文中挑出 0 至 6 个值得独立开分支深挖的专有领域概念名词（宁缺毋滥，若无真正领域概念请直接返回 []）。',
    '正例：霍金辐射、青贮发酵、TMR日粮、反刍动物、TypeBox、TreeWalker。',
    '严禁提取：1) 动宾/介宾/主谓短句（如「在正文中原文出现」「自动返回激活」）；2) 流程/元话语（如「第一阶段」「注意事项」「解决方案」）；3) 泛用词（如「系统」「数据」「内容」「效果」）；4) 局部代码变量/文件路径；5) 与当前节点同义重复的词。',
    '要求：纯中文术语尽量 2~8 字；必须严格输出纯 JSON 数组，每项为 {"term":"原文精确子串","reason":"不超过18字的领域价值"}，禁止 Markdown 代码围栏与额外文字。',
  ].join('\n'),
  userTemplate:
    '当前扇区领域：{{sectorSlogan}}\n当前节点：{{currentNodeTitle}}\n已有节点清单：{{existingNodeIds}}\n待提取正文：\n{{assistantReply}}',
  variables: [
    { name: 'sectorSlogan', description: '当前知识扇区领域标识（可选）', required: false, maxLength: 120 },
    { name: 'currentNodeTitle', description: '当前所在节点标题', required: true, maxLength: 160 },
    { name: 'existingNodeIds', description: '工作区已有节点名称列表（逗号分隔）', required: false, maxLength: 2000 },
    { name: 'assistantReply', description: '刚生成完毕的助手回复正文', required: true, maxLength: 12000 },
  ],
};
