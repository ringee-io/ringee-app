'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Label } from '@ringee/frontend-shared/components/ui/label';
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@ringee/frontend-shared/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@ringee/frontend-shared/components/ui/select';
import { Skeleton } from '@ringee/frontend-shared/components/ui/skeleton';

/** "All …": what a filter set to nothing is called in its select. */
const ANY = '__any__';

const GREEN =
  'bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500';

export interface FilterField {
  key: string;
  label: string;
  /** "All users", "All numbers"… */
  anyLabel: string;
  options: { value: string; label: string }[];
}

/**
 * The advanced filters. What is chosen here is a draft until "Apply filters";
 * the options are only what the viewer's own records hold (the server decides
 * that), so a member is never offered a teammate.
 */
export function FiltersButton({
  title,
  fields,
  values,
  labels,
  status,
  scopeNote,
  onOpen,
  onRetry,
  onApply
}: {
  title: string;
  fields: FilterField[];
  values: Record<string, string>;
  /** What each applied value is called, for a value the options lack. */
  labels: Record<string, string>;
  status: 'loading' | 'ready' | 'error';
  scopeNote: string;
  onOpen: () => void;
  onRetry: () => void;
  onApply: (
    values: Record<string, string>,
    labels: Record<string, string>
  ) => void;
}) {
  const t = useTranslations('common.history.filters');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>(values);
  const count = Object.values(values).filter(Boolean).length;

  const toggle = (next: boolean) => {
    if (next) {
      setDraft(values);
      onOpen();
    }
    setOpen(next);
  };

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <Button type='button' variant='outline' className='h-9 gap-2 px-3'>
          <SlidersHorizontal />
          {count ? t('buttonCount', { count }) : t('button')}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align='end'
        className='max-h-[calc(100dvh-160px)] w-[560px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-xl p-[18px]'
      >
        <div className='mb-3.5 flex items-center justify-between'>
          <h2 className='text-sm font-semibold'>{title}</h2>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='size-[30px]'
            onClick={() => toggle(false)}
            aria-label={t('close')}
          >
            <X />
          </Button>
        </div>

        {status === 'error' ? (
          <div className='grid justify-items-start gap-2 py-2 text-[12.8px]'>
            <p className='text-muted-foreground'>{t('failed')}</p>
            <Button type='button' variant='outline' size='sm' onClick={onRetry}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <div className='grid grid-cols-1 gap-3.5 sm:grid-cols-2'>
            {fields.map((field) => {
              const selected = draft[field.key] ?? '';
              // A value applied before the options changed stays choosable.
              const options =
                selected &&
                !field.options.some((option) => option.value === selected)
                  ? [
                      { value: selected, label: labels[field.key] ?? selected },
                      ...field.options
                    ]
                  : field.options;
              return (
                <div key={field.key} className='grid min-w-0 gap-[7px]'>
                  <Label
                    htmlFor={`history-filter-${field.key}`}
                    className='text-xs'
                  >
                    {field.label}
                  </Label>
                  {status === 'loading' ? (
                    <Skeleton className='h-9 w-full' />
                  ) : (
                    <Select
                      value={selected || ANY}
                      onValueChange={(next) =>
                        setDraft((current) => ({
                          ...current,
                          [field.key]: next === ANY ? '' : next
                        }))
                      }
                    >
                      <SelectTrigger
                        id={`history-filter-${field.key}`}
                        className='h-9 w-full min-w-0'
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className='max-h-72'>
                        <SelectItem value={ANY}>{field.anyLabel}</SelectItem>
                        {options.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className='bg-popover sticky -bottom-[18px] -mx-[18px] mt-[18px] -mb-[18px] flex items-center justify-end gap-[7px] border-t px-[18px] pt-3.5 pb-[18px]'>
          <p className='text-muted-foreground mr-auto text-xs'>{scopeNote}</p>
          <Button type='button' variant='ghost' onClick={() => setDraft({})}>
            {t('reset')}
          </Button>
          <Button
            type='button'
            className={GREEN}
            disabled={status !== 'ready'}
            onClick={() => {
              const applied = Object.fromEntries(
                Object.entries(draft).filter(([, value]) => value)
              );
              const named = Object.fromEntries(
                Object.entries(applied).map(([key, value]) => {
                  const field = fields.find((f) => f.key === key);
                  const option = field?.options.find((o) => o.value === value);
                  return [
                    key,
                    option?.label ??
                      (values[key] === value ? labels[key] : undefined) ??
                      value
                  ];
                })
              );
              onApply(applied, named);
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
