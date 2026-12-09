import type { ProviderRequestHeaders } from '@setsuna-desktop/contracts';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { SettingsViewUi } from '@setsuna-desktop/renderer-contracts/settings';
import { useId, useState } from 'react';
import { parseRequestHeaderJson } from './request-header-editor.js';

export function ProviderRequestHeadersJsonDialog({ headers, onClose, onApply, translate, ui }: Readonly<{
  headers: Readonly<ProviderRequestHeaders>;
  onClose(): void;
  onApply(headers: ProviderRequestHeaders): void;
  translate: RendererTranslate;
  ui: SettingsViewUi;
}>) {
  const [draft, setDraft] = useState(() => JSON.stringify(headers, null, 2));
  const errorId = useId();
  const parsed = parseRequestHeaderJson(draft);
  const title = translate('feature.modelProvider.requestHeadersJsonTitle');

  return (
    <ui.Dialog
      closeLabel={translate('feature.modelProvider.close')}
      footer={(
        <>
          <ui.Button onClick={onClose}>{translate('feature.modelProvider.cancel')}</ui.Button>
          <ui.Button variant="primary" disabled={!parsed} onClick={() => { if (parsed) onApply(parsed); }}>
            {translate('feature.modelProvider.applyRequestHeaders')}
          </ui.Button>
        </>
      )}
      title={title}
      onClose={onClose}
    >
      <div className="model-provider-settings__request-headers-json">
        <ui.TextArea
          aria-label={title}
          aria-describedby={parsed ? undefined : errorId}
          aria-invalid={!parsed}
          autoCapitalize="off"
          autoFocus
          rows={10}
          spellCheck={false}
          value={draft}
          wrap="off"
          onChange={(event) => setDraft(event.currentTarget.value)}
        />
        {parsed ? null : (
          <small className="sd-control-error" id={errorId} role="alert">
            {translate('feature.modelProvider.invalidRequestHeadersJson')}
          </small>
        )}
      </div>
    </ui.Dialog>
  );
}
