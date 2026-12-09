import { useEffect, useRef, useState } from 'react';
import { usePageSessionState } from '@setsuna-desktop/renderer-ui';
import type { RuntimePreferenceInput } from '../settings-types.js';
import { createSettingsSaveSession, useSettingsAutosave } from '../useSettingsAutosave.js';

export function usePersonalizationPrompt(value: string, save: (input: RuntimePreferenceInput) => Promise<void>) {
  const [session, remember] = usePageSessionState('settings:personalization:prompt', () => ({
    ...createSettingsSaveSession(), draft: value,
  }));
  const autosave = useSettingsAutosave(session);
  const [draft, setDraft] = useState(session.queue.dirty ? session.draft : value);
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    if (!session.queue.dirty) {
      session.draft = value;
      setDraft(value);
    }
  }, [value, session]);

  return {
    draft,
    flush: autosave.flush,
    change(next: string) {
      session.draft = next;
      remember(session);
      setDraft(next);
      autosave.stage(() => saveRef.current({ globalPrompt: next }));
    },
  };
}
