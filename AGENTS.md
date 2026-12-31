# DSHCortexCV · Agent 工程协作与提示词治理契约

本项目实现 DSH 图状会话插件 **CORTEX.CV**（完整设计基线见 `docs/dsh-cortex-cv-design-spec.md`）。

## 五步工程治理流程（所有代码与提示词变更必须遵守）

1. **立需求（OpenSpec）**：新增功能或修改提示词前，先在 `openspec/specs/` 或 `openspec/changes/` 对齐规范，确保 `openspec validate --all --strict --no-interactive` 通过。
2. **定契约（TypeBox）**：
   - 图谱业务契约统一定义在 `src/contracts/graph.schema.ts`；
   - 提示词资产统一定义在 `src/prompts/catalog/*.prompt.ts`，并在 `src/prompts/registry.ts` 注册，必须满足 `PromptDefinitionSchema`（含 `specRef` 与 `variables` 双向对齐）；
   - 运行时一律通过 `renderPrompt(def, vars)` 渲染，严禁跳过入参校验。
3. **查结构（ast-grep）**：
   - 严禁在 `src/prompts/**` 之外硬编码 `systemPrompt` 或 `{ role: 'system', content: ... }` 野生提示词；
   - 严禁在 `src/prompts/render.ts` 之外手工正则替换 `{{var}}` 占位符；
   - 严禁在受控源码 UI 文本中混入系统彩色卡通 Emoji。
4. **清垃圾（Knip）**：所有未注册的孤儿提示词、死文件、废导出与无用 npm 依赖必须清理。
5. **守大门（Lefthook）**：`git commit` 会自动并发执行上述全部检查；修改提示词清单后请先运行 `pnpm prompts:sync` 同步下方目录表。

## 已注册提示词清单（自动同步，禁止手改）

<!-- AUTO-GEN:PROMPT-REGISTRY:START -->
| Prompt ID | 名称 | 模型档位 | 输出契约 | 绑定 Spec | 必填变量 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `cortex.origin-anchor` | 子节点起源来源锚定 | `balanced` | `markdown` | `openspec/specs/cortex-cv/spec.md` | `parentNodeTitle`, `sectorSlogan`, `conceptTerm` |
| `cortex.concept-extract` | 对话正文异步识词提取 | `fast` | `json` | `openspec/specs/cortex-cv/spec.md` | `currentNodeTitle`, `assistantReply` |
| `cortex.cross-sector-bridge` | 跨扇区关联桥发现 | `fast` | `json` | `openspec/specs/cortex-cv/spec.md` | `sourceNodeId`, `sourceSummary`, `candidateNodesSummary` |
| `cortex.edge-relation-infer` | 扇区连线关系自动识别 | `fast` | `json` | `openspec/specs/cortex-cv/spec.md` | `sectorSlogan`, `nodesContext`, `edgesList` |
<!-- AUTO-GEN:PROMPT-REGISTRY:END -->
