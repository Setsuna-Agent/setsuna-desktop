import * as t from '@babel/types';
import { byteLength } from '../../contracts/format.js';
import { compileAnswer } from './compiler.js';
import { readLiteral } from './literal.js';
import { callbacks, catalog, validateFrame, type ElementNode, type Frame } from './protocol.js';

type Display =
  | { type: 'pending' | 'program' }
  | { type: 'display'; frame: Frame; committed: string };
type Value = { node: ElementNode } | { data: unknown };
const program = Symbol('requires isolated execution');

export function displayAnswer(source: string, final: boolean, committed = 0, attempted = committed): Display {
  const constants = new Map<string, { value: Value; bytes: number }>();
  const frame: Frame = { views: [], state: {}, bindings: {}, fps: 0 };
  let referenced = 0;

  // Only compiler-generated __h can produce a node. An object literal with the
  // same shape stays data and cannot introduce a host action or event handler.
  function read(node: t.Node): Value {
    if (t.isIdentifier(node)) {
      const entry = constants.get(node.name);
      if (!entry) throw program;
      // Charge each use before serialization to bound repeated subtrees.
      if ((referenced += entry.bytes) > 262144) throw Error('size');
      return entry.value;
    }
    if (t.isCallExpression(node) && t.isIdentifier(node.callee, { name: '__h' })) {
      return { node: element(node) };
    }
    const data = readLiteral(node);
    if (data === undefined) throw program;
    return { data };
  }

  function element(node: t.CallExpression): ElementNode {
    const [tag, attrs, , ...args] = node.arguments;
    if (!t.isStringLiteral(tag) || !t.isObjectExpression(attrs)) throw Error('element');
    if (catalog[tag.value]?.target || catalog[tag.value]?.targets || ['Compose', 'SendMessage'].includes(tag.value)) throw program;
    const props = Object.fromEntries(attrs.properties.map(attr => {
      if (!t.isObjectProperty(attr) || !t.isStringLiteral(attr.key)) throw Error('attribute');
      const key = attr.key.value;
      if (callbacks.includes(key)) {
        if (t.isNumericLiteral(attr.value)) throw Error('callback');
        throw program;
      }
      const value = read(attr.value);
      if ('node' in value) throw Error('attribute');
      return [key, value.data];
    }));
    const children: ElementNode['children'] = [];
    for (const child of args) {
      const value = read(child);
      if ('node' in value) children.push(value.node);
      else if (typeof value.data === 'string' || typeof value.data === 'number') children.push(value.data);
      else if (value.data !== null && typeof value.data !== 'boolean') throw program;
    }
    return { tag: tag.value, props, children };
  }

  try {
    const parsed = compileAnswer(source, final, committed, attempted);
    if (!parsed) return { type: 'pending' };
    for (const statement of parsed.file.program.body) {
      if (t.isVariableDeclaration(statement, { kind: 'const' })) {
        for (const { id, init } of statement.declarations) {
          if (!t.isIdentifier(id) || !init) throw program;
          const value = read(init);
          constants.set(id.name, { value, bytes: byteLength(JSON.stringify(value)) });
        }
      } else if (t.isExpressionStatement(statement) && t.isCallExpression(statement.expression)) {
        const [key, content] = statement.expression.arguments;
        const value = read(content);
        if (!t.isStringLiteral(key) || !('node' in value)) throw Error('view');
        frame.views.push({ key: key.value, node: value.node });
      } else throw program;
    }
    return { type: 'display', frame: validateFrame(frame, {}), committed: parsed.source };
  } catch (error) {
    if (error === program) return { type: 'program' };
    if (!final) return { type: 'pending' };
    throw error;
  }
}
