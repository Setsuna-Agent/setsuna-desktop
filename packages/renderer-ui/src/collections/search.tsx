// Adapted from beUI Combobox and Command Palette (MIT): https://beui.dev
// Reuse the desktop menu, focus management and dialog instead of installing a second overlay stack.
import { Check, ChevronDown, Command, Search } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../button.js';
import { Dialog } from '../dialog.js';
import { TextField } from '../fields.js';
import { Dropdown } from '../menu.js';
import { useUiLabels } from '../locale.js';
import { searchCommands } from './command-search.js';

type Props = {
  label: string;
  options: string[];
  index: number;
  onSelect(index: number): void;
};

export function Combobox({ label, options, index, onSelect }: Props) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const zh = useUiLabels().locale === 'zh-CN';
  const items = searchCommands(options.map((label, i) => ({ key: String(i), label })), query);
  return <Dropdown placement="bottomLeft" onOpenChange={open => { if (!open) setQuery(''); }}
    search={{ inputRef, value: query, onChange: setQuery, label: zh ? '搜索' : 'Search', activateFirstOnEnter: true }}
    menu={{ selectedKeys: [String(index)], onClick: ({ key }) => onSelect(Number(key)),
      items: items.length ? items : [{ key: 'empty', label: zh ? '无匹配项' : 'No matches', disabled: true }] }}>
    <button type="button" aria-label={label} className="sd-field sd-select-field">
      <span className="sd-select-field__value">{options[index]}</span>
      <ChevronDown className="sd-select-field__chevron" size={15} aria-hidden="true" />
    </button>
  </Dropdown>;
}

export function CommandPalette({ label, options, index, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const zh = useUiLabels().locale === 'zh-CN';
  const items = searchCommands(options.map((label, i) => ({ index: i, label })), query);
  const active = Math.min(cursor, items.length - 1);
  useLayoutEffect(() => { if (open) input.current?.focus(); }, [open]);
  useLayoutEffect(() => {
    if (open) document.getElementById(list + active)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active, list]);
  const close = () => { setOpen(false); setQuery(''); setCursor(0); };
  const choose = (i: number) => { close(); onSelect(i); };
  return <>
    <Button icon={<Command size={15} />} onClick={() => setOpen(true)}>{label}</Button>
    {open && <Dialog aria-label={label} showClose={false} width={480} onClose={close}>
      <div className="sd-multi-select-menu__body">
        <TextField ref={input} appearance="search" leadingIcon={<Search size={14} />} autoComplete="off"
          role="combobox" aria-label={label} placeholder={label} aria-expanded aria-controls={list}
          aria-activedescendant={active >= 0 ? list + active : undefined} value={query}
          onChange={event => { setQuery(event.currentTarget.value); setCursor(0); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !items.length) return;
            if (event.key === 'Enter') choose(items[active].index);
            else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              setCursor((active + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length);
            } else return;
            event.preventDefault();
          }} />
        <div id={list} role="listbox" aria-label={label} className="sd-multi-select-menu__options max-h-72">
          {items.map((item, i) => <Button key={item.index} id={list + i} tabIndex={-1} variant="ghost"
            role="option" aria-selected={i === active} className="justify-start! aria-selected:bg-muted!"
            onPointerMove={() => setCursor(i)} onClick={() => choose(item.index)}>
            {item.label}{item.index === index && <Check size={14} />}
          </Button>)}
          {!items.length && <span className="sd-multi-select-menu__empty">{zh ? '无匹配项' : 'No matches'}</span>}
        </div>
      </div>
    </Dialog>}
  </>;
}
