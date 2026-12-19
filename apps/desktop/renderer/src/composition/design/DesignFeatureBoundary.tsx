import { memo, useCallback, useMemo } from 'react';
import type { DesktopWorkspaceEntriesWatchOptions, WorkspaceFileRead } from '@setsuna-desktop/contracts';
import { DesignDocumentSurface } from '@setsuna-desktop/feature-design/renderer';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { useResolvedThemeMode } from '../../shared/preferences/useThemeTransition.js';
import { FeatureRecoveryShell } from '../FeatureRecoveryShell.js';
import { useDesignClient } from './DesignClientContext.js';
import { useDesignChat } from './DesignChatHost.js';
import { watchDesignDirectories } from './design-assets.js';

export {
  designHomeFilterForLocation, designHomeFilterForProjects, resolveDesignCanvasLocation,
  type DesignChatBinding, type DesignRefinementInputProps, type DesignHomeFilter, type DesignWorkspaceLocation,
} from '@setsuna-desktop/feature-design/renderer';

export { DesignFeatureServiceBoundary, useDesignClient } from './DesignClientContext.js';
export { listDesignStorageResources, cleanDesignStorageResources, designStorageResourceKey, type DesignStorageResource, type DesignClient }
  from '@setsuna-desktop/feature-design/renderer';

export const WorkspaceDesignFile = memo(function WorkspaceDesignFile({ file, workspaceRoot }: Readonly<{ file: WorkspaceFileRead; workspaceRoot?: string }>) {
  const client = useDesignClient();
  const colorScheme = useResolvedThemeMode();
  const { t } = useI18n();
  const { projectId, rootId, path } = file;
  const renderDesignChat = useDesignChat(projectId);
  const documentRef = useMemo(() => ({ projectId, rootId, path }), [projectId, rootId, path]);
  const watchAssetDirectories = useCallback((directories: readonly string[], changed: () => void, options?: DesktopWorkspaceEntriesWatchOptions) =>
    workspaceRoot ? watchDesignDirectories(workspaceRoot, directories, changed, options) : () => undefined, [workspaceRoot]);
  if (!client) return <FeatureRecoveryShell candidateFeatureIds={['design']} reason="view-missing" />;
  return <DesignDocumentSurface client={client} renderChat={renderDesignChat} documentRef={documentRef} colorScheme={colorScheme}
    fileRevision={file.revision} watchAssetDirectories={watchAssetDirectories} translate={t} />;
});
