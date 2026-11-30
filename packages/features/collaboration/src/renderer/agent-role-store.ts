import type { FeatureScope } from '@setsuna-desktop/feature-core/scope';
import type { CollaborationAgentSummary, CollaborationSettingsState, CollaborationSettingsUpdate } from '../contracts/index.js';
import type { CollaborationClient } from './client.js';

/** Shares the saved role appearances between settings, the picker and inline references. */
export function createCollaborationAgentRoleStore(
  client: Pick<CollaborationClient, 'readSettings' | 'updateSettings'>,
  scope: FeatureScope,
) {
  const listeners = new Set<() => void>();
  let roles: readonly CollaborationAgentSummary[] | undefined;
  let revision = -1;
  let pending: Promise<void> | undefined;

  function publish(state: CollaborationSettingsState): void {
    // An in-flight read may finish after settings has already saved a newer revision.
    if (scope.signal.aborted || state.revision <= revision) return;
    revision = state.revision;
    roles = state.settings.roles.map(({ name, displayName, avatar }) => ({ name, displayName, avatar }));
    for (const listener of listeners) listener();
  }

  async function readSettings(options?: Readonly<{ signal?: AbortSignal }>) {
    const state = await client.readSettings(options);
    if (!options?.signal?.aborted) publish(state);
    return state;
  }

  scope.add(() => {
    listeners.clear();
    roles = undefined;
  });

  return {
    snapshot: () => roles,
    subscribe(listener: () => void) {
      if (!scope.signal.aborted) listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    load({ refresh = false }: Readonly<{ refresh?: boolean }> = {}): Promise<void> {
      if (scope.signal.aborted || (!refresh && roles)) return Promise.resolve();
      pending ??= readSettings({ signal: scope.signal }).then(() => undefined).finally(() => { pending = undefined; });
      return pending;
    },
    readSettings,
    async updateSettings(input: CollaborationSettingsUpdate) {
      const state = await client.updateSettings(input);
      publish(state);
      return state;
    },
  };
}
