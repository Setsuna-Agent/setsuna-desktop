import type { DesignCanvasSelection, RenderDesignChat } from './agent/DesignChatBridge.js';
import { lazy, Suspense } from 'react';
import type { WorkspaceProject } from '@setsuna-desktop/contracts';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { UiThemeContext } from '@setsuna-desktop/renderer-ui';
import { designFileKey, type DesignDocumentRef } from '../contracts/index.js';
import type { DesignLibraryColorScheme } from '../contracts/design-library-presets.js';
import type { DesignClient } from './client.js';
import type { WatchDesignRootDirectories } from './catalog/use-design-document-lists.js';
import type { WatchDesignDirectories } from './design-images.js';
import { loadDesignLayoutEngine } from './canvas/design-layout-engine.js';
import { useDesignEditorTheme } from './context/design-canvas-settings.js';
import { DesignDocumentLoading } from './document/DesignDocumentLoading.js';
import { DesignExportPreviewProvider } from './export/DesignExportPreviewProvider.js';

const LazyDesignEditor = lazy(async () => {
  const [{ default: DesignEditor }, layoutEngine] = await Promise.all([import('./DesignEditor.js'), loadDesignLayoutEngine()]);
  return { default: (props: DesignDocumentSurfaceProps) => <DesignEditor {...props} layoutEngine={layoutEngine} /> };
});

export type DesignLibraryPreviewTarget = Readonly<{ path: string; documentId: string; name: string; homepage: string }>;

export type DesignDocumentSurfaceProps = Readonly<{
  client: DesignClient;
  renderChat?: RenderDesignChat;
  documentRef: DesignDocumentRef;
  projects?: readonly WorkspaceProject[];
  onFileAction?(destination?: DesignDocumentRef): void;
  readOnly?: boolean;
  libraryPreview?: DesignLibraryColorScheme;
  colorScheme?: DesignLibraryColorScheme;
  visible?: boolean;
  fileRevision?: string;
  expectedDocumentId?: string;
  chatActivity?: { request?: { threadId: string; id: string }; networkAccess: boolean;
    connectSelection?(canvas: DesignCanvasSelection): () => void };
  shouldRefresh?(): boolean;
  watchDirectories?: WatchDesignRootDirectories;
  watchAssetDirectories?: WatchDesignDirectories;
  onOpenLibrary?(path: string): void;
  onOpenPresetLibrary?(source: DesignLibraryPreviewTarget): void;
  onDocumentMissing?(): void;
  translate: RendererTranslate;
}>;

export function DesignDocumentSurface(props: DesignDocumentSurfaceProps) {
  const theme = useDesignEditorTheme();
  return <UiThemeContext.Provider value={theme}>
    <DesignExportPreviewProvider key={designFileKey(props.documentRef)} assets={props.client.assets}
      visible={props.visible !== false} translate={props.translate}>
      <Suspense fallback={<DesignDocumentLoading translate={props.translate} visible={props.visible} />}>
        <LazyDesignEditor {...props} />
      </Suspense>
    </DesignExportPreviewProvider>
  </UiThemeContext.Provider>;
}
