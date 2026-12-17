import { useCallback, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Frame, Layers, LayoutDashboard, Palette, Sparkles, Type, X } from 'lucide-react';
import { Button } from '@setsuna-desktop/renderer-ui';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { DesignAlternatives, DesignDocument } from '../../contracts/document.js';
import { DesignThumbnail, useDesignThumbnails } from '../canvas/DesignThumbnail.js';
import type { LoadDesignImage } from '../design-images.js';
import { reviewMention, type ReviewContext } from './design-review.js';
import './design-options.css';
import './design-mix.css';

type PanelProps = { context: ReviewContext; translate: RendererTranslate };
type RequestProps = PanelProps & { onSend(input: string): void; busy: boolean };
type PreviewProps = PanelProps & { projected: DesignDocument; loadImage: LoadDesignImage };
type OptionsProps = PreviewProps & { group: DesignAlternatives };

function layerName({ context, translate: t }: PanelProps, id: string) {
  const node = context.document.nodes[id];
  return node.name || (node.kind === 'text' && node.text.trim().split('\n', 1)[0])
    || t(`feature.design.${node.kind === 'vector' ? node.geometry.kind : node.kind}`);
}

function useOptionPreviews({ context: { scene }, projected, loadImage }: PreviewProps, open = true) {
  const list = useRef<HTMLDivElement>(null);
  const select = useCallback((id: string) => scene[id]?.visible ? { document: projected, scene, ids: [id] } : undefined, [projected, scene]);
  const observe = useDesignThumbnails(list, select, loadImage, { open, pixels: 256 });
  return { list, observe };
}

export function DesignOptionGallery(props: OptionsProps & { board?: string; onPick(id: string): void }) {
  const { group, board, onPick, translate: t } = props;
  const { list, observe } = useOptionPreviews(props);
  return <div className="design-option-gallery" ref={list}>
    {group.boardIds.map((id) => {
      const name = layerName(props, id);
      return <button key={id} type="button" aria-pressed={id === board} onClick={() => onPick(id)} title={name}>
        <DesignThumbnail id={id} observe={observe} fallback={<Frame size={18} />} />
        <span className="design-option-name">{name}</span>
        {id === group.adoptedId && <Check size={14} aria-label={t('feature.design.review.adopt')} />}
      </button>;
    })}
  </div>;
}

const aspects = ['colors', 'layout', 'type'] as const;
type Aspect = typeof aspects[number];
const aspectIcons = { colors: Palette, layout: LayoutDashboard, type: Type };

function BoardPicker({ options, title, base, onChange, observe }: {
  options: PanelProps & { group?: DesignAlternatives; busy: boolean };
  title: string;
  base: string;
  onChange(id: string): void;
  observe: ReturnType<typeof useOptionPreviews>['observe'];
}) {
  const name = useId();
  const { context, group, busy } = options;
  if (!group) return null;
  return <div className="design-board-picker" role="radiogroup" aria-labelledby={name}>
    <div id={name} className="design-board-picker-title">{title}</div>
    <div className="design-board-picker-list">
      {group.boardIds.map((id) => {
        const label = layerName(options, id);
        const checked = id === base;
        return <label className="design-board-picker-option" key={id} title={label}>
          <input type="radio" name={name} value={id} checked={checked} tabIndex={checked ? 0 : -1} disabled={busy || context.scene[id].locked}
            onChange={() => onChange(id)} />
          <DesignThumbnail id={id} observe={observe} fallback={<Frame size={22} />} />
          {checked && <span className="design-board-picker-tick"><Check size={13} strokeWidth={3} /></span>}
          <span className="design-option-name">{label}</span>
        </label>;
      })}
    </div>
  </div>;
}

function sourceLayers({ document, scene }: ReviewContext, board: string) {
  const layers: { id: string; depth: number }[] = [];
  function visit(id: string, depth: number) {
    const node = document.nodes[id];
    if (node.kind !== 'frame') return;
    for (const child of node.childIds) {
      if (!scene[child]?.visible) continue;
      layers.push({ id: child, depth });
      visit(child, depth + 1);
    }
  }
  visit(board, 0);
  return layers;
}

export function DesignOptionMix(props: OptionsProps & RequestProps & { board: string }) {
  const { context, group, board, translate: t, onSend, busy } = props;
  const { list, observe } = useOptionPreviews(props);
  const [base, setBase] = useState(board);
  const [sources, setSources] = useState<Partial<Record<Aspect, string>>>({});
  const [parts, setParts] = useState<{ source: string; id: string }[]>([]);
  const [expanded, setExpanded] = useState<string>();
  const choices = group.boardIds.filter((id) => id !== base);
  // Switching the base is reversible. Only borrow from the other options visible in this group.
  const selected = aspects.filter((aspect) => choices.includes(sources[aspect] ?? ''));
  const layers = parts.filter(({ source, id }) => choices.includes(source) && context.document.nodes[id] && context.scene[id]?.visible);
  const canMix = selected.length > 0 || layers.length > 0;

  function togglePart(source: string, id: string) {
    setParts((items) => items.some((part) => part.id === id)
      ? items.filter((part) => part.id !== id) : [...items, { source, id }]);
  }

  function submit() {
    const lines = [reviewMention(context, base) + ' ' + t('feature.design.review.mixRequest')];
    for (const aspect of selected) lines.push(t(`feature.design.review.${aspect}`) + ' · ' + reviewMention(context, sources[aspect]!));
    for (const { id } of layers) lines.push(t('feature.design.review.part') + ' · ' + reviewMention(context, id));
    onSend(lines.join('\n'));
  }

  return <div className="design-mix" ref={list}>
    <BoardPicker options={props} title={t('feature.design.review.base')} observe={observe} base={base} onChange={(id) => {
      setBase(id);
      setExpanded(undefined);
    }} />
    <div className="design-mix-sources">
      {choices.map((id) => {
        const node = context.document.nodes[id];
        const name = layerName(props, id);
        const open = expanded === id;
        const picked = layers.filter((part) => part.source === id);
        const rows = open ? sourceLayers(context, id) : picked.map((part) => ({ id: part.id, depth: 0 }));
        return <div key={id} role="group" aria-label={name} className="design-mix-source">
          <div className="design-mix-source-heading">
            <span className="design-option-name" title={name}>{name}</span>
            {node.kind === 'frame' && node.childIds.some((child) => context.scene[child]?.visible) &&
              <button type="button" className="design-mix-disclosure" aria-expanded={open} disabled={busy}
                onClick={() => setExpanded(open ? undefined : id)}>
                {t('feature.design.review.pickPart')}<ChevronDown size={14} />
              </button>}
          </div>
          <div className="design-mix-aspects">
            {aspects.map((aspect) => {
              const active = sources[aspect] === id;
              const Icon = active ? Check : aspectIcons[aspect];
              return <button key={aspect} type="button" aria-pressed={active} disabled={busy}
                onClick={() => setSources({ ...sources, [aspect]: active ? undefined : id })}>
                <Icon size={15} aria-hidden="true" />{t(`feature.design.review.${aspect}`)}
              </button>;
            })}
          </div>
          {rows.length > 0 && <div className="design-mix-parts" data-expanded={open}>
            {rows.map(({ id: child, depth }) => {
              const active = picked.some((part) => part.id === child);
              const label = layerName(props, child);
              return <button key={child} type="button" aria-pressed={active} disabled={busy} title={label}
                style={{ paddingInlineStart: 6 + Math.min(4, depth) * 12 }}
                onClick={() => togglePart(id, child)}>
                <DesignThumbnail id={child} observe={observe} fallback={<Layers size={12} />} />
                <span className="design-option-name">{label}</span>
                {active && (open ? <Check size={15} /> : <X size={13} />)}
              </button>;
            })}
          </div>}
        </div>;
      })}
    </div>
    <Button variant="primary" className="design-mix-submit" icon={<Sparkles size={16} />} disabled={!canMix}
      loading={busy} onClick={submit}>{t('feature.design.review.createMix')}</Button>
  </div>;
}

export function DesignRefinement(props: PreviewProps & RequestProps & {
  target: string;
  base?: string;
  group?: DesignAlternatives;
  onChange(id: string): void;
}) {
  const { context, target, base, group, onChange, onSend, busy, translate: t } = props;
  const { list, observe } = useOptionPreviews(props, !!group);
  const [text, setText] = useState('');
  const instruction = text.trim();

  function submit(variants: boolean) {
    const lines = [];
    if (variants && base) {
      lines.push(reviewMention(context, base) + ' ' + t('feature.design.review.variantsRequest'));
      if (base !== target) lines.push(t('feature.design.review.localVariants') + ' ' + reviewMention(context, target));
    } else {
      lines.push(reviewMention(context, target) + ' ' + t('feature.design.review.refineRequest'));
    }
    if (instruction) lines.push(instruction);
    onSend(lines.join('\n'));
  }

  return <div className="design-option-refine" ref={list}>
    {base && group && <BoardPicker options={props} title={t('feature.design.review.refineBoard')} observe={observe}
      base={base} onChange={onChange} />}
    {(!group || target !== base) && <span className="design-option-name">{layerName(props, target)}</span>}
    <textarea autoFocus rows={3} maxLength={2000} value={text} disabled={busy} onChange={(event) => setText(event.target.value)}
      aria-label={t('feature.design.review.instruction')} placeholder={t('feature.design.review.instruction')}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.key !== 'Enter' || event.shiftKey) return;
        event.preventDefault();
        if (instruction) submit(false);
      }} />
    <div className="design-refine-actions">
      {base && <Button size="small" icon={<Sparkles size={14} />} disabled={busy} onClick={() => submit(true)}>
        {t('feature.design.review.variants')}
      </Button>}
      <Button size="small" variant="primary" disabled={!instruction || busy} onClick={() => submit(false)}>
        {t('feature.design.review.apply')}
      </Button>
    </div>
  </div>;
}
