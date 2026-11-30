import type { AssistantAvatarFieldProps, AssistantAvatarProps, AssistantModelPickerProps, AssistantsHostUi } from '@setsuna-desktop/feature-assistants/renderer';
import { BlobatarAvatar, IconButton, normalizeIconColor, Popover, ToastNotice } from '@setsuna-desktop/renderer-ui';
import { Pencil } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { IconAvatarPicker } from '../../shared/ui/icon-avatars/IconAvatarPicker.js';
import { PresetAvatar, type PresetAvatarImageProps } from '../../shared/ui/icon-avatars/PresetAvatar.js';
import { ProjectIcon } from '../../shared/ui/ProjectIcon.js';
import { useIconAvatarDraft } from '../../shared/ui/icon-avatars/useIconAvatarDraft.js';
import { FeatureModelPicker } from '../feature-ui/FeatureModelPicker.js';
import { ASSISTANT_AVATAR_PRESET_KEYS, assistantAvatarSeed, DEFAULT_ASSISTANT_AVATAR } from './assistant-avatar-presets.js';

function AssistantAvatarImage({ presetKey, color, className }: PresetAvatarImageProps) {
  return <BlobatarAvatar seed={assistantAvatarSeed(presetKey)} color={color} className={className} />;
}

export function AssistantAvatar({ assistant, size = 'menu', className }: AssistantAvatarProps) {
  return <PresetAvatar avatar={assistant.avatar ?? DEFAULT_ASSISTANT_AVATAR} PresetImage={AssistantAvatarImage}
    color={normalizeIconColor(assistant.avatarColor)} variant={size} className={className} />;
}

function AssistantAvatarField({ value, seed, label, disabled, onBusyChange, onChange }: AssistantAvatarFieldProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // Keep uploads alive when the popover content unmounts on dismissal.
  const draft = useIconAvatarDraft(value.avatar);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  // The shared picker keeps uploads and preset choices in its own draft; mirror them into the form.
  useEffect(() => {
    const { value, onChange } = latest.current;
    if (draft.avatar !== value.avatar) onChange({ ...value, avatar: draft.avatar });
  }, [draft.avatar]);
  useEffect(() => { onBusyChange(draft.loading !== null); }, [draft.loading, onBusyChange]);
  return <>
    <Popover open={open && !disabled} onOpenChange={setOpen} placement="bottomLeft" className="assistant-avatar-picker" contentLabel={label} content={
      <IconAvatarPicker compact draft={draft} disabled={disabled} label={label} color={normalizeIconColor(value.avatarColor)}
        presetKeys={ASSISTANT_AVATAR_PRESET_KEYS} PresetImage={AssistantAvatarImage}
        textColorLabel={t('feature.assistants.avatarNeutralColor')}
        onReset={() => { draft.setAvatar(undefined); onChange({}); setOpen(false); }}
        onColorChange={(avatarColor) => onChange({ ...value, avatarColor })} />
    }>
      <IconButton label={label} className="assistant-profile-avatar" disabled={disabled || draft.loading !== null}>
        <AssistantAvatar assistant={{ ...value, id: seed ?? '' }} size="list" className="assistant-profile-avatar__image" />
        <span className="assistant-profile-avatar__edit" aria-hidden="true"><Pencil size={12} /></span>
      </IconButton>
    </Popover>
    {draft.error ? <ToastNotice key={draft.errorRevision} message={draft.error} /> : null}
  </>;
}

function AssistantModelPicker({ translate, ...props }: AssistantModelPickerProps) {
  return <FeatureModelPicker {...props} label={translate('feature.assistants.model')} defaultLabel={translate('feature.assistants.defaultModel')} />;
}

export const assistantsHostUi: AssistantsHostUi = Object.freeze({
  Avatar: AssistantAvatar,
  AvatarField: AssistantAvatarField,
  ModelPicker: AssistantModelPicker,
  ProjectIcon,
});
