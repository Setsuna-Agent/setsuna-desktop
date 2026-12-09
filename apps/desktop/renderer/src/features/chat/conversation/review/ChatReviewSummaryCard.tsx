import { Button, Popover } from '@setsuna-desktop/renderer-ui';
import {
  normalizeRuntimeReviewNotice,
  type RuntimeReviewFinding,
  type RuntimeReviewModeNotice,
} from '@setsuna-desktop/contracts';
import { MessageSquare } from 'lucide-react';
import { useRef, useState } from 'react';
import { useI18n } from '../../../../shared/i18n/I18nProvider.js';
import { ScrollOverlay } from '../../../../shared/ui/ScrollOverlay.js';
import type { DesktopReviewOpenHandler } from '../../../workspace/model.js';
import { ChatSummaryCard } from '../../ChatSummaryCard.js';
import { MarkdownRenderer } from '../../markdown/MarkdownRenderer.js';

/** Completed review output with a summary and a preview of its findings. */
export function ChatReviewSummaryCard({
  messageId,
  notice,
  onOpenFile,
}: {
  messageId?: string;
  notice: RuntimeReviewModeNotice;
  onOpenFile?: DesktopReviewOpenHandler;
}) {
  const { t } = useI18n();
  const normalizedNotice = normalizeRuntimeReviewNotice(notice);
  const findings = normalizedNotice.findings ?? [];
  const summary = normalizedNotice.summary
    || (!findings.length ? normalizedNotice.review : '');

  return (
    <section data-message-id={messageId} className="chat-review-summary-card" aria-label={t('chat.review.completed')}>
      {summary ? (
        <MarkdownRenderer
          content={summary}
          legacyThinkingTags={normalizedNotice.reasoningSeparated !== true}
          streaming={false}
        />
      ) : null}
      {findings.length ? (
        <ChatSummaryCard
          icon={<MessageSquare size={18} />}
          title={t('chat.review.comments', { count: findings.length })}
          rows={findings.map((finding, index) => (
            <ReviewFindingRow
              finding={finding}
              key={`${finding.path}:${finding.startLine}:${index}`}
              onOpenFile={onOpenFile}
            />
          ))}
          rowsKey={normalizedNotice.review}
          showMoreLabel={(count) => t('chat.review.showMore', { count })}
          collapseLabel={t('chat.review.collapse')}
        />
      ) : null}
    </section>
  );
}

function ReviewFindingRow({
  finding,
  onOpenFile,
}: {
  finding: RuntimeReviewFinding;
  onOpenFile?: DesktopReviewOpenHandler;
}) {
  const [open, setOpen] = useState(false);
  // A pending hover delay must not reopen the detail after the row was clicked.
  const dismissed = useRef(false);
  const dismiss = () => {
    dismissed.current = true;
    setOpen(false);
  };
  const location = findingLocation(finding);
  const content = (
    <>
      <span className="review-finding-priority">{finding.priority}</span>
      <span className="review-finding-title">{finding.title}</span>
      <span className="chat-review-summary-card__location" dir="rtl">
        <bdi dir="ltr">{location}</bdi>
      </span>
    </>
  );

  return (
    <Popover
      trigger="hover"
      placement="bottomLeft"
      mouseEnterDelay={0.35}
      mouseLeaveDelay={0.12}
      open={open}
      onOpenChange={(next) => setOpen(next && !dismissed.current)}
      onPointerEnter={() => { dismissed.current = false; }}
      onFocusCapture={() => { dismissed.current = false; }}
      onPointerDownCapture={dismiss}
      className="chat-review-finding-detail"
      content={<ReviewFindingDetail finding={finding} location={location} />}
    >
      {onOpenFile ? (
        <Button variant="ghost"
          className="chat-summary-card__row"
          type="button"
          onClick={() => onOpenFile(finding.path, finding.startLine, finding)}
        >
          {content}
        </Button>
      ) : (
        <div className="chat-summary-card__row chat-review-summary-card__finding--static">
          {content}
        </div>
      )}
    </Popover>
  );
}

function ReviewFindingDetail({ finding, location }: { finding: RuntimeReviewFinding; location: string }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  // The native scrollbar is hidden; the overlay draws on the card edge without taking content width.
  return (
    <div className="chat-review-finding-detail__scroll-area">
      <div className="chat-review-finding-detail__viewport" ref={viewportRef}>
        <div className="chat-review-finding-detail__content">
          <div className="review-finding-heading">
            <span className="review-finding-priority">{finding.priority}</span>
            <strong className="review-finding-title">{finding.title}</strong>
            <span className="review-finding-location" title={location}>{location}</span>
          </div>
          {finding.body ? (
            <div className="review-finding-body">
              <MarkdownRenderer content={finding.body} legacyThinkingTags={false} streaming={false} />
            </div>
          ) : null}
        </div>
      </div>
      <ScrollOverlay scrollRef={viewportRef} />
    </div>
  );
}

function findingLocation(finding: RuntimeReviewFinding): string {
  const lines = finding.endLine && finding.endLine !== finding.startLine
    ? `${finding.startLine}-${finding.endLine}`
    : String(finding.startLine);
  return `${finding.path}:${lines}`;
}
