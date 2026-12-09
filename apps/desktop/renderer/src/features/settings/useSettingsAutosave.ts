import { SettingsAutosave, useToast, type SettingsSaveTiming } from '@setsuna-desktop/renderer-ui';
import { useEffect, useMemo, useRef } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';

export function createSettingsSaveSession() {
  return { queue: new SettingsAutosave(), failureToast: null as number | null };
}

/** The queue and its retry notification belong to the same form, including writes finishing after navigation. */
export function useSettingsAutosave(session: ReturnType<typeof createSettingsSaveSession>) {
  const toast = useToast();
  const { t } = useI18n();
  const feedback = useRef({ toast, t });
  feedback.current = { toast, t };
  useEffect(() => () => { void session.queue.flush(); }, [session]);

  return useMemo(() => {
    const { queue } = session;
    function clearFailure() {
      if (session.failureToast !== null) feedback.current.toast.dismiss(session.failureToast);
      session.failureToast = null;
    }
    const flush = async () => {
      try { await queue.flush(); return true; }
      catch { return false; }
    };
    function stage(write: () => Promise<void>, when?: SettingsSaveTiming) {
      queue.stage(async (isCurrent) => {
        try {
          await write();
          if (isCurrent()) clearFailure();
        } catch (error) {
          if (isCurrent()) {
            const { t, toast } = feedback.current;
            clearFailure();
            session.failureToast = toast.error(error instanceof Error ? error.message : String(error), {
              durationMs: null, action: { label: t('common.retry'), onClick: () => { void flush(); } },
            });
          }
          throw error;
        }
      }, when);
    }
    return { stage, flush, discard() { queue.cancel(); clearFailure(); } };
  }, [session]);
}
