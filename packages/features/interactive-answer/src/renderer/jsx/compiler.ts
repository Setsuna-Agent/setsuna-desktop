import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { byteLength, canUseKey } from '../../contracts/format.js';
import { readLiteral } from './literal.js';
import { catalog } from './protocol.js';

const forbidden = new Set(['eval', 'Function', 'globalThis', 'importScripts', 'fetch', 'WebAssembly',
  'require', 'window', 'document', 'process', 'XMLHttpRequest', 'Worker', 'postMessage',
  'setTimeout', 'setInterval', 'Promise', 'Proxy', 'Date', 'SharedArrayBuffer', 'Atomics']);
const forbiddenNodes = new Set(['Import', 'ImportExpression', 'MetaProperty', 'NewExpression',
  'ThisExpression', 'WithStatement', 'JSXFragment', 'RegExpLiteral', 'DebuggerStatement',
  'AwaitExpression', 'YieldExpression', 'ClassExpression', 'ClassDeclaration']);

// A static field name does not resolve a binding. Still check the value in
// shorthand properties, computed keys, and the object in a member expression.
function isFieldName(node: t.Identifier, parent: t.Node) {
  if (t.isObjectProperty(parent) || t.isObjectMethod(parent)) return !parent.computed && parent.key === node;
  return (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) &&
    !parent.computed && parent.property === node;
}

function lower(node: t.JSXElement, values: t.Node[]) {
  const tag = node.openingElement.name;
  if (!t.isJSXIdentifier(tag) || !Object.hasOwn(catalog, tag.name)) throw Error('tag');
  const used = new Set<string>();
  const props = node.openingElement.attributes.map(prop => {
    if (!t.isJSXAttribute(prop) || !t.isJSXIdentifier(prop.name)) throw Error('spread');
    const key = prop.name.name;
    const value = prop.value == null ? t.booleanLiteral(true) :
      t.isJSXExpressionContainer(prop.value) ? prop.value.expression : prop.value;
    if (key !== 'key' && key !== 'className' && !Object.hasOwn(catalog[tag.name], key)) throw Error('unknown prop');
    if (used.has(key) || !t.isExpression(value) || t.isJSXElement(value)) throw Error('prop');
    used.add(key);
    return t.objectProperty(t.stringLiteral(key), value);
  });
  const children = values.map(child => {
    if (!t.isExpression(child)) throw Error('child');
    return child;
  });
  // A position in the original JSX stays fixed when a conditional sibling disappears.
  return t.callExpression(t.identifier('__h'), [
    t.stringLiteral(tag.name), t.objectExpression(props), t.numericLiteral(node.start!), ...children,
  ]);
}

function compile(source: string) {
  const file = parse(source, { sourceType: 'script', strictMode: true, plugins: ['jsx'], errorRecovery: false });
  const program = file.program;
  if (program.interpreter || program.directives.length) throw Error('script');
  const top = new Set<t.Node>();
  const keys = new Set<string>();
  const regions = new Set<string>();
  const refs = new Set<string>();
  let clock = false;
  for (const stmt of program.body) {
    if (t.isFunctionDeclaration(stmt)) continue;
    if (t.isVariableDeclaration(stmt) && stmt.kind !== 'var') {
      for (const decl of stmt.declarations) {
        if (!t.isCallExpression(decl.init)) continue;
        top.add(decl.init);
        if (t.isIdentifier(decl.init.callee, { name: 'state' }) &&
          (!t.isArrayPattern(decl.id) || decl.id.elements.length !== 2 ||
          !decl.id.elements.every(item => t.isIdentifier(item)))) throw Error('state');
      }
      continue;
    }
    if (!t.isExpressionStatement(stmt) || !t.isCallExpression(stmt.expression) ||
      !t.isIdentifier(stmt.expression.callee, { name: 'view' })) throw Error('statement');
    top.add(stmt.expression);
  }
  const last = program.body.at(-1);
  if (!t.isExpressionStatement(last)) throw Error('last view');

  let count = 0;
  function visit(node: t.Node, parent: t.Node, depth: number): t.Node {
    if (++count > 12000 || depth > 64 || forbiddenNodes.has(node.type) ||
      (t.isFunction(node) && (node.async || node.generator))) throw Error('syntax');
    if (t.isIdentifier(node)) {
      if (node.name.startsWith('__')) throw Error('reserved');
      if (isFieldName(node, parent)) return node;
      if (forbidden.has(node.name)) throw Error('reserved');
      if (['state', 'view', 'resource', 'clock'].includes(node.name) &&
         !(t.isCallExpression(parent) && parent.callee === node && top.has(parent))) throw Error('top level');
    }
    if (t.isCallExpression(node) && t.isIdentifier(node.callee) && top.has(node)) {
      const name = node.callee.name;
      const [key, value] = node.arguments;
      if (name === 'clock') {
        if (clock || node.arguments.length !== 1 || !t.isNumericLiteral(key) || !Number.isInteger(key.value) ||
          key.value < 1 || key.value > 30) throw Error('clock');
        clock = true;
      }
      if (['state', 'view', 'resource'].includes(name)) {
        if (!t.isStringLiteral(key) || !canUseKey(key.value) ||
          node.arguments.length !== (name === 'resource' ? 1 : 2)) throw Error('arguments');
        const set = name === 'state' ? keys : name === 'view' ? regions : refs;
        if (name !== 'resource' && set.has(key.value)) throw Error('duplicate');
        if (name === 'state' && readLiteral(value) === undefined) throw Error('initial');
        set.add(key.value);
      }
    }
    // Build JSX children before replacing nested elements, to preserve Babel's JSX whitespace rules.
    if (t.isJSXElement(node)) {
      if (!t.isJSXIdentifier(node.openingElement.name)) throw Error('element');
      const children = t.react.buildChildren(node).map(c => visit(c, node, depth + 1));
      for (const prop of node.openingElement.attributes) {
        if (t.isJSXAttribute(prop) && t.isJSXExpressionContainer(prop.value)) {
          prop.value.expression = visit(prop.value.expression, node, depth + 1) as t.Expression;
        }
      }
      return lower(node, children);
    }
    const fields = node as unknown as Record<string, t.Node | t.Node[] | null>;
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child = fields[key];
      if (Array.isArray(child)) fields[key] = child.map(c => c && visit(c, node, depth + 1));
      else if (child) fields[key] = visit(child, node, depth + 1);
    }
    return node;
  }
  visit(program, file, 0);
  if (regions.size > 16 || keys.size > 64 || refs.size > 16) throw Error('limit');
  return { source, file, refs: [...refs] };
}

export function compileAnswer(source: string, final: boolean, committed = 0, attempted = committed) {
  if (byteLength(source) > 65536) throw Error('size');
  if (final) return compile(source);
  for (const end of viewEnds(source, committed, attempted).reverse()) {
    try { return compile(source.slice(0, end)); } catch { /* incomplete tail */ }
  }
  return null;
}

// Only a view can commit a frame. Skip declarations and already considered lines.
// Babel still decides whether the candidate is a complete top-level call.
export function viewEnds(source: string, committed: number, attempted: number) {
  const ends: number[] = [];
  const start = source.slice(committed).search(/\bview\s*\(/);
  if (start < 0) return ends;
  const offset = Math.max(committed + start, attempted);
  for (const match of source.slice(offset).matchAll(/(\)(?:[ \t]*;)?)[ \t]*\r?\n/g)) {
    ends.push(offset + match.index! + match[1].length);
  }
  return ends.slice(-16);
}
