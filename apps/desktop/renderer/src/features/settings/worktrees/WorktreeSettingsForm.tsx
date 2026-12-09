import { useId, type ReactNode } from 'react';
import { SettingsGroup } from '../../../shared/ui/SettingsViewUi.js';

export function WorktreeSettingsForm({ title, children, onFlush }: {
  title: string;
  children: ReactNode;
  onFlush(): Promise<boolean>;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} onBlur={() => void onFlush()} onKeyDown={(event) => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement) {
        event.preventDefault();
        void onFlush();
      }
    }}>
      <SettingsGroup title={<h2 id={headingId} className="worktree-settings__heading">{title}</h2>}>
        {children}
      </SettingsGroup>
    </section>
  );
}
