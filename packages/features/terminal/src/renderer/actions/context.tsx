import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { TerminalAction } from '../../contracts/index.js';

export type TerminalActionProject = Readonly<{ id: string; name: string }>;
export type TerminalActionsHost = Readonly<{
  platform: string;
  runAction?: (action: TerminalAction) => Promise<void>;
  openTerminal?: () => void;
  openSettings(projectId: string): void;
}>;
type EditorSelection = { project: TerminalActionProject; draft?: TerminalAction };
type TerminalActionsContextValue = TerminalActionsHost & {
  selection: EditorSelection | null;
  openProjectSettings(project: TerminalActionProject, draft?: TerminalAction): void;
  consumeDraft(projectId: string): void;
};
const TerminalActionsContext = createContext<TerminalActionsContextValue | null>(null);

export function TerminalActionsHostProvider({ host, children }: { host: TerminalActionsHost; children: ReactNode }) {
  const [selection, setSelection] = useState<EditorSelection | null>(null);
  const openProjectSettings = useCallback((project: TerminalActionProject, draft?: TerminalAction) => {
    setSelection({ project, draft });
    host.openSettings(project.id);
  }, [host.openSettings]);
  const consumeDraft = useCallback((projectId: string) => {
    setSelection((current) => current?.project.id === projectId && current.draft ? { project: current.project } : current);
  }, []);
  const value = useMemo(() => ({ ...host, selection, openProjectSettings, consumeDraft }),
    [host, selection, openProjectSettings, consumeDraft]);
  return <TerminalActionsContext.Provider value={value}>{children}</TerminalActionsContext.Provider>;
}

export function useTerminalActionsHost() { return useContext(TerminalActionsContext); }
