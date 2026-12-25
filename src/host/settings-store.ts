import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  assertValidCortexSettings,
  DEFAULT_CORTEX_SETTINGS,
  type CortexSettings,
} from '../contracts/bridge.schema.js';

export function resolveCortexDataDir(customDataDir?: string): string {
  if (customDataDir && customDataDir.trim().length > 0) {
    return customDataDir.trim();
  }
  return path.join(os.homedir(), '.dsh', 'cortex-cv');
}

export function resolveCortexSettingsPath(customPath?: string, customDataDir?: string): string {
  if (customPath && customPath.trim().length > 0) {
    return customPath.trim();
  }
  return path.join(resolveCortexDataDir(customDataDir), 'settings.json');
}

function resolveLegacySettingsPath(customLegacyPath?: string): string {
  if (customLegacyPath && customLegacyPath.trim().length > 0) {
    return customLegacyPath.trim();
  }
  return path.join(os.homedir(), '.dsh', 'cortex-cv-settings.json');
}

function normalizeParsedSettings(parsed: unknown): CortexSettings {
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
}

export async function saveCortexSettings(
  next: CortexSettings,
  customPath?: string,
  customDataDir?: string,
): Promise<CortexSettings> {
  const validated = assertValidCortexSettings(next);
  const filePath = resolveCortexSettingsPath(customPath, customDataDir);
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8');
  await rename(tmpPath, filePath);
  return validated;
}

export async function loadCortexSettings(
  customPath?: string,
  customDataDir?: string,
  customLegacyPath?: string,
): Promise<CortexSettings> {
  const filePath = resolveCortexSettingsPath(customPath, customDataDir);
  try {
    const raw = await readFile(filePath, 'utf8');
    return normalizeParsedSettings(JSON.parse(raw));
  } catch {
    // Auto-migrate legacy ~/.dsh/cortex-cv-settings.json into ~/.dsh/cortex-cv/settings.json
    const shouldTryLegacy = (!customPath && !customDataDir) || Boolean(customLegacyPath);
    if (shouldTryLegacy) {
      const legacyPath = resolveLegacySettingsPath(customLegacyPath);
      if (legacyPath !== filePath) {
        try {
          const legacyRaw = await readFile(legacyPath, 'utf8');
          const migrated = normalizeParsedSettings(JSON.parse(legacyRaw));
          await saveCortexSettings(migrated, filePath);
          await unlink(legacyPath).catch(() => undefined);
          return migrated;
        } catch {
          // Legacy file absent or unreadable
        }
      }
    }
    return { ...DEFAULT_CORTEX_SETTINGS };
  }
}
