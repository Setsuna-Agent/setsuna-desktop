import { Tabs, TabsList, TabsTrigger } from '@setsuna-desktop/renderer-ui';
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';

export function AnswerTabs({ label, options, index, onSelect, children }: {
  label?: string;
  options: string[];
  index: number;
  onSelect?: (index: number) => void;
  children: ReactNode[];
}) {
  const id = useId();
  // Only bound tabs send events to the program. Local tabs survive streaming
  // updates, and inactive charts must not measure a hidden panel.
  const [local, setLocal] = useState(index);
  const active = !onSelect && local < options.length ? local : index;
  const select = onSelect ?? setLocal;

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const current = tabs.indexOf(event.target as HTMLButtonElement);
    if (current < 0) return;
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (current + 1) % tabs.length; break;
      case 'ArrowLeft': next = (current + tabs.length - 1) % tabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    tabs[next].focus({ preventScroll: true });
    if (next !== active) select(next);
  }

  return <Tabs variant="segment" value={String(active)} onValueChange={value => {
    if (Number(value) !== active) select(Number(value));
  }} className="answer-stack">
    <TabsList aria-label={label} onKeyDown={navigate}>
      {options.map((name, i) => <TabsTrigger key={i} value={String(i)} id={`${id}-tab-${i}`}
        aria-controls={`${id}-panel`} tabIndex={i === active ? 0 : -1}>{name}</TabsTrigger>)}
    </TabsList>
    <div key={active} role="tabpanel" tabIndex={0} id={`${id}-panel`} aria-labelledby={`${id}-tab-${active}`}>
      {children[active]}
    </div>
  </Tabs>;
}
