import type { SettingsPluginIconProps } from '@setsuna-desktop/renderer-contracts/settings';
import type { LucideIcon } from 'lucide-react';
import type { CSSProperties } from 'react';
import { iconColorCssValue, type IconColor } from './icon-colors.js';
import '../styles/icon-avatar.css';

/** Shared color-and-glyph surface for Plugins and built-in app avatars. */
export function IconAvatar({ Icon, color, className, variant = 'menu' }: Readonly<{
  Icon: LucideIcon;
  color: IconColor;
  className?: string;
  variant?: SettingsPluginIconProps['variant'];
}>) {
  const colored = color !== 'text';
  return (
    <span
      className={['desktop-icon-avatar', colored && 'desktop-icon-tile', `desktop-icon-avatar-size--${variant}`, className].filter(Boolean).join(' ')}
      aria-hidden="true"
      style={colored ? { '--desktop-icon-avatar-color': iconColorCssValue(color) } as CSSProperties : undefined}
    >
      <Icon strokeWidth={1.9} />
    </span>
  );
}
