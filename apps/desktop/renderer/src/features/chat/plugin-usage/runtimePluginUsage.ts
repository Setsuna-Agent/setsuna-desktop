import type {
  RuntimePluginIconImage,
  RuntimePluginReference,
  RuntimePluginSummary,
  RuntimeSkillSummary,
  RuntimeThread,
  RuntimeToolRun,
} from '@setsuna-desktop/contracts';
import { createRuntimePluginUseAnchors, type RuntimePluginUseAnchor } from './runtimePluginUsageAnchor.js';

export type RuntimePluginUse = RuntimePluginReference & Readonly<{
  installed: boolean;
  iconImage?: RuntimePluginIconImage;
  anchor?: RuntimePluginUseAnchor;
}>;

/** Retains per-turn arrays when streamed thread fields did not change plugin usage. */
export function reconcileRuntimePluginUsesByTurn(
  previous: Map<string, RuntimePluginUse[]>,
  next: Map<string, RuntimePluginUse[]>,
): Map<string, RuntimePluginUse[]> {
  let changed = previous.size !== next.size;
  const reconciled = new Map<string, RuntimePluginUse[]>();
  for (const [turnId, uses] of next) {
    const current = previous.get(turnId);
    const retained = current && samePluginUses(current, uses) ? current : uses;
    if (retained !== current) changed = true;
    reconciled.set(turnId, retained);
  }
  return changed ? reconciled : previous;
}

const pluginResourceToolNames = new Set(['list_plugin_resources', 'read_plugin_resource']);

/**
 * 收集每个轮次的持久化及实时插件归属信息。
 *
 * 新轮次会在采样快照中持久化由插件提供的 Skill 归属信息。已安装的 Skill 和插件列表
 * 继续作为旧快照的兼容回退，同时也用于确定插件 Hook 和 MCP 调用的归属。历史引用即使
 * 已卸载仍会保留，但 installed 只反映当前插件列表，避免展示成仍可用的插件。
 */
export function runtimePluginUsesByTurn(
  thread: RuntimeThread | null,
  skills: RuntimeSkillSummary[],
  plugins: RuntimePluginSummary[],
): Map<string, RuntimePluginUse[]> {
  if (!thread) return new Map();

  const skillById = new Map(skills.map((skill) => [skill.id, skill]));
  const pluginById = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const anchors = createRuntimePluginUseAnchors(thread.messages);
  const collected = new Map<string, Map<string, RuntimePluginUse>>();
  const addPlugin = (
    turnId: string | undefined,
    pluginId: string | undefined,
    { embedded, fallbackName, anchor }: {
      embedded?: RuntimePluginReference;
      fallbackName?: string;
      anchor?: RuntimePluginUseAnchor;
    } = {},
  ) => {
    if (!turnId || !pluginId) return;
    const installed = pluginById.get(pluginId);
    const plugin: RuntimePluginUse = {
      id: pluginId,
      installed: Boolean(installed),
      name: embedded?.name || installed?.name || fallbackName || pluginId,
      ...(embedded?.icon || installed?.icon ? { icon: embedded?.icon || installed?.icon } : {}),
      // Resolve artwork from the catalog without duplicating image data in persisted turn references.
      ...(installed?.iconImage ? { iconImage: installed.iconImage } : {}),
      ...(anchor ? { anchor } : {}),
    };
    const turnPlugins = collected.get(turnId) ?? new Map<string, RuntimePluginUse>();
    const current = turnPlugins.get(pluginId);
    // 如果后续来源解析出显示名称或图标，则优先采用更丰富的元数据。
    turnPlugins.set(pluginId, current ? {
      ...mergePluginReference(current, plugin),
      anchor: anchors.first(current.anchor, plugin.anchor),
    } : plugin);
    collected.set(turnId, turnPlugins);
  };

  for (const turn of thread.turns ?? []) {
    for (const step of turn.stepSnapshots ?? []) {
      if (!step.snapshot.selectedSkills.length) continue;
      const anchor = anchors.forStep(turn.id, step);
      for (const selectedSkill of step.snapshot.selectedSkills) {
        const currentSkill = skillById.get(selectedSkill.id);
        const pluginId = selectedSkill.plugin?.id ?? currentSkill?.pluginId;
        addPlugin(turn.id, pluginId, { embedded: selectedSkill.plugin, fallbackName: currentSkill?.name ?? selectedSkill.name, anchor });
      }
    }
  }

  for (const run of thread.pendingHookRuns ?? []) {
    addPlugin(run.turnId, run.pluginId, { anchor: anchors.forHook(run) });
  }

  for (const message of thread.messages) {
    for (const run of message.hookRuns ?? []) {
      addPlugin(message.turnId ?? run.turnId, run.pluginId, { anchor: anchors.forHook(run, message) });
    }
    for (const toolRun of message.toolRuns ?? []) {
      const anchor: RuntimePluginUseAnchor = { messageId: message.id, toolRunId: toolRun.id, placement: 'before' };
      for (const run of toolRun.hookRuns ?? []) {
        addPlugin(message.turnId ?? run.turnId, run.pluginId, { anchor: anchors.forHook({ ...run, toolCallId: toolRun.id }, message) });
      }
      if (toolRun.plugin) addPlugin(message.turnId, toolRun.plugin.id, { embedded: toolRun.plugin, anchor });
      for (const pluginId of pluginIdsForToolRun(toolRun, plugins)) {
        addPlugin(message.turnId, pluginId, { anchor });
      }
    }
  }

  return new Map(
    [...collected].map(([turnId, turnPlugins]) => [turnId, [...turnPlugins.values()]]),
  );
}

function mergePluginReference(current: RuntimePluginUse, next: RuntimePluginUse): RuntimePluginUse {
  return {
    id: current.id,
    installed: current.installed || next.installed,
    name: current.name === current.id && next.name !== next.id ? next.name : current.name,
    ...(current.icon || next.icon ? { icon: current.icon ?? next.icon } : {}),
    ...(current.iconImage || next.iconImage ? { iconImage: current.iconImage ?? next.iconImage } : {}),
  };
}

function samePluginUses(left: RuntimePluginUse[], right: RuntimePluginUse[]): boolean {
  return left.length === right.length && left.every((use, index) => {
    const other = right[index];
    return use.id === other?.id
      && use.name === other.name
      && use.icon === other.icon
      && use.iconImage?.light === other.iconImage?.light
      && use.iconImage?.dark === other.iconImage?.dark
      && use.anchor?.messageId === other.anchor?.messageId
      && use.anchor?.toolRunId === other.anchor?.toolRunId
      && use.anchor?.placement === other.anchor?.placement
      && use.installed === other.installed;
  });
}

function pluginIdsForToolRun(run: RuntimeToolRun, plugins: RuntimePluginSummary[]): string[] {
  const pluginIds = new Set<string>();
  for (const plugin of plugins) {
    if (plugin.mcpServers.some((server) => run.name.startsWith(`mcp__${safeToolNamePart(server.key)}__`))) {
      pluginIds.add(plugin.id);
    }
  }

  const dataPluginId = stringField(recordValue(run.data), 'pluginId', 'plugin_id');
  if (dataPluginId) pluginIds.add(dataPluginId);

  if (!pluginResourceToolNames.has(run.name)) return [...pluginIds];
  const argumentsPluginId = stringField(parseJsonRecord(run.argumentsPreview), 'pluginId', 'plugin_id');
  const pluginId = argumentsPluginId ?? dataPluginId;
  if (pluginId) pluginIds.add(pluginId);
  return [...pluginIds];
}

function parseJsonRecord(value: string | undefined): Record<string, unknown> | null {
  if (!value) return null;
  try {
    return recordValue(JSON.parse(value));
  } catch {
    return null;
  }
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function stringField(record: Record<string, unknown> | null, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function safeToolNamePart(value: string): string {
  return value.trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'tool';
}
