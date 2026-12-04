import { shellSidebarAvatarSlot } from '@setsuna-desktop/renderer-contracts/shell';
import { lazy, Suspense } from 'react';
import appIcon from '../../../../../../assets/build/icon.png';
import { RendererOwnedSingleSlot } from '../../kernel/renderer-plugins/RendererKernelProvider.js';
import { AboutDialog } from '../layout/AboutDialog.js';

const KeyboardShortcutsDialog = lazy(async () => ({
  default: (await import('../layout/KeyboardShortcutsDialog.js')).KeyboardShortcutsDialog,
}));

export type SidebarUserDialogName = 'about' | 'shortcuts';

export function SidebarAboutIcon() {
  return (
    <span className="app-navigation__avatar">
      <RendererOwnedSingleSlot slot={shellSidebarAvatarSlot}
        props={{ renderDefault: () => <img className="app-navigation__logo" src={appIcon} alt="" width={18} height={18} draggable={false} /> }} />
    </span>
  );
}

export function SidebarUserDialog({ name, onClose }: { name: SidebarUserDialogName | null; onClose(): void }) {
  if (name === 'about') return <AboutDialog onClose={onClose} />;
  return name === 'shortcuts' ? <Suspense fallback={null}><KeyboardShortcutsDialog onClose={onClose} /></Suspense> : null;
}
