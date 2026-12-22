import { useEffect, useId, useState } from 'react';
import type { ElementNode, Frame } from '../jsx/protocol.js';

export function answerClasses(frame?: Frame) {
  const names = new Set<string>();
  function visit(node: ElementNode) {
    if (node.props.className) {
      for (const token of node.props.className.split(/\s+/)) if (token) names.add(token);
    }
    for (const child of node.children) if (typeof child === 'object') visit(child);
  }
  for (const view of frame?.views ?? []) visit(view.node);
  return [...names].sort().join(' ');
}

export async function answerStyles(classes: string, scope: string) {
  if (!classes) return '';
  try {
    const { compileUtilities } = await import('./tailwind.js');
    return await compileUtilities(classes, scope);
  } catch {
    // A bad candidate or unavailable optional chunk must not hide the answer.
    return '';
  }
}

export function useAnswerStyles(frame?: Frame) {
  const scope = useId();
  const classes = answerClasses(frame);
  const [css, setCss] = useState('');
  useEffect(() => {
    let current = true;
    void answerStyles(classes, scope).then(sheet => { if (current) setCss(sheet); });
    return () => { current = false; };
  }, [classes, scope]);
  return classes ? { scope, css } : {};
}
