import type { WorktreeSettingState } from '@setsuna-desktop/contracts';
import { usePageSessionState, useToast, type SettingsSaveTiming } from '@setsuna-desktop/renderer-ui';
import { useEffect, useRef, useState } from 'react';
import { createSettingsSaveSession, useSettingsAutosave } from '../useSettingsAutosave.js';

type SaveWhen = SettingsSaveTiming | 'invalid';
export type WorktreeForm<T, State = WorktreeSettingState<T>> = {
  saved: State;
  draft: T;
  change<K extends keyof T>(field: K, value: T[K], when?: SaveWhen): void;
  flush(): Promise<boolean>;
};

type Fields<T, State> = { saved: State; draft: T; edits: Partial<T> };

export function useWorktreeForm<T extends object, State extends WorktreeSettingState<T>>(
  resource: string,
  read: () => Promise<State>,
  write: (input: WorktreeSettingState<T>) => Promise<State>,
) {
  const [session, remember] = usePageSessionState(resource, () => ({
    ...createSettingsSaveSession(),
    fields: undefined as Fields<T, State> | undefined,
    publish: undefined as (() => void) | undefined,
  }));
  const autosave = useSettingsAutosave(session);
  const toast = useToast();
  const feedback = useRef(toast);
  feedback.current = toast;
  const [form, setForm] = useState<WorktreeForm<T, State> | null>(null);

  useEffect(() => {
    let active = true;
    function publish() {
      if (!active || !session.fields) return;
      const { saved, draft } = session.fields;
      setForm({ saved, draft, change, flush: autosave.flush });
    }

    function change<K extends keyof T>(field: K, value: T[K], when: SaveWhen = 'debounced') {
      const fields = session.fields;
      if (!active || !fields) return;
      fields.draft = { ...fields.draft, [field]: value };
      const patch = { ...fields.edits };
      if (when === 'invalid') delete patch[field];
      else patch[field] = value;
      fields.edits = patch;
      remember(session);
      publish();
      autosave.stage(async () => {
        // Apply only edited fields to the latest runtime revision, keeping uncommitted typing in the editor.
        const { saved } = fields;
        const next = { ...saved.value, ...patch };
        if (JSON.stringify(next) !== JSON.stringify(saved.value)) {
          fields.saved = await write({ revision: saved.revision, value: next });
        }
        if (fields.edits === patch) fields.edits = {};
        session.publish?.();
      }, when === 'invalid' ? 'blur' : when);
    }

    async function load() {
      try {
        // Returning to this project can overlap its last write or a retry from the notification.
        const outgoing = session.queue.inFlight;
        if (outgoing) await outgoing.catch(() => undefined);
        if (!active) return;
        const base = session.fields?.saved;
        const saved = await read();
        if (!active) return;
        if (base === session.fields?.saved && (!session.queue.dirty || base?.revision !== saved.revision)) {
          // Reopening after an external change loads its revision and retires the obsolete retry.
          if (session.queue.dirty) autosave.discard();
          session.fields = { saved, draft: saved.value, edits: {} };
        }
        session.publish = publish;
        publish();
      } catch (error) {
        if (active) feedback.current.error(error instanceof Error ? error.message : String(error));
      }
    }
    void load();
    return () => {
      active = false;
      session.publish = undefined;
      if (!session.queue.dirty) session.fields = undefined;
    };
  }, [read, write, autosave, session, remember]);

  return { form, flush: autosave.flush };
}
