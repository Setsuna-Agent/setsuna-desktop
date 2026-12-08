import { Blocks, Clock3, GitPullRequestArrow, Home, Settings, SwatchBook } from 'lucide-react';

const outlineIcons = {
  chat: Home,
  design: SwatchBook,
  'pull-requests': GitPullRequestArrow,
  automation: Clock3,
  capabilities: Blocks,
  settings: Settings,
};

export type AppNavigationIconName = keyof typeof outlineIcons;

export function AppNavigationIcon({ name, size = 18, className }: {
  name: AppNavigationIconName;
  size?: number;
  className?: string;
}) {
  const OutlineIcon = outlineIcons[name];
  return <OutlineIcon size={size} className={className} aria-hidden="true" focusable="false" />;
}
