import type { RuntimeMessage } from '@setsuna-desktop/contracts';
import { parseBrowserAnnotationMessage } from '@setsuna-desktop/feature-browser/contracts';
import { Button } from '@setsuna-desktop/renderer-ui';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useI18n } from '../../../../shared/i18n/I18nProvider.js';
import { SkillReferenceText } from '../../skills/SkillReference.js';
import { ChatMessageAttachments } from '../ChatMessageAttachments.js';
import { BrowserAnnotationReference } from '../../mentions/BrowserAnnotationReference.js';
import { DesignEditorReference } from '../../mentions/DesignSelectionReference.js';
import { useUserMessageDisclosure, userMessagePreviewHeight } from './useUserMessageDisclosure.js';

export function UserMessageContent({ message, streaming }: {
  message: RuntimeMessage;
  streaming: boolean;
}) {
  const { attachments } = message;
  const showText = Boolean(message.content || message.editorContext || streaming);
  if (!showText && !attachments?.length) return null;

  const source = message.threadMessage?.from;
  const annotations = source ? null : parseBrowserAnnotationMessage(message.content);
  const content = source ? message.content
    : annotations ? <BrowserAnnotationReference message={annotations} />
      : <SkillReferenceText content={message.content || (streaming ? '...' : '')} skillReferences={message.skillReferences} />;
  return (
    <div className={`chat-user-message-content${annotations ? ' chat-user-message-content--annotations' : ''}`}>
      {attachments?.length ? (
        <ChatMessageAttachments attachments={attachments} />
      ) : null}
      {showText ? (
        <div className="chat-user-message-content__text">
          <UserMessageBody key={message.id} messageId={message.id}>
            <DesignEditorReference context={message.editorContext} />
            {content}
          </UserMessageBody>
        </div>
      ) : null}
    </div>
  );
}

function UserMessageBody({ children, messageId }: { children: ReactNode; messageId: string }) {
  const { t } = useI18n();
  const id = useId();
  const { collapsed, contentRef, handleFocus, showToggle, toggle, viewportRef } = useUserMessageDisclosure(messageId);
  const Icon = collapsed ? ChevronDown : ChevronUp;

  return (
    <>
      <span
        className={`chat-user-message-content__viewport${collapsed && showToggle ? ' is-collapsed' : ''}`}
        id={id}
        ref={viewportRef}
        style={collapsed ? { maxHeight: userMessagePreviewHeight, overflow: 'clip' } : undefined}
        onFocusCapture={handleFocus}
      >
        <span className="chat-user-message-content__body" ref={contentRef}>{children}</span>
      </span>
      {showToggle ? (
        <Button
          variant="ghost"
          size="small"
          className="chat-user-message-content__toggle"
          aria-controls={id}
          aria-expanded={!collapsed}
          onClick={toggle}
        >
          {t(collapsed ? 'chat.message.expand' : 'chat.message.collapse')}
          <Icon size={14} aria-hidden="true" />
        </Button>
      ) : null}
    </>
  );
}
