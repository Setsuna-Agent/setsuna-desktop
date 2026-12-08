import { ToastNotice, Button, Dialog } from '@setsuna-desktop/renderer-ui';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { AppTemplatePreview, type AppTemplateKind } from './AppTemplatePreview.js';
import './app-creation.css';

const shortcuts = ['table', 'form', 'chart', 'conversations', 'custom'] as const;

export function PluginAppCreationDialog({ pending, error, onClose, onCloseAutoFocus, onSelect }: Readonly<{
  pending: boolean;
  error: string | null;
  onClose(): void;
  onCloseAutoFocus(event: Event): void;
  onSelect(prompt: string): void;
}>) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<AppTemplateKind | null>(null);
  const select = (id: AppTemplateKind) => {
    setSelected(id);
    onSelect(t(`appCreation.${id}.prompt`));
  };

  return <Dialog
    title={t('appCreation.title')} description={t('appCreation.intro')}
    className="plugin-app-creation-dialog" width={500} dismissible={!pending}
    onClose={onClose} onCloseAutoFocus={onCloseAutoFocus}>
    <div className="plugin-app-creation__shortcuts">
      {shortcuts.map((id) => (
        <Button key={id} type="button"
          className={`plugin-app-creation__shortcut plugin-app-creation__shortcut--${id}`}
          disabled={pending} aria-busy={pending && selected === id} onClick={() => select(id)}>
          <span className="plugin-app-creation__art"><AppTemplatePreview kind={id} /></span>
          <span>{t(`appCreation.${id}.title`)}</span>
          {pending && selected === id
            ? <span className="sd-spinner" aria-hidden="true" />
            : <ChevronRight size={14} aria-hidden="true" />}
        </Button>
      ))}
    </div>
    {error ? <ToastNotice message={error} /> : null}
  </Dialog>;
}
