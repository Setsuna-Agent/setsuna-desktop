import { Button, CollapsibleContent } from '@setsuna-desktop/renderer-ui';
import { ChevronDown } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

const previewRowLimit = 3;

export function ChatSummaryCard({
  actions,
  ariaLabel,
  collapseLabel,
  icon,
  meta,
  rows,
  rowsKey,
  showMoreLabel,
  title,
}: {
  actions?: ReactNode;
  ariaLabel?: string;
  collapseLabel: string;
  icon: ReactNode;
  meta?: ReactNode;
  rows: ReactNode[];
  rowsKey?: string;
  showMoreLabel: (count: number) => string;
  title: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const overflowRows = rows.slice(previewRowLimit);

  useEffect(() => {
    setExpanded(false);
  }, [rowsKey]);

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
    </section>
  );
}
