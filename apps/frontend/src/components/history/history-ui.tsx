'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  X
} from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@ringee/frontend-shared/components/ui/select';
import { Skeleton } from '@ringee/frontend-shared/components/ui/skeleton';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { PAGE_SIZES } from './use-history-view';

/** Where a history list is: loading it, showing it, or failed to load it. */
export type HistoryPhase = 'loading' | 'ready' | 'error';

/** Colour says state, never decoration (the visual system's rule). */
export type ChipTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

const CHIP_TONES: Record<ChipTone, string> = {
  success:
    'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  info: 'bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300',
  warning:
    'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  danger: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  neutral: 'bg-muted text-muted-foreground'
};

/** An outcome or a status, as a tinted chip. */
export function StatusChip({
  tone,
  children,
  title
}: {
  tone: ChipTone;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex h-[22px] max-w-full items-center truncate rounded-full px-2.5 text-xs font-semibold',
        CHIP_TONES[tone]
      )}
    >
      <span className='truncate'>{children}</span>
    </span>
  );
}

export function HistoryHeader({
  title,
  description
}: {
  title: string;
  description: string;
}) {
  return (
    <div className='grid gap-[7px]'>
      <h1 className='text-[30px] leading-tight font-bold tracking-[-0.025em]'>
        {title}
      </h1>
      <p className='text-muted-foreground text-[13px]'>{description}</p>
    </div>
  );
}

/** The four numbers over the list; they count every result, not one page. */
export function HistoryMetrics({
  items,
  loading,
  label
}: {
  items: { label: string; value: ReactNode }[];
  loading: boolean;
  label: string;
}) {
  return (
    <div
      aria-label={label}
      aria-busy={loading}
      className='bg-card grid grid-cols-2 overflow-hidden rounded-xl border md:grid-cols-4'
    >
      {items.map((item, index) => (
        <div
          key={item.label}
          className={cn(
            'flex min-w-0 items-center gap-3 px-[18px] py-[13px]',
            index % 2 === 0 && 'border-r',
            index < 2 && 'border-b md:border-b-0',
            index === 1 && 'md:border-r',
            index === 2 && 'md:border-r'
          )}
        >
          <strong className='text-[22px] font-semibold tracking-[-0.03em] tabular-nums'>
            {loading ? '…' : item.value}
          </strong>
          <span className='text-muted-foreground truncate text-xs'>
            {item.label}
          </span>
        </div>
      ))}
    </div>
  );
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    target.isContentEditable
  );
}

/**
 * The search box. It searches as you type, a moment after you stop, and `/`
 * jumps to it from anywhere on the page.
 */
export function HistorySearch({
  value,
  onChange
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('common.history.search');
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  }, [onChange]);

  // A reset or a restored view replaces what is typed.
  useEffect(() => setDraft(value), [value]);

  useEffect(() => {
    if (draft === value) return;
    const timer = window.setTimeout(() => latest.current(draft), 300);
    return () => window.clearTimeout(timer);
  }, [draft, value]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey)
        return;
      if (isTyping(event.target)) return;
      if (document.querySelector('[data-slot="dialog-content"]')) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <label className='border-input dark:bg-input/30 focus-within:ring-ring/50 text-muted-foreground flex h-9 min-w-[180px] flex-1 items-center gap-2 rounded-md border bg-transparent px-2.5 focus-within:ring-[3px]'>
      <Search className='size-4 shrink-0' />
      <input
        ref={input}
        type='search'
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') latest.current(draft);
        }}
        placeholder={t('placeholder')}
        aria-label={t('label')}
        className='text-foreground placeholder:text-muted-foreground h-[34px] min-w-0 flex-1 bg-transparent text-[13px] outline-none'
      />
      <kbd className='border-border hidden rounded border px-1 font-mono text-xs sm:inline'>
        /
      </kbd>
    </label>
  );
}

export function RefreshButton({
  onClick,
  disabled
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  const t = useTranslations('common.history');
  return (
    <Button
      type='button'
      variant='ghost'
      size='icon'
      className='size-9'
      onClick={onClick}
      disabled={disabled}
      aria-label={t('refresh')}
      title={t('refresh')}
    >
      <RefreshCw className={cn(disabled && 'animate-spin')} />
    </Button>
  );
}

/** Each filter in force, as a chip that removes it, and "Clear filters". */
export function ActiveFilters({
  chips,
  onRemove,
  onClear
}: {
  chips: { key: string; label: string }[];
  onRemove: (key: string) => void;
  onClear: () => void;
}) {
  const t = useTranslations('common.history.chips');
  if (chips.length === 0) return null;
  return (
    <div className='-mt-[7px] flex flex-wrap items-center gap-[7px]'>
      {chips.map((chip) => (
        <button
          key={chip.key}
          type='button'
          onClick={() => onRemove(chip.key)}
          aria-label={t('remove', { label: chip.label })}
          className='border-input bg-muted text-foreground focus-visible:ring-ring/50 inline-flex max-w-full items-center gap-[7px] rounded-full border px-[9px] py-[5px] text-xs outline-none focus-visible:ring-[3px]'
        >
          <span className='truncate'>{chip.label}</span>
          <X className='text-muted-foreground size-3 shrink-0' />
        </button>
      ))}
      <button
        type='button'
        onClick={onClear}
        className='text-muted-foreground hover:bg-muted hover:text-foreground rounded-md px-[7px] py-[5px] text-xs'
      >
        {t('clear')}
      </button>
    </div>
  );
}

/** The card holding the tabs, the list and its pages. */
export function HistoryPanel({
  head,
  children,
  footer
}: {
  head: ReactNode;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <section className='bg-card min-w-0 overflow-hidden rounded-xl border'>
      <div className='flex min-h-[52px] flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2'>
        {head}
      </div>
      {children}
      {footer}
    </section>
  );
}

/** Quick views over the same results, each with how many it holds. */
export function HistoryTabs<T extends string>({
  tabs,
  value,
  onChange,
  loading
}: {
  tabs: { value: T; label: string; count: number | null }[];
  value: T;
  onChange: (value: T) => void;
  loading: boolean;
}) {
  const t = useTranslations('common.history');
  return (
    <div
      role='group'
      aria-label={t('quickFilters')}
      className='flex flex-wrap items-center gap-[5px]'
    >
      {tabs.map((tab) => {
        const on = tab.value === value;
        return (
          <button
            key={tab.value}
            type='button'
            aria-pressed={on}
            onClick={() => onChange(tab.value)}
            className={cn(
              'focus-visible:ring-ring/50 flex items-center gap-1.5 rounded-md px-[9px] py-1.5 text-xs outline-none focus-visible:ring-[3px]',
              on
                ? 'bg-muted text-foreground font-semibold'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {tab.label}
            <span className='text-muted-foreground font-normal tabular-nums'>
              {loading || tab.count === null ? '' : tab.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function HistorySort<T extends string>({
  value,
  options,
  onChange
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const t = useTranslations('common.history');
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger
        size='sm'
        aria-label={t('sortLabel')}
        className='h-[30px] border-0 bg-transparent text-xs shadow-none dark:bg-transparent'
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align='end'>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Page numbers to show: all of them when few, else a window with gaps. */
function pageWindow(page: number, pages: number): (number | 'gap')[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const shown = new Set([1, pages, page - 1, page, page + 1]);
  if (page <= 3) [2, 3, 4].forEach((n) => shown.add(n));
  if (page >= pages - 2)
    [pages - 3, pages - 2, pages - 1].forEach((n) => shown.add(n));
  const sorted = [...shown]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  const out: (number | 'gap')[] = [];
  sorted.forEach((n, i) => {
    if (i > 0 && n - sorted[i - 1]! > 1) out.push('gap');
    out.push(n);
  });
  return out;
}

/** "1–5 of 26 activities", rows per page and the pages themselves. */
export function HistoryFooter({
  phase,
  total,
  page,
  size,
  onPage,
  onSize,
  rangeLabel
}: {
  phase: HistoryPhase;
  total: number;
  page: number;
  size: number;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
  rangeLabel: (values: { from: number; to: number; total: number }) => string;
}) {
  const t = useTranslations('common.history.pagination');
  const pages = Math.max(1, Math.ceil(total / size));
  const ready = phase === 'ready';
  const from = total === 0 ? 0 : (page - 1) * size + 1;
  const to = Math.min(total, page * size);

  return (
    <footer className='text-muted-foreground flex min-h-14 flex-wrap items-center gap-3.5 border-t px-3.5 py-2.5 text-xs'>
      <span aria-live='polite'>
        {phase === 'loading'
          ? t('loading')
          : phase === 'error'
            ? t('unavailable')
            : total === 0
              ? t('none')
              : rangeLabel({ from, to, total })}
      </span>
      <div className='ml-auto flex items-center gap-[7px]'>
        <label className='flex items-center gap-1.5'>
          {t('rowsPerPage')}
          <Select
            value={String(size)}
            onValueChange={(next) => onSize(Number(next))}
          >
            <SelectTrigger
              size='sm'
              aria-label={t('rowsPerPage')}
              className='h-[30px] w-[62px] text-xs'
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZES.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <nav aria-label={t('label')} className='flex items-center gap-1'>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='size-[30px]'
            onClick={() => onPage(page - 1)}
            disabled={!ready || page <= 1}
            aria-label={t('previous')}
          >
            <ChevronLeft />
          </Button>
          {pageWindow(page, pages).map((entry, index) =>
            entry === 'gap' ? (
              <span key={`gap-${index}`} className='px-1'>
                …
              </span>
            ) : (
              <button
                key={entry}
                type='button'
                onClick={() => onPage(entry)}
                disabled={!ready}
                aria-label={t('page', { page: entry })}
                aria-current={entry === page ? 'page' : undefined}
                className={cn(
                  'focus-visible:ring-ring/50 h-[30px] min-w-[30px] rounded-md font-mono text-xs outline-none focus-visible:ring-[3px] disabled:opacity-40',
                  entry === page
                    ? 'bg-muted text-foreground'
                    : 'hover:text-foreground'
                )}
              >
                {entry}
              </button>
            )
          )}
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='size-[30px]'
            onClick={() => onPage(page + 1)}
            disabled={!ready || page >= pages}
            aria-label={t('next')}
          >
            <ChevronRight />
          </Button>
        </nav>
      </div>
    </footer>
  );
}

/** Loading: the shape of the rows, never a spinner. */
export function HistorySkeleton() {
  const t = useTranslations('common.history.states');
  return (
    <div
      role='status'
      aria-label={t('loading')}
      className='grid gap-px px-3.5 py-3'
    >
      {Array.from({ length: 5 }).map((_, row) => (
        <div key={row} className='flex h-[62px] items-center gap-7'>
          <Skeleton className='h-3 flex-[1.7]' />
          <Skeleton className='h-3 flex-1' />
          <Skeleton className='h-3 flex-1' />
          <Skeleton className='h-3 flex-1' />
        </div>
      ))}
    </div>
  );
}

function StatusBlock({
  icon,
  title,
  hint,
  action,
  role
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  action: ReactNode;
  role?: 'alert';
}) {
  return (
    <div
      role={role}
      className='grid min-h-[312px] content-center justify-items-center gap-2.5 p-7 text-center'
    >
      <span className='text-muted-foreground mb-1 [&_svg]:size-[30px]'>
        {icon}
      </span>
      <h3 className='text-base font-semibold'>{title}</h3>
      <p className='text-muted-foreground max-w-[310px] text-[12.8px] leading-normal'>
        {hint}
      </p>
      {action}
    </div>
  );
}

/** Nothing matches: say so, and offer the way back. */
export function HistoryEmpty({
  title,
  onReset
}: {
  title: string;
  onReset: () => void;
}) {
  const t = useTranslations('common.history.states');
  return (
    <StatusBlock
      icon={<Search />}
      title={title}
      hint={t('emptyHint')}
      action={
        <Button type='button' variant='outline' onClick={onReset}>
          {t('reset')}
        </Button>
      }
    />
  );
}

/** Loading failed: the filters stay, and loading again is one click. */
export function HistoryError({
  title,
  onRetry
}: {
  title: string;
  onRetry: () => void;
}) {
  const t = useTranslations('common.history.states');
  return (
    <StatusBlock
      role='alert'
      icon={<AlertCircle />}
      title={title}
      hint={t('errorHint')}
      action={
        <Button type='button' variant='outline' onClick={onRetry}>
          <RefreshCw />
          {t('retry')}
        </Button>
      }
    />
  );
}

/** A table cell's main line and the grey line under it. */
export function TwoLines({
  main,
  sub,
  strong = false
}: {
  main: ReactNode;
  sub?: ReactNode;
  strong?: boolean;
}) {
  return (
    <div className='grid min-w-0 gap-[3px]'>
      <span
        className={cn('truncate text-xs', strong && 'text-[13px] font-medium')}
      >
        {main}
      </span>
      {sub ? (
        <span className='text-muted-foreground truncate text-xs'>{sub}</span>
      ) : null}
    </div>
  );
}
