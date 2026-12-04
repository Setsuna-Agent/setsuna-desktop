import { Button, useConfirm } from '@setsuna-desktop/renderer-ui';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { CircleArrowUp } from 'lucide-react';
import type { UpdaterRendererStateService } from './service.js';
import { useUpdaterServiceView } from './view-model.js';

export function UpdaterTopbarAction({
  service,
  translate,
}: Readonly<{
  service: UpdaterRendererStateService;
  translate: RendererTranslate;
}>) {
  const updater = useUpdaterServiceView(service, translate);
  const confirm = useConfirm();
  const { state } = updater;
  if (!updater.ready || !state) return null;
  return (
    <Button
      variant="primary"
      size="small"
      icon={<CircleArrowUp size={14} aria-hidden="true" />}
      aria-haspopup="dialog"
      disabled={updater.installing}
      onClick={async () => {
        const accepted = await confirm({
          title: updater.statusTitle,
          description: translate(state.platform === 'darwin'
            ? state.manualInstall ? 'feature.updater.ready.macDetail' : 'feature.updater.ready.macAutoDetail'
            : state.platform === 'win32' ? 'feature.updater.ready.windowsDetail' : 'feature.updater.ready.detail', {
            name: state.assetName ?? translate('feature.updater.ready.package'),
          }),
          confirmLabel: updater.installButtonText,
          cancelLabel: translate('feature.updater.ready.later'),
        });
        if (!accepted) return;
        const result = await updater.installReadyUpdate();
        if (result && !result.ok) {
          await confirm({
            title: translate('feature.updater.title.error'),
            description: result.error ?? translate('feature.updater.text.retry'),
            acknowledgement: true,
          });
        }
      }}
    >
      {updater.installButtonText}
    </Button>
  );
}
