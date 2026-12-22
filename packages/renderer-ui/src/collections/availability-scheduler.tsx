// Adapted from beUI Availability Scheduler (MIT): https://beui.dev/components/blocks/availability-scheduler
import { Copy, Plus, X } from 'lucide-react';
import { IconButton } from '../button.js';
import { Dropdown } from '../menu.js';
import { SelectField } from '../select.js';
import { Switch } from '../selection-controls.js';
import { useUiLabels } from '../locale.js';

/** ISO weekday (Monday = 1), and local times without a timezone conversion. */
export type AvailabilitySlot = { day: number; start: string; end: string };

const times = Array.from({ length: 96 }, (_, i) =>
  String(Math.floor(i / 4)).padStart(2, '0') + ':' + String(i % 4 * 15).padStart(2, '0'));
times.push('23:59');

function nextRange(day: number, ranges: AvailabilitySlot[]) {
  if (!ranges.length) return { day, start: '09:00', end: '17:00' };
  // Prefer the first free hour after the last interval, then try earlier gaps.
  const starts = [...ranges.map(range => range.end).reverse(), ...times];
  for (const start of starts) {
    if (ranges.some(range => range.start <= start && start < range.end)) continue;
    const [hour, minute] = start.split(':').map(Number);
    const limit = hour < 23 ? String(hour + 1).padStart(2, '0') + ':' + String(minute).padStart(2, '0') : '23:59';
    const next = ranges.find(range => range.start > start);
    const end = next && next.start < limit ? next.start : limit;
    if (start < end) return { day, start, end };
  }
}

export function AvailabilityScheduler({ value, onValueChange, label }: {
  value: AvailabilitySlot[]; onValueChange(value: AvailabilitySlot[]): void; label: string;
}) {
  const { locale } = useUiLabels();
  const zh = locale === 'zh-CN';
  const format = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  const days = Array.from({ length: 7 }, (_, i) => format.format(new Date(Date.UTC(2024, 0, 1 + i))));
  function update(day: number, ranges: AvailabilitySlot[]) {
    onValueChange([...value.filter(slot => slot.day !== day), ...ranges.map(slot => ({ ...slot, day }))]
      .sort((a, b) => a.day - b.day || a.start.localeCompare(b.start)));
  }
  return <div role="group" aria-label={label} className="flex flex-col gap-2">
    {days.map((name, i) => {
      const day = i + 1;
      const ranges = value.filter(range => range.day === day).sort((a, b) => a.start.localeCompare(b.start));
      const next = nextRange(day, ranges);
      return <div key={day} className="flex flex-wrap items-start gap-2">
        <div className="flex min-h-control min-w-24 items-center gap-2">
          <Switch label={name} checked={!!ranges.length} onCheckedChange={enabled => update(day, enabled && next ? [next] : [])} />
          <span className="text-sm font-medium">{name}</span>
        </div>
        {!!ranges.length && <>
          <div className="flex min-w-56 flex-1 flex-col gap-2">
            {ranges.map((range, j) => {
              function time(edge: 'start' | 'end') {
                const start = edge === 'start';
                const min = ranges[j - 1]?.end ?? '00:00', max = ranges[j + 1]?.start ?? '23:59';
                const choices = [...new Set([...times, range[edge]])].sort().filter(t =>
                  start ? t >= min && t < range.end : t > range.start && t <= max);
                const part = start ? (zh ? '开始' : 'Start') : (zh ? '结束' : 'End');
                return <SelectField aria-label={name + ' ' + (j + 1) + ' ' + part} value={range[edge]}
                  onValueChange={v => update(day, ranges.map(slot => slot === range ? { ...slot, [edge]: v } : slot))}>
                  {choices.map(t => <option key={t} value={t}>{t}</option>)}
                </SelectField>;
              }
              return <div key={j} className="flex items-center gap-2">
                {time('start')}<span className="text-muted-foreground">–</span>{time('end')}
                <IconButton label={zh ? '移除时段' : 'Remove interval'} onClick={() => update(day, ranges.filter(r => r !== range))}>
                  <X size={15} />
                </IconButton>
              </div>;
            })}
          </div>
          <div className="flex items-center gap-1">
            <IconButton label={zh ? '添加时段' : 'Add interval'} disabled={!next || ranges.length >= 7}
              onClick={() => next && update(day, [...ranges, next])}><Plus size={15} /></IconButton>
            <Dropdown menu={{ items: days.map((label, n) => ({ key: String(n + 1), label, disabled: n === i })),
              onClick: ({ key }) => update(Number(key), ranges) }}>
              <IconButton label={zh ? '复制到' : 'Copy to'}><Copy size={15} /></IconButton>
            </Dropdown>
          </div>
        </>}
      </div>;
    })}
  </div>;
}
