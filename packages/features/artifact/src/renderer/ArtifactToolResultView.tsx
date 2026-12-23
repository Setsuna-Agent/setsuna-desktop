import type { ChatToolResultViewProps } from '@setsuna-desktop/renderer-contracts/chat';
import { Button, Dropdown, ToastNotice, type MenuProps } from '@setsuna-desktop/renderer-ui';
import { ChevronDown, ExternalLink, FolderOpen, Globe2 } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import type { ArtifactRendererHost, RuntimeArtifact } from '../contracts/index.js';
import { openArtifactInBrowser, runArtifactNativeFileAction } from './artifact-actions.js';
import { artifactTypeLabel, isMarkdownArtifact } from './artifact-model.js';
import { ArtifactFileIcon } from './ArtifactFileIcon.js';
import { useArtifactNavigation } from './context.js';
import './artifact.css';

export function ArtifactToolResultView({
  host,
  payload,
  threadId,
  translate,
}: ChatToolResultViewProps<RuntimeArtifact> & Readonly<{ host: ArtifactRendererHost }>) {
  const navigation = useArtifactNavigation();
  const onOpenBrowser = navigation?.onOpenBrowser;
  const onShowInFiles = navigation?.projectId === payload.projectId ? navigation.onShowInFiles : undefined;
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingClick = useRef<number>();
  const cancelPendingClick = () => {
    window.clearTimeout(pendingClick.current);
    pendingClick.current = undefined;
  };
  useEffect(() => cancelPendingClick, [threadId, payload.id, onShowInFiles]);

  const handleDragStart = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    cancelPendingClick();
    if (!host.startFileDrag) return;
    setError(null);
    void host.startFileDrag({ kind: 'workspace-file', workspaceRoot: payload.workspaceRoot, filePath: payload.path })
      .then((result) => { if (!result.ok) setError(result.error); })
      .catch((error: unknown) => setError(error instanceof Error ? error.message : translate('feature.artifact.dragFailed')));
  };
  const canOpenInBrowser = Boolean(!isMarkdownArtifact(payload) && onOpenBrowser && host.createWorkspaceFilePreview);
  const openMenuItems: MenuProps['items'] = [
    ...(onShowInFiles ? [{
      key: 'show-in-files',
      icon: <FolderOpen size={14} />,
      label: translate('feature.artifact.showInFiles'),
    }] : []),
    ...(host.revealWorkspaceFile ? [{
      key: 'system-folder',
      icon: <FolderOpen size={14} />,
      label: translate(host.platform === 'darwin' ? 'feature.artifact.openInFinder' : 'feature.artifact.openInFolder'),
    }] : []),
    ...(canOpenInBrowser ? [{
      key: 'built-in-browser',
      icon: <Globe2 size={14} />,
      label: translate('feature.artifact.openInBrowser'),
    }] : []),
    {
      key: 'system-default',
      icon: <ExternalLink size={14} />,
      label: translate('feature.artifact.openDefault'),
    },
  ];

  const handleShowInFiles = async (source: 'card' | 'menu') => {
    if (opening || !onShowInFiles) return;
    // A double-click can still arrive while the card's single-click preview loads.
    if (source === 'menu') setOpening(true);
    setError(null);
    try {
      // Keep the publishing directory even if another project root becomes primary.
      await onShowInFiles(`${payload.workspaceRoot}/${payload.path}`);
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : translate('feature.artifact.openFailed'));
    } finally {
      if (source === 'menu') setOpening(false);
    }
  };

  const handleNativeFileAction = async (action: ArtifactRendererHost['openWorkspaceFile']) => {
    if (opening) return;
    if (!action) {
      setError(translate('feature.artifact.localUnsupported'));
      return;
    }
    setOpening(true);
    setError(null);
    try {
      const openError = await runArtifactNativeFileAction(payload, action);
      setError(openError);
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : translate('feature.artifact.openFailed'));
    } finally {
      setOpening(false);
    }
  };

  const handleOpenInBrowser = async () => {
    if (opening || !onOpenBrowser) return;
    if (!host.createWorkspaceFilePreview) {
      setError(translate('feature.artifact.browserUnsupported'));
      return;
    }
    setOpening(true);
    setError(null);
    try {
      const openError = await openArtifactInBrowser(payload, host.createWorkspaceFilePreview, onOpenBrowser);
      setError(openError);
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : translate('feature.artifact.browserOpenFailed'));
    } finally {
      setOpening(false);
    }
  };

  const handleCardClick = (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented || opening || !onShowInFiles || event.detail > 1) return;
    cancelPendingClick();
    if (event.detail === 0) {
      void handleShowInFiles('card');
      return;
    }
    // A double-click opens the system app. Wait before moving the card by opening Files.
    pendingClick.current = window.setTimeout(() => {
      pendingClick.current = undefined;
      void handleShowInFiles('card');
    }, 250);
  };

  const handleCardDoubleClick = (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    cancelPendingClick();
    void handleNativeFileAction(host.openWorkspaceFile);
  };

  const CardBody = onShowInFiles ? Button : 'div';
  return (
    <section className="artifact-result" aria-label={translate('feature.artifact.list')}>
      <article className="artifact-card" draggable={Boolean(host.startFileDrag)} onDragStart={handleDragStart}>
        <CardBody className="artifact-card__body" onClick={handleCardClick} onDoubleClick={handleCardDoubleClick}>
          <span className="artifact-card__icon"><ArtifactFileIcon path={payload.path} /></span>
          <span className="artifact-card__metadata">
            <span className="artifact-card__name" title={payload.path}>{payload.name}</span>
            <span className="artifact-card__type">{artifactTypeLabel(payload, translate)}</span>
          </span>
        </CardBody>
        <Dropdown
          rootClassName="artifact-open-menu"
          trigger={['click']}
          placement="bottomRight"
          onOpenChange={cancelPendingClick}
          menu={{
            items: openMenuItems,
            onClick: ({ key }) => {
              if (key === 'show-in-files') void handleShowInFiles('menu');
              if (key === 'system-folder') void handleNativeFileAction(host.revealWorkspaceFile);
              if (key === 'built-in-browser') void handleOpenInBrowser();
              if (key === 'system-default') void handleNativeFileAction(host.openWorkspaceFile);
            },
          }}
        >
          <Button
            className="artifact-card__open"
            loading={opening}
            aria-label={translate('feature.artifact.openMode', { name: payload.name })}
          >
            <span>{translate('feature.artifact.openWith')}</span>
            <ChevronDown size={13} />
          </Button>
        </Dropdown>
        {error ? (
          <ToastNotice message={translate('feature.artifact.error', { error })} />
        ) : null}
      </article>
    </section>
  );
}
