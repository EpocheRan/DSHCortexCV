import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CortexStore,
  buildCVPolyline,
  buildSemanticMatrix3x3Svg,
  buildTurnGaugeBarsSvg,
  buildWaferBank,
  computeTidyClusterLayout,
  createEmptyWorkspace,
  createSeedWorkspace,
  evalPolyline,
  renderCrossSectorStubSvg,
  renderDynamicRulersMarkup,
  renderPhysicalCVEdgeSvg,
  renderPhysicalCVNodeSvg,
  renderReticleSvgMarkup,
  renderWaferBadgeSvgInner,
  routeClusterEdges,
} from '../dist/index.js';

test('Stage 2: 5-channel node card encodes 138x52 root / 126x46 child, 4-bar turn gauge, and 3x3 semantic matrix', () => {
  const { graph, transcripts } = createSeedWorkspace('stage2-ws');
  const store = new CortexStore(graph, transcripts);

  const root = store.getNode('黑洞');
  assert.ok(root);
  const rootSvg = renderPhysicalCVNodeSvg(root, store.getNodeMetrics(root.id), root.id, true);
  assert.match(rootSvg, /width="138" height="52"/);
  assert.match(rootSvg, /ACTIVE \/\/ L0/);
  assert.match(rootSvg, /cv-scan-sweep/);

  const child = store.getNode('测地线');
  assert.ok(child);
  store.toggleFold('测地线');
  const childSvg = renderPhysicalCVNodeSvg(child, store.getNodeMetrics(child.id), root.id, false);
  assert.match(childSvg, /width="126" height="46"/);
  assert.match(childSvg, /\+2 封装/);

  // 4-bar gauge: 2 turns lights 2 of 4 bars
  const gaugeSvg = buildTurnGaugeBarsSvg(2, 10, 10, '#2ce6a8');
  const litBars = (gaugeSvg.match(/opacity="0\.96"/g) ?? []).length;
  const dimBars = (gaugeSvg.match(/opacity="0\.18"/g) ?? []).length;
  assert.equal(litBars, 2);
  assert.equal(dimBars, 2);

  // 3x3 matrix: depth=1 (2 lit), userTurns=2 (2 lit), kids=1 & cross=1 (2 lit) => 6 lit, 3 dim
  const matSvg = buildSemanticMatrix3x3Svg(
    { depth: 1, childrenCount: 1, crossCount: 1 },
    2,
    0,
    0,
    3.1,
    '#2ce6a8',
  );
  assert.equal((matSvg.match(/opacity="0\.95"/g) ?? []).length, 6);
  assert.equal((matSvg.match(/opacity="0\.16"/g) ?? []).length, 3);
});

test('Stage 2: reticle draws ONLY left/right micro horizontal aim lines and pulse packet during slew', () => {
  const poly = buildCVPolyline(194, 116, 52, 112, 248, 46);
  const mid = evalPolyline(poly.pts, 0.5);
  assert.ok(Number.isFinite(mid[0]) && Number.isFinite(mid[1]));

  const slewingMarkup = renderReticleSvgMarkup(
    {
      x: 150,
      y: 180,
      w: 126,
      h: 46,
      tx: 112,
      ty: 248,
      tw: 126,
      th: 46,
      spread: 8,
      packetT: 0.45,
      polyPts: poly.pts,
    },
    78,
  );

  // Left and right micro aim lines present with stroke-width="1.4"
  assert.match(slewingMarkup, /class="reticle-aim-h-left"[^>]*stroke-width="1\.4"/);
  assert.match(slewingMarkup, /class="reticle-aim-h-right"[^>]*stroke-width="1\.4"/);
  assert.equal((slewingMarkup.match(/stroke-width="1\.4"/g) ?? []).length, 2);
  assert.match(slewingMarkup, /SLEW Δ078px/);
  assert.match(slewingMarkup, /class="reticle-pulse-packet"/);

  const settledMarkup = renderReticleSvgMarkup(
    {
      x: 112,
      y: 248,
      w: 126,
      h: 46,
      tx: 112,
      ty: 248,
      tw: 126,
      th: 46,
      spread: 0,
      packetT: 1,
      polyPts: null,
    },
    0,
  );
  assert.match(settledMarkup, /XY \[112, 248\]/);
  assert.doesNotMatch(settledMarkup, /reticle-pulse-packet/);
});

test('Stage 2: 45-deg edge, cross-sector stub, wafer SVG, and dynamic vernier rulers render cleanly', () => {
  const { graph, transcripts } = createSeedWorkspace('stage2-edge-ws');
  const store = new CortexStore(graph, transcripts);

  const a = store.getNode('黑洞');
  const b = store.getNode('测地线');
  const ext = store.getNode('全息原理');
  assert.ok(a && b && ext);

  const edge = graph.edges.find((e) => e.from === a.id && e.to === b.id);
  const crossEdge = graph.edges.find((e) => e.cross && e.from === a.id);
  assert.ok(edge && crossEdge);

  const edgeSvg = renderPhysicalCVEdgeSvg(edge, a, b, a.id, false);
  assert.match(edgeSvg, /class="edge-group"/);
  assert.match(edgeSvg, /\/点词分化/);

  const stubSvg = renderCrossSectorStubSvg(
    crossEdge,
    a,
    ext,
    store.getCluster(ext.cluster),
    0,
    false,
  );
  assert.match(stubSvg, /C-07 \/\/ 边界面积律/);
  assert.match(stubSvg, /↗ 全息原理/);

  const bank = buildWaferBank(store.getClusters(), 'c1', graph.nodes, graph.edges);
  const waferSvg = renderWaferBadgeSvgInner(bank);
  assert.match(waferSvg, /#c8ff00/);
  assert.match(waferSvg, /#d45500/);

  const rulers = renderDynamicRulersMarkup(480, 520, 40, 60, 1.0);
  assert.match(rulers.topViewBox, /^0 0 464 15$/);
  assert.match(rulers.leftViewBox, /^0 0 16 505$/);
  assert.match(rulers.lodLabel, /^LOD:/);
});

test('Stage 2: Consciousness Dock operations (flashback, pin, fold, manual link, auto-GC, recursive prune)', () => {
  const { graph, transcripts } = createSeedWorkspace('stage2-dock-ws');
  const store = new CortexStore(graph, transcripts);

  // Flashback across sectors
  store.teleportTo('全息原理');
  assert.equal(store.getActiveNode().id, '全息原理');
  assert.equal(store.jumpBackPrev(), true);
  assert.equal(store.getActiveNode().id, '黑洞');

  // Pin protects 0-turn leaf from auto-GC
  assert.equal(store.getNodeMetrics('奇点定理').ephemeral, true);
  store.togglePin('奇点定理');
  assert.equal(store.getNodeMetrics('奇点定理').ephemeral, false);
  assert.deepEqual(store.runAutoGC('c1'), []);

  // Unpin restores ephemeral state and auto-GC removes it cleanly
  store.togglePin('奇点定理');
  assert.equal(store.getNodeMetrics('奇点定理').ephemeral, true);
  assert.deepEqual(store.runAutoGC('c1'), ['奇点定理']);
  assert.equal(store.getNode('奇点定理'), undefined);

  // Manual cross-sector link
  const manual = store.addManualEdge('测地线', '信息熵', '手动连线');
  assert.ok(manual);
  assert.equal(manual.cross, true);

  // Recursive prune removes node and its descendants, cannot prune ORIGIN
  assert.deepEqual(store.pruneActiveNode('黑洞'), []);
  const pruneEvents = [];
  const unsub = store.subscribe((ev) => pruneEvents.push(ev));
  store.teleportTo('测地线');
  const pruned = store.pruneActiveNode('测地线');
  unsub();
  assert.ok(pruned.includes('测地线'));
  assert.ok(pruned.includes('黎曼曲率张量'));
  assert.equal(store.getActiveNode().id, '黑洞');
  assert.equal(store.getNode('测地线'), undefined);
  assert.equal(store.getNode('黎曼曲率张量'), undefined);
  const pruneEv = pruneEvents.find((ev) => ev.kind === 'prune');
  assert.ok(pruneEv);
  assert.equal(pruneEv.prevNodeId, '测地线');
  assert.equal(pruneEv.activeNodeId, '黑洞');
});

test('Stage 2: runAutoGC falls back active ephemeral node to its surviving parent branch', () => {
  const { graph, transcripts } = createSeedWorkspace('stage2-gc-fallback');
  const store = new CortexStore(graph, transcripts);

  store.teleportTo('测地线');
  const spawned = store.spawnOrTeleport({ term: '测试临时叶', spawnKind: '点词分化' });
  assert.equal(spawned.created, true);
  assert.equal(store.getActiveNode().id, '测试临时叶');

  const gcEvents = [];
  const unsub = store.subscribe((ev) => gcEvents.push(ev));
  const victims = store.runAutoGC('c1');
  unsub();

  assert.ok(victims.includes('测试临时叶'));
  assert.equal(store.getNode('测试临时叶'), undefined);
  assert.equal(store.getActiveNode().id, '测地线');
  const gcEv = gcEvents.find((ev) => ev.kind === 'gc');
  assert.ok(gcEv);
  assert.equal(gcEv.prevNodeId, '测试临时叶');
  assert.equal(gcEv.activeNodeId, '测地线');
});

test('Stage 2: PCB 45-deg edge routing avoids crossing intermediate node cards and separates manual links', () => {
  // 1. Adjacent-row tree edge must consist strictly of vertical, horizontal, or exact 45-deg segments
  const treePoly = buildCVPolyline(204, 112, 52, 40, 232, 46);
  for (let i = 0; i < treePoly.pts.length - 1; i++) {
    const [x1, y1] = treePoly.pts[i];
    const [x2, y2] = treePoly.pts[i + 1];
    const dx = Math.abs(x2 - x1);
    const dy = Math.abs(y2 - y1);
    const isAxisOr45 = dx < 0.6 || dy < 0.6 || Math.abs(dx - dy) < 0.8;
    assert.ok(isAxisOr45, `Tree edge segment (${x1},${y1})->(${x2},${y2}) is not 0/45/90 deg`);
  }

  // 2. Multi-level manual link (引力波 L1 -> 真空涨落 L3) must route through clear gutter x=286 without intersecting L2 cards
  const obstacles = [
    { id: '事件视界', lx: 40, ly: 232 },
    { id: '引力波', lx: 204, ly: 232 },
    { id: '霍金辐射', lx: 368, ly: 232 },
    { id: '广义相对论', lx: 204, ly: 352 },
    { id: '虚粒子对', lx: 368, ly: 352 },
    { id: '真空涨落', lx: 368, ly: 472 },
  ];
  const manualPoly = buildCVPolyline(204, 232, 46, 368, 472, 46, {
    isSecondary: true,
    laneIndex: 0,
    obstacles,
  });
  // Uses offset ports rather than stacking on parent-child center trunk
  assert.notEqual(manualPoly.p0[0], 204);
  assert.notEqual(manualPoly.p3[0], 368);

  // Sample 80 points along the manual link: NONE may fall inside intermediate L2 card boxes
  const l2Cards = [
    { lx: 204, ly: 352, hw: 63, hh: 23 },
    { lx: 368, ly: 352, hw: 63, hh: 23 },
  ];
  for (let s = 1; s < 80; s++) {
    const [px, py] = evalPolyline(manualPoly.pts, s / 80);
    for (const card of l2Cards) {
      const inside =
        px > card.lx - card.hw &&
        px < card.lx + card.hw &&
        py > card.ly - card.hh &&
        py < card.ly + card.hh;
      assert.equal(inside, false, `Manual link intersected card at (${card.lx},${card.ly}) via (${px.toFixed(1)},${py.toFixed(1)})`);
    }
  }

  // 3. Open-column multi-level link (土地承载力 -> 根瘤菌固氮) uses a clean 1-bend L-route (4 pts with 45-deg chamfer), NOT an S-staircase
  const openColObstacles = [
    { id: '土地承载力', lx: 40, ly: 232 },
    { id: '黑麦草', lx: 204, ly: 232 },
    { id: '覆盖作物', lx: 204, ly: 352 },
    { id: '根瘤菌固氮', lx: 204, ly: 472 },
  ];
  const lRoutePoly = buildCVPolyline(40, 232, 46, 204, 472, 46, {
    isSecondary: true,
    laneIndex: 0,
    obstacles: openColObstacles,
  });
  assert.equal(lRoutePoly.pts.length, 4, `Expected 1-bend L-route (4 pts), got ${lRoutePoly.pts.length}`);
  assert.equal(lRoutePoly.p0[0], 40);
  assert.equal(lRoutePoly.p3[0], 204 - 63);
  assert.equal(lRoutePoly.p3[1], 472);

  // 4. Non-adjacent same-row link (事件视界 -> 霍金辐射) must bypass middle node 引力波 via lower corridor
  const sameRowPoly = buildCVPolyline(40, 232, 46, 368, 232, 46, {
    isSecondary: true,
    laneIndex: 0,
    obstacles,
  });
  for (let s = 1; s < 60; s++) {
    const [px, py] = evalPolyline(sameRowPoly.pts, s / 60);
    const hitsMiddle = px > 204 - 63 && px < 204 + 63 && py > 232 - 23 && py < 232 + 23;
    assert.equal(hitsMiddle, false, `Same-row link intersected middle node 引力波 at (${px.toFixed(1)},${py.toFixed(1)})`);
  }
});

test('Stage 2: dynamic topology optimizer reorders sibling subtrees to pull linked nodes adjacent & de-overlaps fan-in ports and labels', () => {
  const empty = createEmptyWorkspace('dynamic-topo-ws');
  const store = new CortexStore(empty.graph, empty.transcripts);
  store.renameNode('待探索主题', '大型青贮牧场');

  // Build two main branches: left (万头牧场 -> 有机肥 -> 腐熟 -> 堆肥), right (牧场 -> [以草定畜, 猪当量 -> 土地承载力])
  store.spawnOrTeleport({ term: '万头牧场', spawnKind: '点词分化', parentNodeId: '大型青贮牧场' });
  store.spawnOrTeleport({ term: '牧场', spawnKind: '点词分化', parentNodeId: '大型青贮牧场' });
  store.spawnOrTeleport({ term: '有机肥', spawnKind: '点词分化', parentNodeId: '万头牧场' });
  store.spawnOrTeleport({ term: '腐熟', spawnKind: '点词分化', parentNodeId: '有机肥' });
  store.spawnOrTeleport({ term: '堆肥', spawnKind: '点词分化', parentNodeId: '腐熟' });
  store.spawnOrTeleport({ term: '以草定畜', spawnKind: '点词分化', parentNodeId: '牧场' });
  store.spawnOrTeleport({ term: '猪当量', spawnKind: '点词分化', parentNodeId: '牧场' });
  store.spawnOrTeleport({ term: '土地承载力', spawnKind: '点词分化', parentNodeId: '猪当量' });

  // Before manual links: 以草定畜 sits between 有机肥 and 猪当量 (2 columns apart)
  const distBefore = Math.abs(store.getNode('土地承载力').lx - store.getNode('腐熟').lx);
  assert.ok(distBefore >= 300, `Expected initial cross-column gap >= 300, got ${distBefore}`);

  // Add manual links from left branch to 土地承载力 -> store dynamically reorders [以草定畜, 猪当量] -> [猪当量, 以草定畜]!
  store.addManualEdge('有机肥', '土地承载力', '手动连线');
  store.addManualEdge('腐熟', '土地承载力', '手动连线');
  store.addManualEdge('堆肥', '土地承载力', '手动连线');
  store.addManualEdge('以草定畜', '土地承载力', '手动连线');

  const distAfter = Math.abs(store.getNode('土地承载力').lx - store.getNode('腐熟').lx);
  assert.ok(
    distAfter < distBefore,
    `Expected dynamic topology optimization to pull linked subtrees closer (${distAfter} < ${distBefore})`,
  );
  // 猪当量 should now sit to the LEFT of 以草定畜 (adjacent to 有机肥)
  assert.ok(store.getNode('猪当量').lx < store.getNode('以草定畜').lx);

  // Verify global routeClusterEdges separates fan-in ports and produces zero overlapping manual labels
  const cNodes = store.getClusterNodes('c1');
  const edges = store.getGraph().edges;
  const routed = routeClusterEdges(cNodes, edges);

  // Regression: 有机肥 (left) -> 土地承载力 (right) must NOT cross over 猪当量 -> 土地承载力 center tree trunk
  const organicToLoad = routed.get('有机肥\0土地承载力');
  assert.ok(organicToLoad);
  assert.ok(
    organicToLoad.pts.length <= 6,
    `Expected clean <=2-bend route for 有机肥->土地承载力, got ${organicToLoad.pts.length} pts`,
  );
  const pigX = store.getNode('猪当量').lx;
  for (const [px] of organicToLoad.pts) {
    assert.ok(
      px < pigX - 2,
      `有机肥->土地承载力 crossed center tree trunk at x=${pigX} (point x=${px.toFixed(1)})`,
    );
  }

  const manualKeys = ['有机肥\0土地承载力', '腐熟\0土地承载力', '堆肥\0土地承载力', '以草定畜\0土地承载力'];
  const labelBoxes = manualKeys.map((k) => {
    const poly = routed.get(k);
    assert.ok(poly, `Missing routed polyline for ${k}`);
    const [cx, cy] = poly.labelPos;
    const tagW = 46;
    return { key: k, minX: cx - tagW / 2, maxX: cx + tagW / 2, minY: cy - 5.5, maxY: cy + 5.5 };
  });
  for (let i = 0; i < labelBoxes.length; i++) {
    for (let j = i + 1; j < labelBoxes.length; j++) {
      const a = labelBoxes[i];
      const b = labelBoxes[j];
      const overlaps = a.maxX > b.minX && a.minX < b.maxX && a.maxY > b.minY && a.minY < b.maxY;
      assert.equal(overlaps, false, `Manual labels overlapped: ${a.key} vs ${b.key}`);
    }
  }

  // Also ensure direct computeTidyClusterLayout without edges keeps original order stable
  const staticLayout = computeTidyClusterLayout(cNodes, '大型青贮牧场');
  assert.equal(staticLayout.size, cNodes.length);
});

test('Stage 2: multi-gutter river routing eliminates card self-slicing, bus riding, and fan-in crossings', () => {
  // Exact subgraph geometry from 大型青贮牧场 (c1):
  // 青绿饲料(599,356) -> 禾本科(599,478) -> [黑麦草(441,600)..., 须根系(678,600) -> 直根系(678,722) -> 主根(678,844)]
  const nodes = [
    { id: '以地定畜', parent: '牧场', isRoot: false, lx: 204, ly: 356 },
    { id: '以草定畜', parent: '以地定畜', isRoot: false, lx: 283, ly: 478 },
    { id: '青绿饲料', parent: '青贮', isRoot: false, lx: 599, ly: 356 },
    { id: '禾本科', parent: '青绿饲料', isRoot: false, lx: 599, ly: 478 },
    { id: '黑麦草', parent: '禾本科', isRoot: false, lx: 441, ly: 600 },
    { id: '覆盖作物', parent: '黑麦草', isRoot: false, lx: 441, ly: 722 },
    { id: '根瘤菌固氮', parent: '覆盖作物', isRoot: false, lx: 441, ly: 844 },
    { id: '须根系', parent: '禾本科', isRoot: false, lx: 678, ly: 600 },
    { id: '直根系', parent: '须根系', isRoot: false, lx: 678, ly: 722 },
    { id: '主根', parent: '直根系', isRoot: false, lx: 678, ly: 844 },
  ];
  const edges = [
    { id: 't1', from: '以地定畜', to: '以草定畜', label: '点词分化', cross: false },
    { id: 't2', from: '青绿饲料', to: '禾本科', label: '点词分化', cross: false },
    { id: 't3', from: '禾本科', to: '黑麦草', label: '点词分化', cross: false },
    { id: 't4', from: '黑麦草', to: '覆盖作物', label: '点词分化', cross: false },
    { id: 't5', from: '覆盖作物', to: '根瘤菌固氮', label: '点词分化', cross: false },
    { id: 't6', from: '禾本科', to: '须根系', label: '点词分化', cross: false },
    { id: 't7', from: '须根系', to: '直根系', label: '点词分化', cross: false },
    { id: 't8', from: '直根系', to: '主根', label: '点词分化', cross: false },
    { id: 'm1', from: '须根系', to: '以地定畜', label: '手动连线', cross: false },
    { id: 'm2', from: '青绿饲料', to: '主根', label: '手动连线', cross: false },
    { id: 'm3', from: '须根系', to: '主根', label: '手动连线', cross: false },
  ];

  const routed = routeClusterEdges(nodes, edges);
  const pFeedToRoot = routed.get('青绿饲料\0主根');
  const pFibToRoot = routed.get('须根系\0主根');
  const pFibToLand = routed.get('须根系\0以地定畜');
  assert.ok(pFeedToRoot && pFibToRoot && pFibToLand);

  // 1. 青绿饲料 -> 主根 must take the wide-open RIGHT gutter (> 741) with 0 tree crossings and NEVER slice through 青绿饲料
  assert.ok(
    pFeedToRoot.p0[0] > 599 + 60,
    `青绿饲料->主根 should exit RIGHT face of 青绿饲料, got p0=${JSON.stringify(pFeedToRoot.p0)}`,
  );
  assert.ok(
    pFeedToRoot.p3[0] > 678 + 60,
    `青绿饲料->主根 should enter RIGHT face of 主根, got p3=${JSON.stringify(pFeedToRoot.p3)}`,
  );

  // 2. 须根系 -> 以地定畜 must use a clean 2-bend side-gutter path (<= 6 chamfered pts) instead of riding on 禾本科's horizontal bus
  assert.ok(
    pFibToLand.pts.length <= 6,
    `须根系->以地定畜 should be a clean <=2-bend route, got ${pFibToLand.pts.length} pts`,
  );
  // Must exit LEFT face of 须根系 (not top face crowding 禾本科 -> 须根系)
  assert.ok(
    pFibToLand.p0[0] < 678 - 60,
    `须根系->以地定畜 should exit LEFT face of 须根系, got p0=${JSON.stringify(pFibToLand.p0)}`,
  );

  // 3. Pairwise check: NONE of the 3 manual links may cross each other!
  const segsOf = (poly) => {
    const out = [];
    for (let i = 0; i < poly.pts.length - 1; i++) {
      out.push([poly.pts[i], poly.pts[i + 1]]);
    }
    return out;
  };
  const cross2d = (a1, a2, b1, b2) => {
    if (
      Math.max(a1[0], a2[0]) <= Math.min(b1[0], b2[0]) + 1 ||
      Math.min(a1[0], a2[0]) >= Math.max(b1[0], b2[0]) - 1 ||
      Math.max(a1[1], a2[1]) <= Math.min(b1[1], b2[1]) + 1 ||
      Math.min(a1[1], a2[1]) >= Math.max(b1[1], b2[1]) - 1
    ) {
      return false;
    }
    const ccw = (p, q, r) => (r[1] - p[1]) * (q[0] - p[0]) > (q[1] - p[1]) * (r[0] - p[0]);
    return ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2);
  };
  const pairs = [
    ['青绿饲料->主根', pFeedToRoot, '须根系->主根', pFibToRoot],
    ['青绿饲料->主根', pFeedToRoot, '须根系->以地定畜', pFibToLand],
    ['须根系->主根', pFibToRoot, '须根系->以地定畜', pFibToLand],
  ];
  for (const [nA, polyA, nB, polyB] of pairs) {
    for (const [a1, a2] of segsOf(polyA)) {
      for (const [b1, b2] of segsOf(polyB)) {
        assert.equal(
          cross2d(a1, a2, b1, b2),
          false,
          `Manual edges crossed: ${nA} (${a1}->${a2}) vs ${nB} (${b1}->${b2})`,
        );
      }
    }
  }

  // 4. River-routing corner test: two vertical tracks approaching 主根 left face from above MUST NOT cross
  const leftFanInNodes = [
    { id: 'A', parent: null, isRoot: true, lx: 204, ly: 112 },
    { id: 'B', parent: 'A', isRoot: false, lx: 204, ly: 234 },
    { id: 'C', parent: 'B', isRoot: false, lx: 204, ly: 356 },
    { id: 'D', parent: 'C', isRoot: false, lx: 204, ly: 478 },
    { id: 'BlockR1', parent: 'A', isRoot: false, lx: 362, ly: 234 },
    { id: 'BlockR2', parent: 'BlockR1', isRoot: false, lx: 362, ly: 356 },
  ];
  const leftFanInEdges = [
    { id: 't1', from: 'A', to: 'B', label: '点词分化', cross: false },
    { id: 't2', from: 'B', to: 'C', label: '点词分化', cross: false },
    { id: 't3', from: 'C', to: 'D', label: '点词分化', cross: false },
    { id: 't4', from: 'A', to: 'BlockR1', label: '点词分化', cross: false },
    { id: 't5', from: 'BlockR1', to: 'BlockR2', label: '点词分化', cross: false },
    { id: 'm1', from: 'B', to: 'D', label: '手动连线', cross: false },
    { id: 'm2', from: 'A', to: 'D', label: '手动连线', cross: false },
  ];
  const fanRouted = routeClusterEdges(leftFanInNodes, leftFanInEdges);
  const pBD = fanRouted.get('B\0D');
  const pAD = fanRouted.get('A\0D');
  assert.ok(pBD && pAD);
  for (const [a1, a2] of segsOf(pBD)) {
    for (const [b1, b2] of segsOf(pAD)) {
      assert.equal(
        cross2d(a1, a2, b1, b2),
        false,
        `Nested same-side tracks crossed: B->D (${a1}->${a2}) vs A->D (${b1}->${b2})`,
      );
    }
  }
});

test('Stage 2: node notes support highlight append, manual edit/clear, TypeBox validation, and card NOTE indicator', () => {
  const { graph, transcripts } = createSeedWorkspace('stage2-notes-ws');
  const store = new CortexStore(graph, transcripts);
  const events = [];
  const unsub = store.subscribe((ev) => events.push(ev));

  const target = store.getNode('测地线');
  assert.ok(target);
  assert.equal(target.note, undefined);

  // Card without note has no NOTE badge
  const svgBefore = renderPhysicalCVNodeSvg(target, store.getNodeMetrics(target.id), target.id, false);
  assert.doesNotMatch(svgBefore, /· NOTE/);

  // 1. Highlight-append first snippet
  const appended1 = store.appendNodeNote('测地线', '  测地线是弯曲时空中自由落体物体的自然轨迹。  ');
  assert.ok(appended1);
  assert.equal(appended1.note, '测地线是弯曲时空中自由落体物体的自然轨迹。');

  // 2. Highlight-append second snippet joins cleanly with blank line
  const appended2 = store.appendNodeNote('测地线', '爱因斯坦等效原理将引力几何化。');
  assert.ok(appended2);
  assert.equal(
    appended2.note,
    '测地线是弯曲时空中自由落体物体的自然轨迹。\n\n爱因斯坦等效原理将引力几何化。',
  );

  // Card with note shows monospace NOTE indicator
  const svgWithNote = renderPhysicalCVNodeSvg(
    appended2,
    store.getNodeMetrics(appended2.id),
    appended2.id,
    false,
  );
  assert.match(svgWithNote, /· NOTE/);

  // 3. Direct manual edit works even on a node that never used highlight-append
  const editedRoot = store.setNodeNote('黑洞', '手动录入的核心总结：史瓦西半径决定事件视界边界。');
  assert.ok(editedRoot);
  assert.equal(editedRoot.note, '手动录入的核心总结：史瓦西半径决定事件视界边界。');
  const rootSvgWithNote = renderPhysicalCVNodeSvg(
    editedRoot,
    store.getNodeMetrics(editedRoot.id),
    editedRoot.id,
    false,
  );
  assert.match(rootSvgWithNote, /◆ ORIGIN · NOTE/);

  // 4. Clearing a note with whitespace cleanly deletes the optional property
  const cleared = store.setNodeNote('黑洞', '   \n  ');
  assert.ok(cleared);
  assert.equal(cleared.note, undefined);

  // 5. Emitted store events carry kind === 'note' and snapshot passes TypeBox validation
  const noteEvents = events.filter((e) => e.kind === 'note');
  assert.equal(noteEvents.length, 4);
  const snap = store.getGraphSnapshot();
  assert.equal(snap.nodes.find((n) => n.id === '测地线')?.note, appended2.note);
  assert.equal(snap.nodes.find((n) => n.id === '黑洞')?.note, undefined);

  unsub();
});
