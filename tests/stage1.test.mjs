import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  CordisDshHostAdapter,
  CortexStore,
  LocalFallbackHostAdapter,
  assertValidHostGraphSnapshot,
  assertValidWorkspaceGraph,
  buildWaferBank,
  clampLeftPaneWidth,
  clampRightPaneWidth,
  createCortexHostController,
  createEmptyWorkspace,
  createSeedWorkspace,
  extractKnowledgeNodeName,
  isEphemeralNode,
  loadWorkspaceGraph,
  resolveKnowledgePaths,
  resolveResponsiveTier,
  saveWorkspaceGraph,
} from '../dist/index.js';

test('Stage 1: seed workspace satisfies WorkspaceGraph TypeBox contract & ORIGIN convergence', () => {
  const { graph, transcripts } = createSeedWorkspace('test-ws');
  const validated = assertValidWorkspaceGraph(graph);
  assert.equal(Object.keys(validated.clusters).length, 32);
  assert.ok(validated.nodes.length >= 65);

  const store = new CortexStore(validated, transcripts);
  const roots = store.getRootNodes();
  assert.equal(roots.length, 32);
  assert.ok(roots.every((n) => n.isRoot));

  const filtered = store.getRootNodes('C-07');
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.id, '全息原理');
});

test('Stage 1: responsive tier & fluid splitter spine snap rules', () => {
  assert.equal(resolveResponsiveTier(48), 'spine');
  assert.equal(resolveResponsiveTier(164), 'spine');
  assert.equal(resolveResponsiveTier(165), 'xs');
  assert.equal(resolveResponsiveTier(299), 'xs');
  assert.equal(resolveResponsiveTier(300), 'sm');
  assert.equal(resolveResponsiveTier(419), 'sm');
  assert.equal(resolveResponsiveTier(420), 'md');
  assert.equal(resolveResponsiveTier(619), 'md');
  assert.equal(resolveResponsiveTier(620), 'xl');

  assert.equal(clampRightPaneWidth(149), 48);
  assert.equal(clampRightPaneWidth(150), 225);
  assert.equal(clampRightPaneWidth(496), 496);
  assert.equal(clampRightPaneWidth(999), 860);

  assert.equal(clampLeftPaneWidth(100), 176);
  assert.equal(clampLeftPaneWidth(238), 238);
  assert.equal(clampLeftPaneWidth(500), 360);
});

test('Stage 1: atomic persistence to .dsh-knowledge/graph.json with TypeBox validation', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-s1-'));
  try {
    const { graph } = createSeedWorkspace('persist-ws');
    await saveWorkspaceGraph(tmpDir, graph);

    const { dirPath, graphPath } = resolveKnowledgePaths(tmpDir);
    const files = await fs.readdir(dirPath);
    assert.ok(files.includes('graph.json'));
    assert.ok(!files.some((f) => f.endsWith('.tmp')));

    const loaded = await loadWorkspaceGraph(tmpDir);
    assert.ok(loaded);
    assert.equal(loaded.workspaceId, 'persist-ws');
    assert.equal(loaded.nodes.length, graph.nodes.length);

    // Corrupt file must be rejected by runtime TypeBox validation
    await fs.writeFile(graphPath, JSON.stringify({ version: 1, bad: true }), 'utf8');
    await assert.rejects(() => loadWorkspaceGraph(tmpDir), /WorkspaceGraph contract violation/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 1: host adapter fallback & Cordis session hosting lifecycle', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-host-'));
  try {
    const fallbackAdapter = new LocalFallbackHostAdapter(tmpDir);
    const controller = createCortexHostController(fallbackAdapter);

    const snap = assertValidHostGraphSnapshot(await controller.getSnapshot());
    assert.equal(snap.hostCapabilities.nativeSessionApi, false);

    const spawned = await controller.spawnChildNode({
      term: '事件视界',
      spawnKind: '点词分化',
      sourceExcerpt: '逃逸速度恰好等于光速的因果单向界面',
    });
    assert.equal(spawned.nodeId, '事件视界');
    assert.equal(spawned.anchor.rendered.id, 'cortex.origin-anchor');

    const spawnedNode = spawned.snapshot.graph.nodes.find((n) => n.id === '事件视界');
    assert.ok(spawnedNode);
    assert.equal(isEphemeralNode(spawnedNode, spawned.snapshot.graph.nodes), true);

    // Cordis adapter delegates session create/select when host exposes sessions service
    const createdTitles = [];
    const selectedIds = [];
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'sessions') {
          return {
            create(opts) {
              createdTitles.push(opts.title);
              return { id: 'dsh-native-sess-42' };
            },
            select(id) {
              selectedIds.push(id);
            },
          };
        }
        return undefined;
      },
    };
    const cordisAdapter = new CordisDshHostAdapter(mockCtx, tmpDir);
    assert.equal(cordisAdapter.capabilities.nativeSessionApi, true);
    const created = await cordisAdapter.createChildSession({
      parentSessionId: 'sess-c1-root',
      title: '史瓦西半径',
      anchorSystem: 'sys',
      anchorUser: 'usr',
    });
    assert.equal(created.sessionId, 'dsh-native-sess-42');
    await cordisAdapter.switchSession(created.sessionId);
    assert.deepEqual(createdTitles, ['史瓦西半径']);
    assert.deepEqual(selectedIds, ['dsh-native-sess-42']);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 1: 8x8 wafer bank mapping highlights current sector and cross-sector partners', () => {
  const { graph } = createSeedWorkspace('wafer-ws');
  const bank = buildWaferBank(Object.values(graph.clusters), 'c1', graph.nodes, graph.edges);
  assert.equal(bank.bankIndex, 0);
  assert.equal(bank.slots.length, 64);

  const c1Slot = bank.slots.find((s) => s.cluster?.id === 'c1');
  const c7Slot = bank.slots.find((s) => s.cluster?.id === 'c7');
  assert.equal(c1Slot?.isCurrent, true);
  assert.equal(c7Slot?.isBridgePartner, true);
});

test('Stage 1: knowledge node naming strips question fillers & upgrades generic placeholder ORIGIN', () => {
  assert.equal(extractKnowledgeNodeName('什么是大型青贮牧场？'), '大型青贮牧场');
  assert.equal(extractKnowledgeNodeName('大型青贮牧场的定义和含义'), '大型青贮牧场');
  assert.equal(extractKnowledgeNodeName('大型青贮牧场的含义与特点'), '大型青贮牧场');
  assert.equal(extractKnowledgeNodeName('大型青贮牧场简介'), '大型青贮牧场');
  assert.equal(extractKnowledgeNodeName('解释一下量子纠缠的原理'), '量子纠缠');
  assert.equal(extractKnowledgeNodeName('请问“全息原理”是什么？'), '全息原理');

  const empty = createEmptyWorkspace('clean-ws');
  const store = new CortexStore(empty.graph, empty.transcripts);
  assert.equal(store.getActiveNode().id, '待探索主题');

  store.bindOrCreateSessionOrigin('dsh-sess-1', '大型青贮牧场的定义和含义');
  assert.equal(store.getActiveNode().id, '大型青贮牧场');
  assert.equal(store.getCluster('c1')?.rootId, '大型青贮牧场');
});
