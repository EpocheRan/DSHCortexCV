import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

export const PromptModelTierSchema = Type.Union([
  Type.Literal('fast'),
  Type.Literal('balanced'),
  Type.Literal('reasoning'),
]);

export const PromptOutputContractSchema = Type.Union([
  Type.Literal('plain'),
  Type.Literal('markdown'),
  Type.Literal('json'),
]);

export const PromptVariableSpecSchema = Type.Object(
  {
    name: Type.String({ pattern: '^[a-zA-Z][a-zA-Z0-9_]*$' }),
    description: Type.String({ minLength: 2 }),
    required: Type.Boolean(),
    maxLength: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);

export const PromptDefinitionSchema = Type.Object(
  {
    id: Type.String({ pattern: '^[a-z0-9]+\.[a-z0-9-]+$' }),
    name: Type.String({ minLength: 2 }),
    purpose: Type.String({ minLength: 4 }),
    owner: Type.String({ minLength: 2 }),
    specRef: Type.String({ pattern: '^openspec/(specs|changes)/.+\.md$' }),
    modelTier: PromptModelTierSchema,
    maxOutputTokens: Type.Integer({ minimum: 32, maximum: 16384 }),
    temperature: Type.Number({ minimum: 0, maximum: 2 }),
    outputContract: PromptOutputContractSchema,
    systemPrompt: Type.String({ minLength: 10 }),
    userTemplate: Type.String({ minLength: 4 }),
    variables: Type.Array(PromptVariableSpecSchema),
  },
  { additionalProperties: false },
);

export type PromptModelTier = Static<typeof PromptModelTierSchema>;
export type PromptOutputContract = Static<typeof PromptOutputContractSchema>;
export type PromptVariableSpec = Static<typeof PromptVariableSpecSchema>;
export type PromptDefinition = Static<typeof PromptDefinitionSchema>;

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

export function extractTemplateVariables(template: string): string[] {
  const found = new Set<string>();
  for (const match of template.matchAll(PLACEHOLDER_RE)) {
    const name = match[1];
    if (name) found.add(name);
  }
  return [...found];
}

export function validatePromptDefinition(
  input: unknown,
): { ok: true; value: PromptDefinition } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!Value.Check(PromptDefinitionSchema, input)) {
    for (const err of Value.Errors(PromptDefinitionSchema, input)) {
      errors.push(`${err.path || '/'}: ${err.message}`);
    }
    return { ok: false, errors };
  }

  const declaredNames = new Set<string>();
  for (const v of input.variables) {
    if (declaredNames.has(v.name)) {
      errors.push(`duplicate variable declaration: ${v.name}`);
    }
    declaredNames.add(v.name);
  }

  const usedNames = new Set<string>([
    ...extractTemplateVariables(input.systemPrompt),
    ...extractTemplateVariables(input.userTemplate),
  ]);

  for (const used of usedNames) {
    if (!declaredNames.has(used)) {
      errors.push(`undeclared placeholder in template: {{${used}}}`);
    }
  }
  for (const declared of declaredNames) {
    if (!usedNames.has(declared)) {
      errors.push(`unused declared variable: ${declared}`);
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value: input };
}
