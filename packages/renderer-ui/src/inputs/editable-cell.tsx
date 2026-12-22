// Adapted from beUI EditableCell (MIT): https://beui.dev/components/motion/table-editable
// Commit on blur so partial numbers and IME input stay out of the parent data.
import { Checkbox } from '../selection-controls.js';

type Value = string | number | boolean;

export function EditableCell({ value, label, onChange }: {
  value: Value;
  label: string;
  onChange: (next: Value) => void;
}) {
  if (typeof value === 'boolean') return <Checkbox aria-label={label} checked={value} onChange={onChange} />;
  return <input key={value} defaultValue={value} type={typeof value === 'number' ? 'number' : 'text'}
    aria-label={label} size={1} maxLength={4096} autoComplete="off" step="any"
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Escape') event.currentTarget.value = String(value);
      else if (event.key !== 'Enter') return;
      event.preventDefault();
      event.currentTarget.blur();
    }}
    onBlur={event => {
      const input = event.currentTarget;
      const next = typeof value === 'number' ? input.valueAsNumber : input.value;
      input.value = String(value);
      if (next !== value && (typeof next === 'string' || Number.isFinite(next))) onChange(next);
    }}
    className="-mx-2 w-full min-w-0 appearance-none rounded-md border-0 bg-transparent px-2 py-1 text-foreground outline-none transition-colors placeholder:text-muted-foreground/40 focus:bg-muted focus:ring-1 focus:ring-ring"
  />;
}
