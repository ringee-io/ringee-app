'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CalendarDays, X } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Calendar } from '@ringee/frontend-shared/components/ui/calendar';
import { Input } from '@ringee/frontend-shared/components/ui/input';
import { Label } from '@ringee/frontend-shared/components/ui/label';
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@ringee/frontend-shared/components/ui/popover';
import { dateFnsLocale } from '@ringee/frontend-shared/lib/date-locale';
import { cn } from '@ringee/frontend-shared/lib/utils';
import {
  RANGE_PRESETS,
  parseYmd,
  presetOf,
  presetRange,
  ymd,
  type DayRange
} from './history-dates';
import { useHistoryFormat } from './history-format';

const GREEN =
  'bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500';

/**
 * The date range of a history screen: quick ranges, the two dates typed or
 * picked on the month, both included. Nothing changes until "Apply range";
 * a range that ends before it starts, or has one end only, cannot be applied.
 */
export function DateRangeButton({
  value,
  onApply
}: {
  value: DayRange;
  onApply: (range: DayRange) => void;
}) {
  const t = useTranslations('common.history.dates');
  const locale = useLocale();
  const fmt = useHistoryFormat();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DayRange>(value);
  const [pickingEnd, setPickingEnd] = useState(false);
  const [month, setMonth] = useState<Date>(() => new Date());

  const start = (next: boolean) => {
    if (next) {
      setDraft(value);
      setPickingEnd(false);
      setMonth(value.to ? parseYmd(value.to) : new Date());
    }
    setOpen(next);
  };

  const partial = !draft.from !== !draft.to;
  const backwards = !!draft.from && !!draft.to && draft.to < draft.from;
  const invalid = partial || backwards;
  const now = new Date();
  const preset = presetOf(draft, now);

  const pickDay = (day: Date) => {
    const picked = ymd(day);
    if (!pickingEnd) {
      setDraft({ from: picked, to: picked });
      setPickingEnd(true);
      return;
    }
    setDraft((current) =>
      picked < current.from
        ? { from: picked, to: current.from }
        : { from: current.from, to: picked }
    );
    setPickingEnd(false);
  };

  return (
    <Popover open={open} onOpenChange={start}>
      <PopoverTrigger asChild>
        <Button type='button' variant='outline' className='h-9 gap-2 px-3'>
          <CalendarDays />
          {fmt.range(value)}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align='end'
        className='max-h-[calc(100dvh-120px)] w-[460px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-xl p-[18px]'
      >
        <div className='mb-3.5 flex items-center justify-between'>
          <h2 className='text-sm font-semibold'>{t('title')}</h2>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='size-[30px]'
            onClick={() => start(false)}
            aria-label={t('close')}
          >
            <X />
          </Button>
        </div>

        <div className='mb-3.5 flex flex-wrap gap-[5px]'>
          {RANGE_PRESETS.map((option) => (
            <button
              key={option}
              type='button'
              onClick={() => {
                const range = presetRange(option, now);
                setDraft(range);
                setPickingEnd(false);
                if (range.to) setMonth(parseYmd(range.to));
              }}
              aria-pressed={preset === option}
              className={cn(
                'border-input focus-visible:ring-ring/50 rounded-md border px-2.5 py-1.5 text-xs outline-none focus-visible:ring-[3px]',
                preset === option &&
                  'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              )}
            >
              {t(`presets.${option}`)}
            </button>
          ))}
        </div>

        <div className='grid grid-cols-2 gap-3'>
          <div className='grid gap-[7px]'>
            <Label htmlFor='history-date-from' className='text-xs'>
              {t('from')}
            </Label>
            <Input
              id='history-date-from'
              type='date'
              value={draft.from}
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  from: event.target.value
                }));
                setPickingEnd(false);
              }}
              className='h-9 [color-scheme:light] dark:[color-scheme:dark]'
            />
          </div>
          <div className='grid gap-[7px]'>
            <Label htmlFor='history-date-to' className='text-xs'>
              {t('to')}
            </Label>
            <Input
              id='history-date-to'
              type='date'
              value={draft.to}
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  to: event.target.value
                }));
                setPickingEnd(false);
              }}
              className='h-9 [color-scheme:light] dark:[color-scheme:dark]'
            />
          </div>
        </div>

        <Calendar
          mode='range'
          month={month}
          onMonthChange={setMonth}
          weekStartsOn={1}
          locale={dateFnsLocale(locale)}
          labels={{
            labelPrevious: () => t('previousMonth'),
            labelNext: () => t('nextMonth')
          }}
          selected={
            draft.from && draft.to && !backwards
              ? { from: parseYmd(draft.from), to: parseYmd(draft.to) }
              : undefined
          }
          onSelect={(_range, day) => pickDay(day)}
          className='mt-3.5 flex justify-center px-0'
          classNames={{
            day_range_start:
              'day-range-start aria-selected:bg-emerald-600 aria-selected:text-white',
            day_range_end:
              'day-range-end aria-selected:bg-emerald-600 aria-selected:text-white',
            day_range_middle:
              'aria-selected:bg-emerald-500/15 aria-selected:text-foreground'
          }}
        />

        {invalid ? (
          <p
            role='alert'
            className='mt-2.5 text-xs text-red-600 dark:text-red-400'
          >
            {partial ? t('errorPartial') : t('errorOrder')}
          </p>
        ) : null}

        <div className='bg-popover sticky -bottom-[18px] -mx-[18px] mt-[18px] -mb-[18px] flex items-center justify-end gap-[7px] border-t px-[18px] pt-3.5 pb-[18px]'>
          <p className='text-muted-foreground mr-auto text-xs leading-snug'>
            {t('zone', { zone: fmt.zone })}
            <br />
            {t('inclusive')}
          </p>
          <Button type='button' variant='ghost' onClick={() => start(false)}>
            {t('cancel')}
          </Button>
          <Button
            type='button'
            className={GREEN}
            disabled={invalid}
            onClick={() => {
              onApply(draft);
              setOpen(false);
            }}
          >
            {t('apply')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
