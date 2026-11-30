import { Button, IconButton, IconColorPicker, Tooltip } from '@setsuna-desktop/renderer-ui';
import { Download, RotateCcw, Upload } from 'lucide-react';
import { useRef, type ComponentProps } from 'react';
import { brandIconFileAccept } from '../../branding/brandIconUpload.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { IconColor } from '../icon-colors.js';
import { PresetAvatar } from './PresetAvatar.js';
import { ICON_AVATAR_PRESETS } from './presets.js';
import type { useIconAvatarDraft } from './useIconAvatarDraft.js';
import './picker.css';

const DEFAULT_PRESET_KEYS = ICON_AVATAR_PRESETS.map(({ key }) => key);

export function IconAvatarPicker({ draft, color: avatarColor, onColorChange: setAvatarColor, websiteUrl, label, disabled,
  presetKeys = DEFAULT_PRESET_KEYS, PresetImage, textColorLabel, compact = false, onReset }: Readonly<{
  draft: ReturnType<typeof useIconAvatarDraft>;
  color?: IconColor;
  onColorChange(color: IconColor): void;
  websiteUrl?: string;
  label: string;
  disabled?: boolean;
  presetKeys?: readonly string[];
  PresetImage?: ComponentProps<typeof PresetAvatar>['PresetImage'];
  textColorLabel?: string;
  compact?: boolean;
  onReset?(): void;
}>) {
  const { t } = useI18n();
  const fileInput = useRef<HTMLInputElement>(null);
  const { avatar, setAvatar, customAvatar, loading, upload, fetchWebsiteIcon } = draft;
  const reading = loading !== null;
  const selectedKey = avatar?.type === 'preset' ? avatar.key : !avatar && compact ? presetKeys[0] : undefined;
  const color = avatarColor ?? (PresetImage ? undefined : 'text');
  const colors = <IconColorPicker value={color} disabled={reading || disabled} onChange={setAvatarColor}
    textColorLabel={textColorLabel ?? t('common.textColor')}
    label={t('pluginUi.avatarColors')} colorLabel={(color) => t('pluginUi.avatarColor', { color })} />;
  return (
    <fieldset className={['icon-avatar-picker__avatars', compact && 'icon-avatar-picker--compact'].filter(Boolean).join(' ')}
      aria-label={compact ? label : undefined} disabled={reading || disabled}>
      {compact ? <div className="icon-avatar-picker__toolbar">
        {colors}
        {onReset ? <IconButton label={t('pluginUi.resetPluginIcon')} disabled={reading || disabled || (!avatar && !avatarColor)}
          onClick={onReset}><RotateCcw size={14} /></IconButton> : null}
      </div> : <legend>
        <span>{label}</span>
        {colors}
      </legend>}
      <div className="icon-avatar-picker__presets">
        {presetKeys.map((key, index) => {
          const title = t('pluginUi.avatarPreset', { index: index + 1 });
          return <Tooltip key={key} title={title}>
            <Button type="button" variant="ghost" className="icon-avatar-picker__choice"
              aria-label={title}
              aria-pressed={selectedKey === key}
              onClick={() => setAvatar({ type: 'preset', key })}>
              <PresetAvatar avatar={{ type: 'preset', key }} color={avatarColor} PresetImage={PresetImage}
                className={compact && !PresetImage ? 'desktop-icon-avatar--glyph' : undefined} />
            </Button>
          </Tooltip>;
        })}
        {customAvatar ? (
          <Tooltip title={t('pluginUi.uploadedAvatar')}>
            <Button type="button" variant="ghost" className="icon-avatar-picker__choice"
              aria-label={t('pluginUi.uploadedAvatar')} aria-pressed={avatar?.type === 'custom'}
              onClick={() => setAvatar(customAvatar)}>
              <PresetAvatar avatar={customAvatar} PresetImage={PresetImage} />
            </Button>
          </Tooltip>
        ) : null}
      </div>
      <div className="icon-avatar-picker__image-actions">
        <Button type="button" variant="secondary" onClick={() => fileInput.current?.click()}>
          <Upload size={14} />{loading === 'upload' ? t('settings.brand.reading') : t('pluginUi.uploadAvatar')}
        </Button>
        {websiteUrl ? (
          <Button type="button" variant="secondary" onClick={() => { void fetchWebsiteIcon(websiteUrl); }}>
            <Download size={14} />{loading === 'website' ? t('pluginUi.fetchingAvatar') : t('pluginUi.fetchAvatar')}
          </Button>
        ) : null}
      </div>
      <input ref={fileInput} type="file" hidden accept={brandIconFileAccept} onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void upload(file);
      }} />
    </fieldset>
  );
}
