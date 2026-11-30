// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { designDocumentVersion, type DesignDocument } from '../../../src/contracts/index.js';
import { useDesignEditorSelection } from '../../../src/renderer/context/use-design-editor-selection.js';

it('keeps the inspector under user control as the agent selects different layers', () => {
  const layer = { kind: 'rectangle', x: 0, y: 0, width: 20, height: 20, cornerRadius: 0 } as const;
  const document: DesignDocument = {
    schemaVersion: designDocumentVersion, documentId: 'draft', rootIds: ['first', 'second'],
    nodes: { first: layer, second: { ...layer, x: 30 } },
  };
  const { result, unmount } = renderHook(() => useDesignEditorSelection(document, '1', () => undefined));
  try {
    act(() => result.current.selectLayers(['first'], 'agent'));
    expect(result.current).toMatchObject({ selectedIds: ['first'], inspectorOpen: false });

    act(() => result.current.selectLayers(['first']));
    act(() => result.current.selectLayers(['second'], 'agent'));
    expect(result.current).toMatchObject({ selectedIds: ['second'], inspectorOpen: true });

    act(() => result.current.collapseInspector());
    act(() => result.current.selectLayers(['first'], 'agent'));
    expect(result.current).toMatchObject({ selectedIds: ['first'], inspectorOpen: false });

    act(() => result.current.selectLayers(['second']));
    act(() => result.current.selectLayers([]));
    act(() => result.current.selectLayers(['first'], 'agent'));
    expect(result.current).toMatchObject({ selectedIds: ['first'], inspectorOpen: false });
  } finally {
    unmount();
  }
});
