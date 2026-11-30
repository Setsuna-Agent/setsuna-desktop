import { useEffect, useId, useRef } from 'react';
import { AlignCenter, AlignLeft, AlignRight } from 'lucide-react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { ColorPickerSwatch, IconButton, SelectField, TextArea, useToast } from '@setsuna-desktop/renderer-ui';
import { designAnnotationAlignments, designAnnotationDefaults, designAnnotationLeaderEnds, designAnnotationLeaderMode, designAnnotationLeaderModes,
  designAnnotationLeaderRoutes, designAnnotationLimits, designAnnotationLineStyles,
  type DesignAnnotation, type DesignAnnotationAnchor, type DesignAnnotationLine, type DesignAnnotationUpdate } from '../../contracts/design-annotations.js';
import { designFontWeights } from '../../contracts/design-fonts.js';
import { InspectorSection, NumberField } from '../inspector/DesignInspectorFields.js';
import { ColorField } from '../inspector/DesignPaintField.js';
import { useDesignTextSubmission } from '../text/use-design-text-submission.js';
import { designAnnotationColorPresets, designNoteInk, designNoteLeaderColor } from './design-annotation-appearance.js';
import { designNoteTextChange, type DesignNoteTextFieldState } from './design-note-text.js';

export type AnnotationFieldEdits = Readonly<{
  disabled: boolean;
  onSave(patch: DesignAnnotationUpdate): Promise<boolean>;
  onPreview(patch: DesignAnnotationUpdate | undefined, owner: string): void;
  translate: RendererTranslate;
}>;

type Note = Extract<DesignAnnotation, { kind: 'note' }>;
type Highlight = Extract<DesignAnnotation, { kind: 'highlight' }>;
type Scheme = 'light' | 'dark';
type Choice<T extends string> = Readonly<{ value: T; label: string }>;
const alignmentIcons = { left: AlignLeft, center: AlignCenter, right: AlignRight };

export function annotationField<T>(edits: AnnotationFieldEdits, patch: (value: T) => DesignAnnotationUpdate) {
  return {
    onSave: (value: T) => edits.onSave(patch(value)),
    onPreview: (value: T | undefined, owner: string) => edits.onPreview(value === undefined ? undefined : patch(value), owner),
  };
}

export function AnnotationSelect<T extends string>({ label, value, options, disabled, onChange }: Readonly<{
  label: string; value: T; options: readonly Choice<T>[]; disabled: boolean; onChange(value: T): void;
}>) {
  return <label className="design-annotation-inspector__select">
    <span title={label}>{label}</span>
    <SelectField aria-label={label} value={value} disabled={disabled} onValueChange={(id) => {
      const selected = options.find((option) => option.value === id);
      if (selected && selected.value !== value) onChange(selected.value);
    }}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </SelectField>
  </label>;
}

export function AnnotationColorField({ label, value, edits, patch }: Readonly<{
  label: string; value: string; edits: AnnotationFieldEdits; patch(color: string): DesignAnnotationUpdate;
}>) {
  const owner = useId();
  const field = annotationField(edits, patch);
  return <ColorField label={label} value={value} disabled={edits.disabled} onSave={field.onSave}
    onPreview={(color) => field.onPreview(color, owner)} />;
}

export function AnnotationPalette({ annotation, defaultColor, edits }: Readonly<{
  annotation: DesignAnnotation; defaultColor: string; edits: AnnotationFieldEdits;
}>) {
  const { disabled, onSave, translate: t } = edits;
  const soft = annotation.kind === 'note' && annotation.style !== 'outline';
  const colors = [{ color: null, swatch: defaultColor, label: t('feature.design.annotation.defaultColor') },
    ...designAnnotationColorPresets.map(({ name, soft: paper, strong }) => {
      const color = soft ? paper : strong;
      return { color, swatch: color, label: t(`feature.design.annotation.palette.${name}`) };
    })];
  const current = annotation.color?.toUpperCase() ?? null;
  return <div className="design-annotation-inspector__palette" role="group" aria-label={t('feature.design.annotation.palette')}>
    {colors.map(({ color, swatch, label }) => <IconButton key={color ?? 'default'} label={label} size="small" disabled={disabled}
      className="design-annotation-inspector__swatch" aria-pressed={color === current} onClick={() => {
        if (color !== current) void onSave({ color });
      }}>
      <ColorPickerSwatch color={swatch} />
    </IconButton>)}
  </div>;
}

export function AnnotationPointFields({ point, edits, patch, labels = ['X', 'Y'] }: Readonly<{
  point: DesignAnnotationAnchor; edits: AnnotationFieldEdits; patch(point: DesignAnnotationAnchor): DesignAnnotationUpdate;
  labels?: readonly [string, string];
}>) {
  return <div className="design-inspector__pair">
    <NumberField label={labels[0]} prefix="X" value={point.x} readOnly={edits.disabled}
      {...annotationField(edits, (x: number) => patch({ ...point, x }))} />
    <NumberField label={labels[1]} prefix="Y" value={point.y} readOnly={edits.disabled}
      {...annotationField(edits, (y: number) => patch({ ...point, y }))} />
  </div>;
}

function AnnotationNoteTextField({ value, state: { draft, update }, edits }: Readonly<{
  value: string; state: DesignNoteTextFieldState; edits: AnnotationFieldEdits;
}>) {
  const { disabled, onPreview, onSave, translate: t } = edits;
  const toast = useToast();
  const owner = useId();
  const clearPreview = useRef<() => void>();
  useEffect(() => () => clearPreview.current?.(), []);

  function close() {
    update((current) => current === draft ? undefined : current);
    clearPreview.current?.();
  }
  const input = useDesignTextSubmission(async (text, trigger) => {
    if (!draft || disabled) return true;
    const change = designNoteTextChange(text, draft.original, value, trigger, draft.conflictingText);
    if (change === 'conflict') {
      update((current) => current === draft ? { ...draft, conflictingText: value } : current);
      toast.error(t('feature.design.conflict'));
      return false;
    }
    if (change === 'save' && !await onSave({ text })) return false;
    close();
    if (trigger === 'submit') input.ref.current?.blur();
    return true;
  }, (field) => { close(); field.blur(); });

  return <TextArea {...input} rows={3} aria-label={t('feature.design.text')} readOnly={disabled || input.readOnly}
    value={draft?.text ?? value} onChange={(event) => {
      const text = event.currentTarget.value;
      update((current) => ({ original: value, ...current, text }));
      onPreview({ text }, owner);
      clearPreview.current = () => onPreview(undefined, owner);
    }} />;
}

export function AnnotationNoteFields({ annotation, noteText, scheme, edits }: Readonly<{
  annotation: Note; noteText: DesignNoteTextFieldState; scheme: Scheme; edits: AnnotationFieldEdits;
}>) {
  const { disabled, onSave, translate: t } = edits;
  const { fontSize, fontWeight, lineHeight, textAlign } = { ...designAnnotationDefaults.typography, ...annotation.typography };
  const label = t('feature.design.text');
  const weightLabel = t('feature.design.fontWeight');
  return <InspectorSection title={label}>
    <AnnotationNoteTextField value={annotation.text} state={noteText} edits={edits} />
    <div className="design-inspector__pair">
      <NumberField label={t('feature.design.fontSize')} value={fontSize} readOnly={disabled} {...designAnnotationLimits.fontSize}
        {...annotationField(edits, (fontSize: number) => ({ typography: { fontSize } }))} />
      <SelectField aria-label={weightLabel} title={weightLabel} value={String(fontWeight)} disabled={disabled} onValueChange={(id) => {
        const fontWeight = designFontWeights.find((weight) => String(weight) === id);
        if (fontWeight) void onSave({ typography: { fontWeight } });
      }}>
        {designFontWeights.map((weight) => <option key={weight} value={weight}>{t(`feature.design.weight.${weight}`)}</option>)}
      </SelectField>
    </div>
    <div className="design-inspector__pair">
      <NumberField label={t('feature.design.lineHeight')} prefix={t('feature.design.lineHeight')} suffix="×" value={lineHeight}
        readOnly={disabled} {...designAnnotationLimits.lineHeight}
        {...annotationField(edits, (lineHeight: number) => ({ typography: { lineHeight } }))} />
      <div className="design-inspector__segments" role="group" aria-label={t('feature.design.textAlignment')}>
        {designAnnotationAlignments.map((align) => {
          const Icon = alignmentIcons[align];
          return <IconButton key={align} label={t(`feature.design.textAlign.${align}`)} size="small" disabled={disabled}
            aria-pressed={textAlign === align} onClick={() => { if (textAlign !== align) void onSave({ typography: { textAlign: align } }); }}>
            <Icon size={14} />
          </IconButton>;
        })}
      </div>
    </div>
    <AnnotationColorField edits={edits} label={t('feature.design.annotation.textColor')}
      value={annotation.typography?.color ?? designNoteInk(scheme, annotation.style === 'outline' ? undefined : annotation.color)}
      patch={(color) => ({ typography: { color } })} />
  </InspectorSection>;
}

export function AnnotationLeaderFields({ annotation, target, scheme, edits }: Readonly<{
  annotation: Note; target: DesignAnnotationAnchor; scheme: Scheme; edits: AnnotationFieldEdits;
}>) {
  const { disabled, onSave, translate: t } = edits;
  const { end, route, style, width } = { ...designAnnotationDefaults.leader, ...annotation.leader };
  const mode = designAnnotationLeaderMode(annotation.leader);
  return <InspectorSection title={t('feature.design.annotation.leader')}>
    <AnnotationSelect label={t('feature.design.annotation.leaderMode')} value={mode} disabled={disabled}
      options={designAnnotationLeaderModes.map((value) => ({ value, label: t(`feature.design.annotation.leaderMode.${value}`) }))}
      onChange={(mode) => { void onSave({ leader: { mode } }); }} />
    {mode === 'line' ? <>
      <AnnotationSelect label={t('feature.design.annotation.route')} value={route} disabled={disabled}
        options={designAnnotationLeaderRoutes.map((value) => ({ value, label: t(`feature.design.annotation.route.${value}`) }))}
        onChange={(route) => { void onSave({ leader: { route } }); }} />
      <AnnotationLineStyle value={style} edits={edits} onChange={(style) => onSave({ leader: { style } })} />
      <AnnotationSelect label={t('feature.design.annotation.lineEnd')} value={end} disabled={disabled}
        options={designAnnotationLeaderEnds.map((value) => ({ value, label: t(`feature.design.annotation.lineEnd.${value}`) }))}
        onChange={(end) => { void onSave({ leader: { end } }); }} />
      <div className="design-inspector__pair">
        <AnnotationColorField edits={edits} label={t('feature.design.annotation.leaderColor')}
          value={annotation.leader?.color ?? designNoteLeaderColor(scheme, annotation.color)} patch={(color) => ({ leader: { color } })} />
        <NumberField label={t('feature.design.annotation.lineWidth')} value={width} readOnly={disabled} {...designAnnotationLimits.lineWidth}
          {...annotationField(edits, (width: number) => ({ leader: { width } }))} />
      </div>
    </> : null}
    <AnnotationPointFields edits={edits} point={target} patch={(target) => ({ target })}
      labels={[t('feature.design.annotation.targetX'), t('feature.design.annotation.targetY')]} />
  </InspectorSection>;
}

export function AnnotationHighlightFields({ annotation, edits }: Readonly<{ annotation: Highlight; edits: AnnotationFieldEdits }>) {
  const { disabled, onSave, translate: t } = edits;
  const { width, style } = { ...designAnnotationDefaults.highlight, ...annotation.stroke };
  const hasFill = annotation.style !== 'outline';
  const fillOpacity = annotation.fillOpacity ?? designAnnotationDefaults.highlight.fillOpacity;
  const opacityLabel = t('feature.design.opacity');
  return <>
    <AnnotationLineStyle value={style} edits={edits} onChange={(style) => onSave({ stroke: { style } })} />
    <div className={hasFill ? 'design-inspector__pair' : undefined}>
      <NumberField label={t('feature.design.strokeWidth')} value={width} readOnly={disabled} {...designAnnotationLimits.lineWidth}
        {...annotationField(edits, (width: number) => ({ stroke: { width } }))} />
      {hasFill ? <NumberField label={opacityLabel} prefix={opacityLabel} suffix="%" value={fillOpacity * 100} min={0} max={100}
        readOnly={disabled} {...annotationField(edits, (percent: number) => ({ fillOpacity: percent / 100 }))} /> : null}
    </div>
  </>;
}

function AnnotationLineStyle({ value, edits, onChange }: Readonly<{
  value: NonNullable<DesignAnnotationLine['style']>; edits: AnnotationFieldEdits; onChange(value: NonNullable<DesignAnnotationLine['style']>): Promise<boolean>;
}>) {
  const { disabled, translate: t } = edits;
  return <AnnotationSelect label={t('feature.design.annotation.lineStyle')} value={value} disabled={disabled}
    options={designAnnotationLineStyles.map((value) => ({ value, label: t(`feature.design.annotation.lineStyle.${value}`) }))}
    onChange={(value) => { void onChange(value); }} />;
}
