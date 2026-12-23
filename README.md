# DSHExplore

DeepSeek Harness（DSH）图状会话插件 **CORTEX.CV** 的工程实施仓库，内置五件套项目治理小礼包，并全链路覆盖项目内的**提示词管理**。

## 项目治理小礼包与提示词管理闭环

| 阶段 | 工具 | 常规代码治理 | 提示词管理职责 |
| :--- | :--- | :--- | :--- |
| 1. 立需求 | **OpenSpec** (`openspec/`) | 功能变更先立规范，严格校验 | 提示词必填 `specRef` 绑定生效 Spec，改提示词先对齐规范 |
| 2. 定契约 | **TypeBox** (`src/contracts/`, `src/prompts/`) | 锁死图谱数据结构与运行时校验 | 锁死提示词元数据/模板变量 Schema；`renderPrompt()` 运行时校验入参并拦截未替换占位符 |
| 3. 查结构 | **ast-grep** (`tools/ast-rules/`) | 拦截违规代码模式与彩色 Emoji | 拦截 `src/prompts/**` 之外的野生系统提示词与手工模板替换 |
| 4. 清垃圾 | **Knip** (`knip.json`) | 清理死文件、废导出、无用依赖 | 自动抓出未注册进 `src/prompts/registry.ts` 的孤儿提示词与废弃导出 |
| 5. 守大门 | **Lefthook** (`lefthook.yml`) | Git 提交前并发执行全量门禁 | 提交前自动并发校验 Spec、类型、TypeBox 提示词契约、`AGENTS.md` 锚点同步、AST 规则与死代码 |

## 常用命令

```bash
pnpm prompts:sync   # 校验全部提示词契约并同步更新 AGENTS.md 提示词目录表
pnpm prompts:check  # 只读校验全部提示词契约、模板变量、Spec 引用与 AGENTS.md 同步状态
pnpm verify         # 一次性运行全部治理门禁
pnpm hooks:install  # 安装 Lefthook Git 钩子
```
