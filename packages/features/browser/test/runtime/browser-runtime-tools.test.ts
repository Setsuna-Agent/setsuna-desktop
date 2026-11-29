import { describe, expect, it, vi } from 'vitest';
import { BrowserRuntimeTools, normalizeBrowserToolUrl } from '../../src/runtime/browser-runtime-tools.js';
import {
  READ_TOOL_RESULT_TOOL_NAME,
  RuntimeToolRouter,
} from '../../../../desktop-runtime/src/loop/tools/tool-router.js';
import type { BrowserControlPort } from '../../src/contracts/index.js';
import { mkdtemp, mkdir, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

describe('BrowserRuntimeTools', () => {
  it('exposes an unapproved browser tool with a structured UI action', async () => {
    const host = new BrowserRuntimeTools();
    const context = { threadId: 'thread_1', turnId: 'turn_1' };

    await expect(host.listTools()).resolves.toEqual([
      expect.objectContaining({ name: 'open_browser' }),
    ]);
    await expect(host.approvalForTool()).resolves.toBeNull();
    expect(host.toolRuntimeProfile('browser_snapshot')).toMatchObject({
      modelOutputTokenLimit: 4_000,
    });
    await expect(host.runTool('open_browser', { url: 'www.baidu.com' }, context)).resolves.toMatchObject({
      content: 'Opened https://www.baidu.com/ in the side browser.',
      data: { kind: 'browser.open', url: 'https://www.baidu.com/' },
    });
  });

  it('rejects unsupported protocols', () => {
    expect(() => normalizeBrowserToolUrl({ url: 'file:///tmp/example.html' })).toThrow('Unsupported browser URL protocol');
    expect(() => normalizeBrowserToolUrl({ url: 'javascript:alert(1)' })).toThrow('Unsupported browser URL protocol');
  });

  it('exposes page controls when the Electron bridge is available', async () => {
    const calls: unknown[] = [];
    const control: BrowserControlPort = {
      async execute(command) {
        calls.push(command);
        if (command.kind === 'snapshot') {
          return {
            elements: [{ name: 'Search', ref: 's1:t0:n1', role: 'textbox', tag: 'input' }],
            kind: 'snapshot',
            tabId: 'tab-1',
            text: 'Example page',
            title: 'Example',
            url: 'https://example.com/',
          };
        }
        if (command.kind === 'screenshot') {
          return {
            dataUrl: 'data:image/png;base64,aW1hZ2U=',
            height: 720,
            kind: 'screenshot',
            mimeType: 'image/png',
            size: 5,
            tabId: 'tab-1',
            title: 'Example',
            url: 'https://example.com/',
            width: 1280,
          };
        }
        return { kind: 'tabs', tabs: [] };
      },
    };
    const host = new BrowserRuntimeTools(control);
    const tools = await host.listTools();

    expect(tools.map((tool) => tool.name)).toEqual([
      'open_browser',
      'browser_extensions',
      'browser_install_extension',
      'browser_tabs',
      'browser_snapshot',
      'browser_click',
      'browser_type',
      'browser_scroll',
      'browser_key',
      'browser_navigate',
      'browser_wait',
    ]);
    await expect(host.runTool('open_browser', { url: 'example.com', threadId: 'other-thread' }, { threadId: 'thread_1' })).resolves.toMatchObject({
      data: { kind: 'tabs', tabs: [] },
    });
    await expect(host.runTool('browser_snapshot', { tabId: 'tab-1', threadId: 'other-thread' }, { threadId: 'thread_1' })).resolves.toMatchObject({
      containsExternalContext: true,
      content: expect.stringContaining('[s1:t0:n1] textbox "Search"'),
    });
    const visionContext = {
      modelCapabilities: { supportsImages: true },
      threadId: 'thread_1',
      toolCallId: 'call_screenshot',
    };
    await expect(host.listTools(visionContext)).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'browser_screenshot' }),
    ]));
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: {
        ...visionContext,
        environment: {
          id: 'test',
          cwd: '/workspace',
          workspaceRoot: '/workspace',
          workspaceRoots: ['/workspace'],
        },
        permissionProfile: 'workspace-write',
        sandboxWorkspaceWrite: undefined,
        signal: new AbortController().signal,
        turnId: 'turn_1',
      },
      orchestrator: null,
      toolHost: host,
    });
    expect(router.tools.map((tool) => tool.name)).toEqual([
      'open_browser',
      'browser_extensions',
      'browser_install_extension',
      'browser_tabs',
      'browser_snapshot',
      'browser_screenshot',
      'browser_click',
      'browser_type',
      'browser_scroll',
      'browser_key',
      'browser_navigate',
      'browser_wait',
      READ_TOOL_RESULT_TOOL_NAME,
    ]);
    const systemPrompt = await router.systemPrompt();
    expect(systemPrompt).toContain('Call browser_screenshot directly');
    expect(systemPrompt).toContain('Prefer nodes marked clickable=true');
    expect(systemPrompt).toContain('Successful browser input calls confirm dispatch only');
    await expect(host.runTool('browser_screenshot', { tabId: 'tab-1' }, visionContext)).resolves.toMatchObject({
      attachments: [{
        id: 'browser_screenshot_call_screenshot',
        size: 5,
        type: 'image/png',
        url: 'data:image/png;base64,aW1hZ2U=',
      }],
      containsExternalContext: true,
      data: expect.not.objectContaining({ dataUrl: expect.anything() }),
    });
    expect(calls).toEqual([
      { threadId: 'thread_1', kind: 'open', url: 'https://example.com/' },
      { threadId: 'thread_1', kind: 'snapshot', maxElements: undefined, tabId: 'tab-1' },
      { threadId: 'thread_1', kind: 'screenshot', tabId: 'tab-1' },
    ]);
  });

  it('does not expose or run browser screenshots for text-only models', async () => {
    const host = new BrowserRuntimeTools({ execute: async () => ({ kind: 'tabs', tabs: [] }) });
    const context = { modelCapabilities: { supportsImages: false }, threadId: 'thread_1' };

    await expect(host.listTools(context)).resolves.not.toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'browser_screenshot' }),
    ]));
    await expect(host.runTool('browser_screenshot', {}, context)).rejects.toThrow('does not support browser screenshot input');
  });

  it('requires approval for click and type without exposing typed text', async () => {
    const host = new BrowserRuntimeTools({ execute: async () => ({ kind: 'tabs', tabs: [] }) });

    await expect(host.approvalForTool('browser_click', { ref: 's1:t0:n1' })).resolves.toMatchObject({
      reason: expect.stringContaining('点击网页元素'),
    });
    const typing = await host.approvalForTool('browser_type', { ref: 's1:t0:n2', text: 'private value' });
    expect(typing?.argumentsPreview).toContain('"textLength":13');
    expect(typing?.argumentsPreview).not.toContain('private value');
    await expect(host.approvalForTool('browser_key', { key: 'Enter' })).resolves.toMatchObject({
      reason: expect.stringContaining('提交表单'),
    });
    await expect(host.approvalForTool('browser_key', { key: 'Tab' })).resolves.toBeNull();
  });

  it('installs only workspace-owned directories, with approval and read-only enforcement', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'setsuna-browser-tool-install-'));
    const workspace = path.join(directory, 'workspace');
    const source = path.join(workspace, 'extension');
    const outside = path.join(directory, 'outside');
    await mkdir(source, { recursive: true }); await mkdir(outside);
    const execute = vi.fn<BrowserControlPort['execute']>(async () => ({ kind: 'extension-install', status: 'failed', reason: 'load-failed' }));
    const host = new BrowserRuntimeTools({ execute });
    const context = { threadId: 'thread_1', environment: { id: 'local', cwd: workspace, workspaceRoot: workspace, workspaceRoots: [workspace] } };
    try {
      await expect(host.approvalForTool('browser_install_extension', { directory: 'extension' })).resolves.toMatchObject({ reason: expect.stringContaining('持久运行扩展代码') });
      await expect(host.runTool('browser_install_extension', { directory: 'extension' }, context)).resolves.toMatchObject({
        data: { kind: 'extension-install', status: 'failed', reason: 'load-failed' },
        content: expect.stringContaining('failed'), containsExternalContext: true,
      });
      expect(execute).toHaveBeenCalledExactlyOnceWith({ threadId: 'thread_1', kind: 'install-extension', directory: await realpath(source),
        workspaceRoot: await realpath(workspace) }, undefined);
      execute.mockClear();
      await expect(host.runTool('browser_install_extension', { directory: '../outside' }, context)).rejects.toThrow('inside the current workspace');
      if (process.platform !== 'win32') {
        await symlink(outside, path.join(workspace, 'linked'));
        await expect(host.runTool('browser_install_extension', { directory: 'linked' }, context)).rejects.toThrow('inside the current workspace');
      }
      await expect(host.runTool('browser_install_extension', { directory: source }, { threadId: 'thread_1' })).rejects.toThrow('workspace is required');
      await expect(host.runTool('browser_install_extension', { directory: source }, { ...context, readOnly: true })).rejects.toThrow('read-only');
      expect((await host.listTools({ readOnly: true })).map(({ name }) => name)).not.toContain('browser_install_extension');
      expect(execute).not.toHaveBeenCalled();
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
