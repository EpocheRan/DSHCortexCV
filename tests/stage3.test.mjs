import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  ConceptBranchController,
  CordisDshHostAdapter,
  CortexStore,
  TREE_LEVEL_H,
  TREE_SLOT_W,
  applyHostPlugin,
  clearAllConceptCaches,
  clearSessionConceptCache,
  computeTidyClusterLayout,
  createCortexHostController,
  createEmptyWorkspace,
  createSeedWorkspace,
  fallbackExtractConcepts,
  isValidDomainTerm,
  loadCortexSettings,
  loadGlobalGraph,
  loadSessionConceptCache,
  loadWorkspaceGraph,
  migrateLegacyWorkspacesIntoGlobal,
  renderHighlightedTextHtml,
  resolveSessionConceptCachePath,
  runConceptExtractPrompt,
  saveMessageConceptsToCache,
  segmentHighlightedText,
} from '../dist/index.js';

test('Stage 3: inline concept highlighter separates existing nodes (cyan) vs unspawned terms (red dashed) & escapes HTML', () => {
  const existing = new Set(['黑洞', '测地线', '全息原理']);
  const text = '穿过 <script>事件视界</script> 后，光线沿测地线坠落，并与全息原理产生面积律联系。';
  const concepts = [
    { term: '事件视界', reason: '因果单向边界' },
    { term: '测地线', reason: '弯曲时空惯性线' },
    { term: '全息原理', reason: '跨区边界面积律' },
  ];

  const segments = segmentHighlightedText(text, concepts, existing, '黑洞');
  assert.ok(segments.some((s) => s.kind === 'spawn' && s.term === '事件视界'));
  assert.ok(segments.some((s) => s.kind === 'exists' && s.term === '测地线'));
  assert.ok(segments.some((s) => s.kind === 'exists' && s.term === '全息原理'));

  const html = renderHighlightedTextHtml(text, concepts, existing, '黑洞');
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /class="term term-spawn" data-term="事件视界"/);
  assert.match(html, /class="term term-exists" data-term="测地线"/);
  assert.match(html, /class="term term-exists" data-term="全息原理"/);
});

test('Stage 3: selection branching avoids collisions and routes strictly through cortex.origin-anchor', async () => {
  const { graph, transcripts } = createSeedWorkspace('stage3-branch-ws');
  const store = new CortexStore(graph, transcripts);

  const renderedPromptIds = [];
  const mockLlm = async (rendered) => {
    renderedPromptIds.push(rendered.id);
    return `【受控锚定回复】已隔离探讨「${rendered.id}」。`;
  };

  const controller = new ConceptBranchController(store, mockLlm);

  // Branch 3 new concepts from 黑洞 without colliding
  const terms = ['事件视界', '史瓦西半径', '克尔旋转黑洞'];
  for (const term of terms) {
    store.teleportTo('黑洞');
    const res = await controller.branchOrTeleport(term, '划词分化', `摘录自正文：${term}`);
    assert.equal(res.created, true);
    assert.equal(res.promptId, 'cortex.origin-anchor');
    assert.ok(store.getNode(term));
  }
  assert.deepEqual(renderedPromptIds, [
    'cortex.origin-anchor',
    'cortex.origin-anchor',
    'cortex.origin-anchor',
  ]);

  // Verify no two newly spawned nodes overlap after tidy symmetric tree relayout
  const coords = terms.map((term) => {
    const node = store.getNode(term);
    assert.ok(node);
    return [node.lx, node.ly];
  });
  for (let i = 0; i < coords.length; i++) {
    for (let j = i + 1; j < coords.length; j++) {
      const dx = Math.abs(coords[i][0] - coords[j][0]);
      const dy = Math.abs(coords[i][1] - coords[j][1]);
      assert.ok(dx >= 100 || dy >= 50, `Nodes ${i} and ${j} collided: (${dx}, ${dy})`);
    }
  }

  // Clicking an existing cross-sector node teleports rather than duplicating
  const nodeCountBefore = store.getGraph().nodes.length;
  const teleportRes = await controller.branchOrTeleport('全息原理', '点词分化');
  assert.equal(teleportRes.created, false);
  assert.equal(teleportRes.nodeId, '全息原理');
  assert.equal(store.getActiveNode().id, '全息原理');
  assert.equal(store.getGraph().nodes.length, nodeCountBefore);
});

test('Stage 3: async post-reply concept extraction & cross-sector bridge discovery use controlled prompts + fallback', async () => {
  const { graph, transcripts } = createSeedWorkspace('stage3-extract-ws');
  const store = new CortexStore(graph, transcripts);

  // 1. Live LLM JSON response path
  const liveController = new ConceptBranchController(store, async (rendered) => {
    if (rendered.id === 'cortex.concept-extract') {
      return JSON.stringify([
        { term: '史瓦西半径', reason: '静态黑洞临界半径' },
        { term: '全息原理', reason: '跨区边界面积律' },
      ]);
    }
    if (rendered.id === 'cortex.cross-sector-bridge') {
      return JSON.stringify([
        { targetNodeId: '信息熵', label: '熵面积等价', confidence: 0.91 },
      ]);
    }
    return '';
  });

  const turn = store.recordUserTurn(
    '黑洞',
    '为什么史瓦西半径与全息原理有关？',
    '当物质坍缩进史瓦西半径后，表面积通过全息原理对应边界自由度与信息熵。',
  );
  const extracted = await liveController.extractConceptsAsync(
    '黑洞',
    turn.assistantMessageId,
    '当物质坍缩进史瓦西半径后，表面积通过全息原理对应边界自由度与信息熵。',
  );
  assert.equal(extracted.promptId, 'cortex.concept-extract');
  assert.equal(extracted.usedFallback, false);
  assert.equal(extracted.concepts.length, 2);

  const bridges = await liveController.discoverCrossSectorBridges('黑洞');
  assert.equal(bridges.promptId, 'cortex.cross-sector-bridge');
  assert.equal(bridges.usedFallback, false);
  assert.equal(bridges.suggestions[0]?.targetNodeId, '信息熵');

  // 2. Deterministic offline fallback path (no LLM provided)
  const fallbackController = new ConceptBranchController(store);
  const fallbackRes = await fallbackController.extractConceptsAsync(
    '黑洞',
    turn.assistantMessageId,
    '在事件视界附近，测地线偏离与霍金辐射共同揭示黑洞信息悖论。',
  );
  assert.equal(fallbackRes.promptId, 'cortex.concept-extract');
  assert.equal(fallbackRes.usedFallback, true);
  assert.ok(fallbackRes.concepts.some((c) => c.term === '事件视界'));
  assert.ok(fallbackRes.concepts.some((c) => c.term === '测地线'));

  // 3. General engineering topic fallback extracts Chinese technical compounds & identifiers
  const generalRes = await fallbackController.extractConceptsAsync(
    '黑洞',
    turn.assistantMessageId,
    '在分布式架构中，通过一致性协议和缓存机制降低数据库持久化延迟，并由 TypeBox 契约校验。',
  );
  assert.ok(generalRes.concepts.length >= 2);
  assert.ok(generalRes.concepts.some((c) => c.term.includes('协议') || c.term.includes('架构') || c.term === 'TypeBox'));

  // 4. Non-CS domain (e.g. agriculture/livestock) extracts quoted, bullet-lead, and enumerated nouns
  const agriRes = await fallbackController.extractConceptsAsync(
    '黑洞',
    turn.assistantMessageId,
    '“大型青贮牧场”是指牧场把青贮饲料作为基础粗饲料。\n- 规模化奶牛场：存栏数百至数千头；\n最常见的是全株玉米青贮，也包括苜蓿青贮、燕麦青贮、高粱青贮。',
  );
  assert.ok(agriRes.concepts.length >= 3, `Expected >=3 concepts, got ${JSON.stringify(agriRes.concepts)}`);
  assert.ok(agriRes.concepts.some((c) => c.term === '大型青贮牧场'));
  assert.ok(agriRes.concepts.some((c) => c.term === '规模化奶牛场' || c.term === '苜蓿青贮'));
});

test('Stage 3: message-scoped parent attribution spawns L1 siblings symmetrically with zero overlap', async () => {
  const empty = createEmptyWorkspace('tidy-tree-ws', {
    sessionId: 'dsh-sess-agri',
    title: '大型青贮牧场的定义和含义',
  });
  const store = new CortexStore(empty.graph, empty.transcripts);
  assert.equal(store.getActiveNode().id, '大型青贮牧场');

  const controller = new ConceptBranchController(store);
  const terms = ['青贮', '牧场', '以地定畜', '万头牧场', '全株玉米青贮'];

  // Simulate clicking 5 concepts inside the SAME ORIGIN message
  const originNode = store.getNodeBySessionId('dsh-sess-agri');
  assert.ok(originNode);
  for (const term of terms) {
    const res = await controller.branchOrTeleport(term, '点词分化', term, originNode.id);
    assert.equal(res.created, true);
  }

  // Clicking the ORIGIN term itself must teleport instead of duplicating
  const dupRes = await controller.branchOrTeleport('大型青贮牧场', '点词分化', '', originNode.id);
  assert.equal(dupRes.created, false);
  assert.equal(dupRes.nodeId, '大型青贮牧场');

  // All 5 children must sit at depth L1 under ORIGIN (not chained L1->L2->L3->L4->L5)
  const children = terms.map((t) => store.getNode(t));
  for (const child of children) {
    assert.ok(child);
    assert.equal(child.parent, '大型青贮牧场');
    assert.equal(store.getNodeMetrics(child.id).depth, 1);
  }

  // Tidy tree layout guarantees >= TREE_SLOT_W horizontal clearance and exact tier height
  const layout = computeTidyClusterLayout(store.getClusterNodes('c1'), '大型青贮牧场');
  const rootPos = layout.get('大型青贮牧场');
  assert.ok(rootPos);
  const childXs = terms.map((t) => layout.get(t).lx);
  for (let i = 1; i < childXs.length; i++) {
    assert.equal(childXs[i] - childXs[i - 1], TREE_SLOT_W);
  }
  for (const t of terms) {
    assert.equal(layout.get(t).ly - rootPos.ly, TREE_LEVEL_H);
  }
});

test('Stage 3: domain noun gatekeeper rejects clauses/meta headings and respects zero-noise LLM empty array', async () => {
  // Clauses, process titles, generic fillers, and local camelCase vars MUST be rejected
  const badTerms = [
    '在正文中原文出现',
    '是指用于放牧',
    '物装入青贮窖',
    '青贮袋或裹包',
    '第一阶段',
    '自动返回激活',
    '先落盘再归档',
    '不会覆盖原数据',
    'fallbackExtractConcepts',
    '注意事项',
    '系统',
    '一个完整的架构',
  ];
  for (const bad of badTerms) {
    assert.equal(isValidDomainTerm(bad, '当前会话'), false, `Expected gatekeeper to reject "${bad}"`);
  }

  // Genuine domain nouns MUST pass
  const goodTerms = [
    '霍金辐射',
    '事件视界',
    '全株玉米青贮',
    'TMR日粮',
    '反刍动物',
    'TreeWalker',
    'TypeBox',
    '分布式架构',
  ];
  for (const good of goodTerms) {
    assert.equal(isValidDomainTerm(good, '当前会话'), true, `Expected gatekeeper to accept "${good}"`);
  }

  // Exact regression sentences from user screenshots must NEVER slice mid-word around "、"
  const screenshotText =
    '当助手回复落地并在空闲帧（requestIdleCallback）扫描时，先运行 fallbackExtractConcepts，按优先级顺序最多凑齐 6 个词（每个词必须在正文中原文出现、长度 2~32）：\n' +
    '牧场 (Pasture / Ranch) 是指用于放牧、饲养和繁育家畜的草地区域。\n' +
    '把切碎的青绿植物装入青贮窖、青贮袋或裹包膜中压实密封，附着在植物表面的乳酸菌会大量繁殖。';
  const offline = fallbackExtractConcepts({
    currentNodeTitle: '当前会话',
    existingNodeIds: [],
    assistantReply: screenshotText,
  });
  for (const forbidden of [
    '在正文中原文出现',
    'fallbackExtractConcepts',
    '是指用于放牧',
    '物装入青贮窖',
    '青贮袋或裹包',
  ]) {
    assert.equal(
      offline.some((c) => c.term === forbidden),
      false,
      `Unexpected noisy term "${forbidden}" in ${JSON.stringify(offline)}`,
    );
  }

  // Prose-wrapped JSON array from LLM is parsed cleanly
  const proseRes = await runConceptExtractPrompt(
    {
      currentNodeTitle: '青贮',
      existingNodeIds: [],
      assistantReply: '把切碎的青绿植物装入青贮窖，附着在植物表面的乳酸菌将糖分转化为乳酸。',
    },
    async () => '提取结果如下：\n[{"term":"乳酸菌","reason":"青贮厌氧发酵核心菌群"}]',
  );
  assert.equal(proseRes.usedFallback, false);
  assert.deepEqual(
    proseRes.concepts.map((c) => c.term),
    ['乳酸菌'],
  );

  // When LLM explicitly returns [], runConceptExtractPrompt respects zero-noise without falling back
  const emptyRes = await runConceptExtractPrompt(
    {
      currentNodeTitle: '黑洞',
      existingNodeIds: [],
      assistantReply: '好的，已经帮你保存了。',
    },
    async () => '[]',
  );
  assert.equal(emptyRes.usedFallback, false);
  assert.deepEqual(emptyRes.concepts, []);
});

test('Stage 3: host CORTEX settings persist and route semantic extraction to selected host LLM or offline mode', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-settings-'));
  const settingsPath = path.join(tmpDir, 'cortex-cv-settings.json');
  const streamCalls = [];

  try {
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'modelController') {
          return {
            async catalog() {
              return {
                default: { provider: 'openai', model: 'gpt-5' },
                groups: [
                  {
                    id: 'openai',
                    name: 'OpenAI',
                    models: [{ id: 'gpt-5', name: 'GPT-5' }],
                  },
                  {
                    id: 'deepseek',
                    name: 'DeepSeek',
                    models: [
                      {
                        id: 'deepseek-chat',
                        name: 'DeepSeek Chat',
                        reasoning: { efforts: [{ id: 'none', name: 'None' }, { id: 'low', name: 'Low' }] },
                      },
                    ],
                  },
                ],
              };
            },
          };
        }
        if (serviceName === 'agentDefaultModel') {
          return {
            currentSelection() {
              return { provider: 'openai', model: 'gpt-5' };
            },
          };
        }
        if (serviceName === 'llm') {
          return {
            async prepareCall(cfg) {
              return {
                config: {
                  ...cfg,
                  maxTokens: 32768,
                },
                async *stream(opts) {
                  streamCalls.push({
                    provider: opts.provider,
                    model: opts.model,
                    reasoningEffort: opts.reasoningEffort,
                    maxTokens: opts.maxTokens,
                    temperature: opts.temperature,
                  });
                  yield {
                    type: 'text-delta',
                    text: JSON.stringify([
                      { term: '青贮发酵', reason: '核心厌氧发酵工艺' },
                      { term: '在正文中原文出现', reason: '应被守门器拦截的短句' },
                    ]),
                  };
                  yield { type: 'finish', reason: { kind: 'stop' } };
                },
              };
            },
          };
        }
        return undefined;
      },
    };

    const adapter = new CordisDshHostAdapter(mockCtx, tmpDir, { dataDir: tmpDir });
    const ctrl = createCortexHostController(adapter, { settingsPath, dataDir: tmpDir });

    // 1. Default settings expose live host catalog and follow-default mode
    const initial = await ctrl.getSettings();
    assert.equal(initial.settings.extractLlmMode, 'follow-default');
    assert.equal(initial.catalog.groups.length, 2);
    assert.equal(initial.effectiveSelection.provider, 'openai');
    assert.equal(initial.effectiveSelection.model, 'gpt-5');

    // 2. Save custom host LLM selection and verify extraction routes to deepseek/deepseek-chat
    const saved = await ctrl.saveSettings({
      version: 1,
      extractLlmMode: 'custom',
      extractProvider: 'deepseek',
      extractModel: 'deepseek-chat',
      extractReasoningEffort: 'none',
      maxConceptsPerMessage: 5,
      strictDomainFilter: true,
    });
    assert.equal(saved.effectiveSelection.provider, 'deepseek');
    assert.equal(saved.effectiveSelection.model, 'deepseek-chat');

    const extracted = await ctrl.extractConceptsForReply({
      nodeId: 'unassigned',
      messageId: 'm-route-1',
      assistantReply: '牧场核心工艺是青贮发酵，注意在正文中原文出现、长度2~32。',
    });
    assert.equal(extracted.usedFallback, false);
    assert.deepEqual(streamCalls[0], {
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: 'none',
      maxTokens: 32768,
      temperature: 0.1,
    });

    // Reasoning effort "low" omits temperature and preserves high maxTokens ceiling
    await ctrl.saveSettings({
      version: 1,
      extractLlmMode: 'custom',
      extractProvider: 'deepseek',
      extractModel: 'deepseek-chat',
      extractReasoningEffort: 'low',
      maxConceptsPerMessage: 8,
      strictDomainFilter: true,
    });
    await ctrl.extractConceptsForReply({
      nodeId: 'unassigned',
      messageId: 'm-route-1b',
      assistantReply: '牧场核心工艺是青贮发酵。',
    });
    assert.deepEqual(streamCalls[1], {
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: 'low',
      maxTokens: 32768,
      temperature: undefined,
    });
    // Strict noun gatekeeper strips the noisy clause even if LLM returned it
    assert.deepEqual(
      extracted.concepts.map((c) => c.term),
      ['青贮发酵'],
    );

    // 3. Test helper works and reports provider/model + latency
    const testRes = await ctrl.testExtractLlm();
    assert.equal(testRes.ok, true);
    assert.equal(testRes.provider, 'deepseek');
    assert.equal(testRes.model, 'deepseek-chat');

    // 4. Offline mode skips host llm.stream completely
    await ctrl.saveSettings({
      version: 1,
      extractLlmMode: 'offline',
      maxConceptsPerMessage: 6,
      strictDomainFilter: true,
    });
    const callsBeforeOffline = streamCalls.length;
    const offlineOut = await ctrl.extractConceptsForReply({
      nodeId: 'unassigned',
      messageId: 'm-route-2',
      assistantReply: '在事件视界附近，霍金辐射揭示了黑洞蒸发机制。',
    });
    assert.equal(streamCalls.length, callsBeforeOffline);
    assert.equal(offlineOut.usedFallback, true);
    assert.ok(offlineOut.concepts.some((c) => c.term === '事件视界'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 3: ~/.dsh/cortex-cv/ directory auto-migrates legacy settings and shards concept cache per session', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-global-dir-'));
  const dataDir = path.join(tmpRoot, 'cortex-cv');
  const legacySettingsPath = path.join(tmpRoot, 'cortex-cv-settings.json');

  try {
    // 1. Legacy settings file auto-migrates into <dataDir>/settings.json and removes legacy file
    fs.writeFileSync(
      legacySettingsPath,
      JSON.stringify({
        version: 1,
        extractLlmMode: 'custom',
        extractProvider: 'deepseek-official',
        extractModel: 'deepseek-flash',
        extractReasoningEffort: 'low',
        maxConceptsPerMessage: 8,
        strictDomainFilter: true,
      }),
      'utf8',
    );
    const migrated = await loadCortexSettings(undefined, dataDir, legacySettingsPath);
    assert.equal(migrated.extractProvider, 'deepseek-official');
    assert.equal(migrated.extractModel, 'deepseek-flash');
    assert.equal(fs.existsSync(path.join(dataDir, 'settings.json')), true);
    assert.equal(fs.existsSync(legacySettingsPath), false);

    // 2. Concurrent writes to same session shard do not clobber each other
    await Promise.all([
      saveMessageConceptsToCache(
        'session-alpha',
        'msg-1',
        [{ term: '青贮发酵', reason: '厌氧发酵核心工艺' }],
        dataDir,
      ),
      saveMessageConceptsToCache(
        'session-alpha',
        'msg-2',
        [{ term: '反刍动物', reason: '粗饲料消化生理' }],
        dataDir,
      ),
      saveMessageConceptsToCache(
        'session-beta',
        'msg-9',
        [{ term: '霍金辐射', reason: '视界量子涨落' }],
        dataDir,
      ),
    ]);

    const alphaShard = await loadSessionConceptCache('session-alpha', dataDir);
    assert.deepEqual(alphaShard['msg-1']?.map((c) => c.term), ['青贮发酵']);
    assert.deepEqual(alphaShard['msg-2']?.map((c) => c.term), ['反刍动物']);
    assert.equal(fs.existsSync(resolveSessionConceptCachePath('session-alpha', dataDir)), true);

    // 3. Clearing a single session shard leaves other sessions intact
    const removedAlpha = await clearSessionConceptCache('session-alpha', dataDir);
    assert.equal(removedAlpha, true);
    assert.deepEqual(await loadSessionConceptCache('session-alpha', dataDir), {});
    const betaShard = await loadSessionConceptCache('session-beta', dataDir);
    assert.deepEqual(betaShard['msg-9']?.map((c) => c.term), ['霍金辐射']);

    // 4. Clearing all concept caches never touches settings.json
    const clearedAll = await clearAllConceptCaches(dataDir);
    assert.equal(clearedAll.clearedSessions, 1);
    assert.equal(clearedAll.clearedMessages, 1);
    assert.equal(fs.existsSync(path.join(dataDir, 'settings.json')), true);

    // 5. Host controller persists extracted concepts into shard and cleans shard on archiveSessions
    const adapter = new CordisDshHostAdapter({ get: () => undefined }, tmpRoot, { dataDir });
    const ctrl = createCortexHostController(adapter, { dataDir });
    await ctrl.saveSettings({
      version: 1,
      extractLlmMode: 'offline',
      maxConceptsPerMessage: 6,
      strictDomainFilter: true,
    });
    await ctrl.extractConceptsForReply({
      sessionId: 'session-gamma',
      nodeId: 'unassigned',
      messageId: 'msg-g1',
      assistantReply: '在事件视界附近，霍金辐射揭示了黑洞信息悖论。',
    });
    const gammaCached = await ctrl.getSessionCachedConcepts('session-gamma');
    assert.ok((gammaCached['msg-g1']?.length ?? 0) >= 2);

    await ctrl.archiveSessions(['session-gamma']);
    assert.deepEqual(await ctrl.getSessionCachedConcepts('session-gamma'), {});
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Stage 3: host implicitly injects sector, ancestor path, and sourceExcerpt domain anchor for CORTEX child sessions only', async () => {
  const tmpCortexWs = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cv-anchor-ws-'));
  const tmpPlainWs = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cv-plain-anchor-'));
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cv-anchor-global-'));
  try {
    const registeredContexts = [];
    const assembleListeners = [];
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'systemPrompt') {
          return {
            context(entry) {
              registeredContexts.push(entry);
              return () => {};
            },
          };
        }
        return undefined;
      },
      on(eventName, listener) {
        if (eventName === 'system-prompt/assemble') {
          assembleListeners.push(listener);
        }
        return () => {};
      },
    };

    const ctrl = applyHostPlugin(mockCtx, { workspaceRoot: tmpCortexWs, dataDir: tmpDataDir });
    assert.equal(registeredContexts.length, 1);
    assert.equal(registeredContexts[0].name, 'cortex-cv-origin-anchor');
    assert.equal(registeredContexts[0].interpolate, false);
    assert.equal(assembleListeners.length, 1);

    // Build botany lineage: 大型青贮牧场 -> 主根 -> 不定根 -> 定根 (with {{brace}} sanitization check)
    await ctrl.cortexifySession({
      sessionId: 'dsh-root-agri',
      rootTerm: '大型青贮牧场',
      title: '什么是大型青贮牧场？',
    });
    await ctrl.spawnChildNode({
      term: '主根',
      spawnKind: '点词分化',
      parentNodeId: '大型青贮牧场',
      childSessionId: 'dsh-child-zhugen',
      sourceExcerpt: '双子叶牧草通常具有发达的主根与侧根。',
    });
    await ctrl.spawnChildNode({
      term: '不定根',
      spawnKind: '点词分化',
      parentNodeId: '主根',
      childSessionId: 'dsh-child-budinggen',
      sourceExcerpt: '与主根相对，从茎、叶节间生出的根称为不定根。',
    });
    await ctrl.spawnChildNode({
      term: '定根',
      spawnKind: '点词分化',
      parentNodeId: '不定根',
      childSessionId: 'dsh-child-dinggen',
      sourceExcerpt: '植物学中由胚根发育而来的定根（含示例 {{raw_tag}}）与不定根相对。',
    });

    // 1. Synchronous systemPrompt.context provider returns full lineage + excerpt + anti-repo guardrail for child session
    const syncText = registeredContexts[0].text({
      session: { id: 'dsh-child-dinggen', header: { cwd: tmpCortexWs, origin: 'side' } },
    });
    assert.match(syncText, /定根/);
    assert.match(syncText, /大型青贮牧场 -> 主根 -> 不定根 -> 定根/);
    assert.match(syncText, /植物学中由胚根发育而来的定根/);
    assert.match(syncText, /AGENTS\.md/);
    assert.equal(syncText.includes('{{raw_tag}}'), false);

    // 2. Root session and non-CORTEX sessions receive empty string and zero injected context
    assert.equal(
      registeredContexts[0].text({
        session: { id: 'dsh-root-agri', header: { cwd: tmpCortexWs } },
      }),
      '',
    );
    const rootPres = await assembleListeners[0](
      { contexts: [{ name: 'cortex-cv-origin-anchor', text: '' }] },
      { session: { id: 'dsh-root-agri', header: { cwd: tmpCortexWs } } },
      async () => ({ contexts: [{ name: 'cortex-cv-origin-anchor', text: '' }] }),
    );
    assert.equal(rootPres.contexts.length, 0);

    // 3. Cold-start async system-prompt/assemble loads persisted graph.json on demand for child session
    const coldAssembleListeners = [];
    const coldCtx = {
      get: () => undefined,
      on(eventName, listener) {
        if (eventName === 'system-prompt/assemble') {
          coldAssembleListeners.push(listener);
        }
        return () => {};
      },
    };
    applyHostPlugin(coldCtx, { workspaceRoot: tmpPlainWs, dataDir: tmpDataDir });
    const coldPres = await coldAssembleListeners[0](
      { contexts: [] },
      { session: { id: 'dsh-child-dinggen', header: { cwd: tmpCortexWs, origin: 'side' } } },
      async () => ({ contexts: [] }),
    );
    assert.equal(coldPres.contexts.length, 1);
    assert.equal(coldPres.contexts[0].name, 'cortex-cv-origin-anchor');
    assert.equal(coldPres.contexts[0].interpolate, false);
    assert.match(coldPres.contexts[0].text, /大型青贮牧场 -> 主根 -> 不定根 -> 定根/);

    // 4. Unrelated workspace without graph.json is never polluted with .dsh-knowledge/
    const plainPres = await coldAssembleListeners[0](
      { contexts: [] },
      { session: { id: 'dsh-plain-sess', header: { cwd: tmpPlainWs } } },
      async () => ({ contexts: [] }),
    );
    assert.equal(plainPres.contexts.length, 0);
    assert.equal(await loadWorkspaceGraph(tmpPlainWs), null);
  } finally {
    fs.rmSync(tmpCortexWs, { recursive: true, force: true });
    fs.rmSync(tmpPlainWs, { recursive: true, force: true });
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});

test('Stage 3: global unified graph merges multi-workspace sectors, remaps colliding IDs, preserves all notes, and avoids resurrecting deleted sectors', async () => {
  const tmpWsA = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cv-ws-a-'));
  const tmpWsB = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cv-ws-b-'));
  const tmpGlobalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cv-global-'));
  try {
    const writeLegacyFixture = (wsDir, payload) => {
      const legacyDir = path.join(wsDir, '.dsh-knowledge');
      fs.mkdirSync(legacyDir, { recursive: true });
      fs.writeFileSync(path.join(legacyDir, 'graph.json'), JSON.stringify(payload, null, 2), 'utf8');
    };

    // Workspace A: C-01 大型青贮牧场 (with note + colliding edge id e-004 + colliding child term 能量)
    writeLegacyFixture(tmpWsA, {
      version: 1,
      workspaceId: 'DSHCortexCV',
      activeNodeId: '大型青贮牧场',
      clusters: {
        c1: {
          id: 'c1',
          idx: 1,
          code: 'C-01',
          shortName: '大型青贮牧场',
          enTag: 'TOPIC',
          slogan: 'TOPIC // 大型青贮牧场',
          rootId: '大型青贮牧场',
          collapsed: false,
          w: 460,
          h: 240,
        },
      },
      nodes: [
        {
          id: '大型青贮牧场',
          sessionId: 'session-root-a',
          code: 'N-01',
          cluster: 'c1',
          isRoot: true,
          parent: null,
          title: '大型青贮牧场的定义',
          lx: 204,
          ly: 112,
          relGX: 0,
          relGY: -50,
          userTurns: 2,
          pinned: false,
          folded: false,
          note: '现代牧业、优然牧业等万头奶牛场',
          createdAt: 1000,
          updatedAt: 2000,
        },
        {
          id: '能量',
          sessionId: 'session-child-a',
          code: 'N-02',
          cluster: 'c1',
          isRoot: false,
          parent: '大型青贮牧场',
          title: '牧草能量密度',
          lx: 204,
          ly: 234,
          relGX: 0,
          relGY: 20,
          userTurns: 1,
          pinned: false,
          folded: false,
          spawnKind: '点词分化',
          note: '青贮玉米消化能笔记',
          createdAt: 1100,
          updatedAt: 2100,
        },
      ],
      edges: [
        { id: 'e-004', from: '大型青贮牧场', to: '能量', label: '点词分化', cross: false },
      ],
    });

    // Workspace B: also C-01 热玛吉 (colliding cluster id c1, edge id e-004, child node id 能量, plus rich notes)
    writeLegacyFixture(tmpWsB, {
      version: 1,
      workspaceId: 'Downloads',
      activeNodeId: '热玛吉',
      clusters: {
        c1: {
          id: 'c1',
          idx: 1,
          code: 'C-01',
          shortName: '热玛吉',
          enTag: 'TOPIC',
          slogan: 'TOPIC // 热玛吉',
          rootId: '热玛吉',
          collapsed: false,
          w: 460,
          h: 180,
        },
      },
      nodes: [
        {
          id: '热玛吉',
          sessionId: 'session-root-b',
          code: 'N-01',
          cluster: 'c1',
          isRoot: true,
          parent: null,
          title: '热玛吉项目介绍',
          lx: 204,
          ly: 112,
          relGX: 0,
          relGY: -47,
          userTurns: 1,
          pinned: false,
          folded: false,
          note: '核心作用是紧致皮肤、改善松弛和淡化细纹。',
          createdAt: 3000,
          updatedAt: 4000,
        },
        {
          id: '能量',
          sessionId: 'session-child-b',
          code: 'N-02',
          cluster: 'c1',
          isRoot: false,
          parent: '热玛吉',
          title: '射频能量调谐',
          lx: 204,
          ly: 234,
          relGX: 0,
          relGY: 10,
          userTurns: 1,
          pinned: false,
          folded: false,
          spawnKind: '划词分化',
          sourceExcerpt: '五代在能量自动调谐方面更有优势',
          note: '射频能量自动调谐笔记',
          createdAt: 3100,
          updatedAt: 4100,
        },
      ],
      edges: [
        { id: 'e-004', from: '热玛吉', to: '能量', label: '划词分化', cross: false },
      ],
    });

    // 1. First global load via applyHostPlugin auto-migrates both workspaces via workspaceRegistry
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'workspaceRegistry') {
          return {
            list() {
              return [
                { id: 'ws-a', path: tmpWsA, title: 'DSHCortexCV' },
                { id: 'ws-b', path: tmpWsB, title: 'Downloads' },
              ];
            },
          };
        }
        return undefined;
      },
    };
    const ctrl = applyHostPlugin(mockCtx, { workspaceRoot: tmpWsA, dataDir: tmpGlobalDir });
    const snap = await ctrl.getSnapshot();

    assert.equal(snap.graph.workspaceId, 'global');
    const clusters = Object.values(snap.graph.clusters).sort((a, b) => a.idx - b.idx);
    assert.equal(clusters.length, 2);
    assert.equal(clusters[0].code, 'C-01');
    assert.equal(clusters[0].shortName, '大型青贮牧场');
    assert.equal(clusters[0].workspaceTitle, 'DSHCortexCV');
    assert.equal(clusters[1].code, 'C-02');
    assert.equal(clusters[1].shortName, '热玛吉');
    assert.equal(clusters[1].workspaceTitle, 'Downloads');

    // All 4 nodes, disambiguated colliding node id, both edges, and all 4 notes preserved
    assert.equal(snap.graph.nodes.length, 4);
    assert.equal(snap.graph.edges.length, 2);
    assert.equal(new Set(snap.graph.edges.map((e) => e.id)).size, 2);
    const nodeMap = new Map(snap.graph.nodes.map((n) => [n.sessionId, n]));
    assert.equal(nodeMap.get('session-root-a')?.note, '现代牧业、优然牧业等万头奶牛场');
    assert.equal(nodeMap.get('session-child-a')?.note, '青贮玉米消化能笔记');
    assert.equal(nodeMap.get('session-root-b')?.note, '核心作用是紧致皮肤、改善松弛和淡化细纹。');
    assert.equal(nodeMap.get('session-child-b')?.note, '射频能量自动调谐笔记');
    assert.equal(nodeMap.get('session-child-b')?.id, '能量·C-02');
    assert.equal(nodeMap.get('session-child-b')?.sourceExcerpt, '五代在能量自动调谐方面更有优势');

    // 2. Deleting a migrated sector & re-running migration must NOT resurrect the deleted sector
    await ctrl.deleteSector(clusters[1].id);
    const afterDelete = await loadGlobalGraph(tmpGlobalDir);
    assert.equal(Object.keys(afterDelete?.clusters ?? {}).length, 1);

    const remigrate = await migrateLegacyWorkspacesIntoGlobal(
      [
        { path: tmpWsA, title: 'DSHCortexCV' },
        { path: tmpWsB, title: 'Downloads' },
      ],
      tmpGlobalDir,
    );
    assert.equal(remigrate.migratedWorkspaceCount, 0);
    assert.equal(Object.keys(remigrate.graph?.clusters ?? {}).length, 1);
  } finally {
    fs.rmSync(tmpWsA, { recursive: true, force: true });
    fs.rmSync(tmpWsB, { recursive: true, force: true });
    fs.rmSync(tmpGlobalDir, { recursive: true, force: true });
  }
});
