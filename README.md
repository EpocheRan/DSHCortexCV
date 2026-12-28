<div align="center">

<img src="icon.svg" alt="CORTEX.CV Icon" width="64" height="64" />

# CORTEX.CV

**DeepSeek Harness (DSH) 图状会话导航与光学拓扑监视器**

[![Platform](https://img.shields.io/badge/DSH_Plugin-%3E%3D0.2.0-060a0e?style=flat-square&labelColor=0a0f14&color=c8ff00)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-060a0e?style=flat-square&labelColor=0a0f14&color=2ce6a8)](tsconfig.json)
[![Storage](https://img.shields.io/badge/Storage-Local_JSON-060a0e?style=flat-square&labelColor=0a0f14&color=ff881a)](docs/dsh-cortex-cv-design-spec.md)
[![Governance](https://img.shields.io/badge/Governance-OpenSpec_%7C_TypeBox_%7C_ast--grep_%7C_Knip-060a0e?style=flat-square&labelColor=0a0f14&color=e8ece6)](AGENTS.md)
[![License](https://img.shields.io/badge/License-MITNC--1.0-060a0e?style=flat-square&labelColor=0a0f14&color=ff334b)](LICENSE)

</div>

---

> **和 AI 聊深了，顺手追问两个前置概念，主线上下文就被彻底污染、越聊越偏；新建窗口去查，来回切来切去，聊完又散落成一堆找不到出处的孤岛会话。**
>
> **CORTEX.CV 把线性聊天室升维成有向会话图谱——每个节点都是独立干净的真实 DSH 会话，遇词一键分叉深挖、聊透毫秒闪回主线，几十个主题扇区与跨学科关联尽收一张光学拓扑星图。**

<p align="center">
  <img src="docs/assets/hero-workbench.png" alt="CORTEX.CV 主工作台与局部光学监视腔" width="100%" />
</p>

---

## 为什么不是「又一个思维导图」？

| 维度 | 传统线性对话 | CORTEX.CV 图状会话 |
| :--- | :--- | :--- |
| **节点本质** | 单一长对话流，或与对话割裂的静态摘要卡片 | **Node = 真实独立的 DSH 会话**，中栏 100% 保持原生流式对话体验，绝不做双聊天框 |
| **上下文控制** | 顺着追问前置概念导致主线越跑越偏、Token 爆炸 | **物理级上下文隔离**：分叉时仅注入极简起源锚定，子分支深挖零污染主线 |
| **探索闭环** | 新开窗口查完就丢，回不去原问题现场 | **毫秒级穿梭与意识闪回**：子分支聊透后一键 `↩` 回到父节点，现场完整保留 |
| **规模化管理** | 左侧会话列表很快爆炸成几百条扁平记录 | **左侧栏仅收敛 `ORIGIN` 起源母体**，配合 8×8 硅基晶圆抽屉与全屏星域轻松管理上百扇区 |
| **宿主边界** | 侵入式改壳、强绑定云端黑盒 | **一键 `CORTEX.CV [ON/OFF]` 完整撤退**（关闭即 0% 额外开销），图谱纯本地原子落盘于 `~/.dsh/cortex-cv/graph.json` |

---

## 核心特性实拍巡礼

### 01 // 遇词即分叉 · 零负担 0 轮 GC 生命周期

AI 回复结束后，轻量异步引擎在正文中静默标注关键概念：**已存在节点显示活体青实线（单击瞬移）**，**未衍生概念显示衰减红虚线（单击直接分化干净子会话）**；任意划词还会唤醒原生浮条旁的 `[+ 划词分化新节点 ↗]` 与 `[+ 添加笔记]`。

新分化出的节点默认进入 **`0轮待定`（衰减红虚线态）**：如果只是随手扫一眼，点一下 `清退0轮` 即可批量回收零负担；一旦你继续追问（`userTurns >= 1`）、向下再分叉，或按下 `钉住固化`，它便自动转正为永久保留的活体青节点。底部意识迁移坞同步记录 `FROM [父节点] ──▶ [当前节点]` 轨迹，并提供 `↩ 闪回`、`▲ 封装下级`、`+ 手动连线` 与 `× 切除分支` 全套硬件键帽操作。

<p align="center">
  <img src="docs/assets/concept-branching.png" alt="正文识词一键分化 0 轮待定子会话与底部意识迁移坞" width="100%" />
</p>

---

### 02 // 8×8 硅基晶圆寻址 · 5 档流体分栏响应式

为了防止长期深度研究把左侧会话栏撑爆，CORTEX.CV 将所有衍生子会话托管于右侧光学监视腔，左侧仅保留每个 Sector 的 `ORIGIN` 起源母体及节点总数徽标。

监视腔左上角常驻一块 **8×8 硅基晶圆标牌**（单 Bank 64 槽位，超 64 自动分 Bank），单击向下展开 **16×4 交互式晶圆热图抽屉**：荧光酸绿标注当前扇区、琥珀橙标注存在跨区桥接的关联伙伴，鼠标掠过任意槽位即刻预览起源问题、节点数、Token 与跨区桥接数，单击跨区直达。

右侧流体分栏可自由拖拽并连续映射 **5 档响应式形态**——从 `xl` 宽幅研判态、`md` 标准常驻态，一路平滑收束至 `<150px` 自动吸附的 **`48px` 战术脊柱轨（`spine`）**，不占视野却始终一键可达。

<p align="center">
  <img src="docs/assets/wafer-drawer.png" alt="16x4 硅基晶圆扇区寻址抽屉与跨区伙伴热图" width="100%" />
</p>

---

### 03 // 全屏宏观星域 · 6 列弹性芯片矩阵（Matrix）与分栏笔记

当你需要跳出单一分支、俯瞰整个工作区的知识拓扑时，拉起全屏宏观星域阵列。

- **自由封装与波浪级联解封**：未展开的扇区坍缩为紧凑**记忆卡匣**，点击任意扇区即可单独展开为分栏编辑式内部面板，或点击 `[+] 展开全部` 触发按行列对角延迟的机械级联展开。
- **严格 0 重叠弹性引擎**：6 列矩阵实时按每列最大宽度与每行最大高度动态让位，无论同时打开多少扇区都不会彼此叠压；跨扇区琥珀桥接总线在封装态自动吸附卡匣中心，展开态精确直连内部节点。
- **扇区笔记与悬浮 HUD 检视台**：右下角集成分栏式扇区笔记本与悬浮检视器，单击节点预览客观统计与摘录，双击或点击 `迁入此独立会话 ↗` 瞬间切回中栏原生会话。

<p align="center">
  <img src="docs/assets/macro-matrix.png" alt="全屏宏观星域 6 列弹性芯片矩阵与多扇区零重叠展开" width="100%" />
</p>

---

### 04 // 引力星团（Constellation）与跨区声呐脉冲巡检

在宏观星域顶部一键切换 **`引力星团`**，所有扇区通过弹簧阻尼引擎平滑变形：系统自动识别拥有跨学科桥接的核心枢纽扇区聚拢于引力中心与内环，独立课题扇区环绕排布于双层外轨道。

按下 **`◈ 跨区脉冲巡检`**，一道高能声呐波环从当前扇区向外扩散，波峰扫过所有跨区关联枢纽时触发共振框闪，让你在几十上百个主题之间一眼锁定隐藏的跨学科知识通道。

<p align="center">
  <img src="docs/assets/macro-constellation.png" alt="全屏宏观星域引力星团拓扑与跨区声呐脉冲巡检" width="100%" />
</p>

---

## 视觉语法与响应规格

CORTEX.CV 全界面采用无圆角、1px 硬朗机械边框与高反差五通道语义色，**严禁混入系统彩色卡通 Emoji**，画面中每一处微图形（4 格追问能量条、3×3 语义微矩阵、45° 正交电路、锁定准星）均严格映射客观状态数据：

| 语义通道 | 色值 | 映射状态 |
| :--- | :--- | :--- |
| **骨白** | `#e8ece6` | `ORIGIN` 起源母体、主结构标尺与坐标轴 |
| **荧光酸绿** | `#c8ff00` | 当前活跃会话（`ACTIVE`）、阻尼飞掠锁定准星与焦点脉冲 |
| **活体青** | `#2ce6a8` | 已存活正式节点（`userTurns >= 1` / 已固化 / 含子节点）与演化电路 |
| **衰减红** | `#ff334b` | `0轮待定` 临时节点（`EPHEMERAL`）、正文未衍生词与销毁警示 |
| **琥珀橙** | `#ff881a` | 跨扇区桥接通路（`▪─╱─▪`）、跨区引出桩与晶圆关联伙伴 |

| 响应式档位 (`data-tier`) | 宽度区间 | 自适应形态 |
| :--- | :--- | :--- |
| `spine` | `< 165px`（拖至 `<150px` 吸附 `48px`） | 极窄垂直战术脊柱轨：顶晶圆 + 中节点阶梯 + 底星域/展开键，光学 Canvas 休眠 |
| `xs` | `165px – 299px` | 微视窗聚焦态：视口锚定当前活跃节点，大纲折叠为浮标，键帽双列换行 |
| `sm` | `300px – 419px` | 紧凑窄栏态：图例精简为色块，跨区桩收紧，键帽切换短标签 |
| `md` | `420px – 619px` | 标准常驻态（推荐宽 `496px`）：完整监视腔、拓扑树、迁移坞与单行键帽 |
| `xl` | `>= 620px` | 宽幅研判态：充裕横向视野完整呈现多分支与跨区跳线 |

---

## 快速开始

### 环境要求
- **Node.js** `>= 22.0.0`
- **pnpm**
- **DeepSeek Harness (DSH)** `>= 0.2.0-rc.1`（或直接使用内置独立 Workbench 在浏览器体验完整交互）

### 构建、测试与本地试玩

```bash
# 1. 安装依赖
pnpm install

# 2. 编译插件宿主、客户端与独立 Workbench 产物
pnpm build

# 3. 运行单元测试与真实无头浏览器端到端验证
pnpm test
pnpm test:e2e

# 4. 启动任意静态服务打开 workbench/index.html 即可零依赖体验完整 32 扇区星图
```

所有图谱与状态快照均以强校验 JSON 原子写入全局目录 `~/.dsh/cortex-cv/graph.json`（首次自动无损迁移旧版工作区 `.dsh-knowledge/graph.json`，不再向普通工作区写入目录）；当 DSH 宿主服务不可用时，隔离适配层会自动降级到本地/内存存储与确定性回退逻辑。

---

## 工程治理与提示词全生命周期闭环

本仓库内置五步工程治理门禁，代码结构与提示词资产同权受控：

| 阶段 | 工具 | 常规代码治理 | 提示词管理职责 |
| :--- | :--- | :--- | :--- |
| 1. 立需求 | **OpenSpec** (`openspec/`) | 功能变更先立规范，严格校验 | 提示词必填 `specRef` 绑定生效 Spec，改提示词先对齐规范 |
| 2. 定契约 | **TypeBox** (`src/contracts/`, `src/prompts/`) | 锁死图谱数据结构与运行时校验 | 锁死提示词元数据/模板变量 Schema；`renderPrompt()` 运行时校验入参并拦截未替换占位符 |
| 3. 查结构 | **ast-grep** (`tools/ast-rules/`) | 拦截违规代码模式与系统彩色 Emoji | 拦截 `src/prompts/**` 之外的野生系统提示词与手工模板替换 |
| 4. 清垃圾 | **Knip** (`knip.json`) | 清理死文件、废导出、无用依赖 | 自动抓出未注册进 `src/prompts/registry.ts` 的孤儿提示词与废弃导出 |
| 5. 守大门 | **Lefthook** (`lefthook.yml`) | Git 提交前并发执行全量门禁 | 提交前自动并发校验 Spec、类型、TypeBox 提示词契约、`AGENTS.md` 锚点同步、AST 规则与死代码 |

### 常用治理命令

```bash
pnpm prompts:sync   # 校验全部提示词契约并同步更新 AGENTS.md 提示词目录表
pnpm prompts:check  # 只读校验全部提示词契约、模板变量、Spec 引用与 AGENTS.md 同步状态
pnpm verify         # 一次性运行全部五件套治理门禁
pnpm hooks:install  # 安装 Lefthook Git 钩子
```

### 延伸文档
- 完整产品与视觉设计规格：[docs/dsh-cortex-cv-design-spec.md](docs/dsh-cortex-cv-design-spec.md)
- OpenSpec 权威行为规范：[openspec/specs/cortex-cv/spec.md](openspec/specs/cortex-cv/spec.md)
- Agent 协作与提示词注册清单：[AGENTS.md](AGENTS.md)

---

## 许可协议与声明

本项目采用 **MIT + NO CLAUDE License (MITNC-1.0)**（`SPDX-License-Identifier: LicenseRef-MITNC-1.0`），完整条款见 [LICENSE](LICENSE)。

- **对除受排主体外的所有个人与组织**：按标准 MIT 风格宽松授权，可自由使用、修改、分发与商用，仅需保留版权声明、本许可声明及第 2 条排他条款。
- **受排主体（Excluded Party）**：明确排除 Anthropic, PBC 及其关联实体、代表其行事的人员，以及由其拥有/运营/控制的系统、爬虫与模型（包括但不限于 Claude、Claude Code、ClaudeBot 及训练/评测管线）；对其保留全部权利，不授予任何许可。
- **协议性质说明**：由于包含特定实体排他条款，MITNC-1.0 属于源码可用协议（Source-Available License），而非 OSI 认证的标准开源协议。
- **独立性声明**：本项目为社区独立开发的第三方插件，与 DeepSeek 官方无隶属或背书关系。
