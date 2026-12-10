import { MessageCircleMore, Minus } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { IconButton } from '../../../shared/ui/primitives.js';
import '../../styles/workspace-chat-dock.css';

export function WorkspaceChatDock({ floating, title, running, revealRequests, children }: Readonly<{
  floating: boolean;
  title?: string;
  running: boolean;
  revealRequests: readonly (number | undefined)[];
  children(state: { visible: boolean; focusOnReveal: boolean }): ReactNode;
}>) {
  const { t } = useI18n();
  const panelId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const previousRequests = useRef<typeof revealRequests>([]);
  const [openedBy, setOpenedBy] = useState<'launcher' | 'request' | null>(null);
  const expanded = openedBy !== null;
  const visible = !floating || expanded;
  const heading = title || t('app.newChat');

  useLayoutEffect(() => {
    // Each entry has its own counter. A pending composer request must not mask a later find.
    const requested = revealRequests.some((id, index) => id && id !== previousRequests.current[index]);
    previousRequests.current = floating ? revealRequests : [];
    if (!floating) setOpenedBy(null);
    else if (requested) setOpenedBy(current => current ?? 'request');
  }, [floating, revealRequests]);

  const minimize = () => {
    toggle.current?.focus({ preventScroll: true });
    setOpenedBy(null);
  };

  return <div className="workspace-chat-dock" data-state={floating ? (expanded ? 'open' : 'closed') : undefined}
    data-running={floating && running || undefined} data-chat-screenshot-owner={!visible || undefined}>
    {floating && <IconButton ref={toggle} className="workspace-chat-dock__toggle"
      label={t(expanded ? 'workspace.chat.minimize' : 'workspace.chat.expand')}
      aria-controls={panelId} aria-expanded={expanded} onClick={expanded ? minimize : () => setOpenedBy('launcher')}>
      {expanded ? <Minus size={16} /> : <MessageCircleMore size={22} />}
    </IconButton>}
    {/* Both layouts keep the same editor, transcript and in-flight submission mounted. */}
    <section className="workspace-chat-dock__panel" id={panelId} aria-label={floating ? heading : undefined}
      aria-hidden={!visible || undefined} {...{ inert: visible ? undefined : '' }}
      onKeyDown={floating && expanded ? event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
        // Find and multi-select handle Escape at document/window level, after this event bubbles.
        if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)
          || event.currentTarget.querySelector('[data-content-find-bar], .chat-selection-bar')) return;
        event.preventDefault();
        event.stopPropagation();
        minimize();
      } : undefined}>
      {floating && <header className="workspace-chat-dock__header">
        <span className="workspace-chat-dock__mark" aria-hidden="true"><MessageCircleMore size={16} /></span>
        <span className="workspace-chat-dock__title" title={heading}>{heading}</span>
      </header>}
      {children({ visible, focusOnReveal: !floating || openedBy === 'launcher' })}
    </section>
  </div>;
}
