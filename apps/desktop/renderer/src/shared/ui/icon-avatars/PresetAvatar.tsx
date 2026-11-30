import type { BrandIconConfig } from '@setsuna-desktop/contracts';
import type { SettingsPluginIconProps } from '@setsuna-desktop/renderer-contracts/settings';
import { useState, type ComponentType } from 'react';
import { IconAvatar } from '../IconAvatar.js';
import { ICON_AVATAR_PRESETS, type AvatarColor } from './presets.js';

export type PresetAvatarImageProps = Readonly<{
  presetKey?: string;
  color?: AvatarColor;
  className: string;
}>;

export function PresetAvatar({ avatar, color, className, variant = 'menu', PresetImage }: Readonly<{
  avatar: BrandIconConfig;
  color?: AvatarColor;
  className?: string;
  variant?: SettingsPluginIconProps['variant'];
  PresetImage?: ComponentType<PresetAvatarImageProps>;
}>) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const imageClassName = ['desktop-icon-avatar-image', `desktop-icon-avatar-size--${variant}`, className].filter(Boolean).join(' ');
  if (avatar.type === 'custom' && avatar.dataUrl !== failedImage) {
    return <img alt="" draggable={false} src={avatar.dataUrl} className={imageClassName}
      onError={() => setFailedImage(avatar.dataUrl)} />;
  }
  const presetKey = avatar.type === 'preset' ? avatar.key : undefined;
  if (PresetImage) return <PresetImage presetKey={presetKey} color={color} className={imageClassName} />;
  const preset = ICON_AVATAR_PRESETS.find(({ key }) => key === presetKey) ?? ICON_AVATAR_PRESETS[0];
  return <IconAvatar Icon={preset.Icon} color={color ?? 'text'} className={className} variant={variant} />;
}
