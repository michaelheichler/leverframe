import { randomUUID } from 'node:crypto';
import { AntigravityError, objectRecord } from './types.js';
import { compatibleAntigravityInstructions } from './instructions.js';

const REQUEST_FIELDS = new Set([
  'contents', 'systemInstruction', 'generationConfig', 'tools', 'toolConfig', 'safetySettings',
]);
const GENERATION_FIELDS = new Set([
  'temperature', 'topP', 'topK', 'candidateCount', 'maxOutputTokens', 'stopSequences',
  'responseMimeType', 'responseSchema', 'responseJsonSchema', 'thinkingConfig', 'seed',
  'presencePenalty', 'frequencyPenalty', 'responseModalities', 'mediaResolution',
]);

function requireIdentity(value: string, label: string): void {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_.:-]{1,512}$/.test(value)) {
    throw new AntigravityError(`Antigravity ${label} is invalid.`, 400);
  }
}

function jsonSchemaParameters(value: unknown): unknown {
  const schema = objectRecord(value);
  if (!schema) return value;
  const { nullable, ...result } = schema;
  for (const key of ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']) {
    const children = objectRecord(result[key]);
    if (children) result[key] = Object.fromEntries(Object.entries(children).map(([name, child]) => [name, jsonSchemaParameters(child)]));
  }
  for (const key of ['items', 'additionalItems', 'additionalProperties', 'unevaluatedItems', 'unevaluatedProperties',
    'contains', 'propertyNames', 'not', 'if', 'then', 'else', 'contentSchema']) {
    if (Object.hasOwn(result, key)) result[key] = Array.isArray(result[key])
      ? result[key].map(jsonSchemaParameters) : jsonSchemaParameters(result[key]);
  }
  for (const key of ['anyOf', 'allOf', 'oneOf', 'prefixItems']) {
    if (Array.isArray(result[key])) result[key] = result[key].map(jsonSchemaParameters);
  }
  return nullable === true ? { anyOf: [result, { type: 'null' }] } : result;
}

function jsonSchemaTools(tools: unknown): unknown {
  if (!Array.isArray(tools)) return tools;
  return tools.map(tool => {
    const group = objectRecord(tool);
    if (!Array.isArray(group?.functionDeclarations)) return tool;
    return { ...group, functionDeclarations: group.functionDeclarations.map(value => {
      const declaration = objectRecord(value);
      if (!declaration || !Object.hasOwn(declaration, 'parameters')) return value;
      const { parameters, ...rest } = declaration;
      return { ...rest, parametersJsonSchema: Object.hasOwn(rest, 'parametersJsonSchema')
        ? rest.parametersJsonSchema : jsonSchemaParameters(parameters) };
    }) };
  });
}

export function buildAntigravityEnvelope(input: {
  modelId: string;
  projectId: string;
  sessionId: string;
  request: Record<string, unknown>;
}): Record<string, unknown> {
  requireIdentity(input.modelId, 'model');
  requireIdentity(input.projectId, 'project');
  requireIdentity(input.sessionId, 'session');
  for (const field of Object.keys(input.request)) {
    if (!REQUEST_FIELDS.has(field)) {
      throw new AntigravityError('Antigravity request contains unsupported protocol or billing fields.', 400);
    }
  }
  const config = input.request.generationConfig;
  if (config !== undefined && (!config || typeof config !== 'object' || Array.isArray(config)
    || Object.keys(config).some(field => !GENERATION_FIELDS.has(field)))) {
    throw new AntigravityError('Antigravity generation configuration contains unsupported billing or routing fields.', 400);
  }
  return {
    model: input.modelId,
    project: input.projectId,
    userAgent: 'antigravity',
    requestType: 'agent',
    requestId: `agent-${randomUUID()}`,
    request: { ...input.request,
      ...(input.request.systemInstruction === undefined ? {} : { systemInstruction: compatibleAntigravityInstructions(input.request.systemInstruction) }),
      ...(input.request.tools === undefined ? {} : { tools: jsonSchemaTools(input.request.tools) }),
      sessionId: input.sessionId },
  };
}
