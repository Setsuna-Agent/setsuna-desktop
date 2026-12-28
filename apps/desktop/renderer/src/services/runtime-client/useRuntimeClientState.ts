import { reportRendererError } from '../../shared/lib/rendererDiagnostics.js';
import type { DesktopRuntimeClient, WorkspaceProject } from '@setsuna-desktop/contracts';
import type { ReviewFeatureService } from '../../composition/ReviewFeatureBoundary.js';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { createDesktopRuntimeClient } from './client.js';
import { runtimeClientErrorMessage } from './runtimeClientErrors.js';
import {
  discardRuntimeErrorFromOtherThread,
  runtimeErrorForThread,
  updateScopedRuntimeError,
  type ScopedRuntimeError,
} from './runtimeErrorState.js';
import { useRuntimeConfigState, type ModelProviderProjectionService } from './useRuntimeConfigState.js';
import {
  useRuntimeThreadState,
  type RuntimeTurnSettlement,
} from './useRuntimeThreadState.js';

export type LoadState = 'loading' | 'ready' | 'error';

type RuntimeClientStateOptions = {
  activeProjectId: string | null;
  modelProvider: ModelProviderProjectionService;
  onThreadDeleted?: (threadId: string) => void;
  onRestoreNewThreadDraft?: (draftId: string | null) => void;
  onTurnSettled?: (settlement: RuntimeTurnSettlement) => void;
  review: ReviewFeatureService;
  setActiveProjectId: Dispatch<SetStateAction<string | null>>;
};

/**
 * Renderer runtime facade. Domain hooks own their state while this layer coordinates
 * bootstrap and the few cross-domain refresh effects.
 */
export function useRuntimeClientState({
  activeProjectId,
  modelProvider,
  onThreadDeleted,
  onRestoreNewThreadDraft,
  onTurnSettled,
  review,
  setActiveProjectId,
}: RuntimeClientStateOptions) {
  const client = useMemo(() => createDesktopRuntimeClient(), []);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [runtimeError, setRuntimeError] = useState<ScopedRuntimeError | null>(null);
  const currentThreadIdRef = useRef<string | null>(null);
  const setError = useCallback<Dispatch<SetStateAction<string | null>>>((update) => {
    setRuntimeError((current) => updateScopedRuntimeError(
      current,
      update,
      currentThreadIdRef.current,
    ));
  }, []);
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const turnSettlementHandlerRef = useRef<(settlement: RuntimeTurnSettlement) => void>(
    () => undefined,
  );
  const forwardTurnSettlement = useCallback((settlement: RuntimeTurnSettlement) => {
    turnSettlementHandlerRef.current(settlement);
  }, []);
  const threadDeletedHandlerRef = useRef(onThreadDeleted);
  threadDeletedHandlerRef.current = onThreadDeleted;
  const forwardThreadDeletion = useCallback((threadId: string) => {
    threadDeletedHandlerRef.current?.(threadId);
  }, []);
  const {
    replaceConfig,
    ...configState
  } = useRuntimeConfigState({ client, modelProvider });
  const {
    applyBootstrapThreads,
    ...threadState
  } = useRuntimeThreadState({
    activeProjectId,
    client,
    onError: setError,
    onThreadDeleted: forwardThreadDeletion,
    onRestoreNewThreadDraft,
    onTurnSettled: forwardTurnSettlement,
    review,
    setActiveProjectId,
  });
  const currentThreadId = threadState.currentThread?.id ?? null;
  currentThreadIdRef.current = currentThreadId;
  const error = runtimeErrorForThread(runtimeError, currentThreadId);

  useEffect(() => {
    setRuntimeError((current) => discardRuntimeErrorFromOtherThread(current, currentThreadId));
  }, [currentThreadId]);

  const selectConversationModel = useCallback(async (
    providerId: string,
    modelId: string,
    threadId?: string,
  ) => {
    setError(null);
    try {
      await Promise.all([
        configState.selectProviderModel(providerId, modelId),
        threadId
          ? client.updateThread(threadId, {
              modelSelection: { providerId, modelId },
            }).then(() => undefined)
          : Promise.resolve(),
      ]);
    } catch (unknownError) {
      setError(runtimeClientErrorMessage(unknownError));
      throw unknownError;
    }
  }, [client, configState.selectProviderModel, setError]);

  // The stable forwarding callback lets the thread owner emit settlements while always
  // invoking the latest controller-owned refreshers.
  turnSettlementHandlerRef.current = (settlement) => {
    onTurnSettled?.(settlement);
  };

  const refresh = useCallback(async () => {
    setLoadState('loading');
    setError(null);
    try {
      // 只有进入工作台必需的状态失败才是致命错误；可选功能域各自独立降级。
      const bootstrap = await loadRuntimeBootstrap(client);
      const {
        allThreadList,
        nextConfig,
        projectList,
        threadList,
      } = bootstrap.core;
      replaceConfig(nextConfig);
      setProjects(projectList.projects);
      const threadBootstrap = applyBootstrapThreads({
        allThreads: allThreadList.threads,
        projects: projectList.projects,
        visibleThreads: threadList.threads,
      });
      await threadBootstrap;
      setLoadState('ready');
    } catch (unknownError) {
      void reportRendererError('runtime-bootstrap', unknownError);
      setLoadState('error');
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
      throw unknownError;
    }
  }, [
    applyBootstrapThreads,
    client,
    replaceConfig,
    setError,
  ]);

  useEffect(() => {
    void refresh().catch(() => undefined);
  }, [refresh]);

  const restoreArchivedThread = useCallback(async (threadId: string) => {
    const restored = await threadState.restoreArchivedThread(threadId);
    // Restoring one conversation can also restore its archived project.
    const projectList = await client.listProjects();
    setProjects(projectList.projects);
    return restored;
  }, [client, threadState.restoreArchivedThread]);

  return {
    ...configState,
    ...threadState,
    client,
    error,
    loadState,
    projects,
    refresh,
    restoreArchivedThread,
    selectConversationModel,
    setError,
    setProjects,
  };
}

export type RuntimeClientState = ReturnType<typeof useRuntimeClientState>;

type RuntimeBootstrapClient = Pick<
  DesktopRuntimeClient,
  | 'getConfig'
  | 'listProjects'
  | 'listThreads'
>;

export async function loadRuntimeBootstrap(client: RuntimeBootstrapClient) {
  const [nextConfig, threadList, allThreadList, projectList] = await Promise.all([
    client.getConfig(),
    client.listThreads(),
    client.listThreads({ includeArchived: true }),
    client.listProjects(),
  ]);
  return {
    core: { nextConfig, threadList, allThreadList, projectList },
  };
}
