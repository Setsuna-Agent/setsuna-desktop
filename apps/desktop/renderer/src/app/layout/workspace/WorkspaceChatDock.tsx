import { MessageCircleMore, Minus } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { IconButton } from '../../../shared/ui/primitives.js';
import { WorkspaceChatProjectControls } from './WorkspaceChatProjectControls.js';
import { useWorkspaceChatDockGestures } from './useWorkspaceChatDockGestures.js';
import { dockResizeEdges } from './workspaceChatDockGeometry.js';
import '../../styles/workspace-chat-dock.css';

export function WorkspaceChatDock({ floating, title, projectName, running, revealRequests, children }: Readonly<{
  floating: boolean;
  title?: string;
  projectName?: string;
  running: boolean;
  revealRequests: readonly (number | undefined)[];
  children(state: { visible: boolean; focusOnReveal: boolean; placeStarterControls(controls: ReactNode): ReactNode }): ReactNode;
}>) {
  const { t } = useI18n();
  const panelId = useId();
  const launcher = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const previousRequests = useRef<typeof revealRequests>([]);
  const [openedBy, setOpenedBy] = useState<'launcher' | 'request' | null>(null);
  const [projectSlot, setProjectSlot] = useState<HTMLDivElement | null>(null);
  const expanded = openedBy !== null;
  const mode = floating ? (expanded ? 'open' : 'closed') : undefined;
  const gestures = useWorkspaceChatDockGestures(mode);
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
    returnFocus.current = true;
    setOpenedBy(null);
  };

  useLayoutEffect(() => {
    if (mode === 'closed' && returnFocus.current) launcher.current?.focus({ preventScroll: true });
    returnFocus.current = false;
  }, [mode]);

  const activity = running && <span className="sd-spinner workspace-chat-dock__activity"
    role="status" aria-label={t('chat.assistant.processing')} />;
  // Only the starter knows when project selection is available during the first send.
  const placeStarterControls = (controls: ReactNode) => controls && <WorkspaceChatProjectControls
    floating={floating} headerSlot={expanded ? projectSlot : null} projectName={projectName}>{controls}</WorkspaceChatProjectControls>;
  return <div ref={gestures.areaRef} className="workspace-chat-dock" data-state={mode}
    data-chat-screenshot-owner={!visible || undefined}>
    {mode === 'closed' && <IconButton ref={launcher} className="workspace-chat-dock__launcher"
      label={t('workspace.chat.expand')} aria-controls={panelId} aria-expanded={false} aria-busy={running || undefined}
      onPointerDown={event => gestures.start(event)}
      onClick={event => { if (!gestures.isDragClick(event.detail)) setOpenedBy('launcher'); }}>
      <MessageCircleMore size={22} />{activity}
    </IconButton>}
    {/* Both layouts keep the same editor, transcript and in-flight submission mounted. */}
    <section ref={gestures.panelRef} className="workspace-chat-dock__panel" id={panelId} aria-label={floating ? heading : undefined}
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
      {floating && <header className="workspace-chat-dock__header" onPointerDown={event => {
        if (event.target instanceof Element && !event.target.closest('button')) gestures.start(event);
      }}>
        <span className="workspace-chat-dock__title" title={heading}>{heading}</span>
        <div className="workspace-chat-dock__project-slot" ref={setProjectSlot} />
        {expanded && activity}
        <IconButton className="workspace-chat-dock__minimize" label={t('workspace.chat.minimize')}
          aria-controls={panelId} aria-expanded={true} onClick={minimize}>
          <Minus size={16} />
        </IconButton>
      </header>}
      {children({ visible, focusOnReveal: !floating || openedBy === 'launcher', placeStarterControls })}
      {mode === 'open' && dockResizeEdges.map(edge => <span key={edge} aria-hidden="true"
        className="workspace-chat-dock__resize" data-edge={edge} onPointerDown={event => gestures.start(event, edge)} />)}
    </section>
  </div>;
}
