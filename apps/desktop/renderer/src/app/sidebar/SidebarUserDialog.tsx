import { lazy, Suspense } from 'react';
import { AboutDialog } from '../layout/AboutDialog.js';

const KeyboardShortcutsDialog = lazy(async () => ({
  default: (await import('../layout/KeyboardShortcutsDialog.js')).KeyboardShortcutsDialog,
}));

export type SidebarUserDialogName = 'about' | 'shortcuts';

export function SidebarUserDialog({ name, onClose }: { name: SidebarUserDialogName | null; onClose(): void }) {
  if (name === 'about') return <AboutDialog onClose={onClose} />;
  return name === 'shortcuts' ? <Suspense fallback={null}><KeyboardShortcutsDialog onClose={onClose} /></Suspense> : null;
}
