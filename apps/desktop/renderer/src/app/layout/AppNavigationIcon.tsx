import { Blocks, Clock3, GitPullRequestArrow, Home, PenTool, Settings } from 'lucide-react';

const outlineIcons = {
  chat: Home,
  design: PenTool,
  'pull-requests': GitPullRequestArrow,
  automation: Clock3,
  capabilities: Blocks,
  settings: Settings,
};

export type AppNavigationIconName = keyof typeof outlineIcons;

export function AppNavigationIcon({ name }: { name: AppNavigationIconName }) {
  const OutlineIcon = outlineIcons[name];
  return <OutlineIcon size={18} aria-hidden="true" focusable="false" />;
}
