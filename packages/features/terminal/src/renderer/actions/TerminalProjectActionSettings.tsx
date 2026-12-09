import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { SettingsViewUi } from '@setsuna-desktop/renderer-contracts/settings';
import { Plus } from 'lucide-react';
import { useCallback, useEffect } from 'react';
import type { TerminalAction } from '../../contracts/index.js';
import { useTerminalActionsHost } from './context.js';
import { TerminalActionDialog } from './TerminalActionDialog.js';
import { TerminalActionIcon } from './TerminalActionIcon.js';
import { useTerminalActionEditor } from './useTerminalActionEditor.js';
import { useTerminalActions } from './useTerminalActions.js';
import './actions.css';

export function TerminalProjectActionSettings({ projectId, translate: t, ui }: {
  projectId: string; translate: RendererTranslate; ui: SettingsViewUi;
}) {
  const host = useTerminalActionsHost();
  const consumeDraft = host?.consumeDraft;
  const onDraftConsumed = useCallback(() => { consumeDraft?.(projectId); }, [consumeDraft, projectId]);
  return <ui.Section featureId="terminal">
    <ProjectActions key={projectId} projectId={projectId} translate={t} ui={ui}
      initialAction={host?.selection?.project.id === projectId ? host.selection.draft : undefined}
      onDraftConsumed={onDraftConsumed} />
  </ui.Section>;
}

function ProjectActions({ projectId, translate, ui, initialAction, onDraftConsumed }: {
  projectId: string;
  translate: RendererTranslate;
  ui: SettingsViewUi;
  initialAction?: TerminalAction;
  onDraftConsumed(): void;
}) {
  const actions = useTerminalActions(projectId, translate);
  if (!actions.ready) return null;
  return <ActionList saved={actions.actions} onSave={actions.replace} translate={translate} ui={ui}
    initialAction={initialAction} onDraftConsumed={onDraftConsumed} />;
}

function ActionList({ saved, onSave, initialAction, onDraftConsumed, translate: t, ui }: {
  saved: readonly TerminalAction[];
  onSave(actions: readonly TerminalAction[], base: readonly TerminalAction[]): boolean;
  initialAction?: TerminalAction;
  onDraftConsumed(): void;
  translate: RendererTranslate;
  ui: SettingsViewUi;
}) {
  const editor = useTerminalActionEditor(saved, onSave, initialAction);
  // The quick-add form hands its unsaved fields to this editor only once.
  useEffect(onDraftConsumed, [onDraftConsumed]);
  return <>
    <ui.Group title={t('feature.terminal.actions.title')} action={
      <ui.Button icon={<Plus size={14} aria-hidden="true" />} aria-haspopup="dialog" onClick={editor.add}>
        {t('feature.terminal.actions.add')}
      </ui.Button>
    }>
      {saved.length > 0 ? saved.map((action) => <ui.NavigationRow key={action.id} label={action.name}
        icon={<TerminalActionIcon icon={action.icon} size={18} />} onClick={() => editor.open(action)} />)
        : <ui.EmptyState title={t('feature.terminal.actions.empty')} />}
    </ui.Group>
    {editor.editing ? <TerminalActionDialog key={editor.editing.action.id} mode="settings" translate={t}
      action={editor.editing.action} creating={editor.editing.creating} onSave={editor.save}
      onRemove={editor.editing.creating ? undefined : editor.remove} onClose={editor.close} /> : null}
  </>;
}
