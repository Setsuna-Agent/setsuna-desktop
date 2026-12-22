import deepseekIcon from '@lobehub/icons-static-svg/icons/deepseek-color.svg?url&no-inline';
import {
  AppWindow, BookOpenText, Braces, Eye, FileText,
  FolderLock, FolderX, Globe, Box, ScanSearch,
  ScrollText, Search, ShieldAlert, Sparkles, type LucideIcon,
} from 'lucide-react';

const pluginIconPresets = {
  'app-builder': AppWindow,
  'plugin-builder': Box,
  context7: Braces,
  'openai-docs': BookOpenText,
  pdf: FileText,
  documents: FileText,
  'image-generation': Sparkles,
  'vision-recognition': Eye,
  'web-search': Globe,
  search: Search,
  'guard-dangerous-shell': ShieldAlert,
  'protect-secret-paths': FolderLock,
  'protect-generated-folders': FolderX,
  'prompt-secret-detector': ScanSearch,
  'claude-rules': ScrollText,
} satisfies Record<string, LucideIcon>;

type PluginIconName = keyof typeof pluginIconPresets;

const pluginIconById: Partial<Record<string, PluginIconName>> = {
  'context7-docs': 'context7',
  'openai-image-generation': 'image-generation',
  'openai-vision-recognition': 'vision-recognition',
};

export function resolvePluginIconPreset(name?: string, pluginId?: string) {
  const Icon = findPreset(name) ?? findPreset(pluginId) ?? findPreset(pluginIconById[pluginId ?? '']) ?? Box;
  const artwork = pluginId === 'deepseek-web-search' ? deepseekIcon : undefined;
  return { Icon, artwork };
}

function findPreset(value: string | undefined): LucideIcon | undefined {
  return value && Object.hasOwn(pluginIconPresets, value) ? pluginIconPresets[value as PluginIconName] : undefined;
}
