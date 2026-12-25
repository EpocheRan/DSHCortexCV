import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  assertValidExtractedConcepts,
  assertValidSessionConceptCache,
  type ExtractedConcept,
} from '../contracts/bridge.schema.js';
import { resolveCortexDataDir } from './settings-store.js';

export function resolveConceptCacheDir(customDataDir?: string): string {
  return path.join(resolveCortexDataDir(customDataDir), 'cache', 'concepts');
}

function sanitizeSessionFileKey(sessionId: string): string {
  const trimmed = sessionId.trim();
  const safe = trimmed.replace(/[^A-Za-z0-9._-]/g, '_');
  if (safe.length > 0 && safe.length <= 120 && safe === trimmed && !safe.includes('..')) {
    return safe;
  }
  const hash = createHash('sha256').update(trimmed).digest('hex').slice(0, 16);
  const prefix = safe.replace(/\.\./g, '_').slice(0, 48) || 'sess';
  return `${prefix}_${hash}`;
}

export function resolveSessionConceptCachePath(
  sessionId: string,
  customDataDir?: string,
): string {
  return path.join(resolveConceptCacheDir(customDataDir), `${sanitizeSessionFileKey(sessionId)}.json`);
}

// Serialize concurrent writes to the same session shard so parallel updates never clobber each other
const shardWriteChains = new Map<string, Promise<void>>();

function enqueueShardWrite(filePath: string, task: () => Promise<void>): Promise<void> {
  const prev = shardWriteChains.get(filePath) ?? Promise.resolve();
  const next = prev.then(task, task);
  const cleanup = next.finally(() => {
    if (shardWriteChains.get(filePath) === cleanup) {
      shardWriteChains.delete(filePath);
    }
  });
  shardWriteChains.set(filePath, cleanup);
  return next;
}

export async function loadSessionConceptCache(
  sessionId: string,
  customDataDir?: string,
): Promise<Record<string, ExtractedConcept[]>> {
  if (!sessionId || !sessionId.trim()) return {};
  const filePath = resolveSessionConceptCachePath(sessionId, customDataDir);
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = assertValidSessionConceptCache(JSON.parse(raw));
    const out: Record<string, ExtractedConcept[]> = {};
    for (const [mid, list] of Object.entries(parsed.messages)) {
      out[mid] = [...list];
    }
    return out;
  } catch {
    return {};
  }
}

export async function saveMessageConceptsToCache(
  sessionId: string,
  messageId: string,
  concepts: readonly ExtractedConcept[],
  customDataDir?: string,
): Promise<void> {
  const sid = sessionId.trim();
  const mid = messageId.trim();
  if (!sid || !mid) return;
  const validatedConcepts = assertValidExtractedConcepts([...concepts]);
  const filePath = resolveSessionConceptCachePath(sid, customDataDir);

  await enqueueShardWrite(filePath, async () => {
    const existing = await loadSessionConceptCache(sid, customDataDir);
    existing[mid] = validatedConcepts;
    const payload = assertValidSessionConceptCache({
      version: 1,
      sessionId: sid,
      updatedAt: Date.now(),
      messages: existing,
    });
    await mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    await rename(tmpPath, filePath);
  });
}

export async function clearSessionConceptCache(
  sessionId: string,
  customDataDir?: string,
): Promise<boolean> {
  const sid = sessionId.trim();
  if (!sid) return false;
  const filePath = resolveSessionConceptCachePath(sid, customDataDir);
  let removed = false;
  await enqueueShardWrite(filePath, async () => {
    try {
      await unlink(filePath);
      removed = true;
    } catch {
      removed = false;
    }
  });
  return removed;
}

export async function clearAllConceptCaches(
  customDataDir?: string,
): Promise<{ clearedSessions: number; clearedMessages: number }> {
  const cacheDir = resolveConceptCacheDir(customDataDir);
  let entries: string[];
  try {
    entries = await readdir(cacheDir);
  } catch {
    return { clearedSessions: 0, clearedMessages: 0 };
  }

  let clearedSessions = 0;
  let clearedMessages = 0;
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const fullPath = path.join(cacheDir, name);
    try {
      const raw = await readFile(fullPath, 'utf8');
      const parsed = JSON.parse(raw) as { messages?: Record<string, unknown> };
      if (parsed?.messages && typeof parsed.messages === 'object') {
        clearedMessages += Object.keys(parsed.messages).length;
      }
    } catch {
      // Count file removal even if corrupt
    }
    try {
      await unlink(fullPath);
      clearedSessions += 1;
    } catch {
      // Ignore transient unlink errors
    }
  }
  return { clearedSessions, clearedMessages };
}
