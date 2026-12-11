import { ChevronDown } from 'lucide-react';
import { useId, useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { Button } from '../../../shared/ui/primitives.js';

export function WorkspaceChatProjectControls({ children, floating, headerSlot, projectName }: Readonly<{
  children: ReactNode;
  floating: boolean;
  headerSlot: HTMLElement | null;
  projectName?: string;
}>) {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => { if (!headerSlot) setOpen(false); }, [headerSlot]);

  return <>
    {headerSlot && createPortal(
      <Button variant="ghost" className="workspace-chat-dock__project" title={projectName}
        aria-label={t('workspace.chat.projectOptions')} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span>{projectName || t('sidebar.projects')}</span><ChevronDown size={12} aria-hidden="true" />
      </Button>, headerSlot,
    )}
    {/* Keep the pending project selection or Git checkout alive when its controls are hidden. */}
    <div className="workspace-chat-dock__project-options" id={id} hidden={floating && (!headerSlot || !open)}>{children}</div>
  </>;
}
