import { ChevronDown, Frame, Plus } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { Dropdown, type MenuItem } from '@setsuna-desktop/renderer-ui';
import type { DesignDocumentRef } from '../../contracts/index.js';
import { designFileParts } from './DesignWorkspaceHome.js';

const compactLimit = 8;
const batchSize = 40;

export function DesignDraftMenu({ drafts, selected, documentRef, creating, onCreate, onOpen, translate: t }: Readonly<{
  drafts: ReadonlyMap<string, DesignDocumentRef>;
  selected: string;
  documentRef: DesignDocumentRef | null;
  creating: boolean;
  onCreate(): void;
  onOpen(ref: DesignDocumentRef): void;
  translate: RendererTranslate;
}>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(batchSize);
  const inputRef = useRef<HTMLInputElement>(null);
  const observer = useRef<IntersectionObserver>();
  const documentsLabel = t('feature.design.documents');
  const icon = <Frame size={15} aria-hidden="true" />;
  const searchable = drafts.size > compactLimit || !!query;
  const matches = useMemo(() => {
    if (!open) return [];
    const search = query.trim().toLowerCase();
    const terms = search.split(/\s+/u);
    const exact = [];
    const others = [];
    for (const [key, ref] of drafts) {
      const { name, folder } = designFileParts(ref.path);
      const label = folder ? `${folder}/${name}` : name;
      const path = label.toLowerCase();
      if (search && !terms.every((term) => path.includes(term))) continue;
      const result = { key, ref, label };
      if (search && (path === search || name.toLowerCase() === search)) exact.push(result);
      else others.push(result);
    }
    return exact.concat(others);
  }, [drafts, open, query]);

  // The portal can mount after the menu opens. Observe the last row as soon as it attaches.
  const hasMore = matches.length > limit && typeof IntersectionObserver === 'function';
  const observeLast = useCallback((row: HTMLSpanElement | null) => {
    observer.current?.disconnect();
    observer.current = undefined;
    if (!row) return;
    const next = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || observer.current !== next) return;
      next.disconnect();
      setLimit((count) => count + batchSize);
    });
    observer.current = next;
    next.observe(row);
  }, []);

  function changeQuery(value: string) {
    setQuery(value);
    setLimit(batchSize);
  }

  const items: MenuItem[] = [];
  // Creating a file requires an explicit selection, even when the search field is empty.
  const filtering = !!query.trim();
  if (!filtering) {
    const create = { key: 'create', label: t('feature.design.newDraft'), icon: <Plus size={15} aria-hidden="true" />, disabled: creating, onClick: onCreate };
    items.push(searchable ? { type: 'group', key: 'actions', className: 'design-draft-menu__actions', children: [create] } : create);
    if (matches.length) items.push({ key: 'divider', type: 'divider' });
  }
  for (const [index, { key, label, ref }] of matches.entries()) {
    if (hasMore && index === limit) break;
    const marker = hasMore && index === limit - 1 ? observeLast : undefined;
    items.push({
      key, icon, label: <span className="design-draft-menu__name" title={label} ref={marker}>{label}</span>,
      onClick: () => { if (key !== selected) onOpen(ref); },
    });
  }

  return <Dropdown placement="bottomLeft" open={open} rootClassName="design-draft-menu"
    onOpenChange={(next) => {
      setOpen(next);
      if (!next) changeQuery('');
    }}
    search={searchable ? { inputRef, label: t('feature.design.catalog.searchDrafts'), value: query, onChange: changeQuery,
      activateFirstOnEnter: filtering } : undefined}
    menu={{ selectedKeys: selected ? [selected] : undefined, items }}>
    <button type="button" className="design-workspace__current-file sd-field sd-select-field sd-select-field--with-icon"
      aria-label={documentsLabel} aria-busy={creating || undefined} title={documentRef?.path}>
      <span className="sd-select-field__icon">{icon}</span>
      <span className="sd-select-field__value">{documentRef ? designFileParts(documentRef.path).name : documentsLabel}</span>
      <ChevronDown className="sd-select-field__chevron" size={15} aria-hidden="true" />
    </button>
  </Dropdown>;
}
