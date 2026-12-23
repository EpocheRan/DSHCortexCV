# prompt-governance Specification

## Purpose

将项目治理五件套（OpenSpec、TypeBox、ast-grep、Knip、Lefthook）深度接入项目提示词全生命周期，确保提示词需求可追溯、输入输出有契约、业务源码无野生硬编码、废弃提示词可自动清理、提交前全自动门禁拦截。

## Requirements

### Requirement: 提示词单一事实源与 TypeBox 强契约
项目内全部 LLM 提示词资产 SHALL 统一存放在 `src/prompts/catalog/*.prompt.ts` 并集中注册于 `src/prompts/registry.ts`；每条提示词 MUST 通过 `PromptDefinitionSchema`（TypeBox）校验，强制声明 `id`、`name`、`owner`、`specRef`、`modelTier`、`maxOutputTokens`、`temperature`、`systemPrompt`、`userTemplate`、`variables` 与 `outputContract`。

#### Scenario: 合法提示词注册表通过全量契约检查
- **WHEN** 执行 `node tools/prompt-sync.mjs --check`
- **THEN** 所有已注册提示词均通过 `PromptDefinitionSchema` 校验，且其 `specRef` 指向真实存在的 `openspec/` 规范文件

#### Scenario: 模板占位符与变量声明失步被拦截
- **WHEN** 提示词的 `systemPrompt` 或 `userTemplate` 中出现未在 `variables` 中声明的 `{{var}}` 占位符，或存在已声明但未使用的死变量
- **THEN** `node tools/prompt-sync.mjs --check` 输出精确提示词 ID 与失步变量名并返回非零退出码

### Requirement: 唯一受控提示词渲染与野生提示词语法树封锁
所有业务模块 SHALL 仅通过 `src/prompts/render.ts` 的 `renderPrompt` 渲染提示词（渲染前用 TypeBox 校验入参、渲染后断言无残留占位符）；非 `src/prompts/**` 源码 MUST 禁止硬编码 `systemPrompt`、`{ role: system, content: ... }` 等野生提示词字面量及手工正则替换 `{{...}}` 拼装模板。

#### Scenario: 运行时缺失必填变量被 renderPrompt 阻断
- **WHEN** 调用 `renderPrompt(def, vars)` 时遗漏声明为必填的模板变量
- **THEN** `renderPrompt` 抛出 TypeBox 变量校验异常并拒绝生成最终提示词

#### Scenario: 业务源码出现野生系统提示词被 ast-grep 拦截
- **WHEN** 非 `src/prompts/**` 的 `src/**/*.ts` 文件中出现 `{ role: 'system', content: '...' }` 或 `systemPrompt: '...'`
- **THEN** `ast-grep scan` 命中 `no-wild-prompt-literal` 规则并返回非零退出码

### Requirement: 孤儿提示词清理与 AGENTS.md 锚点同步门禁
任何未在 `src/prompts/registry.ts` 中显式注册并经 `src/index.ts` 导出的提示词文件或导出常量 SHALL 被 `knip --production` 识别为死代码；`tools/prompt-sync.mjs` SHALL 将当前生效提示词清单同步投影至根 `AGENTS.md` 的 `<!-- AUTO-GEN:PROMPT-REGISTRY:START/END -->` 锚点区块，并在 `--check` 模式下拦截任何漂移；上述全部检查 MUST 接入 `lefthook.yml` 的 `pre-commit` 并发门禁。

#### Scenario: 未注册的孤儿提示词文件被 Knip 捕获
- **WHEN** 在 `src/prompts/catalog/` 下新增提示词文件但未注册进 `src/prompts/registry.ts`
- **THEN** `knip --production` 将其报告为未使用文件并返回非零退出码

#### Scenario: AGENTS.md 提示词目录锚点漂移被 pre-commit 拦截
- **WHEN** 新增或修改提示词元数据后未运行 `pnpm prompts:sync` 更新 `AGENTS.md`
- **THEN** `node tools/prompt-sync.mjs --check` 返回非零退出码并提示运行同步命令
