import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  assertValidCortexSettings,
  DEFAULT_CORTEX_SETTINGS,
  type CortexSettings,
} from '../contracts/bridge.schema.js';

export function resolveCortexSettingsPath(customPath?: string): string {
  if (customPath && customPath.trim().length > 0) {
    return customPath.trim();
  }
  return path.join(os.homedir(), '.dsh', 'cortex-cv-settings.json');
}

export async function loadCortexSettings(customPath?: string): Promise<CortexSettings> {
  const filePath = resolveCortexSettingsPath(customPath);
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { ...DEFAULT_CORTEX_SETTINGS };
    }
    const rec = parsed as Record<string, unknown>;
    const candidate: Record<string, unknown> = {
      version: 1,
      extractLlmMode:
        rec.extractLlmMode === 'follow-default' ||
        rec.extractLlmMode === 'custom' ||
        rec.extractLlmMode === 'offline'
          ? rec.extractLlmMode
          : DEFAULT_CORTEX_SETTINGS.extractLlmMode,
      maxConceptsPerMessage:
        typeof rec.maxConceptsPerMessage === 'number' &&
        Number.isInteger(rec.maxConceptsPerMessage) &&
        rec.maxConceptsPerMessage >= 3 &&
        rec.maxConceptsPerMessage <= 8
          ? rec.maxConceptsPerMessage
          : DEFAULT_CORTEX_SETTINGS.maxConceptsPerMessage,
      strictDomainFilter:
        typeof rec.strictDomainFilter === 'boolean'
          ? rec.strictDomainFilter
          : DEFAULT_CORTEX_SETTINGS.strictDomainFilter,
    };
    if (typeof rec.extractProvider === 'string' && rec.extractProvider.trim().length > 0) {
      candidate.extractProvider = rec.extractProvider.trim();
    }
    if (typeof rec.extractModel === 'string' && rec.extractModel.trim().length > 0) {
      candidate.extractModel = rec.extractModel.trim();
    }
    if (
      typeof rec.extractReasoningEffort === 'string' &&
      rec.extractReasoningEffort.trim().length > 0
    ) {
      candidate.extractReasoningEffort = rec.extractReasoningEffort.trim();
    }
    return assertValidCortexSettings(candidate);
  } catch {
    return { ...DEFAULT_CORTEX_SETTINGS };
  }
}

export async function saveCortexSettings(
  next: CortexSettings,
  customPath?: string,
): Promise<CortexSettings> {
  const validated = assertValidCortexSettings(next);
  const filePath = resolveCortexSettingsPath(customPath);
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8');
  await rename(tmpPath, filePath);
  return validated;
}
