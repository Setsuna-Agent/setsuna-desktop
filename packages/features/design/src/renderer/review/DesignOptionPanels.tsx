import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Check, ChevronRight, Frame, Layers, Layers2, LayoutDashboard, Palette, Sparkles, Type, X } from 'lucide-react';
import { Button, CloseIcon, IconButton } from '@setsuna-desktop/renderer-ui';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { DesignAlternatives, DesignDocument } from '../../contracts/document.js';
import { DesignThumbnail, useDesignThumbnails } from '../canvas/DesignThumbnail.js';
import type { LoadDesignImage } from '../design-images.js';
import { DesignMixLayerPicker } from './DesignMixLayerPicker.js';
import { reviewLayerName, reviewMention, selectionLabel, type DesignRefinementInputProps, type ReviewContext } from './design-review.js';
import './design-options.css';
import './design-mix.css';

type PanelProps = { context: ReviewContext; translate: RendererTranslate };
type RequestProps = PanelProps & { onSend: ReviewContext['send']; busy: boolean };
type PreviewProps = PanelProps & { projected: DesignDocument; loadImage: LoadDesignImage };
type OptionsProps = PreviewProps & { group: DesignAlternatives };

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
      const name = reviewLayerName(props.context.document.nodes[id], t);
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
const revealOption = { block: 'nearest', inline: 'nearest', container: 'nearest' } as const;

function BoardPicker({ options, title, base, onChange, observe, compact }: {
  options: PanelProps & { group?: DesignAlternatives; busy: boolean };
  title: string;
  base: string;
  compact?: boolean;
  onChange(id: string): void;
  observe: ReturnType<typeof useOptionPreviews>['observe'];
}) {
  const name = useId();
  const { context, group, busy } = options;
  const selectedOption = useRef<HTMLLabelElement>(null);
  useLayoutEffect(() => {
    if (compact) selectedOption.current?.scrollIntoView?.(revealOption);
  }, [base, compact]);
  if (!group) return null;
  return <div className="design-board-picker" role="radiogroup" aria-label={title}>
    {!compact && <div className="design-board-picker-title">{title}</div>}
    <div className="design-board-picker-list">
      {group.boardIds.map((id) => {
        const label = reviewLayerName(context.document.nodes[id], options.translate);
        const checked = id === base;
        return <label className="design-board-picker-option" key={id} title={label} ref={checked ? selectedOption : undefined}>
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

export function DesignOptionMix(props: OptionsProps & RequestProps & { board: string; onHoverLayer(id: string | undefined): void }) {
  const { context, group, board, translate: t, onSend, busy, onHoverLayer } = props;
  const { list, observe } = useOptionPreviews(props);
  const [base, setBase] = useState(board);
  const [sources, setSources] = useState<Partial<Record<Aspect, string>>>({});
  const [parts, setParts] = useState<{ source: string; id: string }[]>([]);
  const [picking, setPicking] = useState<string>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const choices = group.boardIds.filter((id) => id !== base);
  const source = picking && choices.includes(picking) ? picking : undefined;
  useLayoutEffect(() => {
    if (source || !trigger.current) return;
    trigger.current.focus({ preventScroll: true });
    trigger.current = null;
  }, [source]);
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
      trigger.current = null;
      setPicking(undefined);
    }} />
    {source && <DesignMixLayerPicker key={source} source={source} context={context} translate={t} observe={observe} busy={busy}
      selected={new Set(layers.filter((part) => part.source === source).map((part) => part.id))}
      onBack={() => setPicking(undefined)} onToggle={(id) => togglePart(source, id)} onHoverLayer={onHoverLayer} />}
    <div className="design-mix-sources" hidden={!!source}>
      {choices.map((id) => {
        const node = context.document.nodes[id];
        const name = reviewLayerName(node, t);
        const picked = layers.filter((part) => part.source === id);
        return <div key={id} role="group" aria-label={name} className="design-mix-source">
          <div className="design-mix-source-heading">
            <span className="design-option-name" title={name}>{name}</span>
            {node.kind === 'frame' && node.childIds.some((child) => context.scene[child]?.visible) &&
              <button type="button" className="design-mix-disclosure" disabled={busy}
                onClick={(event) => { trigger.current = event.currentTarget; setPicking(id); }}>
                {t('feature.design.review.pickPart')}<ChevronRight size={14} />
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
          {picked.length > 0 && <div className="design-mix-parts">
            {picked.map(({ id: child }) => {
              const label = reviewLayerName(context.document.nodes[child], t);
              return <button key={child} type="button" aria-pressed="true" disabled={busy} title={label}
                onClick={() => togglePart(id, child)}>
                <DesignThumbnail id={child} observe={observe} fallback={<Layers size={12} />} />
                <span className="design-option-name">{label}</span>
                <X size={13} />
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
  targets: readonly string[];
  base?: string;
  group?: DesignAlternatives;
  onChange(id: string): void;
  onClose(): void;
}) {
  const { context, targets, base, group, onChange, onSend, onClose, busy, translate: t } = props;
  const { list, observe } = useOptionPreviews(props, !!group);
  const names = targets.map((id) => reviewLayerName(context.document.nodes[id], t));
  const input: DesignRefinementInputProps = {
    busy, allowVariants: !!base, onCancel: onClose,
    onSubmit({ content, ...options }, variants) {
      // The board picker can change the target while the same editor keeps its draft.
      const reference = reviewMention(context, targets, variants ? base : undefined);
      const text = variants && !content.trim() ? t('feature.design.review.variants') : content;
      return onSend(text, { targets, options, editorContext: variants ? { reference, variantCount: 2 } : { reference } });
    },
  };
  const editor = context.renderRefinement?.(input);
  return <div className={editor ? 'design-option-refine design-option-refine--chat' : 'design-option-refine'}
    ref={list} role="dialog" aria-label={t('feature.design.review.refine')}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && event.currentTarget.contains(event.target as Node)) {
        event.preventDefault();
        onClose();
      }
    }}>
    <div className="design-refine-heading">
      <Sparkles size={15} aria-hidden="true" />
      <span className="design-option-name" title={names.join('\n')}>{selectionLabel(names[0], names.length)}</span>
      <IconButton size="small" label={t('feature.design.review.close')} onClick={onClose}><CloseIcon size={15} /></IconButton>
    </div>
    {base && group && <BoardPicker compact options={props} title={t('feature.design.review.refineBoard')} observe={observe}
      base={base} onChange={onChange} />}
    {editor ?? <RefinementTextInput {...input} translate={t} />}
  </div>;
}

function RefinementTextInput({ busy, allowVariants, onSubmit, translate: t }: DesignRefinementInputProps & { translate: RendererTranslate }) {
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
  const instruction = text.trim();
  const apply = t('feature.design.review.apply');
  const variations = t('feature.design.review.variants');
  const submit = (variants: boolean) => void onSubmit({ content: text }, variants);
  return <>
    <textarea ref={field} rows={2} maxLength={2000} value={text} disabled={busy} onChange={(event) => setText(event.target.value)}
      aria-label={t('feature.design.review.instruction')} placeholder={t('feature.design.review.instruction')}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.key !== 'Enter' || event.shiftKey) return;
        event.preventDefault();
        if (instruction) submit(false);
      }} />
    <div className="design-refine-actions">
      {allowVariants && <Button size="small" variant="ghost" icon={<Layers2 size={15} />} disabled={busy}
        title={variations} aria-label={variations} onClick={() => submit(true)}>
        <span>{variations}</span>
      </Button>}
      <Button size="small" variant="primary" aria-label={apply} title={apply} disabled={!instruction || busy} onClick={() => submit(false)}>
        <ArrowUp size={18} strokeWidth={2.5} />
      </Button>
    </div>
  </>;
}
