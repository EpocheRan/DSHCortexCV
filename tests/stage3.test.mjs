import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ConceptBranchController,
  CortexStore,
  TREE_LEVEL_H,
  TREE_SLOT_W,
  computeTidyClusterLayout,
  createEmptyWorkspace,
  createSeedWorkspace,
  renderHighlightedTextHtml,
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
