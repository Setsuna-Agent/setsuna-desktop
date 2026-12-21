import * as t from '@babel/types';

// Shared by state initializers and direct rendering. Undefined means the AST
// needs execution. This reader never follows identifiers, methods or spreads.
type Literal = string | number | boolean | null | Literal[] | { [key: string]: Literal };
export function readLiteral(node: t.Node): Literal | undefined {
  if (t.isNullLiteral(node)) return null;
  if (t.isStringLiteral(node) || t.isBooleanLiteral(node)) return node.value;
  if (t.isNumericLiteral(node) && Number.isFinite(node.value)) return node.value;
  if (t.isUnaryExpression(node, { operator: '-' }) && t.isNumericLiteral(node.argument) &&
      Number.isFinite(node.argument.value)) return -node.argument.value;
  if (t.isArrayExpression(node)) {
    const items: Literal[] = [];
    for (const item of node.elements) {
      const value = item ? readLiteral(item) : undefined;
      if (value === undefined) return undefined;
      items.push(value);
    }
    return items;
  }
  if (t.isObjectExpression(node)) {
    const result: Record<string, Literal> = Object.create(null);
    for (const prop of node.properties) {
      if (!t.isObjectProperty(prop) || prop.computed) return undefined;
      const key = t.isIdentifier(prop.key) ? prop.key.name :
        t.isStringLiteral(prop.key) || t.isNumericLiteral(prop.key) ? String(prop.key.value) : undefined;
      if (key === undefined || key === '__proto__') throw Error('property');
      const value = readLiteral(prop.value);
      if (value === undefined) return undefined;
      result[key] = value;
    }
    return result;
  }
}
