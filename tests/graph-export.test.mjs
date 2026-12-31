import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CortexStore,
  MacroArrayView,
  buildExportFilename,
  buildGraphExportPayload,
  buildJsonCanvasDocument,
  createBlankWorkspace,
  createSeedWorkspace,
  escapeXml,
  serializeGraphToGraphML,
  serializeGraphToJsonCanvas,
} from '../dist/index.js';

function rectsOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function rectContains(outer, inner) {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function buildRichTestGraph() {
  const now = 1760000000000;
  return {
    version: 1,
    workspaceId: 'ws/alpha & beta <test>',
    activeNodeId: 'A & B <Core>',
    clusters: {
      c1: {
        id: 'c1',
        idx: 1,
        code: 'C-01',
        shortName: '核心 & <架构>',
        enTag: 'ARCH',
        slogan: 'ARCH // "Zero" & \'Safe\'',
        rootId: 'A & B <Core>',
        collapsed: true,
        workspaceTitle: 'Lab "One"',
        workspacePath: 'D:\\Labs\\One',
        w: 280,
        h: 186,
      },
      c2: {
        id: 'c2',
        idx: 2,
        code: 'C-02',
        shortName: '信号丢失扇区',
        enTag: 'LOST',
        slogan: 'LOST // Signal Lost Sector',
        rootId: '孤岛母体',
        collapsed: false,
        signalLost: true,
        w: 280,
        h: 186,
      },
    },
    nodes: [
      {
        id: 'A & B <Core>',
        sessionId: 'sess-c1-root',
        code: 'N-01',
        cluster: 'c1',
        isRoot: true,
        parent: null,
        title: '核心主题 <A & B> "root"',
        lx: 204,
        ly: 112,
        relGX: 0,
        relGY: -42,
        userTurns: 4,
        pinned: true,
        folded: false,
        sourceExcerpt: '摘录包含 <tag> & "quotes" 和 \'single\'',
        note: '第一行笔记\n第二行包含非法控制符\u0000\u0007与 & < > 符号',
        createdAt: now,
        updatedAt: now + 1000,
      },
      {
        id: '子节点 Alpha',
        sessionId: 'sess-c1-a',
        code: 'N-02',
        cluster: 'c1',
        isRoot: false,
        parent: 'A & B <Core>',
        title: '子节点 Alpha（衍生会话）',
        lx: 120,
        ly: 240,
        relGX: -60,
        relGY: 40,
        userTurns: 2,
        pinned: false,
        folded: false,
        spawnKind: '选词深化',
        sourceExcerpt: '来自父节点的一段来源摘录',
        createdAt: now + 100,
        updatedAt: now + 2000,
      },
      {
        id: '子节点 Beta',
        sessionId: 'sess-c1-b',
        code: 'N-03',
        cluster: 'c1',
        isRoot: false,
        parent: 'A & B <Core>',
        title: '子节点 Beta',
        lx: 300,
        ly: 240,
        relGX: 60,
        relGY: 40,
        userTurns: 0,
        pinned: false,
        folded: false,
        createdAt: now + 200,
        updatedAt: now + 2000,
      },
      {
        id: '孤岛母体',
        sessionId: 'sess-c2-root',
        code: 'N-01',
        cluster: 'c2',
        isRoot: true,
        parent: null,
        title: '孤岛母体（信号丢失）',
        lx: 204,
        ly: 112,
        relGX: 0,
        relGY: -42,
        userTurns: 1,
        pinned: false,
        folded: false,
        note: '保留的历史归档笔记',
        createdAt: now + 300,
        updatedAt: now + 3000,
      },
    ],
    edges: [
      {
        id: 'e-1',
        from: 'A & B <Core>',
        to: '子节点 Alpha',
        label: '衍生 <1>',
        cross: false,
      },
      {
        id: 'e-2',
        from: 'A & B <Core>',
        to: '子节点 Beta',
        label: '衍生 & 2',
        cross: false,
      },
      {
        id: 'e-cross-1',
        from: '子节点 Alpha',
        to: '孤岛母体',
        label: '跨区共振 "Bridge"',
        cross: true,
      },
      {
        id: 'e-dangling',
        from: '子节点 Alpha',
        to: '不存在的节点',
        label: '悬空边应被过滤',
        cross: false,
      },
    ],
  };
}

test('Graph Export: escapeXml escapes all 5 XML entities and strips illegal control characters', () => {
  const input = 'A & B <tag attr="x"> \'ok\' \u0000\u0007\u000B\u001F\n\t';
  const escaped = escapeXml(input);
  assert.equal(escaped, 'A &amp; B &lt;tag attr=&quot;x&quot;&gt; &apos;ok&apos; \n\t');
  assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(escaped), false);
});

test('Graph Export: GraphML 1.0 preserves structure, metadata, XML escaping, keys, and cross-sector bridges', () => {
  const graph = buildRichTestGraph();
  const xml = serializeGraphToGraphML(graph, { topologyMode: 'matrix' });

  // 1. Standard XML header & GraphML 1.0 namespace
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<graphml xmlns="http://graphml.graphdrawing.org/xmlns"'));
  assert.ok(xml.includes('edgedefault="directed"'));
  assert.ok(xml.trimEnd().endsWith('</graphml>'));

  // 2. Every <data key="..."> references a declared <key id="...">
  const declaredKeys = new Set([...xml.matchAll(/<key\s+id="([^"]+)"/g)].map((m) => m[1]));
  const usedKeys = [...xml.matchAll(/<data\s+key="([^"]+)">/g)].map((m) => m[1]);
  assert.ok(declaredKeys.size >= 25, 'Should declare full metadata key set');
  assert.ok(usedKeys.length > 0);
  for (const key of usedKeys) {
    assert.ok(declaredKeys.has(key), `Undeclared GraphML key referenced: ${key}`);
  }

  // 3. Exact node and valid edge counts (dangling edge excluded)
  const nodeMatches = [...xml.matchAll(/<node\s+id="([^"]+)">/g)];
  const edgeMatches = [...xml.matchAll(/<edge\s+id="([^"]+)"\s+source="([^"]+)"\s+target="([^"]+)">/g)];
  assert.equal(nodeMatches.length, 4);
  assert.equal(edgeMatches.length, 3);

  const nodeIdSet = new Set(nodeMatches.map((m) => m[1]));
  for (const edge of edgeMatches) {
    assert.ok(nodeIdSet.has(edge[2]), `Edge source missing from nodes: ${edge[2]}`);
    assert.ok(nodeIdSet.has(edge[3]), `Edge target missing from nodes: ${edge[3]}`);
  }

  // 4. XML escaping integrity & metadata preservation
  assert.ok(xml.includes('<node id="A &amp; B &lt;Core&gt;">'));
  assert.ok(xml.includes('<data key="n_title">核心主题 &lt;A &amp; B&gt; &quot;root&quot;</data>'));
  assert.ok(xml.includes('<data key="n_source_excerpt">摘录包含 &lt;tag&gt; &amp; &quot;quotes&quot; 和 &apos;single&apos;</data>'));
  assert.ok(xml.includes('<data key="n_note">第一行笔记\n第二行包含非法控制符与 &amp; &lt; &gt; 符号</data>'));
  assert.ok(xml.includes('<data key="n_signal_lost">true</data>'));
  assert.ok(xml.includes('<data key="n_pinned">true</data>'));
  assert.ok(xml.includes('<data key="n_is_root">true</data>'));
  assert.ok(xml.includes('<data key="e_kind">derivation</data>'));
  assert.ok(xml.includes('<data key="e_kind">cross-sector-bridge</data>'));
  assert.ok(xml.includes('<data key="e_cross">true</data>'));
  assert.ok(xml.includes('<data key="e_label">跨区共振 &quot;Bridge&quot;</data>'));
  assert.ok(xml.includes('<data key="n_x">'));
  assert.ok(xml.includes('<data key="n_y">'));
  assert.equal(xml.includes('不存在的节点'), false);
  assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(xml), false);

  // 5. No unescaped raw ampersands anywhere in XML
  const rawAmp = xml.match(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g);
  assert.equal(rawAmp, null, `Found unescaped ampersands: ${JSON.stringify(rawAmp)}`);
});

test('Graph Export: JSON Canvas 1.0 obeys spec fields, strict containment, zero overlap, and cross-bridge styling', () => {
  const graph = buildRichTestGraph();
  const rawJson = serializeGraphToJsonCanvas(graph);
  const canvas = JSON.parse(rawJson);

  assert.ok(Array.isArray(canvas.nodes));
  assert.ok(Array.isArray(canvas.edges));

  const groups = canvas.nodes.filter((n) => n.type === 'group');
  const texts = canvas.nodes.filter((n) => n.type === 'text');
  assert.equal(groups.length, 2);
  assert.equal(texts.length, 4);
  assert.equal(canvas.nodes.length, groups.length + texts.length);

  // Group nodes MUST come before text nodes for proper Obsidian z-order
  const firstTextIdx = canvas.nodes.findIndex((n) => n.type === 'text');
  const lastGroupIdx = canvas.nodes.findLastIndex((n) => n.type === 'group');
  assert.ok(lastGroupIdx < firstTextIdx, 'All group nodes should precede text nodes');

  // Unique IDs & integer coordinates & valid colors
  const validPresetColors = new Set(['1', '2', '3', '4', '5', '6']);
  const seenNodeIds = new Set();
  for (const node of canvas.nodes) {
    assert.equal(typeof node.id, 'string');
    assert.ok(node.id.length > 0);
    assert.equal(seenNodeIds.has(node.id), false, `Duplicate canvas node id: ${node.id}`);
    seenNodeIds.add(node.id);
    assert.ok(Number.isInteger(node.x) && Number.isInteger(node.y));
    assert.ok(Number.isInteger(node.width) && node.width > 0);
    assert.ok(Number.isInteger(node.height) && node.height > 0);
    if (node.color !== undefined) {
      assert.ok(
        validPresetColors.has(node.color) || /^#[0-9a-fA-F]{6}$/.test(node.color),
        `Invalid JSON Canvas color: ${node.color}`,
      );
    }
  }

  // Every text card contains clean Markdown with heading, code, note/excerpt, and lies inside its group
  const c1Group = groups.find((g) => g.label.includes('C-01'));
  const c2Group = groups.find((g) => g.label.includes('C-02'));
  assert.ok(c1Group && c2Group);
  assert.equal(c2Group.color, '1', 'Signal-lost group should use red preset color');
  assert.ok(c2Group.label.includes('[SIGNAL LOST]'));

  const rootCard = texts.find((t) => t.text.includes('### A & B <Core>'));
  assert.ok(rootCard);
  assert.ok(rootCard.text.includes('[ORIGIN / PINNED]'));
  assert.ok(rootCard.text.includes('`N-01`'));
  assert.ok(rootCard.text.includes('> 摘录包含'));
  assert.ok(rootCard.text.includes('**NOTE**'));
  assert.ok(rectContains(c1Group, rootCard));

  const lostCard = texts.find((t) => t.text.includes('### 孤岛母体'));
  assert.ok(lostCard);
  assert.ok(lostCard.text.includes('SIGNAL LOST'));
  assert.ok(rectContains(c2Group, lostCard));

  // Zero overlap between groups and between all text cards
  assert.equal(rectsOverlap(c1Group, c2Group), false);
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      assert.equal(
        rectsOverlap(texts[i], texts[j]),
        false,
        `Text cards overlapped: ${texts[i].id} vs ${texts[j].id}`,
      );
    }
  }

  // Edges: dangling edge filtered out, valid sides/ends, cross-sector bridge has distinct color
  assert.equal(canvas.edges.length, 3);
  const validSides = new Set(['top', 'right', 'bottom', 'left']);
  const validEnds = new Set(['none', 'arrow']);
  const crossEdges = canvas.edges.filter((e) => e.color === '2');
  const normalEdges = canvas.edges.filter((e) => e.color === undefined);
  assert.equal(crossEdges.length, 1);
  assert.equal(normalEdges.length, 2);
  assert.equal(crossEdges[0].label, '跨区共振 "Bridge"');

  for (const edge of canvas.edges) {
    assert.ok(seenNodeIds.has(edge.fromNode));
    assert.ok(seenNodeIds.has(edge.toNode));
    assert.ok(validSides.has(edge.fromSide));
    assert.ok(validSides.has(edge.toSide));
    assert.ok(validEnds.has(edge.fromEnd));
    assert.ok(validEnds.has(edge.toEnd));
  }
});

test('Graph Export: 32-sector full seed workspace exports cleanly with strict zero overlap in JSON Canvas', () => {
  const { graph } = createSeedWorkspace('seed-export-ws');
  const canvas = buildJsonCanvasDocument(graph);

  const groups = canvas.nodes.filter((n) => n.type === 'group');
  const texts = canvas.nodes.filter((n) => n.type === 'text');

  assert.equal(groups.length, Object.keys(graph.clusters).length);
  assert.equal(texts.length, graph.nodes.length);
  assert.equal(canvas.edges.length, graph.edges.length);

  // Every pair of groups must be non-overlapping
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      assert.equal(
        rectsOverlap(groups[i], groups[j]),
        false,
        `Seed groups overlapped: ${groups[i].id} vs ${groups[j].id}`,
      );
    }
  }

  // Every pair of text cards must be non-overlapping
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      assert.equal(
        rectsOverlap(texts[i], texts[j]),
        false,
        `Seed text cards overlapped: ${texts[i].id} vs ${texts[j].id}`,
      );
    }
  }

  // Every text card must sit completely inside at least one group (its owning group)
  for (const card of texts) {
    const insideAny = groups.some((g) => rectContains(g, card));
    assert.ok(insideAny, `Card ${card.id} lies outside its enclosing group`);
  }

  const graphml = serializeGraphToGraphML(graph, { topologyMode: 'constellation' });
  const xmlNodeCount = [...graphml.matchAll(/<node\s+id="/g)].length;
  const xmlEdgeCount = [...graphml.matchAll(/<edge\s+id="/g)].length;
  assert.equal(xmlNodeCount, graph.nodes.length);
  assert.equal(xmlEdgeCount, graph.edges.length);
});

test('Graph Export: empty workspace boundary cases and deterministic payload metadata', () => {
  const { graph } = createBlankWorkspace('empty/ws?test');
  const fixedDate = new Date(2026, 11, 31, 14, 5, 9);

  const gmlPayload = buildGraphExportPayload(graph, 'graphml', { exportedAt: fixedDate });
  assert.equal(gmlPayload.format, 'graphml');
  assert.equal(gmlPayload.filename, 'cortex-cv-empty-ws-test-20261231-140509.graphml');
  assert.equal(gmlPayload.mimeType, 'application/graphml+xml;charset=utf-8');
  assert.deepEqual(gmlPayload.stats, {
    clusterCount: 0,
    nodeCount: 0,
    edgeCount: 0,
    crossEdgeCount: 0,
  });
  assert.ok(gmlPayload.content.includes('<data key="g_node_count">0</data>'));
  assert.equal(gmlPayload.content.includes('<node '), false);
  assert.equal(gmlPayload.content.includes('<edge '), false);

  const canvasPayload = buildGraphExportPayload(graph, 'json-canvas', { exportedAt: fixedDate });
  assert.equal(canvasPayload.format, 'json-canvas');
  assert.equal(canvasPayload.filename, 'cortex-cv-empty-ws-test-20261231-140509.canvas');
  assert.equal(canvasPayload.mimeType, 'application/json;charset=utf-8');
  assert.deepEqual(JSON.parse(canvasPayload.content), { nodes: [], edges: [] });

  assert.equal(
    buildExportFilename(graph, 'graphml', fixedDate),
    'cortex-cv-empty-ws-test-20261231-140509.graphml',
  );
});

test('Graph Export: MacroArrayView rejects empty graph export and triggers host-compatible download on populated graph', () => {
  const { graph: blankGraph, transcripts: blankTr } = createBlankWorkspace('empty-macro-ui');
  const blankStore = new CortexStore(blankGraph, blankTr);
  const blankToasts = [];
  const stubOverlay = {
    classList: { contains: () => false, add: () => {}, remove: () => {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    ownerDocument: {
      defaultView: null,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  };

  const blankView = new MacroArrayView(stubOverlay, blankStore, {
    onTeleportClose: () => {},
    onToast: (msg, tone) => blankToasts.push({ msg, tone }),
    onInteract: () => {},
  });

  blankView.exportGraph('graphml');
  blankView.exportGraph('json-canvas');

  assert.equal(blankToasts.length, 2);
  assert.equal(blankToasts[0].tone, 'warn');
  assert.ok(blankToasts[0].msg.includes('EXPORT_EMPTY'));
  assert.equal(blankToasts[1].tone, 'warn');
  assert.ok(blankToasts[1].msg.includes('EXPORT_EMPTY'));

  // Populated graph download flow via host ownerDocument
  const richGraph = buildRichTestGraph();
  const richStore = new CortexStore(richGraph, {});
  const downloads = [];
  const revokedUrls = [];
  const successToasts = [];

  const mockDoc = {
    body: {
      appendChild: (el) => {
        el._appended = true;
      },
    },
    createElement: (tag) => {
      assert.equal(tag, 'a');
      return {
        href: '',
        download: '',
        rel: '',
        style: {},
        _appended: false,
        _removed: false,
        click() {
          downloads.push({ href: this.href, download: this.download, appended: this._appended });
        },
        remove() {
          this._removed = true;
        },
      };
    },
    defaultView: {
      Blob,
      URL: {
        createObjectURL: () => `blob:cortex-test-${downloads.length + 1}`,
        revokeObjectURL: (u) => revokedUrls.push(u),
      },
      setTimeout: (fn) => {
        fn();
        return 1;
      },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const richView = new MacroArrayView(
    { ...stubOverlay, ownerDocument: mockDoc },
    richStore,
    {
      onTeleportClose: () => {},
      onToast: (msg, tone) => successToasts.push({ msg, tone }),
      onInteract: () => {},
    },
  );

  richView.exportGraph('graphml');
  richView.exportGraph('json-canvas');

  assert.equal(downloads.length, 2);
  assert.ok(downloads[0].download.endsWith('.graphml'));
  assert.equal(downloads[0].appended, true);
  assert.ok(downloads[1].download.endsWith('.canvas'));
  assert.equal(downloads[1].appended, true);
  assert.deepEqual(revokedUrls, ['blob:cortex-test-1', 'blob:cortex-test-2']);
  assert.equal(successToasts.length, 2);
  assert.ok(successToasts[0].msg.includes('EXPORT_DONE'));
  assert.ok(successToasts[0].msg.includes('GraphML (.graphml)'));
  assert.ok(successToasts[1].msg.includes('JSON Canvas (.canvas)'));
  assert.ok(successToasts[1].msg.includes('1 跨区桥'));
});
