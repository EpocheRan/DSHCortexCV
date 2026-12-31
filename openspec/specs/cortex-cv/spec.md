# cortex-cv Specification

## Purpose

定义 CORTEX.CV 图状会话插件的核心图谱数据契约、节点生命周期规则、宿主整合边界、局部光学监视腔、正文识词分化闭环与全屏宏观星域阵列，为工程实现与提示词协作提供单一事实来源。

## Requirements

### Requirement: 强类型工作区图谱数据契约
系统 SHALL 通过 `src/contracts/graph.schema.ts` 使用 TypeBox 声明 `WorkspaceGraphSchema`、`SectorClusterSchema`、`GraphNodeSchema`、`GraphEdgeSchema` 与 `SessionTranscriptSchema`，并导出运行时校验函数；所有落盘至 `~/.dsh/cortex-cv/graph.json`（或指定 `dataDir`）的图谱快照 MUST 通过该 Schema 运行时校验。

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

### Requirement: 宿主桥接契约与原子化本地持久化
系统 SHALL 通过 `src/contracts/bridge.schema.ts` 使用 TypeBox 锁死宿主桥接消息、会话切换与提示词输出契约；图谱持久化 MUST 仅原子写入全局数据目录 `~/.dsh/cortex-cv/graph.json`（或显式传入的 `dataDir`，先写临时文件再替换），读写两侧均执行 Schema 校验，且代码库中 MUST 不存在任何向普通工作区创建或写入 `.dsh-knowledge/` 的落盘路径；当宿主原生会话或 LLM 接口不可用时，隔离适配层 MUST 无缝降级到本地/内存持久化与确定性回退实现。

#### Scenario: 原子读写全局图谱快照且零污染工作区
- **WHEN** 将合法的 `WorkspaceGraph` 保存到全局数据目录 `graph.json` 后重新加载
- **THEN** 加载结果与保存快照深度一致、不残留临时文件，且不会在任何工作区目录创建 `.dsh-knowledge/`

#### Scenario: 宿主不可用时适配层平滑降级
- **WHEN** 插件在未注入原生 DSH `sessions` 或 `llm` 服务的环境下初始化
- **THEN** `LocalFallbackHostAdapter` 接管会话创建、切换与持久化且不抛出未捕获异常

### Requirement: 一键完整撤退与 5 档流体分栏响应式形态
系统 SHALL 提供 `CORTEX.CV [ON/OFF]` 电源开关与右侧流体分栏宽度自适应机制：关闭插件时隐藏光学监视腔与正文识词下划线并完全休眠渲染循环；右侧分栏宽度 SHALL 按 `<165px`（`spine`，拖动 `<150px` 自动吸附 `48px`）、`165px–299px`（`xs`）、`300px–419px`（`sm`）、`420px–619px`（`md`）、`>=620px`（`xl`）连续映射至 `data-tier`，左侧会话栏仅展示各 Sector 的 `ORIGIN` 起源母体并支持实时检索过滤。

#### Scenario: 分栏宽度精确映射到 5 档形态与脊柱吸附
- **WHEN** 右侧分栏宽度依次设置为 `48px`、`140px`、`240px`、`360px`、`496px`、`680px`
- **THEN** 响应式档位分别解析为 `spine`、`spine`（吸附 `48px`）、`xs`、`sm`、`md`、`xl`

#### Scenario: 左侧栏收敛仅展示 ORIGIN 节点
- **WHEN** 工作区包含多个扇区及衍生子节点
- **THEN** 左侧会话栏仅渲染 `isRoot === true` 的起源母体节点并显示各扇区总节点数徽标

### Requirement: 局部光学监视腔、五通道节点与锁定准星
局部光学监视腔 SHALL 渲染五通道语义节点卡片（根节点 `138×52`、普通节点 `126×46`），内置自下而上的 4 格追问能量条、3×3 语义微矩阵（深度/追问轮次/连接度）、45° 折线与跨区琥珀引出桩；选中锁定准星 MUST 仅在锁框左右中线绘制微短水平瞄准线（`x0-4` 至 `x0+1`、`x1-1` 至 `x1+4`，`stroke-width: 1.4`），上下不绘制粗竖线，并在切换节点时呈现指数阻尼飞掠与脉冲包动效；同时提供 8×8 晶圆标牌与 16×4 扇区寻址抽屉、48px 战术脊柱轨、悬停因果聚光、动态游标标尺与底部意识迁移坞。

#### Scenario: 节点卡片编码追问能量条与 3×3 语义矩阵
- **WHEN** 渲染一个非根节点且具备 2 轮追问、1 个子节点和 1 条跨区桥接的节点卡片
- **THEN** SVG 输出包含 `126×46` 卡片边界、点亮 2 格的 4 格能量条及正确点亮深度/轮次/连接度格子的 3×3 微矩阵

#### Scenario: 锁定准星仅绘制左右微短瞄准线且包含脉冲包
- **WHEN** 准星从节点 A 阻尼飞掠至同区节点 B
- **THEN** 准星 SVG 仅包含左右两条 `stroke-width="1.4"` 的水平短瞄准线、四角 `L` 形锁框、动态 `SLEW` 读数及沿 45° 折线推进的高能脉冲包

### Requirement: 正文异步识词高亮与划词分化闭环
系统 SHALL 在助手回复完成后通过受控提示词 `cortex.concept-extract`（经 `renderPrompt()` 校验渲染）异步提取关键概念，并将正文渲染为安全无重叠的高亮片段：工作区已存在节点（含跨扇区节点）显示青色实线下划线（`.term-exists`），未衍生概念显示红色虚线下划线（`.term-spawn`）；单击高亮词或通过划词浮条 `[+ 划词分化新节点 ↗]` 分化时，若目标已存在 MUST 直接瞬移切入，若不存在 MUST 经 `cortex.origin-anchor` 注入来源锚定并以避让已有节点的局部坐标创建 0 轮待定子会话。

#### Scenario: 回复后异步识词并区分已有与未衍生高亮样式
- **WHEN** 对话正文同时包含已存在跨区节点 `全息原理` 与未衍生概念 `事件视界`
- **THEN** `renderHighlightedTextHtml` 将 `全息原理` 标记为 `.term-exists` 且将 `事件视界` 标记为 `.term-spawn`，并转义所有原始 HTML 特殊字符

#### Scenario: 连续划词分化自动避让坐标且复用已有节点不重复创建
- **WHEN** 从同一父节点连续划词分化多个新概念并再次点击已存在概念
- **THEN** 新节点坐标两两无重叠且均经 `cortex.origin-anchor` 生成初始锚定，重复点击已有概念直接切换会话而非创建重复节点

#### Scenario: 真实 DSH 会话正文无侵入式名词高亮与单击分化
- **WHEN** 插件运行在真实 DSH 桌面端且一条助手回复完成渲染
- **THEN** 客户端通过 CSS Custom Highlight API（`CSS.highlights`）在不修改 React 文本节点结构的前提下为提取到的核心名词绘制青色实线/红色虚线下划线，单击命中词即可瞬移或分化新节点，关闭插件开关立即清空全部高亮

### Requirement: 全屏宏观星域双拓扑弹性布局与动态光学场
系统 SHALL 提供全屏宏观星域阵列与 HiDPI Canvas 动态光学场：
- 全屏阵列支持 6 列弹性芯片矩阵（`MATRIX`，`gapX=52, gapY=54`，任意扇区组合展开均严格 0 重叠）与引力星团（`CONSTELLATION`，跨区枢纽聚拢内环、独立扇区分布双外环）双拓扑物理弹簧变形、自动适屏摄像机、单扇区独立开合、对角波浪式级联全展开/全封装、跨区悬停共振、声呐脉冲巡检、缩放宏观信标 LOD（`k < 0.52`）及底部全局检视条；
- 动态光学场叠加预烘焙 `128×128` 静默微噪点、`Z-1`（`0.36` 视差）邻域剪影、分形 LOD 网格与交点靶标、深度地层虚线、Token 半径点阵呼吸环与导线光子流，并执行双频节能帧率控制（交互热态及操作后 `950ms` 内 ~60fps，静默期 ~27fps，隐藏/关闭/`spine` 档位完全休眠）。

#### Scenario: 6 列弹性芯片矩阵在任意展开组合下严格零重叠
- **WHEN** 对 32 个扇区执行单扇区展开、混合展开或全量展开并计算 `matrix` 布局目标
- **THEN** 任意两个扇区的包络边界矩形均满足严格无重叠（保持 `gapX >= 52` 与 `gapY >= 54`）

#### Scenario: 缩放倍率低于 0.52 切换为宏观信标 LOD 模式且双频节流生效
- **WHEN** 全屏视图缩放倍率降至 `0.45` 且进入静默期超过 `950ms`
- **THEN** 全屏渲染启用宏观信标模式（加粗跨区总线）且光学场帧调度切换为低频节流间隔（`36ms`）

### Requirement: 显式会话 CORTEX 化、输入框双控件与工作区子会话计数徽标
系统 SHALL 将 `CORTEX 图谱` 入口与 `画词开关` 作为两个独立子功能置于对话框下方左侧工具栏（`conversation.input.left`，位于权限与工作区控件右侧），并且不再被动将普通会话自动转为知识区：
- 当当前会话尚未 CORTEX 化时，点击 `CORTEX 图谱` MUST 弹出二次确认以创建新扇区，确认后进入选词定根模式，由用户点击正文高亮名词或划词创建 `ORIGIN` 根节点；
- 当当前会话已 CORTEX 化时，点击 `CORTEX 图谱` MUST 打开右侧监视腔并直接跳转至该会话对应的扇区与节点；
- 衍生子会话 MUST 挂载在根会话下，并在左侧工作区根会话行右侧（`sidebar.session.row.trailing`）显示当前扇区的子会话数量徽标；
- `画词开关` 独立控制正文名词高亮与划词分化能力的启停且按会话独立隔离：未建区普通会话默认关闭（避免消耗 token），建区时及区内全部衍生子会话默认开启，在某一会话开关画词不得影响其他会话状态与缓存。

#### Scenario: 未 CORTEX 化会话点击入口经二次确认与选词创建新扇区
- **WHEN** 用户打开一个未 CORTEX 化的普通会话并点击输入框下方 `CORTEX` 按钮确认创建区，随后选择词语 `大型青贮牧场`
- **THEN** 系统创建绑定该根会话的新扇区，其 `ORIGIN` 节点为 `大型青贮牧场`，并自动打开右侧监视腔聚焦该节点

#### Scenario: 已 CORTEX 化会话在工作区行右侧显示子会话数量徽标
- **WHEN** 根会话所属扇区衍生出 3 个子节点
- **THEN** 左侧工作区该根会话行右侧展示包含数量 `3` 的子会话徽标，点击输入框 `CORTEX` 按钮直接切入该扇区对应节点

### Requirement: 星域删区、真实子会话联动清理与根会话丢失信号态
系统 SHALL 保持图谱节点与 DSH 真实子会话的生命周期一致性：
- 在全屏「星域」支持对任意扇区执行二次确认删除（`deleteSector`），移除扇区及关联边并同步归档其下属衍生子会话；
- 在图谱中点击节点 MUST 跳转至对应 DSH 子会话；切除子节点或清退 0 轮节点时 MUST 自动返回并激活上一级（父级/最近存活祖先）分支节点及其对应 DSH 会话，先持久化图谱再同步归档/删除被切除的 DSH 子会话；
- 当根会话在 DSH 中被删除（归档）时，系统 MUST 同步归档其下属全部衍生子会话，但 MUST 保留该扇区全部图谱节点并将扇区标记为 `signalLost: true`（丢失信号）；
- 宿主在加载图谱或启动时，以及客户端分叉回滚/冲突时，MUST 自动归档未入图谱的孤儿 `origin: 'side'` 衍生子会话，避免工作区新建会话错误复用历史空子会话。

#### Scenario: 根会话被删除后保留图谱节点并进入丢失信号态
- **WHEN** 已 CORTEX 化的根会话在 DSH 中被归档删除（含离线删除或插件重启后对账）
- **THEN** 宿主同步归档该扇区全部子节点对应会话并在加载/对账时将扇区 `signalLost` 置为 `true`（绝不重新解档已删根会话的子会话），图谱保留所有节点、边与笔记；在全屏星域双击节点或点击迁入按钮、或在侧栏监视腔点击失效节点时，系统先校验目标会话存活状态，若原会话已归档或删除则直接给出醒目提示且停留在当前视图，绝不调用 `openSession` 触发 DSH 跳转至「建立新会话」

#### Scenario: 在星域删除扇区移除节点与跨区桥接
- **WHEN** 用户在全屏星域中确认删除扇区 `C-02`
- **THEN** `C-02` 及其节点和关联跨区边被完整移除，图谱仍满足 TypeBox 契约并持久化落盘

#### Scenario: 切除分支后自动返回激活上一级分支并归档被切子会话
- **WHEN** 用户在某衍生子分支节点点击 `× 切除分支`
- **THEN** 系统移除该节点及其全部下属分支，立即自动返回并激活其上一级父节点（并切换 DSH 主会话至该上一级分支且保持右侧监视腔聚焦），同时在图谱落盘后同步归档被切除的子会话

#### Scenario: 自动清扫未入图谱的孤儿衍生子会话以防新建会话被劫持
- **WHEN** 工作区存在挂在已 CORTEX 化根会话下的未归档 `origin: 'side'` 孤儿子会话（不在 `~/.dsh/cortex-cv/graph.json` 节点列表中）
- **THEN** 宿主自动归档这些孤儿 `side` 子会话而不触碰普通独立会话或图谱内有效节点，确保在工作区新建会话时不会误跳入已有扇区

### Requirement: 遗留子会话 side 元数据迁移与归档/删除状态区分
系统 SHALL 修正 DSH 0.4 升级窗口期缺少 `origin: 'side'`/`parentSession` 的衍生子会话，区分「已归档（archived）」与「已删除（missing）」状态，并保证根会话存活时子会话始终可恢复跳转。

#### Scenario: 重启后遗留子会话自动迁移为 side 会话并保持可跳转
- **WHEN** DSH 0.4 重启后，存活扇区中某个子节点会话的日志头缺少 `origin: 'side'` 或 `parentSession` 未指向扇区根会话（历史版本所建），并且用户可能已在 DSH 中将其单独归档
- **THEN** 宿主在启动对账或节点点击校验时通过 `forkSession` 将原子会话历史迁移为根会话下的 `origin: 'side'` 新子会话，更新图谱节点 `sessionId` 与 transcript 缓存并归档旧会话；新子会话不再出现在 DSH 侧栏，且点击该节点可直接跳转到迁移后的会话

#### Scenario: 根会话存活时归档子会话仍可恢复跳转
- **WHEN** 存活扇区的子会话被用户在 DSH 中单独归档，随后在 Cortex 点击该节点或调用 `check-session`
- **THEN** 宿主确认根会话仍存活后自动解档（或迁移）该子会话，并返回解析后的会话 ID 与更新后的图谱快照；客户端跳转到解析后的会话且不把扇区标记为 `signalLost`；只有根会话归档或缺失时才进入 `signalLost`

#### Scenario: 已归档与已删除的提示语义区分
- **WHEN** 目标会话的校验结果为 `archived` 而非 `missing`
- **THEN** 客户端提示「原会话已归档」而不是「原会话已删除」；仅当校验结果为 `missing` 时提示原会话已删除；扇区 `signalLost` 提示为「原会话已归档或删除」

### Requirement: 高精度领域概念提取与 DSH 设置页宿主 LLM 路由配置
系统 SHALL 在 DSH 原生设置中挂载独立 `CORTEX.CV` 设置页（`settings.section` 与 `settings.section.icon`），并将全局配置与按会话分片的识词缓存统一持久化在 `~/.dsh/cortex-cv/`（`settings.json` 与 `cache/concepts/<sessionId>.json`）；语义提取 MUST 预留最大输出额度并在进行中于画词开关展示旋转加载态，已识别结果 MUST 经宿主磁盘分片与前端内存两级缓存复用，仅在重新开关画词或手动清除缓存时重新识别。

#### Scenario: 用户在 DSH 设置中指定宿主快模型用于 CORTEX 语义提取
- **WHEN** 用户打开 DSH 设置 → `CORTEX.CV`，将提取引擎切换为 `custom` 并选中宿主目录中的指定 `provider` 与 `model` 后点击保存
- **THEN** 宿主持久化该配置，后续正文语义提取请求通过 `ctx.llm.stream` 精确路由至该 `provider` / `model` 执行 `cortex.concept-extract`，且点击测试按钮可直观查看实测耗时与提取结果

#### Scenario: 名词合法性守门器拦截动宾短句与泛化流程词
- **WHEN** 助手回复包含 `（每个词必须在正文中原文出现、长度 2~32）` 或加粗流程标题 `第一阶段`
- **THEN** 守门器与语义提取管线均拒绝「在正文中原文出现」「第一阶段」等非领域名词短句，仅高亮真正可下钻的领域专有概念

### Requirement: 子会话宿主隐式领域锚定与防工作区污染
系统 SHALL 在衍生子节点（`GraphNode`）持久化来源摘录（`sourceExcerpt`），并通过宿主原生 `systemPrompt` 上下文与 `system-prompt/assemble` 钩子，使用受控提示词 `cortex.origin-anchor` 为 CORTEX 子会话隐式注入所属扇区、祖先概念链与父句来源摘录，并禁止在非代码探索场景下将领域概念强行解释为当前工作区代码或主动检索本地仓库文件。

#### Scenario: 代码工作区中的通识子会话不受项目代码污染
- **WHEN** 用户在代码仓库工作区内的「大型青贮牧场 → 主根 → 不定根」扇区点词分化出子会话「定根」
- **THEN** 宿主在 DSH 组装该子会话系统提示词时隐式注入扇区、祖先链、来源摘录及防项目污染护栏，前端仍保持简洁的 `什么是定根？` 且仅在宿主登记节点后再触发首问

#### Scenario: 宿主绝不为普通会话、根会话或无图谱环境注入子会话锚定
- **WHEN** DSH 为未建区普通会话、CORTEX 根会话或全局图谱为空的环境组装系统提示词
- **THEN** CORTEX 宿主锚定钩子直接透传不注入上下文，且绝不创建 `.dsh-knowledge` 目录

### Requirement: 节点划词笔记、自动展开折叠与随时编辑
系统 SHALL 在 `GraphNodeSchema` 中支持可选持久化字段 `note`（最大 8000 字符），并在对话划词操作栏（含 DSH 原生 `conversation.chat.selection-actions` 与独立工作台）提供「添加笔记」入口；节点详情底栏（Consciousness Dock）MUST 根据当前选中节点是否存在笔记自动展开或收起笔记抽屉，同时支持用户手动折叠、展开以及对任意节点（无论是否划词添加过笔记）进行自由编辑、保存与清空；在全屏星域（Macro Array）中，当激活扇区存在任意节点笔记时，右侧操作浮窗上方 MUST 自动展示双栏式「扇区笔记本」（左侧切换笔记节点、右侧展示并支持直接编辑与删除），且支持一键向下折叠至底栏上方单行标题条并随时向上展开。

#### Scenario: 划词添加笔记写入当前节点并持久化
- **WHEN** 用户在已纳入 CORTEX 图谱的会话正文中划选文本并点击 `+ 添加笔记`
- **THEN** 选中文本追加写入该节点 `note` 字段并持久化至 `~/.dsh/cortex-cv/graph.json`，同时自动展开底栏笔记抽屉展示最新内容并在图谱节点卡显示等宽 `NOTE` 标识

#### Scenario: 切换至含笔记节点自动展开并支持手动折叠与无笔记节点直接编辑
- **WHEN** 用户点击已有笔记的图谱节点、随后手动点击收起，或点击尚无笔记的节点并点击 `+ 写笔记` 保存自定义内容
- **THEN** 切换至含笔记节点时底栏笔记抽屉自动展开；点击折叠按钮可手动收起；尚无笔记的节点默认保持单行折叠态且点击编辑后可直接录入并持久化新笔记

### Requirement: 全局统一知识图谱与多工作区无损自动迁移
DSH 宿主模式下，系统 SHALL 将跨全部工作区的知识区（`SectorCluster`）、节点（`GraphNode`，含 `note` 笔记与 `sourceExcerpt`）、连线与对话摘要统一原子持久化至 `~/.dsh/cortex-cv/graph.json`（备份至 `graph.backup.json`），并在 `SectorClusterSchema` 中支持可选的工作区溯源字段 `workspacePath` 与 `workspaceTitle`；首次加载或发现尚未迁移的旧工作区 `<workspace>/.dsh-knowledge/graph.json` 时，系统 MUST 自动执行无损合并迁移（按根会话 `sessionId` 去重、自动重排冲突的扇区编号 `C-XX`、节点 ID 与边 ID、完整保留所有节点笔记与来源摘录，并在 `migration-state.json` 记录已迁移源避免已删扇区复活）；任意工作区下打开光学监视腔、晶圆寻址抽屉或全屏星域阵列 MUST 展示全部知识区并支持一键跨工作区切换会话与跨工作区连线。

#### Scenario: 合并多个旧工作区图谱时无损保留所有扇区、节点与笔记
- **WHEN** 两个不同工作区各自存在 `.dsh-knowledge/graph.json`（均含 `c1` / `C-01` 扇区、相同边 ID `e-004` 及节点 `note` 笔记）
- **THEN** 全局迁移引擎将其无损合并至 `~/.dsh/cortex-cv/graph.json`，第二个工作区扇区自动重编号为 `C-02`、冲突边 ID 自动消歧、所有节点 `note` 与 `workspaceTitle` 完整保留，且重复执行迁移不会产生重复扇区或复活已删除扇区

#### Scenario: 跨工作区查看全部知识区并无感知直达目标会话
- **WHEN** 用户当前位于工作区 B，并在右侧光学监视腔或全屏星域中查看或点击源自工作区 A 的扇区节点
- **THEN** 所有来自工作区 A 与工作区 B 的知识区及其笔记均可见且可按工作区名检索，点击目标节点直接触发 DSH `openSession(sessionId)` 切换至对应会话，且不再向普通代码工作区写入 `.dsh-knowledge/` 目录

### Requirement: 宏观星域标准图谱导出（GraphML 与 JSON Canvas）
系统 SHALL 在全屏宏观星域阵列（Macro Array）顶部工具栏「适屏」按钮右侧提供紧凑型导出下拉控件（无彩色卡通 Emoji），支持通过纯函数引擎 `src/core/graph-export.ts` 将工作区图谱导出为标准 GraphML 1.0（`.graphml`，完整 `<key>` 声明与 XML 转义，保留扇区/节点/跨区桥元数据与二维坐标）与 Obsidian JSON Canvas 1.0（`.canvas`，扇区 `group` 与非重叠 `text` 卡片及跨区桥区分色边）；下载触发 MUST 兼容宿主 `ownerDocument` 并及时释放对象 URL，导出后经 Toast 反馈规模，空图谱时提示无数据可导出。

#### Scenario: 导出包含跨区桥与特殊字符的 GraphML 1.0 文件
- **WHEN** 对包含多扇区、节点笔记、来源摘录、XML 特殊字符（`<`、`>`、`&`、`"`、`'`）以及 `cross: true` 跨区关联桥的图谱调用 `serializeGraphToGraphML`
- **THEN** 输出合法的 GraphML 1.0 XML，包含标准命名空间与完整 `<key>` 声明、正确转义的节点与边数据、`edgeKind` 区分衍生边与跨区关联桥，以及完整的扇区与二维坐标元数据，兼容 Gephi / Cytoscape / yEd / NetworkX 导入

#### Scenario: 导出符合 Obsidian JSON Canvas 1.0 且零重叠的画布文件
- **WHEN** 对多扇区含笔记与跨区桥的图谱调用 `buildJsonCanvasDocument` 或 `serializeGraphToJsonCanvas`
- **THEN** 每个扇区生成 `type: "group"` 节点且任意两个分组互不重叠，所有 `type: "text"` 卡片采用干净 Markdown 呈现并严格位于所属分组矩形内部且两两零重叠，衍生边与跨区桥均保留 `label` 且跨区桥带有独立区分色

#### Scenario: 空图谱导出与工具栏下拉菜单关闭交互
- **WHEN** 图谱为空时触发导出，或展开导出下拉菜单后按 `ESC` / 选择导出项 / 点击外部区域
- **THEN** 空图谱导出被拦截并通过 Toast 提示无数据可导出；按 `ESC`、选择项或点击外部区域时仅收起导出菜单而不误关全屏星域阵列，且下拉菜单不被顶栏容器裁切

### Requirement: 局部光学监视腔连线关系内联编辑
系统 SHALL 在 `CortexStore` 中导出边标签更新方法 `updateEdgeLabel(edgeId, label)` 与批量更新方法 `updateEdgeLabelsBatch(updates)`，对输入关系名执行非空校验、首尾空白清理及前导 `/` 剥离（渲染时统一前置 `/` 展示以避免 `//` 重复）；局部光学监视腔（`LocalVisorView`）中每条连线的关系标签 MUST 支持点击交互（悬停高亮、`pointer` 光标与可编辑提示），点击后在画布内弹出与 CORTEX.CV 风格一致的轻量内联编辑框（严禁使用 `window.prompt`），支持回显当前关系名、Enter 保存、ESC 或点击外部取消，保存后立即重绘、落盘持久化并给出 Toast 反馈。

#### Scenario: 点击连线标签修改关系名并立即持久化
- **WHEN** 用户在非 `signalLost` 扇区中点击某条连线的关系标签，将关系名修改为 `/核心机制 ` 并按下 Enter
- **THEN** `updateEdgeLabel` 清理为 `核心机制` 并更新边数据，监视腔立即重绘展示 `/核心机制`，触发图谱持久化并提示更新成功

#### Scenario: 空白关系名被拦截且不覆盖原标签
- **WHEN** 用户在连线编辑框中输入纯空白或仅 `/` 后提交
- **THEN** 编辑框展示内联校验提示并拒绝保存，原边 `label` 保持不变

### Requirement: 局部光学监视腔免画词手动新增节点
系统 SHALL 在局部光学监视腔底部意识迁移坞操作区提供 `+ 新增节点` 按钮（窄屏自适应为 `+节点`，`signalLost` 扇区自动隐藏），点击后打开与 CORTEX.CV 风格一致的轻量内联输入浮层（严禁使用 `window.prompt`），包含必填的节点名称输入框（自动聚焦，校验非空及同扇区/全局重名提示）与可选的连线关系输入框（默认 `手动新增`）；确认后 MUST 复用真实子节点创建链路（经客户端与宿主创建 DSH 衍生子会话、在图谱中以 `spawnKind: 'manual'` 写入节点与父子连线并持久化至 `graph.json`），无需正文画词即可完成节点创建并自动聚焦切换至新节点。

#### Scenario: 输入节点名称与自定义关系名直接创建子节点
- **WHEN** 用户点击底栏 `+ 新增节点`，输入节点名称「双极射频」与关系名「技术对比」并确认
- **THEN** 系统创建真实衍生子会话与对应图谱节点（`spawnKind === 'manual'`）及标签为 `技术对比` 的父子连线，持久化图谱并聚焦至新节点「双极射频」

#### Scenario: 重名节点在提交前被内联拦截
- **WHEN** 用户在手动新增浮层中输入当前扇区已存在的节点名称
- **THEN** 浮层展示明确的重名提示且不创建重复节点或多余子会话

### Requirement: 一键 AI 自动识别并更新连线关系
系统 SHALL 注册受控提示词 `cortex.edge-relation-infer`（`fast` / `json`，同步至 `AGENTS.md`）与 TypeBox 契约 `InferredEdgeRelationSchema`，经 `renderPrompt` 实现 `inferEdgeRelations` 管线及离线确定性回退；监视腔 `.meh-actions` 须提供 `关系透视` 按钮（含忙碌态 `透视中…` 与防重入，且不再保留独立的 `理线` 按钮），完成后批量更新当前扇区边 `label`、持久化、重绘并汇报更新条数。

#### Scenario: AI 识别当前扇区连线关系并批量更新
- **WHEN** 用户点击顶部 `关系透视` 按钮且当前扇区存在节点间连线
- **THEN** 宿主通过 `cortex.edge-relation-infer` 提示词管线推断简洁中文语义关系短标签（2~8 字），校验 JSON 契约后批量更新边 `label`、持久化并重绘，Toast 汇报更新条数

#### Scenario: 离线模式或无连线扇区平滑处理
- **WHEN** 插件处于 `offline` 模式、宿主 LLM 不可用，或当前扇区无连线/`signalLost`
- **THEN** 离线/无 LLM 时回退至确定性语义关系推断并提示状态；无连线或 `signalLost` 时直接给出清晰 Toast 提示且不触发异常
