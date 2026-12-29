'use client';

import { useState } from 'react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Input } from '@ringee/frontend-shared/components/ui/input';
import {
  PRESETS,
  PresetKey,
  rangeForPreset,
  DateRange,
  toDateInputValue,
  fromDateInputValue
} from '../lib/date-presets';

/** The browser pads a year with zeros while it is typed: "0002", then "2026". */
const WHOLE_DATE = /^[1-9]\d{3}-\d{2}-\d{2}$/;

function DateInput({
  value,
  onChange,
  ...props
}: Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange'> & {
  value: Date;
  onChange: (value: string) => void;
}) {
  // What is being typed stays as it is: a date put back over it loses digits.
  const [typing, setTyping] = useState<string | null>(null);
  return (
    <Input
      type='date'
      value={typing ?? toDateInputValue(value)}
      onChange={(e) => {
        setTyping(e.target.value);
        if (WHOLE_DATE.test(e.target.value)) onChange(e.target.value);
      }}
      onBlur={() => setTyping(null)}
      className='w-full min-w-0 sm:w-auto'
      {...props}
    />
  );
}

export function DateRangeBar({
  value,
  onChange,
  initialPreset = 'today'
}: {
  value: DateRange;
  onChange: (r: DateRange) => void;
  initialPreset?: PresetKey;
}) {
  const [active, setActive] = useState<PresetKey>(initialPreset);

  const handlePreset = (key: PresetKey) => {
    setActive(key);
    if (key !== 'custom') onChange(rangeForPreset(key));
  };

  return (
    <div className='flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center'>
      <div className='grid grid-cols-3 gap-2 sm:flex sm:flex-wrap'>
        {PRESETS.map((p) => (
          <Button
            key={p.key}
            size='sm'
            variant={active === p.key ? 'default' : 'outline'}
            onClick={() => handlePreset(p.key)}
          >
            {p.label}
          </Button>
        ))}
      </div>

      {active === 'custom' && (
        <div className='grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:w-auto'>
          <DateInput
            value={value.start}
            max={toDateInputValue(value.end)}
            onChange={(day) =>
              onChange({ ...value, start: fromDateInputValue(day) })
            }
            aria-label='Start date'
          />
          <span className='text-muted-foreground text-sm'>to</span>
          <DateInput
            value={value.end}
            min={toDateInputValue(value.start)}
            onChange={(day) =>
              onChange({ ...value, end: fromDateInputValue(day, true) })
            }
            aria-label='End date'
          />
        </div>
      )}
    </div>
  );
}
