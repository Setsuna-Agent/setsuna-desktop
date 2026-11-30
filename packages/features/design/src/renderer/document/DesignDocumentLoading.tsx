import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import './design-document-loading.css';

export function DesignDocumentLoading({ translate, visible = true }: Readonly<{ translate: RendererTranslate; visible?: boolean }>) {
  if (!visible) return null;
  return <div className="design-document-loading" role="status" aria-label={translate('feature.design.loadingDocument')}>
    <span className="design-document-loading__ring" aria-hidden="true" />
  </div>;
}
