import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  CORTEX_STYLES,
  CortexStore,
  LocalFallbackHostAdapter,
  assertValidInferredEdgeRelations,
  createBlankWorkspace,
  createCortexHostController,
  createSeedWorkspace,
  getPromptById,
  inferEdgeRelations,
  loadGlobalGraph,
  renderPhysicalCVEdgeSvg,
  renderPrompt,
  sanitizeEdgeLabel,
  validatePromptDefinition,
} from '../dist/index.js';

test('Feature 1: sanitizeEdgeLabel, store.updateEdgeLabel & interactive SVG edge label markup', () => {
  assert.equal(sanitizeEdgeLabel('  /核心原理  '), '核心原理');
  assert.equal(sanitizeEdgeLabel('///技术演进\n'), '技术演进');
  assert.equal(sanitizeEdgeLabel('   ///  '), '');
  assert.equal(sanitizeEdgeLabel(''), '');

  const { graph, transcripts } = createSeedWorkspace('edge-edit-ws');
  const store = new CortexStore(graph, transcripts);
  const firstEdge = store.getGraph().edges[0];
  assert.ok(firstEdge);

  const events = [];
  store.subscribe((ev) => events.push(ev));

  // Empty or slash-only label must be rejected without mutating or emitting
  const prevLabel = firstEdge.label;
  assert.equal(store.updateEdgeLabel(firstEdge.id, '   '), null);
  assert.equal(store.updateEdgeLabel(firstEdge.id, '///'), null);
  assert.equal(store.updateEdgeLabel('missing-edge-id', '核心机制'), null);
  assert.equal(store.getEdge(firstEdge.id)?.label, prevLabel);
  assert.equal(events.length, 0);

  // Valid update trims whitespace & strips leading slash and emits preserveCamera edge event
  const updated = store.updateEdgeLabel(firstEdge.id, '  /核心机制 ');
  assert.ok(updated);
  assert.equal(updated.label, '核心机制');
  assert.equal(events.length, 1);
  assert.equal(events[0]?.kind, 'edge');
  assert.equal(events[0]?.preserveCamera, true);

  // SVG renders clickable edge-label-hit group with single leading slash and tooltip
  const fromNode = store.getNode(updated.from);
  const toNode = store.getNode(updated.to);
  assert.ok(fromNode && toNode);
  const svg = renderPhysicalCVEdgeSvg(updated, fromNode, toNode, fromNode.id, false, 'full');
  assert.ok(svg.includes('class="edge-label-hit"'));
  assert.ok(svg.includes('data-interactive="edge-label"'));
  assert.ok(svg.includes(`data-edge-id="${updated.id}"`));
  assert.ok(svg.includes('>/核心机制</text>'));
  assert.ok(!svg.includes('> //'));
  assert.ok(!svg.includes('>\/\/核心机制'));
});

test('Feature 2: manual node creation via store & host spawnChildNode with custom/default edge label', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-manual-node-'));
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-manual-data-'));
  try {
    const adapter = new LocalFallbackHostAdapter(tmpDir, {
      persistToDisk: true,
      dataDir: tmpDataDir,
    });
    const controller = createCortexHostController(adapter, { dataDir: tmpDataDir });

    const snap0 = await controller.getSnapshot();
    const rootNode = snap0.graph.nodes[0];
    assert.ok(rootNode);

    // 1. Manual spawn with explicit relation label
    const res1 = await controller.spawnChildNode({
      term: '双极射频',
      spawnKind: 'manual',
      edgeLabel: ' /技术对比 ',
      parentNodeId: rootNode.id,
    });
    assert.equal(res1.nodeId, '双极射频');
    const node1 = res1.snapshot.graph.nodes.find((n) => n.id === '双极射频');
    assert.ok(node1);
    assert.equal(node1.spawnKind, 'manual');
    assert.equal(node1.parent, rootNode.id);
    const edge1 = res1.snapshot.graph.edges.find(
      (e) => e.from === rootNode.id && e.to === '双极射频',
    );
    assert.ok(edge1);
    assert.equal(edge1.label, '技术对比');

    // 2. Manual spawn without explicit edgeLabel defaults to '手动新增' (not 'manual')
    const res2 = await controller.spawnChildNode({
      term: '单极射频',
      spawnKind: 'manual',
      parentNodeId: rootNode.id,
    });
    const edge2 = res2.snapshot.graph.edges.find(
      (e) => e.from === rootNode.id && e.to === '单极射频',
    );
    assert.ok(edge2);
    assert.equal(edge2.label, '手动新增');

    // Verify persisted to graph.json
    const persisted = await loadGlobalGraph(tmpDataDir);
    assert.ok(persisted);
    assert.ok(persisted.nodes.some((n) => n.id === '双极射频' && n.spawnKind === 'manual'));
    assert.ok(persisted.edges.some((e) => e.to === '双极射频' && e.label === '技术对比'));
    assert.ok(persisted.edges.some((e) => e.to === '单极射频' && e.label === '手动新增'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('Feature 3: prompt registration, TypeBox contract, inferEdgeRelations pipeline & host batch update', async () => {
  // 1. Registered prompt passes TypeBox + variable parity + renderPrompt
  const def = getPromptById('cortex.edge-relation-infer');
  const validDef = validatePromptDefinition(def);
  assert.equal(validDef.ok, true);
  assert.equal(def.modelTier, 'fast');
  assert.equal(def.outputContract, 'json');
  assert.equal(def.specRef, 'openspec/specs/cortex-cv/spec.md');

  const rendered = renderPrompt(def, {
    sectorSlogan: 'TOPIC // 热玛吉',
    nodesContext: '- [热玛吉] 热玛吉\n- [高能单极射频] 高能单极射频',
    edgesList: '- edgeId=e-001 | 热玛吉 -> 高能单极射频 | 当前标签=点词分化',
  });
  assert.equal(rendered.id, 'cortex.edge-relation-infer');
  assert.ok(rendered.user.includes('热玛吉'));

  // 2. TypeBox contract validation
  const okList = assertValidInferredEdgeRelations([
    { edgeId: 'e-001', label: '核心原理' },
    { edgeId: 'e-002', label: '技术演进' },
  ]);
  assert.equal(okList.length, 2);
  assert.throws(
    () => assertValidInferredEdgeRelations([{ edgeId: '', label: '核心原理' }]),
    /InferredEdgeRelationList contract violation/,
  );
  assert.throws(
    () => assertValidInferredEdgeRelations([{ edgeId: 'e-001', label: '核心原理', extra: 1 }]),
    /InferredEdgeRelationList contract violation/,
  );

  // 3. Pipeline with mocked LLM parses JSON, strips leading '/', ignores unknown edgeId
  const llmOut = await inferEdgeRelations(
    {
      sectorSlogan: 'TOPIC // 热玛吉',
      nodes: [
        { id: '热玛吉', title: '热玛吉', note: '核心作用是紧致皮肤' },
        { id: '高能单极射频', title: '高能单极射频' },
        { id: 'FLX', title: 'FLX' },
      ],
      edges: [
        { edgeId: 'e-1', from: '热玛吉', to: '高能单极射频', currentLabel: '点词分化' },
        { edgeId: 'e-2', from: '热玛吉', to: 'FLX', currentLabel: '划词分化' },
      ],
    },
    async () =>
      '```json\n[{"edgeId":"e-1","label":"/核心原理"},{"edgeId":"e-2","label":"第五代机型"},{"edgeId":"e-unknown","label":"忽略"}]\n```',
  );
  assert.equal(llmOut.usedFallback, false);
  assert.deepEqual(llmOut.relations, [
    { edgeId: 'e-1', label: '核心原理' },
    { edgeId: 'e-2', label: '第五代机型' },
  ]);

  // 4. Offline deterministic fallback replaces operational labels cleanly
  const offlineOut = await inferEdgeRelations({
    sectorSlogan: 'TOPIC // 热玛吉',
    nodes: [
      { id: '热玛吉', title: '热玛吉' },
      { id: '高能单极射频', title: '高能单极射频' },
      { id: 'FLX', title: 'FLX' },
      { id: '优玛吉', title: '优玛吉' },
    ],
    edges: [
      { edgeId: 'e-1', from: '热玛吉', to: '高能单极射频', currentLabel: '点词分化' },
      { edgeId: 'e-2', from: '热玛吉', to: 'FLX', currentLabel: '划词分化' },
      { edgeId: 'e-3', from: '热玛吉', to: '优玛吉', currentLabel: '手动连线' },
    ],
  });
  assert.equal(offlineOut.usedFallback, true);
  assert.equal(offlineOut.relations.find((r) => r.edgeId === 'e-1')?.label, '核心原理');
  assert.equal(offlineOut.relations.find((r) => r.edgeId === 'e-2')?.label, '技术演进');
  assert.equal(offlineOut.relations.find((r) => r.edgeId === 'e-3')?.label, '竞品对比');

  // 5. Host controller inferClusterEdgeRelations updates edges, persists to disk, and guards empty/signalLost
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-infer-host-'));
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-infer-data-'));
  try {
    const adapter = new LocalFallbackHostAdapter(tmpDir, {
      persistToDisk: true,
      dataDir: tmpDataDir,
    });
    const controller = createCortexHostController(adapter, { dataDir: tmpDataDir });
    const blank = createBlankWorkspace('infer-ws');
    const store = new CortexStore(blank.graph, blank.transcripts);
    const { cluster, rootNode } = store.cortexifySession('sess-root-1', '热玛吉', '热玛吉');
    store.spawnOrTeleport({ term: '高能单极射频', spawnKind: '点词分化', parentNodeId: rootNode.id });
    store.spawnOrTeleport({ term: 'FLX', spawnKind: '划词分化', parentNodeId: rootNode.id });
    await controller.saveSnapshot(store.getGraphSnapshot(), store.getSnapshot().transcripts);

    const inferRes = await controller.inferClusterEdgeRelations({ clusterId: cluster.id });
    assert.equal(inferRes.totalEdges, 2);
    assert.equal(inferRes.updatedCount, 2);
    assert.equal(inferRes.usedFallback, true);

    const persisted = await loadGlobalGraph(tmpDataDir);
    assert.ok(persisted);
    assert.equal(
      persisted.edges.find((e) => e.to === '高能单极射频')?.label,
      '核心原理',
    );
    assert.equal(
      persisted.edges.find((e) => e.to === 'FLX')?.label,
      '技术演进',
    );

    // Signal-lost sector returns cleanly with 0 updates
    const lostGraph = store.getGraphSnapshot();
    lostGraph.clusters[cluster.id].signalLost = true;
    await controller.saveGraphOnly(lostGraph);
    const lostRes = await controller.inferClusterEdgeRelations({ clusterId: cluster.id });
    assert.equal(lostRes.updatedCount, 0);
    assert.equal(lostRes.totalEdges, 0);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('Local Visor header: removes optimize-topo button and renames infer-relations to 关系透视 with nowrap styles', async () => {
  const localVisorSrc = await fs.readFile(
    path.resolve(process.cwd(), 'src/ui/local-visor.ts'),
    'utf8',
  );
  assert.equal(localVisorSrc.includes('data-act="optimize-topo"'), false);
  assert.equal(localVisorSrc.includes('>理线<'), false);
  assert.equal(localVisorSrc.includes('>识关系<'), false);
  assert.equal(localVisorSrc.includes("'识关系'"), false);
  assert.ok(localVisorSrc.includes('data-act="infer-relations"'));
  assert.ok(localVisorSrc.includes('>关系透视</button>'));
  assert.ok(localVisorSrc.includes("this.inferringRelations ? '透视中…' : '关系透视'"));

  assert.ok(CORTEX_STYLES.includes('.meh-actions { display: flex; align-items: stretch; flex-shrink: 0;'));
  assert.ok(CORTEX_STYLES.includes('white-space: nowrap; flex-shrink: 0;'));
  assert.ok(CORTEX_STYLES.includes('.meh-btn.k-infer { color: var(--ch-bio); letter-spacing: 0.02em; }'));
  assert.ok(CORTEX_STYLES.includes('.dsh-right[data-tier="sm"] .meh-btn.k-infer { letter-spacing: 0; }'));
  assert.ok(CORTEX_STYLES.includes('.dsh-right[data-tier="xs"] .meh-btn.k-infer { letter-spacing: 0; }'));
});

test('Local Visor header: vertically centers .meh-telemetry alongside stacked slogan and channel key', async () => {
  const localVisorSrc = await fs.readFile(
    path.resolve(process.cwd(), 'src/ui/local-visor.ts'),
    'utf8',
  );
  assert.equal(localVisorSrc.includes('meh-row-top'), false);
  assert.equal(CORTEX_STYLES.includes('.meh-row-top'), false);

  const manifestoMatch = localVisorSrc.match(
    /<div class="meh-manifesto">([\s\S]*?)<\/div>\s*<div class="meh-actions mono">/,
  );
  assert.ok(manifestoMatch, 'expected .meh-manifesto block before .meh-actions');
  const manifestoHtml = manifestoMatch[1];
  assert.ok(manifestoHtml.includes('<div class="meh-manifesto-main">'));
  assert.ok(manifestoHtml.includes('<span class="meh-slogan disp">'));
  assert.ok(manifestoHtml.includes('<div class="cv-channel-key mono">'));
  assert.ok(
    manifestoHtml.indexOf('<div class="cv-channel-key mono">')
      < manifestoHtml.indexOf('<span class="meh-telemetry mono"></span>'),
    'expected .meh-telemetry to be a direct right-side sibling after .meh-manifesto-main',
  );

  assert.ok(
    CORTEX_STYLES.includes(
      '.meh-manifesto {\n  padding: 5px 10px; display: flex; align-items: center;\n  justify-content: space-between; min-width: 0; gap: 10px;\n}',
    ),
  );
  assert.ok(
    CORTEX_STYLES.includes(
      '.meh-manifesto-main {\n  flex: 1; min-width: 0; display: flex; flex-direction: column;\n  justify-content: center; gap: 3px;\n}',
    ),
  );
  assert.ok(
    CORTEX_STYLES.includes(
      '.meh-telemetry {\n  font-size: 8px; line-height: 1; color: var(--cv-ink-sec);\n  white-space: nowrap; flex-shrink: 0; display: inline-flex; align-items: center;\n}',
    ),
  );
  assert.ok(CORTEX_STYLES.includes('.dsh-right[data-tier="sm"] .meh-telemetry { display: none; }'));
  assert.ok(CORTEX_STYLES.includes('.dsh-right[data-tier="xs"] .meh-manifesto { display: none; }'));
});
