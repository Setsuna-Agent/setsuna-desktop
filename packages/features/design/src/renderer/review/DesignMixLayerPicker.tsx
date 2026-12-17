import { useMemo, useRef, useState, type ComponentProps } from 'react';
import { Check, ChevronLeft, ChevronRight, Layers, ListChecks, Search, SearchX } from 'lucide-react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { CloseIcon, IconButton, TextField, useHoverPreview } from '@setsuna-desktop/renderer-ui';
import { DesignThumbnail } from '../canvas/DesignThumbnail.js';
import { reviewLayerName, type ReviewContext } from './design-review.js';

type Layer = { id: string; label: string; title: string; search: string; depth: number; children: Layer[] };
type LayerActions = {
  selected: ReadonlySet<string>;
  observe: ComponentProps<typeof DesignThumbnail>['observe'];
  busy: boolean;
  translate: RendererTranslate;
  onToggle(id: string): void;
  onHoverLayer(id: string | undefined): void;
};

// Keep one entry per visible layer. Searches include collapsed branches and reuse the same text across keystrokes.
function sourceLayers({ document, scene }: Pick<ReviewContext, 'document' | 'scene'>, source: string, t: RendererTranslate) {
  const all: Layer[] = [];
  function childrenOf(id: string, depth: number): Layer[] {
    const node = document.nodes[id];
    if (node.kind !== 'frame') return [];
    const children: Layer[] = [];
    for (const child of node.childIds) {
      if (!scene[child]?.visible) continue;
      const model = document.nodes[child];
      const label = reviewLayerName(model, t);
      const text = model.kind === 'text' ? model.text.trim() : '';
      const title = text && model.name ? label + ' · ' + text : text || label;
      const layer: Layer = { id: child, label, title, search: title.toLowerCase(), depth, children: [] };
      children.push(layer);
      all.push(layer);
      layer.children = childrenOf(child, depth + 1);
    }
    return children;
  }
  return { roots: childrenOf(source, 0), all };
}

function visibleLayers(roots: Layer[], expanded: ReadonlySet<string>) {
  const rows: Layer[] = [];
  function visit(layer: Layer) {
    rows.push(layer);
    if (expanded.has(layer.id)) layer.children.forEach(visit);
  }
  roots.forEach(visit);
  return rows;
}

export function DesignMixLayerPicker({ context: { document, scene }, source, onBack, ...actions }: LayerActions & {
  context: ReviewContext;
  source: string;
  onBack(): void;
}) {
  const { translate: t, busy, selected } = actions;
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [expanded, setExpanded] = useState(() => new Set<string>());
  const search = query.trim().toLowerCase();
  const { roots, all } = useMemo(() => sourceLayers({ document, scene }, source, t), [document, scene, source, t]);
  const rows = useMemo(() => {
    if (!search) return selectedOnly ? all : visibleLayers(roots, expanded);
    const words = search.split(/\s+/u);
    return all.filter((layer) => words.every((word) => layer.search.includes(word)));
  }, [roots, all, expanded, search, selectedOnly]);
  const name = reviewLayerName(document.nodes[source], t);
  const placeholder = t('feature.design.review.searchLayers');

  function toggleGroup(id: string) {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  }

  return <div className="design-mix-picker" role="group" aria-label={name}>
    <div className="design-mix-picker-heading">
      <IconButton size="small" label={t('feature.design.review.backToMix')} disabled={busy} onClick={onBack}>
        <ChevronLeft size={16} />
      </IconButton>
      <span className="design-option-name" title={name}>{name}</span>
      <div className="design-mix-search">
        <TextField autoFocus ref={field} appearance="search" role="searchbox" leadingIcon={<Search size={14} />}
          aria-label={placeholder} placeholder={placeholder} value={query} readOnly={busy} onChange={(event) => setQuery(event.target.value)} />
        {query && <IconButton size="small" label={t('feature.design.review.clearSearch')} disabled={busy}
          onClick={() => { setQuery(''); field.current?.focus(); }}><CloseIcon size={14} /></IconButton>}
      </div>
      <IconButton size="small" label={t('feature.design.review.selectedOnly')} aria-pressed={selectedOnly}
        disabled={busy || (!selectedOnly && !selected.size)} onClick={() => setSelectedOnly(!selectedOnly)}>
        <ListChecks size={17} />
      </IconButton>
    </div>
    <LayerList key={`${selectedOnly}:${search}`} {...actions} onExpand={toggleGroup}
      expanded={search || selectedOnly ? undefined : expanded} total={all.length}
      rows={selectedOnly ? rows.filter(({ id }) => selected.has(id)) : rows} />
  </div>;
}

const rowHeight = 36;
const maxVisibleRows = 7;
const overscan = 3;

function LayerList({ rows, total, expanded, selected, observe, busy, translate: t, onToggle, onExpand, onHoverLayer }: LayerActions & {
  rows: Layer[];
  total: number;
  expanded?: ReadonlySet<string>;
  onExpand(id: string): void;
}) {
  const [top, setTop] = useState(0);
  const hover = useHoverPreview<string>(busy ? undefined : onHoverLayer);
  // Keep the search field stationary as the result count changes in the upward-opening popover.
  const visibleRows = Math.min(total, maxVisibleRows);
  const first = Math.max(0, Math.min(top, rows.length - visibleRows) - overscan);
  const visible = rows.slice(first, first + visibleRows + overscan * 2);
  return <div className="design-mix-layers" style={{ height: visibleRows * rowHeight }}
    onScroll={(event) => setTop(Math.floor(event.currentTarget.scrollTop / rowHeight))}>
    {!rows.length && <SearchX size={24} role="img" aria-label={t('feature.design.review.noLayers')} />}
    <div style={{ height: rows.length * rowHeight, paddingTop: first * rowHeight }}>
      {visible.map(({ id, label, title, depth, children }) => {
        const active = selected.has(id);
        const open = expanded?.has(id);
        return <div key={id} className="design-mix-layer" {...hover.option(() => id)}
          style={{ height: rowHeight, paddingInlineStart: expanded ? Math.min(depth, 6) * 14 : 0 }}>
          {expanded && children.length > 0 && <IconButton size="small" aria-expanded={open} disabled={busy} onClick={() => onExpand(id)}
            label={t(open ? 'feature.design.collapseLayer' : 'feature.design.expandLayer')}>
            <ChevronRight size={14} />
          </IconButton>}
          <button type="button" className="design-mix-layer-pick" aria-pressed={active} disabled={busy} title={title} onClick={() => onToggle(id)}>
            <DesignThumbnail id={id} observe={observe} fallback={<Layers size={12} />} />
            <span className="design-option-name">{label}</span>
            <span className="design-mix-layer-tick">{active && <Check size={12} strokeWidth={3} />}</span>
          </button>
        </div>;
      })}
    </div>
  </div>;
}
