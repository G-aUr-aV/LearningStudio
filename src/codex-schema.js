// Codex subscription inference accepts a narrower schema than the app's validator.
// Send structure and enums; retain every original constraint for local validation.
export function codexOutputSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  const result = {};
  for (const key of ['type', 'enum', 'required', 'additionalProperties', '$ref', 'description']) if (key in schema) result[key] = structuredClone(schema[key]);
  if ('const' in schema) result.enum = [schema.const];
  if (!result.type && result.enum?.length) {
    const kinds = new Set(result.enum.map(value => value === null ? 'null' : typeof value));
    if (kinds.size === 1) result.type = [...kinds][0];
  }
  for (const key of ['properties', '$defs']) if (schema[key]) result[key] = Object.fromEntries(Object.entries(schema[key]).map(([name, value]) => [name, codexOutputSchema(value)]));
  if (schema.items) result.items = codexOutputSchema(schema.items);
  if (schema.anyOf) result.anyOf = schema.anyOf.map(codexOutputSchema);
  const limits = ['minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'minItems', 'maxItems'].filter(key => key in schema).map(key => `${key}: ${JSON.stringify(schema[key])}`);
  if (limits.length) result.description = [result.description, `Application validation: ${limits.join('; ')}.`].filter(Boolean).join(' ');
  return result;
}
