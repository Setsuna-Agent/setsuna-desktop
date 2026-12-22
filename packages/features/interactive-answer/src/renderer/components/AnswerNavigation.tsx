import { Breadcrumb, CardTitle, FileTree, PreviewRail, Timeline } from '@setsuna-desktop/renderer-ui';
import { useState, type ReactNode } from 'react';
import type { ElementNode } from '../jsx/protocol.js';

export function AnswerNavigation({ node, children, interactive, onSelect, zh }: {
  node: ElementNode; children: ReactNode[]; interactive: boolean; onSelect?(i: number): void; zh: boolean;
}) {
  const { tag, props: p } = node;
  const options = p.options!;
  const initial = typeof p.value === 'string' ? options.indexOf(p.value)
    : Number(p.value ?? (tag === 'Breadcrumb' ? options.length - 1 : 0));
  const [local, setLocal] = useState<number>();
  const index = !onSelect && local !== undefined && local < options.length ? local : initial;
  const select = onSelect ?? setLocal;
  if (!interactive) {
    if (tag === 'Breadcrumb') return <nav>{options.join(' / ')}</nav>;
    return <div className="answer-stack">{options.map((name, i) => <section key={i}>
      <CardTitle>{p.dates?.[i]} {name}</CardTitle>{p.descriptions?.[i]}{children[i]}
    </section>)}</div>;
  }
  if (tag === 'Breadcrumb' || tag === 'FileTree') {
    const Component = tag === 'Breadcrumb' ? Breadcrumb : FileTree;
    return <Component label={p.label} options={options} index={index} onSelect={select} />;
  }
  const items = options.map((label, i) => ({ id: String(i), label, description: p.descriptions?.[i] }));
  if (tag === 'Timeline') return <Timeline aria-label={p.label} value={String(index)}
    labels={zh ? { label: '时间轴', hint: '按左右方向键切换事件' } : undefined}
    onValueChange={value => select(Number(value))} itemWidth={240} height={p.descriptions?.some(Boolean) ? 176 : 128}
    events={items.map(({ id, label, description }, i) => ({
      id, title: label, date: p.dates![i],
      // Keep long text scrollable above the selected card's stretched button.
      meta: description && <span className={`max-h-20 overflow-y-auto ${index === i ? 'relative z-10' : ''}`}>
        {description}
      </span>,
    }))} />;
  return <PreviewRail label={p.label} items={items} activeId={String(index)} highlightActive
    className="min-h-0 items-center gap-2" onActiveChange={value => select(Number(value))}>
    {children[index]}
  </PreviewRail>;
}
