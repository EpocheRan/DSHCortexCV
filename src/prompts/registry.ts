import type { PromptDefinition } from './prompt.schema.js';
import { CONCEPT_EXTRACT_PROMPT } from './catalog/concept-extract.prompt.js';
import { CROSS_SECTOR_BRIDGE_PROMPT } from './catalog/cross-sector-bridge.prompt.js';
import { EDGE_RELATION_INFER_PROMPT } from './catalog/edge-relation-infer.prompt.js';
import { ORIGIN_ANCHOR_PROMPT } from './catalog/origin-anchor.prompt.js';

export const PROMPT_REGISTRY = [
  ORIGIN_ANCHOR_PROMPT,
  CONCEPT_EXTRACT_PROMPT,
  CROSS_SECTOR_BRIDGE_PROMPT,
  EDGE_RELATION_INFER_PROMPT,
] as const satisfies readonly PromptDefinition[];

export type PromptId = (typeof PROMPT_REGISTRY)[number]['id'];

const PROMPT_INDEX = new Map<string, PromptDefinition>(
  PROMPT_REGISTRY.map((item) => [item.id, item]),
);

export function getPromptById(id: PromptId): PromptDefinition {
  const hit = PROMPT_INDEX.get(id);
  if (!hit) {
    throw new Error(`Unknown prompt id: ${id}`);
  }
  return hit;
}
