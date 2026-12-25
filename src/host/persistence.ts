import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  assertValidSessionTranscript,
  assertValidWorkspaceGraph,
  type GraphEdge,
  type GraphNode,
  type SectorCluster,
  type SessionTranscript,
  type WorkspaceGraph,
} from '../contracts/graph.schema.js';
import { resolveCortexDataDir } from './settings-store.js';

export const KNOWLEDGE_DIR_NAME = '.dsh-knowledge';
export const GRAPH_FILE_NAME = 'graph.json';
const GRAPH_BACKUP_FILE_NAME = 'graph.backup.json';
export const SESSIONS_FILE_NAME = 'sessions.json';
const MIGRATION_STATE_FILE_NAME = 'migration-state.json';

export interface LegacyWorkspaceSource {
  readonly path: string;
  readonly title?: string;
}

export interface GlobalMergeResult {
  readonly graph: WorkspaceGraph;
  readonly transcripts: Record<string, SessionTranscript>;
  readonly importedClusters: number;
  readonly importedNodes: number;
  readonly importedNotes: number;
}

export interface GlobalMigrationSummary {
  readonly graph: WorkspaceGraph | null;
  readonly transcripts: Record<string, SessionTranscript>;
  readonly migratedWorkspaceCount: number;
  readonly importedClusters: number;
  readonly importedNodes: number;
  readonly importedNotes: number;
}

interface MigrationRecord {
  readonly path: string;
  readonly title: string;
  readonly migratedAt: number;
  readonly importedClusters: number;
  readonly importedNodes: number;
  readonly importedNotes: number;
}

interface MigrationStateFile {
  readonly version: number;
  readonly migratedWorkspaces: Record<string, MigrationRecord>;
}

export function resolveKnowledgePaths(workspaceRoot: string): {
  readonly dirPath: string;
  readonly graphPath: string;
  readonly graphBackupPath: string;
  readonly sessionsPath: string;
} {
  const dirPath = path.join(workspaceRoot, KNOWLEDGE_DIR_NAME);
  return {
    dirPath,
    graphPath: path.join(dirPath, GRAPH_FILE_NAME),
    graphBackupPath: path.join(dirPath, GRAPH_BACKUP_FILE_NAME),
    sessionsPath: path.join(dirPath, SESSIONS_FILE_NAME),
  };
}

export function resolveGlobalKnowledgePaths(customDataDir?: string): {
  readonly dirPath: string;
  readonly graphPath: string;
  readonly graphBackupPath: string;
  readonly sessionsPath: string;
  readonly migrationStatePath: string;
} {
  const dirPath = resolveCortexDataDir(customDataDir);
  return {
    dirPath,
    graphPath: path.join(dirPath, GRAPH_FILE_NAME),
    graphBackupPath: path.join(dirPath, GRAPH_BACKUP_FILE_NAME),
    sessionsPath: path.join(dirPath, SESSIONS_FILE_NAME),
    migrationStatePath: path.join(dirPath, MIGRATION_STATE_FILE_NAME),
  };
}

async function atomicWriteJson(targetPath: string, payload: unknown): Promise<void> {
  const dir = path.dirname(targetPath);
  await mkdir(dir, { recursive: true });
  const tempPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  try {
    await writeFile(tempPath, serialized, 'utf8');
    await rename(tempPath, targetPath);
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

async function loadGraphFromFile(graphPath: string): Promise<WorkspaceGraph | null> {
  try {
    const raw = await readFile(graphPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return assertValidWorkspaceGraph(parsed);
  } catch (err) {
    if (isEnoent(err)) return null;
    throw err;
  }
}

async function loadTranscriptsFromFile(
  sessionsPath: string,
): Promise<Record<string, SessionTranscript>> {
  try {
    const raw = await readFile(sessionsPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('sessions.json must be a record of SessionTranscript');
    }
    const out: Record<string, SessionTranscript> = {};
    for (const [sid, val] of Object.entries(parsed)) {
      out[sid] = assertValidSessionTranscript(val);
    }
    return out;
  } catch (err) {
    if (isEnoent(err)) return {};
    throw err;
  }
}

async function saveTranscriptsToFile(
  sessionsPath: string,
  transcripts: Readonly<Record<string, SessionTranscript>>,
): Promise<void> {
  const validated: Record<string, SessionTranscript> = {};
  for (const [sid, tr] of Object.entries(transcripts)) {
    validated[sid] = assertValidSessionTranscript(tr);
  }
  await atomicWriteJson(sessionsPath, validated);
}

export async function loadWorkspaceGraph(workspaceRoot: string): Promise<WorkspaceGraph | null> {
  const { graphPath } = resolveKnowledgePaths(workspaceRoot);
  return loadGraphFromFile(graphPath);
}

export async function saveWorkspaceGraph(
  workspaceRoot: string,
  graph: WorkspaceGraph,
): Promise<WorkspaceGraph> {
  const validated = assertValidWorkspaceGraph(graph);
  const { graphPath } = resolveKnowledgePaths(workspaceRoot);
  await atomicWriteJson(graphPath, validated);
  return validated;
}

export async function backupWorkspaceGraph(
  workspaceRoot: string,
  graph: WorkspaceGraph,
): Promise<void> {
  if (graph.nodes.length === 0) return;
  const validated = assertValidWorkspaceGraph(graph);
  const { graphBackupPath } = resolveKnowledgePaths(workspaceRoot);
  await atomicWriteJson(graphBackupPath, validated);
}

export async function loadSessionTranscripts(
  workspaceRoot: string,
): Promise<Record<string, SessionTranscript>> {
  const { sessionsPath } = resolveKnowledgePaths(workspaceRoot);
  return loadTranscriptsFromFile(sessionsPath);
}

export async function saveSessionTranscripts(
  workspaceRoot: string,
  transcripts: Readonly<Record<string, SessionTranscript>>,
): Promise<void> {
  const { sessionsPath } = resolveKnowledgePaths(workspaceRoot);
  await saveTranscriptsToFile(sessionsPath, transcripts);
}

export async function loadGlobalGraph(customDataDir?: string): Promise<WorkspaceGraph | null> {
  const { graphPath } = resolveGlobalKnowledgePaths(customDataDir);
  return loadGraphFromFile(graphPath);
}

export async function saveGlobalGraph(
  graph: WorkspaceGraph,
  customDataDir?: string,
): Promise<WorkspaceGraph> {
  const validated = assertValidWorkspaceGraph(graph);
  const { graphPath } = resolveGlobalKnowledgePaths(customDataDir);
  await atomicWriteJson(graphPath, validated);
  return validated;
}

export async function backupGlobalGraph(
  graph: WorkspaceGraph,
  customDataDir?: string,
): Promise<void> {
  if (graph.nodes.length === 0) return;
  const validated = assertValidWorkspaceGraph(graph);
  const { graphBackupPath } = resolveGlobalKnowledgePaths(customDataDir);
  await atomicWriteJson(graphBackupPath, validated);
}

export async function loadGlobalTranscripts(
  customDataDir?: string,
): Promise<Record<string, SessionTranscript>> {
  const { sessionsPath } = resolveGlobalKnowledgePaths(customDataDir);
  return loadTranscriptsFromFile(sessionsPath);
}

export async function saveGlobalTranscripts(
  transcripts: Readonly<Record<string, SessionTranscript>>,
  customDataDir?: string,
): Promise<void> {
  const { sessionsPath } = resolveGlobalKnowledgePaths(customDataDir);
  await saveTranscriptsToFile(sessionsPath, transcripts);
}

function normalizeWorkspaceKey(workspacePath: string): string {
  const resolved = path.resolve(workspacePath).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export async function discoverDshRegisteredWorkspacesFromDisk(
  customWorkspaceJsonPath?: string,
): Promise<LegacyWorkspaceSource[]> {
  const filePath =
    customWorkspaceJsonPath && customWorkspaceJsonPath.trim().length > 0
      ? customWorkspaceJsonPath.trim()
      : path.join(os.homedir(), '.dsh', 'storages', 'workspace.json');
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as {
      tables?: {
        workspaces?: Record<string, { path?: unknown; title?: unknown }>;
      };
    };
    const workspaces = parsed?.tables?.workspaces;
    if (!workspaces || typeof workspaces !== 'object') return [];
    const results: LegacyWorkspaceSource[] = [];
    for (const entry of Object.values(workspaces)) {
      if (entry && typeof entry.path === 'string' && entry.path.trim().length > 0) {
        const wsPath = entry.path.trim();
        const title =
          typeof entry.title === 'string' && entry.title.trim().length > 0
            ? entry.title.trim()
            : path.basename(wsPath);
        results.push({ path: wsPath, title });
      }
    }
    return results;
  } catch {
    return [];
  }
}

export async function loadDshArchivedSessionIdsFromDisk(
  customWorkspaceJsonPath?: string,
): Promise<Set<string>> {
  const filePath =
    customWorkspaceJsonPath && customWorkspaceJsonPath.trim().length > 0
      ? customWorkspaceJsonPath.trim()
      : path.join(os.homedir(), '.dsh', 'storages', 'workspace.json');
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as {
      global?: {
        archivedSessionIds?: unknown;
      };
    };
    const archived = parsed?.global?.archivedSessionIds;
    if (!Array.isArray(archived)) return new Set();
    return new Set(archived.filter((id): id is string => typeof id === 'string' && id.length > 0));
  } catch {
    return new Set();
  }
}

export function mergeWorkspaceGraphIntoGlobal(
  baseGraph: WorkspaceGraph,
  baseTranscripts: Readonly<Record<string, SessionTranscript>>,
  sourceGraph: WorkspaceGraph,
  sourceTranscripts: Readonly<Record<string, SessionTranscript>>,
  sourceMeta: { readonly workspacePath?: string; readonly workspaceTitle?: string } = {},
): GlobalMergeResult {
  const mergedClusters: Record<string, SectorCluster> = {};
  for (const [cid, cl] of Object.entries(baseGraph.clusters)) {
    mergedClusters[cid] = { ...cl };
  }
  const mergedNodes: GraphNode[] = baseGraph.nodes.map((n) => ({ ...n }));
  const mergedEdges: GraphEdge[] = baseGraph.edges.map((e) => ({ ...e }));
  const mergedTranscripts: Record<string, SessionTranscript> = { ...baseTranscripts };

  const existingClusterIds = new Set<string>(Object.keys(mergedClusters));
  const existingNodeIds = new Set<string>(mergedNodes.map((n) => n.id));
  const existingEdgeIds = new Set<string>(mergedEdges.map((e) => e.id));
  const existingNodesBySessionId = new Map<string, GraphNode>();
  const existingRootSessionIds = new Set<string>();
  for (const n of mergedNodes) {
    if (n.sessionId && !n.sessionId.startsWith('sess-')) {
      existingNodesBySessionId.set(n.sessionId, n);
      if (n.isRoot) existingRootSessionIds.add(n.sessionId);
    }
  }

  let maxIdx = 0;
  for (const cl of Object.values(mergedClusters)) {
    if (cl.idx > maxIdx) maxIdx = cl.idx;
  }

  const nodeIdMap = new Map<string, string>();
  const importedClusterIds = new Set<string>();
  let importedClusters = 0;
  let importedNodes = 0;
  let importedNotes = 0;

  const cleanWsPath = sourceMeta.workspacePath?.trim() || undefined;
  const cleanWsTitle =
    sourceMeta.workspaceTitle?.trim() ||
    (cleanWsPath ? path.basename(cleanWsPath) : undefined) ||
    (sourceGraph.workspaceId && sourceGraph.workspaceId !== 'global'
      ? sourceGraph.workspaceId
      : undefined);

  const sortedSourceClusters = Object.values(sourceGraph.clusters).sort((a, b) => a.idx - b.idx);
  for (const srcCl of sortedSourceClusters) {
    const srcClusterNodes = sourceGraph.nodes.filter((n) => n.cluster === srcCl.id);
    if (srcClusterNodes.length === 0) continue;

    const srcRoot =
      srcClusterNodes.find((n) => n.isRoot) ?? srcClusterNodes.find((n) => n.id === srcCl.rootId);
    if (srcRoot && !srcRoot.sessionId.startsWith('sess-') && existingRootSessionIds.has(srcRoot.sessionId)) {
      // Sector already exists in global graph: backfill any missing notes by sessionId without duplicating
      for (const sn of srcClusterNodes) {
        if (!sn.note || !sn.note.trim()) continue;
        const targetNode = existingNodesBySessionId.get(sn.sessionId);
        if (targetNode && (!targetNode.note || !targetNode.note.trim())) {
          targetNode.note = sn.note;
          importedNotes += 1;
        }
      }
      continue;
    }

    maxIdx += 1;
    let newClusterId = `c${maxIdx}`;
    let suffix = maxIdx;
    while (existingClusterIds.has(newClusterId)) {
      suffix += 1;
      newClusterId = `c${suffix}`;
    }
    existingClusterIds.add(newClusterId);
    const newCode = `C-${String(maxIdx).padStart(2, '0')}`;

    const localIdMap = new Map<string, string>();
    for (const sn of srcClusterNodes) {
      let candidateId = sn.id;
      if (existingNodeIds.has(candidateId)) {
        candidateId = `${sn.id}·${newCode}`;
        let n = 2;
        while (existingNodeIds.has(candidateId)) {
          candidateId = `${sn.id}·${newCode}-${n++}`;
        }
      }
      existingNodeIds.add(candidateId);
      localIdMap.set(sn.id, candidateId);
      nodeIdMap.set(sn.id, candidateId);
    }

    const mappedRootId = localIdMap.get(srcCl.rootId) ?? srcCl.rootId;
    const resolvedWsPath = srcCl.workspacePath ?? cleanWsPath;
    const resolvedWsTitle = srcCl.workspaceTitle ?? cleanWsTitle;
    const nextCluster: SectorCluster = {
      ...srcCl,
      id: newClusterId,
      idx: maxIdx,
      code: newCode,
      rootId: mappedRootId,
      ...(resolvedWsPath ? { workspacePath: resolvedWsPath } : {}),
      ...(resolvedWsTitle ? { workspaceTitle: resolvedWsTitle } : {}),
    };
    mergedClusters[newClusterId] = nextCluster;
    importedClusterIds.add(srcCl.id);
    importedClusters += 1;

    for (const sn of srcClusterNodes) {
      const mappedId = localIdMap.get(sn.id) ?? sn.id;
      const mappedParent = sn.parent !== null ? (localIdMap.get(sn.parent) ?? sn.parent) : null;
      const nextNode: GraphNode = {
        ...sn,
        id: mappedId,
        cluster: newClusterId,
        parent: mappedParent,
      };
      mergedNodes.push(nextNode);
      importedNodes += 1;
      if (nextNode.note && nextNode.note.trim().length > 0) {
        importedNotes += 1;
      }
      if (nextNode.sessionId && !nextNode.sessionId.startsWith('sess-')) {
        existingNodesBySessionId.set(nextNode.sessionId, nextNode);
        if (nextNode.isRoot) existingRootSessionIds.add(nextNode.sessionId);
      }
    }
  }

  for (const srcEdge of sourceGraph.edges) {
    const mappedFrom = nodeIdMap.get(srcEdge.from);
    const mappedTo = nodeIdMap.get(srcEdge.to);
    if (!mappedFrom || !mappedTo) continue;

    const alreadyHasEdge = mergedEdges.some(
      (e) => e.from === mappedFrom && e.to === mappedTo && e.label === srcEdge.label,
    );
    if (alreadyHasEdge) continue;

    let edgeId = srcEdge.id;
    let seq = 2;
    while (existingEdgeIds.has(edgeId)) {
      edgeId = `${srcEdge.id}-${seq++}`;
    }
    existingEdgeIds.add(edgeId);

    const fromNode = mergedNodes.find((n) => n.id === mappedFrom);
    const toNode = mergedNodes.find((n) => n.id === mappedTo);
    const isCross =
      fromNode && toNode ? fromNode.cluster !== toNode.cluster : srcEdge.cross;

    mergedEdges.push({
      ...srcEdge,
      id: edgeId,
      from: mappedFrom,
      to: mappedTo,
      cross: isCross,
    });
  }

  for (const [sid, tr] of Object.entries(sourceTranscripts)) {
    const existingTr = mergedTranscripts[sid];
    if (!existingTr || (existingTr.messages.length === 0 && tr.messages.length > 0)) {
      mergedTranscripts[sid] = assertValidSessionTranscript(tr);
    }
  }

  let activeNodeId = baseGraph.activeNodeId;
  if (!activeNodeId || !mergedNodes.some((n) => n.id === activeNodeId)) {
    const mappedSourceActive = sourceGraph.activeNodeId
      ? nodeIdMap.get(sourceGraph.activeNodeId)
      : undefined;
    activeNodeId =
      (mappedSourceActive && mergedNodes.some((n) => n.id === mappedSourceActive)
        ? mappedSourceActive
        : mergedNodes[0]?.id) ?? '';
  }

  const nextGraph = assertValidWorkspaceGraph({
    version: Math.max(1, baseGraph.version),
    workspaceId: 'global',
    activeNodeId,
    clusters: mergedClusters,
    nodes: mergedNodes,
    edges: mergedEdges,
  });

  return {
    graph: nextGraph,
    transcripts: mergedTranscripts,
    importedClusters,
    importedNodes,
    importedNotes,
  };
}

async function loadMigrationState(migrationStatePath: string): Promise<MigrationStateFile> {
  try {
    const raw = await readFile(migrationStatePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<MigrationStateFile>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.migratedWorkspaces &&
      typeof parsed.migratedWorkspaces === 'object'
    ) {
      return {
        version: 1,
        migratedWorkspaces: { ...parsed.migratedWorkspaces },
      };
    }
  } catch {
    // Missing or unreadable migration state starts fresh
  }
  return { version: 1, migratedWorkspaces: {} };
}

export async function migrateLegacyWorkspacesIntoGlobal(
  sources: readonly LegacyWorkspaceSource[],
  customDataDir?: string,
): Promise<GlobalMigrationSummary> {
  const paths = resolveGlobalKnowledgePaths(customDataDir);
  const existingGraph = await loadGlobalGraph(customDataDir);
  const existingTranscripts = await loadGlobalTranscripts(customDataDir);
  const state = await loadMigrationState(paths.migrationStatePath);

  const seenKeys = new Set<string>();
  const candidates: LegacyWorkspaceSource[] = [];
  for (const src of sources) {
    if (!src.path || !src.path.trim()) continue;
    const key = normalizeWorkspaceKey(src.path);
    if (seenKeys.has(key) || state.migratedWorkspaces[key]) continue;
    seenKeys.add(key);
    candidates.push({
      path: src.path.trim(),
      title: src.title?.trim() || path.basename(src.path.trim()),
    });
  }

  let currentGraph: WorkspaceGraph = existingGraph ?? {
    version: 1,
    workspaceId: 'global',
    activeNodeId: '',
    clusters: {},
    nodes: [],
    edges: [],
  };
  let currentTranscripts: Record<string, SessionTranscript> = { ...existingTranscripts };
  let migratedWorkspaceCount = 0;
  let totalClusters = 0;
  let totalNodes = 0;
  let totalNotes = 0;
  const nextMigratedMap: Record<string, MigrationRecord> = { ...state.migratedWorkspaces };

  for (const src of candidates) {
    let legacyGraph: WorkspaceGraph | null = null;
    try {
      legacyGraph = await loadWorkspaceGraph(src.path);
    } catch {
      legacyGraph = null;
    }
    if (!legacyGraph) continue;
    if (Object.keys(legacyGraph.clusters).length === 0 && legacyGraph.nodes.length === 0) {
      continue;
    }
    const legacyTranscripts = await loadSessionTranscripts(src.path).catch(() => ({}));
    const merged = mergeWorkspaceGraphIntoGlobal(
      currentGraph,
      currentTranscripts,
      legacyGraph,
      legacyTranscripts,
      {
        workspacePath: src.path,
        ...(src.title ? { workspaceTitle: src.title } : {}),
      },
    );
    currentGraph = merged.graph;
    currentTranscripts = merged.transcripts;
    migratedWorkspaceCount += 1;
    totalClusters += merged.importedClusters;
    totalNodes += merged.importedNodes;
    totalNotes += merged.importedNotes;
    nextMigratedMap[normalizeWorkspaceKey(src.path)] = {
      path: src.path,
      title: src.title ?? path.basename(src.path),
      migratedAt: Date.now(),
      importedClusters: merged.importedClusters,
      importedNodes: merged.importedNodes,
      importedNotes: merged.importedNotes,
    };
  }

  if (migratedWorkspaceCount > 0) {
    await saveGlobalGraph(currentGraph, customDataDir);
    await saveGlobalTranscripts(currentTranscripts, customDataDir);
    await atomicWriteJson(paths.migrationStatePath, {
      version: 1,
      migratedWorkspaces: nextMigratedMap,
    });
    return {
      graph: currentGraph,
      transcripts: currentTranscripts,
      migratedWorkspaceCount,
      importedClusters: totalClusters,
      importedNodes: totalNodes,
      importedNotes: totalNotes,
    };
  }

  return {
    graph: existingGraph,
    transcripts: currentTranscripts,
    migratedWorkspaceCount: 0,
    importedClusters: 0,
    importedNodes: 0,
    importedNotes: 0,
  };
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'ENOENT'
  );
}
