import { useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';

export type DesignTextSubmitTrigger = 'blur' | 'submit';

export function useDesignTextSubmission(
  onCommit: (text: string, trigger: DesignTextSubmitTrigger) => Promise<boolean>,
  onCancel: (field: HTMLTextAreaElement) => void,
) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const saving = useRef(false);
  const cancelled = useRef(false);
  const [pending, setPending] = useState(false);

  async function submit(text: string, trigger: DesignTextSubmitTrigger) {
    if (saving.current || cancelled.current) return;
    saving.current = true;
    setPending(true);
    try {
      if (!await onCommit(text, trigger)) ref.current?.focus({ preventScroll: true });
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return {
    ref, readOnly: pending,
    onFocus: () => { cancelled.current = false; },
    onBlur: (event: FocusEvent<HTMLTextAreaElement>) => { void submit(event.currentTarget.value, 'blur'); },
    onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
      event.stopPropagation();
      if (event.nativeEvent.isComposing || event.keyCode === 229 || saving.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelled.current = true;
        onCancel(event.currentTarget);
      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        void submit(event.currentTarget.value, 'submit');
      }
    },
  };
}
