import { Button, CollapsibleContent } from '@setsuna-desktop/renderer-ui';
import { ChevronDown, Redo2, Undo2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';

const previewRowLimit = 3;

export function ChatSummaryCard({
  actions,
  ariaLabel,
  icon,
  meta,
  title,
  ...list
}: {
  actions?: ReactNode;
  ariaLabel?: string;
  icon: ReactNode;
  meta?: ReactNode;
  title: ReactNode;
} & (SummaryListProps | { rows?: never })) {
  return (
    <section className="chat-summary-card" aria-label={ariaLabel}>
      <div className="chat-summary-card__header">
        <span className="chat-summary-card__icon" aria-hidden="true">{icon}</span>
        <span className="chat-summary-card__summary">
          <span className="chat-summary-card__title">{title}</span>
          {meta}
        </span>
        {actions}
      </div>
      {list.rows?.length ? <SummaryList {...list} /> : null}
    </section>
  );
}

type SummaryListProps = {
  collapseLabel: string;
  rows: ReactNode[];
  rowsKey?: string;
  showMoreLabel: (count: number) => string;
};

function SummaryList({ collapseLabel, rows, rowsKey, showMoreLabel }: SummaryListProps) {
  const [expanded, setExpanded] = useState(false);
  const overflowRows = rows.slice(previewRowLimit);

  useEffect(() => {
    setExpanded(false);
  }, [rowsKey]);

  return (
    <div className="chat-summary-card__list">
      {rows.slice(0, previewRowLimit)}
      {overflowRows.length > 0 ? (
        <>
          <CollapsibleContent open={expanded}>{overflowRows}</CollapsibleContent>
          <Button variant="ghost"
            className="chat-summary-card__more"
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
          >
            <span>{expanded ? collapseLabel : showMoreLabel(overflowRows.length)}</span>
            <ChevronDown aria-hidden="true" className="chat-summary-card__more-chevron" size={13} />
          </Button>
        </>
      ) : null}
    </div>
  );
}

export function ChatSummaryHistoryAction({ undone, pending, disabled, onClick }: {
  undone: boolean;
  pending?: 'undo' | 'redo' | null;
  disabled: boolean;
  onClick(): void;
}) {
  const { t } = useI18n();
  const label = pending
    ? pending === 'undo' ? 'toolRun.changes.undoing' : 'toolRun.changes.redoing'
    : undone ? 'toolRun.changes.redo' : 'toolRun.changes.undo';
  return (
    <Button variant={undone ? 'ghost' : 'danger'} type="button" disabled={disabled || Boolean(pending)} onClick={onClick}
      className={`chat-summary-card__action${undone ? '' : ' chat-summary-card__action--danger'}`}>
      <span>{t(label)}</span>
      {undone ? <Redo2 size={13} /> : <Undo2 size={13} />}
    </Button>
  );
}
