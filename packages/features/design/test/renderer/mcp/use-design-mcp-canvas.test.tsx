// @vitest-environment happy-dom

import { act, cleanup, renderHook } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import type { DesignMcpBridge, DesignMcpCanvasEvent, DesignMcpRead, DesignMcpReply } from '../../../src/contracts/design-mcp.js';
import { designDocumentVersion, type DesignDocument } from '../../../src/contracts/document.js';
import { emptyDesignLibraryResources } from '../../../src/renderer/components/design-library-resources.js';
import { DesignUiHostContext } from '../../../src/renderer/context/design-ui-host.js';
import { resolveDesignScene } from '../../../src/renderer/design-layout.js';
import type { DesignMcpCanvasView } from '../../../src/renderer/mcp/read-design-canvas.js';
import { useDesignMcpCanvas } from '../../../src/renderer/mcp/use-design-mcp-canvas.js';

afterEach(cleanup);

it('scopes revision baselines to the reading connection and the open draft', async () => {
  let canvasId: string;
  let receive: (event: DesignMcpCanvasEvent) => void;
  let requestCount = 0;
  const reply = vi.fn<DesignMcpBridge['reply']>();
  const bridge: DesignMcpBridge = {
    settings: vi.fn(), setEnabled: vi.fn(), copyConfig: vi.fn(), revokeManual: vi.fn(), reply,
    setCanvas(id, visible) { if (visible) canvasId = id; },
    onRequest(listener) { receive = listener; return () => undefined; },
  };
  const host = { mcp: bridge, ShortcutSettings: () => null, ScrollOverlay: () => null, ProjectIcon: () => null,
    copyText: async () => undefined };
  const wrapper = ({ children }: PropsWithChildren) => <DesignUiHostContext.Provider value={host}>{children}</DesignUiHostContext.Provider>;
  const layoutEngine = await loadYoga();
  const preview = vi.fn<DesignMcpCanvasView['preview']>();

  function snapshot(name: string): DesignMcpCanvasView {
    const document: DesignDocument = { documentId: 'same-draft', schemaVersion: designDocumentVersion, rootIds: ['board'], nodes: {
      board: { kind: 'frame', name, x: 0, y: 0, width: 100, height: 80, childIds: [] },
    } };
    return { name: 'Draft', document, projected: document, layoutEngine, revision: 'edit:1', preview,
      scene: resolveDesignScene(layoutEngine, document, () => ({ width: 0, height: 0 })), resources: emptyDesignLibraryResources, selection: [] };
  }

  function open(name: string) {
    return renderHook((view: DesignMcpCanvasView) => useDesignMcpCanvas(true, view), { wrapper, initialProps: snapshot(name) });
  }

  async function read(read: DesignMcpRead, agentId = 'agent-1') {
    const result = Promise.withResolvers<DesignMcpReply>();
    reply.mockImplementationOnce((_id, response) => result.resolve(response));
    await act(async () => {
      receive({ kind: 'read', canvasId, requestId: String(++requestCount), read, agent: { id: agentId, name: 'Agent' } });
      await result.promise;
    });
    return result.promise;
  }

  const first = open('First edit');
  const active = await read({ kind: 'active' });
  if (!active.ok) throw new Error(active.error);
  const { documentId, revision } = JSON.parse(active.value.content) as { documentId: string; revision: string };
  expect(await read({ kind: 'inspect', documentId, revision, offset: 0 })).toMatchObject({ ok: true });
  first.rerender(snapshot('Renamed'));
  const diff = { kind: 'diff', documentId, baseRevision: revision } as const;
  expect(await read(diff, 'other-agent')).toMatchObject({ ok: false, error: expect.stringContaining('BASE_REVISION_UNAVAILABLE') });
  const changed = await read(diff);
  if (!changed.ok) throw new Error(changed.error);
  expect(JSON.parse(changed.value.content)).toMatchObject({ documentId, baseRevision: revision, count: 1,
    entries: [{ kind: 'updated', id: 'board', field: 'name', before: 'First edit', after: 'Renamed' }] });

  first.unmount();

  open('Second edit');
  expect(await read(diff)).toMatchObject({ ok: false, error: expect.stringContaining('BASE_REVISION_UNAVAILABLE') });
  for (const request of [{ kind: 'inspect', offset: 1 }, { kind: 'preview' }] as const) {
    expect(await read({ ...request, documentId, revision })).toEqual({ ok: false, error: expect.stringContaining('revision changed') });
  }
  expect(preview).not.toHaveBeenCalled();
});
