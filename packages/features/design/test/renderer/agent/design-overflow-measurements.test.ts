import { expect, it } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import { designDocumentVersion, type DesignDocument } from '../../../src/contracts/index.js';
import { auditDesignBoard } from '../../../src/renderer/agent/design-board-audit.js';
import { toLocal } from '../../../src/renderer/design-geometry.js';
import { resolveDesignScene } from '../../../src/renderer/design-layout.js';

it('measures each mask edge in frame coordinates across all clipped siblings and scoped selections', async () => {
  const ids = Array.from({ length: 5 }, (_, i) => 'mark' + i);
  const projected: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'mask', rootIds: ['board'], nodes: {
    board: { kind: 'frame', x: 60, y: 20, width: 100, height: 80, rotation: 90, flipX: true, maskId: 'mask', childIds: ['mask', ...ids, 'left'] },
    mask: { kind: 'rectangle', cornerRadius: 0, x: 10, y: 10, width: 70, height: 50 },
    ...Object.fromEntries(ids.map((id, i) => [id, { kind: 'rectangle', cornerRadius: 0, x: 78 + i, y: 20 + i, width: 10, height: 10 }])),
    left: { kind: 'rectangle', cornerRadius: 0, x: 6, y: 15, width: 8, height: 10 },
  } };
  const yoga = await loadYoga();
  const scene = resolveDesignScene(yoga, projected, () => ({ width: 0, height: 0 }));
  const inspect = (roots: string[]) => auditDesignBoard({ projected, scene }, roots, 'r', ['outOfBounds']);
  const { issues } = await inspect(['board']);
  expect(issues).toHaveLength(1);
  const [group] = issues;
  expect(group).toMatchObject({ id: 'board', affectedCount: 6, examples: ids.slice(0, 4), overflow: [
    { edge: 'right', distance: 12 }, { edge: 'left', distance: 4 },
  ] });
  const right = group.overflow![0];
  expect(toLocal(scene.board, right.from)).toMatchObject({ x: expect.closeTo(80), y: expect.closeTo(29) });
  expect(toLocal(scene.board, right.to)).toMatchObject({ x: expect.closeTo(92), y: expect.closeTo(29) });
  const scoped = await inspect(['mark4']);
  expect(scoped.issues).toMatchObject([{ id: 'mark4', overflow: [right] }]);
});
