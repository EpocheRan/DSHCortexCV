import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  assertValidSessionTranscript,
  assertValidWorkspaceGraph,
  type SessionTranscript,
  type WorkspaceGraph,
} from '../contracts/graph.schema.js';

export const KNOWLEDGE_DIR_NAME = '.dsh-knowledge';
export const GRAPH_FILE_NAME = 'graph.json';
const GRAPH_BACKUP_FILE_NAME = 'graph.backup.json';
export const SESSIONS_FILE_NAME = 'sessions.json';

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

export async function loadWorkspaceGraph(workspaceRoot: string): Promise<WorkspaceGraph | null> {
  const { graphPath } = resolveKnowledgePaths(workspaceRoot);
  try {
    const raw = await readFile(graphPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return assertValidWorkspaceGraph(parsed);
  } catch (err) {
    if (isEnoent(err)) return null;
    throw err;
  }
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

export async function saveSessionTranscripts(
  workspaceRoot: string,
  transcripts: Readonly<Record<string, SessionTranscript>>,
): Promise<void> {
  const validated: Record<string, SessionTranscript> = {};
  for (const [sid, tr] of Object.entries(transcripts)) {
    validated[sid] = assertValidSessionTranscript(tr);
  }
  const { sessionsPath } = resolveKnowledgePaths(workspaceRoot);
  await atomicWriteJson(sessionsPath, validated);
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'ENOENT'
  );
}
