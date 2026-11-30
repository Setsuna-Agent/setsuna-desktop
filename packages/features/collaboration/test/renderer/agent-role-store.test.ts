import { createFeatureScope } from '@setsuna-desktop/feature-core/scope';
import { expect, it, vi } from 'vitest';
import {
  collaborationFeature,
  defaultCollaborationAgentSettings,
  type CollaborationAvatarKey,
  type CollaborationSettingsState,
} from '../../src/contracts/index.js';
import { createCollaborationAgentRoleStore } from '../../src/renderer/agent-role-store.js';
import type { CollaborationClient } from '../../src/renderer/client.js';

it('shares the first role read and keeps a newer save when a refresh returns late', async ({ onTestFinished }) => {
  const scope = createFeatureScope({ featureId: collaborationFeature.id, process: 'renderer', scopeId: 'agent-role-test' });
  scope.activate();
  onTestFinished(() => scope.finishDispose());
  const first = Promise.withResolvers<CollaborationSettingsState>();
  const refresh = Promise.withResolvers<CollaborationSettingsState>();
  const before = settings(3, 'circle');
  const after = settings(4, 'gem');
  const readSettings = vi.fn<CollaborationClient['readSettings']>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(refresh.promise);
  const store = createCollaborationAgentRoleStore({ readSettings, updateSettings: async () => after }, scope.scope);
  const changed = vi.fn();
  store.subscribe(changed);
  expect(readSettings).not.toHaveBeenCalled();

  const historyLoad = store.load();
  const menuLoad = store.load({ refresh: true });
  expect(readSettings).toHaveBeenCalledOnce();
  first.resolve(before);
  await Promise.all([historyLoad, menuLoad]);
  expect(store.snapshot()?.find(({ name }) => name === 'design-reviewer')?.avatar).toEqual({ type: 'preset', key: 'circle' });

  await store.load();
  expect(readSettings).toHaveBeenCalledOnce();
  const late = store.load({ refresh: true });
  expect(readSettings).toHaveBeenCalledTimes(2);
  await store.updateSettings({ expectedRevision: before.revision, settings: after.settings });
  expect(store.snapshot()?.find(({ name }) => name === 'design-reviewer')?.avatar).toEqual({ type: 'preset', key: 'gem' });
  refresh.resolve(before);
  await late;
  expect(store.snapshot()?.find(({ name }) => name === 'design-reviewer')?.avatar).toEqual({ type: 'preset', key: 'gem' });
  expect(changed).toHaveBeenCalledTimes(2);
});

function settings(revision: number, key: CollaborationAvatarKey): CollaborationSettingsState {
  return { revision, availableModels: [], settings: { roles: [...defaultCollaborationAgentSettings().roles, {
    name: 'design-reviewer', displayName: '设计师', avatar: { type: 'preset', key },
    description: '', instructions: '', model: null, reasoningEffort: null,
  }] } };
}
