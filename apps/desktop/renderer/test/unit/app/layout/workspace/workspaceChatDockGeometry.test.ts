import { expect, it } from 'vitest';
import { dockPlacementForDrag } from '../../../../../src/app/layout/workspace/workspaceChatDockGeometry.js';

it('snaps to the physically closest edge and preserves the drop point along it', () => {
  const bubble = { x: 1000, y: 400, width: 44, height: 44 };
  const workspace = { width: 1044, height: 444 };
  // The left edge is closer as a percentage, but the top is 50 pixels nearer.
  const drop = dockPlacementForDrag(bubble, workspace, { x: -820, y: -270 }, { x: 1, y: 1 }, undefined, true);
  expect(drop.x).toBeCloseTo(0.18);
  expect(drop.y).toBe(0);

  // An expanded panel that fills the available height can still move along that edge.
  const panel = { x: 0, y: 0, width: 400, height: 444 };
  const next = dockPlacementForDrag(panel, workspace, { x: 322, y: 80 }, drop, undefined, true);
  expect(next).toMatchObject({ x: 0.5, y: 0 });
});

it('holds the opposite edges during a corner resize and keeps automatic height on a width-only resize', () => {
  const panel = { x: 400, y: 200, width: 400, height: 300 };
  const workspace = { width: 1000, height: 700 };
  const previous = { x: 2 / 3, y: 0.5 };
  const resize = dockPlacementForDrag(panel, workspace, { x: -600, y: 280 }, previous, 'nw', false);
  expect(resize.x * (workspace.width - resize.width!) + resize.width!).toBe(800);
  expect(resize.y * (workspace.height - resize.height!) + resize.height!).toBe(500);
  expect(resize.width).toBe(800);
  expect(resize.height).toBeGreaterThan(20);

  const horizontal = dockPlacementForDrag(panel, workspace, { x: 600, y: 280 }, previous, 'e', true);
  expect(horizontal).toMatchObject({ x: 1, y: 0.5, width: 600, height: undefined });

  // Pull the docked right edge inwards; releasing it must not move the left edge.
  const smaller = dockPlacementForDrag({ ...panel, width: 600 }, workspace, { x: -60, y: 0 }, horizontal, 'e', true);
  expect(smaller.width).toBe(540);
  expect(smaller.x * (workspace.width - 540)).toBeCloseTo(400);
});
