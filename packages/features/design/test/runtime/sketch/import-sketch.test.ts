import paper from 'paper';
import { expect, it } from 'vitest';
import { importSketchDocument } from '../../../src/runtime/sketch/index.js';

const frame = { x: 0, y: 0, width: 100, height: 100 };
const readImage = async () => undefined;
const signal = new AbortController().signal;

it('resolves instance overrides across nested symbols and ordinary groups without changing either master', async () => {
  const text = { _class: 'text', do_objectID: 'label', frame, attributedString: { string: 'Default title' } };
  const master = { _class: 'symbolMaster', symbolID: 'inner', frame, layers: [{ _class: 'group', do_objectID: 'row', frame, layers: [text] }] };
  const nested = { _class: 'symbolInstance', do_objectID: 'nested', symbolID: 'inner', frame,
    overrideValues: [{ overrideName: 'label_stringValue', value: 'Inner title' }] };
  const outer = { _class: 'symbolMaster', symbolID: 'outer', frame, layers: [{ _class: 'group', do_objectID: 'container', frame, layers: [nested] }] };
  const instance = { _class: 'symbolInstance', symbolID: 'outer', frame,
    overrideValues: [{ overrideName: 'nested/label_stringValue', value: 'Invoice number 42' }] };
  const document = await importSketchDocument({ _class: 'document' }, [{ _class: 'page', layers: [master, outer, instance] }], 'draft', readImage, signal);
  expect(Object.values(document.nodes).flatMap((node) => node.kind === 'text' ? [node.text] : []))
    .toEqual(['Default title', 'Inner title', 'Invoice number 42']);
});

it('preserves the cutout of a nested Sketch boolean shape in local coordinates', async () => {
  const ring = { _class: 'shapeGroup', frame: { ...frame, x: 15, y: 10 }, layers: [
    { _class: 'rectangle', frame },
    { _class: 'oval', booleanOperation: 1, frame: { x: 25, y: 25, width: 50, height: 50 } },
  ] };
  const group = { _class: 'shapeGroup', frame: { ...frame, width: 120, height: 120 }, layers: [ring] };
  const document = await importSketchDocument({ _class: 'document' }, [{ _class: 'page', layers: [group] }], 'draft', readImage, signal);
  const imported = document.nodes[document.rootIds[0]];
  if (imported.kind !== 'vector' || imported.geometry.kind !== 'svg') throw new Error('Expected a compound vector.');
  const scope = new paper.PaperScope();
  scope.setup(new scope.Size(1, 1));
  try {
    const outline = scope.PathItem.create(imported.geometry.paths[0].data);
    expect(outline.contains(new scope.Point(20, 60))).toBe(true);
    expect(outline.contains(new scope.Point(65, 60))).toBe(false);
    expect(outline.contains(new scope.Point(5, 60))).toBe(false);
  } finally { scope.remove(); }
});

it('retains a two-anchor curved cutout when an even-odd group is merged into a nonzero group', async () => {
  const eye = { _class: 'shapePath', frame, isClosed: true, points: [
    { point: '{0.2, 0.5}', hasCurveFrom: true, curveFrom: '{0.2, 0.1}', hasCurveTo: true, curveTo: '{0.2, 0.9}' },
    { point: '{0.8, 0.5}', hasCurveTo: true, curveTo: '{0.8, 0.1}', hasCurveFrom: true, curveFrom: '{0.8, 0.9}' },
  ] };
  const hole = { _class: 'shapeGroup', frame, windingRule: 1, layers: [{ _class: 'rectangle', frame }, eye] };
  const group = { _class: 'shapeGroup', frame: { ...frame, width: 110 }, layers: [hole, { _class: 'rectangle', booleanOperation: 0,
    frame: { x: 101, y: 0, width: 5, height: 5 } }] };
  const document = await importSketchDocument({ _class: 'document' }, [{ _class: 'page', layers: [group] }], 'draft', readImage, signal);
  const imported = document.nodes[document.rootIds[0]];
  if (imported.kind !== 'vector' || imported.geometry.kind !== 'svg') throw new Error('Expected a compound vector.');
  const scope = new paper.PaperScope();
  scope.setup(new scope.Size(1, 1));
  try {
    const outline = scope.PathItem.create(imported.geometry.paths[0].data);
    expect(outline.contains(new scope.Point(50, 45))).toBe(false);
    expect(outline.contains(new scope.Point(5, 50))).toBe(true);
    expect(outline.contains(new scope.Point(103, 3))).toBe(true);
  } finally { scope.remove(); }
});
