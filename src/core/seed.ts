import {
  assertValidWorkspaceGraph,
  type GraphEdge,
  type GraphNode,
  type SectorCluster,
  type SessionTranscript,
  type WorkspaceGraph,
} from '../contracts/graph.schema.js';
import { extractKnowledgeNodeName } from './store.js';

interface SectorBlueprint {
  readonly id: string;
  readonly shortName: string;
  readonly enTag: string;
  readonly root: string;
  readonly rootTitle: string;
  readonly children: readonly string[];
}

const SECTOR_BLUEPRINTS: readonly SectorBlueprint[] = [
  {
    id: 'c1',
    shortName: '广义相对论',
    enTag: 'GRAVITY',
    root: '黑洞',
    rootTitle: '黑洞到底是如何形成并弯曲时空的？',
    children: ['测地线', '霍金辐射', '奇点定理', '黎曼曲率张量'],
  },
  {
    id: 'c2',
    shortName: '信息论基础',
    enTag: 'SHANNON',
    root: '信息熵',
    rootTitle: '香农信息熵为何与热力学熵同构？',
    children: ['玻尔兹曼熵', '互信息'],
  },
  {
    id: 'c3',
    shortName: '量子非定域性',
    enTag: 'QUANTUM',
    root: '量子纠缠',
    rootTitle: '量子纠缠为何不能超光速传递信息？',
    children: ['贝尔不等式'],
  },
  {
    id: 'c4',
    shortName: '演化与自组织',
    enTag: 'BIO-SYS',
    root: '耗散结构',
    rootTitle: '远离平衡态的系统如何维持低熵有序？',
    children: ['自催化集'],
  },
  {
    id: 'c5',
    shortName: '计算理论极限',
    enTag: 'COMPUTE',
    root: '停机问题',
    rootTitle: '图灵不可判定性与哥德尔不完备的等价关系',
    children: ['对角线法'],
  },
  {
    id: 'c6',
    shortName: '神经可塑性',
    enTag: 'NEURO',
    root: '突触剪枝',
    rootTitle: '大脑如何通过稀疏连接实现高效泛化？',
    children: ['赫布定律'],
  },
  {
    id: 'c7',
    shortName: '全息时空原理',
    enTag: 'ADS-CFT',
    root: '全息原理',
    rootTitle: '三维引力理论如何等价于二维边界量子场论？',
    children: ['AdS/CFT对偶', '纠缠楔重构'],
  },
  {
    id: 'c8',
    shortName: '统计热力学',
    enTag: 'THERMO',
    root: '麦克斯韦妖',
    rootTitle: '信息擦除为何拯救了热力学第二定律？',
    children: ['朗道尔原理'],
  },
  {
    id: 'c9',
    shortName: '深度生成模型',
    enTag: 'DIFFUSE',
    root: '扩散模型逆向熵',
    rootTitle: '分数匹配如何把高斯白噪声雕刻成高维语义流形？',
    children: ['朗之万采样', '流匹配'],
  },
  {
    id: 'c10',
    shortName: '虫洞与时空缝合',
    enTag: 'ER-EPR',
    root: '虫洞与ER=EPR',
    rootTitle: '量子纠缠是否就是微观爱因斯坦-罗森桥？',
    children: ['可穿越虫洞'],
  },
  {
    id: 'c11',
    shortName: '圈量子引力',
    enTag: 'LQG-SPIN',
    root: '圈量子引力离散度',
    rootTitle: '普朗克尺度下空间是否由自旋网络编织而成？',
    children: ['自旋泡沫'],
  },
  {
    id: 'c12',
    shortName: '代数拓扑',
    enTag: 'TOPO',
    root: '持续同调',
    rootTitle: '如何从高维点云中提取跨尺度拓扑洞特征？',
    children: ['贝蒂数'],
  },
  {
    id: 'c13',
    shortName: '博弈与机制设计',
    enTag: 'GAME-TH',
    root: '纳什均衡',
    rootTitle: '多智能体博弈何时收敛到帕累托最优？',
    children: ['VCG拍卖'],
  },
  {
    id: 'c14',
    shortName: '编译器中端优化',
    enTag: 'LLVM-IR',
    root: 'SSA静态单赋值',
    rootTitle: '为什么现代编译器都以 SSA 作为核心 IR？',
    children: ['支配边界'],
  },
  {
    id: 'c15',
    shortName: '分布式共识协议',
    enTag: 'CONSENS',
    root: 'Raft日志复制',
    rootTitle: '异步网络下如何用任期号保证状态机安全？',
    children: ['FLP不可能'],
  },
  {
    id: 'c16',
    shortName: '密码学零知识',
    enTag: 'ZK-SNARK',
    root: '零知识证明',
    rootTitle: '多项式承诺如何实现简洁非交互验证？',
    children: ['R1CS约束'],
  },
  {
    id: 'c17',
    shortName: '大模型推理引擎',
    enTag: 'KV-CACHE',
    root: 'PagedAttention',
    rootTitle: '显存分页管理如何消除长上下文碎片？',
    children: ['投机采样', 'FlashAttention'],
  },
  {
    id: 'c18',
    shortName: '因果推断框架',
    enTag: 'CAUSAL',
    root: 'do演算干预',
    rootTitle: '相关性与因果性的数学边界在哪里？',
    children: ['后门准则'],
  },
  {
    id: 'c19',
    shortName: '范畴论抽象',
    enTag: 'CAT-TH',
    root: '米田引理',
    rootTitle: '为什么说对象完全由它与其他对象的态射决定？',
    children: ['伴随函子'],
  },
  {
    id: 'c20',
    shortName: '控制论与反馈',
    enTag: 'CONTROL',
    root: '卡尔曼滤波',
    rootTitle: '带噪观测下线性高斯系统的最优递归估计',
    children: ['LQR最优控制'],
  },
  {
    id: 'c21',
    shortName: '信号处理变换',
    enTag: 'SIGNAL',
    root: '小波多分辨分析',
    rootTitle: '相比傅里叶变换，小波如何兼顾时频局部化？',
    children: ['奈奎斯特采样'],
  },
  {
    id: 'c22',
    shortName: '数据库存储引擎',
    enTag: 'LSM-DB',
    root: 'LSM树写放大',
    rootTitle: '顺序追加与后台分层合并的读写权衡',
    children: ['布隆过滤器', 'MVCC快照'],
  },
  {
    id: 'c23',
    shortName: '图形学渲染管线',
    enTag: 'RAYTRACE',
    root: '路径追踪蒙特卡洛',
    rootTitle: '重要性采样如何显著降低渲染方程方差？',
    children: ['BVH加速结构'],
  },
  {
    id: 'c24',
    shortName: '微内核操作系统',
    enTag: 'KERNEL',
    root: '能力安全模型',
    rootTitle: 'seL4 如何对内核调度与内存隔离做形式化验证？',
    children: ['零拷贝IPC'],
  },
  {
    id: 'c25',
    shortName: '量子纠错编码',
    enTag: 'QEC-SURF',
    root: '表面码拓扑保护',
    rootTitle: '稳定子测量如何定位物理比特翻转错误？',
    children: ['阈值定理'],
  },
  {
    id: 'c26',
    shortName: '超导量子硬件',
    enTag: 'TRANSMON',
    root: '约瑟夫森结非谐性',
    rootTitle: '超导电路如何隔离出可独立寻址的二能级系统？',
    children: ['退相干时间'],
  },
  {
    id: 'c27',
    shortName: '蛋白结构折叠',
    enTag: 'FOLD-AI',
    root: '等变注意力几何',
    rootTitle: 'SE(3)等变网络为何能精准预测原子三维坐标？',
    children: ['多序列比对'],
  },
  {
    id: 'c28',
    shortName: '复杂网络动力学',
    enTag: 'COMPLEX',
    root: '无标度幂律涌现',
    rootTitle: '优先连接机制如何造就枢纽节点的脆弱与鲁棒？',
    children: ['小世界效应'],
  },
  {
    id: 'c29',
    shortName: '非线性混沌系统',
    enTag: 'CHAOS',
    root: '洛伦兹吸引子',
    rootTitle: '确定性微分方程为何会产生指数级初值敏感？',
    children: ['李雅普诺夫指数'],
  },
  {
    id: 'c30',
    shortName: '强化学习探索',
    enTag: 'RL-POLICY',
    root: 'PPO近端策略优化',
    rootTitle: '裁剪代理目标如何稳定策略梯度更新步长？',
    children: ['GAE优势估计'],
  },
  {
    id: 'c31',
    shortName: '声学波动物理',
    enTag: 'ACOUSTIC',
    root: '相控阵波束成形',
    rootTitle: '微秒级相位延迟如何实现空间定向声波聚焦？',
    children: ['多普勒频移'],
  },
  {
    id: 'c32',
    shortName: '人机认知界面',
    enTag: 'HCI-VIS',
    root: '空间记忆宫殿',
    rootTitle: '为什么稳定的二维拓扑坐标比线性列表更利回溯？',
    children: ['渐进式披露'],
  },
];

export interface SeedWorkspaceBundle {
  readonly graph: WorkspaceGraph;
  readonly transcripts: Record<string, SessionTranscript>;
}

export function createSeedWorkspace(workspaceId = 'dsh-cortex-cv'): SeedWorkspaceBundle {
  const baseTs = 1766400000000;
  const clusters: Record<string, SectorCluster> = {};
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const transcripts: Record<string, SessionTranscript> = {};
  let edgeSeq = 1;

  const makeEdgeId = () => `e-${String(edgeSeq++).padStart(3, '0')}`;

  SECTOR_BLUEPRINTS.forEach((bp, idx) => {
    const num = idx + 1;
    const code = `C-${String(num).padStart(2, '0')}`;
    const isC1 = bp.id === 'c1';
    const isC2 = bp.id === 'c2';
    const w = isC1 ? 378 : bp.children.length >= 2 ? 326 : 264;
    const h = isC1 ? 264 : 186;

    clusters[bp.id] = {
      id: bp.id,
      idx: num,
      code,
      shortName: bp.shortName,
      enTag: bp.enTag,
      slogan: `${bp.enTag} // ${bp.shortName}`,
      rootId: bp.root,
      collapsed: !isC1,
      w,
      h,
    };

    const rootSessionId = `sess-${bp.id}-root`;
    nodes.push({
      id: bp.root,
      sessionId: rootSessionId,
      code: 'N-01',
      cluster: bp.id,
      isRoot: true,
      parent: null,
      title: bp.rootTitle,
      lx: isC1 ? 194 : 210,
      ly: isC1 ? 116 : 124,
      relGX: 0,
      relGY: isC1 ? -86 : -44,
      userTurns: isC1 || isC2 ? 2 : 1,
      pinned: false,
      folded: false,
      createdAt: baseTs + num * 1000,
      updatedAt: baseTs + num * 1000,
    });

    if (isC1) {
      transcripts[rootSessionId] = {
        sessionId: rootSessionId,
        quickAsk: '如果把质量压缩进史瓦西半径，事件视界内部的测地线会发生什么翻转？',
        messages: [
          {
            id: `m-${bp.id}-1`,
            role: 'user',
            text: '黑洞到底是如何形成并弯曲时空的？光为什么逃不出去？',
            createdAt: baseTs + 100,
          },
          {
            id: `m-${bp.id}-2`,
            role: 'assistant',
            text: '大质量恒星燃料耗尽坍缩至史瓦西半径以内时，时空几何会向内极端倾斜。光并非被拉力拽回，而是沿着弯曲时空的测地线自然朝奇点坠落；而在事件视界边界附近，量子涨落还会引发霍金辐射，并且黑洞熵满足与表面积成正比的全息原理。',
            createdAt: baseTs + 200,
            concepts: [
              { term: '测地线', reason: '弯曲时空中的惯性路径' },
              { term: '事件视界', reason: '因果单向边界，尚未衍生' },
              { term: '霍金辐射', reason: '视界量子效应' },
              { term: '全息原理', reason: '跨区连接边界面积律' },
            ],
          },
        ],
      };
    } else if (isC2) {
      transcripts[rootSessionId] = {
        sessionId: rootSessionId,
        quickAsk: '香农熵的比特定义与玻尔兹曼熵的微观状态数之间如何严格换算？',
        messages: [
          {
            id: `m-${bp.id}-1`,
            role: 'user',
            text: '香农信息熵为何与热力学玻尔兹曼熵拥有几乎一致的数学形式？',
            createdAt: baseTs + 300,
          },
          {
            id: `m-${bp.id}-2`,
            role: 'assistant',
            text: '两者本质上都在度量微观不确定性的对数尺度。信息熵量化信源编码的最小平均比特数，而玻尔兹曼熵刻画宏观态对应的微观相空间体积；当擦除 1 比特信息时，朗道尔原理给出了必须耗散的最小热量下界。',
            createdAt: baseTs + 400,
            concepts: [
              { term: '玻尔兹曼熵', reason: '热力学微观状态数度量' },
              { term: '朗道尔原理', reason: '跨区连接热擦除极限' },
              { term: '互信息', reason: '变量间的共享信息量' },
            ],
          },
        ],
      };
    } else {
      transcripts[rootSessionId] = {
        sessionId: rootSessionId,
        quickAsk: `针对「${bp.root}」，能结合 ${bp.children[0] ?? '核心机制'} 给一个形式化直觉吗？`,
        messages: [
          {
            id: `m-${bp.id}-1`,
            role: 'user',
            text: bp.rootTitle,
            createdAt: baseTs + num * 1000,
          },
          {
            id: `m-${bp.id}-2`,
            role: 'assistant',
            text: `[${code} ORIGIN] 围绕「${bp.root}」展开独立上下文探讨：核心切入点包括 ${bp.children.join('、')}，可在右侧拓扑腔中直接点选分支深挖或划词衍生新节点。`,
            createdAt: baseTs + num * 1000 + 100,
            concepts: bp.children.map((ch) => ({ term: ch, reason: '当前扇区已关联分支' })),
          },
        ],
      };
    }

    if (isC1) {
      const c1Children: readonly {
        id: string;
        code: string;
        parent: string;
        lx: number;
        ly: number;
        relGX: number;
        relGY: number;
        userTurns: number;
        pinned: boolean;
        spawnKind: string;
        title: string;
        quickAsk: string;
        aiText: string;
        concepts: readonly { term: string; reason: string }[];
      }[] = [
        {
          id: '测地线',
          code: 'N-02',
          parent: '黑洞',
          lx: 112,
          ly: 248,
          relGX: -96,
          relGY: 12,
          userTurns: 2,
          pinned: false,
          spawnKind: '点词分化',
          title: '测地线：弯曲时空中的最短惯性路径',
          quickAsk: '测地线偏离方程是如何直接引出黎曼曲率张量的？',
          aiText:
            '在广义相对论里，自由落体物体不受外力，而是沿着时空流形上的测地线运动。两条邻近测地线之间的潮汐相对加速度，直接由黎曼曲率张量刻画；进入事件视界后，所有类时与类光测地线都会在有限固有时内终止于奇点定理预言的边界。',
          concepts: [
            { term: '黎曼曲率张量', reason: '潮汐偏离核心张量' },
            { term: '奇点定理', reason: '测地线不完备性' },
            { term: '事件视界', reason: '因果单向界面，尚未衍生' },
          ],
        },
        {
          id: '霍金辐射',
          code: 'N-03',
          parent: '黑洞',
          lx: 292,
          ly: 248,
          relGX: 96,
          relGY: 12,
          userTurns: 1,
          pinned: false,
          spawnKind: '点词分化',
          title: '霍金辐射与黑洞信息悖论',
          quickAsk: '霍金辐射如果是纯热谱，掉进黑洞的量子态信息去哪了？',
          aiText:
            '在事件视界附近的弯曲时空量子场论中，真空涨落会产生正负能虚粒子对，导致黑洞缓慢蒸发并释放热谱霍金辐射。为了解决黑洞信息悖论，现代理论将它与虫洞与ER=EPR以及全息原理的纠缠楔重构紧密联系起来。',
          concepts: [
            { term: '虫洞与ER=EPR', reason: '跨区纠缠几何桥梁' },
            { term: '全息原理', reason: '跨区边界面积律' },
            { term: '事件视界', reason: '待衍生前置概念' },
          ],
        },
        {
          id: '奇点定理',
          code: 'N-04',
          parent: '测地线',
          lx: 108,
          ly: 376,
          relGX: -102,
          relGY: 96,
          userTurns: 0,
          pinned: false,
          spawnKind: '0轮速查',
          title: '奇点定理（0轮待定节点）',
          quickAsk: '彭罗斯俘获面条件为何必然导致测地线不完备？',
          aiText:
            '【0轮待定独立会话】彭罗斯-霍金奇点定理指出：只要满足能量条件并存在闭合俘获面，广义相对论中的测地线必然在有限仿射参数处终止。你可以直接追问以固化本节点，或点击「钉住固化」免于回收。',
          concepts: [{ term: '测地线', reason: '返回父级几何路径' }],
        },
        {
          id: '黎曼曲率张量',
          code: 'N-05',
          parent: '测地线',
          lx: 274,
          ly: 376,
          relGX: 86,
          relGY: 96,
          userTurns: 1,
          pinned: false,
          spawnKind: '划词分化',
          title: '黎曼曲率张量与爱因斯坦场方程',
          quickAsk: '从黎曼曲率张量缩并得到里奇张量时丢失了哪部分引力自由度？',
          aiText:
            '黎曼曲率张量刻画向量沿闭合回路平行移动后的净偏转。对它做一次缩并得到里奇张量（直接与物质能动张量耦合），而未被缩并的韦尔张量部分则负责在真空中传播引力波与潮汐拉伸。',
          concepts: [{ term: '测地线', reason: '父级流形路径' }],
        },
      ];

      for (const ch of c1Children) {
        const sid = `sess-c1-${ch.code.toLowerCase()}`;
        nodes.push({
          id: ch.id,
          sessionId: sid,
          code: ch.code,
          cluster: 'c1',
          isRoot: false,
          parent: ch.parent,
          title: ch.title,
          lx: ch.lx,
          ly: ch.ly,
          relGX: ch.relGX,
          relGY: ch.relGY,
          userTurns: ch.userTurns,
          pinned: ch.pinned,
          folded: false,
          spawnKind: ch.spawnKind,
          createdAt: baseTs + 2000,
          updatedAt: baseTs + 2500,
        });
        edges.push({
          id: makeEdgeId(),
          from: ch.parent,
          to: ch.id,
          label: ch.spawnKind,
          cross: false,
        });
        transcripts[sid] = {
          sessionId: sid,
          quickAsk: ch.quickAsk,
          messages: [
            ...(ch.userTurns > 0
              ? [
                  {
                    id: `m-${sid}-u`,
                    role: 'user' as const,
                    text: `请结合父节点「${ch.parent}」解释「${ch.id}」。`,
                    createdAt: baseTs + 2100,
                  },
                ]
              : []),
            {
              id: `m-${sid}-a`,
              role: 'assistant',
              text: ch.aiText,
              createdAt: baseTs + 2200,
              concepts: [...ch.concepts],
            },
          ],
        };
      }
      return;
    }

    bp.children.forEach((chName, cIdx) => {
      const cCode = `N-${String(cIdx + 2).padStart(2, '0')}`;
      const isPending = (num === 7 && cIdx === 1) || (num === 17 && cIdx === 0) || (num === 22 && cIdx === 1);
      const sid = `sess-${bp.id}-${cCode.toLowerCase()}`;
      nodes.push({
        id: chName,
        sessionId: sid,
        code: cCode,
        cluster: bp.id,
        isRoot: false,
        parent: bp.root,
        title: `${chName}（${isPending ? '0轮待定节点' : '独立分支会话'}）`,
        lx: bp.children.length === 1 ? 210 : 126 + cIdx * 184,
        ly: 276,
        relGX: bp.children.length === 1 ? 42 : cIdx === 0 ? -82 : 82,
        relGY: 52,
        userTurns: isPending ? 0 : 1,
        pinned: false,
        folded: false,
        spawnKind: isPending ? '0轮速查' : '点词分化',
        createdAt: baseTs + num * 1000 + (cIdx + 1) * 100,
        updatedAt: baseTs + num * 1000 + (cIdx + 1) * 150,
      });
      edges.push({
        id: makeEdgeId(),
        from: bp.root,
        to: chName,
        label: isPending ? '0轮速查' : '点词分化',
        cross: false,
      });
      transcripts[sid] = {
        sessionId: sid,
        quickAsk: `关于「${chName}」能再深入推演一步吗？`,
        messages: [
          {
            id: `m-${sid}-a`,
            role: 'assistant',
            text: `[${code} 分支 · ${cCode}] 从母体「${bp.root}」隔离衍生出的纯净上下文，专注探讨 ${chName}。`,
            createdAt: baseTs + num * 1000 + (cIdx + 1) * 120,
            concepts: [{ term: bp.root, reason: '返回起源母体' }],
          },
        ],
      };
    });
  });

  const crossBridges: readonly { from: string; to: string; label: string }[] = [
    { from: '黑洞', to: '全息原理', label: '边界面积律' },
    { from: '信息熵', to: '朗道尔原理', label: '热擦除极限' },
    { from: '霍金辐射', to: '虫洞与ER=EPR', label: '纠缠几何' },
    { from: '玻尔兹曼熵', to: '麦克斯韦妖', label: '信息负熵' },
    { from: '信息熵', to: '扩散模型逆向熵', label: '逆向分数流' },
    { from: '全息原理', to: '圈量子引力离散度', label: '普朗克像素' },
    { from: '量子纠缠', to: '贝尔不等式', label: '非定域证伪' },
  ];

  for (const br of crossBridges) {
    edges.push({
      id: makeEdgeId(),
      from: br.from,
      to: br.to,
      label: br.label,
      cross: true,
    });
  }

  const graph = assertValidWorkspaceGraph({
    version: 1,
    workspaceId,
    activeNodeId: '黑洞',
    clusters,
    nodes,
    edges,
  });

  return { graph, transcripts };
}

export function createBlankWorkspace(workspaceId = 'dsh-live'): SeedWorkspaceBundle {
  const graph = assertValidWorkspaceGraph({
    version: 1,
    workspaceId,
    activeNodeId: '',
    clusters: {},
    nodes: [],
    edges: [],
  });
  return { graph, transcripts: {} };
}

export function createEmptyWorkspace(
  workspaceId = 'dsh-live',
  initial?: { readonly sessionId?: string; readonly title?: string },
): SeedWorkspaceBundle {
  const now = Date.now();
  const rawTitle = (initial?.title ?? '').trim();
  const rootId = extractKnowledgeNodeName(rawTitle) || '待探索主题';
  const sessionId = initial?.sessionId?.trim() || 'sess-live-origin';
  const shortName = rootId.length > 8 ? rootId.slice(0, 8) : rootId;

  const graph = assertValidWorkspaceGraph({
    version: 1,
    workspaceId,
    activeNodeId: rootId,
    clusters: {
      c1: {
        id: 'c1',
        idx: 1,
        code: 'C-01',
        shortName,
        enTag: 'TOPIC',
        slogan: `TOPIC // ${shortName}`,
        rootId,
        collapsed: false,
        w: 280,
        h: 186,
      },
    },
    nodes: [
      {
        id: rootId,
        sessionId,
        code: 'N-01',
        cluster: 'c1',
        isRoot: true,
        parent: null,
        title: rawTitle || `${rootId}（起源母体）`,
        lx: 204,
        ly: 124,
        relGX: 0,
        relGY: -42,
        userTurns: 1,
        pinned: false,
        folded: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
    edges: [],
  });

  const transcripts: Record<string, SessionTranscript> = {
    [sessionId]: {
      sessionId,
      messages: [],
    },
  };

  return { graph, transcripts };
}
