// Adapted from beUI Breadcrumb, File Tree and Drawer (MIT): https://beui.dev
import { ChevronRight } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Button } from '../button.js';
import { Dialog, type DialogProps } from '../dialog.js';
import { FileIcon } from '../file-icon.js';
import { FileTreeSurface, FileTreeChildren, FileTreeRow } from '../file-tree.js';

type NavigationProps = { label?: string; options: string[]; index: number; onSelect(index: number): void };

export function Breadcrumb({ options, index, label, onSelect }: NavigationProps) {
  return <nav className="sd-file-breadcrumb__content flex-wrap" aria-label={label}>
    {options.map((name, i) => <Fragment key={i}>
      {i > 0 && <ChevronRight size={12} aria-hidden />}
      <Button variant="ghost" size="small" className={i === index ? 'sd-file-breadcrumb__segment is-current' : 'sd-file-breadcrumb__segment'}
        aria-current={i === index ? 'page' : undefined} onClick={() => onSelect(i)}><span>{name}</span></Button>
    </Fragment>)}
  </nav>;
}

type Entry = { name: string; path: string; children: Map<string, Entry>; index: number };

function Branch({ entries, depth, index, onSelect }: {
  entries: Entry[]; depth: number; index: number; onSelect(index: number): void;
}) {
  const [collapsed, setCollapsed] = useState(new Set<string>());
  return entries.map(entry => {
    const { path, children } = entry;
    const expanded = !collapsed.has(path);
    if (!children.size) return <FileTreeRow key={path} depth={depth} label={entry.name} title={path}
      icon={<FileIcon path={path} className="size-4" />} selected={entry.index === index} onClick={() => onSelect(entry.index)} />;
    return <Fragment key={path}>
      <FileTreeRow depth={depth} expanded={expanded} label={entry.name} onClick={() => {
        const next = new Set(collapsed);
        if (expanded) next.add(path);
        else next.delete(path);
        setCollapsed(next);
      }} />
      {expanded && <FileTreeChildren parentDepth={depth}>
        <Branch entries={[...children.values()]} depth={depth + 1} index={index} onSelect={onSelect} />
      </FileTreeChildren>}
    </Fragment>;
  });
}

// Paths here only describe a tree. They never resolve to local files.
export function FileTree({ label, options, index, onSelect }: NavigationProps) {
  const root = new Map<string, Entry>();
  options.forEach((path, i) => {
    let parent = root;
    let prefix = '';
    for (const name of path.split('/')) {
      prefix = prefix ? prefix + '/' + name : name;
      const entry = parent.get(name) ?? { name, path: prefix, children: new Map<string, Entry>(), index: i };
      parent.set(name, entry);
      parent = entry.children;
    }
  });
  return <FileTreeSurface aria-label={label} layoutDependency={options.join('\n')}>
    <Branch entries={[...root.values()]} depth={0} index={index} onSelect={onSelect} />
  </FileTreeSurface>;
}

export function Drawer({ children, ...props }: Omit<DialogProps, 'className'>) {
  return <Dialog width={440} {...props} className="left-auto! right-0! top-0! h-full! max-h-full! translate-none! rounded-r-none!">
    {children}
  </Dialog>;
}
