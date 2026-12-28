// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../src/app/App.js';

const useDesktopAppController = vi.hoisted(() => vi.fn());

vi.mock('../../../src/app/controller/useDesktopAppController.js', () => ({
  useDesktopAppController,
}));

describe('App', () => {
  afterEach(() => {
    cleanup();
    useDesktopAppController.mockReset();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reports the React code and original call sites without the message and keeps retry available if reporting fails', async () => {
    const reportRendererError = vi.fn().mockRejectedValue(new Error('diagnostics unavailable'));
    vi.stubGlobal('setsunaDesktop', {
      desktop: { setInterfaceLanguage: vi.fn().mockResolvedValue(undefined) },
      runtime: {},
      diagnostics: { reportRendererError },
    });
    const error = new Error('Minified React error #185; private input\n    at fake (secret.js:3:4)');
    error.stack = `Error: ${error.message}\n    at X (file:///C:/Users/private/app.asar/dist/renderer/assets/index-H12.js:40:288)`;
    useDesktopAppController.mockImplementation(() => { throw error; });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);

    render(<App />);

    expect(reportRendererError).toHaveBeenCalledExactlyOnceWith({
      source: 'app', errorName: 'Error', reactCode: 185, errorStack: 'at X (index-H12.js:40:288)',
      componentStack: expect.stringContaining('at AppContent'),
    });
    expect(reportRendererError.mock.calls[0][0].componentStack).not.toMatch(/[/\\]/u);
    await userEvent.click(screen.getByRole('button', { name: /重试|retry/iu }));
    expect(reload).toHaveBeenCalledOnce();
  });
});
