import {
  Button, Card, CardDescription, CardHeader, CardTitle, Dialog, Drawer, EditableCell, IconButton,
  PresentationIcon, Table, type TableColumn,
} from '@setsuna-desktop/renderer-ui';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { AnswerPagination } from './AnswerInput.js';
import type { Row } from '../jsx/data.js';
import type { CellEdit, Props } from '../jsx/protocol.js';

export function DataTable({ p, interactive, select, edit, zh }: {
  p: Props; interactive: boolean; zh: boolean; select?: (i: number) => void; edit?: (change: CellEdit) => void;
}) {
  const rows = p.data as Row[];
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: string; direction: 1 | -1 }>();
  const size = interactive && p.pageSize ? p.pageSize : rows.length || 1;
  const total = Math.ceil(rows.length / size);
  const current = Math.min(page, total || 1);
  // Keep original indices through sort and slice. A callback indexes the guest data, not the visible page.
  const order = rows.map((_, i) => i);
  if (p.sortable && sort) {
    const collator = new Intl.Collator(zh ? 'zh-CN' : 'en-US', { numeric: true });
    order.sort((a, b) => {
      const left = rows[a][sort.key], right = rows[b][sort.key];
      return sort.direction * (typeof left === 'number' && typeof right === 'number'
        ? left - right : collator.compare(String(left ?? ''), String(right ?? '')));
    });
  }
  const columns: TableColumn<number>[] = Object.keys(rows[0] ?? {}).map(key => ({
    key, header: interactive && p.sortable ? <Button size="small" variant="ghost" onClick={() => {
      setSort({ key, direction: sort?.key === key && sort.direction === 1 ? -1 : 1 });
      setPage(1);
    }}>{key}{sort?.key === key && <PresentationIcon name={sort.direction === 1 ? 'arrow-up' : 'arrow-down'} />}</Button> : key,
    align: rows.every(row => row[key] == null || typeof row[key] === 'number') ? 'right' : 'left',
    cell: i => edit
      ? <EditableCell label={`${key} ${i + 1}`} value={rows[i][key]!} onChange={value => edit({ row: i, column: key, value })} />
      : Object.hasOwn(rows[i], key) ? String(rows[i][key] ?? '') : '',
  }));
  const table = <Table data={order.slice((current - 1) * size, current * size)} columns={columns}
    className={[interactive && 'answer-table', p.className].filter(Boolean).join(' ')}
    getRowId={String} onRowActivate={select} />;
  if (total <= 1) return table;
  return <div className="answer-stack">
    {table}
    <AnswerPagination page={current} total={total} onChange={setPage} zh={zh} />
  </div>;
}

export function Grid({ p, children }: { p: Props; children: ReactNode }) {
  return <div className={['answer-grid', p.className].join(' ')} style={{
    '--answer-columns': p.columns ?? 2, '--answer-grid-gap': `${p.gap ?? 12}px`,
  } as CSSProperties}>{children}</div>;
}

export function Heading({ title, subtitle, className }: Props) {
  return <CardHeader className={['grid-rows-none gap-1 px-0', className].join(' ')}>
    <CardTitle>{title}</CardTitle>
    {subtitle && <CardDescription>{subtitle}</CardDescription>}
  </CardHeader>;
}

export function AnswerCard({ tag, p, image, children }: {
  tag: string; p: Props; image?: ReactNode; children: ReactNode;
}) {
  const snippet = tag === 'SnippetCardItem';
  return <Card size="compact" className={['answer-card', tag === 'Card' ? 'gap-3 px-4' : 'gap-2 rounded-control p-3',
    snippet && 'flex-row items-center justify-between', p.className].filter(Boolean).join(' ')}
    variant={tag === 'ContextCardItem' ? 'muted' : 'outlined'} style={{ gap: p.gap }}>
    {image}
    {p.title && <Heading title={p.title} subtitle={p.subtitle} />}
    {children}
  </Card>;
}

export function DetailModal({ title, label, children, drawer, scope, className }: {
  title: string; label?: string; children: ReactNode; drawer: boolean; scope?: string; className?: string;
}) {
  const Panel = drawer ? Drawer : Dialog;
  const [open, setOpen] = useState(false);
  return <>
    <Button className={className} onClick={() => setOpen(true)}>{label ?? title}</Button>
    {open && <Panel title={title} onClose={() => setOpen(false)}>
      <div className="answer-stack" data-answer-scope={scope}>{children}</div>
    </Panel>}
  </>;
}

export function Carousel({ label, children, zh }: { label?: string; children: ReactNode[]; zh: boolean }) {
  const [page, setPage] = useState(0);
  const last = children.length - 1;
  const current = Math.min(last, page);
  if (!last) return children[0];
  return <div role="group" aria-label={label} className="flex min-w-0 items-center gap-1">
    <IconButton label={zh ? '上一项' : 'Previous'} disabled={!current} onClick={() => setPage(current - 1)}>
      <PresentationIcon name="chevron-left" />
    </IconButton>
    <div key={current} aria-live="polite"
      className="min-w-0 flex-1 [&>.answer-card]:rounded-control [&>.answer-card]:px-3 [&>.answer-card]:py-1.5">
      {children[current]}
    </div>
    <IconButton label={zh ? '下一项' : 'Next'} disabled={current === last} onClick={() => setPage(current + 1)}>
      <PresentationIcon name="chevron-right" />
    </IconButton>
  </div>;
}
