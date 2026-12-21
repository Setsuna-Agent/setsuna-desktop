import type { RuntimeEditorContext } from '@setsuna-desktop/contracts';
import { designSelectionMentionText, parseDesignSelectionMentions, type DesignSelectionReference } from '@setsuna-desktop/feature-design/contracts/design-selection-mention';
import type { DesignChatBinding, DesignRefinementInputProps } from '../../../composition/design/DesignFeatureBoundary.js';
import { Frame, Layers } from 'lucide-react';
import { createContext, Fragment, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { ChatComposerSendOptions } from '../composer/chatComposerSendOptions.js';
import type { ChatComposerReferenceSlot } from '../composer/chatComposerSlots.js';
import { applyComposerRange, composerRange } from '../composer/editor/composerDocument.js';
import type { ComposerEditor, ComposerSlot } from '../composer/editor/types.js';
import { ChatInlineReference } from '../references/ChatInlineReference.js';
import { ChatDesignReferenceText } from './ChatDesignReference.js';

const DesignSelections = createContext<Partial<Pick<DesignChatBinding, 'documentId' | 'subscribePicks' | 'subscribeFeedback' | 'reveal'>> | null>(null);
export const DesignSelectionProvider = DesignSelections.Provider;

export function useDesignFeedbackSend(
  getOptions: () => ChatComposerSendOptions | undefined,
  send: ((input: string, options: ChatComposerSendOptions) => Promise<boolean>) | undefined,
  render: (props: DesignRefinementInputProps, defaults: ChatComposerSendOptions) => ReactNode,
) {
  const subscribe = useContext(DesignSelections)?.subscribeFeedback;
  useLayoutEffect(() => {
    if (send) return subscribe?.((input, refinement) => {
      const defaults = getOptions();
      if (!defaults) return Promise.resolve(false);
      // Canvas actions start their own conversation. Only the inline editor can override the composer's choices.
      return send(input, {
        ...defaults, ...refinement?.options,
        newThread: true, editorContext: refinement?.editorContext,
      });
    }, (props) => {
      const defaults = getOptions();
      return defaults ? render(props, defaults) : null;
    });
  }, [getOptions, send, subscribe, render]);
}

function DesignSelectionLabel({ reference }: { reference: DesignSelectionReference }) {
  const design = useContext(DesignSelections);
  const reveal = (design?.documentId ? design.documentId === reference.documentId : reference.ref) ? design?.reveal : undefined;
  const Icon = reference.ids.length === 1 && reference.boards.includes(reference.ids[0]) ? Frame : Layers;
  return <ChatInlineReference className="chat-design-selection" icon={<Icon size={14} />} label={reference.label} title={reference.label}
    onActivate={reveal && (() => reveal(reference))} />;
}

// 「改一改」的选区随消息保存，独立渲染以保留正文及其中的引用位置。
export function DesignEditorReference({ context }: { context?: RuntimeEditorContext }) {
  return context ? <><DesignSelectionText content={context.reference} />{' '}</> : null;
}

export function designSelectionSlot(reference: DesignSelectionReference, value = designSelectionMentionText(reference)): ChatComposerReferenceSlot {
  return { type: 'tag', key: `design-selection:${crypto.randomUUID()}`,
    composerReference: { type: 'design-selection', value }, props: { label: <DesignSelectionLabel reference={reference} />, value } };
}

export function useDesignSelectionInsertion(getEditor: () => ComposerEditor | null, disabled: boolean) {
  const subscribe = useContext(DesignSelections)?.subscribePicks;
  const trailingPick = useRef<string>();
  useLayoutEffect(() => {
    if (!subscribe || disabled) return;
    return subscribe((intent) => {
      const editor = getEditor();
      const element = editor?.inputElement;
      if (!editor || !element) return;
      const caret = element.ownerDocument.activeElement === element ? composerRange(element) : undefined;
      return (reference) => {
        if (getEditor() !== editor) return;
        if (!reference) {
          editor.setTrailingTag(null, (tail) => tail.key === trailingPick.current);
          trailingPick.current = undefined;
          return;
        }
        const mention = designSelectionMentionText(reference);
        const slot = designSelectionSlot(reference, mention);
        const insertion: ComposerSlot[] = [slot, { type: 'text', value: ' ' }];
        if (intent === 'append') {
          // An explicit addition commits the current pick, even if the same layer is already in the draft.
          trailingPick.current = undefined;
          const { value } = editor.getValue();
          if (value.includes(mention)) {
            editor.focus({ cursor: 'end', preventScroll: true });
            return;
          }
          if (/\S$/u.test(value)) insertion.unshift({ type: 'text', value: ' ' });
          editor.insert(insertion, 'end');
          return;
        }
        if (caret && intent !== 'toggle') {
          editor.focus({ preventScroll: true });
          if (element.contains(caret.commonAncestorContainer)) applyComposerRange(caret);
          editor.insert(insertion);
          return;
        }
        editor.setTrailingTag(slot, (tail) => tail.key === trailingPick.current);
        trailingPick.current = slot.key;
      };
    });
  }, [disabled, getEditor, subscribe]);
}

export function DesignSelectionText({ content }: { content: string }) {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const { reference, start, end } of parseDesignSelectionMentions(content)) {
    parts.push(<ChatDesignReferenceText key={offset} content={content.slice(offset, start)} />);
    parts.push(<DesignSelectionLabel key={`pick:${start}`} reference={reference} />);
    offset = end;
  }
  return <Fragment>{parts}<ChatDesignReferenceText content={content.slice(offset)} /></Fragment>;
}
