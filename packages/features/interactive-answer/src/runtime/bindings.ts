import { parse } from '@babel/parser';
import * as t from '@babel/types';
import type { SavedValues } from '../contracts/index.js';
import { acceptsNumber, acceptsRating } from '../contracts/numeric-input.js';

function numericLiteral(node: t.Node | null | undefined) {
  if (t.isNumericLiteral(node)) return node.value;
  if (t.isUnaryExpression(node, { operator: '-' }) && t.isNumericLiteral(node.argument)) return -node.argument.value;
  return undefined;
}

// Loaded only on an explicit save. Check the persisted program's
// declarations independently of VM output. No execution, code generation or Babel plugins.
export function inspectBindings(code: string) {
  const { program } = parse(code, { sourceType: 'script', strictMode: true, plugins: ['jsx'] });
  const constants = new Map<string, t.Expression>();
  const defaults = new Map<string, { key: string; initial?: number }>();
  const setters = new Map<string, { key: string; value: string }>();
  const allowed = new Set<string>();
  const checks: ((values: SavedValues) => boolean)[] = [];
  for (const stmt of program.body) {
    if (!t.isVariableDeclaration(stmt)) continue;
    for (const { id, init } of stmt.declarations) {
      if (stmt.kind === 'const' && t.isIdentifier(id) && init) constants.set(id.name, init);
      if (!t.isCallExpression(init) || !t.isStringLiteral(init.arguments[0])) continue;
      const key = init.arguments[0].value;
      if (!t.isIdentifier(init.callee, { name: 'state' }) || !t.isArrayPattern(id)) continue;
      const [value, setter] = id.elements;
      if (t.isIdentifier(value) && t.isIdentifier(setter)) {
        setters.set(setter.name, { key, value: value.name });
        defaults.set(value.name, { key, initial: numericLiteral(init.arguments[1]) });
      }
    }
  }
  // Match inline bounds and named constants without running any guest expressions.
  const resolve = (node?: t.Node | null) => t.isIdentifier(node) ? constants.get(node.name) : node;
  function arrayLength(node?: t.Node | null) {
    const array = resolve(node);
    if (t.isArrayExpression(array) && array.elements.every(item => item && !t.isSpreadElement(item))) return array.elements.length;
  }
  function staticNumber(node?: t.Node | null) {
    const expr = resolve(node);
    if (t.isMemberExpression(expr, { computed: false }) && t.isIdentifier(expr.property, { name: 'length' })) {
      return arrayLength(expr.object);
    }
    return numericLiteral(expr);
  }
  t.traverseFast(program, node => {
    if (!t.isJSXOpeningElement(node) || !t.isJSXIdentifier(node.name)) return;
    const tag = node.name.name;
    const prop = (name: string) => {
      const found = node.attributes.find(a => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name }));
      if (!t.isJSXAttribute(found)) return;
      return t.isJSXExpressionContainer(found.value) ? found.value.expression : found.value;
    };
    const callback = prop('onChange');
    const binding = t.isIdentifier(callback) && setters.get(callback.name);
    const checkable = tag === 'Toggle' || tag === 'Checkbox';
    if (!binding || !t.isIdentifier(prop(checkable ? 'checked' : 'value'), { name: binding.value })) return;
    const { key } = binding;
    if (checkable) {
      allowed.add(key);
      checks.push(values => !Object.hasOwn(values, key) || typeof values[key] === 'boolean');
    }
    if (tag === 'StarRating') {
      const max = prop('max') === undefined ? 5 : staticNumber(prop('max'));
      if (max === undefined) return;
      allowed.add(key);
      checks.push(values => !Object.hasOwn(values, key) || acceptsRating(values[key], max));
    }
    if (tag === 'Pagination') {
      const total = staticNumber(prop('totalPages'));
      if (!total || !Number.isInteger(total) || total < 1) return;
      allowed.add(key);
      checks.push(values => {
        const value = values[key];
        return value === undefined || typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= total;
      });
    }
    if (tag === 'Slider' || tag === 'NumberInput' || tag === 'AdaptiveStepper') {
      // Check against the state that will actually be restored, including unsaved defaults.
      const limits = (['min', 'max', 'step'] as const).flatMap(key => {
        const attr = prop(key);
        if (attr === undefined) return [];
        const ref = t.isIdentifier(attr) ? defaults.get(attr.name) : undefined;
        return [{ key, ref, literal: staticNumber(attr) }];
      });
      const initial = defaults.get(binding.value)?.initial;
      allowed.add(key);
      checks.push(values => {
        // A saved bound can also invalidate an unsaved control's default.
        if (!Object.hasOwn(values, key) && !limits.some(({ ref }) => ref && Object.hasOwn(values, ref.key))) return true;
        const range: { min?: number; max?: number; step?: number } = {};
        for (const limit of limits) {
          const { ref, literal } = limit;
          const bound = ref ? values[ref.key] ?? ref.initial : literal;
          if (typeof bound !== 'number') return false;
          range[limit.key] = bound;
        }
        return acceptsNumber(tag, values[key] ?? initial, range);
      });
    }
    const count = arrayLength(prop('options'));
    if (['Tabs', 'Select', 'RadioGroup', 'SegmentedControl', 'WheelPicker', 'OptionCards', 'Combobox',
      'DropdownMenu', 'CommandPalette', 'Breadcrumb', 'FileTree', 'PreviewRail', 'Timeline'].includes(tag) && count !== undefined) {
      allowed.add(key);
      checks.push(values => {
        const value = values[key];
        return value === undefined || typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < count;
      });
    }
  });
  return { accepts: (values: SavedValues) =>
    Object.keys(values).every(key => allowed.has(key)) && checks.every(check => check(values)) };
}
