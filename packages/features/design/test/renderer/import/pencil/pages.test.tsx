// @vitest-environment happy-dom

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { designDocumentVersion } from '../../../../src/contracts/document.js';
import { designImportSource } from '../../../../src/renderer/import/design-import.js';
import { mountEditor } from '../../support/mount-design-editor.js';

it('scopes select-all, duplication and deletion to the chosen Pencil page and saves both pages together', async () => {
  const board = { type: 'frame', x: 0, y: 0, width: 360, height: 640 };
  const source = designImportSource(new File([JSON.stringify({ version: '2.26', children: [
    { type: 'page', name: '总览', children: [{ ...board, name: '首页' }] },
    { type: 'page', name: '废弃页', children: [{ ...board, name: '旧版' }] },
  ] })], 'demo.pen'));
  if (source?.kind !== 'pencil') throw new Error('Expected a Pencil import.');
  const layers = await source.read();
  const [home, old] = layers.rootIds;
  const editor = await mountEditor({ schemaVersion: designDocumentVersion, documentId: 'pages', ...layers });
  async function switchPage(from: string, to: string) {
    fireEvent.keyDown(await screen.findByRole('button', { name: from }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: to }));
    const canvas = screen.getByRole('region', { name: 'feature.design.canvas' });
    fireEvent.keyDown(canvas, { key: 'a', code: 'KeyA', ctrlKey: true });
    return canvas;
  }

  const archive = await switchPage('总览', '废弃页');
  fireEvent.keyDown(archive, { key: 'd', code: 'KeyD', ctrlKey: true });
  await waitFor(() => expect(editor.revision()).toBe(1));
  const { document } = await editor.read();
  const archived = document.pages![1].rootIds;
  expect(archived).toHaveLength(2);
  expect(archived).toContain(old);
  expect(document.pages![0].rootIds).toEqual([home]);

  const overview = await switchPage('废弃页', '总览');
  fireEvent.keyDown(overview, { key: 'Delete', code: 'Delete' });
  await waitFor(() => expect(editor.revision()).toBe(2));
  const saved = (await editor.read()).document;
  expect(saved.pages).toMatchObject([{ rootIds: [] }, { rootIds: archived }]);
  expect(saved.nodes[home]).toBeUndefined();
  expect(saved.nodes[old].name).toBe('旧版');
});
