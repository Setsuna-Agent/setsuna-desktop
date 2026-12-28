// Prompt surface adapted from beUI (MIT): https://beui.dev/components/agents/prompt-input
import { Button } from '@setsuna-desktop/renderer-ui';
import { createPortal } from 'react-dom';
import { forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { useI18n } from '../../../../shared/i18n/I18nProvider.js';
import { applyComposerRange, composerFragment, composerRange, composerRangeAtTextOffset, ensureComposerCaretLine, extendCommandRange, hasEmptyComposerBreak, readComposerDocument, slotText } from './composerDocument.js';
import { ChatSubmitIcon } from './ChatSubmitIcon.js';
import { useComposerCaretScroll } from './useComposerCaretScroll.js';
import type { ComposerEditor, ComposerSlot } from './types.js';

type Props = Omit<HTMLAttributes<HTMLDivElement>, 'onChange' | 'onSubmit'> & {
  value?: string; slotConfig?: ComposerSlot[]; disabled?: boolean; loading?: boolean; placeholder?: string;
  suggestion?: string;
  allowEmptySubmit?: boolean;
  autoSize?: { minRows: number; maxRows: number };
  submitOn?: 'enter' | 'mod-enter';
  layout?: 'stacked' | 'inline'; leadingAction?: ReactNode;
  header?: ReactNode; footer?: (actions: ReactNode) => ReactNode;
  onChange?(value: string, event?: unknown, slots?: ComposerSlot[]): void;
  onPasteFile?(files: FileList): void;
  onSubmit?(value: string): unknown;
  onCancel?(): void;
  onEscape?(): void;
};
type TagPortal = { element: HTMLElement; slot: Extract<ComposerSlot, { type: 'tag' }> };

export const ChatPromptInput = forwardRef<ComposerEditor, Props>(function ChatPromptInput({
  value = '', slotConfig, disabled, loading, placeholder, suggestion, allowEmptySubmit = false,
  'aria-label': ariaLabel, autoSize = { minRows: 2, maxRows: 6 }, submitOn = 'enter',
  layout = 'stacked', leadingAction, header, footer,
  onChange, onSubmit, onCancel, onEscape, onPasteFile, onKeyDown, ...props
}, ref) {
  const { t } = useI18n();
  const elementRef = useRef<HTMLDivElement | null>(null);
  const revealCaret = useComposerCaretScroll(elementRef);
  const references = useRef(new Map<string, ComposerSlot>());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initial = useRef(slotConfig ?? [{ type: 'text' as const, value }]);
  const [portals, setPortals] = useState<TagPortal[]>([]);
  const [empty, setEmpty] = useState(!value.trim());
  const initialized = useRef(false);
  const portalTargets = useRef(new WeakSet<HTMLElement>());
  const composing = useRef(false);
  const inserting = useRef(false);

  const synchronize = useCallback((source: 'initial' | 'edit' = 'edit') => {
    const element = elementRef.current;
    if (!element) return;
    if (!composing.current) ensureComposerCaretLine(element);
    const slots = readComposerDocument(element, references.current);
    const text = slots.map(slotText).join('');
    setEmpty(!text.trim());
    const targets = [...element.querySelectorAll<HTMLElement>('[data-slot-key]')].flatMap((target): TagPortal[] => {
      const slot = references.current.get(target.dataset.slotKey ?? '');
      return slot?.type === 'tag' ? [{ element: target, slot }] : [];
    });
    // Clear each new DOM label once, outside React's replayable state updater.
    for (const target of targets) {
      if (!portalTargets.current.has(target.element)) {
        target.element.replaceChildren();
        portalTargets.current.add(target.element);
      }
    }
    setPortals((current) => {
      if (current.length === targets.length && current.every((item, index) => item.element === targets[index].element)) return current;
      return targets;
    });
    // The starter can remount the editor while the first send is claiming its thread.
    // Hydrating the existing draft must not write it back into the session as an edit.
    if (source === 'edit') onChangeRef.current?.(text, undefined, slots);
  }, []);

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element || initialized.current) return;
    initialized.current = true;
    element.append(composerFragment(element.ownerDocument, initial.current, references.current));
    synchronize('initial');
  }, [synchronize]);

  const insert = useCallback<ComposerEditor['insert']>((slots, position = 'cursor', replaceCharacters, preventScroll = true) => {
    const element = elementRef.current;
    if (!element) return;
    if (hasEmptyComposerBreak(element)) element.replaceChildren();
    const range = composerRange(element, position);
    if (replaceCharacters) extendCommandRange(range, element, replaceCharacters);
    const suffix = range.cloneRange();
    suffix.selectNodeContents(element);
    suffix.setStart(range.endContainer, range.endOffset);
    const suffixLength = suffix.toString().length;
    element.focus({ preventScroll });
    applyComposerRange(range);
    const fragment = composerFragment(element.ownerDocument, slots, references.current);
    // Use the browser editing transaction so normal undo/redo includes inserted tags.
    const wrapper = element.ownerDocument.createElement('div');
    wrapper.append(fragment);
    let edited = false;
    // Native input fires inside execCommand. Mount reference labels only after
    // the insertion caret is settled, so their text cannot invalidate its offset.
    inserting.current = true;
    try {
      edited = element.ownerDocument.execCommand?.('insertHTML', false, wrapper.innerHTML) ?? false;
    } finally {
      inserting.current = false;
    }
    if (!edited) {
      const content = element.ownerDocument.createDocumentFragment();
      content.append(...wrapper.childNodes);
      range.deleteContents(); range.insertNode(content);
    }
    // insertHTML can leave Chromium's caret before a trailing newline. Locate the
    // actual insertion end from the preserved suffix, including normalized CRLF.
    applyComposerRange(composerRangeAtTextOffset(element, (element.textContent?.length ?? 0) - suffixLength));
    synchronize();
    revealCaret();
  }, [revealCaret, synchronize]);

  useImperativeHandle(ref, () => ({
    get inputElement() { return elementRef.current; },
    getValue() {
      const slots = elementRef.current ? readComposerDocument(elementRef.current, references.current) : [];
      return { value: slots.map(slotText).join(''), slotConfig: slots };
    },
    focus(options) {
      const element = elementRef.current;
      if (!element) return;
      element.focus({ preventScroll: options?.preventScroll });
      if (!options?.cursor) return;
      const range = composerRange(element, options.cursor === 'start' ? 'start' : 'end');
      if (options.cursor === 'all') range.selectNodeContents(element);
      applyComposerRange(range);
    },
    setTrailingTag(slot, replace) {
      const element = elementRef.current;
      if (!element) return;
      if (hasEmptyComposerBreak(element)) element.replaceChildren();
      const slots = readComposerDocument(element, references.current);
      // The reader merges adjacent text nodes, so at most one trailing slot holds separator whitespace.
      const last = slots.at(-1);
      const tail = last?.type === 'text' && !last.value?.trim() ? slots.at(-2) : last;
      const target = tail?.type === 'tag' && replace(tail)
        ? [...element.querySelectorAll<HTMLElement>('[data-slot-key]')].find((tag) => tag.dataset.slotKey === tail.key)
        : undefined;
      if (!slot) {
        if (target) {
          target.remove();
          if (slots.every((item) => item === tail || (item.type === 'text' && !item.value?.trim()))) element.replaceChildren();
          synchronize();
        }
        return;
      }
      const fragment = composerFragment(element.ownerDocument, [slot], references.current);
      if (target) target.replaceWith(fragment);
      else {
        if (last && !/\s$/u.test(slotText(last))) fragment.prepend(' ');
        fragment.append(' ');
        composerRange(element, 'end').insertNode(fragment);
      }
      synchronize();
    },
    clear() {
      const element = elementRef.current;
      if (!element) return;
      const focused = element.ownerDocument.activeElement === element;
      element.replaceChildren();
      if (focused) applyComposerRange(composerRange(element, 'end'));
      synchronize();
    },
    insert,
  }), [insert, synchronize]);

  const visibleSuggestion = !disabled && !loading && empty && !value ? suggestion : undefined;
  const actions = <Button className="chat-prompt__submit" variant="primary" disabled={disabled || (!loading && empty && !allowEmptySubmit)} aria-label={loading ? t('chat.composer.stop') : t('chat.composer.send')}
    onClick={() => loading ? onCancel?.() : onSubmit?.(elementRef.current ? readComposerDocument(elementRef.current, references.current).map(slotText).join('') : value)}>
    <ChatSubmitIcon action={loading ? 'stop' : 'send'} />
  </Button>;
  // Handle Escape on bubble so an open command menu gets to dismiss itself first.
  const handleEscape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || disabled || composing.current
      || event.nativeEvent.isComposing || event.keyCode === 229 || !event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) onEscape?.();
  };
  return <div className={`chat-prompt ${layout === 'inline' ? 'chat-prompt--inline' : ''}`} data-disabled={disabled || undefined}
    onKeyDown={onEscape ? handleEscape : undefined}>
    {header}
    {leadingAction ? <div className="chat-prompt__leading-action">{leadingAction}</div> : null}
    {/* Keep the editor focusable during the temporary contentEditable lock used for sending. */}
    <div {...props} ref={elementRef} className="chat-prompt__input" contentEditable={!disabled} suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={ariaLabel ?? placeholder} aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      data-placeholder={visibleSuggestion ?? placeholder} aria-placeholder={visibleSuggestion}
      data-empty={empty || undefined} style={{ '--prompt-min-rows': autoSize.minRows, '--prompt-max-rows': autoSize.maxRows } as CSSProperties}
      onInput={() => { if (!inserting.current) synchronize(); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; synchronize(); }}
      onPaste={(event) => {
        if (event.defaultPrevented) return;
        if (disabled) { event.preventDefault(); return; }
        if (event.clipboardData.files.length) { event.preventDefault(); onPasteFile?.(event.clipboardData.files); return; }
        event.preventDefault();
        insert([{ type: 'text', value: event.clipboardData.getData('text/plain') }]);
      }}
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-slot-key] button')) return;
        if (disabled || composing.current || event.nativeEvent.isComposing) return;
        onKeyDown?.(event);
        if (event.defaultPrevented || composing.current || event.nativeEvent.isComposing) return;
        if (visibleSuggestion && event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
          && !event.repeat && !readComposerDocument(event.currentTarget, references.current).length) {
          event.preventDefault();
          insert([{ type: 'text', value: visibleSuggestion }], 'end');
          return;
        }
        if (event.key !== 'Enter') return;
        if (event.shiftKey || (submitOn === 'mod-enter' && !event.altKey && !event.ctrlKey && !event.metaKey)) { event.preventDefault(); insert([{ type: 'text', value: '\n' }]); return; }
        if (event.altKey || (submitOn === 'enter' && (event.ctrlKey || event.metaKey))) return;
        event.preventDefault();
        if (!disabled && !loading && (!empty || allowEmptySubmit)) onSubmit?.(readComposerDocument(event.currentTarget, references.current).map(slotText).join(''));
      }} />
    {portals.map(({ element, slot }) => createPortal(slot.props.label ?? slot.props.value, element, slot.key))}
    <div className="chat-prompt__footer">{footer ? footer(actions) : actions}</div>
  </div>;
});
