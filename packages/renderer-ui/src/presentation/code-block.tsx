// Adapted from beUI Code Block (MIT): https://beui.dev/components/agents/code-block
// The answer protocol permits plain code only, without clipboard or tokenizer access.
import { FileCode2 } from 'lucide-react';

export function CodeBlock({ label, code }: { label?: string; code: string }) {
  return <div className="w-full overflow-hidden rounded-2xl bg-muted/80 text-sm dark:bg-surface">
    {label && <div className="flex h-control items-center gap-2 px-3">
      <FileCode2 aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground/70" />
      <span className="min-w-0 truncate font-mono text-xs text-foreground/80">{label}</span>
    </div>}
    <pre className="m-0 whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-5 text-foreground/85">
      <code>{code}</code>
    </pre>
  </div>;
}
