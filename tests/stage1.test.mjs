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
  loadGlobalGraph,
  loadWorkspaceGraph,
  resolveGlobalKnowledgePaths,
  resolveResponsiveTier,
  saveGlobalGraph,
} from '../dist/index.js';
import { formatSignalLostNotice } from '../dist/ui/session-probe.js';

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

test('Stage 1: atomic persistence to global dataDir graph.json with TypeBox validation', async () => {
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-s1-'));
  try {
    const { graph } = createSeedWorkspace('persist-ws');
    await saveGlobalGraph(graph, tmpDataDir);

    const { dirPath, graphPath } = resolveGlobalKnowledgePaths(tmpDataDir);
    const files = await fs.readdir(dirPath);
    assert.ok(files.includes('graph.json'));
    assert.ok(!files.some((f) => f.endsWith('.tmp')));

    const loaded = await loadGlobalGraph(tmpDataDir);
    assert.ok(loaded);
    assert.equal(loaded.workspaceId, 'persist-ws');
    assert.equal(loaded.nodes.length, graph.nodes.length);

    // Corrupt file must be rejected by runtime TypeBox validation
    await fs.writeFile(graphPath, JSON.stringify({ version: 1, bad: true }), 'utf8');
    await assert.rejects(() => loadGlobalGraph(tmpDataDir), /WorkspaceGraph contract violation/);
  } finally {
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('Stage 1: host adapter fallback & Cordis session hosting lifecycle never write workspace .dsh-knowledge', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-host-'));
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-host-data-'));
  try {
    const fallbackAdapter = new LocalFallbackHostAdapter(tmpDir, {
      persistToDisk: true,
      dataDir: tmpDataDir,
    });
    const controller = createCortexHostController(fallbackAdapter, { dataDir: tmpDataDir });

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
    const cordisAdapter = new CordisDshHostAdapter(mockCtx, tmpDir, { dataDir: tmpDataDir });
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

    // Neither fallback nor Cordis adapter may ever create .dsh-knowledge inside workspace
    await assert.rejects(() => fs.stat(path.join(tmpDir, '.dsh-knowledge')), { code: 'ENOENT' });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.rm(tmpDataDir, { recursive: true, force: true });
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
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-lifecycle-data-'));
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

    const adapter = new CordisDshHostAdapter(mockCtx, tmpDir, { dataDir: tmpDataDir });
    const controller = createCortexHostController(adapter, { dataDir: tmpDataDir });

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

    // 5. Deleting sector removes sector & nodes cleanly and writes a rolling backup in global dataDir only
    const delRes = await controller.deleteSector(ctxRes.clusterId);
    assert.equal(delRes.deleted, true);
    assert.equal(delRes.snapshot.graph.nodes.length, 0);
    assert.equal(Object.keys(delRes.snapshot.graph.clusters).length, 0);
    const { graphBackupPath: delBackupPath } = resolveGlobalKnowledgePaths(tmpDataDir);
    const delBackupRaw = JSON.parse(await fs.readFile(delBackupPath, 'utf8'));
    assert.equal(delBackupRaw.nodes.length, 3);
    assert.ok(delBackupRaw.clusters[ctxRes.clusterId]);
    await assert.rejects(() => fs.stat(path.join(tmpDir, '.dsh-knowledge')), { code: 'ENOENT' });

    // Also verify createBlankWorkspace satisfies TypeBox schema
    const blank = createBlankWorkspace('blank-check');
    assertValidWorkspaceGraph(blank.graph);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('Stage 1: orphan side-child sweep archives stale CORTEX forks without touching live or standalone sessions', async () => {
  const tmpCortexWs = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-sweep-ws-'));
  const tmpUnrelatedWs = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-plain-ws-'));
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-sweep-data-'));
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

    const adapter = new CordisDshHostAdapter(mockCtx, tmpCortexWs, { dataDir: tmpDataDir });
    const controller = createCortexHostController(adapter, { dataDir: tmpDataDir });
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

    // Neither workspace may ever have .dsh-knowledge created
    const unrelatedGraph = await loadWorkspaceGraph(tmpUnrelatedWs);
    assert.equal(unrelatedGraph, null);
    await assert.rejects(() => fs.stat(path.join(tmpCortexWs, '.dsh-knowledge')), { code: 'ENOENT' });
    await assert.rejects(() => fs.stat(path.join(tmpUnrelatedWs, '.dsh-knowledge')), { code: 'ENOENT' });

    // resetWorkspace must write a pre-reset graph.backup.json in global dataDir before clearing graph.json
    const resetSnap = await controller.resetWorkspace();
    assert.equal(resetSnap.graph.nodes.length, 0);
    assert.equal(Object.keys(resetSnap.graph.clusters).length, 0);
    const { graphBackupPath } = resolveGlobalKnowledgePaths(tmpDataDir);
    const backupRaw = await fs.readFile(graphBackupPath, 'utf8');
    const backupGraph = assertValidWorkspaceGraph(JSON.parse(backupRaw));
    assert.equal(backupGraph.nodes.length, 2);
    assert.equal(Object.keys(backupGraph.clusters).length, 1);
  } finally {
    await fs.rm(tmpCortexWs, { recursive: true, force: true });
    await fs.rm(tmpUnrelatedWs, { recursive: true, force: true });
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('Stage 1: checkSessionAlive restores a live sector child archived alone, reconciles offline-deleted roots to signalLost, and never unarchives dead-root children', async () => {
  const tmpWs = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-dead-sess-'));
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-dead-data-'));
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

    const adapter = new CordisDshHostAdapter(mockCtx, tmpWs, { dataDir: tmpDataDir });
    const ctrl = createCortexHostController(adapter, { dataDir: tmpDataDir });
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

    // 1. Live root returns alive=true; an individually archived child of a live root is restored instead of
    //    being reported as deleted, and the live sector stays signalLost=false.
    const liveRes = await ctrl.checkSessionAlive('dsh-root-live');
    assert.equal(liveRes.alive, true);
    const restoredChildRes = await ctrl.checkSessionAlive('dsh-child-flx');
    assert.equal(restoredChildRes.alive, true);
    assert.equal(restoredChildRes.sessionId, 'dsh-child-flx');
    assert.equal(archivedSet.has('dsh-child-flx'), false);
    assert.equal(unarchivedCalls.includes('dsh-child-flx'), true);

    // 2. Cold controller load reconciles offline-deleted 黑洞 root -> signalLost=true and NEVER unarchives its child
    const coldCtrl = createCortexHostController(
      new CordisDshHostAdapter(mockCtx, tmpWs, { dataDir: tmpDataDir }),
      { dataDir: tmpDataDir },
    );
    await coldCtrl.sweepOrphanedChildSessions();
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
    await assert.rejects(() => fs.stat(path.join(tmpWs, '.dsh-knowledge')), { code: 'ENOENT' });
  } finally {
    await fs.rm(tmpWs, { recursive: true, force: true });
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('Stage 1: DSH 0.4 createChildSession uses Host sessionController.forkSession with origin=side and parentSession instead of legacy fork', async () => {
  const tmpWs = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-fork04-ws-'));
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-fork04-data-'));
  try {
    const forkSessionCalls = [];
    let legacyForkCalled = false;
    const renamedCalls = [];
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'sessionController') {
          return {
            async forkSession(sessionId, planFn) {
              const plan = await planFn({ events: [{ seq: 0 }, { seq: 1 }] });
              forkSessionCalls.push({ sessionId, plan });
              return { sessionId: 'dsh-side-child-04' };
            },
            async fork() {
              legacyForkCalled = true;
              return { sessionId: 'dsh-leaked-ordinary-fork' };
            },
            async rename(req) {
              renamedCalls.push(req);
              return { ok: true };
            },
          };
        }
        return undefined;
      },
    };

    const adapter = new CordisDshHostAdapter(mockCtx, tmpWs, { dataDir: tmpDataDir });
    const ctrl = createCortexHostController(adapter, { dataDir: tmpDataDir });
    await ctrl.cortexifySession({ sessionId: 'dsh-root-04', rootTerm: 'CI 校验' });

    const spawned = await ctrl.spawnChildNode({
      term: '语义化版本',
      spawnKind: '点词分化',
      parentNodeId: 'CI 校验',
      sourceExcerpt: '遵循 SemVer 语义化版本规范',
    });

    assert.equal(spawned.sessionId, 'dsh-side-child-04');
    assert.equal(legacyForkCalled, false);
    assert.equal(forkSessionCalls.length, 1);
    assert.equal(forkSessionCalls[0].sessionId, 'dsh-root-04');
    assert.deepEqual(forkSessionCalls[0].plan, {
      cut: { kind: 'exact', seq: 0 },
      meta: { origin: 'side', parentSession: 'dsh-root-04' },
    });
    assert.deepEqual(renamedCalls, [{ sessionId: 'dsh-side-child-04', title: '语义化版本' }]);
  } finally {
    await fs.rm(tmpWs, { recursive: true, force: true });
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('Stage 1: startup migration re-forks legacy graph children as side conversations and remaps graph and transcripts', async () => {
  const tmpWs = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-legacy-side-ws-'));
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-legacy-side-data-'));
  try {
    const rootId = 'dsh-root-legacy';
    const legacyId = 'dsh-legacy-child';
    const healthyId = 'dsh-healthy-side';
    const migratedId = 'dsh-migrated-side-1';
    const archivedSet = new Set([legacyId]);
    const archivedCalls = [];
    const unarchivedCalls = [];
    const forkCalls = [];
    const renamedCalls = [];
    const workspaceEntity = {
      id: 'ws-legacy',
      path: tmpWs,
      getSessionHeaders() {
        return [
          { id: rootId },
          // Historical DSH 0.4 fork created before meta support: no origin/parentSession
          { id: legacyId },
          { id: healthyId, origin: 'side', parentSession: rootId },
        ];
      },
    };
    const registry = {
      archivedSessionIds: archivedSet,
      list() {
        return [workspaceEntity];
      },
      async resolveByPath(p) {
        return p === tmpWs ? workspaceEntity : undefined;
      },
      async archiveSession(sid, options) {
        archivedCalls.push({ sid, options });
        archivedSet.add(sid);
      },
      async unarchiveSession(sid) {
        unarchivedCalls.push(sid);
        archivedSet.delete(sid);
      },
    };
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'workspaceRegistry') return registry;
        if (serviceName === 'sessionController') {
          return {
            async forkSession(sessionId, planFn) {
              const plan = await planFn({
                events: [{ seq: 0 }, { seq: 1 }, { seq: 2 }],
                persistedEventCount: 3,
              });
              forkCalls.push({ sessionId, plan });
              return { sessionId: migratedId };
            },
            async rename(req) {
              renamedCalls.push(req);
              return { ok: true };
            },
          };
        }
        return undefined;
      },
    };

    const adapter = new CordisDshHostAdapter(mockCtx, tmpWs, { dataDir: tmpDataDir });
    const ctrl = createCortexHostController(adapter, { dataDir: tmpDataDir });
    await ctrl.cortexifySession({ sessionId: rootId, rootTerm: 'CI 校验' });
    const legacySpawn = await ctrl.spawnChildNode({
      term: '语义化版本',
      spawnKind: '点词分化',
      parentNodeId: 'CI 校验',
      childSessionId: legacyId,
    });
    const healthySpawn = await ctrl.spawnChildNode({
      term: '门禁',
      spawnKind: '点词分化',
      parentNodeId: 'CI 校验',
      childSessionId: healthyId,
    });
    // The user already archived the legacy child to hide it from the DSH session list.
    assert.equal(archivedSet.has(legacyId), true);

    const coldCtrl = createCortexHostController(
      new CordisDshHostAdapter(mockCtx, tmpWs, { dataDir: tmpDataDir }),
      { dataDir: tmpDataDir },
    );
    await coldCtrl.sweepOrphanedChildSessions();
    const snap = await coldCtrl.getSnapshot();

    // Only the legacy child was re-forked; the healthy side child was left untouched.
    assert.equal(forkCalls.length, 1);
    assert.equal(forkCalls[0].sessionId, legacyId);
    assert.deepEqual(forkCalls[0].plan.meta, { origin: 'side', parentSession: rootId });
    assert.equal(forkCalls[0].plan.cut.kind, 'latest-completed-turn');
    assert.equal(archivedSet.has(legacyId), true);
    assert.equal(archivedCalls.some((c) => c.sid === legacyId), true);
    assert.equal(unarchivedCalls.includes(legacyId), false);
    assert.equal(renamedCalls.length, 1);
    assert.equal(renamedCalls[0].sessionId, migratedId);
    assert.equal(renamedCalls[0].title, legacySpawn.nodeId);

    const legacyNode = snap.graph.nodes.find((n) => n.id === legacySpawn.nodeId);
    const healthyNode = snap.graph.nodes.find((n) => n.id === healthySpawn.nodeId);
    assert.equal(legacyNode?.sessionId, migratedId);
    assert.equal(healthyNode?.sessionId, healthyId);
    // Transcript cache follows the remapped node; legacy id is gone.
    assert.equal(snap.transcripts[legacyId], undefined);
    assert.equal(snap.transcripts[migratedId]?.sessionId, migratedId);
    assert.equal(snap.transcripts[migratedId]?.messages.length > 0, true);

    // A stale click carrying the old id resolves to the migrated session.
    const resolved = await coldCtrl.checkSessionAlive(legacyId);
    assert.equal(resolved.alive, true);
    assert.equal(resolved.sessionId, migratedId);
    assert.ok(resolved.snapshot);
    assert.equal(
      resolved.snapshot.graph.nodes.find((n) => n.id === legacySpawn.nodeId)?.sessionId,
      migratedId,
    );
    const healthyRes = await coldCtrl.checkSessionAlive(healthyId);
    assert.equal(healthyRes.alive, true);
    assert.equal(healthyRes.sessionId, healthyId);
  } finally {
    await fs.rm(tmpWs, { recursive: true, force: true });
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('Stage 1: legacy child migration unarchives an archived source when direct fork fails and re-archives it after success', async () => {
  const tmpWs = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-legacy-retry-ws-'));
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-legacy-retry-data-'));
  try {
    const rootId = 'dsh-root-retry';
    const legacyId = 'dsh-legacy-archived';
    const migratedId = 'dsh-migrated-retry';
    const archivedSet = new Set([legacyId]);
    const unarchivedCalls = [];
    const forkAttempts = [];
    const workspaceEntity = {
      id: 'ws-retry',
      path: tmpWs,
      getSessionHeaders() {
        return [{ id: rootId }, { id: legacyId }];
      },
    };
    const registry = {
      archivedSessionIds: archivedSet,
      list() {
        return [workspaceEntity];
      },
      async archiveSession(sid) {
        archivedSet.add(sid);
      },
      async unarchiveSession(sid) {
        unarchivedCalls.push(sid);
        archivedSet.delete(sid);
      },
    };
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'workspaceRegistry') return registry;
        if (serviceName === 'sessionController') {
          return {
            async forkSession(sessionId, planFn) {
              // Simulate a DSH build that refuses to fork a still-archived source.
              forkAttempts.push({ sessionId, archived: archivedSet.has(sessionId) });
              if (archivedSet.has(sessionId)) throw new Error('source is archived');
              const plan = await planFn({ events: [{ seq: 0 }, { seq: 1 }], persistedEventCount: 2 });
              assert.deepEqual(plan.meta, { origin: 'side', parentSession: rootId });
              return { sessionId: migratedId };
            },
          };
        }
        return undefined;
      },
    };
    const adapter = new CordisDshHostAdapter(mockCtx, tmpWs, { dataDir: tmpDataDir });
    const ensured = await adapter.ensureSideChildSession({
      sessionId: legacyId,
      rootSessionId: rootId,
      title: '语义化版本',
    });
    assert.equal(ensured.migrated, true);
    assert.equal(ensured.healthy, true);
    assert.equal(ensured.sessionId, migratedId);
    assert.deepEqual(forkAttempts, [
      { sessionId: legacyId, archived: true },
      { sessionId: legacyId, archived: false },
    ]);
    assert.deepEqual(unarchivedCalls, [legacyId]);
    // The legacy conversation is retired again after the side fork succeeds.
    assert.equal(archivedSet.has(legacyId), true);
  } finally {
    await fs.rm(tmpWs, { recursive: true, force: true });
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('Stage 1: signal-lost notices distinguish archived sessions from deleted ones', () => {
  assert.match(formatSignalLostNotice('语义化版本', 'archived'), /原会话已归档，无法跳转/);
  assert.doesNotMatch(formatSignalLostNotice('语义化版本', 'archived'), /原会话已删除/);
  assert.match(formatSignalLostNotice('语义化版本', 'missing'), /原会话已删除，无法跳转/);
  assert.match(formatSignalLostNotice('语义化版本'), /原会话已归档或删除，无法跳转/);
  assert.match(formatSignalLostNotice('语义化版本'), /【语义化版本】保留只读检视与笔记/);
});
