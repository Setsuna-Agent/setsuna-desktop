import { useLayoutEffect, useRef } from 'react';

const screenshotRequest = 'setsuna:chat-screenshot';

function activeWorkspace() {
  const visible = Array.from(document.querySelectorAll<HTMLElement>('[data-chat-workspace]'))
    .filter(workspace => {
      // A minimized dock still owns captures forwarded from the active workspace's browser.
      const owner = workspace.closest('[data-chat-screenshot-owner]') ?? workspace;
      return !owner.closest('[hidden], [inert], [aria-hidden="true"]');
    });
  return visible.find(workspace => workspace.dataset.chatWorkspace === 'main') ?? visible[0];
}

export function requestChatScreenshot(hideWindow: boolean, origin: EventTarget | null) {
  const focused = origin instanceof Element && !origin.closest('[hidden], [inert], [aria-hidden="true"]') ? origin : null;
  // An inline edit owns its attachments. From the transcript, use that conversation's draft.
  const workspace = focused?.closest('[data-chat-workspace]') ?? activeWorkspace();
  const target = focused?.closest('[data-chat-screenshot-target]') ?? workspace?.querySelector('[data-chat-screenshot-target="draft"]');
  if (!target) return false;
  target.dispatchEvent(new CustomEvent<boolean>(screenshotRequest, { detail: hideWindow }));
  return true;
}

export function useChatScreenshotTarget(
  kind: 'draft' | 'inline',
  capture: (hideWindow: boolean, disabled: boolean) => void,
  disabled: boolean,
) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const target = ref.current;
    if (!target) return;
    const handleRequest = (event: Event) => capture((event as CustomEvent<boolean>).detail, disabled);
    target.addEventListener(screenshotRequest, handleRequest);
    return () => target.removeEventListener(screenshotRequest, handleRequest);
  }, [capture, disabled]);
  return { ref, 'data-chat-screenshot-target': kind };
}
