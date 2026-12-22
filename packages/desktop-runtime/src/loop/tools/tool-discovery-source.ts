import { builtinBuilderToolOwners, type RuntimePluginReference, type RuntimePluginSummary, type RuntimeToolDefinition } from '@setsuna-desktop/contracts';

/** Attach installed provenance only after permissions have filtered the live catalog. */
export function withToolDiscoverySource(
  tool: RuntimeToolDefinition,
  owner: RuntimePluginReference | undefined,
  plugins: RuntimePluginSummary[],
): RuntimeToolDefinition {
  // Discovery follows all installed providers. The execution profile keeps the single selected owner.
  const builders = owner ? builtinBuilderToolOwners(plugins, tool.name) : [];
  const shared = builders.some(plugin => plugin.id === owner?.id) ? builders : [];
  const primary = shared[0] ?? owner;
  const source = primary
    ? { kind: 'extension' as const, id: primary.id, name: primary.name, readOnlyHint: tool.source?.readOnlyHint,
      plugins: [{ id: primary.id, name: primary.name }] }
    : tool.source;
  if (!source) return tool;
  const associated = shared.length ? shared : plugins.filter((plugin) => source.kind === 'mcp'
    ? plugin.mcpServers.some((server) => server.key === source.id)
    : plugin.id === owner?.id);
  const references = new Map((source.plugins ?? []).map((plugin) => [plugin.id, plugin]));
  for (const { id, name } of associated) references.set(id, { id, name });
  const description = [...new Set([source.description, ...associated.map((plugin) => plugin.description)]
    .filter((value): value is string => Boolean(value?.trim())))].join('\n');
  return {
    ...tool,
    source: {
      ...source,
      ...(description ? { description } : {}),
      ...(references.size ? { plugins: [...references.values()] } : {}),
    },
  };
}
