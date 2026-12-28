import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  COLLAPSED_CLUSTER_H,
  COLLAPSED_CLUSTER_W,
  COMPOSER_COMPACT_ENTER_PX,
  COMPOSER_COMPACT_EXIT_PX,
  CortexStore,
  HOT_FRAME_INTERVAL_MS,
  IDLE_FRAME_INTERVAL_MS,
  LocalFallbackHostAdapter,
  MACRO_NODE_H,
  MACRO_NODE_W,
  SidebarWidthSyncController,
  computeAutoFitCamera,
  computeEdgePhotonSpec,
  computeFractalLOD,
  computeGlobalLayoutTargets,
  computeMacroClusterGeometry,
  computeOpticFrameIntervalMs,
  computeZ1SilhouetteRects,
  createCortexHostController,
  createSeedWorkspace,
  findComposerMeasureTarget,
  isHostManagedRightbar,
  isMacroBeaconMode,
  observeComposerCompact,
  renderPhysicalCVEdgeSvg,
  renderPhysicalCVNodeSvg,
  resolveComposerCompactState,
} from '../dist/index.js';

function assertZeroOverlap(clusters, targets) {
  const boxes = clusters.map((cl) => {
    const pos = targets.get(cl.id);
    assert.ok(pos, `Missing layout target for cluster ${cl.id}`);
    const w = cl.collapsed ? COLLAPSED_CLUSTER_W : cl.w;
    const h = cl.collapsed ? COLLAPSED_CLUSTER_H : cl.h + 24;
    return {
      id: cl.id,
      x0: pos.tx - w * 0.5,
      x1: pos.tx + w * 0.5,
      y0: pos.ty - h * 0.5,
      y1: pos.ty + h * 0.5,
    };
  });

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapX = a.x0 < b.x1 + 50 && a.x1 + 50 > b.x0;
      const overlapY = a.y0 < b.y1 + 50 && a.y1 + 50 > b.y0;
      assert.ok(
        !(overlapX && overlapY),
        `Clusters ${a.id} and ${b.id} violate zero-overlap safety margin`,
      );
    }
  }
}

test('Stage 4: 6-column elastic matrix guarantees strict 0 overlap across collapsed, mixed, and full-expanded states', () => {
  const { graph } = createSeedWorkspace('stage4-matrix-ws');
  const clusters = Object.values(graph.clusters);

  // 1. All collapsed
  clusters.forEach((c) => {
    c.collapsed = true;
  });
  assertZeroOverlap(
    clusters,
    computeGlobalLayoutTargets(clusters, graph.nodes, graph.edges, 'matrix'),
  );

  // 2. Mixed (c1, c7, c17 expanded)
  graph.clusters.c1.collapsed = false;
  graph.clusters.c7.collapsed = false;
  graph.clusters.c17.collapsed = false;
  assertZeroOverlap(
    clusters,
    computeGlobalLayoutTargets(clusters, graph.nodes, graph.edges, 'matrix'),
  );

  // 3. All 32 sectors expanded simultaneously
  clusters.forEach((c) => {
    c.collapsed = false;
  });
  const allOpenTargets = computeGlobalLayoutTargets(clusters, graph.nodes, graph.edges, 'matrix');
  assertZeroOverlap(clusters, allOpenTargets);

  const fit = computeAutoFitCamera(clusters, allOpenTargets, 1440, 820);
  assert.ok(fit.k >= 0.28 && fit.k <= 1.05);
  assert.ok(Number.isFinite(fit.tx) && Number.isFinite(fit.ty));
});

test('Stage 4: gravitational constellation places bridged hubs inside satellite orbits', () => {
  const { graph } = createSeedWorkspace('stage4-constel-ws');
  const clusters = Object.values(graph.clusters);
  const targets = computeGlobalLayoutTargets(clusters, graph.nodes, graph.edges, 'constellation');

  const centerX = 1180;
  const centerY = 820;
  const c1 = targets.get('c1'); // bridged hub
  const c7 = targets.get('c7'); // bridged hub
  const c12 = targets.get('c12'); // satellite (no cross edges)
  assert.ok(c1 && c7 && c12);

  const d1 = Math.hypot(c1.tx - centerX, c1.ty - centerY);
  const d7 = Math.hypot(c7.tx - centerX, c7.ty - centerY);
  const d12 = Math.hypot(c12.tx - centerX, c12.ty - centerY);
  assert.ok(d1 < d12, `Hub c1 (${d1}) should orbit inside satellite c12 (${d12})`);
  assert.ok(d7 < d12, `Hub c7 (${d7}) should orbit inside satellite c12 (${d12})`);
});

test('Stage 4: fractal LOD bands, macro beacon threshold, and dual-frequency optical field throttling', () => {
  assert.equal(computeFractalLOD(0.45).band, 'MACRO');
  assert.equal(computeFractalLOD(1.0).band, 'STD');
  assert.equal(computeFractalLOD(1.6).band, 'FINE');
  assert.equal(computeFractalLOD(2.4).band, 'MICRO');

  assert.equal(isMacroBeaconMode(0.45), true);
  assert.equal(isMacroBeaconMode(0.51), true);
  assert.equal(isMacroBeaconMode(0.52), false);
  assert.equal(isMacroBeaconMode(0.85), false);

  // Hot interactive state -> ~60fps (14ms)
  assert.equal(
    computeOpticFrameIntervalMs({
      isHot: true,
      monitorOn: true,
      documentHidden: false,
      isSpineAndGlobalClosed: false,
    }),
    HOT_FRAME_INTERVAL_MS,
  );
  // Idle steady state -> ~27fps (36ms)
  assert.equal(
    computeOpticFrameIntervalMs({
      isHot: false,
      monitorOn: true,
      documentHidden: false,
      isSpineAndGlobalClosed: false,
    }),
    IDLE_FRAME_INTERVAL_MS,
  );
  // Off / Hidden / Spine -> completely skipped (null, 0% overhead)
  assert.equal(
    computeOpticFrameIntervalMs({
      isHot: true,
      monitorOn: false,
      documentHidden: false,
      isSpineAndGlobalClosed: false,
    }),
    null,
  );
  assert.equal(
    computeOpticFrameIntervalMs({
      isHot: true,
      monitorOn: true,
      documentHidden: true,
      isSpineAndGlobalClosed: false,
    }),
    null,
  );
  assert.equal(
    computeOpticFrameIntervalMs({
      isHot: true,
      monitorOn: true,
      documentHidden: false,
      isSpineAndGlobalClosed: true,
    }),
    null,
  );
});

test('Stage 4: DSH plugin client bundle and standalone workbench bundle build artifacts exist & conform', async () => {
  const clientCode = await fs.readFile(path.resolve('dist/client.js'), 'utf8');
  assert.match(clientCode, /window\.__ModuleLoader__\.load\(\{ id: "dsh-cortex-cv"/);
  assert.match(clientCode, /sidebarRightTabs/);
  // Ensure Cordis client lifecycle exports (name, inject, apply) are preserved
  assert.match(clientCode, /name:\s*\(\)\s*=>\s*name/);
  assert.match(clientCode, /inject:\s*\(\)\s*=>\s*inject/);
  assert.match(clientCode, /apply:\s*\(\)\s*=>\s*apply/);

  const workbenchCode = await fs.readFile(path.resolve('dist/workbench.js'), 'utf8');
  assert.ok(workbenchCode.length > 5000);
});

test('Stage 4: large-graph O(1) store indexes, compact zoom LOD SVG reduction, and graphOnly persistence', async () => {
  const { graph, transcripts } = createSeedWorkspace('scale-ws');
  const store = new CortexStore(graph, transcripts);

  // Spawn 300 additional nodes inside c1 to simulate a large dense sector
  const t0 = performance.now();
  for (let i = 0; i < 300; i++) {
    const parentId = i === 0 ? '黑洞' : `概念节点_${Math.floor((i - 1) / 3)}`;
    store.spawnOrTeleport({
      term: `概念节点_${i}`,
      spawnKind: '点词分化',
      parentNodeId: store.getNode(parentId) ? parentId : '黑洞',
      skipPersist: true,
    });
  }
  const c1Nodes = store.getClusterNodes('c1');
  assert.ok(c1Nodes.length >= 300);
  // O(1) metrics computation across all 300+ nodes must stay blazing fast
  for (const n of c1Nodes) {
    const m = store.getNodeMetrics(n.id);
    assert.ok(m.depth >= 0);
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 2000, `Expected 300-node build+metrics < 2000ms, got ${elapsedMs.toFixed(1)}ms`);

  // Bridge partner index matches cross-sector edges in O(1)
  const partners = store.getBridgePartnerClusterIds('c1');
  assert.ok(partners.has('c7'));

  // Compact LOD cuts node/edge SVG element markup dramatically while keeping interactive identifiers
  const sampleChild = store.getNode('概念节点_10');
  const sampleParent = store.getNode(sampleChild.parent);
  const sampleMetrics = store.getNodeMetrics(sampleChild.id);
  const fullNodeSvg = renderPhysicalCVNodeSvg(sampleChild, sampleMetrics, '黑洞', false, 'full');
  const compactNodeSvg = renderPhysicalCVNodeSvg(sampleChild, sampleMetrics, '黑洞', false, 'compact');
  assert.match(compactNodeSvg, /data-node-id="概念节点_10"/);
  assert.ok(
    compactNodeSvg.length < fullNodeSvg.length * 0.45,
    `Expected compact node SVG < 45% of full (${compactNodeSvg.length} vs ${fullNodeSvg.length})`,
  );

  const sampleEdge = store.getGraph().edges.find((e) => e.to === sampleChild.id);
  const fullEdgeSvg = renderPhysicalCVEdgeSvg(sampleEdge, sampleParent, sampleChild, '黑洞', true, 'full');
  const compactEdgeSvg = renderPhysicalCVEdgeSvg(sampleEdge, sampleParent, sampleChild, '黑洞', true, 'compact');
  assert.match(compactEdgeSvg, /data-to="概念节点_10"/);
  assert.ok(
    compactEdgeSvg.length < fullEdgeSvg.length * 0.35,
    `Expected compact edge SVG < 35% of full (${compactEdgeSvg.length} vs ${fullEdgeSvg.length})`,
  );

  // saveGraphOnly writes graph.json in global dataDir without wiping existing host transcripts or creating workspace .dsh-knowledge
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-graphonly-'));
  const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-cv-graphonly-data-'));
  try {
    const adapter = new LocalFallbackHostAdapter(tmpDir, {
      persistToDisk: true,
      seedMode: 'demo',
      dataDir: tmpDataDir,
    });
    const ctrl = createCortexHostController(adapter, { dataDir: tmpDataDir });
    const snapBefore = await ctrl.getSnapshot();
    const transcriptCountBefore = Object.keys(snapBefore.transcripts).length;
    assert.ok(transcriptCountBefore > 0);

    const updatedGraph = store.getGraphSnapshot();
    await ctrl.saveGraphOnly(updatedGraph);
    const snapAfter = await ctrl.getSnapshot();
    assert.equal(snapAfter.graph.nodes.length, updatedGraph.nodes.length);
    assert.equal(Object.keys(snapAfter.transcripts).length, transcriptCountBefore);
    await assert.rejects(() => fs.stat(path.join(tmpDir, '.dsh-knowledge')), { code: 'ENOENT' });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('Stage 4: Z-1 parallax background silhouettes scale uniformly with zoom and never overlap', () => {
  const clusters = [
    {
      id: 'c1',
      nodes: [
        { lx: 0, ly: 0, isRoot: true },
        { lx: -164, ly: 128, isRoot: false },
        { lx: 0, ly: 128, isRoot: false },
        { lx: 164, ly: 128, isRoot: false },
      ],
    },
    {
      id: 'c2',
      nodes: [
        { lx: 220, ly: 86, isRoot: true },
        { lx: 138, ly: 214, isRoot: false },
        { lx: 302, ly: 214, isRoot: false },
      ],
    },
  ];

  const zoomLevels = [0.38, 0.55, 1.0, 1.8, 2.8];
  const widthsAtK = [];
  for (const k of zoomLevels) {
    const rects = computeZ1SilhouetteRects(clusters, 6000, 4000, 120, -80, k);
    assert.equal(rects.length, 7);
    widthsAtK.push(rects[1].w);

    // Every pair of silhouette rectangles must maintain strict zero overlap at every zoom level
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const overlapX = a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5;
        const overlapY = a.y < b.y + b.h - 0.5 && a.y + a.h > b.y + 0.5;
        assert.equal(
          overlapX && overlapY,
          false,
          `Z-1 silhouette overlap detected at k=${k} between rect ${i} and ${j}`,
        );
      }
    }
  }

  // Card dimensions must scale strictly linearly with zoom k
  assert.ok(Math.abs(widthsAtK[4] / widthsAtK[0] - 2.8 / 0.38) < 1e-6);
});

test('Stage 4: compact zoom LOD sharply reduces flowing wire photon density on background and active edges', () => {
  const simulate = (effK) => {
    let bgEdges = 0;
    let totalPhotons = 0;
    let activePhotons = 0;
    for (let i = 0; i < 45; i++) {
      const touchesCur = i < 6;
      const spec = computeEdgePhotonSpec(effK, i, touchesCur, bgEdges);
      if (spec.count > 0 && !touchesCur) bgEdges += 1;
      totalPhotons += spec.count;
      if (touchesCur) activePhotons += spec.count;
    }
    return { bgEdges, totalPhotons, activePhotons };
  };

  const full = simulate(1.0);
  const compactMid = simulate(0.55);
  const compactFar = simulate(0.38);

  // Full zoom: 2 photons per active edge (12) + 1 per background edge (39) = 51
  assert.equal(full.activePhotons, 12);
  assert.equal(full.bgEdges, 39);
  assert.equal(full.totalPhotons, 51);

  // Compact zoom (< 62%): active edges drop 2 -> 1, background edges sparse & capped
  assert.equal(compactMid.activePhotons, 6);
  assert.ok(compactMid.bgEdges <= 10, `Expected <= 10 bg photon edges at k=0.55, got ${compactMid.bgEdges}`);
  assert.ok(compactMid.totalPhotons <= 16);

  // Far compact zoom (< 45%, e.g., K=38%): even sparser ambient sparks (<= 6 bg edges)
  assert.equal(compactFar.activePhotons, 6);
  assert.ok(compactFar.bgEdges <= 6, `Expected <= 6 bg photon edges at k=0.38, got ${compactFar.bgEdges}`);
  assert.ok(compactFar.totalPhotons < full.totalPhotons * 0.3);
});

test('Stage 4: expanded macro cluster geometry guarantees strict zero node overlap and balanced framing across deep/wide sectors', () => {
  const { graph, transcripts } = createSeedWorkspace('macro-geom-ws');
  const store = new CortexStore(graph, transcripts);

  // Build a deep, wide 24-node sector (6 levels deep, 5 branches wide) — previously crushed onto relGY=130 / relGX=±160
  let parentId = '黑洞';
  for (let d = 1; d <= 6; d++) {
    const res = store.spawnOrTeleport({ term: `深链L${d}`, spawnKind: '点词分化', parentNodeId: parentId });
    parentId = res.node.id;
  }
  for (let b = 1; b <= 4; b++) {
    const l1 = store.spawnOrTeleport({ term: `旁支B${b}`, spawnKind: '点词分化', parentNodeId: '黑洞' });
    store.spawnOrTeleport({ term: `旁支B${b}子1`, spawnKind: '点词分化', parentNodeId: l1.node.id });
    store.spawnOrTeleport({ term: `旁支B${b}子2`, spawnKind: '点词分化', parentNodeId: l1.node.id });
  }

  const c1 = store.getCluster('c1');
  const c1Nodes = store.getClusterNodes('c1');
  assert.ok(c1 && c1Nodes.length >= 20);

  const geom = computeMacroClusterGeometry(c1Nodes, c1.rootId);
  assert.equal(geom.positions.size, c1Nodes.length);
  assert.equal(geom.nodeRects.length, c1Nodes.length);
  assert.equal(c1.w, geom.w);
  assert.equal(c1.h, geom.h);
  // Multi-node branches must be grouped into dedicated sub-panels
  assert.ok(geom.branchGroups.length >= 4, `Expected >= 4 branch groups, got ${geom.branchGroups.length}`);

  const boxes = geom.nodeRects.map((r) => ({
    id: r.id,
    kind: r.kind,
    x0: r.relGX - r.w * 0.5,
    x1: r.relGX + r.w * 0.5,
    y0: r.relGY - r.h * 0.5,
    y1: r.relGY + r.h * 0.5,
  }));

  // 1. Strict 0 overlap between every pair of rendered macro node rects (hero, branch heads, chips)
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapX = a.x0 < b.x1 - 0.5 && a.x1 > b.x0 + 0.5;
      const overlapY = a.y0 < b.y1 - 0.5 && a.y1 > b.y0 + 0.5;
      assert.equal(
        overlapX && overlapY,
        false,
        `Macro node rects overlapped: ${a.id} (${a.kind}) vs ${b.id} (${b.kind})`,
      );
    }
  }

  // 2. Every node rect sits strictly inside the sector frame w x h, and ORIGIN sits flush at top hero
  const rootBox = boxes.find((b) => b.id === c1.rootId);
  assert.ok(rootBox && rootBox.kind === 'root-hero');
  assert.ok(Math.abs(rootBox.y0 - -geom.h * 0.5) <= 1, 'ORIGIN hero must sit flush at sector top');
  for (const b of boxes) {
    assert.ok(
      b.x0 >= -geom.w * 0.5 - 1 && b.x1 <= geom.w * 0.5 + 1,
      `Node ${b.id} overflows sector width`,
    );
    assert.ok(
      b.y0 >= -geom.h * 0.5 - 1 && b.y1 <= geom.h * 0.5 + 1,
      `Node ${b.id} overflows sector height`,
    );
  }

  // 3. Matrix layout aligns all sectors in the same row cleanly by their TOP edges
  const clusters = store.getClusters();
  clusters.forEach((cl) => {
    cl.collapsed = false;
  });
  store.syncAllClusterMacroGeometry();
  const matrixTargets = computeGlobalLayoutTargets(clusters, store.getGraph().nodes, store.getGraph().edges, 'matrix');
  const firstRowTops = clusters
    .slice(0, 2)
    .map((cl) => matrixTargets.get(cl.id).ty - (cl.h + 24) * 0.5);
  assert.ok(
    Math.abs(firstRowTops[0] - firstRowTops[1]) <= 0.5,
    `Expected top-aligned matrix row, got top edges ${firstRowTops}`,
  );

  // 3. Legacy clamped graph heals automatically via syncAllClusterMacroGeometry()
  c1Nodes.forEach((n) => {
    n.relGX = 160;
    n.relGY = 130;
  });
  c1.w = 340;
  c1.h = 380;
  store.syncAllClusterMacroGeometry();
  assert.equal(c1.w, geom.w);
  assert.equal(c1.h, geom.h);
});

test('Stage 4: composer compact detector skips display:contents wrappers and measures enclosing editor card with hysteresis', () => {
  const makeEl = ({ width, display = 'flex', hasEditor = false, parent = null, doc = null }) => ({
    clientWidth: display === 'contents' ? 0 : width,
    parentElement: parent,
    ownerDocument: doc,
    getBoundingClientRect: () => ({ width: display === 'contents' ? 0 : width }),
    querySelector: (sel) => (hasEditor && sel.includes('textarea') ? {} : null),
    __display: display,
  });

  const resizeListeners = new Set();
  const observed = [];
  class FakeRO {
    constructor(cb) {
      this.cb = cb;
    }
    observe(target) {
      observed.push({ ro: this, target });
    }
    disconnect() {}
  }

  const win = {
    innerWidth: 1400,
    ResizeObserver: FakeRO,
    getComputedStyle: (el) => ({ display: el.__display ?? 'block' }),
    addEventListener: (type, fn) => {
      if (type === 'resize') resizeListeners.add(fn);
    },
    removeEventListener: (type, fn) => {
      if (type === 'resize') resizeListeners.delete(fn);
    },
  };
  const doc = { defaultView: win, body: {}, documentElement: makeEl({ width: 1400 }) };
  doc.documentElement.ownerDocument = doc;

  // Wide outer form (1200px) -> narrow composer card (366px, contains textarea) -> toolbar -> display:contents slot wrapper -> btn
  const outerForm = makeEl({ width: 1200, display: 'block', hasEditor: true, parent: doc.body, doc });
  const composerCard = makeEl({ width: 366, display: 'flex', hasEditor: true, parent: outerForm, doc });
  const toolbarLeft = makeEl({ width: 340, display: 'flex', hasEditor: false, parent: composerCard, doc });
  const slotWrapper = makeEl({ width: 0, display: 'contents', hasEditor: false, parent: toolbarLeft, doc });
  const btn = makeEl({ width: 110, display: 'inline-flex', hasEditor: false, parent: slotWrapper, doc });

  assert.equal(findComposerMeasureTarget(btn), composerCard);

  const states = [];
  const dispose = observeComposerCompact(btn, (c) => states.push(c));
  // Immediately detects narrow composer card (366 < 760)
  assert.deepEqual(states, [true]);
  assert.equal(observed[0]?.target, composerCard);

  // Hysteresis: stays compact between ENTER (760) and EXIT (800), expands above EXIT
  assert.equal(resolveComposerCompactState(COMPOSER_COMPACT_ENTER_PX + 10, true), true);
  assert.equal(resolveComposerCompactState(COMPOSER_COMPACT_EXIT_PX + 10, true), false);
  assert.equal(resolveComposerCompactState(COMPOSER_COMPACT_ENTER_PX - 1, false), true);

  // Dynamic resize widens composer card to 920px -> expands back out of compact
  composerCard.clientWidth = 920;
  composerCard.getBoundingClientRect = () => ({ width: 920 });
  observed[0].ro.cb([]);
  assert.deepEqual(states, [true, false]);

  dispose();
  assert.equal(resizeListeners.size, 0);
});

test('Stage 4: SidebarWidthSyncController yields to DSH 0.4+ frame-managed rightbar without mutating panel width or intercepting pointer events', () => {
  const makeStyle = (initialProps = {}) => {
    const map = new Map(Object.entries(initialProps));
    const keys = () => [...map.keys()];
    return {
      get length() {
        return map.size;
      },
      item(i) {
        return keys()[i] ?? '';
      },
      getPropertyValue(prop) {
        return map.get(prop) ?? '';
      },
      setProperty(prop, value) {
        map.set(prop, value);
      },
      width: '',
      flexBasis: '',
      gridTemplateColumns: '',
    };
  };

  const makeNode = ({ width = 648, attrs = [], styleProps = {}, parent = null, doc = null }) => {
    const attrSet = new Set(attrs);
    return {
      isConnected: true,
      clientWidth: width,
      parentElement: parent,
      ownerDocument: doc,
      style: makeStyle(styleProps),
      hasAttribute: (name) => attrSet.has(name),
      getBoundingClientRect: () => ({ width }),
    };
  };

  const docListeners = [];
  let roCreated = 0;
  class SpyRO {
    constructor() {
      roCreated += 1;
    }
    observe() {}
    disconnect() {}
  }

  const win = {
    innerWidth: 1440,
    ResizeObserver: SpyRO,
    getComputedStyle: () => ({ display: 'flex' }),
    setTimeout: (fn) => {
      fn();
      return 0;
    },
  };
  const doc = {
    defaultView: win,
    body: { style: makeStyle() },
    documentElement: { style: makeStyle() },
    addEventListener: (type) => docListeners.push(type),
    removeEventListener: () => {},
  };

  // DSH 0.4 DOM hierarchy: AppFrame -> RightbarColumn -> SidebarPanel -> DockKit -> TabBody -> mountEl
  const rightbarCol = makeNode({ width: 648, attrs: ['data-rightbar-col'], parent: doc.body, doc });
  const sidebarPanel = makeNode({
    width: 648,
    attrs: ['data-sidebar-right-panel'],
    styleProps: { '--dsh-sidebar-right-panel-width': '648px' },
    parent: rightbarCol,
    doc,
  });
  const dockHost = makeNode({ width: 648, attrs: ['data-dockkit-host'], parent: sidebarPanel, doc });
  const mountEl = makeNode({ width: 648, parent: dockHost, doc });

  assert.equal(isHostManagedRightbar(mountEl), true);

  const ctrl = new SidebarWidthSyncController();
  ctrl.setSharedWidth(496, doc);
  const detach = ctrl.attach(mountEl);

  // Must leave DSH 0.4's --dsh-sidebar-right-panel-width untouched and register zero pointer/resize hooks
  assert.equal(sidebarPanel.style.getPropertyValue('--dsh-sidebar-right-panel-width'), '648px');
  assert.equal(docListeners.length, 0);
  assert.equal(roCreated, 0);
  detach();

  // Legacy DSH 0.3 DOM hierarchy (no DSH 0.4 markers) still syncs custom width var
  const legacyShell = makeNode({
    width: 600,
    styleProps: { '--right-sidebar-width': '600px' },
    parent: doc.body,
    doc,
  });
  const legacyMount = makeNode({ width: 600, parent: legacyShell, doc });
  assert.equal(isHostManagedRightbar(legacyMount), false);

  const detachLegacy = ctrl.attach(legacyMount);
  assert.equal(legacyShell.style.getPropertyValue('--right-sidebar-width'), '496px');
  assert.ok(docListeners.includes('pointerdown'));
  detachLegacy();
});
