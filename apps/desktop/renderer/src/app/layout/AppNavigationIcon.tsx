import { Blocks, createLucideIcon, Home, Settings, SwatchBook } from 'lucide-react';

// One path joins the arrowhead to the branch so its tip can reach toward the target commit.
const PullRequestShortcutIcon = createLucideIcon('PullRequestShortcut', [
  ['circle', { cx: '5', cy: '6', r: '3', key: 'target' }],
  ['path', { d: 'M5 9v12', key: 'trunk' }],
  ['circle', { cx: '19', cy: '18', r: '3', key: 'source' }],
  ['path', { d: 'M19 15V8a2 2 0 0 0-2-2H12 M15 3L12 6L15 9', className: 'app-navigation-pr__arrow', key: 'arrow' }],
]);

const AutomationShortcutIcon = createLucideIcon('AutomationShortcut', [
  ['circle', { cx: '12', cy: '12', r: '10', key: 'face' }],
  ['path', { d: 'M12 12V6', className: 'app-navigation-clock__minute-hand', key: 'minute' }],
  ['path', { d: 'M12 12h4.5', className: 'app-navigation-clock__hour-hand', key: 'hour' }],
]);

const outlineIcons = {
  chat: Home,
  design: SwatchBook,
  'pull-requests': PullRequestShortcutIcon,
  automation: AutomationShortcutIcon,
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
  return <OutlineIcon size={size} className={className} data-navigation-icon={name} aria-hidden="true" focusable="false" />;
}
