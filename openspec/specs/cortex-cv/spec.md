# cortex-cv Specification

## Purpose

定义 CORTEX.CV 图状会话插件的核心图谱数据契约、节点生命周期规则与宿主零污染边界，为工程实现与提示词协作提供统一基线。

## Requirements

### Requirement: 强类型工作区图谱数据契约
系统 SHALL 通过 `src/contracts/graph.schema.ts` 使用 TypeBox 声明 `WorkspaceGraphSchema`、`SectorClusterSchema`、`GraphNodeSchema` 与 `GraphEdgeSchema`，并导出运行时校验函数；所有落盘至 `.dsh-knowledge/graph.json` 的图谱快照 MUST 通过该 Schema 运行时校验。

#### Scenario: 合法图谱快照通过校验
- **WHEN** 输入包含有效 `clusters`、`nodes`、`edges` 与 `activeNodeId` 的工作区图谱对象
- **THEN** `assertValidWorkspaceGraph` 返回已校验的图谱对象且不抛出异常

#### Scenario: 缺失必填字段被运行时契约拦截
- **WHEN** 节点缺少 `sessionId`、`cluster` 或 `userTurns` 为负数
- **THEN** `assertValidWorkspaceGraph` 抛出携带具体字段路径的契约校验错误

### Requirement: 基于真实追问行为的节点生命周期判定
系统 SHALL 根据客观交互字段判定节点临时态：非根节点、未手动固化、用户追问轮次为 0 且不存在子节点时判定为 0 轮待定（Ephemeral）；一旦用户产生追问（`userTurns >= 1`）、衍生出子节点或手动固化（`pinned === true`），节点 MUST 转为存活状态并免于自动清理。

#### Scenario: 0 轮未固化叶子节点判定为待定态
- **WHEN** 节点满足 `isRoot === false`、`pinned === false`、`userTurns === 0` 且子节点数为 0
- **THEN** `isEphemeralNode` 返回 `true`

#### Scenario: 追问或固化后自动脱离待定态
- **WHEN** 节点的 `userTurns >= 1` 或 `pinned === true` 或存在至少一个子节点
- **THEN** `isEphemeralNode` 返回 `false`

### Requirement: 无彩色 Emoji 的纯几何视觉红线
受控源码中的 UI 文本与 SVG 渲染逻辑 SHALL 禁止混入系统彩色卡通 Emoji（如闪电、火焰、火箭等），跨扇区桥接与状态标识 MUST 使用纯几何矢量图形或等宽符号。

#### Scenario: 源码引入彩色 Emoji 被语法树规则阻断
- **WHEN** 任意 `src/**/*.ts` 字符串字面量包含被禁止的彩色 Emoji 字符
- **THEN** `ast-grep scan` 命中 `no-colored-emoji-ui` 规则并返回非零退出码
