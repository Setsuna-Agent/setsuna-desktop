import { IconButton } from './button.js';
import { Tooltip } from './popover.js';
import { cn } from './utils.js';

/** One persistent toolbar control owns both states of a file navigator. */
export function FileTreeToggle({ expanded, label, className, tooltip = false, onToggle }: {
  expanded: boolean;
  label: string;
  className?: string;
  tooltip?: boolean;
  onToggle(): void;
}) {
  const button = (
    <IconButton
      className={cn(className, expanded && 'is-active')}
      label={label}
      title={tooltip ? '' : label}
      aria-expanded={expanded}
      aria-pressed={expanded}
      onClick={onToggle}
    >
      <svg className="sd-file-tree-toggle-icon" width="16" height="16" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 18V6a2 2 0 0 1 2-2h4l2 3h7a2 2 0 0 1 2 2v4" />
        <path className="sd-file-tree-toggle-icon__flap" d="M3 10h17v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      </svg>
    </IconButton>
  );
  return tooltip ? <Tooltip title={label} placement="top">{button}</Tooltip> : button;
}
