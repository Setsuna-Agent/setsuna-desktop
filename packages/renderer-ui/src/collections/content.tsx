// Adapted from beUI Avatar Group, Infinite Masonry and Todo List (MIT): https://beui.dev
import { Children, useState, type ReactNode } from 'react';
import { Button } from '../button.js';
import { BlobatarAvatar } from '../icons/blobatar-avatar.js';
import { useUiLabels } from '../locale.js';
import { Tooltip } from '../popover.js';
import { Checkbox } from '../selection-controls.js';

export function AvatarGroup({ names, label, readOnly }: { names: string[]; label?: string; readOnly?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const zh = useUiLabels().locale === 'zh-CN';
  return <div role="group" aria-label={label} className="flex flex-wrap items-center -space-x-2">
    {(readOnly || expanded ? names : names.slice(0, 5)).map((name, i) => {
      const avatar = <span role="img" aria-label={name} className="inline-flex rounded-full ring-2 ring-background hover:z-10">
        <BlobatarAvatar seed={name} size={32} />
      </span>;
      return readOnly ? <span key={i} title={name}>{avatar}</span> : <Tooltip title={name} key={i}>{avatar}</Tooltip>;
    })}
    {!readOnly && names.length > 5 && <Button size="small" aria-expanded={expanded}
      className="rounded-full!" onClick={() => setExpanded(!expanded)}>
      {expanded ? (zh ? '收起' : 'Less') : '+' + (names.length - 5)}
    </Button>}
  </div>;
}

// A finite collection needs no virtual scroll host. Columns keep all items in print and HTML exports.
export function Masonry({ columns = 2, gap = 12, children, className }: {
  columns?: number; gap?: number; children: ReactNode; className?: string;
}) {
  return <div className={className} style={{ columnCount: columns, columnWidth: '10rem', columnGap: gap }}>
    {Children.map(children, child => <div className="break-inside-avoid" style={{ paddingBottom: gap }}>{child}</div>)}
  </div>;
}

export function TodoList({ options, value, onValueChange, label }: {
  options: string[]; value: string[]; onValueChange?(value: string[]): void; label: string;
}) {
  return <div role="group" aria-label={label} className="flex flex-col gap-2">
    {options.map(item => {
      const done = value.includes(item);
      const title = <span className={done ? 'text-muted-foreground line-through' : undefined}>{item}</span>;
      if (!onValueChange) return <div key={item}>{done ? '☑' : '☐'} {title}</div>;
      return <Checkbox key={item} checked={done} onChange={() =>
        onValueChange(done ? value.filter(v => v !== item) : [...value, item])}>{title}</Checkbox>;
    })}
  </div>;
}
