// @vitest-environment happy-dom

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { chatCancelShortcut } from '../../../../src/app/controller/chatCancelShortcut.js';
import { useAppKeyboardShortcuts } from '../../../../src/app/controller/useAppKeyboardShortcuts.js';
import { useChatCancelTarget } from '../../../../src/features/chat/hooks/useChatCancelTarget.js';
import { useShortcutTarget } from '../../../../src/shared/shortcuts/useShortcutTarget.js';

afterEach(cleanup);

function Conversation({ cancel, running }: { cancel: () => void; running: boolean }) {
  const ref = useChatCancelTarget(running ? 'side-turn' : null, cancel);
  return <main data-chat-workspace="side" ref={ref}><input /><p>Side answer</p></main>;
}

it('stops the targeted side conversation without cancelling a concurrent main turn when the side turn ends', () => {
  const main = vi.fn();
  const side = vi.fn();
  function Harness({ sideRunning, mainRunning }: { sideRunning: boolean; mainRunning: boolean }) {
    useAppKeyboardShortcuts({ 'chat.cancelTurn': chatCancelShortcut(useShortcutTarget(), mainRunning ? main : undefined) });
    return <><Conversation running={sideRunning} cancel={side} /><button>Outside</button></>;
  }
  const view = render(<Harness sideRunning mainRunning={false} />);
  const stop = () => fireEvent.keyDown(window, { key: '.', code: 'Period', ctrlKey: true });
  view.getByRole('textbox').focus();
  stop();
  expect(side).toHaveBeenCalledOnce();
  view.rerender(<Harness sideRunning mainRunning />);
  fireEvent.pointerDown(view.getByText('Side answer'));
  stop();
  expect(side).toHaveBeenCalledTimes(2);
  view.rerender(<Harness sideRunning={false} mainRunning />);
  stop();
  expect(main).not.toHaveBeenCalled();
  view.getByRole('button').focus();
  stop();
  expect(main).toHaveBeenCalledOnce();
});
