import { isRuntimePluginIconDataUrl } from '@setsuna-desktop/contracts';
import type { SettingsPluginIconProps } from '@setsuna-desktop/renderer-contracts/settings';
import { useState, type ReactNode } from 'react';
import { IconAvatar } from './IconAvatar.js';
import { resolvePluginIconPreset } from './plugin-icon-presets.js';
import { usePluginIconAppearance } from '../preferences/usePluginIconAppearance.js';
import { PresetAvatar } from './icon-avatars/PresetAvatar.js';
import type { IconColor } from './icon-colors.js';

type PluginIconProps = Omit<SettingsPluginIconProps, 'appContributionId' | 'editable'>;
export type PluginIconFallback = (color?: IconColor) => ReactNode;

/** User overrides follow the installed identity across settings, mentions and tool runs. */
export function PluginIcon({ renderDefault, ...props }: PluginIconProps & { renderDefault?: PluginIconFallback }) {
  const { appearance } = usePluginIconAppearance(props.pluginId);
  const color = props.variant === 'inline' ? 'text' : appearance.avatarColor;
  if (appearance.avatar) {
    return <PresetAvatar avatar={appearance.avatar} color={color}
      className={['desktop-plugin-icon', props.className].filter(Boolean).join(' ')} variant={props.variant ?? 'card'} />;
  }
  return renderDefault ? renderDefault(color) : <DefaultPluginIcon {...props} color={color} />;
}

/** Repository artwork stays inert. Missing or failed images use the plugin glyph. */
export function DefaultPluginIcon({
  className,
  name,
  iconImage,
  pluginId,
  variant = 'card',
  color = 'text',
}: PluginIconProps & { color?: IconColor }) {
  const [failedImages, setFailedImages] = useState<readonly string[]>([]);
  const { Icon, artwork } = resolvePluginIconPreset(name, pluginId);
  const images = [iconImage?.light, iconImage?.dark].filter(isRuntimePluginIconDataUrl);
  if (artwork) images.push(artwork);
  const imageSource = images.find((src) => !failedImages.includes(src));
  const classes = ['desktop-plugin-icon', className].filter(Boolean).join(' ');

  if (!imageSource) {
    return <IconAvatar Icon={Icon} color={color} className={classes} variant={variant} />;
  }

  return (
    <span
      className={`${classes} desktop-icon-avatar-size--${variant}`}
      aria-hidden="true"
    >
      <img
        alt=""
        className="desktop-plugin-icon__artwork"
        draggable={false}
        src={imageSource}
        onError={() => setFailedImages((failed) => [...failed, imageSource])}
      />
    </span>
  );
}
