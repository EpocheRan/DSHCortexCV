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
  createBlankWorkspace,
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

test('Stage 1: explicit cortexify, child badge count, root archive signal-lost, and sector deletion', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-lifecycle-'));
  try {
    const archivedIds = [];
    const forkedCalls = [];
    let forkSeq = 1;
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'sessionController') {
          return {
            async fork(req) {
              forkedCalls.push(req);
              return { sessionId: `dsh-child-sess-${forkSeq++}` };
            },
            async rename() {
              return { ok: true };
            },
          };
        }
        if (serviceName === 'workspaceRegistry') {
          return {
            async archiveSession(sid) {
              archivedIds.push(sid);
            },
          };
        }
        return undefined;
      },
    };

    const adapter = new CordisDshHostAdapter(mockCtx, tmpDir);
    const controller = createCortexHostController(adapter);

    // 1. Fresh DSH workspace starts blank (0 sectors); passive getSnapshot never auto-cortexifies
    const initSnap = await controller.getSnapshot({ sessionId: 'dsh-root-99', title: '普通会话' });
    assert.equal(initSnap.graph.nodes.length, 0);
    assert.equal(Object.keys(initSnap.graph.clusters).length, 0);

    // 2. Explicit cortexify creates C-01 with user-picked root term
    const ctxRes = await controller.cortexifySession({
      sessionId: 'dsh-root-99',
      rootTerm: '大型青贮牧场',
      title: '什么是大型青贮牧场？',
    });
    assert.equal(ctxRes.rootNodeId, '大型青贮牧场');
    assert.equal(ctxRes.snapshot.graph.nodes.length, 1);

    // 3. Spawning 2 children forks real DSH side sessions under root session
    const c1 = await controller.spawnChildNode({
      term: '青贮',
      spawnKind: '点词分化',
      parentNodeId: '大型青贮牧场',
    });
    const c2 = await controller.spawnChildNode({
      term: '万头牧场',
      spawnKind: '点词分化',
      parentNodeId: '大型青贮牧场',
    });
    assert.equal(c1.sessionId, 'dsh-child-sess-1');
    assert.equal(c2.sessionId, 'dsh-child-sess-2');
    assert.equal(forkedCalls.length, 2);
    assert.equal(forkedCalls[0].origin, 'side');
    assert.equal(forkedCalls[0].sessionId, 'dsh-root-99');

    // 3b. Re-spawning an existing term must reuse its exact sessionId without duplicating forks
    const c1Dup = await controller.spawnChildNode({
      term: '青贮',
      spawnKind: '点词分化',
      parentNodeId: '大型青贮牧场',
    });
    assert.equal(c1Dup.sessionId, 'dsh-child-sess-1');
    assert.equal(forkedCalls.length, 2);

    // 3c. markSessionTurnActive transitions 0T_PENDING child node to active 1T once a reply lands
    const turnStore = new CortexStore(c2.snapshot.graph, c2.snapshot.transcripts);
    assert.equal(turnStore.getNode('青贮')?.userTurns, 0);
    assert.equal(turnStore.markSessionTurnActive('dsh-child-sess-1'), true);
    assert.equal(turnStore.getNode('青贮')?.userTurns, 1);
    assert.equal(turnStore.markSessionTurnActive('dsh-child-sess-1'), false);

    // Verify root session badge info reports 2 child sessions
    const verifyStore = new CortexStore(c2.snapshot.graph, c2.snapshot.transcripts);
    assert.equal(verifyStore.isSessionCortexified('dsh-root-99'), true);
    assert.equal(verifyStore.isSessionCortexified('dsh-unregistered'), false);
    assert.equal(verifyStore.getRootSectorForSession('dsh-root-99')?.childCount, 2);

    // 4. Deleting/archiving root session in DSH archives all child sessions, keeps all nodes, marks signalLost
    const lost = await controller.handleExternalSessionArchived('dsh-root-99');
    assert.equal(lost.signalLostClusterId, ctxRes.clusterId);
    assert.deepEqual(lost.archivedChildSessionIds, ['dsh-child-sess-1', 'dsh-child-sess-2']);
    assert.deepEqual(archivedIds, ['dsh-child-sess-1', 'dsh-child-sess-2']);

    const afterLostSnap = await controller.getSnapshot();
    assert.equal(afterLostSnap.graph.nodes.length, 3);
    assert.equal(afterLostSnap.graph.clusters[ctxRes.clusterId]?.signalLost, true);

    // 5. Deleting sector removes sector & nodes cleanly and writes a rolling backup first
    const delRes = await controller.deleteSector(ctxRes.clusterId);
    assert.equal(delRes.deleted, true);
    assert.equal(delRes.snapshot.graph.nodes.length, 0);
    assert.equal(Object.keys(delRes.snapshot.graph.clusters).length, 0);
    const delBackupRaw = JSON.parse(
      await fs.readFile(path.join(tmpDir, '.dsh-knowledge', 'graph.backup.json'), 'utf8'),
    );
    assert.equal(delBackupRaw.nodes.length, 3);
    assert.ok(delBackupRaw.clusters[ctxRes.clusterId]);

    // Also verify createBlankWorkspace satisfies TypeBox schema
    const blank = createBlankWorkspace('blank-check');
    assertValidWorkspaceGraph(blank.graph);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 1: orphan side-child sweep archives stale CORTEX forks without touching live or standalone sessions', async () => {
  const tmpCortexWs = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-sweep-ws-'));
  const tmpUnrelatedWs = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-plain-ws-'));
  try {
    const archivedIds = [];
    const unarchivedIds = [];
    const workspaceEntity = {
      id: 'ws-1',
      path: tmpCortexWs,
      // Only unarchived sessions appear in sessionIds
      sessionIds: [
        'dsh-root-1',
        'dsh-live-child-1',
        'dsh-orphan-side-1',
        'dsh-orphan-side-2',
        'dsh-standalone-blank',
        'dsh-other-root',
        'dsh-other-side',
      ],
      getSessionHeaders() {
        return [
          { id: 'dsh-root-1' },
          { id: 'dsh-live-child-1', origin: 'side', parentSession: 'dsh-root-1' },
          { id: 'dsh-orphan-side-1', origin: 'side', parentSession: 'dsh-root-1' },
          { id: 'dsh-orphan-side-2', origin: 'side', parentSession: 'dsh-root-1' },
          // Already archived orphan (not in sessionIds) should be skipped
          { id: 'dsh-already-archived-side', origin: 'side', parentSession: 'dsh-root-1' },
          // Standalone blank session (no origin/parentSession) must NEVER be touched
          { id: 'dsh-standalone-blank' },
          // Non-CORTEX root + its side session must NEVER be touched
          { id: 'dsh-other-root' },
          { id: 'dsh-other-side', origin: 'side', parentSession: 'dsh-other-root' },
        ];
      },
    };
    const registry = {
      async resolveByPath(p) {
        if (p === tmpCortexWs) return workspaceEntity;
        return undefined;
      },
      list() {
        return [workspaceEntity, { id: 'ws-2', path: tmpUnrelatedWs, sessionIds: [] }];
      },
      async archiveSession(sid) {
        archivedIds.push(sid);
      },
      async unarchiveSession(sid) {
        unarchivedIds.push(sid);
      },
    };
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'workspaceRegistry') return registry;
        return undefined;
      },
    };

    const adapter = new CordisDshHostAdapter(mockCtx, tmpCortexWs);
    const controller = createCortexHostController(adapter);
    await controller.cortexifySession({
      sessionId: 'dsh-root-1',
      rootTerm: '大型青贮牧场',
    });
    await controller.spawnChildNode({
      term: '青贮',
      spawnKind: '点词分化',
      parentNodeId: '大型青贮牧场',
      childSessionId: 'dsh-live-child-1',
    });

    // Duplicate spawn with an extra client-forked childSessionId must immediately archive the unused fork
    const dupRes = await controller.spawnChildNode({
      term: '青贮',
      spawnKind: '点词分化',
      parentNodeId: '大型青贮牧场',
      childSessionId: 'dsh-unused-dup-fork',
    });
    assert.equal(dupRes.sessionId, 'dsh-live-child-1');
    assert.deepEqual(archivedIds, ['dsh-unused-dup-fork']);

    // Explicit sweep must unarchive live graph children and archive ONLY unarchived orphan side children
    archivedIds.length = 0;
    unarchivedIds.length = 0;
    const swept = await controller.sweepOrphanedChildSessions();
    assert.deepEqual(unarchivedIds, ['dsh-live-child-1']);
    assert.deepEqual(swept, ['dsh-orphan-side-1', 'dsh-orphan-side-2']);
    assert.deepEqual(archivedIds, ['dsh-orphan-side-1', 'dsh-orphan-side-2']);

    // Unrelated workspace without .dsh-knowledge/graph.json must never have one created
    const unrelatedGraph = await loadWorkspaceGraph(tmpUnrelatedWs);
    assert.equal(unrelatedGraph, null);

    // resetWorkspace must write a pre-reset graph.backup.json before clearing graph.json
    const resetSnap = await controller.resetWorkspace();
    assert.equal(resetSnap.graph.nodes.length, 0);
    assert.equal(Object.keys(resetSnap.graph.clusters).length, 0);
    const { graphBackupPath } = resolveKnowledgePaths(tmpCortexWs);
    const backupRaw = await fs.readFile(graphBackupPath, 'utf8');
    const backupGraph = assertValidWorkspaceGraph(JSON.parse(backupRaw));
    assert.equal(backupGraph.nodes.length, 2);
    assert.equal(Object.keys(backupGraph.clusters).length, 1);
  } finally {
    await fs.rm(tmpCortexWs, { recursive: true, force: true });
    await fs.rm(tmpUnrelatedWs, { recursive: true, force: true });
  }
});

test('Stage 1: checkSessionAlive detects archived sessions and reconciles offline-deleted root sectors to signalLost without unarchiving children', async () => {
  const tmpWs = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-dead-sess-'));
  try {
    const archivedSet = new Set();
    const unarchivedCalls = [];
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'workspaceRegistry') {
          return {
            archivedSessionIds: archivedSet,
            isSessionArchived(sid) {
              return archivedSet.has(sid);
            },
            async archiveSession(sid) {
              archivedSet.add(sid);
            },
            async unarchiveSession(sid) {
              unarchivedCalls.push(sid);
              archivedSet.delete(sid);
            },
          };
        }
        return undefined;
      },
    };

    const adapter = new CordisDshHostAdapter(mockCtx, tmpWs);
    const ctrl = createCortexHostController(adapter);
    await ctrl.cortexifySession({ sessionId: 'dsh-root-live', rootTerm: '热玛吉' });
    await ctrl.spawnChildNode({
      term: 'FLX',
      spawnKind: '点词分化',
      parentNodeId: '热玛吉',
      childSessionId: 'dsh-child-flx',
    });
    await ctrl.cortexifySession({ sessionId: 'dsh-root-dead', rootTerm: '黑洞' });
    await ctrl.spawnChildNode({
      term: '事件视界',
      spawnKind: '点词分化',
      parentNodeId: '黑洞',
      childSessionId: 'dsh-child-horizon',
    });

    // Simulate user deleting 黑洞 root + child and a single child (FLX) in DSH
    archivedSet.add('dsh-root-dead');
    archivedSet.add('dsh-child-horizon');
    archivedSet.add('dsh-child-flx');

    // 1. Live root returns alive=true; deleted child returns alive=false without marking live sector signalLost
    const liveRes = await ctrl.checkSessionAlive('dsh-root-live');
    assert.equal(liveRes.alive, true);
    const deadChildRes = await ctrl.checkSessionAlive('dsh-child-flx');
    assert.equal(deadChildRes.alive, false);
    assert.equal(deadChildRes.reason, 'archived');

    // 2. Cold controller load reconciles offline-deleted 黑洞 root -> signalLost=true and NEVER unarchives its child
    const coldCtrl = createCortexHostController(new CordisDshHostAdapter(mockCtx, tmpWs));
    const snap = await coldCtrl.getSnapshot();
    const deadCluster = Object.values(snap.graph.clusters).find((c) => c.shortName === '黑洞');
    const liveCluster = Object.values(snap.graph.clusters).find((c) => c.shortName === '热玛吉');
    assert.equal(deadCluster?.signalLost, true);
    assert.equal(liveCluster?.signalLost, undefined);
    assert.equal(unarchivedCalls.includes('dsh-child-horizon'), false);

    // 3. Checking archived root session directly also reports alive=false
    const deadRootRes = await coldCtrl.checkSessionAlive('dsh-root-dead');
    assert.equal(deadRootRes.alive, false);
    assert.equal(deadRootRes.reason, 'archived');
  } finally {
    await fs.rm(tmpWs, { recursive: true, force: true });
  }
});
