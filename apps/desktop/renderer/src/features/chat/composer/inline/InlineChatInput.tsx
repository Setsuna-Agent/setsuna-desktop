import { Button, IconButton } from '@setsuna-desktop/renderer-ui';
import { Paperclip } from 'lucide-react';
import { useI18n } from '../../../../shared/i18n/I18nProvider.js';
import { ChatPromptInput } from '../editor/ChatPromptInput.js';
import { useChatScreenshotTarget } from '../editor/chatScreenshotTarget.js';
import { ChatAttachmentTray } from '../ChatAttachmentTray.js';
import { ChatComposerOverlays } from '../ChatComposerOverlays.js';
import type { ReactNode } from 'react';
import { useInlineChatInput, type InlineChatInputOptions } from './useInlineChatInput.js';

type InlineChatInputProps = InlineChatInputOptions & {
  label: string;
  submitLabel: string;
  placeholder?: string;
  heading?: ReactNode;
  renderActions?(actions: {
    disabled: boolean;
    canSubmit: boolean;
    submit: ReturnType<typeof useInlineChatInput>['submit'];
  }): ReactNode;
  cancelOnEscape?: boolean;
  threadId: string | null;
  onCancel(): void;
};

export function InlineChatInput(props: InlineChatInputProps) {
  const { t } = useI18n();
  const editor = useInlineChatInput(props);
  const { commands, attachments, locked } = editor;
  const disabled = locked || attachments.busy;
  const canSubmit = !disabled && Boolean(editor.draft.trim() || attachments.sendableAttachments.length);
  const screenshotTarget = useChatScreenshotTarget('inline', locked || attachments.atLimit ? undefined : attachments.captureScreenshot);
  return (
    <div className="chat-user-edit" {...screenshotTarget} {...editor.clipboard}>
      {props.heading}
      <input className="chat-sender__file-input" ref={editor.fileInputRef} type="file" multiple tabIndex={-1} aria-hidden="true"
        disabled={locked || attachments.atLimit}
        onChange={(event) => { editor.addFiles(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ''; }} />
      <ChatComposerOverlays
        anchor="caret"
        editorRef={editor.editorRef}
        mentionMenu={{ activeIndex: commands.activeMentionIndex, items: commands.mentionItems, hasProject: Boolean(props.activeProject),
          loadError: commands.loadError, loading: commands.loading, open: !locked && commands.mentionMenuOpen,
          onHover: commands.setActiveMentionIndex, onSelect: editor.selectMention }}
        slashMenu={{ activeIndex: commands.activeSlashIndex, items: editor.slashEntries, open: !locked && commands.slashMenuOpen,
          onHover: commands.setActiveSlashIndex, onSelect: editor.selectSlash }}
      />
      <ChatPromptInput ref={editor.editorRef} value={editor.draft} slotConfig={editor.initialSlots} disabled={locked}
        autoSize={{ minRows: 2, maxRows: 8 }} allowEmptySubmit={Boolean(attachments.sendableAttachments.length)}
        aria-label={props.label} placeholder={props.placeholder} onChange={editor.onChange} onSubmit={() => void editor.submit()}
        onEscape={props.cancelOnEscape ? props.onCancel : undefined}
        onFocus={commands.handleComposerFocus} onBlur={commands.handleComposerBlur}
        onKeyDown={editor.onKeyDown} onKeyUp={commands.updateCursorOffset}
        onPasteFile={(files) => editor.addFiles(Array.from(files))}
        header={<ChatAttachmentTray disabled={locked} items={attachments.items} onRemove={attachments.remove} threadId={props.threadId} />}
        footer={() => (
          <div className="chat-user-edit__footer">
            <IconButton label={t('chat.composer.uploadAttachment')} disabled={locked || attachments.atLimit} onClick={() => editor.fileInputRef.current?.click()}>
              <Paperclip size={16} />
            </IconButton>
            {props.renderActions?.({ disabled, canSubmit, submit: editor.submit }) ?? <span className="chat-user-edit__actions">
              <Button variant="ghost" disabled={locked} onClick={props.onCancel}>{t('common.cancel')}</Button>
              <Button variant="primary" type="submit" disabled={!canSubmit} onClick={() => void editor.submit()}>
                {props.submitting ? t('chat.message.sending') : props.submitLabel}
              </Button>
            </span>}
          </div>
        )}
      />
    </div>
  );
}
