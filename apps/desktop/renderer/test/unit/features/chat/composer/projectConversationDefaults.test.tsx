// @vitest-environment happy-dom
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { PageSessionProvider } from '@setsuna-desktop/renderer-ui';
import { afterEach, expect, it, vi } from 'vitest';
import type { RuntimeConfigState, RuntimeThread, WorkspaceProject } from '@setsuna-desktop/contracts';
import { useRuntimeConfigState } from '../../../../../src/services/runtime-client/useRuntimeConfigState.js';
import { useComposerModelSelection } from '../../../../../src/features/chat/composer/preferences/useComposerModelSelection.js';
import { useChatComposerModeController } from '../../../../../src/features/chat/composer/useChatComposerModeController.js';
import { CHAT_THINKING_PREFERENCES_STORAGE_KEY, readChatThinkingPreference, writeChatThinkingPreference } from '../../../../../src/features/chat/composer/chatThinkingPreferences.js';
import { modelOptionKey } from '../../../../../src/shared/ui/model-picker/modelOptions.js';

afterEach(() => { cleanup(); localStorage.clear(); });
const model = (id: string) => ({ id, name: id, code: id, enabled: id === 'global', maxOutputTokens: 4096, thinkingEnabled: true, thinkingEfforts: ['low', 'high'], defaultThinkingEffort: 'low' });
const provider = { id: 'provider', provider: 'openai-responses' as const, name: 'Provider', enabled: true, apiKeySet: false, apiKeyPreview: '', baseUrl: 'https://example.test', models: [model('global'), model('project')] };
const config = { providers: [provider], activeProviderId: provider.id } as RuntimeConfigState;
const project: WorkspaceProject = { id: 'project', name: 'Project', createdAt: '', updatedAt: '', conversationDefaults: { model: { providerId: provider.id, modelId: 'project' } } };
it('keeps existing conversations on their binding until the user changes it', async () => {
  const onSelectModel = vi.fn();
  const currentThread = { id: 'existing', modelBinding: { providerId: provider.id, modelId: 'global', modelCode: 'global' } } as RuntimeThread;
  const view = renderHook(() => useComposerModelSelection({ config, activeProject: project, currentThread, onSelectModel }));
  expect(view.result.current.selectedThreadModel.reference?.modelId).toBe('global');
  expect(view.result.current.turnModelSelection).toBeUndefined();
  expect(onSelectModel).not.toHaveBeenCalled();
  await act(() => view.result.current.selectModel(provider.id, 'project'));
  expect(onSelectModel).toHaveBeenCalledWith(provider.id, 'project', 'existing');
});
it('falls back when a stored default is unavailable and seeds thinking without rewriting the global preference', () => {
  const unavailable = { ...project, conversationDefaults: { model: { providerId: provider.id, modelId: 'removed' } } };
  const selection = renderHook(() => useComposerModelSelection({ config, activeProject: unavailable, currentThread: null, onSelectModel: vi.fn() }));
  expect(selection.result.current.turnModelSelection?.modelId).toBe('global');
  const defaults = { enabled: true, effort: 'high' };
  const thinking = renderHook(() => useChatComposerModeController({ model: provider.models[0], provider, defaultThinking: defaults }));
  expect(thinking.result.current.createSendOptions({ attachments: [], selectedSkillIds: [], selectedSkillReferences: [] })).toMatchObject({ thinking: true, thinkingEffort: 'high' });
  expect(localStorage.getItem(CHAT_THINKING_PREFERENCES_STORAGE_KEY)).toBeNull();
  act(() => thinking.result.current.setThinkingEffort('low'));
  expect(localStorage.getItem(CHAT_THINKING_PREFERENCES_STORAGE_KEY)).toContain('low');
});

it('shares manual picks across new chats while respecting project models and explicit overrides in their own draft', async () => {
  const ordinary = { ...project, id: 'ordinary', conversationDefaults: undefined };
  const other = { ...provider, id: 'other', models: [model('global')] };
  const initial = { ...config, providers: [provider, other] };
  const modelProvider = {
    providerProjection: () => null,
    selectProviderModel: vi.fn(async (activeProviderId: string) => ({ ...initial, activeProviderId })),
    subscribe: () => () => undefined,
  };
  const client = { saveConfig: vi.fn() };
  const { result: runtime } = renderHook(() => useRuntimeConfigState({ client, modelProvider }));
  act(() => runtime.current.replaceConfig(initial));

  let current!: ReturnType<typeof useComposerModelSelection>;
  function Composer({ draft, activeProject }: { draft: string; activeProject?: WorkspaceProject }) {
    current = useComposerModelSelection({
      preferenceKey: draft, config: runtime.current.config, currentThread: null, activeProject,
      onSelectModel: runtime.current.selectProviderModel,
    });
    return null;
  }
  const chat = (draft: string, activeProject?: WorkspaceProject) =>
    <PageSessionProvider><Composer key={draft} draft={draft} activeProject={activeProject} /></PageSessionProvider>;
  const view = render(chat('ordinary', ordinary));
  await act(() => current.selectModel(other.id, 'global'));
  view.rerender(chat('pinned', project));
  expect(current.turnModelSelection).toEqual(project.conversationDefaults?.model);
  view.rerender(chat('no-project'));
  expect(current.turnModelSelection).toEqual({ providerId: other.id, modelId: 'global' });

  view.rerender(chat('pinned', project));
  await act(() => current.selectModel(provider.id, 'global'));
  view.rerender(chat('ordinary', ordinary));
  expect(current.turnModelSelection).toEqual({ providerId: provider.id, modelId: 'global' });
  view.rerender(chat('pinned', project));
  expect(current.turnModelSelection?.modelId).toBe('global');
  view.rerender(chat('next', project));
  expect(current.turnModelSelection).toEqual(project.conversationDefaults?.model);
});

it('inherits the main model without rebinding a side chat and targets only the side chat on a manual switch', async () => {
  const parentThread = {
    id: 'main', modelBinding: { providerId: provider.id, modelId: 'main', modelCode: 'main' },
  } as RuntimeThread;
  const sideConfig = { ...config, providers: [{ ...provider, models: [...provider.models, model('main')] }] };
  const onSelectModel = vi.fn();
  const { result, rerender } = renderHook((currentThread: RuntimeThread | null) => useComposerModelSelection({
    config: sideConfig, currentThread, parentThread, activeProject: project, onSelectModel,
  }), { initialProps: null as RuntimeThread | null });
  expect(result.current.selectedThreadModel.model?.id).toBe('main');
  expect(result.current.turnModelSelection).toBeUndefined();
  expect(onSelectModel).not.toHaveBeenCalled();

  await act(() => result.current.selectModel(provider.id, 'global'));
  expect(onSelectModel).toHaveBeenCalledWith(provider.id, 'global', undefined);
  expect(result.current.turnModelSelection).toEqual({ providerId: provider.id, modelId: 'global' });
  rerender({ id: 'side', kind: 'side', modelBinding: { providerId: provider.id, modelId: 'global', modelCode: 'global' } } as RuntimeThread);
  expect(result.current.selectedThreadModel.model?.id).toBe('global');
  expect(result.current.turnModelSelection).toBeUndefined();
  await act(() => result.current.selectModel(provider.id, 'project'));
  expect(onSelectModel).toHaveBeenLastCalledWith(provider.id, 'project', 'side');
});

it('updates thinking defaults when a new draft claims a project using the same model, then preserves them after sending', () => {
  type Props = Pick<Parameters<typeof useChatComposerModeController>[0], 'currentThreadId' | 'defaultThinking'>;
  const view = renderHook((props: Props) => useChatComposerModeController({
    ...props, model: provider.models[0], provider,
  }), { initialProps: { currentThreadId: null } as Props });
  view.rerender({ currentThreadId: null, defaultThinking: { enabled: true, effort: 'high' } });
  expect(view.result.current.createSendOptions({ attachments: [], selectedSkillIds: [], selectedSkillReferences: [] }))
    .toMatchObject({ thinking: true, thinkingEffort: 'high' });
  view.rerender({ currentThreadId: null, defaultThinking: { enabled: false, effort: 'low' } });
  expect(view.result.current.thinkingEnabled).toBe(false);
  expect(view.result.current.thinkingEffort).toBe('low');
  view.rerender({ currentThreadId: null, defaultThinking: { enabled: true, effort: 'high' } });
  view.rerender({ currentThreadId: 'created-thread' });
  expect(view.result.current.createSendOptions({ attachments: [], selectedSkillIds: [], selectedSkillReferences: [] }))
    .toMatchObject({ thinking: true, thinkingEffort: 'high' });
});

it('keeps an explicit thinking choice when project defaults change on the same model', () => {
  const view = renderHook(({ effort }: { effort: string }) => useChatComposerModeController({
    model: provider.models[0], provider, defaultThinking: { enabled: true, effort },
  }), { initialProps: { effort: 'high' } });
  act(() => view.result.current.setThinkingEffort('low'));
  view.rerender({ effort: 'low' });
  view.rerender({ effort: 'high' });
  expect(view.result.current.thinkingEffort).toBe('low');
  expect(localStorage.getItem(CHAT_THINKING_PREFERENCES_STORAGE_KEY)).toContain('low');
});

it('applies saved feature settings to an existing composer without adopting or rewriting its general model preference', () => {
  const selectedModel = { ...provider.models[0], thinkingEfforts: ['medium', 'high'], defaultThinkingEffort: 'medium' };
  const key = modelOptionKey(provider.id, selectedModel.id);
  writeChatThinkingPreference(key, { enabled: true, effort: 'medium' });
  type Props = Pick<Parameters<typeof useChatComposerModeController>[0], 'defaultThinking'>;
  const view = renderHook((props: Props) => useChatComposerModeController({
    ...props, currentThreadId: 'assistant-thread', model: selectedModel, provider,
  }), { initialProps: {} as Props });
  const options = () => view.result.current.createSendOptions({ attachments: [], selectedSkillIds: [], selectedSkillReferences: [] });
  expect(options()).toMatchObject({ thinking: true, thinkingEffort: 'medium' });
  view.rerender({ defaultThinking: { enabled: true, effort: 'high' } });
  expect(options()).toMatchObject({ thinking: true, thinkingEffort: 'high' });
  expect(readChatThinkingPreference(key)).toEqual({ enabled: true, effort: 'medium' });
  act(() => view.result.current.setThinkingEffort('medium'));
  view.rerender({ defaultThinking: { enabled: false, effort: '' } });
  expect(options()).toMatchObject({ thinking: false });
  expect(options()).not.toHaveProperty('thinkingEffort');
});
