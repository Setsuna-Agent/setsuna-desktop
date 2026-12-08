import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { useUiTheme } from '@setsuna-desktop/renderer-ui';
import './design-document-loading.css';

export function DesignDocumentLoading({ translate, visible = true }: Readonly<{ translate: RendererTranslate; visible?: boolean }>) {
  const theme = useUiTheme();
  if (!visible) return null;
  return <div className="design-document-loading" data-ui-theme={theme} role="status" aria-label={translate('feature.design.loadingDocument')}>
    <span className="design-document-loading__ring" aria-hidden="true" />
  </div>;
}
