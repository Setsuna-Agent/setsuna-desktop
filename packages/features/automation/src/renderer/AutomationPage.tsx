import type { ReactNode } from 'react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { ChatTurnNavigationRequest } from '@setsuna-desktop/renderer-contracts/chat';
import { Button, ToastNotice } from '@setsuna-desktop/renderer-ui';
import type { AutomationClient } from './client.js';
import { TaskEditor } from './TaskEditor.js';
import { AutomationStarter, AutomationStarterSuggestions } from './AutomationStarter.js';
import { AutomationActivity } from './AutomationActivity.js';
import { useAutomationPage } from './useAutomationPage.js';
import { AutomationTaskRow } from './AutomationTaskRow.js';
import { useAutomationTaskActions } from './useAutomationTaskActions.js';
import { createAutomationToolbar, type AutomationToolbarProps } from './task-toolbar.js';
import { AutomationCreateMenu } from './AutomationCreateMenu.js';
import type { AutomationRendererHost } from './host.js';

export function AutomationPage({ client, threadId, openConversation, onSelectStarterPrompt, renderSidebar, renderConversation, renderToolbar, ModelPicker, translate: t, locale }: {
  client: AutomationClient; threadId?: string; openConversation(threadId: string): Promise<boolean>;
  onSelectStarterPrompt(prompt: string): void;
  ModelPicker: AutomationRendererHost['ModelPicker'];
  renderSidebar?(sidebar: ReactNode): ReactNode;
  renderToolbar(props: AutomationToolbarProps): ReactNode;
  renderConversation(starterContent?: ReactNode, starterFooter?: ReactNode, turnNavigationRequest?: ChatTurnNavigationRequest): ReactNode;
  translate: RendererTranslate; locale: string;
}) {
  const page = useAutomationPage(client, threadId, openConversation);
  const actions = useAutomationTaskActions(client, page.perform, t);
  const task = page.selectedTask;
  const isSetupConversation = !task && page.selectedRunId === null;
  const sidebar = (
    <div className="automation-sidebar">
      <header className="app-sidebar__page-heading automation-sidebar__header"><h2>{t('feature.automation.title')}</h2>
        <AutomationCreateMenu busy={page.busy} translate={t} onCreateChat={() => void page.newConversation()}
          onCreateForm={() => void actions.create(isSetupConversation ? page.conversationId ?? undefined : undefined)} />
      </header>
      <div className="automation-sidebar__tasks">
        {page.snapshot.tasks.map((item) => <AutomationTaskRow key={item.id} task={item} active={page.selectedRunId === null && item.id === task?.id} busy={page.busy} actions={actions} onSelect={page.select} translate={t} locale={locale} />)}
      </div>
      <AutomationActivity entries={page.activity} selectedRunId={page.selectedRunId} busy={page.busy}
        translate={t} locale={locale} onSelect={page.select} onDelete={actions.removeRun} />
    </div>
  );
  return <>
    {task ? renderToolbar(createAutomationToolbar(task, page.busy, actions, t)) : null}
    {renderSidebar ? renderSidebar(sidebar) : <aside>{sidebar}</aside>}
    {page.error ? <div className="automation-error" role="alert">{page.error}<Button variant="ghost" disabled={page.busy} onClick={page.retry}>{t('feature.automation.retry')}</Button></div> : null}
    {page.conversationId && threadId === page.conversationId ? renderConversation(
      isSetupConversation ? <AutomationStarter translate={t} /> : undefined,
      isSetupConversation ? <AutomationStarterSuggestions translate={t} onSelect={onSelectStarterPrompt} /> : undefined,
      page.turnNavigationRequest,
    ) : <div className="automation-loading" role="status">{t('feature.automation.loading')}</div>}
    <ToastNotice message={page.actionError} />
    {actions.editor ? <TaskEditor task={actions.editor.task} threadId={actions.editor.threadId} client={client} models={page.snapshot.models} projects={page.snapshot.projects} ModelPicker={ModelPicker} translate={t} onClose={actions.closeEditor} onSaved={() => { void page.perform(async () => undefined); }} /> : null}
  </>;
}
