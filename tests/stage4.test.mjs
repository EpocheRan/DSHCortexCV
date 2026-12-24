import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  COLLAPSED_CLUSTER_H,
  COLLAPSED_CLUSTER_W,
  HOT_FRAME_INTERVAL_MS,
  IDLE_FRAME_INTERVAL_MS,
  computeAutoFitCamera,
  computeFractalLOD,
  computeGlobalLayoutTargets,
  computeOpticFrameIntervalMs,
  createSeedWorkspace,
  isMacroBeaconMode,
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
  assert.match(clientCode, /window\.__ModuleLoader__\.load\(\{ id: "dsh-explore"/);
  assert.match(clientCode, /sidebarRightTabs/);
  // Ensure Cordis client lifecycle exports (name, inject, apply) are preserved
  assert.match(clientCode, /name:\s*\(\)\s*=>\s*name/);
  assert.match(clientCode, /inject:\s*\(\)\s*=>\s*inject/);
  assert.match(clientCode, /apply:\s*\(\)\s*=>\s*apply/);

  const workbenchCode = await fs.readFile(path.resolve('dist/workbench.js'), 'utf8');
  assert.ok(workbenchCode.length > 5000);
});
