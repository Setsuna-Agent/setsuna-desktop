import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import type { BrowserAnnotationSendHandler } from '@setsuna-desktop/feature-browser/contracts';
import type { BrowserScreenshotAttachmentHandler } from '../../composition/BrowserWorkspaceFeatureBoundary.js';

type Composer = {
  onScreenshotAttachment: BrowserScreenshotAttachmentHandler;
  onSendAnnotations?: BrowserAnnotationSendHandler;
};
type Register = (threadId: string | null, composer: Composer) => () => void;
const RegisterComposer = createContext<Register | null>(null);
const Composers = createContext<ReadonlyMap<string | null, Composer>>(new Map());

/** Browser guests outlive routes. Attachments and annotation sends belong only to a mounted composer. */
export function WorkspaceBrowserComposers({ children }: { children: ReactNode }) {
  const [composers, setComposers] = useState(() => new Map<string | null, Composer>());
  const register = useCallback<Register>((threadId, composer) => {
    setComposers(current => new Map(current).set(threadId, composer));
    return () => setComposers(current => {
      if (current.get(threadId) !== composer) return current;
      const next = new Map(current);
      next.delete(threadId);
      return next;
    });
  }, []);
  return <RegisterComposer.Provider value={register}><Composers.Provider value={composers}>
    {children}
  </Composers.Provider></RegisterComposer.Provider>;
}

export function useWorkspaceBrowserComposers() { return useContext(Composers); }

export function useRegisterBrowserComposer(threadId: string | null | undefined,
  onScreenshotAttachment: BrowserScreenshotAttachmentHandler, onSendAnnotations?: BrowserAnnotationSendHandler) {
  const register = useContext(RegisterComposer);
  useLayoutEffect(() => {
    if (threadId !== undefined) return register?.(threadId, { onScreenshotAttachment, onSendAnnotations });
  }, [register, threadId, onScreenshotAttachment, onSendAnnotations]);
}
