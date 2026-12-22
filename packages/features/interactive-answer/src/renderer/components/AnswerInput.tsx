import {
  AdaptiveStepper, AdaptiveStepperDecrement, AdaptiveStepperIncrement, AdaptiveStepperValue,
  AvailabilityScheduler, type AvailabilitySlot, ColorPicker, Combobox, CommandPalette, Dropdown, Pagination, ReactionPicker,
  SortableList, TodoList, Button, Card, CARD_TARGET_CLASS, Checkbox, DatePicker, DateRangePicker, MultiSelectField, PresentationIcon, RadioGroup, RadioGroupItem,
  SegmentedControl, SelectField, Slider, StarRating, Switch, TextArea, TextField, TimePicker, WheelPicker,
} from '@setsuna-desktop/renderer-ui';
import { useRef, useState, type ChangeEvent, type CompositionEvent, type ReactNode } from 'react';
import type { ElementNode, InputValue, Props } from '../jsx/protocol.js';

type Change = (value: InputValue) => void;

function Editor({ p, tag, change }: { p: Props; tag: string; change: Change }) {
  const [draft, setDraft] = useState<string>();
  const composing = useRef(false);
  const numeric = tag === 'NumberInput';
  const send = (text: string) => {
    if (!numeric || text.trim()) change(numeric ? Number(text) : text);
  };
  const field = {
    autoComplete: 'off', 'aria-label': p.label, value: draft ?? String(p.value), maxLength: 4096,
    onChange(e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
      setDraft(e.currentTarget.value);
      if (!composing.current) send(e.currentTarget.value);
    },
    onBlur: () => setDraft(undefined),
    onCompositionStart: () => { composing.current = true; },
    onCompositionEnd(e: CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) {
      composing.current = false;
      send(e.currentTarget.value);
    },
  };
  if (tag === 'TextArea') return <TextArea {...field} rows={3} autoSize={{ minRows: 3, maxRows: 8 }} />;
  if (numeric) return <TextField {...field} type="number" min={p.min} max={p.max} step={p.step ?? 'any'} />;
  return <TextField {...field} />;
}

function choices(tag: string, p: Props, change: Change, zh: boolean) {
  const label = p.label ?? '';
  const options = p.options!;
  if (tag === 'ReactionPicker') return <ReactionPicker value={p.value as string | null} onValueChange={change}
    reactions={options.map(id => ({ id, label: id, icon: id }))}
    labels={{ react: label, reacted: label + ' {reaction}', reactions: label }} />;
  if (Array.isArray(p.value)) {
    const selected = p.value as string[];
    if (tag === 'TodoList') return <TodoList options={options} value={selected} label={label} onValueChange={change} />;
    if (tag === 'MultiSelect') return <MultiSelectField aria-label={label} placeholder={label}
      searchPlaceholder={zh ? '搜索' : 'Search'} emptyLabel={zh ? '无匹配项' : 'No matches'}
      value={selected} onValueChange={change} options={options.map(value => ({ value, label: value }))} />;
    return <div role="group" aria-label={label} className={tag === 'Chips' ? 'answer-row' : 'sd-form-field'}>
      {options.map(option => {
        const checked = selected.includes(option);
        const toggle = () => change(checked ? selected.filter(v => v !== option) : [...selected, option]);
        if (tag === 'SwitchGroup') return <label key={option} className="sd-form-row">{option}
          <Switch label={option} checked={checked} onCheckedChange={toggle} />
        </label>;
        if (tag === 'Chips') return <Button key={option} size="small" aria-pressed={checked}
          variant={checked ? 'primary' : 'secondary'} onClick={toggle}>{option}</Button>;
        return <Checkbox key={option} checked={checked} onChange={toggle}>{option}</Checkbox>;
      })}
    </div>;
  }
  const index = typeof p.value === 'number' ? p.value : options.indexOf(String(p.value));
  const value = String(index);
  const pick = (next: string) => change(typeof p.value === 'number' ? Number(next) : options[Number(next)]);
  if (tag === 'Combobox' || tag === 'CommandPalette') {
    const Component = tag === 'Combobox' ? Combobox : CommandPalette;
    return <Component label={label} options={options} index={index} onSelect={i => pick(String(i))} />;
  }
  if (tag === 'DropdownMenu') return <Dropdown menu={{ selectedKeys: [value], onClick: ({ key }) => pick(key),
    items: options.map((label, i) => ({ key: String(i), label })) }}>
    <Button aria-label={label}>{options[index]}<PresentationIcon name="chevron-down" /></Button>
  </Dropdown>;
  if (tag === 'RadioGroup' || tag === 'OptionCards') {
    return <RadioGroup aria-label={label} value={value} onValueChange={pick} className="gap-2">
      {options.map((option, i) => {
        if (tag === 'RadioGroup') return <RadioGroupItem key={i} value={String(i)} label={option} className="gap-2" />;
        return <Card key={i} interactive selected={index === i} size="compact" className="rounded-control px-3 py-2">
          <RadioGroupItem value={String(i)} label={option} description={p.descriptions?.[i]}
            className={`${CARD_TARGET_CLASS} gap-2`} />
        </Card>;
      })}
    </RadioGroup>;
  }
  const items = options.map((label, i) => ({ value: String(i), label }));
  if (tag === 'WheelPicker') return <WheelPicker aria-label={label} options={items} value={value} onValueChange={pick} />;
  if (tag === 'SegmentedControl') return <div className="min-w-0 overflow-x-auto">
    <SegmentedControl label={label} options={items} value={value} onChange={pick} />
  </div>;
  return <SelectField aria-label={label} value={value} onValueChange={pick}>
    {items.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
  </SelectField>;
}

export function AnswerInput({ node: { tag, props: p }, change, zh }: {
  node: ElementNode; change?: Change; zh: boolean;
}) {
  const { label } = p;
  const range = p.value && typeof p.value === 'object' && !Array.isArray(p.value) ? p.value : null;
  if (!change) {
    if (tag === 'TodoList') return <div>{label}<TodoList label={label!} options={p.options!} value={p.value as string[]} /></div>;
    if (tag === 'AvailabilityScheduler') return <div>{label}{(p.value as AvailabilitySlot[]).map(({ day, start, end }, i) =>
      <div key={i}>{day} · {start} – {end}</div>)}</div>;
    if (tag === 'SortableList') return <div>{label}<ol>{(p.value as string[]).map(item => <li key={item}>{item}</li>)}</ol></div>;
    const value = p.options && typeof p.value === 'number' ? p.options[p.value] : p.checked ?? p.value;
    const text = tag === 'DateRangePicker' ? (range ? `${range.from} – ${range.to}` : '') :
      Array.isArray(value) ? value.join(zh ? '、' : ', ') :
      tag === 'StarRating' ? `${value} / ${p.max ?? 5}` : String(value ?? '');
    return <div className="whitespace-pre-wrap"><span className="text-muted-foreground">{label}</span> {text}</div>;
  }
  if (tag === 'Toggle') return <label className="sd-form-row">{label}
    <Switch label={label} checked={!!p.checked} onCheckedChange={change} />
  </label>;
  if (tag === 'Checkbox') return <Checkbox checked={!!p.checked} onChange={change}>{label}</Checkbox>;
  if (tag === 'Slider') return <label className="sd-form-field">
    <span className="sd-form-field-heading">
      <span className="sd-form-label">{label}</span><span className="tabular-nums">{String(p.value)}</span>
    </span>
    <Slider aria-label={label} min={p.min} max={p.max} step={p.step ?? 1}
      value={Number(p.value)} onChange={e => change(e.target.valueAsNumber)} />
  </label>;
  const Picker = tag === 'DatePicker' ? DatePicker : tag === 'TimeInput' ? TimePicker : undefined;
  const locale = zh ? 'zh-CN' : 'en-US';
  let field: ReactNode;
  if (p.options) field = choices(tag, p, change, zh);
  else if (tag === 'Pagination') field = <AnswerPagination label={label} page={Number(p.value)} total={p.totalPages!} onChange={change} zh={zh} />;
  else if (tag === 'ColorPicker') {
    const hex = String(p.value);
    field = hex.length === 9
      ? <ColorPicker value={hex.slice(0, 7)} label={label!} allowEyeDropper={false} opacity={parseInt(hex.slice(7), 16) / 255}
        onColorCommit={async ({ color, opacity }) => {
          change(color + Math.round((opacity ?? 1) * 255).toString(16).padStart(2, '0'));
          return true;
        }} />
      : <ColorPicker value={hex} label={label!} allowEyeDropper={false}
        onValueCommit={async value => { change(value); return true; }} />;
  } else if (tag === 'AdaptiveStepper') field = <AdaptiveStepper size="compact" aria-label={label} value={Number(p.value)} min={p.min} max={p.max}
    step={p.step} onValueChange={change} labels={zh ? { increase: '增加', decrease: '减少', summary: '{label} {value}' } : undefined}>
    <AdaptiveStepperDecrement /><AdaptiveStepperValue /><AdaptiveStepperIncrement />
  </AdaptiveStepper>;
  else if (tag === 'AvailabilityScheduler') field = <AvailabilityScheduler label={label!}
    value={p.value as AvailabilitySlot[]} onValueChange={change} />;
  else if (tag === 'SortableList') field = <SortableList label={label} className="max-w-none"
    itemClassName="gap-2 rounded-control p-1 pr-3"
    items={(p.value as string[]).map(id => ({ id }))} getItemLabel={item => item.id} renderItem={item => item.id}
    labels={zh ? { instructions: '用上下方向键调整顺序', moved: '{item} 移到第 {position} 位', restored: '已恢复顺序',
      reorder: '移动 {item}', undo: '撤销排序' } : undefined}
    onItemsChange={items => change(items.map(item => item.id))} />;
  else if (tag === 'DateRangePicker') field = <DateRangePicker label={label!} locale={locale} value={range} onValueChange={change} />;
  else if (Picker) field = <Picker label={label!} locale={locale} value={String(p.value)} onValueChange={change} />;
  else if (tag === 'StarRating') field = <StarRating label={label!} value={Number(p.value)} max={p.max}
    readOnly={p.onChange === undefined} onValueChange={change} />;
  else field = <Editor key={tag} p={p} tag={tag} change={change} />;
  if (tag === 'CommandPalette') return field;
  const Wrapper = ['TextInput', 'TextArea', 'NumberInput'].includes(tag) ? 'label' : 'div';
  return <Wrapper className={Picker || tag === 'DateRangePicker' ? 'sd-form-field flex-initial!' : 'sd-form-field'}>
    {label && <span className="sd-form-label">{label}</span>}
    {field}
  </Wrapper>;
}

export function AnswerPagination({ label, page, total, onChange, zh }: {
  label?: string; page: number; total: number; onChange(page: number): void; zh: boolean;
}) {
  return <Pagination page={page} totalPages={total} onPageChange={onChange} aria-label={label}
    className="overflow-x-auto" labels={zh ? { label: '分页', previous: '上一页', next: '下一页', page: '第 {page} 页',
      back: '向前 {count} 页', forward: '向后 {count} 页' } : undefined} />;
}
