import { Hash, MessageSquare, Scan, StickyNote, Trash2 } from 'lucide-react';
import { useContext, useRef } from 'react';
import { IconButton } from '@setsuna-desktop/renderer-ui';
import { designAnnotationDefaults, designAnnotationLeaderMode, designAnnotationLimits, type DesignAnnotation,
  type DesignAnnotationStyle } from '../../contracts/design-annotations.js';
import { DesignSidePanel } from '../canvas/DesignSidePanels.js';
import { DesignUiHostContext } from '../context/design-ui-host.js';
import type { DesignScene } from '../design-layout.js';
import { InspectorSection, NumberField } from '../inspector/DesignInspectorFields.js';
import { AnnotationColorField, annotationField, AnnotationHighlightFields, AnnotationLeaderFields, AnnotationNoteFields,
  AnnotationPalette, AnnotationPointFields, AnnotationSelect, type AnnotationFieldEdits } from './DesignAnnotationFields.js';
import { designAnnotationColor, designNoteLeaderColor } from './design-annotation-appearance.js';
import { defaultDesignAnnotationTarget, designAnnotationSize } from './design-annotation-placement.js';
import type { DesignNoteTextFieldState } from './design-note-text.js';

export function DesignAnnotationInspector({ annotation, scene, noteText, scheme, onClose, onDelete, ...edits }: AnnotationFieldEdits & Readonly<{
  annotation: DesignAnnotation;
  scene: DesignScene;
  noteText: DesignNoteTextFieldState;
  scheme: 'light' | 'dark';
  onClose(): void;
  onDelete(): void;
}>) {
  const { disabled, onSave, translate: t } = edits;
  const scroll = useRef<HTMLDivElement>(null);
  const ScrollOverlay = useContext(DesignUiHostContext)?.ScrollOverlay;
  const { kind } = annotation;
  const iconKind = kind === 'note' && annotation.target ? 'callout' : kind;
  const Icon = { note: StickyNote, callout: MessageSquare, number: Hash, highlight: Scan }[iconKind];
  const name = t(`feature.design.tool.${iconKind}`);
  const size = kind !== 'number' ? designAnnotationSize(annotation) : undefined;
  const defaultColor = kind === 'note' && annotation.style === 'outline' ? designNoteLeaderColor(scheme) : designAnnotationColor(kind, scheme);
  const solid = t(kind === 'number' ? 'feature.design.annotation.circle'
    : kind === 'highlight' ? 'feature.design.annotation.tint' : 'feature.design.annotation.solid');
  const formats: readonly { value: DesignAnnotationStyle; label: string }[] = [
    { value: 'solid', label: solid },
    { value: 'outline', label: t('feature.design.annotation.outline') },
    ...(kind === 'number' ? [{ value: 'square' as const, label: t('feature.design.annotation.square') }] : []),
  ];

  return <DesignSidePanel side="inspector" label={t('feature.design.properties')} resizeLabel={t('feature.design.resizeProperties')}
    title={<div className="design-inspector__identity"><span className="design-inspector__kind"><Icon size={14} /></span>{name}</div>}
    collapse={{ label: t('feature.design.collapseProperties'), onClick: onClose }}
    actions={<IconButton size="small" label={t('feature.design.annotation.delete')} disabled={disabled} onClick={onDelete}>
      <Trash2 size={14} />
    </IconButton>}>
    <div className="design-panel-scroll" ref={scroll} data-scroll-overlay={Boolean(ScrollOverlay) || undefined}>
      <div className="design-inspector">
        {kind === 'note' ? <AnnotationNoteFields annotation={annotation} noteText={noteText} scheme={scheme} edits={edits} /> : null}
        <InspectorSection title={t('feature.design.appearance')}>
          {kind === 'note' && size ? <AnnotationSelect label={t('feature.design.annotation.type')} disabled={disabled}
            value={annotation.target ? 'callout' : 'note'} options={[
              { value: 'note', label: t('feature.design.tool.note') },
              { value: 'callout', label: t('feature.design.tool.callout') },
            ]} onChange={(type) => {
              const mode = designAnnotationLeaderMode(annotation.leader);
              void onSave(type === 'callout' ? { target: defaultDesignAnnotationTarget(annotation.anchor, size, scene, mode), leader: { mode } } : { target: null });
            }} /> : null}
          <AnnotationSelect label={t('feature.design.annotation.format')} value={annotation.style ?? 'solid'} disabled={disabled}
            options={formats} onChange={(style) => { void onSave({ style }); }} />
          <AnnotationPalette annotation={annotation} defaultColor={defaultColor} edits={edits} />
          <AnnotationColorField label={t('feature.design.color')} value={annotation.color ?? defaultColor}
            edits={edits} patch={(color) => ({ color })} />
          {kind === 'number' ? <div className="design-inspector__pair">
            <NumberField label={t('feature.design.annotation.index')} value={annotation.number} integer min={1} max={Number.MAX_SAFE_INTEGER}
              readOnly={disabled} {...annotationField(edits, (number: number) => ({ number }))} />
            <NumberField label={t('feature.design.annotation.diameter')} value={annotation.diameter ?? designAnnotationDefaults.diameter}
              readOnly={disabled} {...designAnnotationLimits.diameter} {...annotationField(edits, (diameter: number) => ({ diameter }))} />
          </div> : null}
          {kind === 'highlight' ? <AnnotationHighlightFields annotation={annotation} edits={edits} /> : null}
        </InspectorSection>
        {kind === 'note' && annotation.target ? <AnnotationLeaderFields annotation={annotation} target={annotation.target} scheme={scheme} edits={edits} /> : null}
        <InspectorSection title={t('feature.design.transform')}>
          <AnnotationPointFields edits={edits} point={annotation.anchor} patch={(anchor) => ({ anchor })} />
          {size ? <div className="design-inspector__pair">
            <NumberField label={t('feature.design.width')} value={size.width} min={1} readOnly={disabled}
              {...annotationField(edits, (width: number) => ({ size: { ...size, width } }))} />
            <NumberField label={t('feature.design.height')} value={size.height} min={1} readOnly={disabled}
              {...annotationField(edits, (height: number) => ({ size: { ...size, height } }))} />
          </div> : null}
        </InspectorSection>
      </div>
    </div>
    {ScrollOverlay ? <ScrollOverlay scrollRef={scroll} /> : null}
  </DesignSidePanel>;
}
