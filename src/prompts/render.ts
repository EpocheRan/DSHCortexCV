import { Type, type TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { PromptDefinition, PromptModelTier, PromptOutputContract } from './prompt.schema.js';

export interface RenderedPrompt {
  readonly id: string;
  readonly system: string;
  readonly user: string;
  readonly modelTier: PromptModelTier;
  readonly maxOutputTokens: number;
  readonly temperature: number;
  readonly outputContract: PromptOutputContract;
}

const RESIDUAL_PLACEHOLDER_RE = /\{\{\s*[a-zA-Z0-9_]+\s*\}\}/;

function buildVariablesRuntimeSchema(def: PromptDefinition) {
  const properties: Record<string, TSchema> = {};
  for (const spec of def.variables) {
    const strSchema =
      spec.maxLength !== undefined
        ? Type.String({ minLength: spec.required ? 1 : 0, maxLength: spec.maxLength })
        : Type.String({ minLength: spec.required ? 1 : 0 });
    properties[spec.name] = spec.required ? strSchema : Type.Optional(strSchema);
  }
  return Type.Object(properties, { additionalProperties: false });
}

function interpolateTemplate(
  template: string,
  vars: Readonly<Record<string, string | undefined>>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g, (_full, key: string) => {
    const val = vars[key];
    return val ? val.replace(/\{\{/g, '{ {').replace(/\}\}/g, '} }') : '';
  });
}

export function renderPrompt(
  def: PromptDefinition,
  vars: Readonly<Record<string, string | undefined>>,
): RenderedPrompt {
  const schema = buildVariablesRuntimeSchema(def);
  if (!Value.Check(schema, vars)) {
    const issues = [...Value.Errors(schema, vars)]
      .map((err) => `${err.path || '/'}: ${err.message}`)
      .join('; ');
    throw new Error(`Prompt [${def.id}] variable contract violation: ${issues}`);
  }

  const system = interpolateTemplate(def.systemPrompt, vars);
  const user = interpolateTemplate(def.userTemplate, vars);

  if (RESIDUAL_PLACEHOLDER_RE.test(system) || RESIDUAL_PLACEHOLDER_RE.test(user)) {
    throw new Error(`Prompt [${def.id}] rendered with unresolved template placeholders`);
  }

  return {
    id: def.id,
    system,
    user,
    modelTier: def.modelTier,
    maxOutputTokens: def.maxOutputTokens,
    temperature: def.temperature,
    outputContract: def.outputContract,
  };
}
