import { Button, Dialog } from '@setsuna-desktop/renderer-ui';
import { Folder, Globe, ShieldAlert, ShieldCheck, Terminal, TriangleAlert } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.js';
import './runtime-full-access-dialog.css';

const capabilities = [
  { icon: Folder, title: 'accessMode.confirm.files', description: 'accessMode.confirm.filesDescription' },
  { icon: Terminal, title: 'accessMode.confirm.terminal', description: 'accessMode.confirm.terminalDescription' },
  { icon: Globe, title: 'accessMode.confirm.internet', description: 'accessMode.confirm.internetDescription' },
] as const;

export function RuntimeFullAccessDialog({ onClose, onConfirm }: { onClose(): void; onConfirm(): void }) {
  const { t } = useI18n();
  return (
    <Dialog
      aria-label={t('accessMode.confirm.label')}
      className="runtime-full-access-dialog"
      width={560}
      title={<>
        <span className="runtime-full-access-dialog__badge" aria-hidden="true"><ShieldAlert size={22} /></span>
        {t('accessMode.confirm.title')}
      </>}
      description={t('accessMode.confirm.intro')}
      showClose={false}
      onClose={onClose}
      footer={<>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button
          className="runtime-full-access-dialog__confirm"
          variant="primary"
          icon={<ShieldCheck size={16} aria-hidden="true" />}
          onClick={onConfirm}
        >
          {t('accessMode.confirm.enable')}
        </Button>
      </>}
    >
      <ul className="runtime-full-access-dialog__capabilities">
        {capabilities.map(({ icon: Icon, title, description }) => (
          <li key={title}>
            <span className="runtime-full-access-dialog__icon" aria-hidden="true"><Icon size={18} /></span>
            <span className="runtime-full-access-dialog__capability-copy">
              <strong>{t(title)}</strong>
              <small>{t(description)}</small>
            </span>
          </li>
        ))}
      </ul>
      <p className="runtime-full-access-dialog__risk">
        <TriangleAlert size={18} aria-hidden="true" />
        <span>{t('accessMode.confirm.risk')} <strong>{t('accessMode.confirm.trust')}</strong></span>
      </p>
    </Dialog>
  );
}
