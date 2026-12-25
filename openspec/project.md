# DSHCortexCV — 项目上下文与工程约定

## 项目目标
DSHCortexCV 实现 DeepSeek Harness（DSH）图状会话插件 **CORTEX.CV**：
- 每个图谱节点（`GraphNode`）绑定一条真实的独立 DSH 会话（Session）；
- 每个主题扇区（`SectorCluster`）围绕一条起源母体会话（`ORIGIN`）展开局部有向图，支持跨扇区桥接；
- 详见设计规格文档：`docs/dsh-cortex-cv-design-spec.md`。

## 技术栈
- TypeScript（strict ESM，Node >= 22）
- TypeBox（`@sinclair/typebox`）用于业务图谱数据与提示词契约的静态类型 + 运行时 Schema 校验
- 项目治理五件套：OpenSpec + TypeBox + ast-grep + Knip + Lefthook

## 提示词治理铁律
1. **先立 Spec 再改提示词**：新增或变更任何提示词资产，必须先在 `openspec/` 对齐规范，并在提示词定义中通过 `specRef` 绑定生效 Spec。
2. **单一事实源（SSOT）**：所有提示词必须定义在 `src/prompts/catalog/*.prompt.ts` 并注册进 `src/prompts/registry.ts`；严禁在业务代码中硬编码野生提示词字面量。
3. **契约与变量强校验**：每条提示词必须通过 `PromptDefinitionSchema`（TypeBox）校验，模板占位符 `{{var}}` 必须与 `variables` 声明严格双向一致，且只允许经由 `renderPrompt()` 渲染。
4. **死提示词零容忍**：未在 `src/prompts/registry.ts` 注册或未被引用的提示词文件/导出由 Knip 自动检出并拦截。
5. **提交门禁全自动**：Lefthook `pre-commit` 并发执行 TypeScript 类型检查、提示词 Schema/模板/锚点同步校验、OpenSpec 严格校验、ast-grep 语法树扫描与 Knip 死代码扫描。
